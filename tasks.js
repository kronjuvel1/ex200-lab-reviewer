// ===================== RHCSA (EX200, RHEL 10) TASK BANK — randomisable =====================
// Each task: meta + vary(R) -> params (R.pick returns the FIRST option for seed 0 = the "classic" variant)
// and build(p) -> { desc, hints, sol, setup, check }.
const LAB = (function () {
  const X = RH._;
  const REPO = X.REPO_BASE;
  const repoFile = `[BaseOS]\nname=RHEL 10 BaseOS\nbaseurl=${REPO}/BaseOS\nenabled=1\ngpgcheck=1\ngpgkey=file:///etc/pki/rpm-gpg/RPM-GPG-KEY-redhat-release\n\n[AppStream]\nname=RHEL 10 AppStream\nbaseurl=${REPO}/AppStream\nenabled=1\ngpgcheck=1\ngpgkey=file:///etc/pki/rpm-gpg/RPM-GPG-KEY-redhat-release\n`;
  const user = (s, n, o) => { if (!s.users[n]) { X.addUser(s, n, o || {}); s.users[n].pw = X.phash('redhat'); } else if (o && o.groups) { for (const g of o.groups) if (!s.users[n].groups.includes(g)) s.users[n].groups.push(g); } return s.users[n]; };
  const group = (s, g) => { if (!s.groups[g]) s.groups[g] = { gid: Math.max(2000, ...Object.values(s.groups).filter(x => x.gid < 60000).map(x => x.gid + 1)) }; };
  const file = (s, p, c, props) => { X.mkdirp(s, null, p.replace(/\/[^/]+$/, '') || '/'); X.writeFile(s, null, p, c); const n = X.get(s, p); n.ctx = X.policyCtx(s, p); Object.assign(n, props || {}); return n; };
  const lines = t => (t || '').split('\n').map(l => l.replace(/\s+$/, '')).filter(Boolean);
  const nologin = sh => /^\/(usr\/)?s?bin\/(nologin|false)$/.test(sh || '');
  const sameSet = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  const exe = n => !!n && (n.mode & 0o111) !== 0;
  const cap = w => w[0].toUpperCase() + w.slice(1);

  const T = [
    // ---------------- Essential tools ----------------
    { id: 'grep-words', cat: 'Essential tools', title: 'Grep into a file', xp: 10, diff: 1,
      vary: R => ({ word: R.pick(['strato', 'ock', 'ble', 'ine']), out: R.pick(['/root/lines.txt', '/root/matches.txt', '/tmp/found.txt']) }),
      build: p => ({ desc: `Find every line in <code>/usr/share/dict/words</code> that contains the string <code>${p.word}</code> and write those lines, in their original order, to <code>${p.out}</code>. Nothing else should be in the file.`,
        hints: ['grep reads a file and prints matching lines.', 'Use output redirection (>) to create the file.'],
        sol: [`grep ${p.word} /usr/share/dict/words > ${p.out}`],
        check: (s, H) => { const want = X.WORDS.filter(w => w.includes(p.word)); return [[`${p.out} exists`, H.get(p.out)], [`Contains exactly the ${want.length} matching lines, in order`, sameSet(lines(H.read(p.out)), want)]]; } }) },
    { id: 'tar-bz2', cat: 'Essential tools', title: 'Compressed archive', xp: 10, diff: 1,
      vary: R => { const c = R.pick([['bzip2', 'j', '.tar.bz2', 'BZ2'], ['gzip', 'z', '.tar.gz', 'GZ'], ['xz', 'J', '.tar.xz', 'XZ']]); const src = R.pick([['/usr/local', 'usr/local/bin/backup.sh'], ['/etc/ssh', 'etc/ssh/sshd_config']]); return { comp: c[0], flag: c[1], ext: c[2], tag: c[3], src: src[0], member: src[1], name: R.pick(['/root/backup', '/root/archive']) + c[2] }; },
      build: p => ({ desc: `Create a <b>${p.comp}</b>-compressed tar archive of <code>${p.src}</code> named <code>${p.name}</code>.`,
        hints: [`tar: c = create, ${p.flag} = ${p.comp}, f = file name.`, `The file name alone does not compress anything — the ${p.flag} option does.`],
        sol: [`tar -c${p.flag}f ${p.name} ${p.src}`],
        check: (s, H) => { const t = H.read(p.name) || ''; return [[`${p.name} exists`, !!t], [`Archive is ${p.comp} compressed (check with: file ${p.name})`, t.startsWith(p.tag + ':TARv1')], [`Archive contains ${p.member}`, t.includes('"' + p.member + '"')]]; } }) },
    { id: 'links', cat: 'Essential tools', title: 'Hard and soft links', xp: 10, diff: 1,
      vary: R => { const tgt = R.pick(['/etc/hosts', '/etc/fstab', '/etc/resolv.conf']); const b = tgt.split('/').pop(); return { tgt, hard: `/root/${b}.hard`, soft: `/root/${b}.soft` }; },
      build: p => ({ desc: `Create a <b>hard link</b> <code>${p.hard}</code> to <code>${p.tgt}</code>, and a <b>symbolic link</b> <code>${p.soft}</code> that points to <code>${p.tgt}</code>.`,
        hints: ['ln without options makes hard links; ln -s makes symbolic links.', 'ls -li shows inode numbers — a hard link shares the inode.'],
        sol: [`ln ${p.tgt} ${p.hard}`, `ln -s ${p.tgt} ${p.soft}`],
        check: (s, H) => { const sl = H.lget(p.soft); return [[`${p.hard} shares the inode of ${p.tgt}`, s.fs[p.hard] != null && s.fs[p.hard] === s.fs[p.tgt]], [`${p.soft} is a symlink to ${p.tgt}`, !!sl && sl.t === 'l' && X.norm(sl.tgt[0] === '/' ? sl.tgt : '/root/' + sl.tgt) === p.tgt]]; } }) },
    { id: 'find-julia', cat: 'Essential tools', title: 'Find and copy files', xp: 15, diff: 2,
      vary: R => ({ who: R.pick(['julia', 'olivia', 'marco']), dest: R.pick(['/root/findfiles', '/root/found']) }),
      build: p => ({ desc: `Find all <b>regular files</b> owned by user <code>${p.who}</code> anywhere on the system and copy them into the directory <code>${p.dest}/</code> (create it). Directory structure does not need to be kept.`,
        setup: s => { user(s, p.who); const o = { u: p.who, g: p.who }; file(s, `/var/tmp/${p.who}-notes.txt`, 'notes\n', o); file(s, '/opt/reports/q3-summary.csv', 'q,total\n', o); file(s, `/usr/share/doc/${p.who}-guide.txt`, 'guide\n', o); file(s, `/tmp/.${p.who}-cache`, 'x\n', o); file(s, '/opt/reports/q4-summary.csv', 'q,total\n'); },
        hints: ['find / -user NAME -type f lists them.', 'find can run a command per result: -exec cp ... {} DEST \\;'],
        sol: [`mkdir -p ${p.dest}`, `find / -user ${p.who} -type f -exec cp -a {} ${p.dest}/ \\;`],
        check: (s, H) => { const own = Object.keys(s.fs).filter(k => !k.startsWith(p.dest + '/') && X.lget(s, k).t === 'f' && X.lget(s, k).u === p.who); const names = own.map(k => k.split('/').pop()); const miss = names.filter(n => !H.get(p.dest + '/' + n)); const extra = H.get(p.dest) ? Object.keys(s.fs).filter(k => k.startsWith(p.dest + '/') && !names.includes(k.split('/').pop())) : []; return [[`${p.dest} is a directory`, H.get(p.dest) && H.get(p.dest).t === 'd'], [`All ${names.length} of ${p.who}'s files copied` + (miss.length ? ` (missing: ${miss.join(', ')})` : ''), miss.length === 0], ['No files from other users copied', extra.length === 0]]; } }) },
    { id: 'logs-secure', cat: 'Essential tools', title: 'Extract log lines', xp: 10, diff: 1,
      vary: R => ({ pat: R.pick(['Failed password', 'Accepted publickey', 'invalid user']), out: R.pick(['/root/failed.txt', '/root/auth-report.txt']) }),
      build: p => ({ desc: `Save every line of <code>/var/log/secure</code> that contains <code>${p.pat}</code> to <code>${p.out}</code>, in the original order.`,
        hints: ['grep with a quoted pattern containing a space.'], sol: [`grep '${p.pat}' /var/log/secure > ${p.out}`],
        check: (s, H) => { const want = lines(H.read('/var/log/secure')).filter(l => l.includes(p.pat)); return [[`${p.out} has exactly the matching lines`, sameSet(lines(H.read(p.out)), want)]]; } }) },

    // ---------------- Software ----------------
    { id: 'repos', cat: 'Software', title: 'Configure DNF repositories', xp: 20, diff: 2, noRepos: true,
      vary: R => ({ pk1: R.pick(['tmux', 'tree', 'zip']), pk2: R.pick(['git', 'wget', 'nginx']) }),
      build: p => ({ desc: `Configure this system to use these repositories, then install the packages <code>${p.pk1}</code> and <code>${p.pk2}</code>:<br>• BaseOS: <code>${REPO}/BaseOS</code><br>• AppStream: <code>${REPO}/AppStream</code><br>Packages must be GPG-verified; the key is at <code>${REPO}/RPM-GPG-KEY-redhat-release</code> (it is also already in <code>/etc/pki/rpm-gpg/</code>).`,
        hints: ['Write a .repo file in /etc/yum.repos.d with one [section] per repo: name, baseurl, enabled, gpgcheck, gpgkey.', 'dnf config-manager --add-repo URL creates entries too — but then you must still handle the GPG key (gpgkey= line or rpm --import).', 'Verify with: dnf repolist'],
        sol: [`cat > /etc/yum.repos.d/rhcsa.repo <<'EOF'\n${repoFile}EOF`, `dnf install -y ${p.pk1} ${p.pk2}`],
        check: (s, H) => { const r = H.repos().filter(x => x.enabled && !x.err); return [['A BaseOS repo is enabled and reachable', r.some(x => x.kind === 'BaseOS')], ['An AppStream repo is enabled and reachable', r.some(x => x.kind === 'AppStream')], ['GPG checking is on and the key is configured', r.length > 0 && r.every(x => x.gpgcheck && x.gpgok)], [`${p.pk1} (BaseOS) is installed`, H.pkg(p.pk1)], [`${p.pk2} (AppStream) is installed`, H.pkg(p.pk2)]]; } }) },
    { id: 'httpd', cat: 'Software', title: 'Install & expose a web server', xp: 15, diff: 1, persist: true, needsRepo: true,
      vary: R => ({ svc: R.pick(['http', 'https']) }),
      build: p => ({ desc: `Install the Apache web server (<code>httpd</code>), make sure it is running now and starts at boot, and allow <b>${p.svc.toUpperCase()}</b> traffic through the firewall <b>permanently</b>.`,
        hints: ['dnf install, then systemctl enable --now', 'firewall-cmd --permanent ... only changes the saved config — reload or also change runtime.'],
        sol: ['dnf install -y httpd', 'systemctl enable --now httpd', `firewall-cmd --permanent --add-service=${p.svc}`, 'firewall-cmd --reload'],
        check: (s, H) => [['httpd package installed', H.pkg('httpd')], ['httpd running', H.svc('httpd').act], ['httpd enabled at boot', H.svc('httpd').en], [`${p.svc} allowed in the runtime firewall`, s.fw.running && s.fw.rt.services.includes(p.svc)], [`${p.svc} allowed in the permanent firewall`, s.fw.perm.services.includes(p.svc)]] }) },
    { id: 'local-rpm', cat: 'Software', title: 'Install a local RPM', xp: 10, diff: 1,
      vary: R => ({ dir: R.pick(['/root/rpms', '/tmp/downloads']) }),
      build: p => ({ desc: `A package file has been downloaded to <code>${p.dir}/</code>. Install it.`, setup: s => file(s, `${p.dir}/htop-3.3.0-5.el10.x86_64.rpm`, 'RPM:htop\n'),
        hints: ['dnf install ./path/to/file.rpm works without any repository.', 'rpm -ivh also works for a single local package.'],
        sol: [`dnf install -y ${p.dir}/htop-3.3.0-5.el10.x86_64.rpm`], check: (s, H) => [['htop is installed (rpm -q htop)', H.pkg('htop')]] }) },
    { id: 'flatpak-install', cat: 'Software', title: 'Flatpak: add remote & install', xp: 20, diff: 2, needsRepo: true,
      vary: R => ({ rem: R.pick(['rhel-apps', 'rhel', 'apps']), app: R.pick(['org.gnome.Calculator', 'org.gnome.Characters', 'org.inkscape.Inkscape']) }),
      build: p => ({ desc: `Configure a <b>system-wide</b> Flatpak remote named <code>${p.rem}</code> using <code>${X.FP_REPO}</code>, then install the application <code>${p.app}</code> from it system-wide.`,
        hints: ['The flatpak command itself may not be installed yet.', 'flatpak remote-add NAME URL', 'flatpak install REMOTE APP-ID (add -y to skip the prompt)'],
        sol: ['dnf install -y flatpak', `flatpak remote-add --if-not-exists ${p.rem} ${X.FP_REPO}`, `flatpak install -y ${p.rem} ${p.app}`],
        check: (s, H) => { const r = s.fp.remotes[p.rem]; return [['flatpak package installed', H.pkg('flatpak')], [`System remote ${p.rem} points at the right URL`, !!r && r.url.replace('https', 'http') === X.FP_REPO], [`${p.app} installed system-wide`, s.fp.apps.some(a => a.id === p.app && a.scope === 'system')]]; } }) },
    { id: 'flatpak-remove', cat: 'Software', title: 'Flatpak: remove an app', xp: 10, diff: 1,
      vary: R => { const pair = R.pick([['org.gnome.TextEditor', 'org.mozilla.firefox', 'Text Editor'], ['org.mozilla.firefox', 'org.gnome.TextEditor', 'Firefox']]); return { rm: pair[0], keep: pair[1], name: pair[2] }; },
      build: p => ({ desc: `Uninstall the Flatpak application <b>${p.name}</b> from the system installation. The other installed application must stay.`,
        setup: s => { X.installPkg(s, 'flatpak'); s.fp.remotes['rhel-apps'] = { name: 'rhel-apps', url: X.FP_REPO, scope: 'system', user: null }; s.fp.apps.push({ id: 'org.gnome.TextEditor', remote: 'rhel-apps', scope: 'system', user: null }, { id: 'org.mozilla.firefox', remote: 'rhel-apps', scope: 'system', user: null }); },
        hints: ['flatpak list shows the application IDs.', 'flatpak uninstall APP-ID'], sol: [`flatpak uninstall -y ${p.rm}`],
        check: s => [[`${p.rm} removed`, !s.fp.apps.some(a => a.id === p.rm)], [`${p.keep} still installed`, s.fp.apps.some(a => a.id === p.keep)]] }) },

    // ---------------- Shell scripts ----------------
    { id: 'script-greet', cat: 'Shell scripts', title: 'Conditional script', xp: 20, diff: 2,
      vary: R => { const w = R.pick([['me', 'you'], ['ping', 'pong'], ['yes', 'no']]); return { a: w[0], b: w[1], name: R.pick(['greet', 'respond']), code: R.pick([1, 2]) }; },
      build: p => { const path = `/usr/local/bin/${p.name}`; return { desc: `Create an executable script <code>${path}</code>. Run as <code>${p.name} ${p.a}</code> it prints <code>${p.b}</code>; run as <code>${p.name} ${p.b}</code> it prints <code>${p.a}</code>. With any other argument, or none, it prints <code>Usage: ${p.name} ${p.a}|${p.b}</code> and exits with status <b>${p.code}</b>.`,
        hints: [`Start with #!/bin/bash, then if [ "$1" = "${p.a}" ]; then ... elif ... else ... fi — or use case "$1" in ... esac`, 'Quote "$1" so an empty argument does not break the test.', `chmod +x makes it executable; exit ${p.code} sets the status.`],
        sol: [`cat > ${path} <<'EOF'\n#!/bin/bash\ncase "$1" in\n  ${p.a}) echo ${p.b} ;;\n  ${p.b}) echo ${p.a} ;;\n  *) echo "Usage: ${p.name} ${p.a}|${p.b}"; exit ${p.code} ;;\nesac\nEOF`, `chmod +x ${path}`],
        check: (s, H) => { const a = H.run(`${p.name} ${p.a}`), b = H.run(`${p.name} ${p.b}`), c = H.run(`${p.name} xyz`), d = H.run(p.name); const u = new RegExp(`Usage: ${p.name} ${p.a}\\|${p.b}`); return [[`${path} exists and is executable`, exe(H.get(path))], [`${p.name} ${p.a} → ${p.b}`, a.stdout.trim() === p.b && a.code === 0], [`${p.name} ${p.b} → ${p.a}`, b.stdout.trim() === p.a && b.code === 0], [`${p.name} xyz → usage message, exit ${p.code}`, u.test(c.out) && c.code === p.code], [`${p.name} (no argument) → usage, exit ${p.code}`, u.test(d.out) && d.code === p.code]]; } }; } },
    { id: 'script-mkusers', cat: 'Shell scripts', title: 'Loop over a file', xp: 25, diff: 3,
      vary: R => ({ name: R.pick(['mkusers', 'addusers']), code: R.pick([2, 3]), existing: R.pick(['webadm', 'devon']) }),
      build: p => { const path = `/usr/local/bin/${p.name}`; return { desc: `Create an executable script <code>${path}</code> that takes a <b>file name</b> as its first argument and creates a local user for each name in that file (one per line). Users that already exist must be skipped without failing. If no argument is given, print <code>Usage: ${p.name} FILE</code> and exit with status <b>${p.code}</b>.`,
        setup: s => user(s, p.existing),
        hints: ['for u in $(cat "$1"); do ... done   (or: while read u; do ... done < "$1")', 'id NAME &>/dev/null returns 0 if the user exists.', 'Test for a missing argument with [ -z "$1" ] or [ $# -eq 0 ].'],
        sol: [`cat > ${path} <<'EOF'\n#!/bin/bash\nif [ -z "$1" ]; then\n  echo "Usage: ${p.name} FILE"\n  exit ${p.code}\nfi\nwhile read u; do\n  if id "$u" &>/dev/null; then\n    echo "$u exists, skipping"\n  else\n    useradd "$u"\n  fi\ndone < "$1"\nEOF`, `chmod 755 ${path}`],
        check: (s, H) => { const t = H.run(`printf 'alpha\\nbeta\\n${p.existing}\\n' > /tmp/u.txt; ${p.name} /tmp/u.txt`); const u = H.run(p.name); return [['Script exists and is executable', exe(H.get(path))], ['Creates the listed users (tested with alpha, beta)', !!t.s.users.alpha && !!t.s.users.beta], [`Leaves existing user ${p.existing} untouched`, !!t.s.users[p.existing] && t.s.users[p.existing].uid === s.users[p.existing].uid], [`No argument → usage message, exit ${p.code}`, new RegExp(`Usage: ${p.name} FILE`).test(u.out) && u.code === p.code]]; } }; } },
    { id: 'script-count', cat: 'Shell scripts', title: 'Process command output', xp: 20, diff: 2,
      vary: R => ({ path: R.pick(['/root/countfiles.sh', '/usr/local/bin/countfiles']) }),
      build: p => ({ desc: `Create an executable script <code>${p.path}</code>. For <b>each</b> directory passed as an argument it prints one line <code>DIR: N</code>, where N is the number of regular files <b>directly</b> inside that directory (not in subdirectories). Example: <code>${p.path} /srv/a /srv/b</code>.`,
        setup: s => { ['/srv/a/1.txt', '/srv/a/2.txt', '/srv/a/3.log', '/srv/b/only.txt', '/srv/b/sub/deep.txt'].forEach(f => file(s, f, 'x\n')); },
        hints: ['Loop over all arguments with for d in "$@".', 'find "$d" -maxdepth 1 -type f | wc -l counts files.', 'Capture output with n=$(...).'],
        sol: [`cat > ${p.path} <<'EOF'\n#!/bin/bash\nfor d in "$@"; do\n  n=$(find "$d" -maxdepth 1 -type f | wc -l)\n  echo "$d: $n"\ndone\nEOF`, `chmod +x ${p.path}`],
        check: (s, H) => { const r = H.run(`${p.path} /srv/a /srv/b`); const l = lines(r.stdout).map(x => x.replace(/\s+/g, ' ').trim()); return [['Script is executable', exe(H.get(p.path))], ['Prints "/srv/a: 3"', l[0] === '/srv/a: 3'], ['Prints "/srv/b: 1" (subdirectories not counted)', l[1] === '/srv/b: 1']]; } }) },

    // ---------------- Operate running systems ----------------
    { id: 'root-recover', cat: 'Running systems', title: 'Recover the root password', xp: 30, diff: 3, manual: true,
      vary: R => ({ pw: R.pick(['RedHat10!', 'Exam#2026', 'Reset-Me10']) }),
      build: p => ({ desc: `Nobody knows the <code>root</code> password and <code>student</code> has no sudo rights. Interrupt the boot process and set the root password to <code>${p.pw}</code>. SELinux must stay <b>enforcing</b> and root must be able to log in afterwards (test with <code>su -</code>).<br><span class="small">Here <code>reboot</code> (or the <b>GRUB…</b> button, which works for any user) stops at the GRUB menu.</span>`,
        setup: s => { s.users.root.pw = X.phash('forgotten-' + X.rhex(6)); s.users.student.groups = s.users.student.groups.filter(g => g !== 'wheel'); s.loginUser = 'student'; s.grubPause = true; s.sh = null; },
        hints: ['At the GRUB menu type e, then edit the line that starts with linux.', 'RHEL 10 method: change ro to rw, delete rhgb quiet, append init=/bin/bash, then boot it (:wq / Ctrl+X).', 'In that shell: passwd, then touch /.autorelabel (SELinux must relabel /etc/shadow), then exec /sbin/init.', 'Alternative (rd.break): mount -o remount,rw /sysroot; chroot /sysroot; passwd; touch /.autorelabel; exit; exit.'],
        sol: ['# press GRUB… (or reboot), then type e at the menu', '# linux line: replace "ro" with "rw", remove "rhgb quiet", append: init=/bin/bash  → save (Ctrl+X)', `passwd          # type ${p.pw} twice`, 'touch /.autorelabel', 'exec /sbin/init', `# after boot, as student:  su -   (password ${p.pw})`],
        check: s => [[`root password is ${p.pw}`, s.users.root.pw === X.phash(p.pw)], ['/etc/shadow has a valid SELinux label (relabel done)', !s.shadowBad], ['System booted normally (not stuck in a rescue shell)', !s.rescue], ['SELinux is enforcing', s.se.mode === 'enforcing']] }) },
    { id: 'target', cat: 'Running systems', title: 'Default boot target', xp: 10, diff: 1, persist: true,
      vary: R => ({}),
      build: p => ({ desc: 'Configure the system to boot into the <b>multi-user</b> (text) target by default.', hints: ['systemctl get-default / set-default'], sol: ['systemctl set-default multi-user.target'], check: s => [['Default target is multi-user.target', s.defTarget === 'multi-user.target']] }) },
    { id: 'tuned', cat: 'Running systems', title: 'Tuning profile', xp: 10, diff: 1, persist: true,
      vary: R => ({ start: R.pick(['balanced', 'powersave', 'throughput-performance']) }),
      build: p => ({ desc: 'Apply the <b>recommended</b> tuned profile for this machine and make sure it stays active after a reboot.', setup: s => { s.tuned = p.start; },
        hints: ['tuned-adm recommend tells you which one.', 'tuned-adm profile NAME applies it; tuned must be enabled.'], sol: ['tuned-adm profile $(tuned-adm recommend)'],
        check: (s, H) => [['Active profile is virtual-guest (the recommended one)', s.tuned === 'virtual-guest'], ['tuned service enabled & running', H.svc('tuned').en && H.svc('tuned').act]] }) },
    { id: 'procs', cat: 'Running systems', title: 'Tame runaway processes', xp: 15, diff: 2,
      vary: R => ({ hog: R.seed ? 4000 + Math.floor(R.r() * 900) : 4242, mem: R.seed ? 5000 + Math.floor(R.r() * 900) : 4310, nice: R.pick([10, 5, 15, 19]) }),
      build: p => ({ desc: `One process is using almost all of the CPU — <b>terminate</b> it. Another process is using the most memory — keep it running but change its <b>nice value to ${p.nice}</b>.`,
        setup: s => { user(s, 'batchsvc'); s.procs.push({ pid: p.hog, ppid: 1, u: 'batchsvc', ni: 0, cpu: 97.3, mem: 0.4, cmd: '/usr/bin/cpuburn --threads 2', keep: true }, { pid: p.mem, ppid: 1, u: 'root', ni: 0, cpu: 2.1, mem: 61.8, cmd: 'java -Xmx3g -jar /opt/reports/report.jar', keep: true }); },
        hints: ['ps aux --sort=-%cpu | head  (or top)', 'kill PID; renice -n N -p PID'], sol: [`kill ${p.hog}`, `renice -n ${p.nice} -p ${p.mem}`],
        check: s => { const m = s.procs.find(x => x.pid === p.mem); return [['CPU hog (cpuburn) terminated', !s.procs.some(x => x.pid === p.hog)], ['Memory hog (java) still running', !!m], [`java process has nice value ${p.nice}`, !!m && m.ni === p.nice]]; } }) },
    { id: 'journal', cat: 'Running systems', title: 'Persistent journal', xp: 15, diff: 2, persist: true,
      vary: R => ({}),
      build: p => ({ desc: 'Configure <code>systemd-journald</code> so that journal entries are <b>preserved across reboots</b>. (RHEL 10 note: the shipped defaults now live in <code>/usr/lib/systemd/journald.conf</code>; local overrides go in <code>/etc/systemd/journald.conf.d/</code>.)',
        hints: ['With Storage=auto (the default), journald persists only if /var/log/journal exists.', 'Or set Storage=persistent in a drop-in like /etc/systemd/journald.conf.d/00-persist.conf, then restart systemd-journald.'],
        sol: ['mkdir -p /etc/systemd/journald.conf.d', "printf '[Journal]\\nStorage=persistent\\n' > /etc/systemd/journald.conf.d/00-persist.conf", 'systemctl restart systemd-journald'],
        check: (s, H) => [['Journal is persistent (/var/log/journal in use)', s.journal.mode === 'persistent' || H.journalConf() === 'persistent' || (H.journalConf() === 'auto' && !!H.get('/var/log/journal'))]] }) },
    { id: 'grub-arg', cat: 'Running systems', title: 'Kernel boot argument', xp: 15, diff: 2, persist: true,
      vary: R => ({ arg: R.pick(['audit=1', 'audit_backlog_limit=8192', 'nosmt']) }),
      build: p => ({ desc: `Add the kernel argument <code>${p.arg}</code> to <b>every installed kernel</b> so it is used on every boot. Do not remove any existing arguments.`,
        hints: ['grubby --info=ALL shows current arguments.', 'grubby --update-kernel=ALL --args="..."', 'Editing /etc/default/grub alone is NOT enough on RHEL 10 (BLS) unless you run grub2-mkconfig with --update-bls-cmdline.'],
        sol: [`grubby --update-kernel=ALL --args="${p.arg}"`],
        check: s => [[`All boot entries contain ${p.arg}`, s.boot.entries.every(e => e.args.split(/\s+/).includes(p.arg))], ['Existing arguments kept (e.g. rd.lvm.lv=rhel/root)', s.boot.entries.every(e => e.args.includes('rd.lvm.lv=rhel/root'))]] }) },

    // ---------------- Storage ----------------
    { id: 'swap-part', cat: 'Local storage', title: 'Add a swap partition', xp: 20, diff: 2, persist: true,
      vary: R => ({ size: R.pick([512, 256, 768]) }),
      build: p => ({ desc: `On <code>/dev/vdb</code> (use a <b>GPT</b> label) create a new <b>${p.size} MiB</b> partition, make it swap space, and activate it now and at every boot. The existing swap must remain active.`,
        hints: [`fdisk /dev/vdb (g, n, +${p.size}M, w) or parted -s /dev/vdb mklabel gpt mkpart swap1 linux-swap 1MiB ${p.size + 1}MiB`, 'mkswap, then add an /etc/fstab line with type swap and mount point none', 'swapon -a tests the fstab line; swapon --show verifies.'],
        sol: [`parted -s /dev/vdb mklabel gpt mkpart swap1 linux-swap 1MiB ${p.size + 1}MiB`, 'mkswap /dev/vdb1', 'echo "UUID=$(blkid -s UUID -o value /dev/vdb1) none swap defaults 0 0" >> /etc/fstab', 'swapon -a'],
        check: (s, H) => { const lo = p.size * 0.94, hi = p.size * 1.06; const x = H.partsOf('/dev/vdb').find(q => q.size >= lo && q.size <= hi && H.fsys(q.dev) && H.fsys(q.dev).type === 'swap'); return [['/dev/vdb uses a GPT partition table', s.disks['/dev/vdb'].label === 'gpt'], [`A ~${p.size} MiB swap partition exists on /dev/vdb`, !!x], ['That partition is active swap', !!x && s.swaps.includes(x.dev)], ['The original rhel-swap is still active', s.swaps.includes('/dev/mapper/rhel-swap')]]; } }) },
    { id: 'lvm-new', cat: 'Local storage', title: 'Create LVM storage', xp: 30, diff: 3, persist: true,
      vary: R => ({ vg: R.pick(['datavg', 'vgdata', 'storevg']), lv: R.pick(['datalv', 'lvdata', 'projects']), pe: R.pick([16, 8, 32]), ext: R.pick([50, 40, 60]), fs: R.pick(['ext4', 'xfs']), mp: R.pick(['/mnt/data', '/srv/data', '/data']), start: 1, mklabel: true, partno: 1 }),
      build: p => { const end = p.start + 2048; const dev = `/dev/mapper/${p.vg}-${p.lv}`; const part = `/dev/vdb${p.partno}`; return { desc: `Using a new <b>2 GiB</b> partition on <code>/dev/vdb</code>: create volume group <code>${p.vg}</code> with a physical extent size of <b>${p.pe} MiB</b>, and in it a logical volume <code>${p.lv}</code> of exactly <b>${p.ext} extents</b>. Format it <b>${p.fs}</b> and mount it persistently on <code>${p.mp}</code> using the filesystem <b>UUID</b>.`,
        hints: ['vgcreate -s SIZE NAME DEVICE', 'lvcreate -n NAME -l EXTENTS VG  (-l = extents, -L = size)', 'blkid shows the UUID; use UUID=... in /etc/fstab, then systemctl daemon-reload and mount -a'],
        sol: [`parted -s /dev/vdb ${p.mklabel ? 'mklabel gpt ' : ''}mkpart lvm${p.partno} ${p.start}MiB ${end}MiB set ${p.partno} lvm on`, `vgcreate -s ${p.pe}M ${p.vg} ${part}`, `lvcreate -n ${p.lv} -l ${p.ext} ${p.vg}`, `mkfs.${p.fs} /dev/${p.vg}/${p.lv}`, `mkdir -p ${p.mp}`, `echo "UUID=$(blkid -s UUID -o value /dev/${p.vg}/${p.lv}) ${p.mp} ${p.fs} defaults 0 0" >> /etc/fstab`, 'systemctl daemon-reload', 'mount -a'],
        check: (s, H) => { const vg = s.vgs[p.vg]; const lv = H.lv(`${p.vg}/${p.lv}`); const fe = H.fstab().find(e => e.mp === p.mp); const m = H.mountAt(p.mp); return [[`VG ${p.vg} exists with ${p.pe} MiB extents`, !!vg && vg.pe === p.pe], [`LV ${p.lv} has ${p.ext} extents (${p.ext * p.pe} MiB)`, !!lv && lv.size === p.ext * p.pe], [`${p.lv} is formatted ${p.fs}`, !!H.fsys(dev) && H.fsys(dev).type === p.fs], [`/etc/fstab mounts it by UUID on ${p.mp}`, !!fe && /^UUID=/i.test(fe.spec) && H.canon(fe.spec) === dev], [`Mounted on ${p.mp}`, !!m && m.src === dev]]; } }; } },
    { id: 'lv-extend', cat: 'Local storage', title: 'Extend a logical volume', xp: 20, diff: 2, persist: true,
      vary: R => ({ target: R.pick([600, 800, 500]), fs: R.pick(['xfs', 'ext4']) }),
      build: p => ({ desc: `The logical volume <code>database</code> in volume group <code>vgsrv</code> (mounted on <code>/srv/db</code>, ${p.fs}) is too small. Resize it to <b>${p.target} MiB</b> (anything from ${p.target - 30} to ${p.target + 30} MiB is accepted). The filesystem must grow too and its data must survive.`,
        setup: s => { s.disks['/dev/vdc'] = { size: 5120, label: 'gpt', parts: [{ n: 1, start: 1, end: 2049, type: 'lvm', name: '' }] }; s.pvs['/dev/vdc1'] = { vg: 'vgsrv', uuid: X.rhex(6) }; s.vgs.vgsrv = { pe: 4, uuid: X.rhex(6) }; s.lvs['vgsrv/database'] = { size: 300 }; const u = X.uuid(); s.fsys['/dev/mapper/vgsrv-database'] = { type: p.fs, uuid: u, label: '', size: 300 }; X.mkdirp(s, null, '/srv/db'); X.writeFile(s, null, '/etc/fstab', X.readFile(s, '/etc/fstab') + `UUID=${u} /srv/db ${p.fs} defaults 0 0\n`); X.mountOne(s, 'UUID=' + u, '/srv/db', p.fs); file(s, '/srv/db/records.db', 'important data\n'); },
        hints: ['lvs / df -h to see current sizes.', 'lvextend -r grows the filesystem in the same step.', 'Without -r: xfs_growfs /srv/db (XFS) or resize2fs DEVICE (ext4).'],
        sol: [`lvextend -r -L ${p.target}M /dev/vgsrv/database`],
        check: (s, H) => { const lv = H.lv('vgsrv/database'); const f = H.fsys('/dev/mapper/vgsrv-database'); return [[`LV size between ${p.target - 30} and ${p.target + 30} MiB`, !!lv && lv.size >= p.target - 30 && lv.size <= p.target + 30], ['Filesystem grown to fill the LV', !!lv && !!f && f.size === lv.size], ['Still mounted on /srv/db', !!H.mountAt('/srv/db')], ['Data file /srv/db/records.db intact', (H.read('/srv/db/records.db') || '').includes('important')]]; } }) },
    { id: 'vg-extend', cat: 'Local storage', title: 'Add a PV to a full VG', xp: 25, diff: 3, persist: true,
      vary: R => ({ grow: R.pick([1024, 512, 1536]) }),
      build: p => ({ desc: `Volume group <code>appvg</code> has no free space left. Add the <b>whole disk</b> <code>/dev/vdc</code> to <code>appvg</code>, then grow logical volume <code>applv</code> (and its XFS filesystem on <code>/app</code>) by <b>${p.grow} MiB</b>.`,
        setup: s => { s.disks['/dev/vdb'] = { size: 10240, label: 'gpt', parts: [{ n: 1, start: 1, end: 1025, type: 'lvm', name: '' }] }; s.pvs['/dev/vdb1'] = { vg: 'appvg', uuid: X.rhex(6) }; s.vgs.appvg = { pe: 4, uuid: X.rhex(6) }; s.lvs['appvg/applv'] = { size: 1020 }; const u = X.uuid(); s.fsys['/dev/mapper/appvg-applv'] = { type: 'xfs', uuid: u, label: '', size: 1020 }; X.mkdirp(s, null, '/app'); X.writeFile(s, null, '/etc/fstab', X.readFile(s, '/etc/fstab') + `/dev/appvg/applv /app xfs defaults 0 0\n`); X.mountOne(s, '/dev/appvg/applv', '/app', 'xfs'); },
        hints: ['vgextend VG DEVICE (it runs pvcreate for you)', `lvextend -r -L +${p.grow}M ...`], sol: ['vgextend appvg /dev/vdc', `lvextend -r -L +${p.grow}M /dev/appvg/applv`],
        check: (s, H) => { const lv = H.lv('appvg/applv'); const f = H.fsys('/dev/mapper/appvg-applv'); return [['/dev/vdc is a PV in appvg', !!s.pvs['/dev/vdc'] && s.pvs['/dev/vdc'].vg === 'appvg'], [`applv grew by ~${p.grow} MiB`, !!lv && lv.size >= 1020 + p.grow - 8 && lv.size <= 1020 + p.grow + 8], ['XFS filesystem grown to match', !!lv && !!f && f.size === lv.size], ['/app still mounted', !!H.mountAt('/app')]]; } }) },
    { id: 'vfat-label', cat: 'Local storage', title: 'VFAT filesystem by label', xp: 20, diff: 2, persist: true, needsRepo: true,
      vary: R => ({ label: R.pick(['BACKUP', 'USBDATA', 'ARCHIVE']), size: R.pick([300, 200, 400]), mp: R.pick(['/mnt/backup', '/mnt/vfat']) }),
      build: p => ({ desc: `Create a <b>${p.size} MiB</b> partition on <code>/dev/vdc</code>, format it <b>VFAT</b> with the label <code>${p.label}</code>, and mount it at boot on <code>${p.mp}</code> using the <b>label</b> (not the device name).`,
        hints: ['mkfs.vfat comes from the dosfstools package.', 'mkfs.vfat -n LABEL', `fstab: LABEL=${p.label} ${p.mp} vfat defaults 0 0`],
        sol: ['dnf install -y dosfstools', `parted -s /dev/vdc mklabel gpt mkpart fat fat32 1MiB ${p.size + 1}MiB`, `mkfs.vfat -n ${p.label} /dev/vdc1`, `mkdir -p ${p.mp}`, `echo "LABEL=${p.label} ${p.mp} vfat defaults 0 0" >> /etc/fstab`, 'systemctl daemon-reload', 'mount -a'],
        check: (s, H) => { const x = H.partsOf('/dev/vdc').find(q => H.fsys(q.dev) && H.fsys(q.dev).type === 'vfat'); const fe = H.fstab().find(e => e.mp === p.mp); const m = H.mountAt(p.mp); return [[`VFAT partition on /dev/vdc, about ${p.size} MiB`, !!x && x.size >= p.size * 0.93 && x.size <= p.size * 1.07], [`Filesystem label is ${p.label}`, !!x && H.fsys(x.dev).label === p.label], [`fstab mounts LABEL=${p.label} on ${p.mp}`, !!fe && fe.spec === 'LABEL=' + p.label], [`Mounted on ${p.mp}`, !!m && !!x && m.src === x.dev]]; } }) },
    { id: 'nfs', cat: 'File systems', title: 'Mount an NFS share', xp: 15, diff: 2, persist: true, needsRepo: true,
      vary: R => ({ ex: R.pick(['/exports/share', '/exports/data']), mp: R.pick(['/mnt/share', '/mnt/nfs', '/data/remote']) }),
      build: p => ({ desc: `The server <code>classroom.example.com</code> exports <code>${p.ex}</code>. Mount it on <code>${p.mp}</code>, persistently.`,
        hints: ['showmount -e classroom.example.com (needs nfs-utils)', `fstab: classroom.example.com:${p.ex} ${p.mp} nfs defaults,_netdev 0 0`],
        sol: ['dnf install -y nfs-utils', `mkdir -p ${p.mp}`, `echo "classroom.example.com:${p.ex} ${p.mp} nfs defaults,_netdev 0 0" >> /etc/fstab`, 'systemctl daemon-reload', 'mount -a'],
        check: (s, H) => { const m = H.mountAt(p.mp); return [[`classroom.example.com:${p.ex} mounted on ${p.mp}`, !!m && m.src === 'classroom.example.com:' + p.ex]]; } }) },
    { id: 'autofs', cat: 'File systems', title: 'Automount with autofs', xp: 25, diff: 3, persist: true, needsRepo: true,
      vary: R => ({ ru: R.pick(['remoteuser1', 'remoteuser2', 'remoteuser3']) }),
      build: p => ({ desc: `User <code>${p.ru}</code> has the home directory <code>/rhome/${p.ru}</code>, which lives on <code>classroom.example.com:/rhome/${p.ru}</code>. Configure <b>autofs</b> so that this directory is mounted automatically (read-write) when accessed.`,
        setup: s => user(s, p.ru, { mkhome: false, home: '/rhome/' + p.ru, uid: 1500 + +p.ru.slice(-1) }),
        hints: ['Install autofs; add a master-map line in /etc/auto.master.d/NAME.autofs: /rhome /etc/auto.rhome', `Map line: ${p.ru} -rw,sync classroom.example.com:/rhome/${p.ru}  (or * with & for every user)`, `systemctl enable --now autofs, then ls /rhome/${p.ru}`],
        sol: ['dnf install -y autofs', 'echo "/rhome /etc/auto.rhome" > /etc/auto.master.d/rhome.autofs', `echo "${p.ru} -rw,sync classroom.example.com:/rhome/${p.ru}" > /etc/auto.rhome`, 'systemctl enable --now autofs'],
        check: (s, H) => { const r = H.autofs('/rhome/' + p.ru); return [['autofs enabled and running', H.svc('autofs').en && H.svc('autofs').act], [`/rhome/${p.ru} maps to classroom.example.com:/rhome/${p.ru}`, !!r && r.src === 'classroom.example.com:/rhome/' + p.ru], ['Mount options are read-write', !!r && !/\bro\b/.test(r.opts)], ['Accessing the directory mounts it', !!r && !!H.get(`/rhome/${p.ru}/notes.txt`)]]; } }) },

    // ---------------- Scheduling & time ----------------
    { id: 'cron', cat: 'Scheduling', title: 'User cron job', xp: 15, diff: 1, userOnly: ['user'],
      vary: R => { const t = R.pick([['23', '14'], ['30', '2'], ['5', '18']]); return { user: 'natasha', min: t[0], hour: t[1], msg: R.pick(['RHCSA daily', 'backup done', 'hello world']), dow: R.pick(['*', '1-5']) }; },
      build: p => { const when = `${p.dow === '*' ? 'every day' : 'every weekday (Mon–Fri)'} at ${p.hour.padStart(2, '0')}:${p.min.padStart(2, '0')}`; return { desc: `As user <code>${p.user}</code>, schedule the command <code>/usr/bin/logger "${p.msg}"</code> to run <b>${when}</b>.`, setup: s => user(s, p.user),
        hints: [`crontab -e -u ${p.user} (as root) or crontab -e (as ${p.user})`, 'Fields: minute hour day-of-month month day-of-week command'],
        sol: [`echo '${p.min} ${p.hour} * * ${p.dow} /usr/bin/logger "${p.msg}"' | crontab -u ${p.user} -`],
        check: (s, H) => { const ok = (t, sys) => (t || '').split('\n').map(l => l.trim()).filter(l => l && l[0] !== '#').map(l => l.split(/\s+/)).some(f => +f[0] === +p.min && +f[1] === +p.hour && f[2] === '*' && f[3] === '*' && (f[4] === p.dow || (p.dow === '1-5' && /^mon-fri$/i.test(f[4]))) && (!sys || f[5] === p.user) && f.slice(sys ? 6 : 5).join(' ').includes('logger') && f.join(' ').includes(p.msg)); const cd = Object.keys(s.fs).filter(k => k.startsWith('/etc/cron.d/')).some(k => ok(H.read(k), true)); return [[`${p.user} has a job ${when} running logger "${p.msg}"`, ok(H.cron(p.user), false) || cd], ['crond is enabled and running', H.svc('crond').en && H.svc('crond').act]]; } }; } },
    { id: 'at', cat: 'Scheduling', title: 'One-time job with at', xp: 15, diff: 2, needsRepo: true,
      vary: R => ({ time: R.pick(['23:00', '22:30', '21:15']), file: R.pick(['/root/at-done', '/tmp/at-ran']) }),
      build: p => { const [h, m] = p.time.split(':').map(Number); return { desc: `Using <code>at</code>, schedule <code>touch ${p.file}</code> to run once at <b>${p.time}</b> today. The at daemon must be running and enabled.`,
        hints: ['at is not installed by default.', `echo "command" | at ${p.time}   — atq lists jobs.`], sol: ['dnf install -y at', 'systemctl enable --now atd', `echo "touch ${p.file}" | at ${p.time}`],
        check: (s, H) => { const j = s.at.find(x => { const d = new Date(x.when * 1000); return d.getUTCHours() === h && d.getUTCMinutes() === m && x.cmds.includes('touch ' + p.file); }); return [['at package installed', H.pkg('at')], ['atd enabled and running', H.svc('atd').en && H.svc('atd').act], [`Job queued for ${p.time} running touch ${p.file}`, !!j]]; } }; } },
    { id: 'timer', cat: 'Scheduling', title: 'systemd timer', xp: 25, diff: 3, persist: true,
      vary: R => ({ time: R.pick(['02:00', '03:30', '01:15']), name: R.pick(['cleanup', 'tmpclean']) }),
      build: p => { const [h, m] = p.time.split(':'); return { desc: `Create a systemd service <code>${p.name}.service</code> that runs <code>/usr/local/bin/cleanup.sh</code> (Type=oneshot), and a timer <code>${p.name}.timer</code> that triggers it <b>every day at ${p.time}</b>. Enable and start the timer.`,
        setup: s => file(s, '/usr/local/bin/cleanup.sh', '#!/bin/bash\nfind /var/tmp -name "*.tmp" -mtime +7 -delete\n', { mode: 0o755 }),
        hints: ['Unit files go in /etc/systemd/system/.', `Timer: [Timer] OnCalendar=*-*-* ${p.time}:00 and [Install] WantedBy=timers.target`, `systemctl daemon-reload, then systemctl enable --now ${p.name}.timer; check with systemctl list-timers`],
        sol: [`cat > /etc/systemd/system/${p.name}.service <<'EOF'\n[Unit]\nDescription=Clean old temp files\n\n[Service]\nType=oneshot\nExecStart=/usr/local/bin/cleanup.sh\nEOF`, `cat > /etc/systemd/system/${p.name}.timer <<'EOF'\n[Unit]\nDescription=Daily cleanup at ${p.time}\n\n[Timer]\nOnCalendar=*-*-* ${p.time}:00\nPersistent=true\n\n[Install]\nWantedBy=timers.target\nEOF`, 'systemctl daemon-reload', `systemctl enable --now ${p.name}.timer`],
        check: (s, H) => { const sv = H.read(`/etc/systemd/system/${p.name}.service`) || ''; const tm = H.read(`/etc/systemd/system/${p.name}.timer`) || ''; const cal = ((tm.match(/^\s*OnCalendar\s*=\s*(.+)$/m) || [])[1] || '').trim(); const st = s.svc[p.name + '.timer'] || {}; const re = new RegExp(`^((\\*-)?\\*-\\*\\s+|daily\\s+)?0?${+h}:${m}(:00)?$`); return [[`${p.name}.service runs /usr/local/bin/cleanup.sh`, /^\s*ExecStart\s*=\s*\/usr\/local\/bin\/cleanup\.sh\s*$/m.test(sv)], [`${p.name}.timer fires daily at ${p.time}`, re.test(cal)], ['Timer has [Install] WantedBy=timers.target', /WantedBy\s*=\s*timers\.target/.test(tm)], [`${p.name}.timer enabled and active`, !!st.en && !!st.act]]; } }; } },
    { id: 'chrony', cat: 'Scheduling', title: 'NTP client', xp: 15, diff: 1, persist: true,
      vary: R => ({ srv: R.pick(['classroom.example.com', 'materials.example.com']) }),
      build: p => ({ desc: `Configure this machine as an NTP client of <code>${p.srv}</code>.`,
        hints: [`Edit /etc/chrony.conf: server ${p.srv} iburst`, 'Restart chronyd so it re-reads the file; check with chronyc sources'],
        sol: [`sed -i 's/^pool .*/server ${p.srv} iburst/' /etc/chrony.conf`, 'systemctl restart chronyd', 'systemctl enable chronyd'],
        check: (s, H) => [[`chrony.conf uses ${p.srv}`, new RegExp(`^\\s*(server|pool)\\s+${p.srv.replace(/\./g, '\\.')}\\b`, 'm').test(H.read('/etc/chrony.conf') || '')], ['chronyd enabled and running', H.svc('chronyd').en && H.svc('chronyd').act], ['chronyd is actually syncing from it (restarted after the edit)', s.chronyApplied.includes(p.srv)]] }) },

    // ---------------- Networking ----------------
    { id: 'nmcli', cat: 'Networking', title: 'Static IPv4 + IPv6', xp: 25, diff: 2, persist: true,
      vary: R => { const o = R.pick([10, 20, 35]); return { ip: `172.25.250.${o}`, ip6: `fd00:1::${o}` }; },
      build: p => ({ desc: `Configure the connection <code>enp1s0</code> with static addressing:<br>• IPv4 <code>${p.ip}/24</code>, gateway <code>172.25.250.254</code>, DNS <code>172.25.250.254</code><br>• IPv6 <code>${p.ip6}/64</code><br>It must be active now and after reboot.`,
        hints: ['nmcli con mod enp1s0 ipv4.addresses ... ipv4.gateway ... ipv4.dns ... ipv4.method manual', 'Same pattern for ipv6.addresses / ipv6.method manual', 'nmcli con up enp1s0 applies it; ip addr verifies.'],
        sol: [`nmcli con mod enp1s0 ipv4.addresses ${p.ip}/24 ipv4.gateway 172.25.250.254 ipv4.dns 172.25.250.254 ipv4.method manual ipv6.addresses ${p.ip6}/64 ipv6.method manual`, 'nmcli con up enp1s0'],
        check: s => { const a = s.nm.active.enp1s0; const v4 = a && a.ipv4, v6 = a && a.ipv6; return [[`Active IPv4 address ${p.ip}/24 (method manual)`, !!v4 && v4.method === 'manual' && new RegExp(`(^|[ ,])${p.ip.replace(/\./g, '\\.')}/24\\b`).test(v4.addresses)], ['IPv4 gateway 172.25.250.254', !!v4 && v4.gateway === '172.25.250.254'], ['IPv4 DNS 172.25.250.254', !!v4 && v4.dns.split(',').includes('172.25.250.254')], [`Active IPv6 address ${p.ip6}/64`, !!v6 && v6.addresses.toLowerCase().includes(p.ip6 + '/64')], ['Connection autoconnects at boot', !!a && a.autoconnect !== 'no']]; } }) },
    { id: 'hostname', cat: 'Networking', title: 'Hostname & name resolution', xp: 15, diff: 1, persist: true,
      vary: R => ({ host: R.pick(['servera', 'serverc', 'node1']), other: R.pick(['serverb', 'utility', 'db1']), oip: R.pick(['172.25.250.11', '172.25.250.12', '172.25.250.40']) }),
      build: p => ({ desc: `Set the persistent hostname to <code>${p.host}.lab.example.com</code>. Also make the name <code>${p.other}.lab.example.com</code> (and the short name <code>${p.other}</code>) resolve locally to <code>${p.oip}</code>.`,
        hints: ['hostnamectl set-hostname', '/etc/hosts: IP  FQDN  alias'],
        sol: [`hostnamectl set-hostname ${p.host}.lab.example.com`, `echo "${p.oip} ${p.other}.lab.example.com ${p.other}" >> /etc/hosts`],
        check: (s, H) => [[`Static hostname is ${p.host}.lab.example.com`, H.staticHost() === `${p.host}.lab.example.com`], [`${p.other}.lab.example.com → ${p.oip}`, H.resolve(`${p.other}.lab.example.com`) === p.oip], [`${p.other} → ${p.oip}`, H.resolve(p.other) === p.oip]] }) },
    { id: 'fw-services', cat: 'Networking', title: 'Firewall services', xp: 10, diff: 1, persist: true,
      vary: R => ({ add: R.pick(['https', 'nfs', 'ftp', 'dns']), rm: R.pick(['cockpit', 'dhcpv6-client']) }),
      build: p => ({ desc: `In the default firewall zone, allow the <code>${p.add}</code> service and remove the <code>${p.rm}</code> service — both <b>now and permanently</b>.`,
        hints: ['firewall-cmd --permanent --add-service=... --remove-service=...', 'then firewall-cmd --reload (or repeat without --permanent)'],
        sol: [`firewall-cmd --permanent --add-service=${p.add} --remove-service=${p.rm}`, 'firewall-cmd --reload'],
        check: s => [[`${p.add} allowed (runtime)`, s.fw.running && s.fw.rt.services.includes(p.add)], [`${p.add} allowed (permanent)`, s.fw.perm.services.includes(p.add)], [`${p.rm} removed (runtime)`, s.fw.running && !s.fw.rt.services.includes(p.rm)], [`${p.rm} removed (permanent)`, !s.fw.perm.services.includes(p.rm)], ['ssh still allowed', s.fw.perm.services.includes('ssh')]] }) },

    // ---------------- Users & groups ----------------
    { id: 'users', cat: 'Users & groups', title: 'Users, groups, shells', xp: 20, diff: 1,
      vary: R => { const n = R.pick([['natasha', 'harry', 'sarah'], ['amir', 'lena', 'tomas'], ['kiko', 'rina', 'joel']]); return { g: R.pick(['sysmgrs', 'devteam', 'support']), u1: n[0], u2: n[1], u3: n[2], pw: R.pick(['flectrag', 'atenorth', 'Passw0rd!']) }; },
      build: p => ({ desc: `Create a group <code>${p.g}</code>. Create users <code>${p.u1}</code> and <code>${p.u2}</code> who have <code>${p.g}</code> as a <b>secondary</b> group. Create user <code>${p.u3}</code> who has <b>no interactive shell</b> and is not a member of <code>${p.g}</code>. All three use the password <code>${p.pw}</code>.`,
        hints: ['groupadd; useradd -G GROUP; useradd -s /sbin/nologin', 'echo PASSWORD | passwd --stdin USER  (or chpasswd)'],
        sol: [`groupadd ${p.g}`, `useradd -G ${p.g} ${p.u1}`, `useradd -G ${p.g} ${p.u2}`, `useradd -s /sbin/nologin ${p.u3}`, `for u in ${p.u1} ${p.u2} ${p.u3}; do echo '${p.pw}' | passwd --stdin $u; done`],
        check: (s, H) => { const pw = n => s.users[n] && s.users[n].pw === X.phash(p.pw); return [[`Group ${p.g} exists`, !!H.group(p.g)], [`${p.u1}: secondary member of ${p.g}`, !!s.users[p.u1] && s.users[p.u1].groups.includes(p.g)], [`${p.u2}: secondary member of ${p.g}`, !!s.users[p.u2] && s.users[p.u2].groups.includes(p.g)], [`${p.u3} has a non-interactive shell`, !!H.user(p.u3) && nologin(s.users[p.u3].shell)], [`${p.u3} is not in ${p.g}`, !!H.user(p.u3) && !H.inGroup(p.u3, p.g)], [`All three passwords are ${p.pw}`, pw(p.u1) && pw(p.u2) && pw(p.u3)]]; } }) },
    { id: 'uid', cat: 'Users & groups', title: 'User with fixed UID', xp: 10, diff: 1,
      vary: R => ({ name: R.pick(['alex', 'jordan', 'pat']), uid: R.pick([3456, 2468, 4001]), pw: R.pick(['redhat', 'tR4ining']) }),
      build: p => ({ desc: `Create user <code>${p.name}</code> with UID <b>${p.uid}</b>, comment (GECOS) <code>${cap(p.name)} Admin</code>, and password <code>${p.pw}</code>.`,
        hints: ['useradd -u UID -c "COMMENT"'], sol: [`useradd -u ${p.uid} -c "${cap(p.name)} Admin" ${p.name}`, `echo '${p.pw}' | passwd --stdin ${p.name}`],
        check: s => { const u = s.users[p.name]; return [[`${p.name} exists with UID ${p.uid}`, !!u && u.uid === p.uid], [`Comment is "${cap(p.name)} Admin"`, !!u && u.gecos === `${cap(p.name)} Admin`], [`Password is ${p.pw}`, !!u && u.pw === X.phash(p.pw)]]; } }) },
    { id: 'aging', cat: 'Users & groups', title: 'Password aging', xp: 15, diff: 2, userOnly: ['user'],
      vary: R => ({ user: 'natasha', days: R.pick([90, 60, 120]) }),
      build: p => ({ desc: `Passwords of <b>new</b> users must expire after <b>${p.days} days</b>. The existing user <code>${p.user}</code> must also have a ${p.days}-day maximum and must be <b>forced to change the password at next login</b>.`, setup: s => user(s, p.user),
        hints: ['New-user defaults: PASS_MAX_DAYS in /etc/login.defs', 'chage -M DAYS USER; chage -d 0 USER (or passwd -e)', `Verify: chage -l ${p.user}`],
        sol: [`sed -i 's/^PASS_MAX_DAYS.*/PASS_MAX_DAYS ${p.days}/' /etc/login.defs`, `chage -M ${p.days} -d 0 ${p.user}`],
        check: (s, H) => { const n = s.users[p.user]; const t = H.run('useradd agetest'); return [[`New users get a ${p.days}-day maximum (tested by creating one)`, !!t.s.users.agetest && t.s.users.agetest.max === p.days], [`${p.user} maximum is ${p.days} days`, !!n && n.max === p.days], [`${p.user} must change password at next login`, !!n && n.lastchg === 0]]; } }) },
    { id: 'sudo', cat: 'Users & groups', title: 'Privileged access', xp: 15, diff: 2, userOnly: ['member', 'outsider'],
      vary: R => ({ g: R.pick(['sysmgrs', 'admins', 'ops']), member: 'harry', outsider: 'natasha' }),
      build: p => ({ desc: `Members of the group <code>${p.g}</code> must be able to run <b>any command as root via sudo without being asked for a password</b>. Do not grant this to anyone else.`,
        setup: s => { group(s, p.g); user(s, p.member, { groups: [p.g] }); user(s, p.outsider); },
        hints: ['Create a drop-in in /etc/sudoers.d/ (file names must not contain a dot).', '%group ALL=(ALL) NOPASSWD: ALL', 'visudo -c validates the syntax.'],
        sol: [`echo "%${p.g} ALL=(ALL) NOPASSWD: ALL" > /etc/sudoers.d/${p.g}`, `chmod 440 /etc/sudoers.d/${p.g}`],
        check: (s, H) => { const r = H.sudo(p.member); const others = Object.keys(s.users).filter(u => s.users[u].uid >= 1000 && s.users[u].uid < 60000 && !H.inGroup(u, p.g) && !H.inGroup(u, 'wheel')); return [['sudoers files parse without errors', !r.broken], [`${p.member} (${p.g}) can run any command with sudo`, !!r.allowed], ['…without a password', !!r.nopasswd], [`Users outside ${p.g}/wheel get no sudo (e.g. ${others[0] || 'none'})`, others.every(u => !H.sudo(u).allowed)]]; } }) },
    { id: 'userdel', cat: 'Users & groups', title: 'Remove a user', xp: 10, diff: 1,
      vary: R => ({ name: R.pick(['oldtemp', 'contractor', 'tempuser']) }),
      build: p => ({ desc: `Delete the user <code>${p.name}</code> together with their home directory.`, setup: s => { user(s, p.name); file(s, `/home/${p.name}/report.txt`, 'x\n', { u: p.name, g: p.name }); },
        hints: ['userdel has an option to remove the home directory too.'], sol: [`userdel -r ${p.name}`],
        check: (s, H) => [[`User ${p.name} no longer exists`, !s.users[p.name]], [`/home/${p.name} removed`, !H.get('/home/' + p.name)]] }) },

    // ---------------- Security ----------------
    { id: 'setgid', cat: 'Security', title: 'Collaborative directory', xp: 15, diff: 2,
      vary: R => ({ dir: R.pick(['/shared/reports', '/srv/team', '/common/admin']), g: R.pick(['finance', 'engineers', 'auditors']) }),
      build: p => ({ desc: `Create the directory <code>${p.dir}</code>. Group owner: <code>${p.g}</code>. Members of ${p.g} get full access; everyone else gets <b>no access</b>. Files created inside must automatically belong to group <code>${p.g}</code>.`, setup: s => group(s, p.g),
        hints: ['chgrp, then chmod with the setgid bit (2xxx or g+s).'], sol: [`mkdir -p ${p.dir}`, `chgrp ${p.g} ${p.dir}`, `chmod 2770 ${p.dir}`],
        check: (s, H) => { const n = H.get(p.dir); return [[`${p.dir} exists`, !!n && n.t === 'd'], [`Group owner is ${p.g}`, !!n && n.g === p.g], ['Group has rwx', !!n && ((n.mode >> 3) & 7) === 7], ['Others have no access', !!n && (n.mode & 7) === 0], ['setgid bit set (new files inherit the group)', !!n && (n.mode & 0o2000) !== 0]]; } }) },
    { id: 'acl', cat: 'Security', title: 'File ACLs', xp: 20, diff: 2, userOnly: ['u1', 'u2'],
      vary: R => { const f = R.pick([['/etc/fstab', '/var/tmp/fstab', '/dev/mapper/rhel-root'], ['/etc/hosts', '/var/tmp/hosts', 'localhost']]); return { src: f[0], dst: f[1], marker: f[2], u1: 'natasha', u2: 'harry' }; },
      build: p => ({ desc: `Copy <code>${p.src}</code> to <code>${p.dst}</code> (owned by root:root). Then: <code>${p.u1}</code> can read and write it, <code>${p.u2}</code> can neither read nor write it, all other users can read it. Nobody may execute it.`,
        setup: s => { user(s, p.u1); user(s, p.u2); },
        hints: ['setfacl -m u:USER:PERMS FILE', 'Use - (or ---) for "no permissions".', 'getfacl to verify.'],
        sol: [`cp ${p.src} ${p.dst}`, `setfacl -m u:${p.u1}:rw ${p.dst}`, `setfacl -m u:${p.u2}:- ${p.dst}`],
        check: (s, H) => { const n = H.get(p.dst); return [[`${p.dst} is a copy of ${p.src}`, !!n && (H.read(p.dst) || '').includes(p.marker)], ['Owned by root:root', !!n && n.u === 'root' && n.g === 'root'], [`${p.u1} can read and write`, H.access(p.u1, p.dst, 'r') && H.access(p.u1, p.dst, 'w')], [`${p.u2} can neither read nor write`, !!n && !H.access(p.u2, p.dst, 'r') && !H.access(p.u2, p.dst, 'w')], ['Other users can read', !!n && (n.mode & 4) !== 0], ['Not executable', !!n && (n.mode & 0o111) === 0]]; } }) },
    { id: 'perm-fix', cat: 'Security', title: 'Diagnose permissions', xp: 15, diff: 2,
      vary: R => ({ dir: R.pick(['/srv/project', '/opt/shared']), g: R.pick(['devops', 'webteam']) }),
      build: p => ({ desc: `<code>quinn</code> is in group <code>${p.g}</code> but cannot create files in <code>${p.dir}</code> or edit <code>${p.dir}/plan.txt</code>. Fix it so ${p.g} members can do both — and new files there belong to ${p.g} — while other users still have no access.`,
        setup: s => { group(s, p.g); user(s, 'quinn', { groups: [p.g] }); X.mkdirp(s, null, p.dir); const d = X.get(s, p.dir); d.g = p.g; d.mode = 0o750; file(s, p.dir + '/plan.txt', 'Q1 plan\n', { g: p.g, mode: 0o640 }); },
        hints: [`ls -ld ${p.dir}; ls -l ${p.dir}/plan.txt`, 'The group needs w on the directory and on the file.'], sol: [`chmod 2770 ${p.dir}`, `chmod g+w ${p.dir}/plan.txt`],
        check: (s, H) => { const d = H.get(p.dir); return [[`quinn can create files in ${p.dir}`, H.access('quinn', p.dir, 'w') && H.access('quinn', p.dir, 'x')], ['quinn can edit plan.txt', H.access('quinn', p.dir + '/plan.txt', 'w')], [`New files inherit group ${p.g} (setgid)`, !!d && (d.mode & 0o2000) !== 0], ['Other users have no access to the directory', !!d && (d.mode & 7) === 0]]; } }) },
    { id: 'umask', cat: 'Security', title: 'Default permissions (umask)', xp: 15, diff: 2, userOnly: ['user'],
      vary: R => ({ user: 'natasha', um: R.pick(['027', '077', '007']) }),
      build: p => { const um = parseInt(p.um, 8); const f = (0o666 & ~um).toString(8), d = (0o777 & ~um).toString(8); const sym = (m, t) => t + [6, 3, 0].map(sh => { const b = (m >> sh) & 7; return (b & 4 ? 'r' : '-') + (b & 2 ? 'w' : '-') + (b & 1 ? 'x' : '-'); }).join(''); return { desc: `Files that <code>${p.user}</code> creates in a login shell should get permissions <code>${sym(0o666 & ~um, '-')}</code> and directories <code>${sym(0o777 & ~um, 'd')}</code>. Configure the umask persistently.`, setup: s => user(s, p.user),
        hints: ['666 − umask = file mode; 777 − umask = directory mode.', `Put the umask command in ~${p.user}/.bashrc (or .bash_profile).`], sol: [`echo "umask ${p.um}" >> /home/${p.user}/.bashrc`],
        check: (s, H) => { const r = H.run(`su - ${p.user} -c 'umask'`); const r2 = H.run(`su - ${p.user} -c 'touch f1; mkdir d1; stat -c %a f1 d1'`); return [[`Login shell umask is 0${p.um}`, r.stdout.trim() === '0' + p.um], [`New files get ${f}, directories ${d}`, r2.stdout.split('\n').filter(Boolean).join(' ') === `${f} ${d}`]]; } }; } },
    { id: 'ssh-key', cat: 'Security', title: 'Key-based SSH', xp: 20, diff: 2, userOnly: ['user'],
      vary: R => ({ user: 'natasha', type: R.pick(['ed25519', 'rsa']) }),
      build: p => { const k = `/home/${p.user}/.ssh/id_${p.type}`; return { desc: `As <code>${p.user}</code>, generate an <b>${p.type === 'rsa' ? 'RSA' : 'Ed25519'}</b> key pair with an <b>empty passphrase</b> in the default location. Then allow ${p.user} to log in to the <code>root</code> account on this host (<code>localhost</code>) with that key — no password.`, setup: s => user(s, p.user),
        hints: [`ssh-keygen -t ${p.type} -N "" -f ~/.ssh/id_${p.type}`, 'RHEL 10 blocks root password logins over SSH (PermitRootLogin prohibit-password), so ssh-copy-id root@localhost cannot log in to install the key — as root, append the .pub to /root/.ssh/authorized_keys instead.', `Test: su - ${p.user}, then ssh root@localhost`],
        sol: [`su - ${p.user} -c 'ssh-keygen -t ${p.type} -N "" -f ~/.ssh/id_${p.type}'`, `cat ${k}.pub >> /root/.ssh/authorized_keys`, 'chmod 600 /root/.ssh/authorized_keys'],
        check: (s, H) => { const pub = H.read(k + '.pub') || ''; const pr = H.get(k); return [[`${p.user} has ~/.ssh/id_${p.type} and .pub`, !!pr && (p.type === 'rsa' ? /^ssh-rsa /.test(pub) : /^ssh-ed25519 /.test(pub))], ['Private key has no passphrase', !!pr && !pr.pass], [`Private key is owned by ${p.user}, mode 600`, !!pr && pr.u === p.user && (pr.mode & 0o777) === 0o600], [`${p.user} can ssh to root@localhost with the key`, H.keyAuth(p.user, 'root')]]; } }; } },
    { id: 'se-enforcing', cat: 'Security', title: 'SELinux enforcing', xp: 10, diff: 1, persist: true,
      vary: R => ({}),
      build: p => ({ desc: 'SELinux is currently permissive. Put it in <b>enforcing</b> mode now and make sure it stays enforcing after reboot.',
        setup: s => { X.writeFile(s, null, '/etc/selinux/config', X.readFile(s, '/etc/selinux/config').replace('SELINUX=enforcing', 'SELINUX=permissive')); s.se.mode = 'permissive'; },
        hints: ['setenforce changes runtime only.', '/etc/selinux/config sets the boot-time mode.'], sol: ['setenforce 1', "sed -i 's/^SELINUX=.*/SELINUX=enforcing/' /etc/selinux/config"],
        check: s => [['SELinux is enforcing', s.se.mode === 'enforcing']] }) },
    { id: 'se-port', cat: 'Security', title: 'SELinux port label', xp: 25, diff: 3, persist: true,
      vary: R => ({ port: R.pick([82, 8888, 8181]) }),
      build: p => ({ desc: `The web server is configured to listen on <b>port ${p.port}</b> but fails to start. Fix it so that <code>httpd</code> runs on port ${p.port}, starts at boot, and port ${p.port}/tcp is reachable through the firewall permanently. Do not change the port and do not disable SELinux.`,
        setup: s => { X.installPkg(s, 'httpd'); X.writeFile(s, null, '/etc/httpd/conf/httpd.conf', X.readFile(s, '/etc/httpd/conf/httpd.conf').replace('Listen 80', 'Listen ' + p.port)); file(s, '/var/www/html/index.html', '<h1>Welcome to servera</h1>\n'); s.svc.httpd = { en: false, act: false, masked: false, failed: true }; s.log.push({ u: 'httpd', m: `httpd[2210]: (13)Permission denied: AH00072: make_sock: could not bind to address [::]:${p.port}`, p: 3, t: s.clock }); },
        hints: ['systemctl status httpd / journalctl -u httpd show the error; sealert or ausearch -m AVC explain it.', `semanage port -a -t http_port_t -p tcp ${p.port}`, `firewall-cmd --permanent --add-port=${p.port}/tcp; reload`],
        sol: [`semanage port -a -t http_port_t -p tcp ${p.port}`, `firewall-cmd --permanent --add-port=${p.port}/tcp`, 'firewall-cmd --reload', 'systemctl enable --now httpd'],
        check: (s, H) => { const c = H.run(`curl -s http://localhost:${p.port}/`); return [[`Port ${p.port}/tcp labeled http_port_t`, H.seport(p.port)], ['httpd running and enabled', H.svc('httpd').act && H.svc('httpd').en], [`${p.port}/tcp open in runtime and permanent firewall`, s.fw.rt.ports.includes(p.port + '/tcp') && s.fw.perm.ports.includes(p.port + '/tcp')], ['SELinux still enforcing', s.se.mode === 'enforcing'], [`curl http://localhost:${p.port}/ returns the page`, c.stdout.includes('Welcome to servera')]]; } }) },
    { id: 'se-fcontext', cat: 'Security', title: 'SELinux file contexts', xp: 25, diff: 3, persist: true,
      vary: R => ({ dir: R.pick(['/srv/web', '/web', '/data/site']) }),
      build: p => ({ desc: `Apache serves its content from <code>${p.dir}</code>, but <code>curl http://localhost/</code> returns <b>403 Forbidden</b>. Fix the SELinux labeling so the content is served — and so it <b>survives a full relabel</b> (restorecon).`,
        setup: s => { X.installPkg(s, 'httpd'); X.writeFile(s, null, '/etc/httpd/conf.d/web.conf', `DocumentRoot "${p.dir}"\n<Directory "${p.dir}">\n    Require all granted\n</Directory>\n`); file(s, p.dir + '/index.html', `<h1>Hello from ${p.dir}</h1>\n`); file(s, p.dir + '/about.html', '<p>about</p>\n'); s.svc.httpd = { en: true, act: true, masked: false }; },
        hints: [`ls -Zd ${p.dir}; ls -Z ${p.dir}`, 'chcon is NOT persistent — it is reverted by restorecon.', `semanage fcontext -a -t httpd_sys_content_t "${p.dir}(/.*)?" then restorecon -Rv ${p.dir}`],
        sol: [`semanage fcontext -a -t httpd_sys_content_t "${p.dir}(/.*)?"`, `restorecon -Rv ${p.dir}`],
        check: (s, H) => { const fs = [p.dir, p.dir + '/index.html', p.dir + '/about.html']; const c = H.run('curl -s http://localhost/'); return [[`Policy rule maps ${p.dir} and contents to httpd_sys_content_t`, fs.every(f => H.policy(f) === 'httpd_sys_content_t')], ['Files are labeled httpd_sys_content_t now', fs.every(f => H.ctx(f) === 'httpd_sys_content_t')], ['curl http://localhost/ returns the page', c.stdout.includes('Hello from ' + p.dir)], ['SELinux still enforcing', s.se.mode === 'enforcing']]; } }) },
    { id: 'se-bool', cat: 'Security', title: 'SELinux boolean', xp: 10, diff: 1, persist: true,
      vary: R => { const b = R.pick([['httpd_enable_homedirs', "serve content from users' home directories"], ['httpd_use_nfs', 'serve content stored on NFS'], ['httpd_can_network_connect', 'make outbound network connections (e.g. a reverse proxy)']]); return { b: b[0], what: b[1] }; },
      build: p => ({ desc: `Allow Apache to ${p.what} by turning on the appropriate SELinux <b>boolean</b>, persistently.`,
        hints: ['getsebool -a | grep httpd', 'setsebool -P NAME on  (-P = persistent)'], sol: [`setsebool -P ${p.b} on`],
        check: s => [[`${p.b} is on`, s.se.bools[p.b][0] === 1], ['…and set persistently (-P)', s.se.bools[p.b][1] === 1]] }) },
  ];

  // ---------- RNG / instantiation ----------
  function mulberry(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function rng(seed, salt) { const r = mulberry((seed * 2654435761 + (salt || 0) * 97) >>> 0); const R = { seed, r, pick: arr => seed ? arr[Math.floor(r() * arr.length)] : arr[0] }; return R; }
  const hash = s => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return Math.abs(h); };
  function make(id, seed, over) {
    const t = T.find(x => x.id === id); if (!t) return null;
    const p = Object.assign(t.vary(rng(seed || 0, hash(id))), over || {});
    return Object.assign({ id: t.id, cat: t.cat, title: t.title, xp: t.xp, diff: t.diff, persist: !!t.persist, needsRepo: !!t.needsRepo, noRepos: !!t.noRepos, manual: !!t.manual, seed: seed || 0, p }, t.build(p));
  }
  // ---------- fixed and random mock exams ----------
  const EXAMS = [
    { id: 'mock-a', title: 'Mock exam A', minutes: 150, repos: false, ids: ['hostname', 'nmcli', 'repos', 'users', 'sudo', 'se-port', 'cron', 'chrony', 'acl', 'setgid', 'find-julia', 'grep-words', 'tar-bz2', 'flatpak-install', 'swap-part', 'lvm-new', 'lv-extend', 'autofs', 'target', 'tuned', 'script-greet', 'journal', 'grub-arg'],
      skipSetup: ['sudo', 'cron', 'acl'], over: { 'lvm-new': { mklabel: false, start: 513, partno: 2 } } },
    { id: 'mock-b', title: 'Mock exam B', minutes: 150, repos: true, ids: ['se-fcontext', 'se-bool', 'se-enforcing', 'fw-services', 'uid', 'aging', 'ssh-key', 'umask', 'perm-fix', 'links', 'logs-secure', 'script-mkusers', 'script-count', 'procs', 'vg-extend', 'nfs', 'at', 'timer', 'local-rpm', 'flatpak-remove', 'userdel'] },
  ];
  function randomExam(seed) {
    const R = rng(seed || 1, 7); const pickN = (arr, n) => { const a = arr.slice(); const out = []; while (out.length < n && a.length) out.push(a.splice(Math.floor(R.r() * a.length), 1)[0]); return out; };
    const ids = ['repos'];
    ids.push(...pickN(['hostname', 'nmcli', 'fw-services'], 2));
    ids.push('users', ...pickN(['uid', 'aging', 'sudo', 'userdel'], 2));
    ids.push(...pickN(['setgid', 'acl', 'perm-fix', 'umask', 'ssh-key'], 2));
    ids.push(...pickN(['se-enforcing', 'se-bool'], 1), ...pickN(['se-port', 'se-fcontext', 'httpd'], 1));
    ids.push(...pickN(['cron', 'at', 'timer', 'chrony'], 2));
    ids.push(...pickN(['target', 'tuned', 'journal', 'grub-arg', 'procs'], 2));
    ids.push(...pickN(['grep-words', 'tar-bz2', 'find-julia', 'links', 'logs-secure'], 2));
    ids.push(...pickN(['script-greet', 'script-mkusers', 'script-count'], 1));
    ids.push(...pickN(['flatpak-install', 'local-rpm'], 1));
    const storage = R.r() < 0.35 ? ['vg-extend'] : [R.r() < 0.5 ? 'swap-part' : 'lvm-new', R.r() < 0.5 ? 'lv-extend' : 'vfat-label'];
    ids.push(...storage, ...pickN(['nfs', 'autofs'], 1));
    const sub = seed * 13 + 5; const over = {}; const skipSetup = [];
    const users = make('users', sub).p;
    for (const id of ids) { const t = T.find(x => x.id === id); if (!t.userOnly) continue; skipSetup.push(id); const o = {}; const map = { user: users.u1, u1: users.u1, u2: users.u2, member: users.u1, outsider: users.u3 }; for (const k of t.userOnly) o[k] = map[k]; if (id === 'sudo') o.g = users.g; over[id] = o; }
    return { id: 'random-' + seed, title: 'Random exam #' + seed, minutes: 150, repos: false, ids, over, skipSetup, seed: sub, random: true };
  }
  function examTasks(ex) { return ex.ids.map(id => make(id, ex.seed || 0, (ex.over || {})[id])); }
  function examMachine(ex) { const s = RH.newMachine(); if (ex.repos) X.writeFile(s, null, '/etc/yum.repos.d/rhel.repo', repoFile); for (const t of examTasks(ex)) if (t.setup && !(ex.skipSetup || []).includes(t.id)) t.setup(s); s.sh = null; s.unitDirty = false; s.fstabDirty = false; return s; }
  function practiceMachine(t) { const s = RH.newMachine(); if (t.needsRepo) X.writeFile(s, null, '/etc/yum.repos.d/rhel.repo', repoFile); if (t.setup) t.setup(s); s.unitDirty = false; s.fstabDirty = false; return s; }
  return { META: T.map(t => ({ id: t.id, cat: t.cat, title: t.title, xp: t.xp, diff: t.diff, persist: !!t.persist, manual: !!t.manual })), make, EXAMS, randomExam, examTasks, examMachine, practiceMachine, repoFile };
})();
if (typeof module !== 'undefined') module.exports = LAB;
