// ===================== COMMANDS: packages, flatpak, services, firewall, SELinux =====================
function repoFiles(s) { const d = get(s, '/etc/yum.repos.d'); if (!d) return []; return children(s, '/etc/yum.repos.d').filter(f => f.endsWith('.repo')).map(f => '/etc/yum.repos.d/' + f); }
function parseRepos(s) {
  const out = [];
  for (const f of repoFiles(s)) { let cur = null; const t = tryRead(s, f) || '';
    t.split('\n').forEach((l, i) => { const x = l.trim(); if (!x || x[0] === '#' || x[0] === ';') return; const h = x.match(/^\[(.+)\]$/); if (h) { cur = { id: h[1].trim(), file: f, line: i + 1, opts: {} }; out.push(cur); return; } const kv = x.match(/^([\w.]+)\s*=\s*(.*)$/); if (kv && cur) cur.opts[kv[1].toLowerCase()] = kv[2].trim(); else if (kv && !cur) out.push({ bad: `${f}: line ${i + 1}: no section header` }); });
  }
  return out;
}
function repoCheck(s, r) {
  if (r.bad) return { err: r.bad };
  const o = r.opts; const enabled = o.enabled == null || /^(1|yes|true)$/i.test(o.enabled);
  const url = o.baseurl || o.mirrorlist || o.metalink || '';
  const res = { id: r.id, name: o.name || r.id, enabled, url, file: r.file };
  if (!enabled) return res;
  if (!url) { res.err = `Cannot find a valid baseurl for repo: ${r.id}`; return res; }
  const m = url.match(/^(https?|file|ftp):\/\/([^/]*)(\/.*)?$/i); if (!m) { res.err = `Cannot download repomd.xml: Curl error (3): URL using bad/illegal format or missing URL for ${url}`; return res; }
  if (m[1].toLowerCase() === 'file') { res.err = `Cannot download repomd.xml: Curl error (37): Couldn't read a file:// file for ${url}/repodata/repomd.xml`; return res; }
  if (m[2].toLowerCase() !== 'content.example.com' && m[2] !== '172.25.254.254') { res.err = `Curl error (6): Couldn't resolve host name for ${url}/repodata/repomd.xml [Could not resolve host: ${m[2]}]`; return res; }
  const path = (m[3] || '/').replace(/\/+$/, '');
  if (path === '/rhel10.0/x86_64/dvd/BaseOS') res.kind = 'BaseOS'; else if (path === '/rhel10.0/x86_64/dvd/AppStream') res.kind = 'AppStream';
  else { res.err = `Status code: 404 for ${url.replace(/\/+$/, '')}/repodata/repomd.xml (IP: 172.25.254.254)`; return res; }
  const gpgcheck = o.gpgcheck == null ? true : /^(1|yes|true)$/i.test(o.gpgcheck);
  res.gpgcheck = gpgcheck; res.gpgok = !gpgcheck || s.gpgImported || (o.gpgkey && GPG_URLS.includes(o.gpgkey.trim()));
  if (gpgcheck && o.gpgkey && !GPG_URLS.includes(o.gpgkey.trim())) res.gpgbad = o.gpgkey;
  return res;
}
function activeRepos(s) { return parseRepos(s).map(r => repoCheck(s, r)); }
CMD.dnf = c => {
  const a = c.a.slice(); const { o, rest } = getopt(a, 'yqvC', { assumeyes: 0, nogpgcheck: 0, 'add-repo': 1, enablerepo: 1, disablerepo: 1, 'set': 'multi', installed: 0, available: 0, refresh: 0, allowerasing: 0 });
  const sub = rest[0]; const args = rest.slice(1); const yes = o.y || o.assumeyes; const s = c.s;
  const repos = activeRepos(s); const enabled = repos.filter(r => r.enabled && !r.err);
  const repoErrs = () => { let t = ''; const ids = {}; for (const r of repos) { if (r.err && r.enabled !== false) t += `Errors during downloading metadata for repository '${r.id || '?'}':\n  - ${r.err}\n`; if (r.id) { if (ids[r.id]) t += `Repository ${r.id} is listed more than once in the configuration\n`; ids[r.id] = 1; } } return t; };
  const avail = n => { const p = PKGS[n]; if (!p || p[0] === 'local') return null; return enabled.find(r => r.kind === p[0]) || null; };
  const W = () => (c.env.user !== 'root' ? 'Error: This command has to be run with superuser privileges (under the root user on most systems).\n' : null);
  switch (sub) {
    case 'install': case 'reinstall': case 'localinstall': {
      if (W()) return { e: W(), code: 1 }; if (!args.length) return { e: 'Error: Need to give package names\n', code: 1 };
      const want = []; let e = repoErrs();
      for (let n of args) {
        if (/^(https?|ftp):\/\//.test(n)) { const host = n.replace(/^\w+:\/\//, '').split('/')[0]; if (!s.nm.active.enp1s0 || !resolveHost(s, host)) { e += `Curl error (6): Couldn't resolve host name for ${n} [Could not resolve host: ${host}]\n`; continue; } const pk = REMOTE_RPMS[n]; if (!pk) { e += `Curl error (22): HTTP response code said error for ${n} [The requested URL returned error: 404]\n`; continue; } if (pkgInstalled(s, pk)) { c.line(`Package ${pk}-${pkgVer(s, pk)}.x86_64 is already installed.`); continue; } want.push({ n: pk, local: true, repo: '@commandline' }); continue; }
        if (n.endsWith('.rpm')) { const p = P(c, n); const f = tryRead(s, p); if (f == null) { e += `Can not load RPM file: ${n}.\nCould not open: ${n}\n`; continue; } const m = f.match(/^RPM:(\S+)/); want.push({ n: m ? m[1] : basename(n).replace(/-\d.*$/, ''), local: true, repo: '@commandline' }); continue; }
        if (n[0] === '@') n = n.slice(1);
        const nm = n.replace(/-\d[\w.]*-[\w.]+$/, '');
        if (pkgInstalled(s, nm)) { c.line(`Package ${nm}-${pkgVer(s, nm)}.x86_64 is already installed.`); continue; }
        if (!enabled.length) { return { e: e + 'Error: There are no enabled repositories in "/etc/yum.repos.d", "/etc/yum/repos.d", "/etc/distro.repos.d".\n', code: 1 }; }
        const r = avail(nm); if (!r) { e += `No match for argument: ${n}\n`; continue; }
        want.push({ n: nm, repo: r.id, gpg: r.gpgok, gpgbad: r.gpgbad });
      }
      if (want.length === 0) { if (/No match/.test(e)) return { e: e + `Error: Unable to find a match: ${args.filter(x => !pkgInstalled(s, x)).join(' ')}\n`, code: 1 }; if (/Curl error/.test(e)) return { e: e + 'Error: Failed to download packages.\n', code: 1 }; if (e) return { e, code: 1 }; c.line('Dependencies resolved.\nNothing to do.\nComplete!'); return 0; }
      if (/No match/.test(e)) return { e: e + `Error: Unable to find a match: ${args.filter(x => !want.some(w => w.n === x) && !pkgInstalled(s, x)).join(' ')}\n`, code: 1 };
      const table = 'Dependencies resolved.\n' + '='.repeat(78) + '\n Package              Arch       Version                 Repository        Size\n' + '='.repeat(78) + '\nInstalling:\n' + want.map(w => ` ${w.n.padEnd(20)} x86_64     ${(PKGS[w.n] ? PKGS[w.n][1] : '1.0-1.el10').padEnd(23)} ${w.repo.padEnd(17)} ${(Math.random() * 900 + 50).toFixed(0)} k`).join('\n') + `\n\nTransaction Summary\n${'='.repeat(78)}\nInstall  ${want.length} Package${want.length > 1 ? 's' : ''}\n\n`;
      const doit = () => {
        let out = 'Downloading Packages:\n' + want.map(w => `${w.n}-${PKGS[w.n] ? PKGS[w.n][1] : ''}.x86_64.rpm`.padEnd(60) + '1.4 MB/s | 512 kB     00:00').join('\n') + '\n';
        const bad = want.filter(w => !w.local && !w.gpg && !o.nogpgcheck);
        if (bad.length) { const k = bad[0]; if (k.gpgbad) return { o: out, e: `Curl error (37): Couldn't read a file:// file for ${k.gpgbad} [Couldn't open file ${k.gpgbad.replace('file://', '')}]\nThe downloaded packages were saved in cache until the next successful transaction.\nError: GPG check FAILED\n`, code: 1 }; return { o: out, e: `warning: Signature not checked for: ${k.n}\nPublic key for ${k.n}-${PKGS[k.n][1]}.x86_64.rpm is not installed. Failing package is: ${k.n}\n GPG Keys are configured as: \nThe downloaded packages were saved in cache until the next successful transaction.\nYou can remove cached packages by executing 'dnf clean packages'.\nError: GPG check FAILED\n`, code: 1 }; }
        for (const w of want) { installPkg(s, w.n); if (s.pkgVer) delete s.pkgVer[w.n]; }
        out += 'Running transaction check\nTransaction check succeeded.\nRunning transaction\n' + want.map(w => `  Installing       : ${w.n}`).join('\n') + '\n\nInstalled:\n  ' + want.map(w => `${w.n}-${PKGS[w.n] ? PKGS[w.n][1] : ''}.x86_64`).join('  ') + '\n\nComplete!\n';
        return { o: out, code: 0 };
      };
      c.out((e ? e : '') + table);
      if (yes) { const r = doit(); return { o: c.o + r.o, e: r.e || '', code: r.code }; }
      return { o: c.o, ask: { q: 'Is this ok [y/N]: ' }, k: ans => /^y/i.test(ans.trim()) ? doit() : { o: 'Operation aborted.\n', code: 1 } };
    }
    case 'remove': case 'erase': {
      if (W()) return { e: W(), code: 1 };
      const rm = args.filter(n => pkgInstalled(s, n)); const missing = args.filter(n => !pkgInstalled(s, n));
      if (rm.some(n => BASE_PKGS.includes(n) && ['systemd', 'bash', 'dnf', 'rpm', 'kernel', 'sudo', 'coreutils'].includes(n))) return { e: 'Error: The operation would result in removing the following protected packages: ' + rm.join(' ') + '\n', code: 1 };
      if (!rm.length) return { e: `No match for argument: ${missing.join(' ')}\nNo packages marked for removal.\nDependencies resolved.\nNothing to do.\nComplete!\n`, code: 0 };
      const doit = () => { for (const n of rm) removePkg(s, n); return { o: `Removed:\n  ${rm.join('  ')}\n\nComplete!\n` }; };
      c.out(`Dependencies resolved.\nRemoving:\n${rm.map(n => ' ' + n).join('\n')}\n\nTransaction Summary\nRemove  ${rm.length} Package(s)\n\n`);
      if (yes) { const r = doit(); return { o: c.o + r.o }; }
      return { o: c.o, ask: { q: 'Is this ok [y/N]: ' }, k: ans => /^y/i.test(ans) ? doit() : { o: 'Operation aborted.\n', code: 1 } };
    }
    case 'list': {
      const pat = args.filter(x => !['installed', 'available', 'all'].includes(x)); const mode = args.find(x => ['installed', 'available'].includes(x)) || (o.installed ? 'installed' : o.available ? 'available' : 'all');
      const re = pat.length ? pat.map(p => globRe(p)) : null; const m = n => !re || re.some(r => r.test(n));
      let out = repoErrs();
      if (mode !== 'available') { const l = s.pkgs.filter(m).sort(); if (l.length) out += 'Installed Packages\n' + l.map(n => `${(n + '.x86_64').padEnd(40)}${pkgVer(s, n).padEnd(24)}@${PKGS[n] && PKGS[n][0] !== 'local' ? PKGS[n][0] : 'commandline'}`).join('\n') + '\n'; }
      if (mode !== 'installed') { const l = Object.keys(PKGS).filter(n => !pkgInstalled(s, n) && avail(n) && m(n)).sort(); if (l.length) out += 'Available Packages\n' + l.map(n => `${(n + '.x86_64').padEnd(40)}${PKGS[n][1].padEnd(24)}${avail(n).id}`).join('\n') + '\n'; }
      if (!out) return { e: 'Error: No matching Packages to list\n', code: 1 }; c.out(out); return 0;
    }
    case 'search': { const q = args.join(' ').toLowerCase(); let e = repoErrs(); if (!enabled.length) return { e: e + 'Error: There are no enabled repositories in "/etc/yum.repos.d", "/etc/yum/repos.d", "/etc/distro.repos.d".\n', code: 1 }; const l = Object.keys(PKGS).filter(n => (n.includes(q) || PKGS[n][2].toLowerCase().includes(q)) && (pkgInstalled(s, n) || avail(n))); if (!l.length) return { e: e + 'No matches found.\n', code: 1 }; c.out(e + `======================== Name & Summary Matched: ${q} ========================\n` + l.map(n => `${n}.x86_64 : ${PKGS[n][2]}`).join('\n') + '\n'); return 0; }
    case 'info': { for (const n of args) { const p = PKGS[n]; if (!p || (!pkgInstalled(s, n) && !avail(n))) { c.err(`Error: No matching Packages to list\n`); return 1; } c.out(`${pkgInstalled(s, n) ? 'Installed' : 'Available'} Packages\nName         : ${n}\nVersion      : ${p[1].split('-')[0]}\nRelease      : ${p[1].split('-')[1]}\nArchitecture : x86_64\nRepository   : ${pkgInstalled(s, n) ? '@System' : avail(n).id}\nSummary      : ${p[2]}\nLicense      : GPLv2+\n\n`); } return 0; }
    case 'provides': case 'whatprovides': { const q = args[0] || ''; const b = basename(q.replace(/^\*\//, '')); const owner = Object.entries(CMD_PKG).find(([cmd]) => cmd === b); const map = { semanage: 'policycoreutils-python-utils', restorecon: 'policycoreutils', 'mkfs.vfat': 'dosfstools', showmount: 'nfs-utils', 'mount.nfs': 'nfs-utils', flatpak: 'flatpak', at: 'at', sealert: 'setroubleshoot-server', httpd: 'httpd', automount: 'autofs', tree: 'tree', dig: 'bind-utils' }; const pk = map[b] || (owner && owner[1]); if (!pk) return { e: `Error: No matches found. If searching for a file, try specifying the full path or using a wildcard prefix ("*/") at the beginning.\n`, code: 1 }; c.out(`${pk}-${PKGS[pk][1]}.x86_64 : ${PKGS[pk][2]}\nRepo        : ${pkgInstalled(s, pk) ? '@System' : (avail(pk) ? avail(pk).id : PKGS[pk][0])}\nMatched from:\nFilename    : /usr/${b === 'semanage' || b === 'restorecon' ? 's' : ''}bin/${b}\n\n`); return 0; }
    case 'repolist': { let e = repoErrs(); const all = args.includes('all') || args.includes('--all'); const l = repos.filter(r => r.id && (all || r.enabled)); if (!l.length) { c.out(e + 'No repositories available\n'); return 0; } c.out(e + 'repo id'.padEnd(36) + 'repo name' + (all ? ''.padEnd(30) + 'status' : '') + '\n' + l.map(r => r.id.padEnd(36) + r.name + (all ? '  ' + (r.enabled ? 'enabled' : 'disabled') : '')).join('\n') + '\n'); return 0; }
    case 'check-update': case 'check-upgrade': { let e = repoErrs(); if (!enabled.length) return { e: e + 'Error: There are no enabled repositories in "/etc/yum.repos.d", "/etc/yum/repos.d", "/etc/distro.repos.d".\n', code: 1 }; const up = s.pkgs.filter(n => pkgOutdated(s, n) && avail(n)).sort(); c.out(e + 'Last metadata expiration check: 0:00:12 ago.\n' + (up.length ? '\n' + up.map(n => `${(n + '.x86_64').padEnd(40)}${PKGS[n][1].padEnd(24)}${avail(n).id}`).join('\n') + '\n' : '')); return up.length ? 100 : 0; }
    case 'update': case 'upgrade': {
      if (W()) return { e: W(), code: 1 }; let e = repoErrs(); if (!enabled.length) return { e: e + 'Error: There are no enabled repositories in "/etc/yum.repos.d", "/etc/yum/repos.d", "/etc/distro.repos.d".\n', code: 1 };
      const names = args.map(n => n.replace(/\.x86_64$|\.noarch$/, ''));
      for (const n of names) if (!pkgInstalled(s, n) && !PKGS[n]) e += `No match for argument: ${n}\n`; else if (!pkgInstalled(s, n)) e += `Package ${n} available, but not installed.\nNo match for argument: ${n}\n`;
      const up = (names.length ? names.filter(n => pkgInstalled(s, n)) : s.pkgs.slice()).filter(n => pkgOutdated(s, n) && avail(n)).sort();
      if (names.length && /No match/.test(e) && !up.length) return { e: e + 'Error: No packages marked for upgrade.\n', code: 1 };
      if (!up.length) { c.out(e + 'Last metadata expiration check: 0:00:12 ago.\nDependencies resolved.\nNothing to do.\nComplete!\n'); return 0; }
      const table = 'Last metadata expiration check: 0:00:12 ago.\nDependencies resolved.\n' + '='.repeat(78) + '\n Package              Arch       Version                 Repository        Size\n' + '='.repeat(78) + '\nUpgrading:\n' + up.map(n => ` ${n.padEnd(20)} x86_64     ${PKGS[n][1].padEnd(23)} ${avail(n).id.padEnd(17)} 312 k`).join('\n') + `\n\nTransaction Summary\n${'='.repeat(78)}\nUpgrade  ${up.length} Package${up.length > 1 ? 's' : ''}\n\n`;
      const doit = () => {
        const bad = up.map(n => avail(n)).filter(r => !r.gpgok && !o.nogpgcheck);
        let out = 'Downloading Packages:\n' + up.map(n => `${n}-${PKGS[n][1]}.x86_64.rpm`.padEnd(60) + '1.4 MB/s | 312 kB     00:00').join('\n') + '\n';
        if (bad.length) return { o: out, e: bad[0].gpgbad ? `Curl error (37): Couldn't read a file:// file for ${bad[0].gpgbad}\nError: GPG check FAILED\n` : 'warning: Signature not checked: the GPG key is not installed\nError: GPG check FAILED\n', code: 1 };
        for (const n of up) delete s.pkgVer[n];
        out += 'Running transaction check\nTransaction check succeeded.\nRunning transaction\n' + up.map(n => `  Upgrading        : ${n}-${PKGS[n][1]}.x86_64`).join('\n') + '\n\nUpgraded:\n  ' + up.map(n => `${n}-${PKGS[n][1]}.x86_64`).join('  ') + '\n\nComplete!\n';
        return { o: out, code: 0 };
      };
      c.out(e + table);
      if (yes) { const r = doit(); return { o: c.o + r.o, e: r.e || '', code: r.code }; }
      return { o: c.o, ask: { q: 'Is this ok [y/N]: ' }, k: ans => /^y/i.test(ans.trim()) ? doit() : { o: 'Operation aborted.\n', code: 1 } };
    }
    case 'clean': c.line('25 files removed'); return 0;
    case 'makecache': { let e = repoErrs(); c.out(e + enabled.map(r => `${r.name.padEnd(50)} 12 MB/s | 2.1 MB     00:00`).join('\n') + '\nMetadata cache created.\n'); return e ? 1 : 0; }
    case 'history': c.out('ID     | Command line             | Date and time    | Action(s)      | Altered\n' + '-'.repeat(78) + '\n     1 |                          | 2026-12-01 08:00 | Install        |  412 EE\n'); return 0;
    case 'group': case 'groups': if (args[0] === 'list') { c.out('Available Environment Groups:\n   Server with GUI\n   Server\n   Minimal Install\nInstalled Environment Groups:\n   Minimal Install\n'); return 0; } return { e: 'Error: group install is not simulated in this lab — install individual packages\n', code: 1 };
    case 'config-manager': {
      if (W()) return { e: W(), code: 1 };
      const addUrl = o['add-repo'] || (args[0] === 'addrepo' && o.set ? (arr(o.set).map(x => (x.match(/^baseurl=(.*)$/) || [])[1]).find(Boolean)) : null) || (args[0] === '--add-repo' ? args[1] : null);
      if (addUrl) { const id = addUrl.replace(/^\w+:\/\//, '').replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/_+$/, ''); const f = `/etc/yum.repos.d/${id}.repo`; let extra = ''; for (const kv of arr(o.set)) if (!/^baseurl=/.test(kv)) extra += kv + '\n'; writeFile(s, c.env, f, `[${id}]\nname=created by dnf config-manager from ${addUrl}\nbaseurl=${addUrl}\nenabled=1\n${extra}`); c.line(`Adding repo from: ${addUrl}`); return 0; }
      if (o.enable || args.includes('--enable') || o.disable) { c.line('(use enabled=0/1 in the .repo file in this simulator)'); return 0; }
      return { e: 'Error: config-manager: use --add-repo URL (or: dnf config-manager addrepo --set=baseurl=URL)\n', code: 1 };
    }
    default: return { e: `No such command: ${sub || ''}. Please use /usr/bin/dnf --help\n`, code: 1 };
  }
};
CMD.rpm = c => {
  const { o, rest } = getopt(c.a, 'qaliUvhfeF', { import: 1, nodeps: 0, test: 0 });
  const s = c.s;
  if (o.import) { const k = o.import; if (!GPG_URLS.includes(k) && !(k.startsWith('/') && k === '/etc/pki/rpm-gpg/RPM-GPG-KEY-redhat-release')) return { e: `error: ${k}: import read failed(2).\n`, code: 1 }; s.gpgImported = true; return 0; }
  if (o.i || o.U) { if (c.env.user !== 'root') return { e: 'error: can\'t create transaction lock on /var/lib/rpm/.rpm.lock (Permission denied)\n', code: 1 }; for (const f of rest) { const url = /^(https?|ftp):\/\//.test(f); const t = url ? (REMOTE_RPMS[f] ? 'RPM:' + REMOTE_RPMS[f] : null) : tryRead(s, P(c, f)); if (t == null) return { e: url ? `curl: (22) The requested URL returned error: 404\nerror: skipping ${f} - transfer failed\n` : `error: open of ${f} failed: No such file or directory\n`, code: 1 }; const m = t.match(/^RPM:(\S+)/); if (!m) return { e: `error: ${f}: not an rpm package (or package manifest)\n`, code: 1 }; if (pkgInstalled(s, m[1])) return { e: `\tpackage ${m[1]}-${PKGS[m[1]][1]}.x86_64 is already installed\n`, code: 1 }; installPkg(s, m[1]); if (o.v) c.out(`Verifying...                          ################################# [100%]\nPreparing...                          ################################# [100%]\nUpdating / installing...\n   1:${m[1]}-${PKGS[m[1]][1]}          ################################# [100%]\n`); } return 0; }
  if (o.e) { for (const n of rest) { if (!pkgInstalled(s, n)) return { e: `error: package ${n} is not installed\n`, code: 1 }; removePkg(s, n); } return 0; }
  if (o.q) {
    if (o.a) { c.out(s.pkgs.slice().sort().map(n => `${n}-${pkgVer(s, n)}.x86_64`).join('\n') + '\n'); return 0; }
    if (o.f) { for (const f of rest) { const p = P(c, f); const b = basename(p); const pk = Object.entries(CMD_PKG).find(([cmd]) => cmd === b); if (pk) c.line(`${pk[1]}-${PKGS[pk[1]][1]}.x86_64`); else if (p.startsWith('/etc/httpd') && pkgInstalled(s, 'httpd')) c.line(`httpd-${PKGS.httpd[1]}.x86_64`); else if (get(s, p)) c.line(`file ${p} is not owned by any package`); else c.line(`error: file ${p}: No such file or directory`); } return 0; }
    let code = 0; for (const n of rest) { if (!pkgInstalled(s, n)) { c.line(`package ${n} is not installed`); code = 1; continue; } if (o.i) c.out(`Name        : ${n}\nVersion     : ${pkgVer(s, n).split('-')[0]}\nRelease     : ${pkgVer(s, n).split('-')[1]}\nArchitecture: x86_64\nSummary     : ${PKGS[n][2]}\n`); else if (o.l) c.line(n === 'httpd' ? '/etc/httpd/conf/httpd.conf\n/usr/sbin/httpd\n/var/www/html' : `/usr/bin/${n}`); else c.line(`${n}-${pkgVer(s, n)}.x86_64`); } return code;
  }
  return { e: 'rpm: no operation specified (try -q, -i, -U, -e or --import)\n', code: 1 };
};
// ---------- flatpak ----------
const FP_REPO = 'http://content.example.com/flatpak/rhel.flatpakrepo';
const FP_APPS = { 'org.gnome.Calculator': 'Calculator', 'org.gnome.TextEditor': 'Text Editor', 'org.mozilla.firefox': 'Firefox', 'org.libreoffice.LibreOffice': 'LibreOffice', 'org.gnome.Characters': 'Characters', 'org.inkscape.Inkscape': 'Inkscape' };
CMD.flatpak = c => {
  const s = c.s; const { o, rest } = getopt(c.a, 'yv', { user: 0, system: 0, 'if-not-exists': 0, app: 0, runtime: 0, 'delete-data': 0, noninteractive: 0, assumeyes: 0, columns: 1, title: 1 });
  const sub = rest[0]; const args = rest.slice(1); const scope = o.user ? 'user' : 'system'; const yes = o.y || o.assumeyes || o.noninteractive;
  if (scope === 'system' && c.env.user !== 'root' && ['remote-add', 'install', 'uninstall', 'remote-delete'].includes(sub)) return { e: 'error: Flatpak system operation needs authentication (polkit); run as root or use --user\n', code: 1 };
  const rkey = n => scope === 'user' ? c.env.user + ':' + n : n;
  switch (sub) {
    case 'remote-add': {
      const [name, url] = args; if (!name || !url) return { e: 'error: NAME and LOCATION must be specified\n', code: 1 };
      if (s.fp.remotes[rkey(name)]) { if (o['if-not-exists']) return 0; return { e: `error: Remote ${name} already exists\n`, code: 1 }; }
      if (/flathub\.org/.test(url)) return { e: `error: Can't load uri ${url}: Could not resolve hostname (the exam network has no Internet access)\n`, code: 1 };
      if (url !== FP_REPO && url !== 'https://content.example.com/flatpak/rhel.flatpakrepo') return { e: `error: Can't load uri ${url}: Server returned status 404: Not Found\n`, code: 1 };
      s.fp.remotes[rkey(name)] = { name, url, scope, user: scope === 'user' ? c.env.user : null }; return 0;
    }
    case 'remote-delete': { const n = args[0]; if (!s.fp.remotes[rkey(n)]) return { e: `error: Remote "${n}" not found\n`, code: 1 }; if (s.fp.apps.some(a => a.remote === n && !o.force)) return { e: `error: Can't remove remote '${n}' with installed refs\n`, code: 1 }; delete s.fp.remotes[rkey(n)]; return 0; }
    case 'remotes': { const l = Object.values(s.fp.remotes).filter(r => r.scope === 'system' || r.user === c.env.user); if (!l.length) return 0; c.out('Name     Options\n' + l.map(r => `${r.name.padEnd(9)}${r.scope}` + (o.v || args.includes('-d') || c.a.includes('-d') ? '  ' + r.url : '')).join('\n') + '\n'); return 0; }
    case 'remote-ls': { const n = args[0]; const r = Object.values(s.fp.remotes).find(x => !n || x.name === n); if (!r) return { e: `error: Remote "${n}" not found\n`, code: 1 }; c.out('Name                  Application ID                        Version   Branch\n' + Object.entries(FP_APPS).map(([id, nm]) => `${nm.padEnd(22)}${id.padEnd(38)}10.0      stable`).join('\n') + '\n'); return 0; }
    case 'search': { const q = (args[0] || '').toLowerCase(); if (!Object.keys(s.fp.remotes).length) return { e: 'No matches found\n', code: 1 }; const l = Object.entries(FP_APPS).filter(([id, nm]) => id.toLowerCase().includes(q) || nm.toLowerCase().includes(q)); if (!l.length) return { e: 'No matches found\n', code: 1 }; c.out('Name        Description              Application ID                 Version Branch Remotes\n' + l.map(([id, nm]) => `${nm.padEnd(12)}${(nm + ' app').padEnd(25)}${id.padEnd(31)}10.0    stable ${Object.values(s.fp.remotes)[0].name}`).join('\n') + '\n'); return 0; }
    case 'install': {
      let remote = null, app = null; if (args.length >= 2) { remote = args[0]; app = args[1]; } else app = args[0];
      if (!app) return { e: 'error: At least one REF must be specified\n', code: 1 };
      const rem = Object.values(s.fp.remotes).filter(r => (r.scope === scope) && (scope === 'system' || r.user === c.env.user));
      const r = remote ? rem.find(x => x.name === remote) : rem[0];
      if (remote && !r) return { e: `error: No remote refs found for '${remote}'\n` + (Object.values(s.fp.remotes).some(x => x.name === remote) ? `(remote '${remote}' exists in the other installation — check --user/--system)\n` : ''), code: 1 };
      if (!r) return { e: `error: No remote refs found similar to '${app}'\n`, code: 1 };
      const id = Object.keys(FP_APPS).find(k => k === app || k.toLowerCase().endsWith('.' + app.toLowerCase()));
      if (!id) return { e: `error: Nothing matches ${app} in remote ${r.name}\n`, code: 1 };
      if (s.fp.apps.some(a => a.id === id && a.scope === scope && (scope === 'system' || a.user === c.env.user))) return { e: `warning: ${id} is already installed\n`, code: 0 };
      const doit = () => { s.fp.apps.push({ id, remote: r.name, scope, user: scope === 'user' ? c.env.user : null }); return { o: `\n        ID                                  Branch   Op   Remote   Download\n 1. [✓] com.redhat.Platform                 10.0     i    ${r.name}   312.5 MB / 312.5 MB\n 2. [✓] ${id.padEnd(36)}stable   i    ${r.name}    24.1 MB / 24.1 MB\n\nInstallation complete.\n` }; };
      c.out(`Looking for matches…\n\n${id} permissions:\n    ipc   network   wayland   x11\n\n`);
      if (yes) { const x = doit(); return { o: c.o + x.o }; }
      return { o: c.o, ask: { q: `Proceed with these changes to the ${scope} installation? [Y/n]: ` }, k: a => /^(y|)$/i.test(a.trim()) ? doit() : { o: 'Changes not made.\n', code: 1 } };
    }
    case 'uninstall': case 'remove': {
      const app = args[0]; if (!app) return { e: 'error: Must specify at least one REF, --unused, --all or --delete-data\n', code: 1 };
      const idx = s.fp.apps.findIndex(a => (a.id === app || a.id.toLowerCase().endsWith('.' + app.toLowerCase())) && (o.user ? a.scope === 'user' : true));
      if (idx < 0) return { e: `error: ${app}/*unspecified*/*unspecified* not installed\n`, code: 1 };
      const doit = () => { const a = s.fp.apps.splice(idx, 1)[0]; return { o: `\n        ID                              Branch    Op\n 1. [-] ${a.id.padEnd(32)}stable    r\n\nUninstall complete.\n` }; };
      return yes ? doit() : { ask: { q: 'Proceed with these changes to the system installation? [Y/n]: ' }, k: a => /^(y|)$/i.test(a.trim()) ? doit() : { o: 'Changes not made.\n', code: 1 } };
    }
    case 'list': { const l = s.fp.apps.filter(a => a.scope === 'system' || a.user === c.env.user); if (!l.length) return 0; c.out('Name            Application ID                      Version  Branch  Installation\n' + l.map(a => `${FP_APPS[a.id].padEnd(16)}${a.id.padEnd(36)}10.0     stable  ${a.scope}`).join('\n') + '\n'); return 0; }
    case 'info': { const a = s.fp.apps.find(x => x.id === args[0]); if (!a) return { e: `error: ${args[0]}/*unspecified*/*unspecified* not installed\n`, code: 1 }; c.out(`${FP_APPS[a.id]}\n\n          ID: ${a.id}\n         Ref: app/${a.id}/x86_64/stable\n      Origin: ${a.remote}\nInstallation: ${a.scope}\n`); return 0; }
    case 'update': c.line('Looking for updates…\nNothing to do.'); return 0;
    case 'run': return { o: `(graphical apps cannot run in this terminal simulator — ${args[0]} is ${s.fp.apps.some(a => a.id === args[0]) ? '' : 'NOT '}installed)\n` };
    default: return { e: `error: '${sub || ''}' is not a flatpak command. See 'flatpak --help'\n`, code: 1 };
  }
};
// ---------- systemd ----------
function unitExists(s, n) { const k = unitKey(n); if (s.svc[k] && !s.svc[k].static) return true; if (n.endsWith('.timer') || n.endsWith('.service')) return !!get(s, '/etc/systemd/system/' + (n.includes('.') ? n : n + '.service')); return !!get(s, '/etc/systemd/system/' + k + '.service'); }
function unitState(s, n) { const k = n.endsWith('.timer') ? n : unitKey(n); if (!s.svc[k]) s.svc[k] = { en: false, act: false, masked: false }; return s.svc[k]; }
function unitFileText(s, n) { const f = '/etc/systemd/system/' + (n.endsWith('.timer') ? n : unitKey(n) + '.service'); return tryRead(s, f); }
function iniGet(t, key) { const m = (t || '').match(new RegExp('^\\s*' + key + '\\s*=\\s*(.*)$', 'mi')); return m ? m[1].trim() : null; }
function startUnit(s, n, c) {
  const k = n.endsWith('.timer') ? n : unitKey(n); const st = unitState(s, k);
  if (st.masked) return `Failed to start ${k}${k.includes('.') ? '' : '.service'}: Unit ${k}.service is masked.`;
  if (!s.svc[k] || (!SVC_DESC[k] && !unitFileText(s, k))) { delete s.svc[k]; return `Failed to start ${k}.service: Unit ${k}.service not found.`; }
  if (unitFileText(s, k) && !k.endsWith('.timer') && !iniGet(unitFileText(s, k), 'ExecStart')) return `Failed to start ${k}.service: Unit ${k}.service has a bad unit file setting.`;
  if (k.endsWith('.timer')) { const t = unitFileText(s, k); const unit = iniGet(t, 'Unit') || k.replace(/\.timer$/, '.service'); if (!iniGet(t, 'OnCalendar') && !iniGet(t, 'OnBootSec') && !iniGet(t, 'OnUnitActiveSec')) return `Failed to start ${k}: Unit ${k} has a bad unit file setting.`; if (!unitFileText(s, unit)) return `Failed to start ${k}: Unit ${unit} not found.`; }
  const f = svcStartCheck(s, k);
  if (f) { st.act = false; st.failed = true; s.log.push({ u: k, m: `${k}[2210]: ${f.split('\n')[0]}`, p: 3, t: s.clock }); s.log.push({ u: k, m: `systemd[1]: ${k}.service: Main process exited, code=exited, status=1/FAILURE`, p: 3, t: s.clock }); return `Job for ${k}.service failed because the control process exited with error code.\nSee "systemctl status ${k}.service" and "journalctl -xeu ${k}.service" for details.`; }
  st.act = true; st.failed = false;
  if (k === 'chronyd') s.chronyApplied = chronyServers(s).map(x => x.host);
  if (k === 'firewalld') { s.fw.running = true; s.fw.rt = clone(s.fw.perm); }
  if (k === 'systemd-journald') journalApply(s);
  s.log.push({ u: k, m: `systemd[1]: Started ${k}.service - ${SVC_DESC[k] || k}.`, p: 6, t: s.clock });
  return null;
}
CMD.systemctl = c => {
  const s = c.s; const { o, rest } = getopt(c.a, 'alqt:', { now: 0, type: 1, all: 0, 'no-pager': 0, quiet: 0, failed: 0, user: 0, force: 0 });
  const sub = rest[0]; const units = rest.slice(1);
  const root = () => { if (c.env.user !== 'root') throw err('Failed to ' + sub + ': Access denied (run as root or with sudo)'); };
  const warnDirty = () => { if (s.unitDirty) c.err(`Warning: The unit file, source configuration file or drop-ins of ${units[0]} changed on disk. Run 'systemctl daemon-reload' to reload units.\n`); };
  const disp = n => n.endsWith('.timer') || n.endsWith('.socket') || n.endsWith('.target') ? n : unitKey(n) + '.service';
  let code = 0;
  switch (sub) {
    case 'start': case 'restart': case 'reload': case 'try-restart': case 'reload-or-restart':
      root(); warnDirty(); for (const u of units) { if (u.endsWith('.target')) continue; const e = startUnit(s, u, c); if (e) { c.err(e + '\n'); code = 1; } } return code;
    case 'stop': root(); for (const u of units) { const k = u.endsWith('.timer') ? u : unitKey(u); if (!unitExists(s, u) && !s.svc[k]) { c.err(`Failed to stop ${disp(u)}: Unit ${disp(u)} not loaded.\n`); code = 5; continue; } unitState(s, k).act = false; if (k === 'firewalld') s.fw.running = false; } return code;
    case 'enable': case 'disable': root(); for (const u of units) { const k = u.endsWith('.timer') ? u : unitKey(u); if (!SVC_DESC[k] && !unitFileText(s, k) && !(s.svc[k] && !s.svc[k].static)) { c.err(`Failed to ${sub} unit: Unit file ${disp(u)} does not exist.\n`); code = 1; continue; } if (s.svc[k] && s.svc[k].static) { c.err(`The unit files have no installation config (WantedBy=, RequiredBy=, UpheldBy=,\nAlso=, or Alias= settings in the [Install] section, and DefaultInstance= for\ntemplate units). This means they are not meant to be enabled or disabled using systemctl.\n`); continue; }
        if (unitFileText(s, k) && sub === 'enable' && !iniGet(unitFileText(s, k), 'WantedBy')) { c.err(`The unit files have no installation config (WantedBy=, RequiredBy=, Also=, Alias= settings in the [Install] section). This means they are not meant to be enabled using systemctl.\n`); code = 1; continue; }
        const st = unitState(s, k); if (st.masked) { c.err(`Failed to enable unit: Unit file ${disp(u)} is masked.\n`); code = 1; continue; }
        if (sub === 'enable' && !st.en) c.out(`Created symlink '/etc/systemd/system/${k.endsWith('.timer') ? 'timers' : 'multi-user'}.target.wants/${disp(u)}' → '${unitFileText(s, k) ? '/etc' : '/usr/lib'}/systemd/system/${disp(u)}'.\n`);
        if (sub === 'disable' && st.en) c.out(`Removed '/etc/systemd/system/multi-user.target.wants/${disp(u)}'.\n`);
        st.en = sub === 'enable';
        if (o.now) { if (sub === 'enable') { const e = startUnit(s, k, c); if (e) { c.err(e + '\n'); code = 1; } } else { st.act = false; if (k === 'firewalld') s.fw.running = false; } } }
      return code;
    case 'mask': case 'unmask': root(); for (const u of units) { const st = unitState(s, u.endsWith('.timer') ? u : unitKey(u)); st.masked = sub === 'mask'; if (st.masked) { st.act = false; c.out(`Created symlink '/etc/systemd/system/${disp(u)}' → '/dev/null'.\n`); } else c.out(`Removed '/etc/systemd/system/${disp(u)}'.\n`); } return 0;
    case 'is-active': for (const u of units) { if (/\.target$/.test(u)) { const v = targetActive(s, u) ? 'active' : 'inactive'; c.line(v); if (v !== 'active') code = 3; continue; } const st = s.svc[u.endsWith('.timer') ? u : unitKey(u)]; const v = st ? (st.act ? 'active' : st.failed ? 'failed' : 'inactive') : 'inactive'; c.line(v); if (v !== 'active') code = 3; } return code;
    case 'is-enabled': for (const u of units) { const st = s.svc[u.endsWith('.timer') ? u : unitKey(u)]; if (!st && !unitFileText(s, u)) { c.err(`Failed to get unit file state for ${disp(u)}: No such file or directory\n`); code = 1; continue; } const v = st && st.masked ? 'masked' : st && st.static ? 'static' : st && st.en ? 'enabled' : 'disabled'; c.line(v); if (v !== 'enabled') code = 1; } return code;
    case 'is-failed': for (const u of units) { const st = s.svc[unitKey(u)]; c.line(st && st.failed ? 'failed' : st && st.act ? 'active' : 'inactive'); } return 0;
    case 'status': {
      if (!units.length) { c.out(`● ${curHostname(s)}\n    State: ${s.emergency ? 'degraded' : 'running'}\n    Units: 312 loaded (incl. loaded aliases)\n     Jobs: 0 queued\n   Failed: ${Object.values(s.svc).filter(x => x.failed).length} units\n`); return 0; }
      for (const u of units) {
        const k = u.endsWith('.timer') ? u : unitKey(u); const st = s.svc[k];
        if (!st && !unitFileText(s, k)) { c.err(`Unit ${disp(u)} could not be found.\n`); code = 4; continue; }
        const S = st || { en: false, act: false };
        const path = unitFileText(s, k) ? `/etc/systemd/system/${disp(u)}` : `/usr/lib/systemd/system/${disp(u)}`;
        const logs = s.log.filter(l => l.u === k).slice(-5).map(l => `${lsDate(l.t)}:00 ${shortHost(s)} ${l.m}`).join('\n');
        c.out(`${S.act ? '●' : S.failed ? '×' : '○'} ${disp(u)} - ${SVC_DESC[k] || iniGet(unitFileText(s, k), 'Description') || k}\n     Loaded: loaded (${path}; ${S.masked ? 'masked' : S.static ? 'static' : S.en ? 'enabled' : 'disabled'}; preset: disabled)\n     Active: ${S.act ? 'active (' + (k.endsWith('.timer') ? 'waiting' : 'running') + ') since ' + longDate(s.clock - 120).slice(0, 24) + '; 2min ago' : S.failed ? 'failed (Result: exit-code) since ' + longDate(s.clock).slice(0, 24) : 'inactive (dead)'}\n` + (k.endsWith('.timer') && S.act ? `    Trigger: ${nextCalendar(iniGet(unitFileText(s, k), 'OnCalendar'))}\n   Triggers: ● ${iniGet(unitFileText(s, k), 'Unit') || k.replace(/\.timer$/, '.service')}\n` : '') + (S.act && !k.endsWith('.timer') ? `   Main PID: ${2000 + k.length * 17} (${k})\n` : '') + (logs ? '\n' + logs + '\n' : ''));
        if (!S.act) code = 3;
      }
      return code;
    }
    case 'set-default': root(); { const t = units[0]; if (!/^(multi-user|graphical|rescue|emergency)\.target$/.test(t || '')) { c.err(`Failed to set default target: Unit file ${t} does not exist.\n`); return 1; } s.defTarget = t; c.out(`Removed '/etc/systemd/system/default.target'.\nCreated symlink '/etc/systemd/system/default.target' → '/usr/lib/systemd/system/${t}'.\n`); return 0; }
    case 'get-default': c.line(s.defTarget); return 0;
    case 'default': root(); s.curTarget = s.defTarget; return 0;
    case 'rescue': case 'emergency': root(); s.curTarget = sub + '.target'; c.line(`(switched to ${sub}.target — the simulator keeps your shell open)`); return 0;
    case 'isolate': { root(); let t = units[0] || ''; if (t && !t.includes('.')) t += '.target'; if (t === 'default.target') t = s.defTarget; if (!/^(multi-user|graphical|rescue|emergency)\.target$/.test(t)) { c.err(/\.target$/.test(t) ? `Failed to start ${t}: Unit ${t} not found.\n` : `Failed to start ${t}: Operation refused, unit may not be isolated.\n`); return 1; } s.curTarget = t; c.line(`(switched to ${t} — the simulator keeps your shell open)`); return 0; }
    case 'daemon-reload': root(); s.unitDirty = false; s.fstabDirty = false; return 0;
    case 'list-units': case 'list-unit-files': { const ty = o.type || o.t; if (ty === 'target' && sub === 'list-units') { const act = TARGET_DEPS[s.curTarget || s.defTarget] || []; c.out('  UNIT                   LOAD   ACTIVE SUB    DESCRIPTION\n' + act.slice().sort().map(u => `  ${u.padEnd(22)} loaded active active ${u.replace('.target', '').replace(/(^|-)(\w)/g, (m, a, b) => (a ? ' ' : '') + b.toUpperCase())}`).join('\n') + `\n\n${act.length} loaded units listed.\n`); return 0; } const l = Object.entries(s.svc).filter(([k]) => !ty || (ty === 'timer' ? k.endsWith('.timer') : !k.endsWith('.timer'))); c.out((sub === 'list-units' ? '  UNIT                          LOAD   ACTIVE   SUB     DESCRIPTION\n' + l.filter(([, v]) => v.act || o.all || o.a).map(([k, v]) => `  ${disp(k).padEnd(30)}loaded ${(v.act ? 'active' : v.failed ? 'failed' : 'inactive').padEnd(9)}${(v.act ? (k.endsWith('.timer') ? 'waiting' : 'running') : 'dead').padEnd(8)}${SVC_DESC[k] || k}`).join('\n') : 'UNIT FILE                        STATE           PRESET\n' + l.map(([k, v]) => `${disp(k).padEnd(33)}${(v.masked ? 'masked' : v.static ? 'static' : v.en ? 'enabled' : 'disabled').padEnd(16)}disabled`).join('\n')) + '\n'); return 0; }
    case 'list-timers': { const l = Object.entries(s.svc).filter(([k, v]) => k.endsWith('.timer') && v.act); c.out('NEXT                         LEFT     LAST PASSED UNIT                         ACTIVATES\n' + l.map(([k]) => `${nextCalendar(iniGet(unitFileText(s, k), 'OnCalendar')).padEnd(29)}${'14h'.padEnd(9)}-    -      ${k.padEnd(29)}${iniGet(unitFileText(s, k), 'Unit') || k.replace('.timer', '.service')}`).join('\n') + `\nWed 2026-12-02 18:12:00 PST  1h       -    -      dnf-makecache.timer          dnf-makecache.service\n\n${l.length + 1} timers listed.\n`); return 0; }
    case 'reboot': return CMD.reboot(c);
    case 'poweroff': case 'halt': return { o: '(poweroff is disabled in the simulator — use reboot to test persistence)\n' };
    case 'cat': for (const u of units) { const t = unitFileText(s, u); if (t) c.out(`# /etc/systemd/system/${disp(u)}\n${t}`); else c.out(`# /usr/lib/systemd/system/${disp(u)}\n[Unit]\nDescription=${SVC_DESC[unitKey(u)] || u}\n\n[Service]\nExecStart=/usr/sbin/${unitKey(u)}\n\n[Install]\nWantedBy=multi-user.target\n`); } return 0;
    case 'edit': root(); return { edit: { path: `/etc/systemd/system/${disp(units[0])}.d/override.conf`, content: '', kind: 'file', mkdirs: true } };
    default: return { e: `Unknown command verb '${sub || ''}'.\n`, code: 1 };
  }
};
function nextCalendar(spec) { if (!spec) return 'n/a'; const m = String(spec).match(/(\d{1,2}):(\d{2})/); if (m) return `Thu 2026-12-03 ${p2(+m[1])}:${m[2]}:00 PST`; if (/daily/.test(spec)) return 'Thu 2026-12-03 00:00:00 PST'; if (/hourly/.test(spec)) return 'Wed 2026-12-02 10:00:00 PST'; return 'Thu 2026-12-03 00:00:00 PST'; }
const TARGET_DEPS = { 'graphical.target': ['graphical.target', 'multi-user.target', 'basic.target', 'sysinit.target', 'network.target'], 'multi-user.target': ['multi-user.target', 'basic.target', 'sysinit.target', 'network.target'], 'rescue.target': ['rescue.target', 'sysinit.target'], 'emergency.target': ['emergency.target'] };
function targetActive(s, t) { return (TARGET_DEPS[s.curTarget || s.defTarget] || []).includes(t); }
const RUNLEVEL = { 'graphical.target': '5', 'multi-user.target': '3', 'rescue.target': '1', 'emergency.target': 'S' };
CMD.runlevel = c => c.line(`N ${RUNLEVEL[c.s.curTarget || c.s.defTarget] || 'unknown'}`);
CMD.service = c => { const [n, act] = c.a; c.err(`Redirecting to /bin/systemctl ${act} ${n}.service\n`); return CMD.systemctl(Object.assign(c, { a: [act, n] })); };
CMD.reboot = c => {
  if (c.env.user !== 'root') return { e: 'Call to Reboot failed: Access denied\n', code: 1 };
  if (c.a.includes('--grub') || c.s.grubPause) { const g = grubAsk(c.s); return { o: `\nThe system will reboot now!\n` + g.o, ask: g.ask, k: g.k }; }
  const errs = boot(c.s);
  let out = `\nBroadcast message from root@${curHostname(c.s)} on pts/0 (Wed 2026-12-02 09:14:00 PST):\n\nThe system will reboot now!\n\n[  OK  ] Stopped target multi-user.target.\n[  OK  ] Reached target shutdown.target.\n        Rebooting...\n\n${OSNAME} 10.0 (Coughlan)\nKernel ${KVER} on x86_64\n\n`;
  if (errs.length) { out += errs.map(e => `[FAILED] ${e}`).join('\n') + `\n[DEPEND] Dependency failed for local-fs.target - Local File Systems.\nYou are in emergency mode. After logging in, type "journalctl -xb" to view\nsystem logs, "systemctl reboot" to reboot, or "exit" to continue bootup.\n\nGive root password for maintenance\n(or press Control-D to continue): ******\n\n(SIMULATOR: the real machine would be stuck in emergency mode. Fix the problem, then reboot again.)\n`; return { o: out, code: 1, rebooted: true, clear: false }; }
  out += `[  OK  ] Reached target ${c.s.defTarget}.\n${curHostname(c.s)} login: root\nPassword: \nLast login: Wed Dec  2 09:00:12 on pts/0\n`;
  return { o: out, rebooted: true };
};
CMD.__poweroff = c => ({ o: '(poweroff is disabled in the simulator — use reboot to test persistence)\n' });
CMD.__shutdown = c => c.a.includes('-r') ? CMD.reboot(c) : CMD.__poweroff(c);
CMD.init = c => c.a[0] === '6' ? CMD.reboot(c) : { o: '(use systemctl isolate / set-default)\n' };
// ---------- firewalld ----------
const FW_SVCS = ['ssh', 'http', 'https', 'cockpit', 'dhcpv6-client', 'nfs', 'nfs3', 'mountd', 'rpc-bind', 'ftp', 'dns', 'mysql', 'samba', 'ntp', 'smtp', 'imap', 'pop3', 'ldap', 'kerberos', 'squid', 'vnc-server', 'rdp', 'http3', 'postgresql', 'redis', 'tftp'];
CMD['firewall-cmd'] = c => {
  const s = c.s; const long = { 'add-service': 'multi', 'remove-service': 'multi', 'add-port': 'multi', 'remove-port': 'multi', zone: 1, 'query-service': 1, 'query-port': 1, 'set-default-zone': 1, 'add-rich-rule': 1, 'add-source': 1, 'info-service': 1 };
  const { o, rest } = getopt(c.a, '', long);
  if (o.state) { c.line(s.fw.running ? 'running' : 'not running'); return s.fw.running ? 0 : 252; }
  if (!s.fw.running) return { e: 'FirewallD is not running\n', code: 252 };
  if (rest.length || o['?']) return { e: `usage: see firewall-cmd --help\nfirewall-cmd: error: unrecognized arguments: ${rest.join(' ')}\n(tip: options look like --add-service=http, with two dashes)\n`, code: 2 };
  const zone = o.zone || 'public'; if (zone !== 'public') { if (['drop', 'block', 'external', 'dmz', 'work', 'home', 'internal', 'trusted', 'nm-shared'].includes(zone)) return { e: `(simulator) only the default 'public' zone is modelled — drop --zone=${zone}\n`, code: 1 }; return { e: `Error: INVALID_ZONE: ${zone}\n`, code: 112 }; }
  const set = o.permanent ? s.fw.perm : s.fw.rt;
  const needRoot = ['add-service', 'remove-service', 'add-port', 'remove-port', 'reload', 'complete-reload', 'runtime-to-permanent', 'set-default-zone', 'add-rich-rule'];
  if (c.env.user !== 'root' && needRoot.some(k => o[k])) return { e: 'Authorization failed.\n    Make sure polkit agent is running or run the application as superuser.\n', code: 252 };
  let did = false;
  const multi = k => arr(o[k]).flatMap(v => String(v).split(','));
  for (const sv of multi('add-service')) { if (!FW_SVCS.includes(sv)) return { e: `Error: INVALID_SERVICE: '${sv}' not among existing services\n`, code: 101 }; if (set.services.includes(sv)) c.err(`Warning: ALREADY_ENABLED: ${sv}\n`); else set.services.push(sv); did = true; }
  for (const sv of multi('remove-service')) { if (!set.services.includes(sv)) c.err(`Warning: NOT_ENABLED: ${sv}\n`); set.services = set.services.filter(x => x !== sv); did = true; }
  for (const p of multi('add-port')) { if (!/^\d+(-\d+)?\/(tcp|udp|sctp|dccp)$/.test(p)) return { e: `Error: INVALID_PORT: ${p}\n`, code: 102 }; if (set.ports.includes(p)) c.err(`Warning: ALREADY_ENABLED: ${p}\n`); else set.ports.push(p); did = true; }
  for (const p of multi('remove-port')) { if (!set.ports.includes(p)) c.err(`Warning: NOT_ENABLED: ${p}\n`); set.ports = set.ports.filter(x => x !== p); did = true; }
  if (o['add-rich-rule'] || o['add-source']) { c.line('success'); c.err('(rich rules / sources are accepted but not modelled in this simulator)\n'); return 0; }
  if (did) { c.line('success'); return 0; }
  if (o.reload || o['complete-reload']) { s.fw.rt = clone(s.fw.perm); c.line('success'); return 0; }
  if (o['runtime-to-permanent']) { s.fw.perm = clone(s.fw.rt); c.line('success'); return 0; }
  if (o['get-default-zone']) return c.line('public');
  if (o['get-active-zones']) return c.line('public\n  interfaces: enp1s0');
  if (o['get-zones']) return c.line('block dmz drop external home internal nm-shared public trusted work');
  if (o['get-services']) return c.line(FW_SVCS.slice().sort().join(' '));
  if (o['set-default-zone']) { c.line('success'); return 0; }
  if (o['list-services']) return c.line(set.services.slice().sort().join(' '));
  if (o['list-ports']) return c.line(set.ports.join(' '));
  if (o['query-service']) { const v = set.services.includes(o['query-service']); c.line(v ? 'yes' : 'no'); return v ? 0 : 1; }
  if (o['query-port']) { const v = set.ports.includes(o['query-port']); c.line(v ? 'yes' : 'no'); return v ? 0 : 1; }
  if (o['info-service']) { c.line(`${o['info-service']}\n  ports: ${{ http: '80/tcp', https: '443/tcp', ssh: '22/tcp', nfs: '2049/tcp', ftp: '21/tcp' }[o['info-service']] || ''}`); return 0; }
  if (o['list-all'] || o['list-all-zones']) { c.out(`public (default, active)\n  target: default\n  icmp-block-inversion: no\n  interfaces: enp1s0\n  sources: \n  services: ${set.services.slice().sort().join(' ')}\n  ports: ${set.ports.join(' ')}\n  protocols: \n  forward: yes\n  masquerade: no\n  forward-ports: \n  source-ports: \n  icmp-blocks: \n  rich rules: \n`); return 0; }
  return { e: 'usage: see firewall-cmd --help\n', code: 2 };
};
// ---------- SELinux ----------
CMD.getenforce = c => c.line(c.s.se.mode[0].toUpperCase() + c.s.se.mode.slice(1));
CMD.setenforce = c => { if (c.env.user !== 'root') return { e: 'setenforce: setenforce() failed\n', code: 1 }; if (c.s.se.mode === 'disabled') return { e: 'setenforce: SELinux is disabled\n', code: 1 }; const v = (c.a[0] || '').toLowerCase(); if (['1', 'enforcing'].includes(v)) c.s.se.mode = 'enforcing'; else if (['0', 'permissive'].includes(v)) c.s.se.mode = 'permissive'; else return { e: 'usage:  setenforce [ Enforcing | Permissive | 1 | 0 ]\n', code: 1 }; };
CMD.sestatus = c => { const s = c.s; c.out(`SELinux status:                 ${s.se.mode === 'disabled' ? 'disabled' : 'enabled'}\nSELinuxfs mount:                /sys/fs/selinux\nSELinux root directory:         /etc/selinux\nLoaded policy name:             targeted\nCurrent mode:                   ${s.se.mode}\nMode from config file:          ${seConfigMode(s) || 'error (Success)'}\nPolicy MLS status:              enabled\nPolicy deny_unknown status:     allowed\nMemory protection checking:     actual (secure)\nMax kernel policy version:      33\n`); if (c.a.includes('-b')) for (const b in s.se.bools) c.line(`${b.padEnd(40)}${s.se.bools[b][0] ? 'on' : 'off'}`); };
CMD.getsebool = c => { const s = c.s; const names = c.a.includes('-a') ? Object.keys(s.se.bools).sort() : c.a; let code = 0; for (const b of names) { if (!s.se.bools[b]) { c.err(`Error getting active value for ${b}\n`); code = 1; continue; } c.line(`${b} --> ${s.se.bools[b][0] ? 'on' : 'off'}`); } return code; };
CMD.setsebool = c => { const s = c.s; if (c.env.user !== 'root') return { e: 'Could not change active booleans: Permission denied\n', code: 1 }; const { o, rest } = getopt(c.a, 'PNV'); if (rest.length < 2 && !rest[0].includes('=')) return { e: 'Usage:  setsebool [ -NPV ] boolean value | bool1=val1 bool2=val2...\n', code: 1 }; const pairs = []; for (let i = 0; i < rest.length; i++) { if (rest[i].includes('=')) { const [k, v] = rest[i].split('='); pairs.push([k, v]); } else { pairs.push([rest[i], rest[i + 1]]); i++; } } for (const [k, v] of pairs) { if (!s.se.bools[k]) return { e: `Boolean ${k} is not defined\n`, code: 1 }; const val = /^(1|on|true)$/i.test(v) ? 1 : /^(0|off|false)$/i.test(v) ? 0 : null; if (val == null) return { e: `Illegal value for boolean ${k}=${v}\n`, code: 1 }; s.se.bools[k][0] = val; if (o.P) s.se.bools[k][1] = val; } };
CMD.semanage = c => {
  const s = c.s; const sub = c.a[0]; const { o, rest } = getopt(c.a.slice(1), 'adlmt:p:CnD', { add: 0, delete: 0, modify: 0, list: 0, type: 1, proto: 1, on: 0, off: 0, noheading: 0 });
  const t = o.t || o.type; const add = o.a != null || o.add; const del = o.d || o.delete; const mod = o.m || o.modify; const list = o.l || o.list;
  if ((add || del || mod) && c.env.user !== 'root') return { e: 'ValueError: SELinux policy is not managed or store cannot be accessed.\n', code: 1 };
  if (sub === 'fcontext') {
    if (list) { const l = (o.C ? [] : DEF_FCTX.map(([sp, ty]) => [sp, ty])).concat(s.se.fctx.map(x => [x.spec, x.type])); if (o.C && s.se.fctx.length) c.line('SELinux fcontext                                   type               Context\n'); c.out(l.map(([sp, ty]) => `${sp.padEnd(50)} all files          system_u:object_r:${ty}:s0`).join('\n') + '\n'); return 0; }
    const spec = rest[0]; if (!spec) return { e: 'usage: semanage fcontext [-h] [-n] [-N] [-S STORE] [ --add ( -t TYPE -f FTYPE -r RANGE -s SEUSER | -e EQUAL ) FILE_SPEC ) | ... ]\n', code: 1 };
    if (add || mod) { if (!t) return { e: 'ValueError: SELinux Type is required\n', code: 1 }; if (!/_t$/.test(t)) return { e: `ValueError: Type ${t} is invalid, must be a file or device type\n`, code: 1 }; if (spec[0] !== '/') return { e: `ValueError: File spec ${spec} must begin with "/" (use an absolute path)\n`, code: 1 }; if (!specRe(spec)) return { e: `ValueError: Invalid file specification ${spec}\n`, code: 1 }; const ex = s.se.fctx.find(x => x.spec === spec); if (ex && add) return { e: `ValueError: File context for ${spec} already defined\n`, code: 1 }; if (ex) ex.type = t; else s.se.fctx.push({ spec, type: t }); if (/^\/[^(]*[^)?*]$/.test(spec) && !spec.includes('(')) c.err(`(note) this rule matches ONLY the path "${spec}" itself — to cover its contents use "${spec}(/.*)?"\n`); return 0; }
    if (del) { const i = s.se.fctx.findIndex(x => x.spec === spec); if (i < 0) return { e: `ValueError: File context for ${spec} is not defined\n`, code: 1 }; s.se.fctx.splice(i, 1); return 0; }
  }
  if (sub === 'port') {
    if (list) { c.out('SELinux Port Type              Proto    Port Number\n\n' + Object.entries(s.se.ports).sort().flatMap(([ty, ps]) => ['tcp', 'udp'].map(pr => [ty, pr, ps.filter(x => x.startsWith(pr + '/')).map(x => x.split('/')[1])]).filter(x => x[2].length).map(([ty, pr, l]) => `${ty.padEnd(31)}${pr.padEnd(9)}${l.join(', ')}`)).join('\n') + '\n'); return 0; }
    const port = rest[0]; const pr = o.p || o.proto; if (!port) return { e: 'usage: semanage port ... --add -t TYPE -p PROTOCOL PORT\n', code: 1 }; if (!pr && (add || mod || del)) return { e: 'ValueError: Protocol udp or tcp is required\n', code: 1 };
    const key = pr + '/' + port;
    if (add || mod) { if (!t) return { e: 'ValueError: Type is required\n', code: 1 }; if (!/_port_t$/.test(t)) return { e: `ValueError: Type ${t} is invalid, must be a port type\n`, code: 1 }; const owner = Object.keys(s.se.ports).find(ty => s.se.ports[ty].includes(key)); if (owner && add) return { e: `ValueError: Port ${key} already defined\n(hint: use -m to modify an existing definition)\n`, code: 1 }; if (owner) s.se.ports[owner] = s.se.ports[owner].filter(x => x !== key); (s.se.ports[t] = s.se.ports[t] || []).push(key); return 0; }
    if (del) { const owner = Object.keys(s.se.ports).find(ty => s.se.ports[ty].includes(key)); if (!owner) return { e: `ValueError: Port ${key} is not defined\n`, code: 1 }; s.se.ports[owner] = s.se.ports[owner].filter(x => x !== key); return 0; }
  }
  if (sub === 'boolean') { if (list) { c.out('SELinux boolean                State  Default Description\n\n' + Object.entries(s.se.bools).map(([b, v]) => `${b.padEnd(31)}(${v[0] ? 'on ' : 'off'}  ,  ${v[1] ? 'on ' : 'off'})  Allow ${b.replace(/_/g, ' ')}`).join('\n') + '\n'); return 0; } const b = rest[0]; if (!s.se.bools[b]) return { e: `ValueError: Boolean ${b} is not defined\n`, code: 1 }; if (o.on || o.off) { s.se.bools[b] = [o.on ? 1 : 0, o.on ? 1 : 0]; return 0; } }
  return { e: `usage: semanage {import,export,login,user,port,ibpkey,ibendport,interface,module,node,fcontext,boolean,permissive,dontaudit}\n`, code: 1 };
};
CMD.restorecon = c => {
  const s = c.s; const { o, rest } = getopt(c.a, 'RrvFn'); if (!rest.length) return { e: 'usage:  restorecon [-iIDFUmnprRv0x] [-e excludedir] pathname...\n', code: 1 };
  for (const a of rest) { const p = real(s, P(c, a)); if (!lget(s, p)) { c.err(`restorecon: lstat(${a}) failed: No such file or directory\n`); continue; }
    const doOne = k => { const n = lget(s, k); const want = policyCtx(s, k); if (n.ctx !== want) { if (o.v) c.line(`Relabeled ${k} from ${fullCtx(n.ctx, 'unconfined_u')} to ${fullCtx(want, 'unconfined_u')}`); if (!o.n) n.ctx = want; } };
    doOne(p); if (o.R || o.r) for (const k of Object.keys(s.fs).sort()) if (k.startsWith(p === '/' ? '/' : p + '/') && k !== p) doOne(k); }
};
CMD.chcon = c => { const s = c.s; const { o, rest } = getopt(c.a, 'Rt:u:r:v', { reference: 1, type: 1 }); let t = o.t || o.type; let files = rest; if (!t && !o.reference) { const m = (files[0] || '').match(/:object_r:(\w+):/); if (!m) return { e: 'chcon: missing operand\n', code: 1 }; t = m[1]; files = files.slice(1); } if (o.reference) t = (get(s, P(c, o.reference)) || {}).ctx; return eachTarget(c, files, o.R, n => { n.ctx = t; }); };
CMD.matchpathcon = c => { for (const a of c.a) c.line(`${P(c, a)}\t${fullCtx(policyCtx(c.s, P(c, a)))}`); };
CMD.ausearch = c => { if (!c.s.avc.length) return { o: '<no matches>\n', code: 1 }; c.out(c.s.avc.map(a => '----\ntime->' + longDate(c.s.clock) + '\n' + a).join('\n') + '\n'); };
CMD.sealert = c => { if (!c.s.avc.length) return { o: '\n0 alerts found\n' }; c.out(c.s.avc.map(a => { const m = a.match(/src=(\d+)/); return `SELinux is preventing /usr/sbin/httpd from name_bind access on the tcp_socket port ${m ? m[1] : '?'}.\n\n*****  Plugin bind_ports (99.5 confidence) suggests   ************************\n\nIf you want to allow /usr/sbin/httpd to bind to network port ${m ? m[1] : '?'}\nThen you need to modify the port type.\nDo\n# semanage port -a -t PORT_TYPE -p tcp ${m ? m[1] : '?'}\n    where PORT_TYPE is one of the following: http_cache_port_t, http_port_t, jboss_management_port_t, ...\n`; }).join('\n')); };
CMD.ps = c => {
  const s = c.s; const a = c.a.join(' ');
  const rows = s.procs.slice(); const sortM = a.match(/--sort[= ]([-+]?)(\S+)/); if (sortM) { const k = { '%cpu': 'cpu', pcpu: 'cpu', '%mem': 'mem', pmem: 'mem', pid: 'pid', ni: 'ni', nice: 'ni' }[sortM[2]] || 'pid'; rows.sort((x, y) => sortM[1] === '-' ? y[k] - x[k] : x[k] - y[k]); }
  const om = a.match(/-o\s+(\S+)/) || a.match(/-eo\s+(\S+)/) || a.match(/o\s+(\S+)/);
  if (om && /(-e?o|\bo\b)/.test(a)) { const cols = om[1].split(','); const val = (p, col) => ({ pid: p.pid, ppid: p.ppid, user: p.u, uid: (s.users[p.u] || {}).uid, ni: p.ni, nice: p.ni, pri: 20 - p.ni, '%cpu': p.cpu.toFixed(1), pcpu: p.cpu.toFixed(1), '%mem': p.mem.toFixed(1), pmem: p.mem.toFixed(1), comm: basename(p.cmd.split(' ')[0]).replace(/[[\]:]/g, ''), cmd: p.cmd, args: p.cmd, command: p.cmd, stat: 'S', label: 'system_u:system_r:unconfined_t:s0' }[col.toLowerCase()]); const H = { '%cpu': '%CPU', pcpu: '%CPU', '%mem': '%MEM', pmem: '%MEM', ni: 'NI', nice: 'NI', comm: 'COMMAND', cmd: 'CMD', args: 'COMMAND', command: 'COMMAND' }; c.line(cols.map(x => (H[x.toLowerCase()] || x.toUpperCase()).padStart(x === 'comm' || x === 'cmd' || x === 'args' ? 0 : 6)).join(' ')); for (const p of rows) c.line(cols.map(x => String(val(p, x)).padStart(x === 'comm' || x === 'cmd' || x === 'args' ? 0 : 6)).join(' ')); return 0; }
  if (/aux|-ef|-e\b|ax/.test(a)) { const ef = /-ef/.test(a); c.line(ef ? 'UID          PID    PPID  C STIME TTY          TIME CMD' : 'USER         PID %CPU %MEM    VSZ   RSS TTY      STAT START   TIME COMMAND'); for (const p of rows) c.line(ef ? `${p.u.padEnd(8)}${String(p.pid).padStart(8)}${String(p.ppid).padStart(8)}  ${Math.round(p.cpu)} 09:00 ?        00:00:${p2(Math.round(p.cpu / 3))} ${p.cmd}` : `${p.u.padEnd(8)}${String(p.pid).padStart(8)} ${p.cpu.toFixed(1).padStart(4)} ${p.mem.toFixed(1).padStart(4)} ${String(Math.round(p.mem * 40000 + 9000)).padStart(6)} ${String(Math.round(p.mem * 20000 + 4000)).padStart(5)} ?        ${p.ni < 0 ? 'S<' : p.ni > 0 ? 'SN' : 'Ss'}   09:00   0:${p2(Math.round(p.cpu / 3))} ${p.cmd}`); return 0; }
  c.line('    PID TTY          TIME CMD\n   1330 pts/0    00:00:00 bash\n   2401 pts/0    00:00:00 ps');
};
CMD.top = c => { const s = c.s; const r = s.procs.slice().sort((a, b) => b.cpu - a.cpu); const tot = r.reduce((x, p) => x + p.cpu, 0); c.out(`top - 09:12:01 up 12 min,  1 user,  load average: ${tot > 50 ? '1.02, 0.88, 0.45' : '0.00, 0.02, 0.01'}\nTasks: ${r.length} total,   ${r.filter(p => p.cpu > 5).length} running, ${r.length - r.filter(p => p.cpu > 5).length} sleeping,   0 stopped,   0 zombie\n%Cpu(s): ${Math.min(99, tot / 2).toFixed(1)} us,  0.3 sy,  0.0 ni, ${(100 - Math.min(99, tot / 2)).toFixed(1)} id\nMiB Mem :   3721.4 total,   1802.3 free,    912.6 used,   1239.5 buff/cache\n\n    PID USER      PR  NI    VIRT    RES  %CPU  %MEM     TIME+ COMMAND\n` + r.map(p => `${String(p.pid).padStart(7)} ${p.u.padEnd(9)} ${String(20 + p.ni).padStart(2)} ${String(p.ni).padStart(3)} ${String(Math.round(p.mem * 40000 + 9000)).padStart(7)} ${String(Math.round(p.mem * 20000 + 4000)).padStart(6)} ${p.cpu.toFixed(1).padStart(5)} ${p.mem.toFixed(1).padStart(5)}   0:${p2(Math.round(p.cpu / 3))}.12 ${basename(p.cmd.split(' ')[0])}`).join('\n') + '\n\n(top shown as a single snapshot in this simulator — press k/r in real top to kill/renice)\n'); };
CMD.htop = CMD.top;
CMD.pgrep = c => { const { o, rest } = getopt(c.a, 'luaf:'); const re = new RegExp(rest[0] || '.'); const l = c.s.procs.filter(p => re.test(o.f !== undefined || c.a.includes('-f') ? p.cmd : basename(p.cmd.split(' ')[0]))); if (!l.length) return 1; c.out(l.map(p => o.l || o.a ? `${p.pid} ${o.a ? p.cmd : basename(p.cmd.split(' ')[0])}` : String(p.pid)).join('\n') + '\n'); };
CMD.pidof = c => { const l = c.s.procs.filter(p => basename(p.cmd.split(' ')[0]) === c.a[0]); if (!l.length) return 1; c.line(l.map(p => p.pid).join(' ')); };
function killPids(c, pids, sig) { let code = 0; for (const pid of pids) { const i = c.s.procs.findIndex(p => p.pid === +pid); if (i < 0) { c.err(`kill: (${pid}) - No such process\n`); code = 1; continue; } const p = c.s.procs[i]; if (c.env.user !== 'root' && p.u !== c.env.user) { c.err(`kill: (${pid}) - Operation not permitted\n`); code = 1; continue; } if (p.pid === 1) continue; if (/^(0|STOP|SIGSTOP|19|CONT|SIGCONT|18)$/.test(sig)) continue; if (p.stubborn && !/^(9|KILL|SIGKILL)$/i.test(sig)) { p.ignored = (p.ignored || 0) + 1; continue; } c.s.procs.splice(i, 1); } return code; }
CMD.kill = c => { let sig = '15'; const a = c.a.slice(); if (a[0] === '-l') return c.line(' 1) SIGHUP\t 2) SIGINT\t 3) SIGQUIT\t 9) SIGKILL\t15) SIGTERM\t18) SIGCONT\t19) SIGSTOP'); if (a[0] === '-s') { sig = a[1]; a.splice(0, 2); } else if (a[0] && a[0][0] === '-') sig = a.shift().slice(1); if (!a.length) return { e: 'kill: usage: kill [-s sigspec | -n signum | -sigspec] pid | jobspec ... or kill -l [sigspec]\n', code: 2 }; return killPids(c, a, sig.replace(/^SIG/i, '')); };
CMD.pkill = c => { let sig = '15'; const a = c.a.filter(x => { if (/^-\d+$|^-SIG|^-(KILL|TERM|HUP)$/i.test(x)) { sig = x.slice(1); return false; } return x[0] !== '-'; }); const re = new RegExp(a[0] || '^$'); const l = c.s.procs.filter(p => re.test(basename(p.cmd.split(' ')[0])) || (c.a.includes('-f') && re.test(p.cmd))); if (!l.length) return 1; killPids(c, l.map(p => p.pid), sig.replace(/^SIG/i, '')); };
CMD.killall = c => { let sig = '15'; const a = c.a.filter(x => { if (/^-/.test(x)) { sig = x.slice(1); return false; } return true; }); const l = c.s.procs.filter(p => basename(p.cmd.split(' ')[0]) === a[0]); if (!l.length) return { e: `${a[0]}: no process found\n`, code: 1 }; killPids(c, l.map(p => p.pid), sig.replace(/^SIG/i, '')); };
CMD.renice = c => { const a = c.a.slice(); let n = null; const pids = []; let mode = 'p'; for (let i = 0; i < a.length; i++) { if (a[i] === '-n') n = +a[++i]; else if (a[i] === '-p') mode = 'p'; else if (a[i] === '-u') mode = 'u'; else if (a[i] === '-g') mode = 'g'; else if (n === null && /^-?\d+$/.test(a[i]) && !pids.length && a[i - 1] !== '-p') n = +a[i]; else pids.push([mode, a[i]]); } if (n === null || !pids.length) return { e: 'renice: bad value\nUsage: renice [-n] <priority> [-p|--pid] <pid>...\n', code: 1 }; n = Math.max(-20, Math.min(19, n)); let code = 0; for (const [m, v] of pids) { const l = m === 'u' ? c.s.procs.filter(p => p.u === v) : c.s.procs.filter(p => p.pid === +v); if (!l.length) { c.err(`renice: failed to get priority for ${v} (process ID): No such process\n`); code = 1; continue; } for (const p of l) { if (c.env.user !== 'root' && (n < p.ni || p.u !== c.env.user)) { c.err(`renice: failed to set priority for ${p.pid} (process ID): Permission denied\n`); code = 1; continue; } c.line(`${p.pid} (process ID) old priority ${p.ni}, new priority ${n}`); p.ni = n; } } return code; };
CMD.nice = c => { const a = c.a.slice(); let n = 10; if (a[0] === '-n') { n = +a[1]; a.splice(0, 2); } else if (/^-\d+$/.test(a[0])) n = +a.shift().slice(1); if (!a.length) return c.line('0'); if (n < 0 && c.env.user !== 'root') return { e: 'nice: cannot set niceness: Permission denied\n', code: 1 }; const pid = 3000 + c.s.procs.length; c.s.procs.push({ pid, ppid: 1330, u: c.env.user, ni: n, cpu: 0.5, mem: 0.1, cmd: a.join(' ') }); return { o: `(started '${a.join(' ')}' as PID ${pid} with nice ${n})\n` }; };
CMD.free = c => { const sw = c.s.swaps.reduce((x, d) => x + bsize(c.s, d), 0); const h = c.a.includes('-h'); const f = v => h ? (v >= 1024 ? (v / 1024).toFixed(1) + 'Gi' : v + 'Mi') : String(v); c.out(`               total        used        free      shared  buff/cache   available\nMem:     ${f(3721).padStart(11)} ${f(912).padStart(11)} ${f(1802).padStart(11)} ${f(14).padStart(11)} ${f(1239).padStart(11)} ${f(2808).padStart(11)}\nSwap:    ${f(sw).padStart(11)} ${f(0).padStart(11)} ${f(sw).padStart(11)}\n`); };
CMD.vmstat = c => c.out('procs -----------memory---------- ---swap-- -----io---- -system-- ------cpu-----\n r  b   swpd   free   buff  cache   si   so    bi    bo   in   cs us sy id wa st\n 1  0      0 1845632  4212 1269120    0    0    12     8   80  120  1  0 99  0  0\n');
