// ===================== SECOND HOST: serverb (ssh, ssh-copy-id, scp, rsync between machines) =====================
// The machine the terminal starts on is "servera". serverb is a second, complete simulated machine
// stored in s.peers.serverb and created the first time it is needed. While you are logged in to it
// over ssh, s.conn === 'serverb' and every command, prompt, editor save and Tab completion goes to it.
const PEERS = { serverb: { fqdn: 'serverb.lab.example.com', ip: '172.25.250.11' } };
const SERVERA_IP = '172.25.250.99';
DNS['serverb.lab.example.com'] = PEERS.serverb.ip; DNS['servera.lab.example.com'] = SERVERA_IP;

function newPeer(name) {
  const d = PEERS[name]; const p = newMachine();
  writeFile(p, null, '/etc/hostname', d.fqdn + '\n'); p.dhcpIP = d.ip; p.peerName = name;
  writeFile(p, null, '/etc/motd', `Welcome to ${d.fqdn}\n`);
  return p;
}
function ensurePeer(s, name) { if (!s.peers) s.peers = {}; return s.peers[name] || (s.peers[name] = newPeer(name)); }
function peerOf(s) { return (s && s.conn && s.peers && s.peers[s.conn]) || null; }
function termOf(s) { return peerOf(s) || s; }
// Which peer (if any) does this host name / address point at, as seen from machine s?
function peerName(s, host) {
  if (s.peerName) return null; const ip = resolveHost(s, host);
  for (const n in PEERS) if (host === n || host === PEERS[n].fqdn || (ip && ip === PEERS[n].ip)) return n;
  return null;
}
function isHomeFromPeer(s, host) { if (!s.peerName) return false; const ip = resolveHost(s, host); return host === 'servera' || /^servera\./.test(host) || ip === SERVERA_IP; }
const BACK_HOME = h => `(You are on serverb, connected from servera. Type 'exit' to go back instead of opening a connection to ${h}.)\n`;
function fwAllowsSsh(p) { return !p.fw.running || p.fw.rt.services.includes('ssh') || p.fw.rt.ports.includes('22/tcp'); }
function sshGate(s, host, pn) {
  if (!s.nm.active.enp1s0) return `ssh: connect to host ${host} port 22: Network is unreachable\n`;
  const p = ensurePeer(s, pn);
  if (!p.nm.active.enp1s0) return `ssh: connect to host ${host} port 22: No route to host\n`;
  if (!p.svc.sshd || !p.svc.sshd.act) return `ssh: connect to host ${host} port 22: Connection refused\n`;
  if (!fwAllowsSsh(p)) return `ssh: connect to host ${host} port 22: No route to host\n`;
  return null;
}
// Key-based authentication from user `from` on machine src to user `to` on machine dst.
function keyAuthX(src, from, dst, to) {
  const U = dst.users[to]; if (!U || !src.users[from]) return false;
  const ak = get(dst, U.home + '/.ssh/authorized_keys'); if (!ak) return false;
  const dir = get(dst, U.home + '/.ssh'); const home = get(dst, U.home);
  const strict = !!dir && !(dir.mode & 0o022) && !(ak.mode & 0o022) && !(home && home.mode & 0o022) && ak.u === to;
  return strict && userPubKeys(src, from).some(k => (ak.c || '').includes(k.split(' ').slice(0, 2).join(' ')));
}
function permitRootPw(p) {
  let t = tryRead(p, '/etc/ssh/sshd_config') || ''; const d = get(p, '/etc/ssh/sshd_config.d');
  if (d && d.t === 'd') for (const f of children(p, '/etc/ssh/sshd_config.d')) if (f.endsWith('.conf')) t += '\n' + (tryRead(p, '/etc/ssh/sshd_config.d/' + f) || '');
  const m = t.match(/^\s*PermitRootLogin\s+(\S+)/m); return !!m && m[1] === 'yes';
}
function shellFor(p, user) { const U = p.users[user]; return { user, cwd: get(p, U.home) ? U.home : '/', home: U.home, uid: U.uid, umask: 0o022, vars: {}, stack: [], last: 0 }; }
function execOn(p, user, text) {
  const env = shellFor(p, user); const io = { out: [], heredocs: [] }; let code = 0;
  try { const r = execText(p, env, text, io); code = (r && r.code) || 0; }
  catch (x) { if (x instanceof ExitSig) code = x.code || 0; else if (x instanceof ShErr) { io.out.push({ t: 'e', s: 'bash: ' + x.message + '\n' }); code = x.code || 2; } else throw x; }
  return { o: io.out.filter(x => x.t === 'o').map(x => x.s).join(''), e: io.out.filter(x => x.t === 'e').map(x => x.s).join(''), code };
}
const FAKE_HOSTKEY = 'AAAAC3NzaC1lZDI1NTE5AAAAIGq3wL9cXk8YbqN2kTzR0d7vPpQ1sV4mJfH6eUa2Bc9x';
// First connection to a host asks to confirm its key, then remembers it in ~/.ssh/known_hosts.
function knownHost(c, host, ip, opts, next) {
  const dir = c.env.home + '/.ssh', kh = dir + '/known_hosts';
  const names = l => (l.trim().split(/\s+/)[0] || '').split(',');
  if ((tryRead(c.s, kh) || '').split('\n').some(l => names(l).includes(host) || names(l).includes(ip))) return next();
  const add = () => { try { if (!get(c.s, dir)) create(c.s, c.env, dir, 'd', { mode: 0o700, ctx: 'ssh_home_t' }); writeFile(c.s, c.env, kh, `${host === ip ? ip : host + ',' + ip} ssh-ed25519 ${FAKE_HOSTKEY}\n`, true); const n = get(c.s, kh); if (n && n.mode & 0o077) n.mode = 0o644; } catch (e) { /* home not writable: the real client only warns */ } };
  const warn = `Warning: Permanently added '${host}' (ED25519) to the list of known hosts.\n`;
  const withWarn = r => Object.assign({}, r, { e: warn + (r.e || '') });
  if (/StrictHostKeyChecking\s*=\s*(no|accept-new|off)/i.test(opts)) { add(); return withWarn(next()); }
  if (/StrictHostKeyChecking\s*=\s*yes/i.test(opts) || /BatchMode\s*=\s*yes/i.test(opts)) return { e: `No ED25519 host key is known for ${host} and you have requested strict checking.\nHost key verification failed.\n`, code: 255 };
  return { o: `The authenticity of host '${host} (${ip})' can't be established.\nED25519 key fingerprint is SHA256:Qm3uX0yb8V+gN1y5pZr4c2T9hK7wE6aL0sD3fJ8iUoA.\nThis key is not known by any other names.\n`,
    ask: { q: 'Are you sure you want to continue connecting (yes/no/[fingerprint])? ' },
    k: a => { if (!/^yes$/i.test(a.trim())) return { e: 'Host key verification failed.\n', code: 255 }; add(); return withWarn(next()); } };
}
const optStr = o => [].concat(o.o || []).join(' ');
const DENIED = (user, host) => `${user}@${host}: Permission denied (publickey,gssapi-keyex,gssapi-with-mic,password).\n`;
// Password / key authentication against a peer. `ok` runs once the user is in.
function peerAuth(c, p, user, host, opts, ok, code) {
  const U = p.users[user]; code = code || 255;
  const pwq = { q: `${user}@${host}'s password: `, secret: true };
  if (U && keyAuthX(c.s, c.env.user, p, user)) return ok();
  if (/BatchMode\s*=\s*yes/i.test(opts) || /PasswordAuthentication\s*=\s*no/i.test(opts)) return { e: DENIED(user, host), code };
  const tries = n => ({ ask: pwq, k: pw => {
    const good = U && U.pw && !U.locked && phash(pw) === U.pw && (user !== 'root' || permitRootPw(p));
    if (good) return ok();
    const note = user === 'root' && U && phash(pw) === U.pw ? '(RHEL 10 default PermitRootLogin prohibit-password: root can only log in with a key)\n' : '';
    return n > 1 ? { e: 'Permission denied, please try again.\n' + note, ask: tries(n - 1).ask, k: tries(n - 1).k } : { e: note + DENIED(user, host), code };
  } });
  return tries(3);
}

// ---------- ssh ----------
const sshLocal = CMD.ssh;
// ssh stops reading its own options at the destination: `ssh host ls -la` runs `ls -la` remotely.
function sshArgs(a) { const out = []; for (let i = 0; i < a.length; i++) { const x = a[i]; if (x[0] === '-' && x.length > 1) { out.push(x); if (/^-[ipolFJ]$/.test(x)) out.push(a[++i]); continue; } return out.concat(x, '--', a.slice(i + 1)); } return out; }
CMD.ssh = c => {
  c.a = sshArgs(c.a); const { o, rest } = getopt(c.a, 'i:p:o:l:tvqXTNnA'); if (!rest[0]) return sshLocal(c);
  let { user, host } = parseUH(c, rest[0]); if (o.l) user = o.l; const cmd = rest.slice(1);
  if (isHomeFromPeer(c.s, host)) return { e: BACK_HOME(host), code: 255 };
  const pn = peerName(c.s, host); if (!pn) return sshLocal(c);
  const g = sshGate(c.s, host, pn); if (g) return { e: g, code: 255 };
  const p = c.s.peers[pn]; const opts = optStr(o);
  const go = () => {
    const U = p.users[user];
    if (/nologin|false/.test(U.shell)) return { o: 'This account is currently not available.\n', e: `Connection to ${host} closed.\n`, code: 1 };
    if (cmd.length) return execOn(p, user, cmd.join(' '));
    c.s.conn = pn; p.sh = shellFor(p, user);
    const motd = tryRead(p, '/etc/motd') || '';
    return { o: motd + `Last login: Wed Dec  2 08:41:07 2026 from ${SERVERA_IP}\n(ssh session on ${pn} as ${user} — type 'exit' to return to servera)\n` };
  };
  return knownHost(c, host, PEERS[pn].ip, opts, () => peerAuth(c, p, user, host, opts, go));
};

// ---------- ssh-copy-id ----------
const sshCopyIdLocal = CMD['ssh-copy-id'];
CMD['ssh-copy-id'] = c => {
  const { o, rest } = getopt(c.a, 'i:fnp:o:'); if (!rest[0]) return sshCopyIdLocal(c);
  const { user, host } = parseUH(c, rest[0]);
  if (isHomeFromPeer(c.s, host)) return { e: BACK_HOME(host), code: 1 };
  const pn = peerName(c.s, host); if (!pn) return sshCopyIdLocal(c);
  const pubF = o.i ? (o.i.endsWith('.pub') ? P(c, o.i) : P(c, o.i) + '.pub') : null;
  const keys = pubF ? [tryRead(c.s, pubF)].filter(Boolean) : userPubKeys(c.s, c.env.user);
  if (!keys.length) return { e: `/usr/bin/ssh-copy-id: ERROR: No identities found\n`, code: 1 };
  const info = `/usr/bin/ssh-copy-id: INFO: Source of key(s) to be installed: "${pubF || c.env.home + '/.ssh/id_' + (keys[0].startsWith('ssh-rsa') ? 'rsa' : 'ed25519') + '.pub'}"\n`;
  const g = sshGate(c.s, host, pn); if (g) return { e: info + g, code: 1 };
  const p = c.s.peers[pn]; const opts = optStr(o);
  const finish = () => {
    let added = 0; for (const k of keys) if (addAuthorizedKey(p, user, k)) added++;
    if (!added) return { e: `/usr/bin/ssh-copy-id: WARNING: All keys were skipped because they already exist on the remote system.\n\t\t(if you think this is a mistake, you may want to use -f option)\n`, code: 0 };
    return { o: `\nNumber of key(s) added: ${added}\n\nNow try logging into the machine, with: "ssh '${user}@${host}'"\nand check to make sure that only the key(s) you wanted were added.\n` };
  };
  const r = knownHost(c, host, PEERS[pn].ip, opts, () => Object.assign(keyAuthX(c.s, c.env.user, p, user) ? {} : { o: `/usr/bin/ssh-copy-id: INFO: attempting to log in with the new key(s), to filter out any that are already installed\n/usr/bin/ssh-copy-id: INFO: 1 key(s) remain to be installed -- if you are prompted now it is to install the new keys\n` }, peerAuth(c, p, user, host, opts, finish, 1)));
  return Object.assign({}, r, { e: info + (r.e || '') });
};

// ---------- scp / rsync ----------
function copyAcross(ss, src, ds, dst, env, preserve) {
  const n = get(ss, src); const props = { c: n.c, tgt: n.tgt, sz: n.sz };
  props.mode = preserve ? n.mode & 0o7777 : (n.mode & ~umaskOf(env) & 0o777);
  const ex = lget(ds, dst);
  if (ex && ex.t !== 'd' && n.t !== 'd') { if (env.user !== 'root' && !canAccess(ds, env.user, ex, 'w')) throw err(`${dst}: Permission denied`); ex.c = n.c; delete ex.sz; if (n.sz != null) ex.sz = n.sz; ex.mt = ds.clock; return; }
  if (!ex) { const nn = create(ds, env, dst, n.t, props); nn.mode = props.mode; }
  if (n.t === 'd') for (const k of children(ss, src)) copyAcross(ss, jp(src, k), ds, jp(dst, k), env, preserve);
}
const scpLocal = CMD.scp;
CMD.scp = c => {
  const { o, rest } = getopt(c.a, 'rpqCP:i:o:346'); if (rest.length < 2) return scpLocal(c);
  const map = x => { const m = x.match(/^(?:([^@:/]+)@)?([^:/]+):(.*)$/); if (!m) return { local: true, path: x }; return { user: m[1] || c.env.user, host: m[2], path: m[3] || '.' }; };
  const ends = rest.map(map); const dst = ends[ends.length - 1]; const srcs = ends.slice(0, -1);
  const remotes = ends.filter(e => !e.local);
  if (!remotes.length) return CMD.cp(Object.assign(c, { a: (o.r ? ['-r'] : []).concat(o.p ? ['-p'] : [], rest) }));
  for (const e of remotes) if (isHomeFromPeer(c.s, e.host)) return { e: BACK_HOME(e.host), code: 1 };
  const pns = remotes.map(e => peerName(c.s, e.host));
  if (pns.every(x => !x)) return scpLocal(c);
  if (remotes.length > 1 && new Set(remotes.map(e => e.host)).size > 1) return { e: '(copying between two remote hosts is not simulated — copy from or to this machine)\n', code: 1 };
  const R = remotes[0], pn = peerName(c.s, R.host);
  if (!pn) return scpLocal(c);
  const g = sshGate(c.s, R.host, pn); if (g) return { e: g + 'scp: Connection closed\n', code: 1 };
  const p = c.s.peers[pn]; const opts = optStr(o);
  const doCopy = () => {
    const ru = p.users[R.user]; let out = '', errs = '', code = 0;
    const renv = shellFor(p, R.user);
    const side = e => e.local ? { m: c.s, env: c.env, path: P(c, e.path) } : { m: p, env: renv, path: e.path[0] === '/' ? norm(e.path) : norm(ru.home + '/' + e.path) };
    const D = side(dst);
    for (const s0 of srcs) {
      const S = side(s0); const n = get(S.m, S.path);
      if (!n) { errs += `scp: ${s0.path}: No such file or directory\n`; code = 1; continue; }
      if (n.t === 'd' && !o.r) { errs += `scp: ${s0.path}: not a regular file\n`; code = 1; continue; }
      if (S.env.user !== 'root' && !canAccess(S.m, S.env.user, n, 'r')) { errs += `scp: ${s0.path}: Permission denied\n`; code = 1; continue; }
      let dp = D.path; const dn = get(D.m, dp);
      if (dn && dn.t === 'd') dp = jp(real(D.m, dp), basename(S.path));
      else if (!get(D.m, dirname(dp))) { errs += `scp: ${dst.local ? dst.path : dirname(dp)}: No such file or directory\n`; code = 1; continue; }
      try { copyAcross(S.m, real(S.m, S.path), D.m, dp, D.env, !!o.p); }
      catch (x) { errs += `scp: ${dst.local ? dst.path : dp}: ${/Permission denied/.test(x.message) ? 'Permission denied' : x.message}\n`; code = 1; continue; }
      if (!o.q) out += `${basename(S.path).padEnd(40)} 100%  ${n.t === 'd' ? '4096' : fsize(n)}     1.2MB/s   00:00\n`;
    }
    return { o: out, e: errs, code };
  };
  return knownHost(c, R.host, PEERS[pn].ip, opts, () => peerAuth(c, p, R.user, R.host, opts, doCopy, 1));
};
CMD.rsync = c => {
  const { o, rest } = getopt(c.a, 'avrzPhnqpe:', { progress: 0, delete: 0, archive: 0, verbose: 0, recursive: 0 });
  if (rest.length < 2) throw err('usage: rsync [OPTION]... SRC [SRC]... DEST');
  const rec = o.a || o.r || o.archive || o.recursive;
  const rem = rest.find(x => /^[^/]*:/.test(x)); const rpn = rem && peerName(c.s, rem.replace(/^[^@]*@/, '').split(':')[0]);
  if (rpn && !sshGate(c.s, rem, rpn) && !pkgInstalled(c.s.peers[rpn], 'rsync')) return { e: 'bash: line 1: rsync: command not found\nrsync: connection unexpectedly closed (0 bytes received so far) [sender]\nrsync error: error in rsync protocol data stream (code 12) at io.c(232) [sender=3.4.1]\n(rsync must be installed on both machines)\n', code: 12 };
  if (rest.some(x => /^[^/]*:/.test(x))) return CMD.scp(Object.assign(c, { a: (rec ? ['-r'] : []).concat(o.a || o.p || o.archive ? ['-p'] : [], rest) }));
  return CMD.cp(Object.assign(c, { a: [rec ? '-a' : '-p', ...rest] }));
};

// ---------- routing the terminal to the machine you are logged in to ----------
function runRouted(s, text) {
  const p = peerOf(s); if (!p) return run(s, text);
  const t = text.replace(/\s+$/, ''); if (t.trim()) { s.hist.push(t.split('\n')[0]); if (s.hist.length > 500) s.hist.shift(); }
  const r = run(p, text); return afterRemote(s, p, r);
}
function afterRemote(s, p, r) {
  if (p.disconnect) { delete p.disconnect; s.conn = null; r.out.push({ t: 'o', s: `Connection to ${s.peers[p.peerName] === p ? p.peerName : 'serverb'} closed.\n` }); r.prompt = promptOf(s); delete r.pending; }
  else if (r.rebooted) { s.conn = null; r.out = [{ t: 'o', s: `\nBroadcast message from root@${curHostname(p)} on pts/1:\n\nThe system will reboot now!\n\nConnection to ${p.peerName} closed by remote host.\nConnection to ${p.peerName} closed.\n` }]; delete r.rebooted; delete r.pending; r.prompt = promptOf(s); }
  return r;
}
API.run = runRouted;
API.answer = (s, pending, text) => { const p = peerOf(s); const r = answer(s, pending, text); return p ? afterRemote(s, p, r) : r; };
API.promptOf = s => promptOf(termOf(s));
API.term = termOf;
API.ensurePeer = ensurePeer;
API.saveEdit = (s, edit, text) => saveEdit(edit.kind === 'grub' ? s : termOf(s), edit, text);
{ const c0 = API.complete, n0 = API.nmState, n1 = API.nmApply; API.complete = (s, line) => c0(termOf(s), line); API.nmState = s => n0(termOf(s)); API.nmApply = (s, op) => n1(termOf(s), op); }
{ const h0 = API.hardReset; API.hardReset = (s, toGrub) => { s.conn = null; return h0(s, toGrub); }; }
