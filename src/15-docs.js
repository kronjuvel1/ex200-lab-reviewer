// ===================== SYSTEM DOCUMENTATION: man sections, man -k / apropos, whatis =====================
// MAN (08-cmd-misc.js) holds a description and examples per page. Here every page also gets its
// manual section, and pages that share a name across sections (crontab(1) and crontab(5)) are kept apart.
const MAN_SECTION = { passwd: 1, chage: 1, crontab: 1, at: 1, find: 1, tar: 1, flatpak: 1, 'ssh-keygen': 1, 'ssh-copy-id': 1, setfacl: 1, chmod: 1, journalctl: 1, systemctl: 1, 'firewall-cmd': 1, nmcli: 1, renice: 1, 'tuned-adm': 8, autofs: 5, 'auto.master': 5, 'journald.conf': 5, 'systemd.timer': 5, 'systemd.time': 7, 'chrony.conf': 5, sudoers: 5, fstab: 5 };
const MAN_EXTRA = [
  ['crontab', 5, 'files used to schedule the execution of programs', 'minute hour day-of-month month day-of-week [user] command\n*/5 * * * * /usr/local/bin/check.sh\n(/etc/crontab and /etc/cron.d/* have the extra user field)'],
  ['passwd', 5, 'password file', 'name:password:UID:GID:GECOS:directory:shell'],
  ['shadow', 5, 'shadowed password file', 'name:hash:lastchg:min:max:warn:inactive:expire:'],
  ['group', 5, 'user group file', 'group_name:password:GID:user_list'],
  ['hosts', 5, 'static table lookup for hostnames', '172.25.250.11  serverb.lab.example.com serverb'],
  ['resolv.conf', 5, 'resolver configuration file', 'search lab.example.com\nnameserver 172.25.250.254'],
  ['sshd_config', 5, 'OpenSSH daemon configuration file', 'PermitRootLogin prohibit-password\nPasswordAuthentication yes\n(drop-ins: /etc/ssh/sshd_config.d/*.conf)'],
  ['ssh_config', 5, 'OpenSSH client configuration file', 'Host serverb\n    User natasha\n    StrictHostKeyChecking accept-new'],
  ['ssh', 1, 'OpenSSH remote login client', 'ssh natasha@serverb\nssh serverb hostname'],
  ['scp', 1, 'OpenSSH secure file copy', 'scp file.txt natasha@serverb:/tmp/\nscp -r serverb:/etc/app /root/'],
  ['sftp', 1, 'OpenSSH secure file transfer', 'sftp natasha@serverb'],
  ['rsync', 1, 'a fast, versatile, remote (and local) file-copying tool', 'rsync -av /srv/data/ serverb:/srv/data/'],
  ['systemd.unit', 5, 'Unit configuration', '[Unit]\nDescription=...\n[Install]\nWantedBy=multi-user.target'],
  ['systemd.special', 7, 'Special systemd units', 'default.target, multi-user.target, graphical.target, rescue.target, emergency.target'],
  ['bootup', 7, 'System bootup process', 'systemd.unit=rescue.target on the kernel command line boots into rescue mode once'],
  ['kernel-command-line', 7, 'Kernel command line parameters', 'systemd.unit=multi-user.target\nrd.break\ninit=/bin/bash'],
  ['semanage-fcontext', 8, 'SELinux Policy Management file context tool', 'semanage fcontext -a -t httpd_sys_content_t "/srv/web(/.*)?"\nrestorecon -Rv /srv/web'],
  ['semanage-port', 8, 'SELinux Policy Management port mapping tool', 'semanage port -a -t http_port_t -p tcp 82'],
  ['semanage-boolean', 8, 'SELinux Policy Management boolean tool', 'semanage boolean -l | grep httpd'],
  ['selinux', 8, 'NSA Security-Enhanced Linux (SELinux)', 'getenforce\nsetenforce 0|1\n/etc/selinux/config: SELINUX=enforcing'],
  ['nmcli-examples', 7, 'usage examples of nmcli', 'nmcli con mod enp1s0 ipv4.addresses 172.25.250.10/24 ipv4.method manual\nnmcli con up enp1s0'],
  ['dnf', 8, 'DNF Package Management Utility', 'dnf install httpd\ndnf update tuned\ndnf install http://host/path/pkg.rpm'],
  ['yum.conf', 5, 'DNF/YUM configuration and .repo file format', '[repo-id]\nname=...\nbaseurl=http://...\nenabled=1\ngpgcheck=1\ngpgkey=file:///etc/pki/rpm-gpg/...'],
  ['lvremove', 8, 'Remove logical volume(s) from the system', 'lvremove -y datavg/datalv'],
  ['vgremove', 8, 'Remove volume group(s)', 'vgremove datavg'],
  ['pvremove', 8, 'Remove LVM label(s) from physical volume(s)', 'pvremove /dev/vdb1'],
  ['umask', 1, 'set file mode creation mask (bash builtin)', 'umask 027  (in ~/.bashrc for one user)'],
  ['man', 1, 'an interface to the system reference manuals', 'man 5 crontab\nman -k crontab   (= apropos)\nSections: 1 user commands, 5 file formats, 7 overviews, 8 admin commands'],
  ['apropos', 1, 'search the manual page names and descriptions', 'apropos "file context"'],
];
function manPages() {
  const out = Object.entries(MAN).map(([n, v]) => ({ n, sec: MAN_SECTION[n] || 8, d: v[0], ex: v[1] }));
  for (const [n, sec, d, ex] of MAN_EXTRA) { const i = out.findIndex(p => p.n === n && p.sec === sec); if (i >= 0) out[i] = { n, sec, d, ex }; else out.push({ n, sec, d, ex }); }
  return out.sort((a, b) => a.n.localeCompare(b.n) || a.sec - b.sec);
}
const SEC_TITLE = { 1: 'User Commands', 5: 'File Formats Manual', 7: 'Miscellaneous Information Manual', 8: "System Manager's Manual" };
const whatisLine = p => `${p.n} (${p.sec})`.padEnd(24) + ` - ${p.d}`;
function apropos(c, q) {
  q = String(q || '').toLowerCase(); if (!q) return { e: 'apropos what?\n', code: 1 };
  const l = manPages().filter(p => p.n.toLowerCase().includes(q) || p.d.toLowerCase().includes(q));
  if (!l.length) return { e: `${q}: nothing appropriate.\n`, code: 16 };
  c.out(l.map(whatisLine).join('\n') + '\n'); return 0;
}
CMD.apropos = c => apropos(c, c.a.filter(x => x[0] !== '-').join(' '));
CMD.whatis = c => { let code = 0; for (const t of c.a.filter(x => x[0] !== '-')) { const l = manPages().filter(p => p.n === t); if (l.length) c.out(l.map(whatisLine).join('\n') + '\n'); else { c.line(`${t}: nothing appropriate.`); code = 16; } } return code; };
CMD.man = c => {
  if (c.a.includes('-k')) return apropos(c, c.a.filter(x => x !== '-k').join(' '));
  if (c.a.includes('-f')) return CMD.whatis(Object.assign(c, { a: c.a.filter(x => x !== '-f') }));
  const a = c.a.filter(x => x[0] !== '-'); if (!a.length) return { e: 'What manual page do you want?\nFor example, try \'man man\'.\n', code: 1 };
  let sec = null; if (a.length > 1 && /^\d[a-z]?$/.test(a[0])) sec = parseInt(a.shift(), 10);
  let t = a[0]; const m = t.match(/^(.+)\.(\d)$/); if (m && !sec) { t = m[1]; sec = +m[2]; }
  const pages = manPages().filter(p => p.n === t && (sec == null || p.sec === sec));
  if (!pages.length) { if (sec == null && CMD[t]) pages.push({ n: t, sec: 1, d: 'see the command itself with --help', ex: '' }); else return { e: sec != null ? `No manual entry for ${t} in section ${sec}\n` : `No manual entry for ${t}\n`, code: 16 }; }
  const p = pages[0]; const others = manPages().filter(x => x.n === t && x.sec !== p.sec);
  c.out(`${t.toUpperCase()}(${p.sec})${' '.repeat(Math.max(4, 30 - t.length))}${SEC_TITLE[p.sec] || ''}\n\nNAME\n       ${t} - ${p.d}\n\n${p.ex ? 'EXAMPLES\n' + p.ex.split('\n').map(x => '       ' + x).join('\n') + '\n\n' : ''}${others.length ? 'SEE ALSO\n       ' + others.map(x => `${x.n}(${x.sec})`).join(', ') + '\n' : ''}`);
  return 0;
};
CMD.info = CMD.man;
// A small /usr/share/doc tree: packages ship README files and example configuration there.
const DOCS = {
  '/usr/share/doc/chrony/README': 'chrony is a versatile implementation of the Network Time Protocol (NTP).\nSee chrony.conf(5) and the example files in this directory.\n',
  '/usr/share/doc/chrony/examples/chrony.conf.example1': '# Use public NTP servers from the pool.ntp.org project.\npool pool.ntp.org iburst\ndriftfile /var/lib/chrony/drift\nmakestep 1.0 3\nrtcsync\n',
  '/usr/share/doc/chrony/examples/chrony.conf.example2': '# Use a local NTP server\nserver ntp.example.com iburst\ndriftfile /var/lib/chrony/drift\nmakestep 1.0 3\nrtcsync\nallow 192.168.0.0/16\nlogdir /var/log/chrony\n',
  '/usr/share/doc/sudo/examples/sudoers': '#\n# Sample /etc/sudoers file.\n#\n# User alias specification\nUser_Alias\tFULLTIMERS = millert, mikef, dowdy\n# Cmnd alias specification\nCmnd_Alias\tSHUTDOWN = /usr/sbin/shutdown\n# Runas alias specification\nRunas_Alias\tOP = root, operator\n# User privilege specification\nroot\tALL = (ALL) ALL\n%wheel\tALL = (ALL) ALL\nFULLTIMERS\tALL = NOPASSWD: ALL\n',
  '/usr/share/doc/sudo/README.md': 'Sudo is a program designed to allow a sysadmin to give limited root privileges to users.\nExample policies are in the examples/ directory.\n',
  '/usr/share/doc/autofs/README': 'autofs mounts file systems on demand. See auto.master(5) and autofs(5).\nExamples: /usr/share/doc/autofs/examples/\n',
  '/usr/share/doc/autofs/examples/auto.misc': '#\n# This is an automounter map and it has the following format\n# key [ -mount-options-separated-by-comma ] location\n#\ncd\t\t-fstype=iso9660,ro,nosuid,nodev\t:/dev/cdrom\nremote\t\t-rw,soft\t\tclassroom.example.com:/exports/share\n',
  '/usr/share/doc/firewalld/README.md': 'firewalld provides a dynamically managed firewall. Use firewall-cmd --permanent, then firewall-cmd --reload.\n',
  '/usr/share/doc/openssh/README': 'OpenSSH: ssh(1), scp(1), sftp(1), ssh-keygen(1), sshd_config(5).\n',
};
function seedDocs(s) { for (const p in DOCS) if (!get(s, p)) { mkdirp(s, null, dirname(p)); writeFile(s, null, p, DOCS[p]); const n = get(s, p); n.ctx = 'usr_t'; } }
API._.seedDocs = seedDocs; API._.DOCS = DOCS;
API._.PKGS = PKGS; API._.pkgVer = pkgVer;
