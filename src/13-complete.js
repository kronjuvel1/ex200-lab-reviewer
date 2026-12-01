// ===================== TAB COMPLETION (bash-completion style, per command) =====================
// complete(s, line) -> { before, word, cands, common, display }
//   cands: full replacement strings for `word` (with trailing ' ' or '/' like bash)
//   display: what bash would print in the candidate listing
const CMP_DEVS = s => { const l = []; for (const d in s.disks) { l.push(d); for (const p of s.disks[d].parts) l.push(partDev(d, p.n)); } return l; };
const CMP_LVPATHS = s => Object.keys(s.lvs).map(k => '/dev/' + k);
const CMP_BLOCK = s => CMP_DEVS(s).concat(CMP_LVPATHS(s), Object.keys(s.lvs).map(lvDev));
const CMP_UNITS = (s, filt) => { const names = new Set(Object.keys(SVC_DESC).concat(Object.keys(s.svc))); for (const f of get(s, '/etc/systemd/system') ? children(s, '/etc/systemd/system') : []) if (/\.(service|timer|socket)$/.test(f)) names.add(f.replace(/\.service$/, '')); return [...names].filter(n => !filt || filt(s.svc[n] || { en: false, act: false })).map(n => /\.(timer|socket|target|mount|path)$/.test(n) ? n : n + '.service'); };
const CMP_TARGETS = ['multi-user.target', 'graphical.target', 'rescue.target', 'emergency.target', 'default.target', 'reboot.target', 'poweroff.target'];
const CMP_CONS = s => Object.keys(s.nm.cons);
const CMP_HOSTS = s => [...new Set(hostsEntries(s).map(e => e[0]).concat(Object.keys(DNS), s.peerName ? [] : Object.keys(PEERS), [curHostname(s), 'localhost']))];
const CMP_SHELLS = s => linesOf(tryRead(s, '/etc/shells') || '/bin/bash\n/bin/sh\n/sbin/nologin\n').filter(l => l && l[0] !== '#');
const CMP_SIGS = ['HUP', 'INT', 'QUIT', 'KILL', 'TERM', 'CONT', 'STOP', 'USR1', 'USR2'];
const CMP_FSTYPES = ['xfs', 'ext4', 'ext3', 'vfat', 'nfs', 'nfs4', 'swap', 'tmpfs', 'iso9660', 'auto'];
const CMP_MOUNTPTS = s => [...new Set(s.mounts.map(m => m.mp).concat(fstabEntries(s).filter(e => !e.bad && e.mp && e.mp[0] === '/').map(e => e.mp)))];
const CMP_PROCS = s => s.procs.map(p => String(p.pid));
const CMP_PNAMES = s => [...new Set(s.procs.map(p => basename(p.cmd.split(' ')[0]).replace(/[:\[\]]/g, '')))];
const CMP_ZONES = ['block', 'dmz', 'drop', 'external', 'home', 'internal', 'nm-shared', 'public', 'trusted', 'work'];
const CMP_PRIOS = ['emerg', 'alert', 'crit', 'err', 'warning', 'notice', 'info', 'debug'];
const CMP_SETYPES = () => SE_TYPES;
const CMP_CMDS = s => Object.keys(CMD).concat(Object.keys(ALIASES).filter(k => !/\s/.test(k)), ['cd', 'echo', 'export', 'pwd', 'read', 'test', 'source', 'exit', 'history', 'type', 'alias', 'unset', 'if', 'for', 'while', 'case', 'function']).filter(k => !k.startsWith('__') && !/_mk|_set|grub2_|free2/.test(k) && (!CMD_PKG[k] || pkgInstalled(s, CMD_PKG[k]))).concat(['grub2-mkconfig', 'grub2-set-default']);
const NM_PROPS = ['connection.id', 'connection.autoconnect', 'connection.interface-name', 'ipv4.method', 'ipv4.addresses', 'ipv4.gateway', 'ipv4.dns', 'ipv4.dns-search', 'ipv4.ignore-auto-dns', 'ipv6.method', 'ipv6.addresses', 'ipv6.gateway', 'ipv6.dns', 'ipv6.dns-search', '+ipv4.addresses', '-ipv4.addresses', '+ipv4.dns', '-ipv4.dns', '+ipv6.addresses', '+ipv6.dns'];

// option lists for commands whose non-option args are just files
const OPTS = {
  ls: '-a -A -d -h -i -l -L -n -r -R -s -S -t -u -Z -1 --all --color= --directory --human-readable --inode --context --sort= --time-style=',
  cp: '-a -b -d -f -i -l -L -n -p -P -r -R -s -t -u -v -Z --archive --backup --force --interactive --no-clobber --parents --preserve= --recursive --update --verbose --context',
  mv: '-b -f -i -n -t -u -v -Z --backup --force --interactive --no-clobber --update --verbose',
  rm: '-d -f -i -I -r -R -v --force --interactive --recursive --dir --verbose --preserve-root',
  mkdir: '-m -p -v -Z --mode= --parents --verbose --context', rmdir: '-p -v --ignore-fail-on-non-empty --parents --verbose',
  touch: '-a -c -d -m -r -t --date= --no-create --reference=', ln: '-b -f -i -n -r -s -t -v --force --symbolic --relative --verbose',
  cat: '-A -b -e -E -n -s -t -T -v --number --show-all --squeeze-blank', head: '-c -n -q -v --bytes= --lines=', tail: '-c -f -F -n -q -v --bytes= --follow --lines=',
  grep: '-A -B -C -c -E -e -F -f -h -H -i -l -L -n -o -q -r -R -s -v -w -x --color= --count --extended-regexp --fixed-strings --ignore-case --include= --exclude= --invert-match --line-number --recursive --word-regexp',
  find: '-name -iname -type -user -group -nouser -nogroup -perm -size -mtime -mmin -atime -ctime -newer -maxdepth -mindepth -inum -links -empty -exec -execdir -ok -print -print0 -printf -ls -delete -path -regex -not -and -or -xdev -context',
  chmod: '-c -f -R -v --changes --recursive --reference= --silent --verbose', chown: '-c -f -h -R -v --changes --dereference --from= --recursive --reference= --verbose', chgrp: '-c -f -h -R -v --changes --recursive --reference= --verbose',
  tar: '-A -c -C -f -j -J -p -r -t -u -v -x -z --acls --selinux --xattrs --create --extract --list --file= --gzip --bzip2 --xz --directory= --exclude= --preserve-permissions --verbose --one-file-system --numeric-owner',
  setfacl: '-b -d -k -m -M -n -R -x -X --modify= --remove= --remove-all --remove-default --recursive --set= --default --test', getfacl: '-a -c -d -e -E -n -p -R -s -t --absolute-names --access --default --omit-header --recursive --skip-base',
  restorecon: '-F -i -n -p -R -r -v -e -f -W', chcon: '-h -R -t -u -r -l -v --reference= --type= --user= --role= --recursive --verbose', ls_Z: '',
  sort: '-b -d -f -g -h -k -M -n -o -r -R -s -t -u -V --field-separator= --key= --numeric-sort --reverse --unique', uniq: '-c -d -D -f -i -s -u -w --count --repeated --unique --ignore-case',
  cut: '-b -c -d -f -s --bytes= --characters= --delimiter= --fields= --complement --only-delimited', wc: '-c -l -L -m -w --bytes --chars --lines --words', du: '-a -b -c -d -h -k -m -s -x --apparent-size --max-depth= --summarize --human-readable', df: '-a -h -H -i -k -l -P -t -T -x --human-readable --inodes --local --output= --print-type --type=',
  stat: '-c -f -L -t --format= --printf= --file-system --terse', diff: '-a -b -B -c -i -N -q -r -s -u -w -y --brief --recursive --unified --side-by-side', tee: '-a -i --append', xargs: '-0 -a -d -E -I -L -n -P -p -r -t --null --max-args= --no-run-if-empty --verbose',
  sed: '-E -e -f -i -n -r -s -z --expression= --in-place --quiet --regexp-extended', awk: '-F -f -v --field-separator --assign', date: '-d -I -R -s -u --date= --iso-8601 --rfc-3339= --set= --utc +%F +%T +%s',
  du_: '', ps: '-A -a -C -e -f -F -H -l -o -p -u -U -x aux --sort= --forest --no-headers', ssh: '-4 -6 -A -C -F -i -J -l -L -N -o -p -q -R -t -T -v -X -Y', scp: '-3 -4 -6 -C -i -l -o -P -p -q -r -v',
  'ssh-keygen': '-b -C -E -f -F -l -N -p -q -R -t -y', 'ssh-copy-id': '-f -i -n -o -p', curl: '-f -I -k -L -o -O -s -S -u -v -X --head --insecure --location --output --silent --user --verbose', wget: '-c -O -q -r -P --continue --output-document= --quiet',
  id: '-a -g -G -n -r -u -Z --group --groups --name --user --context', mount: '-a -B -f -l -n -o -r -R -t -v -w --all --bind --fake --options= --read-only --rbind --types= --verbose', umount: '-a -f -l -n -R -r -t -v --all --force --lazy --recursive',
  lsblk: '-a -b -d -f -l -m -n -o -p -P -r -S -t --all --bytes --fs --list --noheadings --output= --paths --perms --raw', blkid: '-c -i -k -l -L -o -p -s -t -U -g', findmnt: '-a -A -D -f -l -m -n -o -r -s -t -T --fstab --kernel --list --mtab --output= --raw --source= --target= --types= --verify',
  free: '-b -g -h -k -m -t -w --human --mega --giga --total', top: '-b -c -d -H -i -n -o -p -u', df_: '', tree: '-a -d -f -h -i -L -p -u -g -C -P -Z', history: '-a -c -d -n -r -w',
  echo: '-e -E -n', printf: '', read: '-a -d -e -n -p -r -s -t -u', export: '-f -n -p', type: '-a -f -P -p -t', which: '-a --all --skip-alias', mkswap: '-c -f -L -p -U --check --force --label= --uuid=', swapon: '-a -d -e -f -p -s --all --discard --ifexists --priority= --show --summary', swapoff: '-a -v --all --verbose',
  'mkfs.xfs': '-b -d -f -i -K -l -L -m -n -N -q -r -s', 'mkfs.ext4': '-b -c -E -F -g -G -i -I -j -J -l -L -m -M -n -N -o -O -q -r -S -t -T -U -v', 'mkfs.vfat': '-F -n -I -v', mkfs: '-t -V', xfs_growfs: '-d -D -l -L -n -r -R -x', resize2fs: '-d -f -F -M -p -P -s -S -z', tune2fs: '-c -C -e -E -f -g -i -I -j -l -L -m -o -O -r -T -u -U', xfs_admin: '-c -f -j -l -L -p -u -U', wipefs: '-a -b -f -J -n -o -p -q -t --all --force --no-act',
  partprobe: '-d -s -h -v', blockdev: '--getsize64 --getsz --getss --getbsz --getro --rereadpt --flushbufs --report --setro --setrw', growpart: '--dry-run --free-percent= --fudge= --update=', dd: 'bs= count= if= of= status=progress conv=fsync seek= skip=',
  kill: '-l -L -s -n -1 -2 -9 -15 -HUP -INT -KILL -TERM -STOP -CONT', killall: '-e -I -i -l -q -r -s -u -v -w -9 -15 --exact --ignore-case --signal= --user=', pkill: '-c -e -f -g -G -i -n -o -P -s -t -u -U -x -9 -15 --signal=', pgrep: '-a -c -d -f -g -G -i -l -n -o -P -s -t -u -U -v -w -x --list-name --list-full',
  nice: '-n --adjustment=', renice: '-g -n -p -u --priority', sudo: '-A -b -E -e -g -H -h -i -K -k -l -n -P -p -s -U -u -V -v --list --login --preserve-env --shell --user=', su: '- -c -g -G -l -m -p -s -P --command= --login --shell= --pty',
  useradd: '-b -c -d -D -e -f -g -G -k -K -l -m -M -N -o -p -r -s -u -U -Z --base-dir --comment --home-dir --expiredate --inactive --gid --groups --create-home --no-create-home --password --system --shell --uid --user-group',
  usermod: '-a -A -c -d -e -f -g -G -l -L -m -o -p -s -u -U -Z --append --comment --home --expiredate --inactive --gid --groups --login --lock --move-home --password --shell --uid --unlock', userdel: '-f -r -Z --force --remove', groupadd: '-f -g -K -o -p -r -U --force --gid --non-unique --password --system --users', groupmod: '-g -n -o -p -U -a --gid --new-name --users --append', groupdel: '-f --force',
  passwd: '-d -e -f -i -k -l -n -S -u -w -x --stdin --status --delete --expire --lock --unlock', chage: '-d -E -h -i -I -l -m -M -W --lastday --expiredate --inactive --list --mindays --maxdays --warndays', gpasswd: '-a -A -d -M -r -R --add --delete --members --administrators',
  journalctl: '-a -b -D -e -f -g -k -n -o -p -q -r -S -t -u -U -x --boot --catalog --disk-usage --dmesg --follow --grep= --identifier= --lines= --list-boots --no-pager --output= --priority= --reverse --since= --unit= --until= --vacuum-size= --vacuum-time= --verify --flush --rotate',
  crontab: '-e -i -l -r -s -T -u -V', at: '-c -d -f -l -m -M -q -r -t -v', atq: '-q -V', fdisk: '-b -c -h -l -L -o -s -t -u -w -x --list --type=', gdisk: '-l', parted: '-a -f -h -l -m -s -v --align= --list --script',
  pvcreate: '-f -u -v -y --dataalignment --force --uuid --yes --setphysicalvolumesize', vgcreate: '-A -l -p -s -v -y --physicalextentsize --maxlogicalvolumes --yes', vgextend: '-A -f -v -y', vgreduce: '-a -A -f -v --removemissing --all', lvcreate: '-A -C -i -I -l -L -n -p -r -s -T -V -v -y --extents= --size= --name= --snapshot --thin --yes --type=', lvextend: '-A -f -i -I -l -L -n -r -v --extents= --size= --resizefs', lvreduce: '-A -f -l -L -n -r -v --extents= --size= --resizefs', lvresize: '-A -f -l -L -n -r -v --extents= --size= --resizefs', lvremove: '-A -f -v -y --force --yes', vgremove: '-f -v -y --force', pvremove: '-f -ff -v -y', pvs: '-a -o -O -v --units', vgs: '-a -o -O -v --units', lvs: '-a -o -O -v --units', pvdisplay: '-c -m -s -v', vgdisplay: '-A -c -s -v', lvdisplay: '-a -c -m -v',
  grubby: '--add-kernel= --args= --remove-args= --copy-default --default-index --default-kernel --default-title --info= --initrd= --make-default --remove-kernel= --set-default= --set-default-index= --title= --update-kernel=',
  semanage: '-a -d -m -l -C -D -n -N -e -f -p -r -s -t --add --delete --modify --list --noreload --equal= --ftype= --proto= --range= --seuser= --type= --locallist --extract',
  setsebool: '-N -P -V', getsebool: '-a', sestatus: '-b -v', setenforce: '', getenforce: '', sealert: '-a -b -l -s', ausearch: '-a -c -f -i -k -m -p -sc -se -ts -te -ua -x --input --raw', audit2allow: '-a -b -i -l -M -R -w', semodule: '-B -d -D -e -i -l -r -R -X --build --disable --enable --install= --list-modules= --remove=',
  firewall_cmd: '', hostnamectl: '--pretty --static --transient --no-ask-password -H', timedatectl: '--adjust-system-clock --monitor --no-ask-password --value -a', 'tuned-adm': '-a -h -v', sysctl: '-a -A -e -n -N -p -q -w --all --load= --names --quiet --system --values --write',
  rpm: '-a -c -d -e -F -h -i -K -l -q -R -U -V -v --all --changelog --configfiles --docfiles --erase --file --hash --import --info --install --list --nodeps --provides --query --requires --scripts --upgrade --verify --whatprovides --whatrequires --checksig',
  flatpak: '--user --system --installation= -y --noninteractive --verbose -h', chronyc: '-a -c -h -n -m -4 -6', ip: '-4 -6 -br -brief -c -color -d -details -j -json -o -oneline -s -statistics', ss: '-4 -6 -a -e -l -m -n -o -p -r -s -t -u -x -Z -H --all --listening --numeric --processes --tcp --udp --unix',
  ping: '-4 -6 -c -i -I -n -q -s -t -W -w', nmcli: '-a -c -e -f -g -h -m -p -s -t -v -w --ask --colors --escape --fields --get-values --mode --pretty --show-secrets --terse --wait', man: '-a -f -k -K -l -w', tracepath: '-4 -6 -b -l -m -n -p', traceroute: '-4 -6 -I -T -U -m -n -p -q -w', nc: '-4 -6 -l -k -n -p -u -v -w -z', ncat: '-4 -6 -l -k -n -p -u -v -w -z',
  md5sum: '-b -c -t --check --quiet --status --strict -w', sha256sum: '-b -c -t --check --quiet --status --strict -w', sha1sum: '-b -c -t --check --quiet --status --strict -w', base64: '-d -i -w --decode --ignore-garbage --wrap=', nl: '-b -d -f -h -i -l -n -s -v -w', paste: '-d -s -z --delimiters= --serial', comm: '-1 -2 -3 --check-order --output-delimiter=', column: '-c -J -n -N -o -s -t -x', split: '-a -b -C -d -l -n --additional-suffix= --bytes= --lines= --numeric-suffixes', fold: '-b -s -w', expand: '-i -t', shuf: '-e -i -n -o -r', cmp: '-b -i -l -n -s', install: '-b -C -d -D -g -m -o -p -s -t -T -v -Z', mktemp: '-d -p -q -t -u --directory --dry-run --tmpdir=', chattr: '-R -V -f +i -i +a -a =', lsattr: '-a -d -l -R -v',
  zip: '-0 -9 -d -e -j -m -q -r -T -u -v -x', unzip: '-d -l -n -o -p -q -t -v -x -Z', gzip: '-1 -9 -c -d -f -k -l -n -q -r -t -v --best --decompress --fast --keep --stdout', bzip2: '-1 -9 -c -d -f -k -q -s -t -v -z', xz: '-0 -9 -c -d -e -f -k -l -q -T -t -v -z',
  dnf: '-4 -6 -b -C -c -d -e -h -q -R -v -x -y --allowerasing --assumeno --assumeyes --best --cacheonly --disablerepo= --enablerepo= --exclude= --installroot= --nobest --nodocs --nogpgcheck --noplugins --refresh --releasever= --repo= --repofrompath= --setopt= --skip-broken --downloadonly --downloaddir=',
  systemctl: '-a -l -q -t --all --failed --force --full --no-legend --no-pager --now --plain --property= --quiet --state= --system --type= --user --value', reboot: '-f -w --force --grub', nmtui: '-h --help',
  watch: '-b -c -d -e -g -n -p -t -x --interval= --differences --no-title', timeout: '-k -s -v --kill-after= --signal= --preserve-status', nohup: '--help --version', time: '-p', strace: '-c -e -f -o -p -s -t -tt -T -v -y', lsof: '-a -c -i -n -P -p -t -u +D', fuser: '-a -c -i -k -m -n -s -u -v -4 -6',
  'systemd-run': '--collect --description= --on-active= --on-boot= --on-calendar= --on-unit-active= --property= --pty --quiet --remain-after-exit --scope --service-type= --setenv= --timer-property= --uid= --unit= --user --wait -t -P -q -u', 'systemd-cat': '-p -t --identifier= --priority= --level-prefix=', 'systemd-tmpfiles': '--boot --cat-config --clean --create --exclude-prefix= --prefix= --remove', 'systemd-escape': '-p -u --mangle --path --suffix= --template= --unescape',
  fixfiles: '-B -C -F -f -N -T -v -M', faillock: '--dir --reset --user', 'update-crypto-policies': '--check --is-applied --no-reload --set --show', authselect: '--force --quiet --backup= --nobackup', exportfs: '-a -f -i -o -r -s -u -v', dracut: '-a -d -f -H -I -k -m -o -v --add= --force --hostonly --kver= --list-modules --regenerate-all --verbose', modprobe: '-a -c -C -D -f -i -n -q -r -s -v --dry-run --remove --show-depends',
  dmidecode: '-q -s -t -u --string= --type=', lscpu: '-a -b -B -c -e -J -p -s -x -y', sar: '-A -b -B -d -F -H -I -n -q -r -S -u -v -W -w -y -f -s -e -P', iostat: '-c -d -h -k -m -N -p -t -x -y -z', 'ssh-keyscan': '-4 -6 -c -D -f -H -p -T -t -v', 'ssh-add': '-c -D -d -E -e -K -k -L -l -q -s -T -t -v -X -x', newusers: '-b -c -r -s --badname --crypt-method= --system',
};
const spl = x => x.split(/\s+/).filter(Boolean);

// per-command argument completers: (C) => array | null (null = fall back to files)
// C = { s, w: words after cmd, cur, prev, n (index of current arg), eqOpt }
const COMP = {
  systemctl: C => {
    const sub = C.w.find(x => x[0] !== '-'); const subIdx = C.w.indexOf(sub);
    const SUBS = 'start stop restart reload try-restart reload-or-restart enable disable reenable mask unmask is-active is-enabled is-failed status show cat edit revert set-default get-default isolate daemon-reload daemon-reexec list-units list-unit-files list-timers list-sockets list-dependencies kill reset-failed preset reboot poweroff halt rescue emergency default help';
    if (C.prev === '-t' || C.eqOpt === '--type' || C.prev === '--type') return ['service', 'socket', 'target', 'timer', 'mount', 'path', 'slice', 'scope'];
    if (C.eqOpt === '--state' || C.prev === '--state') return ['active', 'inactive', 'failed', 'running', 'enabled', 'disabled', 'masked', 'static'];
    if (!sub || subIdx === C.n) return spl(SUBS);
    const s = C.s;
    switch (sub) {
      case 'start': return CMP_UNITS(s, x => !x.act && !x.masked).concat(CMP_TARGETS);
      case 'stop': case 'reload': case 'kill': return CMP_UNITS(s, x => x.act);
      case 'restart': case 'try-restart': case 'reload-or-restart': return CMP_UNITS(s, x => !x.masked);
      case 'enable': return CMP_UNITS(s, x => !x.en && !x.masked && !x.static);
      case 'disable': return CMP_UNITS(s, x => x.en);
      case 'mask': return CMP_UNITS(s, x => !x.masked);
      case 'unmask': return CMP_UNITS(s, x => x.masked);
      case 'reset-failed': return CMP_UNITS(s, x => x.failed);
      case 'set-default': case 'isolate': return CMP_TARGETS.slice(0, 4);
      case 'list-dependencies': return CMP_UNITS(s).concat(CMP_TARGETS);
      case 'get-default': case 'daemon-reload': case 'daemon-reexec': case 'list-units': case 'list-unit-files': case 'list-timers': case 'list-sockets': case 'reboot': case 'poweroff': case 'halt': case 'rescue': case 'emergency': case 'default': return [];
      default: return CMP_UNITS(s);
    }
  },
  service: C => C.n === 0 ? CMP_UNITS(C.s).map(u => u.replace(/\.service$/, '')) : C.n === 1 ? ['start', 'stop', 'restart', 'reload', 'status', 'condrestart'] : [],
  chkconfig: C => C.n === 0 ? CMP_UNITS(C.s).map(u => u.replace(/\.service$/, '')).concat('--list') : ['on', 'off'],
  journalctl: C => { if (C.prev === '-u' || C.eqOpt === '--unit' || C.prev === '--unit') return CMP_UNITS(C.s); if (C.prev === '-p' || C.eqOpt === '--priority') return CMP_PRIOS; if (C.prev === '-o' || C.eqOpt === '--output') return ['short', 'short-iso', 'short-precise', 'verbose', 'json', 'json-pretty', 'cat', 'export']; if (C.prev === '-t' || C.eqOpt === '--identifier') return [...new Set(C.s.log.map(l => l.u))]; if (C.prev === '_UID=' ) return []; return C.cur.includes('=') ? null : ['_SYSTEMD_UNIT=', '_UID=', '_PID=', '_COMM=', 'SYSLOG_IDENTIFIER=', 'PRIORITY=']; },
  'firewall-cmd': C => {
    const s = C.s; const opt = C.eqOpt;
    if (opt === '--zone' || opt === '--set-default-zone' || opt === '--list-all' || opt === '--get-target') return CMP_ZONES;
    if (opt === '--add-service' || opt === '--query-service' || opt === '--info-service') return FW_SVCS;
    if (opt === '--remove-service') return [...new Set(s.fw.rt.services.concat(s.fw.perm.services))];
    if (opt === '--add-port' || opt === '--remove-port' || opt === '--query-port') return opt === '--remove-port' ? [...new Set(s.fw.rt.ports.concat(s.fw.perm.ports))] : ['80/tcp', '443/tcp', '8080/tcp', '82/tcp', '2049/tcp', '53/udp'];
    if (opt === '--add-interface' || opt === '--change-interface' || opt === '--remove-interface') return ['enp1s0'];
    if (opt === '--add-rich-rule' || opt === '--remove-rich-rule') return [];
    return null;
  },
  dnf: C => {
    const s = C.s; const sub = C.w.find(x => x[0] !== '-'); const si = C.w.indexOf(sub);
    const SUBS = 'autoremove check-update clean config-manager distro-sync downgrade group help history info install list makecache mark module provides reinstall remove repolist repoquery search swap updateinfo upgrade';
    if (C.eqOpt === '--enablerepo' || C.eqOpt === '--disablerepo' || C.eqOpt === '--repo' || C.prev === '--repo') return activeRepos(s).map(r => r.id || r.name).filter(Boolean).concat('*');
    if (!sub || si === C.n) return spl(SUBS);
    const rest = C.w.slice(si + 1).filter(x => x[0] !== '-');
    const avail = Object.keys(PKGS).filter(p => !pkgInstalled(s, p)); const inst = s.pkgs.slice();
    switch (sub) {
      case 'install': return avail.concat(rest.length ? [] : ['@']);
      case 'remove': case 'erase': case 'reinstall': case 'upgrade': case 'update': case 'downgrade': case 'mark': return inst;
      case 'info': case 'list': case 'search': case 'provides': case 'repoquery': return C.n === si + 1 && sub === 'list' ? ['all', 'available', 'installed', 'updates', 'upgrades', 'extras', 'obsoletes', 'recent'].concat(Object.keys(PKGS)) : Object.keys(PKGS);
      case 'clean': return ['all', 'dbcache', 'expire-cache', 'metadata', 'packages'];
      case 'group': return C.n === si + 1 ? ['info', 'install', 'list', 'mark', 'remove', 'summary', 'upgrade'] : ['"Server with GUI"', '"Development Tools"', '"System Tools"', '"Minimal Install"'];
      case 'module': return C.n === si + 1 ? ['disable', 'enable', 'info', 'install', 'list', 'provides', 'remove', 'reset', 'switch-to'] : [];
      case 'history': return C.n === si + 1 ? ['info', 'list', 'redo', 'rollback', 'undo', 'userinstalled'] : [];
      case 'config-manager': return ['--add-repo', '--set-enabled', '--set-disabled', '--enable', '--disable', '--dump', '--save', '--setopt=', 'addrepo', 'setopt'];
      case 'repolist': return ['all', 'enabled', 'disabled'];
      default: return [];
    }
  },
  rpm: C => { const q = C.w.some(x => /^-[a-zA-Z]*[qeV]|^--(query|erase|verify)/.test(x)); if (C.w.some(x => /^-[a-zA-Z]*f$|^--file/.test(x)) || C.w.some(x => /^-[a-zA-Z]*[iUF]|^--(install|upgrade|import)/.test(x))) return null; if (q && !C.w.some(x => /^-[a-zA-Z]*a/.test(x))) return C.s.pkgs.slice(); return null; },
  nmcli: C => {
    const s = C.s; const w = C.w.filter(x => x[0] !== '-'); const i = w.length - (C.n >= C.w.length ? 0 : 1); const objs = ['general', 'networking', 'radio', 'connection', 'device', 'agent', 'monitor', 'help'];
    const full = (x, l) => l.find(o => o.startsWith(x)) || x;
    if (C.prev === '-f' || C.prev === '--fields') return ['all', 'common', 'NAME', 'UUID', 'TYPE', 'DEVICE', 'ipv4.addresses', 'IP4.ADDRESS'];
    const pos = w.slice(0, i);
    if (pos.length === 0) return objs;
    const obj = full(pos[0], objs);
    if (obj === 'connection') {
      const verbs = ['add', 'clone', 'delete', 'down', 'edit', 'export', 'import', 'load', 'migrate', 'modify', 'monitor', 'reload', 'show', 'up'];
      if (pos.length === 1) return verbs;
      const verb = full(pos[1], verbs); const after = pos.slice(2);
      if (verb === 'add') { const k = after[after.length - 1]; if (after.length % 2 === 1) { if (k === 'type') return ['ethernet', 'wifi', 'bond', 'bridge', 'vlan', 'team', 'loopback', 'dummy']; if (k === 'ifname') return ['enp1s0', '*']; if (/method$/.test(k)) return ['auto', 'manual', 'disabled', 'link-local', 'shared']; if (k === 'autoconnect' || k === 'connection.autoconnect') return ['yes', 'no']; return []; } return ['type', 'con-name', 'ifname', 'autoconnect', 'ipv4.method', 'ipv4.addresses', 'ipv4.gateway', 'ipv4.dns', 'ipv6.method', 'ipv6.addresses', 'ipv6.gateway', 'ipv6.dns', 'ip4', 'gw4', 'ip6', 'gw6']; }
      if (verb === 'modify') { if (after.length === 0) return CMP_CONS(s).concat('id', 'uuid'); const rest = after[0] === 'id' || after[0] === 'uuid' ? after.slice(2) : after.slice(1); if (after[0] === 'id' && after.length === 1) return CMP_CONS(s); if (rest.length % 2 === 1) { const k = rest[rest.length - 1].replace(/^[+-]/, ''); if (/method$/.test(k)) return k.startsWith('ipv6') ? ['auto', 'manual', 'disabled', 'ignore', 'link-local', 'dhcp', 'shared'] : ['auto', 'manual', 'disabled', 'link-local', 'shared']; if (/autoconnect$|ignore-auto-dns$/.test(k)) return ['yes', 'no']; return []; } return NM_PROPS; }
      if (['up', 'down', 'show', 'delete', 'clone', 'edit', 'export', 'reload'].includes(verb)) return after.length === 0 ? CMP_CONS(s).concat(verb === 'down' || verb === 'show' ? ['id', 'uuid', 'path', 'apath', '--active'] : ['id', 'uuid']) : after[0] === 'id' && after.length === 1 ? CMP_CONS(s) : verb === 'up' ? ['ifname', 'ap', 'passwd-file'] : [];
      return [];
    }
    if (obj === 'device') { const verbs = ['status', 'show', 'set', 'up', 'connect', 'reapply', 'modify', 'down', 'disconnect', 'delete', 'monitor', 'wifi', 'lldp']; if (pos.length === 1) return verbs; return ['enp1s0', 'lo']; }
    if (obj === 'general') return pos.length === 1 ? ['status', 'hostname', 'permissions', 'logging', 'reload'] : [];
    if (obj === 'networking') return pos.length === 1 ? ['on', 'off', 'connectivity'] : pos[1] === 'connectivity' ? ['check'] : [];
    if (obj === 'radio') return pos.length === 1 ? ['all', 'wifi', 'wwan'] : ['on', 'off'];
    return [];
  },
  nmtui: C => C.n === 0 ? ['edit', 'connect', 'hostname'] : C.n === 1 && C.w[0] !== 'hostname' ? CMP_CONS(C.s) : [],
  'nmtui-edit': C => C.n === 0 ? CMP_CONS(C.s) : [], 'nmtui-connect': C => C.n === 0 ? CMP_CONS(C.s) : [], 'nmtui-hostname': C => [],
  ip: C => {
    const w = C.w.filter(x => x[0] !== '-'); const i = C.n >= C.w.length ? w.length : w.length - 1; const pos = w.slice(0, i);
    const objs = ['address', 'addrlabel', 'help', 'link', 'maddress', 'monitor', 'mroute', 'neighbour', 'netns', 'ntable', 'route', 'rule', 'tunnel', 'tuntap', 'xfrm'];
    if (!pos.length) return objs;
    const obj = objs.find(o => o.startsWith(pos[0])) || pos[0];
    if (pos.length === 1) return obj === 'address' ? ['add', 'change', 'del', 'flush', 'help', 'replace', 'show'] : obj === 'link' ? ['add', 'delete', 'help', 'set', 'show'] : obj === 'route' ? ['add', 'append', 'change', 'del', 'flush', 'get', 'help', 'list', 'replace', 'show'] : obj === 'neighbour' ? ['add', 'del', 'flush', 'show'] : [];
    if (pos[pos.length - 1] === 'dev') return ['enp1s0', 'lo'];
    return ['dev', 'up', 'down', 'to', 'via', 'scope'];
  },
  hostnamectl: C => C.n === 0 ? ['status', 'hostname', 'set-hostname', 'icon-name', 'chassis', 'deployment', 'location'] : C.w[0] === 'chassis' ? ['desktop', 'laptop', 'server', 'tablet', 'handset', 'watch', 'embedded', 'vm', 'container'] : C.w[0] === 'set-hostname' || C.w[0] === 'hostname' ? [curHostname(C.s)] : [],
  hostname: C => C.cur[0] === '-' ? spl('-a -A -d -f -i -I -s -y --all-fqdns --all-ip-addresses --fqdn --short') : [],
  timedatectl: C => C.n === 0 ? ['status', 'show', 'set-time', 'set-timezone', 'list-timezones', 'set-local-rtc', 'set-ntp', 'timesync-status', 'show-timesync', 'ntp-servers', 'revert'] : C.w[0] === 'set-timezone' ? TZS : C.w[0] === 'set-ntp' || C.w[0] === 'set-local-rtc' ? ['true', 'false'] : [],
  chronyc: C => C.n === 0 ? ['activity', 'add', 'clients', 'delete', 'makestep', 'ntpdata', 'online', 'offline', 'reload', 'serverstats', 'sources', 'sourcestats', 'tracking', 'waitsync'] : C.w[0] === 'sources' ? ['-v'] : [],
  'tuned-adm': C => C.n === 0 ? ['active', 'auto_profile', 'list', 'off', 'profile', 'profile_info', 'profile_mode', 'recommend', 'verify'] : C.w[0] === 'profile' || C.w[0] === 'profile_info' ? TUNED : [],
  localectl: C => C.n === 0 ? ['status', 'set-locale', 'list-locales', 'set-keymap', 'list-keymaps', 'set-x11-keymap', 'list-x11-keymap-layouts'] : C.w[0] === 'set-locale' ? ['LANG=en_US.UTF-8', 'LANG=en_PH.UTF-8', 'LANG=C.UTF-8', 'LANG=ja_JP.UTF-8'] : C.w[0] === 'set-keymap' || C.w[0] === 'set-x11-keymap' ? ['us', 'gb', 'de', 'fr', 'jp106'] : [],
  loginctl: C => C.n === 0 ? ['list-sessions', 'session-status', 'show-session', 'terminate-session', 'kill-session', 'list-users', 'user-status', 'show-user', 'enable-linger', 'disable-linger', 'terminate-user', 'kill-user', 'list-seats'] : /user|linger/.test(C.w[0]) ? users(C.s) : ['1'],
  'systemd-analyze': C => C.n === 0 ? ['time', 'blame', 'critical-chain', 'calendar', 'timespan', 'timestamp', 'verify', 'security', 'plot', 'dot', 'unit-paths', 'cat-config'] : C.w[0] === 'calendar' ? ['daily', 'weekly', 'hourly', 'monthly', '"Mon..Fri 09:00"', '"*-*-* 02:30:00"'] : C.w[0] === 'verify' ? null : C.w[0] === 'critical-chain' || C.w[0] === 'security' ? CMP_UNITS(C.s) : [],
  authselect: C => C.n === 0 ? ['apply-changes', 'backup-list', 'backup-remove', 'backup-restore', 'check', 'create-profile', 'current', 'disable-feature', 'enable-feature', 'list', 'list-features', 'opt-out', 'select', 'show', 'test'] : /select|show|list-features/.test(C.w[0]) && C.n === 1 ? ['local', 'sssd', 'nis', 'winbind'] : /feature|select/.test(C.w[0]) ? ['with-faillock', 'with-mkhomedir', 'with-silent-lastlog', 'with-sudo', 'with-pamaccess', 'without-nullok'] : [],
  'subscription-manager': C => C.n === 0 ? ['attach', 'auto-attach', 'clean', 'config', 'environments', 'facts', 'identity', 'list', 'refresh', 'register', 'release', 'remove', 'repo-override', 'repos', 'status', 'syspurpose', 'unregister', 'version'] : [],
  'update-crypto-policies': C => C.prev === '--set' ? ['DEFAULT', 'LEGACY', 'FUTURE', 'FIPS', 'DEFAULT:SHA1', 'DEFAULT:NO-SHA1'] : spl(OPTS['update-crypto-policies']),
  faillock: C => C.prev === '--user' ? users(C.s) : spl(OPTS.faillock),
  sysctl: C => { if (C.prev === '-p' || C.eqOpt === '--load') return null; const keys = Object.keys(SYSCTL_DEF).concat('kernel.hostname', 'kernel.osrelease'); return C.cur.includes('=') ? [] : keys.map(k => C.w.includes('-w') || C.w.includes('--write') ? k + '=' : k); },
  semanage: C => {
    const sub = C.w.find(x => x[0] !== '-'); const objs = ['boolean', 'dontaudit', 'export', 'fcontext', 'ibendport', 'ibpkey', 'import', 'interface', 'login', 'module', 'node', 'permissive', 'port', 'user'];
    if (!sub || C.w.indexOf(sub) === C.n) return objs;
    if (C.prev === '-t' || C.eqOpt === '--type') return sub === 'port' ? Object.keys(C.s.se.ports).concat('ssh_port_t') : CMP_SETYPES();
    if (C.prev === '-p' || C.eqOpt === '--proto') return ['tcp', 'udp', 'sctp', 'dccp'];
    if (C.prev === '-f' || C.eqOpt === '--ftype') return ['a', 'f', 'd', 'c', 'b', 's', 'l', 'p'];
    if (C.prev === '-s' || C.eqOpt === '--seuser') return ['user_u', 'staff_u', 'sysadm_u', 'unconfined_u', 'guest_u', 'xguest_u'];
    if (sub === 'boolean') return C.cur[0] === '-' ? spl('-l -m -1 -0 -C -D -E -N -n --on --off --list --modify') : Object.keys(C.s.se.bools);
    if (sub === 'login') return C.cur[0] === '-' ? spl(OPTS.semanage) : users(C.s).concat('__default__');
    if (sub === 'permissive') return C.cur[0] === '-' ? ['-a', '-d', '-l', '-n', '-N'] : CMP_SETYPES().filter(t => /_t$/.test(t) && !/port|file|content/.test(t));
    if (sub === 'fcontext' || sub === 'port') return C.cur[0] === '-' || !C.cur ? (C.cur[0] === '-' ? spl(OPTS.semanage) : null) : null;
    return spl(OPTS.semanage);
  },
  setsebool: C => { const pos = C.w.filter(x => x[0] !== '-'); const i = C.n >= C.w.length ? pos.length : pos.length - 1; return C.cur[0] === '-' ? ['-P', '-N', '-V'] : i % 2 === 0 ? Object.keys(C.s.se.bools) : ['on', 'off', '1', '0', 'true', 'false']; },
  getsebool: C => C.cur[0] === '-' ? ['-a'] : Object.keys(C.s.se.bools),
  setenforce: C => ['0', '1', 'Enforcing', 'Permissive'],
  chcon: C => C.prev === '-t' || C.eqOpt === '--type' ? CMP_SETYPES() : C.prev === '-u' ? ['system_u', 'unconfined_u', 'user_u'] : C.prev === '-r' ? ['object_r'] : null,
  seinfo: C => C.prev === '-t' ? CMP_SETYPES() : ['-t', '-b', '-a', '-r', '-u', '-x', '--type', '--bool', '--stats'],
  sesearch: C => C.prev === '-s' || C.prev === '-t' ? CMP_SETYPES() : ['-A', '--allow', '-s', '-t', '-c', '-p', '-b', '--dontaudit', '-T'],
  semodule: C => C.prev === '-r' || C.prev === '-e' || C.prev === '-d' || C.eqOpt === '--remove' ? SE_MODS.concat(C.s.semods || []) : null,
  fixfiles: C => C.w.filter(x => x[0] !== '-').length === 0 || (C.n === C.w.length - 1 && C.w.filter(x => x[0] !== '-').length === 1 && C.cur[0] !== '-') && C.w.filter(x => x[0] !== '-')[0] === C.cur ? ['check', 'onboot', 'relabel', 'restore', 'verify'] : null,
  useradd: C => { if (C.prev === '-s' || C.eqOpt === '--shell') return CMP_SHELLS(C.s); if (/^-[a-zA-Z]*[gG]$/.test(C.prev) || C.eqOpt === '--gid' || C.eqOpt === '--groups') return Object.keys(C.s.groups); if (C.prev === '-d' || C.prev === '-k' || C.prev === '-b') return null; return []; },
  usermod: C => { if (C.prev === '-s' || C.eqOpt === '--shell') return CMP_SHELLS(C.s); if (/^-[a-zA-Z]*[gG]$/.test(C.prev) || C.eqOpt === '--gid' || C.eqOpt === '--groups') return Object.keys(C.s.groups); if (C.prev === '-d') return null; if (/^-[a-zA-Z]*[cudeflp]$/.test(C.prev)) return []; return users(C.s); },
  userdel: C => users(C.s), passwd: C => C.prev === '-x' || C.prev === '-n' || C.prev === '-w' ? [] : users(C.s), chage: C => /^-[dEImMW]$/.test(C.prev) ? [] : users(C.s), id: C => users(C.s), groups: C => users(C.s), finger: C => users(C.s), lastlog: C => C.prev === '-u' ? users(C.s) : ['-u', '-t', '-b'],
  su: C => C.prev === '-c' || C.prev === '-s' ? (C.prev === '-s' ? CMP_SHELLS(C.s) : []) : users(C.s).concat('-'),
  sudo: C => C.prev === '-u' || C.eqOpt === '--user' ? users(C.s) : C.prev === '-g' ? Object.keys(C.s.groups) : [],
  groupdel: C => Object.keys(C.s.groups), groupmod: C => C.prev === '-g' || C.prev === '-n' ? [] : Object.keys(C.s.groups), groupadd: C => [],
  gpasswd: C => C.prev === '-a' || C.prev === '-d' ? users(C.s) : C.prev === '-M' || C.prev === '-A' ? users(C.s) : Object.keys(C.s.groups),
  newgrp: C => Object.keys(C.s.groups), sg: C => C.n === 0 ? Object.keys(C.s.groups) : [],
  chsh: C => C.prev === '-s' || C.eqOpt === '--shell' ? CMP_SHELLS(C.s) : users(C.s), chfn: C => C.prev === '-f' ? [] : users(C.s),
  chown: C => { const nonopt = C.w.filter(x => x[0] !== '-'); const isOwner = nonopt.length === 0 || (C.n >= 0 && nonopt[0] === C.cur && C.w.filter(x => x[0] !== '-').length === 1 && C.w.length - 1 === C.n); if (C.n < C.w.length - 1 || !isOwner) return null; if (C.cur.includes(':')) { const u = C.cur.slice(0, C.cur.indexOf(':') + 1); return Object.keys(C.s.groups).map(g => u + g); } return users(C.s).map(u => ({ v: u, more: false })).map(x => x.v); },
  chgrp: C => { const nonopt = C.w.filter(x => x[0] !== '-'); return nonopt.length <= 1 && C.n === C.w.length - 1 && (!nonopt.length || nonopt[0] === C.cur) ? Object.keys(C.s.groups) : null; },
  crontab: C => C.prev === '-u' ? users(C.s) : null,
  atrm: C => C.s.at.map(j => String(j.id)), at: C => C.prev === '-f' ? null : C.prev === '-d' ? C.s.at.map(j => String(j.id)) : ['now', 'noon', 'midnight', 'teatime', 'tomorrow', '+', '-f', '-l', '-d', '-m'],
  kill: C => C.prev === '-s' || C.prev === '-n' ? CMP_SIGS : C.cur[0] === '-' ? ['-l', '-s'].concat(CMP_SIGS.map(x => '-' + x), ['-9', '-15', '-1']) : CMP_PROCS(C.s),
  killall: C => C.prev === '-s' || C.eqOpt === '--signal' ? CMP_SIGS : C.prev === '-u' ? users(C.s) : CMP_PNAMES(C.s), pkill: C => C.prev === '-u' || C.prev === '-U' ? users(C.s) : C.prev === '--signal' ? CMP_SIGS : CMP_PNAMES(C.s), pgrep: C => C.prev === '-u' || C.prev === '-U' ? users(C.s) : CMP_PNAMES(C.s),
  renice: C => C.prev === '-p' ? CMP_PROCS(C.s) : C.prev === '-u' ? users(C.s) : C.prev === '-n' ? ['-20', '-10', '-5', '0', '5', '10', '19'] : CMP_PROCS(C.s), nice: C => C.prev === '-n' ? ['-20', '-10', '-5', '5', '10', '19'] : C.n === C.w.length - 1 && !C.w.slice(0, -1).filter(x => x[0] !== '-' && C.w[C.w.indexOf(x) - 1] !== '-n').length ? CMP_CMDS(C.s) : null,
  ps: C => C.prev === '-u' || C.prev === '-U' ? users(C.s) : C.prev === '-p' ? CMP_PROCS(C.s) : C.prev === '-C' ? CMP_PNAMES(C.s) : C.prev === '-o' || C.eqOpt === '--sort' ? ['pid', 'ppid', 'user', 'comm', 'cmd', '%cpu', '%mem', 'nice', 'stat', 'etime', '-%cpu', '-%mem', 'label'] : ['aux', '-ef', '-eo', '-eZ', '-u', '-p', '--sort=', '--forest'],
  top: C => C.prev === '-u' ? users(C.s) : C.prev === '-p' ? CMP_PROCS(C.s) : [], taskset: C => C.prev === '-p' || C.prev === '-cp' ? CMP_PROCS(C.s) : ['-p', '-c', '-cp'], chrt: C => ['-p', '-m', '-f', '-r', '-o', '-b', '-i'], ionice: C => C.prev === '-p' ? CMP_PROCS(C.s) : C.prev === '-c' ? ['1', '2', '3'] : ['-c', '-n', '-p', '-t'],
  pvcreate: C => CMP_DEVS(C.s), pvremove: C => Object.keys(C.s.pvs), pvdisplay: C => Object.keys(C.s.pvs), pvs: C => Object.keys(C.s.pvs), pvmove: C => Object.keys(C.s.pvs),
  vgcreate: C => { const pos = C.w.filter((x, i) => x[0] !== '-' && !/^-[sl]$/.test(C.w[i - 1] || '')); if (C.prev === '-s') return ['4M', '8M', '16M', '32M']; return pos.length === 0 || (pos.length === 1 && pos[0] === C.cur && C.n === C.w.length - 1) ? [] : CMP_DEVS(C.s).filter(d => !C.s.pvs[d] || !C.s.pvs[d].vg); },
  vgextend: C => { const pos = C.w.filter(x => x[0] !== '-'); return pos.length === 0 || (pos.length === 1 && pos[0] === C.cur) ? Object.keys(C.s.vgs) : CMP_DEVS(C.s).filter(d => !C.s.pvs[d] || !C.s.pvs[d].vg); },
  vgreduce: C => { const pos = C.w.filter(x => x[0] !== '-'); return pos.length === 0 || (pos.length === 1 && pos[0] === C.cur) ? Object.keys(C.s.vgs) : Object.keys(C.s.pvs).filter(d => C.s.pvs[d].vg === pos[0]); },
  vgremove: C => Object.keys(C.s.vgs), vgdisplay: C => Object.keys(C.s.vgs), vgs: C => Object.keys(C.s.vgs), vgchange: C => C.prev === '-a' ? ['y', 'n'] : Object.keys(C.s.vgs), vgrename: C => Object.keys(C.s.vgs),
  lvcreate: C => { if (C.prev === '-n' || C.prev === '--name' || C.prev === '-L' || C.prev === '-l' || C.prev === '--size' || C.prev === '--extents') return C.prev === '-L' || C.prev === '--size' ? ['100M', '500M', '1G', '2G'] : C.prev === '-l' ? ['100%FREE', '50%VG', '10'] : []; if (C.prev === '--type') return ['linear', 'striped', 'snapshot', 'thin-pool', 'raid1']; if (C.prev === '-s' || C.w.includes('-s')) return CMP_LVPATHS(C.s); return Object.keys(C.s.vgs); },
  lvextend: C => C.prev === '-L' || C.prev === '--size' ? ['+100M', '+500M', '+1G', '1G', '2G'] : C.prev === '-l' || C.prev === '--extents' ? ['+100%FREE', '+10', '+50%FREE'] : CMP_LVPATHS(C.s), lvreduce: C => C.prev === '-L' ? ['-100M', '-500M', '500M', '1G'] : CMP_LVPATHS(C.s), lvresize: C => C.prev === '-L' ? ['+100M', '-100M', '1G'] : C.prev === '-l' ? ['+100%FREE'] : CMP_LVPATHS(C.s),
  lvremove: C => CMP_LVPATHS(C.s), lvdisplay: C => CMP_LVPATHS(C.s), lvs: C => Object.keys(C.s.vgs), lvrename: C => Object.keys(C.s.vgs).concat(CMP_LVPATHS(C.s)), lvchange: C => C.prev === '-a' ? ['y', 'n'] : CMP_LVPATHS(C.s),
  fdisk: C => Object.keys(C.s.disks).concat('-l'), gdisk: C => Object.keys(C.s.disks), cfdisk: C => Object.keys(C.s.disks), sgdisk: C => Object.keys(C.s.disks), partprobe: C => Object.keys(C.s.disks),
  parted: C => { const pos = C.w.filter(x => x[0] !== '-'); if (!pos.length || (pos.length === 1 && pos[0] === C.cur && C.n === C.w.length - 1)) return Object.keys(C.s.disks); return ['print', 'mklabel', 'mkpart', 'rm', 'resizepart', 'set', 'name', 'unit', 'align-check', 'gpt', 'msdos', 'primary', 'logical', 'extended', 'linux-swap', 'xfs', 'ext4', 'lvm', 'on', 'off', 'MiB', 'GiB', '1MiB', '100%']; },
  growpart: C => C.n === 0 ? Object.keys(C.s.disks) : C.n === 1 ? (C.s.disks[C.w[0]] || { parts: [] }).parts.map(p => String(p.n)) : [],
  'mkfs.xfs': C => C.prev === '-L' || C.prev === '-b' ? [] : CMP_BLOCK(C.s), 'mkfs.ext4': C => C.prev === '-L' || C.prev === '-b' || C.prev === '-T' ? [] : CMP_BLOCK(C.s), 'mkfs.ext3': C => CMP_BLOCK(C.s), 'mkfs.vfat': C => CMP_BLOCK(C.s), mkfs: C => C.prev === '-t' ? ['xfs', 'ext4', 'ext3', 'vfat'] : CMP_BLOCK(C.s), mkswap: C => C.prev === '-L' ? [] : CMP_BLOCK(C.s),
  swapon: C => C.cur[0] === '-' ? spl(OPTS.swapon) : CMP_BLOCK(C.s).filter(d => C.s.fsys[canon(C.s, d)] && C.s.fsys[canon(C.s, d)].type === 'swap'), swapoff: C => C.cur[0] === '-' ? spl(OPTS.swapoff) : C.s.swaps.slice(),
  wipefs: C => CMP_BLOCK(C.s), blkid: C => C.prev === '-s' ? ['UUID', 'TYPE', 'LABEL', 'PARTUUID'] : C.prev === '-o' ? ['value', 'export', 'full', 'device', 'udev', 'list'] : CMP_BLOCK(C.s), blockdev: C => C.cur[0] === '-' ? spl(OPTS.blockdev) : CMP_BLOCK(C.s), lsblk: C => C.prev === '-o' ? ['NAME', 'SIZE', 'TYPE', 'FSTYPE', 'MOUNTPOINTS', 'UUID', 'LABEL', 'PARTTYPE'] : CMP_DEVS(C.s),
  xfs_repair: C => CMP_BLOCK(C.s), e2fsck: C => CMP_BLOCK(C.s), fsck: C => CMP_BLOCK(C.s), dumpe2fs: C => CMP_BLOCK(C.s), tune2fs: C => C.prev === '-L' ? [] : CMP_BLOCK(C.s), e2label: C => CMP_BLOCK(C.s), xfs_admin: C => C.prev === '-L' ? [] : CMP_BLOCK(C.s), resize2fs: C => CMP_BLOCK(C.s), xfs_growfs: C => CMP_MOUNTPTS(C.s), xfs_info: C => CMP_MOUNTPTS(C.s).concat(CMP_BLOCK(C.s)), fstrim: C => CMP_MOUNTPTS(C.s),
  mount: C => { if (C.prev === '-t' || C.eqOpt === '--types') return CMP_FSTYPES; if (C.prev === '-o' || C.eqOpt === '--options') return ['defaults', 'ro', 'rw', 'remount', 'remount,rw', 'loop', 'nofail', 'noexec', 'nosuid', 'nodev', 'bind', 'sync', '_netdev', 'x-systemd.automount']; if (C.cur.startsWith('UUID=') || C.cur.startsWith('LABEL=')) return Object.values(C.s.fsys).map(f => C.cur.startsWith('UUID=') ? 'UUID=' + f.uuid : f.label ? 'LABEL=' + f.label : null).filter(Boolean); if (C.cur.startsWith('/dev/') || (C.cur && !C.cur.startsWith('/') && !C.cur.startsWith('.'))) return CMP_BLOCK(C.s).concat(C.cur ? [] : CMP_MOUNTPTS(C.s)); return null; },
  umount: C => C.cur[0] === '-' ? spl(OPTS.umount) : C.s.mounts.filter(m => !['/', '/boot'].includes(m.mp)).flatMap(m => [m.mp, m.src]),
  findmnt: C => C.prev === '-t' ? CMP_FSTYPES : C.prev === '-o' ? ['TARGET', 'SOURCE', 'FSTYPE', 'OPTIONS', 'UUID'] : CMP_MOUNTPTS(C.s),
  grubby: C => { const o = C.eqOpt || C.prev; if (/^--(update-kernel|info|set-default|remove-kernel)$/.test(o)) return ['ALL', 'DEFAULT', `/boot/vmlinuz-${KVER}`]; if (o === '--args' || o === '--remove-args') return ['"quiet"', '"rhgb quiet"', '"selinux=0"', '"systemd.unit=rescue.target"', '"enforcing=0"', '"console=ttyS0"']; if (o === '--set-default-index') return ['0', '1']; return spl(OPTS.grubby); },
  'grub2-mkconfig': C => C.prev === '-o' ? ['/boot/grub2/grub.cfg', '/boot/efi/EFI/redhat/grub.cfg'] : ['-o'], 'grub2-set-default': C => ['0', '1', 'saved'], 'grub2-editenv': C => C.n === 0 ? ['-', '/boot/grub2/grubenv'] : ['list', 'set', 'unset', 'create'],
  flatpak: C => { const sub = C.w.find(x => x[0] !== '-'); if (!sub || C.w.indexOf(sub) === C.n) return ['build', 'config', 'enter', 'history', 'info', 'install', 'kill', 'list', 'make-current', 'override', 'permissions', 'ps', 'remote-add', 'remote-delete', 'remote-info', 'remote-list', 'remote-ls', 'remote-modify', 'repair', 'run', 'search', 'uninstall', 'update']; const rem = Object.keys(C.s.fp.remotes); const apps = C.s.fp.apps.map(a => a.id); if (/^(run|uninstall|info|kill)$/.test(sub)) return apps; if (/^(remote-delete|remote-ls|remote-info|remote-modify)$/.test(sub)) return rem; if (sub === 'install') return rem.concat(['com.example.Editor', 'org.gnome.TextEditor', 'org.mozilla.firefox']); return []; },
  podman: C => C.n === 0 ? ['attach', 'build', 'commit', 'cp', 'create', 'exec', 'generate', 'images', 'info', 'inspect', 'kill', 'login', 'logout', 'logs', 'pod', 'ps', 'pull', 'push', 'restart', 'rm', 'rmi', 'run', 'search', 'start', 'stop', 'system', 'tag', 'version', 'volume'] : [],
  man: C => C.prev === '-k' ? [] : CMP_CMDS(C.s).concat(['5', '8', 'fstab', 'sudoers', 'crontab', 'passwd', 'selinux', 'systemd.unit', 'systemd.timer', 'systemd.service', 'nmcli-examples', 'firewalld.richlanguage', 'semanage-fcontext', 'login.defs', 'chrony.conf', 'auto.master', 'exports', 'tuned-profiles', 'journald.conf']),
  which: C => CMP_CMDS(C.s), type: C => CMP_CMDS(C.s), whatis: C => CMP_CMDS(C.s), whereis: C => CMP_CMDS(C.s), info: C => CMP_CMDS(C.s), help: C => ['cd', 'echo', 'export', 'read', 'test', 'source', 'alias', 'type', 'history', 'set', 'ulimit', 'umask', 'trap', 'pushd'],
  unalias: C => Object.keys(Object.assign({}, ALIASES, C.s.sh && C.s.sh.aliases || {})).filter(k => !/\s|^__/.test(k)).concat('-a'), unset: C => Object.keys((C.s.sh || {}).vars || {}), export: C => Object.keys((C.s.sh || {}).vars || {}).map(v => v + '=').concat('PATH=', 'EDITOR=', 'HISTSIZE='),
  set: C => C.prev === '-o' || C.prev === '+o' ? SET_OPTS : ['-o', '+o', '-e', '-u', '-x', '-v', '+e', '+x', '--'], shopt: C => ['-s', '-u', '-p', '-q', 'autocd', 'cdspell', 'dotglob', 'extglob', 'globstar', 'histappend', 'nocaseglob', 'nullglob'],
  ssh: C => C.prev === '-i' || C.prev === '-F' ? null : C.prev === '-l' ? users(C.s) : C.prev === '-p' ? ['22', '2222'] : C.prev === '-o' ? ['StrictHostKeyChecking=no', 'PasswordAuthentication=no', 'PubkeyAuthentication=yes', 'ConnectTimeout=5'] : C.cur.includes('@') ? CMP_HOSTS(C.s).map(h => C.cur.slice(0, C.cur.indexOf('@') + 1) + h) : CMP_HOSTS(C.s).concat(users(C.s).filter(u => C.s.users[u].uid >= 1000 || u === 'root').map(u => u + '@')),
  'ssh-copy-id': C => C.prev === '-i' ? null : C.cur.includes('@') ? CMP_HOSTS(C.s).map(h => C.cur.slice(0, C.cur.indexOf('@') + 1) + h) : CMP_HOSTS(C.s).concat(users(C.s).filter(u => C.s.users[u].uid >= 1000 || u === 'root').map(u => u + '@')),
  scp: C => C.cur.includes(':') ? null : C.cur.includes('@') ? CMP_HOSTS(C.s).map(h => C.cur.slice(0, C.cur.indexOf('@') + 1) + h + ':') : null,
  ping: C => C.prev === '-c' || C.prev === '-i' || C.prev === '-W' ? ['1', '3', '5'] : C.prev === '-I' ? ['enp1s0'] : CMP_HOSTS(C.s), ping6: C => ['::1', 'localhost'], tracepath: C => CMP_HOSTS(C.s), traceroute: C => CMP_HOSTS(C.s), mtr: C => CMP_HOSTS(C.s), host: C => CMP_HOSTS(C.s), dig: C => CMP_HOSTS(C.s), nslookup: C => CMP_HOSTS(C.s), nc: C => C.n === 0 || C.w.filter(x => x[0] !== '-').length === 0 ? CMP_HOSTS(C.s) : ['22', '80', '443', '2049'], ncat: C => CMP_HOSTS(C.s), 'ssh-keyscan': C => C.prev === '-t' ? ['rsa', 'ecdsa', 'ed25519'] : CMP_HOSTS(C.s), showmount: C => ['-e', '-a', '-d'].concat(CMP_HOSTS(C.s)),
  curl: C => C.prev === '-o' || C.prev === '--output' || C.prev === '-T' ? null : C.cur.startsWith('http') ? CMP_HOSTS(C.s).map(h => (C.cur.startsWith('https') ? 'https://' : 'http://') + h + '/') : ['http://', 'https://'].concat(CMP_HOSTS(C.s)), wget: C => C.prev === '-O' || C.prev === '-P' ? null : ['http://', 'https://'].concat(CMP_HOSTS(C.s).map(h => 'http://' + h + '/')),
  'ssh-keygen': C => C.prev === '-t' ? ['ed25519', 'rsa', 'ecdsa'] : C.prev === '-b' ? ['2048', '3072', '4096'] : C.prev === '-f' || C.prev === '-R' ? null : [],
  getent: C => C.n === 0 ? ['ahosts', 'group', 'gshadow', 'hosts', 'initgroups', 'netgroup', 'networks', 'passwd', 'protocols', 'services', 'shadow'] : /passwd|shadow|initgroups/.test(C.w[0]) ? users(C.s) : /group/.test(C.w[0]) ? Object.keys(C.s.groups) : /hosts/.test(C.w[0]) ? CMP_HOSTS(C.s) : [],
  ethtool: C => C.cur[0] === '-' ? ['-i', '-k', '-S', '-s', '-P'] : ['enp1s0', 'lo'],
  modprobe: C => C.cur[0] === '-' ? spl(OPTS.modprobe) : ['xfs', 'ext4', 'vfat', 'loop', 'nfs', 'br_netfilter', 'overlay', 'fuse', 'bonding', '8021q'], modinfo: C => ['xfs', 'ext4', 'vfat', 'loop', 'nfs', 'virtio_net', 'dm_mod', 'fuse'], rmmod: C => ['xfs', 'virtio_net', 'fuse', 'loop', 'nfs'],
  dmidecode: C => C.prev === '-t' || C.eqOpt === '--type' ? ['bios', 'system', 'baseboard', 'chassis', 'processor', 'memory', 'cache', 'connector', 'slot'] : C.prev === '-s' ? ['bios-version', 'system-manufacturer', 'system-product-name', 'system-serial-number', 'system-uuid'] : spl(OPTS.dmidecode),
  exportfs: C => spl(OPTS.exportfs), 'firewall-offline-cmd': C => COMP['firewall-cmd'](C),
  tar: C => { if (C.n === 0 && !C.cur.startsWith('-') && !C.cur.includes('/') && !C.cur.includes('.')) return ['cf', 'cvf', 'czf', 'czvf', 'cjf', 'cJf', 'xf', 'xvf', 'xzf', 'xjf', 'xJf', 'tf', 'tvf', 'tzf', '--create', '--extract', '--list']; return null; },
  dd: C => C.cur.startsWith('if=') || C.cur.startsWith('of=') ? null : spl(OPTS.dd),
  'systemd-run': C => C.eqOpt === '--on-calendar' ? ['daily', 'hourly', 'weekly', '"*-*-* 02:00:00"'] : C.eqOpt === '--unit' ? [] : C.cur[0] === '-' ? spl(OPTS['systemd-run']) : CMP_CMDS(C.s),
  watch: C => C.prev === '-n' ? ['1', '2', '5', '10'] : CMP_CMDS(C.s), nohup: C => C.n === 0 ? CMP_CMDS(C.s) : null, timeout: C => C.n === 0 ? ['5', '10s', '1m', '-s'] : C.n === 1 ? CMP_CMDS(C.s) : null, time: C => C.n === 0 ? CMP_CMDS(C.s) : null, exec: C => C.n === 0 ? CMP_CMDS(C.s) : null, strace: C => C.prev === '-p' ? CMP_PROCS(C.s) : C.prev === '-e' ? ['trace=open,openat', 'trace=network', 'trace=file'] : null,
  lsof: C => C.prev === '-u' ? users(C.s) : C.prev === '-p' ? CMP_PROCS(C.s) : C.prev === '-c' ? CMP_PNAMES(C.s) : C.prev === '-i' ? [':22', ':80', 'tcp', 'udp', '4', '6'] : null, fuser: C => null,
  zip: C => null, unzip: C => C.prev === '-d' ? null : null,
  sealert: C => C.prev === '-a' ? ['/var/log/audit/audit.log'] : ['-a', '-l', '-b'], ausearch: C => C.prev === '-m' ? ['AVC', 'USER_AVC', 'SELINUX_ERR', 'USER_LOGIN', 'USER_AUTH', 'SERVICE_START'] : C.prev === '-ts' || C.prev === '-te' ? ['recent', 'today', 'yesterday', 'this-week', 'boot', 'now'] : C.prev === '-c' || C.prev === '-x' ? CMP_PNAMES(C.s) : C.prev === '-ua' ? users(C.s) : spl(OPTS.ausearch), audit2why: C => ['-a', '-b', '-i', '-w'], aureport: C => ['-a', '--avc', '-au', '-l', '--login', '-m', '--summary', '-ts', '-te', '-x', '-f'],
  cd: 'dirs', pushd: 'dirs', rmdir: 'dirs', popd: C => [], dirs: C => ['-c', '-l', '-p', '-v'],
  dracut: C => C.eqOpt === '--kver' ? [KVER] : null, lsinitrd: C => null, 'needs-restarting': C => ['-r', '-s', '-u', '--reboothint', '--services'],
  locale: C => ['-a', '-m', '-v', '-k'], sshd: C => ['-t', '-T', '-D', '-d', '-f', '-p'], openssl: C => C.n === 0 ? ['dgst', 'genpkey', 'genrsa', 'passwd', 'rand', 'req', 's_client', 'sha256', 'version', 'x509'] : C.w[0] === 'passwd' ? ['-6', '-5', '-1', '-stdin'] : C.w[0] === 'rand' ? ['-hex', '-base64'] : null,
  rpmkeys: C => C.prev === '--import' ? ['/etc/pki/rpm-gpg/RPM-GPG-KEY-redhat-release'] : ['--import', '--checksig', '-K'],
  'yum-config-manager': C => ['--add-repo', '--enable', '--disable', '--set-enabled', '--set-disabled', '--save', '--setopt=', '--dump'],
  vipw: C => ['-s', '-p', '-q'], vigr: C => ['-s', '-g', '-q'], pwck: C => ['-r', '-q', '-s'], grpck: C => ['-r', '-s'],
  'systemd-tmpfiles': C => C.cur[0] === '-' ? spl(OPTS['systemd-tmpfiles']) : null, 'systemd-cat': C => C.prev === '-p' ? CMP_PRIOS : C.prev === '-t' ? [] : C.cur[0] === '-' ? spl(OPTS['systemd-cat']) : CMP_CMDS(C.s),
  coredumpctl: C => ['list', 'info', 'dump', 'debug'], 'systemd-escape': C => C.cur[0] === '-' ? spl(OPTS['systemd-escape']) : null,
  hwclock: C => ['--show', '--systohc', '--hctosys', '--utc', '--localtime', '-r', '-w', '-s'], cal: C => [], lscpu: C => spl(OPTS.lscpu),
  sar: C => spl(OPTS.sar), iostat: C => spl(OPTS.iostat), pidstat: C => ['-d', '-p', '-r', '-u', '-w', '-t'], mpstat: C => ['-A', '-P', '-u', 'ALL'],
  'ssh-add': C => C.cur[0] === '-' ? spl(OPTS['ssh-add']) : null, 'ssh-agent': C => ['-a', '-c', '-D', '-d', '-k', '-s', '-t'],
  chattr: C => C.n === 0 || (C.n === 1 && C.w[0] === '-R') ? ['+i', '-i', '+a', '-a', '=', '-R'] : null,
  bc: C => ['-l', '-q', '-s', '-w'], expr: C => ['length', 'substr', 'index', 'match'], let: C => [], yes: C => [], tput: C => ['cols', 'lines', 'colors', 'bold', 'sgr0', 'clear'], ulimit: C => ['-a', '-c', '-f', '-n', '-s', '-u', '-v', '-H', '-S'],
  trap: C => C.n === 0 ? [] : CMP_SIGS.concat('EXIT', 'ERR', 'DEBUG'), hash: C => ['-r', '-d', '-l', '-p', '-t'],
};
// prefixes that take a command after them
const CMD_PREFIX = { sudo: /^-(u|g|p|U|C|D|h|r|t|T)$/, nohup: null, time: null, exec: null, command: null, builtin: null, nice: /^-n$/, ionice: /^-(c|n|p)$/, timeout: /^-(s|k)$/, watch: /^-(n|d)$/, strace: /^-(e|o|p|s|u)$/, 'systemd-run': null, xargs: /^-(I|n|d|L|P|a|E)$/, env: null, chrt: null, taskset: null };

function cmpFiles(s, word, opts) {
  const env = s.sh; const exp = word.replace(/^~(?=\/|$)/, env.home);
  const um = word.match(/^~([a-z_][\w-]*)?$/);
  if (um && !word.includes('/')) return { cands: users(s).filter(u => u.startsWith(um[1] || '')).map(u => '~' + u + '/'), disp: users(s).filter(u => u.startsWith(um[1] || '')).map(u => '~' + u) };
  const dpart = exp.includes('/') ? exp.slice(0, exp.lastIndexOf('/') + 1) : '';
  const base = exp.slice(dpart.length); const dir = abs(env, dpart || '.'); const n = get(s, dir) || devNode(s, dir);
  if (!n || n.t !== 'd') return { cands: [], disp: [] };
  const rd = real(s, dir) || dir;
  const shown = word.startsWith('~') ? word.slice(0, word.length - base.length) : dpart;
  const cands = [], disp = [];
  for (const k of children(s, rd)) {
    if (!k.startsWith(base) || (base[0] !== '.' && k[0] === '.')) continue;
    const full = jp(rd, k); const cn = get(s, full) || devNode(s, full); const isDir = cn && cn.t === 'd';
    if (opts && opts.dirs && !isDir) continue;
    if (opts && opts.exec && !isDir && !(cn && cn.mode & 0o111)) continue;
    cands.push(shown + k.replace(/([ '"$&;|()<>\\])/g, '\\$1') + (isDir ? '/' : ' ')); disp.push(k + (isDir ? '/' : ''));
  }
  return { cands, disp };
}

function complete(s, line) {
  if (!s.sh) s.sh = freshShell(s);
  const m = line.match(/((?:\\ |[^\s])*)$/); const word = m[1]; const before = line.slice(0, line.length - word.length);
  // only look at the current simple command
  const seg = before.split(/\|\||&&|[|;&(`]|\$\(|\bthen\b|\bdo\b|\belse\b/).pop();
  let words = seg.trim() ? seg.trim().split(/\s+/) : [];
  while (words.length && /^[A-Za-z_]\w*=/.test(words[0])) words.shift();
  // skip command prefixes (sudo -u x, nohup, time, ...)
  for (;;) {
    const p = words[0]; if (!p || !(p in CMD_PREFIX)) break;
    if (p === 'sudo' && (words.length === 1 && false)) break;
    let i = 1; const takesArg = CMD_PREFIX[p];
    while (i < words.length && words[i][0] === '-') { if (takesArg && takesArg.test(words[i])) i++; i++; }
    if (p === 'timeout' && i < words.length) i++;            // DURATION
    if (p === 'env') while (i < words.length && words[i].includes('=')) i++;
    if (p === 'chrt' && i < words.length && /^\d+$/.test(words[i])) i++;
    if (p === 'taskset' && i < words.length && /^[\dx,a-f-]+$/i.test(words[i])) i++;
    if (i > words.length) break;
    if (i === words.length) { // completing the word right after the prefix
      const prevW = words[words.length - 1]; if (takesArg && takesArg.test(prevW)) break; // argument to an option, let spec handle
      words = []; break;
    }
    words = words.slice(i);
  }
  const fin = (cands, disp) => {
    const seen = new Set(); const C = [], D = [];
    cands.forEach((c, i) => { if (!seen.has(c)) { seen.add(c); C.push(c); D.push(disp ? disp[i] : c.trim()); } });
    const idx = C.map((c, i) => i).sort((a, b) => C[a] < C[b] ? -1 : C[a] > C[b] ? 1 : 0);
    const cs = idx.map(i => C[i]), ds = idx.map(i => D[i]);
    let common = cs[0] || ''; for (const c of cs) { let i = 0; while (i < common.length && c[i] === common[i]) i++; common = common.slice(0, i); }
    if (cs.length > 1) common = common.replace(/ $/, '');
    return { before, word, cands: cs, common, display: ds };
  };
  // $VAR completion
  if (/^\$\{?[A-Za-z_]*$/.test(word)) { const brace = word[1] === '{'; const pre = word.slice(brace ? 2 : 1); const vars = Object.keys(Object.assign({ HOME: 1, PATH: 1, PWD: 1, USER: 1, HOSTNAME: 1, SHELL: 1, OLDPWD: 1, UID: 1, RANDOM: 1, HISTSIZE: 1, LANG: 1 }, s.sh.vars)).filter(v => v.startsWith(pre)); return fin(vars.map(v => (brace ? '${' + v + '}' : '$' + v) + ' '), vars.map(v => v)); }
  // first word: commands (or paths)
  if (!words.length) {
    if (word.includes('/') || word.startsWith('.')) { const f = cmpFiles(s, word, { exec: true }); return fin(f.cands, f.disp); }
    if (word.startsWith('~')) { const f = cmpFiles(s, word); return fin(f.cands, f.disp); }
    const l = CMP_CMDS(s).concat(Object.keys(s.sh.aliases || {}), Object.keys(s.sh.funcs || {})).filter(k => k.startsWith(word));
    return fin(l.map(k => k + ' '), l);
  }
  const cmd = ALIASES[words[0]] && words[0] !== 'yum' ? words[0] : words[0] === 'yum' ? 'dnf' : words[0];
  const name = ({ vi: 'vim', ll: 'ls', la: 'ls', egrep: 'grep', fgrep: 'grep', lvresize: 'lvresize', 'mkfs.ext3': 'mkfs.ext4', ncat: 'nc', dnf5: 'dnf', 'firewall-offline-cmd': 'firewall-offline-cmd' })[cmd] || cmd;
  const w = words.slice(1); const n = w.length; // index of the word being completed
  const prev = n ? w[n - 1] : cmd;
  let cur = word, eqOpt = null, eqPre = '';
  const em = word.match(/^(--[\w-]+)=(.*)$/); if (em) { eqOpt = em[1]; eqPre = em[1] + '='; cur = em[2]; }
  if (/^-{1,2}[\w-]*$/.test(prev) && !em && prev.startsWith('--') && w.length) eqOpt = null;
  const C = { s, w: w.concat(word), cur, prev, n, eqOpt, cmd: name };
  let list = null; let dirsOnly = false;
  const spec = COMP[name];
  if (spec === 'dirs') dirsOnly = true;
  else if (typeof spec === 'function') { try { list = spec(C); } catch (e) { list = null; } }
  // option completion
  if ((list == null || (word.startsWith('-') && !eqOpt)) && word.startsWith('-') && !eqOpt) {
    const o = OPTS[name] || (name === 'firewall-cmd' || name === 'firewall-offline-cmd' ? FWOPTS : null);
    if (o) { const l = spl(o).filter(x => x.startsWith(word)); return fin(l.map(x => x + (x.endsWith('=') ? '' : ' ')), l); }
    if (list == null) return fin([], []);
  }
  if ((name === 'firewall-cmd' || name === 'firewall-offline-cmd') && list == null && !eqOpt) { const l = spl(FWOPTS).filter(x => x.startsWith(word)); if (!word || word.startsWith('-')) return fin(l.map(x => x + (x.endsWith('=') ? '' : ' ')), l); }
  if (list != null) {
    const l = list.filter(x => x != null && String(x).startsWith(cur));
    return fin(l.map(x => eqPre + x + (/[=@/:,]$/.test(x) ? '' : ' ')), l.map(x => String(x)));
  }
  if (eqOpt) { const f = cmpFiles(s, cur, {}); return fin(f.cands.map(x => eqPre + x), f.disp); }
  const f = cmpFiles(s, word, { dirs: dirsOnly }); return fin(f.cands, f.disp);
}
const FWOPTS = '--state --reload --complete-reload --runtime-to-permanent --check-config --permanent --zone= --get-zones --get-services --get-default-zone --set-default-zone= --get-active-zones --get-zone-of-interface= --list-all --list-all-zones --list-services --list-ports --list-rich-rules --list-interfaces --list-sources --add-service= --remove-service= --query-service= --info-service= --add-port= --remove-port= --query-port= --add-rich-rule= --remove-rich-rule= --query-rich-rule= --add-source= --remove-source= --add-interface= --change-interface= --remove-interface= --add-masquerade --remove-masquerade --query-masquerade --add-forward-port= --remove-forward-port= --new-zone= --delete-zone= --panic-on --panic-off --query-panic --version --help';
API.complete = complete;
