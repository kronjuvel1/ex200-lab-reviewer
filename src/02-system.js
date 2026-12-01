// ===================== SYSTEM: block devices, LVM, packages, services, seed, boot =====================
function sizeStr(mib) { if (mib >= 1024 * 1024) return +(mib / 1048576).toFixed(1) + 'T'; if (mib >= 1024) return +(mib / 1024).toFixed(1) + 'G'; return Math.round(mib) + 'M'; }
function parseSize(str, defUnit) {
  const m = String(str).trim().match(/^\+?(-?[\d.]+)\s*([bBkKmMgGtTsS]?)(i?[bB])?$/); if (!m) return null;
  let v = parseFloat(m[1]); const u = (m[2] || defUnit || 'M').toUpperCase();
  const f = { B: 1 / 1048576, S: 512 / 1048576, K: 1 / 1024, M: 1, G: 1024, T: 1048576 }[u];
  return v * f;
}
// parted units: MB = 10^6 bytes, MiB = 2^20
function partedSize(str, disk) {
  const t = String(str).trim();
  let m = t.match(/^([\d.]+)%$/); if (m) return disk.size * (+m[1]) / 100;
  m = t.match(/^(-?[\d.]+)\s*(B|s|kB|KB|KiB|MB|MiB|GB|GiB|TB|TiB)?$/i); if (!m) return null;
  const v = +m[1]; const u = (m[2] || 'MB');
  const map = { b: 1 / 1048576, s: 512 / 1048576, kb: 1000 / 1048576, kib: 1 / 1024, mb: 1e6 / 1048576, mib: 1, gb: 1e9 / 1048576, gib: 1024, tb: 1e12 / 1048576, tib: 1048576 };
  const r = v * map[u.toLowerCase()]; return r < 0 ? disk.size + r : r;
}
function partDev(disk, n) { return disk + n; }
function allBlock(s) {
  const out = [];
  for (const d in s.disks) { out.push(d); for (const p of s.disks[d].parts) out.push(partDev(d, p.n)); }
  for (const k in s.lvs) out.push(lvDev(k));
  return out;
}
function lvDev(key) { const [vg, lv] = key.split('/'); return `/dev/mapper/${vg.replace(/-/g, '--')}-${lv.replace(/-/g, '--')}`; }
function lvKeyOf(s, dev) { for (const k in s.lvs) if (lvDev(k) === dev) return k; return null; }
function canon(s, spec) {
  if (!spec) return spec; spec = String(spec);
  let m = spec.match(/^UUID=["']?([^"']+)["']?$/i) || spec.match(/^\/dev\/disk\/by-uuid\/(.+)$/);
  if (m) { for (const d in s.fsys) if (s.fsys[d].uuid === m[1]) return d; return 'UUID=' + m[1]; }
  m = spec.match(/^LABEL=["']?([^"']+)["']?$/i) || spec.match(/^\/dev\/disk\/by-label\/(.+)$/);
  if (m) { for (const d in s.fsys) if (s.fsys[d].label === m[1]) return d; return 'LABEL=' + m[1]; }
  m = spec.match(/^\/dev\/([^/]+)\/([^/]+)$/);
  if (m && m[1] !== 'mapper' && s.lvs[m[1] + '/' + m[2]]) return lvDev(m[1] + '/' + m[2]);
  m = spec.match(/^([^/]+)\/([^/]+)$/);
  if (m && s.lvs[m[1] + '/' + m[2]]) return lvDev(m[1] + '/' + m[2]);
  return spec;
}
function blockExists(s, dev) { return allBlock(s).includes(dev); }
function partOf(s, dev) { for (const d in s.disks) for (const p of s.disks[d].parts) if (partDev(d, p.n) === dev) return { disk: d, part: p }; return null; }
function bsize(s, dev) {
  if (s.disks[dev]) return s.disks[dev].size;
  const p = partOf(s, dev); if (p) return p.part.end - p.part.start;
  const k = lvKeyOf(s, dev); if (k) return s.lvs[k].size;
  return 0;
}
function vgInfo(s, vg) {
  const v = s.vgs[vg]; if (!v) return null;
  const pvs = Object.keys(s.pvs).filter(p => s.pvs[p].vg === vg);
  const size = pvs.reduce((a, p) => a + Math.floor((bsize(s, p) - 1) / v.pe) * v.pe, 0);
  const lvs = Object.keys(s.lvs).filter(k => k.split('/')[0] === vg);
  const used = lvs.reduce((a, k) => a + s.lvs[k].size, 0);
  return { pe: v.pe, size, used, free: size - used, pvs, lvs };
}
function devInUse(s, dev) {
  if (s.mounts.some(m => m.src === dev)) return 'mounted';
  if (s.swaps.includes(dev)) return 'swap';
  if (s.pvs[dev] && s.pvs[dev].vg) return 'pv';
  return null;
}
function holdersOf(s, dev) { // LVs that live on a PV dev
  const pv = s.pvs[dev]; if (!pv || !pv.vg) return [];
  return Object.keys(s.lvs).filter(k => k.split('/')[0] === pv.vg);
}

// ---------- packages ----------
const REPO_BASE = 'http://content.example.com/rhel10.0/x86_64/dvd';
const GPG_URLS = ['file:///etc/pki/rpm-gpg/RPM-GPG-KEY-redhat-release', REPO_BASE + '/RPM-GPG-KEY-redhat-release'];
const PKGS = {
  bash: ['BaseOS', '5.2.26-6.el10', 'The GNU Bourne Again shell'], coreutils: ['BaseOS', '9.5-6.el10', 'A set of basic GNU tools'], systemd: ['BaseOS', '257-9.el10', 'System and Service Manager'],
  'openssh-server': ['BaseOS', '9.9p1-7.el10', 'An open source SSH server daemon'], 'openssh-clients': ['BaseOS', '9.9p1-7.el10', 'An open source SSH client'], chrony: ['BaseOS', '4.6.1-1.el10', 'An NTP client/server'],
  firewalld: ['BaseOS', '2.3.0-1.el10', 'A firewall daemon with D-Bus interface'], tuned: ['BaseOS', '2.25.1-1.el10', 'A dynamic adaptive system tuning daemon'], cronie: ['BaseOS', '1.7.0-8.el10', 'Cron daemon'],
  NetworkManager: ['BaseOS', '1.52.0-1.el10', 'Network connection manager'], 'policycoreutils-python-utils': ['AppStream', '3.8-1.el10', 'SELinux policy core python utilities (semanage)'],
  lvm2: ['BaseOS', '2.03.28-6.el10', 'Userland logical volume management tools'], xfsprogs: ['BaseOS', '6.11.0-1.el10', 'Utilities for managing the XFS filesystem'], e2fsprogs: ['BaseOS', '1.47.1-3.el10', 'Utilities for managing ext2/3/4'],
  'vim-enhanced': ['AppStream', '9.1.083-5.el10', 'A version of the VIM editor'], nano: ['BaseOS', '8.1-1.el10', 'A small text editor'], sudo: ['BaseOS', '1.9.15-8.el10', 'Allows restricted root access'],
  tar: ['BaseOS', '1.35-7.el10', 'GNU file archiving program'], bzip2: ['BaseOS', '1.0.8-25.el10', 'File compression utility'], gzip: ['BaseOS', '1.13-3.el10', 'GNU data compression program'], xz: ['BaseOS', '5.6.2-4.el10', 'LZMA compression utilities'],
  rsyslog: ['AppStream', '8.2412.0-1.el10', 'Enhanced system logging daemon'], audit: ['BaseOS', '4.0.3-1.el10', 'User space tools for kernel auditing'], dnf: ['BaseOS', '4.20.0-14.el10', 'Package manager'], rpm: ['BaseOS', '4.19.1.1-12.el10', 'The RPM package management system'],
  'util-linux': ['BaseOS', '2.40.2-10.el10', 'Basic system utilities'], parted: ['BaseOS', '3.6-6.el10', 'Partition manipulation program'], acl: ['BaseOS', '2.3.2-1.el10', 'Access control list utilities'], grubby: ['BaseOS', '8.40-78.el10', 'Command line tool for updating bootloader configs'],
  kernel: ['BaseOS', '6.12.0-55.el10', 'The Linux kernel'], 'man-db': ['BaseOS', '2.12.0-7.el10', 'Tools for searching and reading man pages'], 'bash-completion': ['BaseOS', '2.11-16.el10', 'Programmable completion for Bash'],
  'policycoreutils': ['BaseOS', '3.8-1.el10', 'SELinux policy core utilities'], 'iproute': ['BaseOS', '6.11.0-1.el10', 'Advanced IP routing and network device configuration tools'],
  httpd: ['AppStream', '2.4.63-1.el10', 'Apache HTTP Server'], mod_ssl: ['AppStream', '2.4.63-1.el10', 'SSL/TLS module for the Apache HTTP Server'], 'httpd-manual': ['AppStream', '2.4.63-1.el10', 'Documentation for the Apache HTTP server'],
  autofs: ['BaseOS', '5.1.9-10.el10', 'A tool for automatically mounting and unmounting filesystems'], 'nfs-utils': ['BaseOS', '2.8.2-3.el10', 'NFS utilities and supporting clients and daemons'],
  dosfstools: ['BaseOS', '4.2-14.el10', 'Utilities for making and checking MS-DOS FAT filesystems'], flatpak: ['AppStream', '1.16.0-2.el10', 'Application deployment framework for desktop apps'],
  tmux: ['BaseOS', '3.4-7.el10', 'A terminal multiplexer'], tree: ['BaseOS', '2.1.0-8.el10', 'File system tree viewer'], git: ['AppStream', '2.47.1-1.el10', 'Fast Version Control System'], wget: ['AppStream', '1.24.5-5.el10', 'A utility for retrieving files using HTTP or FTP'],
  at: ['BaseOS', '3.2.5-14.el10', 'Job spooling tools'], vsftpd: ['AppStream', '3.0.5-10.el10', 'Very Secure Ftp Daemon'], 'mariadb-server': ['AppStream', '10.11.11-1.el10', 'The MariaDB server and related files'],
  nginx: ['AppStream', '1.26.3-1.el10', 'A high performance web server and reverse proxy server'], php: ['AppStream', '8.3.15-1.el10', 'PHP scripting language'], cockpit: ['BaseOS', '334-1.el10', 'Web Console for Linux servers'],
  zip: ['BaseOS', '3.0-43.el10', 'A file compression and packaging utility'], unzip: ['BaseOS', '6.0-66.el10', 'A utility for unpacking zip files'], rsync: ['BaseOS', '3.4.1-2.el10', 'A program for synchronizing files over a network'],
  'stress-ng': ['AppStream', '0.18.06-1.el10', 'Stress test a computer system in various ways'], 'bind-utils': ['AppStream', '9.18.33-2.el10', 'Utilities for querying DNS name servers'], 'nmap-ncat': ['AppStream', '7.92-3.el10', "Nmap's Netcat replacement"],
  'setools-console': ['AppStream', '4.5.1-3.el10', 'Policy analysis command-line tools for SELinux'], 'setroubleshoot-server': ['AppStream', '3.3.35-1.el10', 'SELinux troubleshoot server'], htop: ['local', '3.3.0-5.el10', 'Interactive process viewer'], nmon: ['local', '16p-6.el10', 'Performance monitoring tool for Linux'], 'lab-agent': ['local', '2.4.1-1.el10', 'Monitoring agent for the lab environment'],
};
const BASE_PKGS = ['bash', 'coreutils', 'systemd', 'openssh-server', 'openssh-clients', 'chrony', 'firewalld', 'tuned', 'cronie', 'NetworkManager', 'policycoreutils-python-utils', 'policycoreutils', 'lvm2', 'xfsprogs', 'e2fsprogs', 'vim-enhanced', 'nano', 'sudo', 'tar', 'bzip2', 'gzip', 'xz', 'rsyslog', 'audit', 'dnf', 'rpm', 'util-linux', 'parted', 'acl', 'grubby', 'kernel', 'man-db', 'bash-completion', 'iproute'];
const CMD_PKG = { tree: 'tree', flatpak: 'flatpak', 'mkfs.vfat': 'dosfstools', 'mkfs.fat': 'dosfstools', mkdosfs: 'dosfstools', fatlabel: 'dosfstools', showmount: 'nfs-utils', at: 'at', atq: 'at', atrm: 'at', batch: 'at', git: 'git', wget: 'wget', tmux: 'tmux', htop: 'htop', 'stress-ng': 'stress-ng', dig: 'bind-utils', host: 'bind-utils', nslookup: 'bind-utils', nc: 'nmap-ncat', zip: 'zip', unzip: 'unzip', rsync: 'rsync', sealert: 'setroubleshoot-server', sesearch: 'setools-console', semanage: 'policycoreutils-python-utils' };
const PKG_SVC = { httpd: ['httpd'], autofs: ['autofs'], 'nfs-utils': ['nfs-server'], at: ['atd'], vsftpd: ['vsftpd'], 'mariadb-server': ['mariadb'], nginx: ['nginx'], cockpit: ['cockpit.socket'] };
function pkgInstalled(s, n) { return s.pkgs.includes(n); }
// Installed version: s.pkgVer holds packages that are older than the repositories offer.
function pkgVer(s, n) { return (s.pkgVer && s.pkgVer[n]) || (PKGS[n] ? PKGS[n][1] : '1.0-1.el10'); }
function pkgOutdated(s, n) { return !!(s.pkgVer && s.pkgVer[n] && PKGS[n] && s.pkgVer[n] !== PKGS[n][1]); }
// RPM files published on web servers in the lab network (dnf install URL / rpm -ivh URL).
const REMOTE_RPMS = { 'http://materials.example.com/rpms/nmon-16p-6.el10.x86_64.rpm': 'nmon', 'http://materials.example.com/rpms/lab-agent-2.4.1-1.el10.x86_64.rpm': 'lab-agent', 'http://content.example.com/rhel10.0/x86_64/extras/nmon-16p-6.el10.x86_64.rpm': 'nmon' };
function installPkg(s, n) {
  if (pkgInstalled(s, n)) return; s.pkgs.push(n);
  for (const sv of PKG_SVC[n] || []) if (!s.svc[sv]) s.svc[sv] = { en: false, act: false, masked: false };
  const R = null;
  if (n === 'httpd') {
    if (!s.users.apache) { s.groups.apache = { gid: 48 }; s.users.apache = { uid: 48, gid: 48, gecos: 'Apache', home: '/usr/share/httpd', shell: '/sbin/nologin', groups: [], pw: null, locked: false, lastchg: today(s), min: 0, max: 99999, warn: 7 }; }
    mkdirp(s, R, '/etc/httpd/conf'); mkdirp(s, R, '/etc/httpd/conf.d'); mkdirp(s, R, '/var/www/html'); mkdirp(s, R, '/var/www/cgi-bin'); mkdirp(s, R, '/var/log/httpd'); mkdirp(s, R, '/usr/share/httpd');
    writeFile(s, R, '/etc/httpd/conf/httpd.conf', HTTPD_CONF);
    relabel(s, '/etc/httpd'); relabel(s, '/var/www');
  }
  if (n === 'autofs') { installPkg(s, 'nfs-utils'); writeFile(s, R, '/etc/auto.master', AUTO_MASTER); mkdirp(s, R, '/etc/auto.master.d'); writeFile(s, R, '/etc/auto.misc', '#\n# This is an automounter map and it has the following format\n# key [ -mount-options-separated-by-comma ] location\ncd\t\t-fstype=iso9660,ro,nosuid,nodev\t:/dev/cdrom\n'); writeFile(s, R, '/etc/autofs.conf', '[ autofs ]\ntimeout = 300\nbrowse_mode = no\n'); relabel(s, '/etc'); }
  if (n === 'nfs-utils') { writeFile(s, R, '/etc/exports', ''); }
  if (n === 'flatpak') { mkdirp(s, R, '/var/lib/flatpak'); }
  if (n === 'vsftpd') { mkdirp(s, R, '/var/ftp/pub'); mkdirp(s, R, '/etc/vsftpd'); writeFile(s, R, '/etc/vsftpd/vsftpd.conf', 'anonymous_enable=NO\nlocal_enable=YES\nwrite_enable=YES\nlisten=NO\nlisten_ipv6=YES\n'); relabel(s, '/var/ftp'); }
  if (n === 'tree') { writeFile(s, R, '/usr/bin/tree', '\x7fELF'); get(s, '/usr/bin/tree').mode = 0o755; }
}
function removePkg(s, n) { s.pkgs = s.pkgs.filter(x => x !== n); if (s.pkgVer) delete s.pkgVer[n]; for (const sv of PKG_SVC[n] || []) delete s.svc[sv]; }
const HTTPD_CONF = `#
# This is the main Apache HTTP server configuration file.
#
ServerRoot "/etc/httpd"
Listen 80
Include conf.modules.d/*.conf
User apache
Group apache
ServerAdmin root@localhost
<Directory />
    AllowOverride none
    Require all denied
</Directory>
DocumentRoot "/var/www/html"
<Directory "/var/www">
    AllowOverride None
    Require all granted
</Directory>
<Directory "/var/www/html">
    Options Indexes FollowSymLinks
    AllowOverride None
    Require all granted
</Directory>
<IfModule dir_module>
    DirectoryIndex index.html
</IfModule>
ErrorLog "logs/error_log"
LogLevel warn
IncludeOptional conf.d/*.conf
`;
const AUTO_MASTER = `#
# Sample auto.master file
# This is a 'master' automounter map and it has the following format:
# mount-point [map-type[,format]:]map [options]
# For details of the format look at auto.master(5).
#
/misc\t/etc/auto.misc
#
# Include /etc/auto.master.d/*.autofs
# To add an extra map using this mechanism you will need to add
# two configuration items - one /etc/auto.master.d/extra.autofs file
# (using the same line format as the auto.master file)
# and a separate mount map (e.g. /etc/auto.extra or an auto.extra NIS map)
# that will be called by the extra.autofs file.
#
+dir:/etc/auto.master.d
`;

// ---------- network services catalog ----------
const SVC_DESC = { sshd: 'OpenSSH server daemon', chronyd: 'NTP client/server', firewalld: 'firewalld - dynamic firewall daemon', crond: 'Command Scheduler', tuned: 'Dynamic System Tuning Daemon', NetworkManager: 'Network Manager', auditd: 'Security Audit Logging Service', rsyslog: 'System Logging Service', 'systemd-journald': 'Journal Service', atd: 'Deferred execution scheduler', httpd: 'The Apache HTTP Server', autofs: 'Automounts filesystems on demand', 'nfs-server': 'NFS server and services', vsftpd: 'Vsftpd ftp daemon', mariadb: 'MariaDB 10.11 database server', nginx: 'The nginx HTTP and reverse proxy server', 'cockpit.socket': 'Cockpit Web Service Socket' };
const DNS = { 'classroom.example.com': '172.25.254.254', 'content.example.com': '172.25.254.254', 'materials.example.com': '172.25.254.254', 'utility.lab.example.com': '172.25.250.220' };
const NFS_EXPORTS = { 'classroom.example.com': { '/exports/share': ['README.txt', 'q4-report.pdf', 'contacts.csv'], '/exports/data': ['dataset1.csv', 'dataset2.csv'], '/rhome': ['remoteuser1', 'remoteuser2', 'remoteuser3'] } };
function nfsHost(h) { if (h === '172.25.254.254') return 'classroom.example.com'; return h; }
function nfsLookup(src) {
  const m = String(src).match(/^([^:]+):(\/.*)$/); if (!m) return null;
  const host = nfsHost(m[1]); const ex = NFS_EXPORTS[host]; if (!ex) return { err: 'resolve', host: m[1] };
  const path = norm(m[2]);
  for (const root in ex) if (path === root || path.startsWith(root + '/')) {
    const sub = path.slice(root.length).split('/').filter(Boolean);
    if (sub.length === 0) return { host, root, path, files: ex[root] };
    if (sub.length === 1 && ex[root].includes(sub[0]) && root === '/rhome') return { host, root, path, files: ['.bash_profile', '.bashrc', 'notes.txt'] };
    return { err: 'noent', host, path };
  }
  return { err: 'denied', host, path };
}

// ---------- seed machine ----------
const WORDS = 'abacus abandon ability abroad absent academy accent access acid acorn actor adapt address admiral adventure aerial affair agenda airline alarm album alpha amber anchor angle animal anthem apple april arcade archive arena armor arrow artist aspect asset atlas atom august aurora autumn avenue badge bagel balance bamboo banner barrel basin basket beacon beaver bishop blanket blossom border bottle bracket breeze bridge bronze bucket buffalo bundle cabin cactus camera canal candle canvas canyon carbon cargo carpet castle catalog cedar cellar census chalk channel chapter cherry circus citrus clarity climate cobalt coconut comet compass copper coral cotton cradle crater crystal cypress dagger dawn decimal delta desert dialog diamond dolphin domain dragon drift eagle echo eclipse ember emerald engine equator falcon fathom feather fiber filter flannel forest fossil fountain galaxy garnet glacier granite gravity harbor harvest hazel horizon iceberg indigo island ivory jasmine jigsaw journal jungle kernel kettle lantern lattice lemon lilac linen lobster lumber magnet mango marble meadow meteor mineral mirror monsoon mosaic nebula nectar nickel oasis ocean olive onyx orbit orchid oxygen paddle pebble pepper pigment planet plaster plume polar prairie prism pulse quartz quiver radar raven reef ripple saddle salmon satellite scarlet shadow signal silver socket solar sonnet spiral strata stratagem stratagems strategic strategies strategist strategy stratification stratified stratify stratocumulus stratosphere stratospheric stratum stratus summit sunset tablet temple thistle thunder timber topaz tower tundra turbine twilight umbrella valley vapor velvet violet volcano voyage walnut willow window winter yonder zenith zephyr'.split(' ');
const SECURE_LOG = `Dec  1 08:14:02 servera sshd[1203]: Accepted publickey for root from 172.25.250.9 port 41022 ssh2: ED25519 SHA256:4dFq...
Dec  1 08:20:11 servera sshd[1288]: Failed password for invalid user admin from 172.25.250.66 port 50112 ssh2
Dec  1 08:20:15 servera sshd[1288]: Failed password for invalid user admin from 172.25.250.66 port 50112 ssh2
Dec  1 09:02:47 servera sudo[1402]:  natasha : TTY=pts/0 ; PWD=/home/natasha ; USER=root ; COMMAND=/usr/bin/systemctl restart httpd
Dec  1 10:33:09 servera sshd[1555]: Failed password for harry from 172.25.250.10 port 39550 ssh2
Dec  1 10:33:13 servera sshd[1555]: Accepted password for harry from 172.25.250.10 port 39550 ssh2
Dec  1 11:47:30 servera su[1611]: pam_unix(su-l:session): session opened for user root(uid=0) by student(uid=1000)
Dec  1 13:05:58 servera sshd[1702]: Failed password for root from 203.0.113.44 port 60001 ssh2
Dec  1 13:06:01 servera sshd[1702]: Connection closed by authenticating user root 203.0.113.44 port 60001 [preauth]
Dec  1 15:21:40 servera sshd[1830]: Failed password for invalid user oracle from 203.0.113.44 port 60420 ssh2
Dec  1 16:00:00 servera sshd[1901]: Accepted publickey for student from 172.25.250.9 port 41900 ssh2: RSA SHA256:x9Z...
`;
const MESSAGES_LOG = `Dec  2 08:59:01 servera systemd[1]: Started NetworkManager.service - Network Manager.
Dec  2 08:59:03 servera chronyd[812]: Selected source 172.25.254.254 (classroom.example.com)
Dec  2 08:59:05 servera systemd[1]: Reached target multi-user.target - Multi-User System.
Dec  2 08:59:06 servera systemd[1]: Startup finished in 1.811s (kernel) + 3.042s (initrd) + 9.520s (userspace) = 14.374s.
`;
function seedFiles(s) {
  const D = (p, mode, extra) => { s.fs[p] = mkIno(s, 'd', Object.assign({ mode: mode || 0o755 }, extra || {})); };
  const F = (p, c, mode, extra) => { s.fs[p] = mkIno(s, 'f', Object.assign({ c, mode: mode || 0o644 }, extra || {})); };
  const L = (p, tgt) => { s.fs[p] = mkIno(s, 'l', { tgt, mode: 0o777 }); };
  ['/', '/boot', '/boot/loader', '/boot/loader/entries', '/boot/grub2', '/dev', '/etc', '/etc/default', '/etc/pki', '/etc/pki/rpm-gpg', '/etc/selinux', '/etc/ssh', '/etc/systemd', '/etc/systemd/system', '/etc/systemd/system/multi-user.target.wants', '/etc/systemd/system/timers.target.wants', '/etc/yum.repos.d', '/etc/skel', '/etc/NetworkManager', '/etc/NetworkManager/system-connections', '/etc/security', '/etc/cron.d', '/etc/cron.daily', '/etc/tuned', '/etc/chrony', '/etc/profile.d',
    '/home', '/media', '/mnt', '/opt', '/proc', '/proc/sys', '/proc/sys/kernel', '/run', '/run/log', '/run/log/journal', '/srv', '/usr', '/usr/bin', '/usr/sbin', '/usr/lib', '/usr/lib/systemd', '/usr/lib/systemd/system', '/usr/local', '/usr/local/bin', '/usr/local/etc', '/usr/local/lib', '/usr/local/share', '/usr/local/share/man', '/usr/local/share/man/man1', '/usr/local/sbin', '/usr/share', '/usr/share/dict', '/usr/share/doc', '/var', '/var/log', '/var/log/audit', '/var/spool', '/var/spool/cron', '/var/spool/at', '/var/lib', '/var/opt', '/var/cache'].forEach(p => D(p));
  D('/root', 0o550); D('/tmp', 0o1777); D('/var/tmp', 0o1777); D('/root/.ssh', 0o700);
  L('/bin', 'usr/bin'); L('/sbin', 'usr/sbin'); L('/lib', 'usr/lib'); L('/lib64', 'usr/lib64');
  F('/etc/passwd', '', 0o644, { v: 1 }); F('/etc/group', '', 0o644, { v: 1 }); F('/etc/shadow', '', 0o000, { v: 1 }); F('/proc/cmdline', '', 0o444, { v: 1 });
  F('/etc/hostname', 'localhost\n');
  F('/etc/hosts', '127.0.0.1   localhost localhost.localdomain localhost4 localhost4.localdomain4\n::1         localhost localhost.localdomain localhost6 localhost6.localdomain6\n');
  F('/etc/resolv.conf', '# Generated by NetworkManager\nsearch lab.example.com example.com\nnameserver 172.25.250.254\n');
  F('/etc/selinux/config', '# This file controls the state of SELinux on the system.\n# SELINUX= can take one of these three values:\n#     enforcing - SELinux security policy is enforced.\n#     permissive - SELinux prints warnings instead of enforcing.\n#     disabled - No SELinux policy is loaded.\nSELINUX=enforcing\n# SELINUXTYPE= can take one of these three values:\n#     targeted - Targeted processes are protected,\n#     mls - Multi Level Security protection.\nSELINUXTYPE=targeted\n');
  F('/etc/chrony.conf', '# Use public servers from the pool.ntp.org project.\n# Please consider joining the pool (https://www.pool.ntp.org/join.html).\npool 2.rhel.pool.ntp.org iburst\n\n# Use NTP servers from DHCP.\nsourcedir /run/chrony-dhcp\n\n# Record the rate at which the system clock gains/losses time.\ndriftfile /var/lib/chrony/drift\n\n# Allow the system clock to be stepped in the first three updates\n# if its offset is larger than 1 second.\nmakestep 1.0 3\n\n# Enable kernel synchronization of the real-time clock (RTC).\nrtcsync\n\nkeyfile /etc/chrony.keys\nntsdumpdir /var/lib/chrony\nleapseclist /usr/share/zoneinfo/leap-seconds.list\nlogdir /var/log/chrony\n');
  F('/etc/sudoers', '## Sudoers allows particular users to run various commands as\n## the root user, without needing the root password.\n##\nDefaults   !visiblepw\nDefaults    always_set_home\nDefaults    match_group_by_gid\nDefaults    env_reset\nDefaults    secure_path = /sbin:/bin:/usr/sbin:/usr/bin\n\n## Allow root to run any commands anywhere\nroot\tALL=(ALL) \tALL\n\n## Allows people in group wheel to run all commands\n%wheel\tALL=(ALL)\tALL\n\n## Same thing without a password\n# %wheel\tALL=(ALL)\tNOPASSWD: ALL\n\n## Read drop-in files from /etc/sudoers.d (the # here does not mean a comment)\n#includedir /etc/sudoers.d\n', 0o440);
  D('/etc/sudoers.d', 0o750);
  D('/etc/sysctl.d'); F('/etc/sysctl.conf', '# sysctl settings are defined through files in\n# /usr/lib/sysctl.d/, /run/sysctl.d/, and /etc/sysctl.d/.\n#\n# Vendors settings live in /usr/lib/sysctl.d/.\n# To override a whole file, create a new file with the same in\n# /etc/sysctl.d/ and put new settings there. To override\n# only specific settings, add a file with a lexically later\n# name in /etc/sysctl.d/ and put new settings there.\n#\n# For more information, see sysctl.conf(5) and sysctl.d(5).\n'); L('/etc/sysctl.d/99-sysctl.conf', '../sysctl.conf');
  D('/etc/tmpfiles.d'); D('/etc/modprobe.d'); D('/etc/modules-load.d'); D('/etc/crypto-policies'); F('/etc/crypto-policies/config', 'DEFAULT\n'); F('/etc/locale.conf', 'LANG=en_US.UTF-8\n'); F('/etc/vconsole.conf', 'KEYMAP=us\nFONT=eurlatgr\n');
  F('/etc/login.defs', '#\n# Please note that the parameters in this configuration file control the\n# behavior of the tools from the shadow-utils component.\n#\nMAIL_DIR\t/var/spool/mail\n\n# Password aging controls:\n#\n#\tPASS_MAX_DAYS\tMaximum number of days a password may be used.\n#\tPASS_MIN_DAYS\tMinimum number of days allowed between password changes.\n#\tPASS_WARN_AGE\tNumber of days warning given before a password expires.\n#\nPASS_MAX_DAYS\t99999\nPASS_MIN_DAYS\t0\nPASS_WARN_AGE\t7\n\nUID_MIN                  1000\nUID_MAX                 60000\nGID_MIN                  1000\nGID_MAX                 60000\nCREATE_HOME\tyes\nUMASK\t\t022\nHOME_MODE\t0700\nUSERGROUPS_ENAB yes\nENCRYPT_METHOD YESCRYPT\n');
  D('/usr/lib/systemd', 0o755);
  F('/usr/lib/systemd/journald.conf', '#  This file is part of systemd.\n#\n# Entries in this file show the compile time defaults. Local configuration\n# should be created by either modifying this file (or a copy of it placed in\n# /etc/ if the original file is shipped in /usr/), or by creating "drop-ins" in\n# the /etc/systemd/journald.conf.d/ directory. The latter is generally\n# recommended.\n\n[Journal]\n#Storage=auto\n#Compress=yes\n#SystemMaxUse=\n#ForwardToSyslog=no\n');
  F('/etc/default/grub', 'GRUB_TIMEOUT=5\nGRUB_DISTRIBUTOR="$(sed \'s, release .*$,,g\' /etc/system-release)"\nGRUB_DEFAULT=saved\nGRUB_DISABLE_SUBMENU=true\nGRUB_TERMINAL_OUTPUT="console"\nGRUB_CMDLINE_LINUX="crashkernel=2G-64G:256M,64G-:512M resume=/dev/mapper/rhel-swap rd.lvm.lv=rhel/root rd.lvm.lv=rhel/swap rhgb quiet"\nGRUB_DISABLE_RECOVERY="true"\nGRUB_ENABLE_BLSCFG=true\n');
  F('/etc/os-release', 'NAME="Red Hat Enterprise Linux"\nVERSION="10.0 (Coughlan)"\nID="rhel"\nID_LIKE="centos fedora"\nVERSION_ID="10.0"\nPLATFORM_ID="platform:el10"\nPRETTY_NAME="Red Hat Enterprise Linux 10.0 (Coughlan)"\nANSI_COLOR="0;31"\nCPE_NAME="cpe:/o:redhat:enterprise_linux:10::baseos"\nHOME_URL="https://www.redhat.com/"\n');
  F('/etc/redhat-release', OSREL + '\n'); L('/etc/system-release', 'redhat-release');
  F('/etc/ssh/sshd_config', '# See sshd_config(5) for more information.\nInclude /etc/ssh/sshd_config.d/*.conf\n#Port 22\n#PermitRootLogin prohibit-password\n#PubkeyAuthentication yes\nAuthorizedKeysFile\t.ssh/authorized_keys\n#PasswordAuthentication yes\nSubsystem\tsftp\t/usr/libexec/openssh/sftp-server\n', 0o600);
  F('/etc/skel/.bashrc', '# .bashrc\n\n# Source global definitions\nif [ -f /etc/bashrc ]; then\n    . /etc/bashrc\nfi\n\n# User specific aliases and functions\n');
  F('/etc/skel/.bash_profile', '# .bash_profile\n\n# Get the aliases and functions\nif [ -f ~/.bashrc ]; then\n    . ~/.bashrc\nfi\n');
  F('/etc/skel/.bash_logout', '# ~/.bash_logout\n');
  F('/etc/bashrc', '# /etc/bashrc\n# System wide functions and aliases\n# Environment stuff goes in /etc/profile\numask 022\n');
  F('/etc/profile', '# /etc/profile\n# System wide environment and startup programs, for login setup\n');
  F('/etc/crontab', 'SHELL=/bin/bash\nPATH=/sbin:/bin:/usr/sbin:/usr/bin\nMAILTO=root\n\n# Example of job definition:\n# .---------------- minute (0 - 59)\n# |  .------------- hour (0 - 23)\n# |  |  .---------- day of month (1 - 31)\n# |  |  |  .------- month (1 - 12) OR jan,feb,mar,apr ...\n# |  |  |  |  .---- day of week (0 - 6) (Sunday=0 or 7) OR sun,mon,tue,wed,thu,fri,sat\n# |  |  |  |  |\n# *  *  *  *  * user-name  command to be executed\n');
  F('/etc/pki/rpm-gpg/RPM-GPG-KEY-redhat-release', '-----BEGIN PGP PUBLIC KEY BLOCK-----\n\nmQINBGU....(Red Hat release key)....\n-----END PGP PUBLIC KEY BLOCK-----\n');
  F('/root/.bashrc', '# .bashrc\nalias rm=\'rm -i\'\nalias cp=\'cp -i\'\nalias mv=\'mv -i\'\n'); F('/root/.bash_profile', '# .bash_profile\n');
  F('/root/anaconda-ks.cfg', '# Generated by Anaconda 40.22.3\n# Use graphical install\ngraphical\n%packages\n@^minimal-environment\n%end\n', 0o600);
  F('/usr/share/dict/words', WORDS.join('\n') + '\n');
  F('/var/log/secure', SECURE_LOG, 0o600); F('/var/log/messages', MESSAGES_LOG, 0o600); F('/var/log/cron', '', 0o600); F('/var/log/audit/audit.log', '', 0o600);
  F('/usr/local/bin/backup.sh', '#!/bin/bash\n# nightly backup helper\ntar -czf /var/tmp/etc-$(date +%F).tar.gz /etc\n', 0o755);
  F('/usr/local/etc/app.conf', 'listen=8080\nworkers=4\n'); F('/usr/local/share/man/man1/backup.1', '.TH BACKUP 1\n');
  for (const b of ['bash', 'sh', 'ls', 'cp', 'mv', 'cat', 'grep', 'find', 'tar', 'vim', 'sudo', 'systemctl', 'passwd', 'ssh', 'logger', 'echo', 'touch', 'date', 'sleep', 'python3', 'nano', 'su', 'ping', 'curl', 'dnf', 'rpm', 'nmcli', 'awk', 'sed', 'flatpak']) F('/usr/bin/' + b, '\x7fELF binary', b === 'passwd' || b === 'sudo' || b === 'su' ? 0o4755 : 0o755);
  for (const b of ['useradd', 'usermod', 'groupadd', 'semanage', 'restorecon', 'setenforce', 'fdisk', 'parted', 'mkfs.xfs', 'mkfs.ext4', 'mkswap', 'swapon', 'lvcreate', 'vgcreate', 'pvcreate', 'grubby', 'tuned-adm', 'nologin', 'reboot']) F('/usr/sbin/' + b, '\x7fELF binary', 0o755);
  F('/boot/vmlinuz-' + KVER, '\x7fELF', 0o755); F('/boot/initramfs-' + KVER + '.img', 'initramfs', 0o600); F('/boot/grub2/grub.cfg', '# generated by grub2-mkconfig\n', 0o600);
  F('/etc/systemd/journald.conf.README', '');
  delete s.fs['/etc/systemd/journald.conf.README'];
}
function baseProcs() {
  return [
    { pid: 1, ppid: 0, u: 'root', ni: 0, cpu: 0.1, mem: 0.3, cmd: '/usr/lib/systemd/systemd --switched-root --system --deserialize=42' },
    { pid: 2, ppid: 0, u: 'root', ni: 0, cpu: 0, mem: 0, cmd: '[kthreadd]' },
    { pid: 640, ppid: 1, u: 'root', ni: 0, cpu: 0, mem: 0.4, cmd: '/usr/lib/systemd/systemd-journald' },
    { pid: 702, ppid: 1, u: 'root', ni: 0, cpu: 0, mem: 0.6, cmd: '/usr/lib/systemd/systemd-udevd' },
    { pid: 790, ppid: 1, u: 'root', ni: -4, cpu: 0, mem: 0.1, cmd: '/sbin/auditd' },
    { pid: 812, ppid: 1, u: 'chrony', ni: 0, cpu: 0, mem: 0.1, cmd: '/usr/sbin/chronyd -F 2' },
    { pid: 840, ppid: 1, u: 'root', ni: 0, cpu: 0.1, mem: 1.2, cmd: '/usr/bin/python3 -sP /usr/sbin/firewalld --nofork --nopid' },
    { pid: 861, ppid: 1, u: 'root', ni: 0, cpu: 0, mem: 0.9, cmd: '/usr/sbin/NetworkManager --no-daemon' },
    { pid: 902, ppid: 1, u: 'root', ni: 0, cpu: 0, mem: 0.7, cmd: '/usr/bin/python3 -Es /usr/sbin/tuned -l -P' },
    { pid: 950, ppid: 1, u: 'root', ni: 0, cpu: 0, mem: 0.3, cmd: 'sshd: /usr/sbin/sshd -D [listener] 0 of 10-100 startups' },
    { pid: 961, ppid: 1, u: 'root', ni: 0, cpu: 0, mem: 0.1, cmd: '/usr/sbin/crond -n' },
    { pid: 1330, ppid: 950, u: 'root', ni: 0, cpu: 0, mem: 0.2, cmd: '-bash' },
  ];
}
function newMachine() {
  const s = {
    v: 3, clock: Date.UTC(2026, 11, 2, 9, 0, 0) / 1000, nextIno: 1, fs: {}, ino: {},
    hostname: { transient: null },
    users: {}, groups: {},
    pkgs: BASE_PKGS.slice(), gpgImported: false,
    svc: {}, defTarget: 'graphical.target', masked: [],
    fw: { running: true, zone: 'public', rt: { services: ['cockpit', 'dhcpv6-client', 'ssh'], ports: [] }, perm: { services: ['cockpit', 'dhcpv6-client', 'ssh'], ports: [] } },
    se: { mode: 'enforcing', fctx: [], ports: { http_port_t: ['tcp/80', 'tcp/81', 'tcp/443', 'tcp/488', 'tcp/8008', 'tcp/8009', 'tcp/8443', 'tcp/9000'], ssh_port_t: ['tcp/22'], ftp_port_t: ['tcp/21', 'tcp/989', 'tcp/990'], mysqld_port_t: ['tcp/1186', 'tcp/3306', 'tcp/63132-63164'], http_cache_port_t: ['tcp/8080', 'tcp/8118', 'tcp/8123', 'tcp/10001-10010'] },
      bools: { httpd_enable_homedirs: [0, 0], httpd_can_network_connect: [0, 0], httpd_can_network_connect_db: [0, 0], httpd_use_nfs: [0, 0], httpd_read_user_content: [0, 0], use_nfs_home_dirs: [0, 0], ftpd_anon_write: [0, 0], ftpd_full_access: [0, 0], samba_enable_home_dirs: [0, 0], virt_use_nfs: [0, 0], ssh_sysadm_login: [0, 0], cron_can_relabel: [0, 0] } },
    nm: { cons: { enp1s0: { dev: 'enp1s0', type: 'ethernet', uuid: uuid(), autoconnect: 'yes', ipv4: { method: 'auto', addresses: '', gateway: '', dns: '' }, ipv6: { method: 'auto', addresses: '', gateway: '', dns: '' } } }, active: {} },
    disks: { '/dev/vda': { size: 20480, label: 'gpt', parts: [{ n: 1, start: 1, end: 1025, type: 'linux', name: '' }, { n: 2, start: 1025, end: 20479, type: 'lvm', name: '' }] }, '/dev/vdb': { size: 10240, label: null, parts: [] }, '/dev/vdc': { size: 5120, label: null, parts: [] } },
    pvs: { '/dev/vda2': { vg: 'rhel' } }, vgs: { rhel: { pe: 4, uuid: rhex(6) } }, lvs: { 'rhel/root': { size: 16384 }, 'rhel/swap': { size: 2048 } },
    fsys: {}, mounts: [], swaps: [],
    tuned: 'virtual-guest', cron: {}, at: [], atNext: 1, procs: baseProcs(),
    boot: { entries: [], def: 0 }, cmdline: '',
    fp: { remotes: {}, apps: [] },
    journal: { mode: 'volatile' }, chronyApplied: [], log: [], avc: [],
    unitDirty: false, fstabDirty: false, emergency: false,
    sh: null, hist: [],
  };
  const G = { root: 0, bin: 1, daemon: 2, sys: 3, adm: 4, tty: 5, disk: 6, wheel: 10, users: 100, nobody: 65534, sshd: 74, chrony: 992, systemd_journal: 190 };
  for (const g in G) s.groups[g === 'systemd_journal' ? 'systemd-journal' : g] = { gid: G[g] };
  const sysU = (n, uid, gid, home, shell, gecos) => s.users[n] = { uid, gid, gecos: gecos || '', home, shell, groups: [], pw: null, locked: false, lastchg: 20400, min: 0, max: 99999, warn: 7, inact: null, expire: null };
  sysU('root', 0, 0, '/root', '/bin/bash', 'Super User'); sysU('bin', 1, 1, '/bin', '/sbin/nologin', 'bin'); sysU('daemon', 2, 2, '/sbin', '/sbin/nologin', 'daemon'); sysU('adm', 3, 4, '/var/adm', '/sbin/nologin', 'adm');
  sysU('nobody', 65534, 65534, '/', '/sbin/nologin', 'Kernel Overflow User'); sysU('sshd', 74, 74, '/usr/share/empty.sshd', '/sbin/nologin', 'Privilege-separated SSH'); sysU('chrony', 992, 992, '/var/lib/chrony', '/sbin/nologin', 'chrony system user');
  s.users.root.pw = phash('redhat');
  seedFiles(s); seedDocs(s);
  addUser(s, 'student', { uid: 1000, gecos: 'Student User', groups: ['wheel'] }); s.users.student.pw = phash('student');
  for (const n of ['sshd', 'chronyd', 'firewalld', 'crond', 'tuned', 'NetworkManager', 'auditd', 'rsyslog']) s.svc[n] = { en: true, act: true, masked: false };
  s.svc['systemd-journald'] = { en: true, act: true, masked: false, static: true };
  const ub = uuid(), ur = uuid(), us = uuid();
  s.fsys['/dev/vda1'] = { type: 'xfs', uuid: ub, label: '', size: 1024 };
  s.fsys['/dev/mapper/rhel-root'] = { type: 'xfs', uuid: ur, label: '', size: 16384 };
  s.fsys['/dev/mapper/rhel-swap'] = { type: 'swap', uuid: us, label: '', size: 2048 };
  s.fs['/etc/fstab'] = mkIno(s, 'f', { c: `\n#\n# /etc/fstab\n# Created by anaconda on Mon Dec  1 08:00:00 2026\n#\n# Accessible filesystems, by reference, are maintained under '/dev/disk/'.\n# See man pages fstab(5), findfs(8), mount(8) and/or blkid(8) for more info.\n#\n# After editing this file, run 'systemctl daemon-reload' to update systemd\n# units generated from this file.\n#\n/dev/mapper/rhel-root   /                       xfs     defaults        0 0\nUUID=${ub} /boot                   xfs     defaults        0 0\n/dev/mapper/rhel-swap   none                    swap    defaults        0 0\n` });
  const base = 'ro crashkernel=2G-64G:256M,64G-:512M resume=/dev/mapper/rhel-swap rd.lvm.lv=rhel/root rd.lvm.lv=rhel/swap rhgb quiet';
  s.boot.entries = [{ kernel: '/boot/vmlinuz-' + KVER, title: `${OSNAME} (${KVER}) 10.0 (Coughlan)`, args: base, id: rhex(32) + '-' + KVER }, { kernel: '/boot/vmlinuz-0-rescue-' + rhex(32), title: `${OSNAME} (0-rescue-${rhex(32)}) 10.0 (Coughlan)`, args: base, id: rhex(32) + '-0-rescue' }];
  for (const p in s.fs) { const n = s.ino[s.fs[p]]; if (!n.ctx) n.ctx = policyCtx(s, p); }
  s.ino[s.fs['/etc/passwd']].ctx = 'passwd_file_t'; s.ino[s.fs['/etc/shadow']].ctx = 'shadow_t';
  boot(s);
  s.log.push(...['systemd[1]: Started sshd.service - OpenSSH server daemon.', 'chronyd[812]: Selected source 172.25.254.254 (classroom.example.com)', 'systemd[1]: Reached target multi-user.target - Multi-User System.'].map(m => ({ u: m.split('[')[0], m, p: 6, t: s.clock - 60 })));
  return s;
}
function relabel(s, p) { const pre = p + '/'; for (const k in s.fs) if (k === p || k.startsWith(pre)) { const n = s.ino[s.fs[k]]; if (n) n.ctx = policyCtx(s, k); } }
function freshShell(s) { const u = s && s.loginUser && s.users[s.loginUser] ? s.loginUser : 'root'; const U = s && s.users[u]; return { user: u, cwd: U ? U.home : '/root', home: U ? U.home : '/root', uid: U ? U.uid : 0, umask: 0o022, vars: {}, stack: [], last: 0 }; }

// ---------- config file parsers ----------
function fstabEntries(s) {
  const t = tryRead(s, '/etc/fstab') || ''; const out = [];
  t.split('\n').forEach((l, idx) => { const x = l.trim(); if (!x || x[0] === '#') return; const f = x.split(/\s+/); out.push({ line: idx + 1, raw: l, spec: f[0], mp: f[1], type: f[2], opts: f[3] || 'defaults', dump: f[4], pass: f[5], bad: f.length < 3 }); });
  return out;
}
function journalConf(s) {
  let storage = 'auto';
  const files = ['/usr/lib/systemd/journald.conf', '/etc/systemd/journald.conf'];
  const dd = get(s, '/etc/systemd/journald.conf.d'); if (dd && dd.t === 'd') for (const f of children(s, '/etc/systemd/journald.conf.d')) if (f.endsWith('.conf')) files.push('/etc/systemd/journald.conf.d/' + f);
  for (const f of files) { const t = tryRead(s, f); if (!t) continue; for (const l of t.split('\n')) { const m = l.match(/^\s*Storage\s*=\s*(\w+)/); if (m) storage = m[1].toLowerCase(); } }
  return storage;
}
function journalApply(s) {
  const st = journalConf(s);
  if (st === 'persistent') { if (!get(s, '/var/log/journal')) { create(s, null, '/var/log/journal', 'd', { mode: 0o2755, g: 'systemd-journal' }); } s.journal.mode = 'persistent'; }
  else if (st === 'auto') s.journal.mode = get(s, '/var/log/journal') ? 'persistent' : 'volatile';
  else s.journal.mode = st === 'none' ? 'none' : 'volatile';
  if (s.journal.mode === 'persistent') { const mid = '/var/log/journal/' + (s.machineId || (s.machineId = rhex(32))); if (!get(s, mid)) create(s, null, mid, 'd', { mode: 0o2755, g: 'systemd-journal' }); }
}
function chronyServers(s) { const t = tryRead(s, '/etc/chrony.conf') || ''; const out = []; for (const l of t.split('\n')) { const m = l.match(/^\s*(server|pool|peer)\s+(\S+)(.*)$/); if (m) out.push({ kind: m[1], host: m[2], opts: m[3].trim() }); } return out; }
function seConfigMode(s) { const t = tryRead(s, '/etc/selinux/config') || ''; const m = t.match(/^\s*SELINUX\s*=\s*(\w+)\s*$/m); return m ? m[1].toLowerCase() : null; }

// ---------- boot ----------
function boot(s) {
  const errs = [];
  s.procs = baseProcs().concat((s.procs || []).filter(p => p.keep)); s.hostname.transient = null; s.emergency = false; s.conn = null; s.curTarget = s.defTarget;
  const sm = seConfigMode(s);
  s.se.mode = sm === 'permissive' ? 'permissive' : sm === 'disabled' ? 'disabled' : 'enforcing';
  if (!['enforcing', 'permissive', 'disabled'].includes(sm)) errs.push('SELinux: invalid SELINUX= value in /etc/selinux/config — system falls back to enforcing');
  for (const b in s.se.bools) s.se.bools[b][0] = s.se.bools[b][1];
  s.sysctl = sysctlBoot(s);
  // mounts
  for (const m of s.mounts) if (m.mat) for (const p of m.mat) rmPath(s, p);
  s.mounts = [{ src: '/dev/mapper/rhel-root', mp: '/', type: 'xfs', opts: 'rw,relatime,seclabel,attr2,inode64' }, { src: '/dev/vda1', mp: '/boot', type: 'xfs', opts: 'rw,relatime,seclabel' }];
  s.swaps = [];
  for (const e of fstabEntries(s)) {
    if (e.bad) { errs.push(`/etc/fstab line ${e.line}: parse error`); continue; }
    if (e.mp === '/' || e.mp === '/boot') continue;
    const nofail = /(^|,)nofail(,|$)/.test(e.opts); const noauto = /(^|,)noauto(,|$)/.test(e.opts);
    if (noauto) continue;
    if (e.type === 'swap') { const d = canon(s, e.spec); if (blockExists(s, d) && s.fsys[d] && s.fsys[d].type === 'swap') s.swaps.push(d); else if (!nofail) errs.push(`Timed out waiting for device ${e.spec} (swap).`); continue; }
    const r = mountOne(s, e.spec, e.mp, e.type, e.opts);
    if (r && !nofail) errs.push(`Failed to mount ${e.mp}: ${r}`);
  }
  // services
  for (const n in s.svc) { const v = s.svc[n]; v.act = !!(v.en && !v.masked); if (v.act) { const f = svcStartCheck(s, n); if (f) { v.act = false; v.failed = true; errs.push(`[FAILED] Failed to start ${n}.service — see 'systemctl status ${n}'`); } else v.failed = false; } }
  for (const f of unitFiles(s)) { if (f.endsWith('.timer')) { const st = s.svc[f] || (s.svc[f] = { en: false, act: false, masked: false }); st.act = !!st.en; } }
  s.fw.running = !!(s.svc.firewalld && s.svc.firewalld.act); s.fw.rt = clone(s.fw.perm);
  journalApply(s);
  s.chronyApplied = s.svc.chronyd && s.svc.chronyd.act ? chronyServers(s).map(x => x.host) : [];
  s.nm.active = {}; for (const c in s.nm.cons) if (s.nm.cons[c].autoconnect !== 'no') s.nm.active[c] = clone(s.nm.cons[c]);
  const e = s.boot.entries[s.boot.def] || s.boot.entries[0];
  s.cmdline = 'BOOT_IMAGE=(hd0,gpt2)/vmlinuz-' + KVER + ' root=/dev/mapper/rhel-root ' + e.args;
  s.sh = freshShell(s); s.unitDirty = false; s.fstabDirty = false;
  if (errs.length) s.emergency = true;
  return errs;
}
function unitFiles(s) { return children(s, '/etc/systemd/system').filter(f => /\.(service|timer)$/.test(f) && get(s, '/etc/systemd/system/' + f).t === 'f'); }
function unitKey(n) { n = String(n); if (n.endsWith('.service')) n = n.slice(0, -8); return n; }

// ---------- mounting ----------
function mountOne(s, spec, mp, type, opts) {
  opts = opts || 'defaults';
  const mpn = get(s, mp); if (!mpn) return `mount point ${mp} does not exist.`;
  if (mpn.t !== 'd') return `mount point ${mp} is not a directory.`;
  if (s.mounts.some(m => m.mp === mp)) return `${mp}: already mounted.`;
  if (/^nfs4?$/.test(type || '') || /^[^/]+:\//.test(spec)) {
    if (!pkgInstalled(s, 'nfs-utils')) return `bad option; for several filesystems (e.g. nfs, cifs) you might need a /sbin/mount.nfs helper program.`;
    const r = nfsLookup(spec); if (!r) return `special device ${spec} does not exist.`;
    if (r.err === 'resolve') return `mount.nfs: Failed to resolve server ${r.host}: Name or service not known`;
    if (r.err) return `mount.nfs: access denied by server while mounting ${spec}`;
    const mat = []; for (const f of r.files) { const p = jp(mp, f); if (!get(s, p)) { create(s, null, p, f.includes('.') ? 'f' : 'd', { u: 'nobody', g: 'nobody', ctx: 'nfs_t', c: f.includes('.') ? `(${f} from ${r.host})\n` : undefined }); mat.push(p); } }
    s.mounts.push({ src: `${r.host}:${r.path}`, mp, type: 'nfs4', opts: 'rw,relatime,vers=4.2,' + (opts === 'defaults' ? '' : opts + ',') + 'sec=sys', mat });
    return null;
  }
  const dev = canon(s, spec);
  if (!blockExists(s, dev)) return `special device ${spec} does not exist.`;
  const f = s.fsys[dev];
  if (!f || f.type === 'swap') return `wrong fs type, bad option, bad superblock on ${spec}, missing codepage or helper program, or other error.`;
  const t = (type || 'auto').toLowerCase();
  if (t !== 'auto' && t !== f.type && !(t === 'fat' && f.type === 'vfat')) return `wrong fs type, bad option, bad superblock on ${spec}, missing codepage or helper program, or other error.`;
  if (s.mounts.some(m => m.src === dev) && f.type === 'xfs') return `${dev} already mounted on ${s.mounts.find(m => m.src === dev).mp}.`;
  const o = opts.split(',').filter(x => x && x !== 'defaults');
  s.mounts.push({ src: dev, mp, type: f.type, opts: (o.includes('ro') ? 'ro' : 'rw') + ',relatime' + (f.type !== 'vfat' ? ',seclabel' : '') + (o.filter(x => x !== 'ro' && x !== 'rw').length ? ',' + o.filter(x => x !== 'ro' && x !== 'rw').join(',') : '') });
  return null;
}
// ---------- autofs ----------
function autofsMaps(s) {
  const lines = [];
  const add = t => { if (t) for (const l of t.split('\n')) { const x = l.trim(); if (x && x[0] !== '#' && x[0] !== '+') lines.push(x); } };
  add(tryRead(s, '/etc/auto.master'));
  const d = get(s, '/etc/auto.master.d'); if (d && d.t === 'd') for (const f of children(s, '/etc/auto.master.d')) if (f.endsWith('.autofs')) add(tryRead(s, '/etc/auto.master.d/' + f));
  const out = [];
  for (const l of lines) { const f = l.split(/\s+/); if (f.length < 2) continue; const map = f[1].replace(/^file:/, ''); const t = tryRead(s, map); if (t == null) { out.push({ mp: f[0], map, missing: true }); continue; }
    for (const ml of t.split('\n')) { const x = ml.trim(); if (!x || x[0] === '#') continue; const p = x.split(/\s+/); let key = p[0], opts = '', loc = p[1]; if (p[1] && p[1][0] === '-') { opts = p[1]; loc = p[2]; } out.push({ mp: f[0], map, key, opts, loc }); } }
  return out;
}
function autofsResolve(s, path) {
  if (!pkgInstalled(s, 'autofs') || !s.svc.autofs || !s.svc.autofs.act) return null;
  for (const e of autofsMaps(s)) {
    if (e.missing || !e.loc) continue;
    if (e.mp === '/-') { if (path === e.key || path.startsWith(e.key + '/')) return { mp: e.key, src: e.loc, opts: e.opts }; continue; }
    if (path.startsWith(e.mp + '/')) { const key = path.slice(e.mp.length + 1).split('/')[0]; if (e.key === key || e.key === '*') return { mp: jp(e.mp, key), src: e.loc.replace(/&/g, key), opts: e.opts, base: e.mp }; }
  }
  return null;
}
let AFS_BUSY = false;
function autofsTouch(s, path) {
  if (AFS_BUSY) return false; AFS_BUSY = true;
  try { return autofsTouch2(s, path); } finally { AFS_BUSY = false; }
}
function autofsTouch2(s, path) {
  const r = autofsResolve(s, path); if (!r) return false;
  if (s.mounts.some(m => m.mp === r.mp)) return false;
  const lk = nfsLookup(r.src.replace(/^:/, '')); if (!lk || lk.err) return false;
  if (r.base && !lget(s, r.base)) { mkdirp(s, null, r.base); }
  if (!lget(s, r.mp)) mkdirp(s, null, r.mp);
  return mountOne(s, r.src, r.mp, 'nfs', r.opts.replace(/^-/, '').replace(/fstype=\w+,?/, '') || 'defaults') === null;
}
// ---------- service start checks ----------
function httpdPorts(s) { const out = []; const t = tryRead(s, '/etc/httpd/conf/httpd.conf') || ''; const confd = get(s, '/etc/httpd/conf.d') ? children(s, '/etc/httpd/conf.d').filter(f => f.endsWith('.conf')).map(f => tryRead(s, '/etc/httpd/conf.d/' + f) || '') : []; for (const txt of [t, ...confd]) for (const l of txt.split('\n')) { const m = l.match(/^\s*Listen\s+(?:[\d.]+:)?(\d+)/i); if (m) out.push(+m[1]); } return out; }
function httpdDocRoot(s) { const t = tryRead(s, '/etc/httpd/conf/httpd.conf') || ''; let r = '/var/www/html'; for (const l of t.split('\n')) { const m = l.match(/^\s*DocumentRoot\s+"?([^"\s]+)"?/i); if (m) r = m[1]; } const confd = get(s, '/etc/httpd/conf.d') ? children(s, '/etc/httpd/conf.d') : []; for (const f of confd) { const tx = tryRead(s, '/etc/httpd/conf.d/' + f) || ''; const m = tx.match(/^\s*DocumentRoot\s+"?([^"\s]+)"?/im); if (m && f.endsWith('.conf')) r = m[1]; } return r; }
function sePortHas(s, type, port, proto) { const l = s.se.ports[type] || []; return l.some(x => { const [pr, r] = x.split('/'); if (pr !== (proto || 'tcp')) return false; const [a, b] = r.split('-').map(Number); return b ? port >= a && port <= b : port === a; }); }
function svcStartCheck(s, n) {
  if (n === 'httpd') {
    for (const p of httpdPorts(s)) if (s.se.mode === 'enforcing' && !sePortHas(s, 'http_port_t', p)) { s.avc.push(`type=AVC msg=audit(${s.clock}.123:412): avc:  denied  { name_bind } for  pid=2210 comm="httpd" src=${p} scontext=system_u:system_r:httpd_t:s0 tcontext=system_u:object_r:${p === 22 ? 'ssh_port_t' : 'unreserved_port_t'}:s0 tclass=tcp_socket permissive=0`); return `(13)Permission denied: AH00072: make_sock: could not bind to address [::]:${p}\nno listening sockets available, shutting down`; }
    if (!httpdPorts(s).length) return 'AH00534: httpd: Configuration error: No MPM loaded / no Listen directive.';
  }
  if (n === 'autofs') { for (const e of autofsMaps(s)) if (e.missing) return `autofs: lookup(file): file map ${e.map} missing or not readable`; }
  return null;
}
