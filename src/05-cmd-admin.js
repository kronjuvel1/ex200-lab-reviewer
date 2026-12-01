// ===================== COMMANDS: users, privilege, ssh =====================
function rootOnly(c) { if (c.env.user !== 'root') throw err('Permission denied (are you root?  try sudo)'); }
CMD.useradd = c => {
  rootOnly(c);
  const { o, rest } = getopt(c.a, 'u:g:G:s:d:c:mMe:rNo', { uid: 1, gid: 1, groups: 1, shell: 1, home: 1, 'home-dir': 1, comment: 1, system: 0, 'no-create-home': 0, 'create-home': 0 });
  const name = rest[0]; if (!name) throw err('Usage: useradd [options] LOGIN', 2);
  if (!/^[a-z_][a-z0-9_.-]*\$?$/i.test(name)) throw err(`invalid user name '${name}'`, 3);
  if (c.s.users[name]) throw err(`user '${name}' already exists`, 9);
  const uid = o.u || o.uid; if (uid != null && Object.values(c.s.users).some(u => u.uid === +uid) && !o.o) throw err(`UID ${uid} is not unique`, 4);
  const grp = o.g || o.gid; if (grp && !c.s.groups[grp] && !Object.values(c.s.groups).some(g => String(g.gid) === grp)) throw err(`group '${grp}' does not exist`, 6);
  const sup = o.G || o.groups ? String(o.G || o.groups).split(',').filter(Boolean) : []; for (const g of sup) if (!c.s.groups[g]) throw err(`group '${g}' does not exist`, 6);
  if (!grp && c.s.groups[name]) throw err(`group ${name} exists - if you want to add this user to that group, use -g.`, 9);
  const grpName = grp ? (c.s.groups[grp] ? grp : Object.keys(c.s.groups).find(k => String(c.s.groups[k].gid) === grp)) : null;
  addUser(c.s, name, { uid: uid != null ? +uid : (o.r || o.system ? 990 - Object.keys(c.s.users).length : null), group: grpName, groups: sup, shell: o.s || o.shell, home: o.d || o.home || o['home-dir'], gecos: o.c || o.comment, mkhome: !(o.M || o['no-create-home'] || o.r || o.system) });
  if (o.e) c.s.users[name].expire = Math.floor(Date.parse(o.e) / 86400000);
};
CMD.adduser = CMD.useradd;
CMD.usermod = c => {
  rootOnly(c);
  const { o, rest } = getopt(c.a, 'aG:g:s:u:c:d:l:mLUe:', { append: 0, groups: 1, shell: 1, uid: 1, comment: 1, home: 1, lock: 0, unlock: 0, expiredate: 1, login: 1, 'move-home': 0 });
  const name = rest[0]; const U = c.s.users[name]; if (!U) throw err(`user '${name}' does not exist`, 6);
  if (o.G || o.groups) { const gs = String(o.G || o.groups).split(',').filter(Boolean); for (const g of gs) if (!c.s.groups[g]) throw err(`group '${g}' does not exist`, 6); U.groups = (o.a || o.append) ? [...new Set([...U.groups, ...gs])] : gs; }
  else if (o.a || o.append) throw err('-a flag is ONLY allowed with the -G flag', 2);
  if (o.g) { if (!c.s.groups[o.g]) throw err(`group '${o.g}' does not exist`, 6); U.gid = c.s.groups[o.g].gid; }
  if (o.s || o.shell) U.shell = o.s || o.shell;
  if (o.u || o.uid) { const nu = +(o.u || o.uid); if (Object.entries(c.s.users).some(([k, u]) => u.uid === nu && k !== name)) throw err(`UID '${nu}' already exists`, 4); U.uid = nu; }
  if (o.c != null || o.comment != null) U.gecos = o.c != null ? o.c : o.comment;
  if (o.d || o.home) { const nh = o.d || o.home; if (o.m || o['move-home']) { const oh = U.home; if (get(c.s, oh)) { for (const k of Object.keys(c.s.fs)) if (k === oh || k.startsWith(oh + '/')) { const i = c.s.fs[k]; delete c.s.fs[k]; c.s.fs[nh + k.slice(oh.length)] = i; } } } U.home = nh; }
  if (o.L || o.lock) U.locked = true; if (o.U || o.unlock) U.locked = false;
  if (o.e || o.expiredate) { const v = o.e || o.expiredate; U.expire = v === '' || v === '-1' ? null : Math.floor(Date.parse(v) / 86400000); }
  if (o.l || o.login) { c.s.users[o.l || o.login] = U; delete c.s.users[name]; }
};
CMD.userdel = c => {
  rootOnly(c); const { o, rest } = getopt(c.a, 'rf', { remove: 0, force: 0 }); const name = rest[0]; const U = c.s.users[name]; if (!U) throw err(`user '${name}' does not exist`, 6);
  if (name === 'root') throw err('cannot remove the root account (simulator safety)');
  if (c.s.procs.some(p => p.u === name) && !o.f) throw err(`user ${name} is currently used by process ${c.s.procs.find(p => p.u === name).pid}`, 8);
  if (o.r || o.remove) { if (get(c.s, U.home)) rmPath(c.s, real(c.s, U.home)); }
  const pg = primaryGroup(c.s, name); delete c.s.users[name]; delete c.s.cron[name];
  if (pg === name && c.s.groups[pg] && !Object.values(c.s.users).some(u => u.gid === c.s.groups[pg].gid)) delete c.s.groups[pg];
};
CMD.groupadd = c => { rootOnly(c); const { o, rest } = getopt(c.a, 'g:rf', { gid: 1, system: 0 }); const g = rest[0]; if (!g) throw err('Usage: groupadd [options] GROUP', 2); if (c.s.groups[g]) { if (o.f) return 0; throw err(`group '${g}' already exists`, 9); } let gid = o.g || o.gid; if (gid != null) { if (Object.values(c.s.groups).some(x => x.gid === +gid)) throw err(`GID '${gid}' already exists`, 4); gid = +gid; } else gid = (o.r || o.system) ? 980 - Object.keys(c.s.groups).length : Math.max(1000, ...Object.values(c.s.groups).filter(x => x.gid >= 1000 && x.gid < 60000).map(x => x.gid + 1)); c.s.groups[g] = { gid }; };
CMD.groupdel = c => { rootOnly(c); const g = c.a[0]; if (!c.s.groups[g]) throw err(`group '${g}' does not exist`, 6); if (Object.values(c.s.users).some(u => u.gid === c.s.groups[g].gid)) throw err(`cannot remove the primary group of user '${Object.keys(c.s.users).find(k => c.s.users[k].gid === c.s.groups[g].gid)}'`, 8); delete c.s.groups[g]; for (const u of Object.values(c.s.users)) u.groups = u.groups.filter(x => x !== g); };
CMD.groupmod = c => { rootOnly(c); const { o, rest } = getopt(c.a, 'n:g:'); const g = rest[0]; if (!c.s.groups[g]) throw err(`group '${g}' does not exist`, 6); if (o.g) c.s.groups[g].gid = +o.g; if (o.n) { c.s.groups[o.n] = c.s.groups[g]; delete c.s.groups[g]; for (const u of Object.values(c.s.users)) u.groups = u.groups.map(x => x === g ? o.n : x); } };
CMD.gpasswd = c => { rootOnly(c); const { o, rest } = getopt(c.a, 'a:d:M:'); const g = rest[0]; if (!c.s.groups[g]) throw err(`group '${g}' does not exist in /etc/group`, 3); if (o.a) { const u = c.s.users[o.a]; if (!u) throw err(`user '${o.a}' does not exist`); if (!u.groups.includes(g)) u.groups.push(g); c.line(`Adding user ${o.a} to group ${g}`); } if (o.d) { const u = c.s.users[o.d]; if (!u || !u.groups.includes(g)) throw err(`user '${o.d}' is not a member of '${g}'`, 3); u.groups = u.groups.filter(x => x !== g); c.line(`Removing user ${o.d} from group ${g}`); } if (o.M != null) { const ms = String(o.M).split(',').filter(Boolean); for (const [n, u] of Object.entries(c.s.users)) { u.groups = u.groups.filter(x => x !== g); if (ms.includes(n)) u.groups.push(g); } } };
CMD.newgrp = () => 0;
function pwQuality(pw) { if (pw.length < 8) return 'BAD PASSWORD: The password is shorter than 8 characters'; if (/^[a-z]+$/.test(pw) && pw.length < 12) return 'BAD PASSWORD: The password fails the dictionary check - it is based on a dictionary word'; return null; }
CMD.passwd = c => {
  const { o, rest } = getopt(c.a, 'lude:x:n:w:Si:', { stdin: 0, status: 0 }); const name = rest[0] || c.env.user; const U = c.s.users[name];
  if (!U) throw err(`user '${name}' does not exist`); if (name !== c.env.user && c.env.user !== 'root') throw err('Only root can specify a user name.');
  if (o.l) { U.locked = true; return { o: `Locking password for user ${name}.\npasswd: Success\n` }; }
  if (o.u) { U.locked = false; return { o: `Unlocking password for user ${name}.\npasswd: Success\n` }; }
  if (o.e) { U.lastchg = 0; return { o: `Expiring password for user ${name}.\npasswd: Success\n` }; }
  if (o.d) { U.pw = ''; return { o: `Removing password for user ${name}.\npasswd: Success\n` }; }
  if (o.S || o.status) return { o: `${name} ${U.locked ? 'LK' : U.pw ? 'PS' : 'NP'} 2026-12-02 ${U.min} ${U.max} ${U.warn} -1 (${U.pw ? 'Password set, SHA512 crypt.' : 'Password not set.'})\n` };
  if (o.x || o.n || o.w) { if (o.x) U.max = +o.x; if (o.n) U.min = +o.n; if (o.w) U.warn = +o.w; return { o: `Adjusting aging data for user ${name}.\npasswd: Success\n` }; }
  if (o.stdin) { const pw = (c.in || '').split('\n')[0]; if (!pw) throw err('Authentication token manipulation error'); U.pw = phash(pw); U.lastchg = today(c.s); return { o: `Changing password for user ${name}.\npasswd: all authentication tokens updated successfully.\n` }; }
  const head = `Changing password for user ${name}.\n`;
  return { o: head, ask: { q: 'New password: ', secret: true }, k: (p1) => ({ o: (pwQuality(p1) || '') + (pwQuality(p1) ? '\n' : ''), ask: { q: 'Retype new password: ', secret: true }, k: (p2) => { if (p1 !== p2) return { e: 'Sorry, passwords do not match.\npasswd: Authentication token manipulation error\n', code: 10 }; U.pw = phash(p1); U.lastchg = today(c.s); return { o: 'passwd: all authentication tokens updated successfully.\n' }; } }) };
};
CMD.chpasswd = c => { rootOnly(c); for (const l of (c.in || '').split('\n').filter(Boolean)) { const i = l.indexOf(':'); const u = l.slice(0, i); if (!c.s.users[u]) { c.err(`chpasswd: (user ${u}) pam_chauthtok() failed, error:\nAuthentication token manipulation error\n`); return 1; } c.s.users[u].pw = phash(l.slice(i + 1)); c.s.users[u].lastchg = today(c.s); } };
CMD.chage = c => {
  const { o, rest } = getopt(c.a, 'm:M:W:I:E:d:l', { mindays: 1, maxdays: 1, warndays: 1, inactive: 1, expiredate: 1, lastday: 1, list: 0 });
  const name = rest[0]; const U = c.s.users[name]; if (!U) throw err(`user '${name}' does not exist in /etc/passwd`, 1);
  const fd = d => d == null || d < 0 ? 'never' : (() => { const x = new Date(d * 86400000); return `${MON[x.getUTCMonth()]} ${p2(x.getUTCDate())}, ${x.getUTCFullYear()}`; })();
  if (o.l || o.list) { c.out(`Last password change\t\t\t\t\t: ${U.lastchg === 0 ? 'password must be changed' : fd(U.lastchg)}\nPassword expires\t\t\t\t\t: ${U.lastchg === 0 ? 'password must be changed' : U.max >= 99999 ? 'never' : fd(U.lastchg + U.max)}\nPassword inactive\t\t\t\t\t: ${U.inact == null ? 'never' : fd(U.lastchg + U.max + U.inact)}\nAccount expires\t\t\t\t\t\t: ${fd(U.expire)}\nMinimum number of days between password change\t\t: ${U.min}\nMaximum number of days between password change\t\t: ${U.max}\nNumber of days of warning before password expires\t: ${U.warn}\n`); return; }
  rootOnly(c);
  if (Object.keys(o).length === 0) return { o: `Changing the aging information for ${name}\n(interactive mode is not simulated — use chage -M/-m/-W/-E/-d)\n`, code: 1 };
  const v = k => o[k[0]] != null ? o[k[0]] : o[k[1]];
  if (v(['m', 'mindays']) != null) U.min = +v(['m', 'mindays']); if (v(['M', 'maxdays']) != null) U.max = +v(['M', 'maxdays']); if (v(['W', 'warndays']) != null) U.warn = +v(['W', 'warndays']); if (v(['I', 'inactive']) != null) U.inact = +v(['I', 'inactive']);
  if (v(['E', 'expiredate']) != null) { const e = v(['E', 'expiredate']); U.expire = e === '-1' ? null : /^\d+$/.test(e) ? +e : Math.floor(Date.parse(e) / 86400000); }
  if (v(['d', 'lastday']) != null) { const d = v(['d', 'lastday']); U.lastchg = /^\d+$/.test(d) ? +d : Math.floor(Date.parse(d) / 86400000); }
};
CMD.getent = c => { const [db, key] = c.a; let t = db === 'passwd' ? passwdText(c.s) : db === 'group' ? groupText(c.s) : db === 'shadow' ? shadowText(c.s) : null; if (db === 'hosts') { const r = resolveHost(c.s, key); if (!r) return 2; return c.line(`${r.padEnd(15)} ${key}`); } if (t == null) throw err(`Unknown database: ${db}`); const l = linesOf(t).filter(x => !key || x.split(':')[0] === key); if (!l.length) return 2; c.out(l.join('\n') + '\n'); };
CMD.who = c => { if (c.a.includes('-r')) return c.line(`         run-level ${RUNLEVEL[c.s.curTarget || c.s.defTarget] || '?'}  2026-12-02 08:59`); c.line(`root     pts/0        2026-12-02 09:00 (172.25.250.9)`); }; CMD.w = c => { c.line(' 09:12:01 up 12 min,  1 user,  load average: 0.00, 0.02, 0.01'); c.line('USER     TTY        LOGIN@   IDLE   JCPU   PCPU  WHAT'); c.line('root     pts/0     09:00    0.00s  0.04s  0.00s w'); };
CMD.last = c => { c.line('root     pts/0        172.25.250.9     Wed Dec  2 09:00   still logged in'); c.line('reboot   system boot  ' + KVER + ' Wed Dec  2 08:59   still running'); };
CMD.lastlog = CMD.last;
function loginAs(c, user, login, banner) {
  const U = c.s.users[user];
  if (/nologin|false/.test(U.shell)) return { o: 'This account is currently not available.\n', code: 1 };
  c.env.stack.push({ user: c.env.user, cwd: c.env.cwd, umask: c.env.umask, home: c.env.home, vars: Object.assign({}, c.env.vars), uid: c.env.uid });
  c.env.user = user; c.env.home = U.home; c.env.uid = U.uid; c.env.vars = {};
  if (login) { c.env.cwd = get(c.s, U.home) ? U.home : '/'; c.env.umask = 0o022; for (const f of ['/etc/bashrc', U.home + '/.bash_profile', U.home + '/.bashrc', U.home + '/.profile']) { const t = tryRead(c.s, f); if (t) { const m = [...t.matchAll(/^\s*umask\s+([0-7]{3,4})\s*$/gm)]; if (m.length) c.env.umask = parseInt(m[m.length - 1][1], 8); } } }
  return { o: banner || '', code: 0 };
}
CMD.su = c => {
  let a = c.a.slice(); let login = false; let cmd = null;
  a = a.filter(x => { if (x === '-' || x === '-l' || x === '--login') { login = true; return false; } return true; });
  const ci = a.indexOf('-c'); if (ci >= 0) { cmd = a[ci + 1]; a.splice(ci, 2); }
  const user = a[0] || 'root'; if (!c.s.users[user]) throw err(`user ${user} does not exist or the user entry does not contain all the required fields`);
  const go = () => { if (cmd) { const sv = { user: c.env.user, cwd: c.env.cwd, home: c.env.home, umask: c.env.umask, uid: c.env.uid }; const r0 = loginAs(c, user, login); if (r0.code) return r0; const io = { out: [], heredocs: [] }; let r; try { r = execText(c.s, c.env, cmd, io); } finally { const st = c.env.stack.pop(); Object.assign(c.env, st); } return { o: io.out.filter(x => x.t === 'o').map(x => x.s).join(''), e: io.out.filter(x => x.t === 'e').map(x => x.s).join(''), code: r.code }; } return loginAs(c, user, login); };
  if (c.env.user === 'root') return go();
  const U = c.s.users[user];
  return { ask: { q: 'Password: ', secret: true }, k: (pw) => { if (!U.pw || U.locked || phash(pw) !== U.pw || (c.s.shadowBad && c.s.se.mode === 'enforcing')) return { e: 'su: Authentication failure\n' + (c.s.shadowBad && phash(pw) === U.pw ? '(SELinux blocks reading /etc/shadow: it is mislabeled — relabel it)\n' : ''), code: 1 }; return go(); } };
};
function sudoersFiles(s) { const out = [['/etc/sudoers', tryRead(s, '/etc/sudoers') || '']]; const d = get(s, '/etc/sudoers.d'); if (d) for (const f of children(s, '/etc/sudoers.d')) { if (f.includes('.') || f.endsWith('~')) continue; const n = get(s, '/etc/sudoers.d/' + f); if (n && n.t === 'f') out.push(['/etc/sudoers.d/' + f, n.c || '']); } return out; }
function sudoersParse(s) {
  const rules = []; const errors = [];
  for (const [f, t] of sudoersFiles(s)) t.split('\n').forEach((l, i) => {
    const x = l.replace(/\s+$/, ''); if (!x.trim() || /^\s*#(?!include)/.test(x) || /^\s*[#@]include/.test(x) || /^\s*Defaults/.test(x) || /^\s*(Cmnd|User|Host|Runas)_Alias/.test(x)) return;
    const m = x.trim().match(/^(%?[\w.-]+)\s+(ALL|[\w.-]+)\s*=\s*(\(([^)]*)\))?\s*((?:NOPASSWD|PASSWD|SETENV|NOEXEC)\s*:\s*)*(.+)$/);
    if (!m) { errors.push(`${f}:${i + 1}:${x.length}: syntax error\n${x}\n${' '.repeat(Math.max(0, x.length - 1))}^`); return; }
    rules.push({ who: m[1], host: m[2], runas: m[4] || 'root', nopasswd: /NOPASSWD/.test(x), cmds: m[6].trim(), file: f, line: i + 1 });
  });
  return { rules, errors };
}
function sudoRule(s, user) {
  const { rules, errors } = sudoersParse(s); if (errors.length) return { broken: true, errors };
  if (user === 'root') return { allowed: true, nopasswd: true };
  const gs = userGroups(s, user); let best = null;
  for (const r of rules) { const hit = r.who[0] === '%' ? gs.includes(r.who.slice(1)) : r.who === user; if (hit && /\bALL\b/.test(r.cmds)) { if (!best || (r.nopasswd && !best.nopasswd)) best = r; } }
  return best ? { allowed: true, nopasswd: best.nopasswd, rule: best } : { allowed: false };
}
CMD.sudo = c => {
  let a = c.a.slice(); const flags = []; while (a[0] && a[0][0] === '-') { const f = a.shift(); flags.push(f); if (f === '-u') flags.push(a.shift()); }
  const user = c.env.user; const r = sudoRule(c.s, user);
  if (r.broken) return { e: r.errors.map(e => '>>> ' + e.split('\n')[0] + ' <<<\n').join('') + 'sudo: no valid sudoers sources found, quitting\n', code: 1 };
  if (flags.includes('-l')) { if (!r.allowed) return { e: `Sorry, user ${user} may not run sudo on ${shortHost(c.s)}.\n`, code: 1 }; return { o: `User ${user} may run the following commands on ${shortHost(c.s)}:\n    (${r.rule ? r.rule.runas : 'ALL'}) ${r.nopasswd ? 'NOPASSWD: ' : ''}ALL\n` }; }
  if (flags.includes('-k')) return 0;
  if (!r.allowed) return { e: `${user} is not in the sudoers file.\n`, code: 1 };
  const go = () => {
    if (flags.includes('-i') || flags.includes('-s') || (!a.length && !flags.length)) return loginAs(c, 'root', true);
    const target = flags.includes('-u') ? flags[flags.indexOf('-u') + 1] : 'root';
    const sv = { user: c.env.user, home: c.env.home, uid: c.env.uid };
    c.env.user = target; c.env.uid = c.s.users[target].uid; c.env.home = c.s.users[target].home;
    try { return runCmd(c.s, c.env, a, c.in, c.io); } finally { Object.assign(c.env, sv); }
  };
  if (r.nopasswd || user === 'root' || c.s.sudoCache === user) return go();
  const U = c.s.users[user];
  return { ask: { q: `[sudo] password for ${user}: `, secret: true }, k: pw => { if (!U.pw || phash(pw) !== U.pw) return { e: 'Sorry, try again.\nsudo: 1 incorrect password attempt\n', code: 1 }; c.s.sudoCache = user; return go(); } };
};
CMD.visudo = c => {
  rootOnly(c); const { o, rest } = getopt(c.a, 'cf:q'); const f = o.f ? P(c, o.f) : '/etc/sudoers';
  if (o.c) { const { errors } = sudoersParse(c.s); const files = sudoersFiles(c.s); if (o.f) { const t = tryRead(c.s, f); if (t == null) throw err(`${f}: No such file or directory`); } if (errors.length) { c.err(errors.map(e => e.split('\n')[0]).join('\n') + '\n'); for (const [fn] of files) if (!errors.some(e => e.startsWith(fn + ':'))) c.line(`${fn}: parsed OK`); return 1; } for (const [fn] of files) c.line(`${fn}: parsed OK`); return 0; }
  return { edit: { path: f, content: tryRead(c.s, f) || '', kind: 'sudoers' } };
};
// ---------- SSH ----------
function isLocalHost(s, h) { const hs = ['localhost', '127.0.0.1', '::1', curHostname(s), shortHost(s), ...activeIPs(s)]; if (hs.includes(h)) return true; const ip = resolveHost(s, h); return !!ip && (/^127\./.test(ip) || activeIPs(s).includes(ip)); }
CMD['ssh-keygen'] = c => {
  const { o } = getopt(c.a, 't:b:N:f:C:qyl', {}); const type = (o.t || 'ed25519').toLowerCase(); if (!['rsa', 'ed25519', 'ecdsa'].includes(type)) throw err(`unknown key type ${o.t}`);
  const home = c.env.home; const def = `${home}/.ssh/id_${type}`;
  const make = (file, pass) => {
    let msg = ''; const fp = P(c, file); if (!get(c.s, dirname(fp))) { if (dirname(fp) === home + '/.ssh') { create(c.s, c.env, dirname(fp), 'd', { mode: 0o700, ctx: 'ssh_home_t' }); msg += `Created directory '${dirname(fp)}'.\n`; } else return { e: `Saving key "${file}" failed: No such file or directory\n`, code: 1 }; }
    const body = type === 'ed25519' ? 'AAAAC3NzaC1lZDI1NTE5AAAAI' + rhex(40) : type === 'rsa' ? 'AAAAB3NzaC1yc2EAAAADAQABAAABgQ' + rhex(60) : 'AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAA' + rhex(40);
    const kt = type === 'ed25519' ? 'ssh-ed25519' : type === 'rsa' ? 'ssh-rsa' : 'ecdsa-sha2-nistp256';
    rmPath(c.s, real(c.s, fp)); rmPath(c.s, real(c.s, fp) + '.pub');
    const priv = create(c.s, c.env, fp, 'f', { c: `-----BEGIN OPENSSH PRIVATE KEY-----\n${rhex(64)}\n-----END OPENSSH PRIVATE KEY-----\n`, mode: 0o600 });
    const pub = create(c.s, c.env, fp + '.pub', 'f', { c: `${kt} ${body} ${o.C || c.env.user + '@' + curHostname(c.s)}\n`, mode: 0o644 });
    priv.mode = 0o600; pub.mode = 0o644; priv.pass = !!pass;
    return { o: msg + `Your identification has been saved in ${file}\nYour public key has been saved in ${file}.pub\nThe key fingerprint is:\nSHA256:${rhex(43)} ${c.env.user}@${curHostname(c.s)}\n`, code: 0 };
  };
  const withPass = (file) => { if (o.N != null) return make(file, o.N); return { ask: { q: 'Enter passphrase for "' + file + '" (empty for no passphrase): ', secret: true }, k: p1 => ({ ask: { q: 'Enter same passphrase again: ', secret: true }, k: p2 => p1 !== p2 ? { e: 'Passphrases do not match.  Try again.\n', code: 1 } : make(file, p1) }) }; };
  const withOverwrite = (file) => { if (get(c.s, P(c, file))) return { ask: { q: `${file} already exists.\nOverwrite (y/n)? `, secret: false }, k: a => /^y/i.test(a) ? withPass(file) : { code: 1 } }; return withPass(file); };
  const head = `Generating public/private ${type} key pair.\n`;
  const first = o.f ? withOverwrite(o.f) : { ask: { q: `Enter file in which to save the key (${def}): ` }, k: f => withOverwrite(f.trim() || def) };
  return Object.assign(first, { o: head + (first.o || '') });
};
function addAuthorizedKey(s, user, key) {
  const U = s.users[user]; const dir = U.home + '/.ssh', f = dir + '/authorized_keys';
  if (!get(s, dir)) create(s, null, dir, 'd', { mode: 0o700, u: user, g: primaryGroup(s, user), ctx: 'ssh_home_t' });
  const n = get(s, f); if (n && (n.c || '').includes(key.trim())) return false;
  if (!n) create(s, null, f, 'f', { mode: 0o600, u: user, g: primaryGroup(s, user), ctx: 'ssh_home_t', c: '' });
  get(s, f).c += key.trim() + '\n'; return true;
}
function userPubKeys(s, user) { const U = s.users[user]; const d = U.home + '/.ssh'; if (!get(s, d)) return []; return children(s, d).filter(f => f.endsWith('.pub')).map(f => (tryRead(s, d + '/' + f) || '').trim()).filter(Boolean); }
function sshKeyAuth(s, from, to) { const U = s.users[to]; if (!U) return false; const ak = get(s, U.home + '/.ssh/authorized_keys'); if (!ak) return false; const keys = userPubKeys(s, from); const dir = get(s, U.home + '/.ssh'); const home = get(s, U.home); const strict = !(dir.mode & 0o022) && !(ak.mode & 0o022) && !(home && home.mode & 0o022) && ak.u === to; return strict && keys.some(k => (ak.c || '').includes(k.split(' ').slice(0, 2).join(' '))); }
function parseUH(c, spec) { const m = spec.match(/^(?:([^@]+)@)?(.+)$/); return { user: m[1] || c.env.user, host: m[2] }; }
CMD['ssh-copy-id'] = c => {
  const { o, rest } = getopt(c.a, 'i:fnp:o:'); if (!rest[0]) throw err('Usage: /usr/bin/ssh-copy-id [-h|-?|-f|-n|-s|-x] [-i [identity_file]] [-p port] [-F alternative ssh_config file] [-t target_path] [[-o <ssh -o options>] ...] [user@]hostname', 1);
  const { user, host } = parseUH(c, rest[0]);
  const pubF = o.i ? (o.i.endsWith('.pub') ? P(c, o.i) : P(c, o.i) + '.pub') : null; const keys = pubF ? [tryRead(c.s, pubF)].filter(Boolean) : userPubKeys(c.s, c.env.user);
  if (!keys.length) throw err(`ERROR: No identities found`);
  c.err(`/usr/bin/ssh-copy-id: INFO: Source of key(s) to be installed: "${pubF || c.env.home + '/.ssh/id_*.pub'}"\n`);
  if (!isLocalHost(c.s, host)) return { e: c.e + (DNS[host] ? `ssh: connect to host ${host} port 22: No route to host (only this VM is simulated)\n` : `ssh: Could not resolve hostname ${host}: Name or service not known\n`), code: 1 };
  if (!c.s.svc.sshd || !c.s.svc.sshd.act) return { e: c.e + `ssh: connect to host ${host} port 22: Connection refused\n`, code: 1 };
  if (!c.s.users[user]) return { e: c.e + `${user}@${host}: Permission denied (publickey,gssapi-keyex,gssapi-with-mic,password).\n`, code: 1 };
  const finish = () => { let added = 0; for (const k of keys) if (addAuthorizedKey(c.s, user, k)) added++; if (!added) return { o: '', e: c.e + `/usr/bin/ssh-copy-id: WARNING: All keys were skipped because they already exist on the remote system.\n`, code: 0 }; return { e: c.e, o: `\nNumber of key(s) added: ${added}\n\nNow try logging into the machine, with:   "ssh '${user}@${host}'"\nand check to make sure that only the key(s) you wanted were added.\n` }; };
  const T = c.s.users[user];
  if (sshKeyAuth(c.s, c.env.user, user)) return finish();
  if (user === 'root' && !/^\s*PermitRootLogin\s+yes/m.test(tryRead(c.s, '/etc/ssh/sshd_config') + (tryRead(c.s, '/etc/ssh/sshd_config.d/01-permitrootlogin.conf') || ''))) return { ask: { q: `${user}@${host}'s password: `, secret: true }, k: pw => phash(pw) === T.pw && c.env.user === 'root' ? finish() : { e: `Permission denied, please try again.\n(RHEL 10 default: PermitRootLogin prohibit-password — root cannot log in with a password over SSH.${c.env.user === 'root' ? '' : ' Tip: as root you could append the key to /root/.ssh/authorized_keys directly.'})\n`, code: 1 } };
  return { ask: { q: `${user}@${host}'s password: `, secret: true }, k: pw => T.pw && phash(pw) === T.pw ? finish() : { e: `Permission denied, please try again.\n`, code: 1 } };
};
CMD.ssh = c => {
  const { rest } = getopt(c.a, 'i:p:o:l:tvqX'); if (!rest[0]) throw err('usage: ssh [-46AaCfGgKkMNnqsTtVvXxYy] destination [command [argument ...]]', 255);
  const { user, host } = parseUH(c, rest[0]); const cmd = rest.slice(1);
  if (!isLocalHost(c.s, host)) return { e: DNS[host] ? `ssh: connect to host ${host} port 22: No route to host (only this VM is simulated)\n` : `ssh: Could not resolve hostname ${host}: Name or service not known\n`, code: 255 };
  if (!c.s.svc.sshd || !c.s.svc.sshd.act) return { e: `ssh: connect to host ${host} port 22: Connection refused\n`, code: 255 };
  const U = c.s.users[user]; if (!U) return { e: `${user}@${host}: Permission denied (publickey,gssapi-keyex,gssapi-with-mic,password).\n`, code: 255 };
  const go = () => { if (cmd.length) { const r0 = loginAs(c, user, true); if (r0.code) return r0; const io = { out: [], heredocs: [] }; let r; try { r = execText(c.s, c.env, cmd.join(' '), io); } finally { Object.assign(c.env, c.env.stack.pop()); } return { o: io.out.filter(x => x.t === 'o').map(x => x.s).join(''), e: io.out.filter(x => x.t === 'e').map(x => x.s).join(''), code: r.code }; } return loginAs(c, user, true, `Last login: Wed Dec  2 09:00:12 2026 from 172.25.250.9\n(ssh session as ${user} — type 'exit' to return)\n`); };
  if (sshKeyAuth(c.s, c.env.user, user)) return go();
  if (user === 'root') return { ask: { q: `${user}@${host}'s password: `, secret: true }, k: () => ({ e: `Permission denied, please try again.\n(RHEL 10 default PermitRootLogin prohibit-password: root needs key-based login)\n`, code: 255 }) };
  return { ask: { q: `${user}@${host}'s password: `, secret: true }, k: pw => U.pw && phash(pw) === U.pw && !U.locked ? go() : { e: 'Permission denied, please try again.\n', code: 255 } };
};
CMD.scp = c => {
  const { rest } = getopt(c.a, 'rpqP:i:'); if (rest.length < 2) throw err('usage: scp [-346ABCOpqRrsTv] source ... target', 1);
  const map = x => { const m = x.match(/^(?:([^@:/]+)@)?([^:/]+):(.*)$/); if (!m) return { local: true, path: x }; return { user: m[1] || c.env.user, host: m[2], path: m[3] || '.' }; };
  const src = map(rest[0]), dst = map(rest[1]);
  for (const e of [src, dst]) if (!e.local && !isLocalHost(c.s, e.host)) return { e: `ssh: Could not resolve hostname ${e.host}: Name or service not known (only this VM is simulated)\nscp: Connection closed\n`, code: 1 };
  const remote = !src.local ? src : dst; const ru = c.s.users[remote.user]; if (!ru) return { e: 'Permission denied\n', code: 1 };
  const doCopy = () => { const sp = src.local ? P(c, src.path) : (src.path[0] === '/' ? src.path : ru.home + '/' + src.path); let dp = dst.local ? P(c, dst.path) : (dst.path[0] === '/' ? dst.path : ru.home + '/' + dst.path); if (!get(c.s, sp)) return { e: `scp: ${src.path}: No such file or directory\n`, code: 1 }; const dn = get(c.s, dp); if (dn && dn.t === 'd') dp = jp(dp, basename(sp)); const sv = c.env.user; c.env.user = dst.local ? sv : remote.user; try { copyTree(c.s, c.env, real(c.s, sp), dp, false); } finally { c.env.user = sv; } return { o: `${basename(sp).padEnd(40)} 100%  ${fsize(get(c.s, dp))}     1.2MB/s   00:00\n` }; };
  if (sshKeyAuth(c.s, c.env.user, remote.user)) return doCopy();
  if (remote.user === 'root') return { e: `${remote.user}@${remote.host}: Permission denied (publickey,gssapi-keyex,gssapi-with-mic).\n`, code: 1 };
  return { ask: { q: `${remote.user}@${remote.host}'s password: `, secret: true }, k: pw => ru.pw && phash(pw) === ru.pw ? doCopy() : { e: 'Permission denied, please try again.\n', code: 1 } };
};
CMD.sftp = c => ({ o: '(sftp interactive mode is not simulated — use scp)\n', code: 1 });
CMD.rsync = c => { const r = c.a.filter(x => x[0] !== '-'); if (r.length < 2) throw err('usage: rsync [OPTION]... SRC [SRC]... DEST'); if (r.some(x => /:/.test(x))) return CMD.scp(Object.assign(c, { a: r })); return CMD.cp(Object.assign(c, { a: ['-a', ...r] })); };
