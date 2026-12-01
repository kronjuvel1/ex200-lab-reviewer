// ===================== COMMANDS: shell builtins, files, text =====================
const CMD = {};
const need = (c, n, usage) => { if (c.a.length < n) throw err(usage ? `missing operand\nUsage: ${usage}` : 'missing operand'); };
function P(c, p) { return abs(c.env, p); }
function modeStr(n) {
  const t = { d: 'd', l: 'l', b: 'b', c: 'c' }[n.t] || '-';
  const m = n.mode; let g = (m >> 3) & 7; if (n.acl && n.acl.mask != null) g = n.acl.mask;
  const tri = (b, sp, ch) => (b & 4 ? 'r' : '-') + (b & 2 ? 'w' : '-') + (sp ? (b & 1 ? ch : ch.toUpperCase()) : (b & 1 ? 'x' : '-'));
  return t + tri((m >> 6) & 7, m & 0o4000, 's') + tri(g, m & 0o2000, 's') + tri(m & 7, m & 0o1000, 't') + (n.acl && (Object.keys(n.acl.u || {}).length || Object.keys(n.acl.g || {}).length || n.acl.def) ? '+' : '.');
}
const octal = m => (m & 0o7777).toString(8).padStart(4, '0');

CMD.pwd = c => c.line(c.env.cwd);
CMD.cd = c => {
  const t = c.a[0] == null || c.a[0] === '~' ? c.env.home : c.a[0] === '-' ? (c.env.oldpwd || c.env.cwd) : c.a[0];
  const p = P(c, t); const n = get(c.s, p) || devNode(c.s, p);
  if (!n) throw err(`${t}: No such file or directory`);
  if (n.t !== 'd') throw err(`${t}: Not a directory`);
  if (c.env.user !== 'root' && !canAccess(c.s, c.env.user, n, 'x')) throw err(`${t}: Permission denied`);
  c.env.oldpwd = c.env.cwd; c.env.cwd = p;
};
CMD.echo = c => {
  let a = c.a.slice(); let nl = true, esc = false;
  while (a.length && /^-[neE]+$/.test(a[0])) { if (a[0].includes('n')) nl = false; if (a[0].includes('e')) esc = true; a.shift(); }
  let t = a.join(' '); if (esc) t = t.replace(/\\n/g, '\n').replace(/\\t/g, '\t').replace(/\\\\/g, '\\');
  c.out(t + (nl ? '\n' : ''));
};
CMD.printf = c => {
  if (!c.a.length) throw err('usage: printf format [arguments]');
  let fmt = c.a[0].replace(/\\n/g, '\n').replace(/\\t/g, '\t'); const args = c.a.slice(1); let k = 0; let out = '';
  do { out += fmt.replace(/%(-?\d*)([sdi%])/g, (m, w, t) => { if (t === '%') return '%'; let v = args[k++]; if (v == null) v = t === 's' ? '' : '0'; if (t !== 's') v = String(parseInt(v, 10) || 0); return w ? (w[0] === '-' ? v.padEnd(+w.slice(1)) : v.padStart(+w)) : v; }); } while (k < args.length && /%[sdi]/.test(fmt));
  c.out(out);
};
CMD.true = () => 0; CMD.false = () => 1; CMD[':'] = () => 0;
CMD.exit = c => { throw new ExitSig(c.a[0] ? parseInt(c.a[0], 10) || 0 : c.env.last || 0); };
CMD.break = () => ({ code: 0, brk: true }); CMD.continue = () => 0; CMD.return = c => { throw new RetSig(c.a[0] ? +c.a[0] : c.env.last || 0); };
CMD.local = c => { for (const a of c.a) { const q = a.indexOf('='); if (q > 0) c.env.vars[a.slice(0, q)] = a.slice(q + 1); else if (!(a in c.env.vars)) c.env.vars[a] = ''; } };
CMD.declare = CMD.local; CMD.typeset = CMD.local;
CMD.shift = c => { const n = +(c.a[0] || 1); c.env.args = (c.env.args || []).slice(n); };
CMD.export = c => { for (const a of c.a) { const q = a.indexOf('='); if (q > 0) c.env.vars[a.slice(0, q)] = a.slice(q + 1); } };
CMD.unset = c => { for (const a of c.a) delete c.env.vars[a]; };
CMD.read = c => {
  const { o, rest } = getopt(c.a, 'rsp:'); if (o.p) c.out(o.p);
  const src = c.in != null ? c.in : c.env.stdin != null ? c.env.stdin : null;
  if (src == null) throw err('interactive read is not supported in this simulator (pipe input into the script instead)');
  const nl = src.indexOf('\n'); const line = nl < 0 ? src : src.slice(0, nl);
  if (c.in == null) c.env.stdin = nl < 0 ? '' : src.slice(nl + 1);
  const names = rest.length ? rest : ['REPLY']; const parts = line.trim().split(/\s+/);
  names.forEach((nm, k) => { c.env.vars[nm] = k === names.length - 1 ? parts.slice(k).join(' ') : (parts[k] || ''); });
  return src === '' ? 1 : 0;
};
CMD.test = c => testExpr(c, c.a);
CMD['['] = c => { if (c.a[c.a.length - 1] !== ']') throw err("missing `]'", 2); return testExpr(c, c.a.slice(0, -1)); };
CMD['[['] = c => { const a = c.a.slice(0, -1); return testExpr(c, a); };
function testExpr(c, a) {
  if (a[0] === '!') return testExpr(c, a.slice(1)) === 0 ? 1 : 0;
  const ai = a.indexOf('-a'); if (ai > 0) return testExpr(c, a.slice(0, ai)) === 0 && testExpr(c, a.slice(ai + 1)) === 0 ? 0 : 1;
  const oi = a.indexOf('-o'); if (oi > 0) return testExpr(c, a.slice(0, oi)) === 0 || testExpr(c, a.slice(oi + 1)) === 0 ? 0 : 1;
  const ai2 = a.indexOf('&&'); if (ai2 > 0) return testExpr(c, a.slice(0, ai2)) === 0 && testExpr(c, a.slice(ai2 + 1)) === 0 ? 0 : 1;
  const oi2 = a.indexOf('||'); if (oi2 > 0) return testExpr(c, a.slice(0, oi2)) === 0 || testExpr(c, a.slice(oi2 + 1)) === 0 ? 0 : 1;
  const B = v => v ? 0 : 1;
  if (a.length === 0) return 1;
  if (a.length === 1) return B(a[0] !== '');
  if (a.length === 2) {
    const [op, x] = a; const n = get(c.s, P(c, x)) || devNode(c.s, P(c, x));
    switch (op) {
      case '-z': return B(x === ''); case '-n': return B(x !== '');
      case '-e': case '-a': return B(!!n); case '-f': return B(n && n.t === 'f'); case '-d': return B(n && n.t === 'd'); case '-L': case '-h': return B(!!lget(c.s, P(c, x)) && lget(c.s, P(c, x)).t === 'l');
      case '-b': return B(n && n.t === 'b'); case '-s': return B(n && fsize(n) > 0);
      case '-r': return B(n && canAccess(c.s, c.env.user, n, 'r')); case '-w': return B(n && canAccess(c.s, c.env.user, n, 'w')); case '-x': return B(n && (n.mode & 0o111) && canAccess(c.s, c.env.user, n, 'x'));
    }
    throw err(`${op}: unary operator expected`, 2);
  }
  const [x, op, y] = a;
  const num = v => { if (!/^\s*-?\d+\s*$/.test(v)) throw err(`${v}: integer expression expected`, 2); return parseInt(v, 10); };
  switch (op) {
    case '=': case '==': return B(a[1] === '==' && /[*?]/.test(y) ? globRe(y).test(x) : x === y); case '!=': return B(x !== y);
    case '=~': return B(new RegExp(y).test(x));
    case '-eq': return B(num(x) === num(y)); case '-ne': return B(num(x) !== num(y)); case '-lt': return B(num(x) < num(y)); case '-le': return B(num(x) <= num(y)); case '-gt': return B(num(x) > num(y)); case '-ge': return B(num(x) >= num(y));
    case '<': return B(x < y); case '>': return B(x > y);
  }
  throw err(`${op}: binary operator expected`, 2);
}
CMD.source = c => { need(c, 1); const t = readFile(c.s, P(c, c.a[0]), c.env); const io = { out: [], heredocs: [] }; const r = execText(c.s, c.env, t, io); for (const x of io.out) (x.t === 'o' ? c.out : c.err)(x.s); return r.code; };
CMD['.'] = CMD.source;
CMD.bash = c => {
  const { o, rest } = getopt(c.a, 'c:xnlei'); if (o.c) { const io = { out: [], heredocs: [] }; const r = execText(c.s, c.env, o.c, io); for (const x of io.out) (x.t === 'o' ? c.out : c.err)(x.s); return r.code; }
  if (!rest.length) return { o: '(nested interactive shells are not simulated — you are still in the same shell)\n', code: 0 };
  if (o.n) { try { const t = readFile(c.s, P(c, rest[0]), c.env); parseBlock(splitStatements(t), 0, []); return 0; } catch (e) { throw err(`${rest[0]}: ${e.message}`, 2); } }
  const t = readFile(c.s, P(c, rest[0]), c.env);
  return runScriptText(c.s, c.env, t, rest.slice(1), c.in, c.io, rest[0]);
};
CMD.sh = CMD.bash;
CMD.umask = c => {
  if (!c.a.length) return c.line(c.env.umask.toString(8).padStart(4, '0'));
  if (c.a[0] === '-S') { const m = ~c.env.umask & 0o777; return c.line(`u=${bitsStr(m >> 6).replace(/-/g, '')},g=${bitsStr((m >> 3) & 7).replace(/-/g, '')},o=${bitsStr(m & 7).replace(/-/g, '')}`); }
  if (!/^[0-7]{1,4}$/.test(c.a[0])) throw err(`${c.a[0]}: octal number out of range`);
  c.env.umask = parseInt(c.a[0], 8);
};
CMD.history = c => { c.s.hist.slice(-200).forEach((h, k) => c.line(String(k + 1).padStart(5) + '  ' + h)); };
CMD.clear = () => ({ clear: true });
CMD.sleep = () => 0; CMD.sync = () => 0; CMD.wait = () => 0;
CMD.date = c => {
  const d = d8(c.s.clock + 8 * 3600);
  if (c.a[0] && c.a[0][0] === '+') { let f = c.a[0].slice(1); return c.line(f.replace(/%F/g, `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`).replace(/%Y/g, d.getUTCFullYear()).replace(/%m/g, p2(d.getUTCMonth() + 1)).replace(/%d/g, p2(d.getUTCDate())).replace(/%H/g, p2(d.getUTCHours())).replace(/%M/g, p2(d.getUTCMinutes())).replace(/%S/g, p2(d.getUTCSeconds())).replace(/%T/g, `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}:${p2(d.getUTCSeconds())}`).replace(/%s/g, c.s.clock)); }
  c.line(longDate(c.s.clock + 8 * 3600).replace(/ (\d{4})$/, ' PST $1').replace('PST', tzAbbr(c.s)));
};
function tzAbbr(s) { const tz = s.tz || 'Asia/Manila'; return tz === 'Asia/Manila' ? 'PST' : tz === 'UTC' ? 'UTC' : 'EST'; }
CMD.whoami = c => c.line(c.env.user);
CMD.id = c => {
  const { o, rest } = getopt(c.a, 'unGgZ'); const u = rest[0] || c.env.user; const U = c.s.users[u]; if (!U) throw err(`'${u}': no such user`);
  if (o.Z) return c.line(u === 'root' ? 'unconfined_u:unconfined_r:unconfined_t:s0-s0:c0.c1023' : 'unconfined_u:unconfined_r:unconfined_t:s0-s0:c0.c1023');
  const pg = primaryGroup(c.s, u); const gs = [pg, ...(U.groups || [])].filter((x, i, a) => a.indexOf(x) === i);
  if (o.u) return c.line(o.n ? u : String(U.uid)); if (o.g) return c.line(o.n ? pg : String(U.gid)); if (o.G) return c.line(o.n ? gs.join(' ') : gs.map(g => c.s.groups[g] ? c.s.groups[g].gid : g).join(' '));
  c.line(`uid=${U.uid}(${u}) gid=${U.gid}(${pg}) groups=${gs.map(g => `${c.s.groups[g] ? c.s.groups[g].gid : '?'}(${g})`).join(',')}` + (rest[0] ? '' : ' context=unconfined_u:unconfined_r:unconfined_t:s0-s0:c0.c1023'));
};
CMD.groups = c => { const u = c.a[0] || c.env.user; const U = c.s.users[u]; if (!U) throw err(`'${u}': no such user`); const gs = [primaryGroup(c.s, u), ...(U.groups || [])]; c.line((c.a[0] ? u + ' : ' : '') + gs.join(' ')); };
CMD.uname = c => { const a = c.a.join(''); if (a.includes('a')) return c.line(`Linux ${curHostname(c.s)} ${KVER} #1 SMP PREEMPT_DYNAMIC Fri Apr 18 08:00:00 UTC 2026 x86_64 x86_64 x86_64 GNU/Linux`); if (a.includes('r')) return c.line(KVER); if (a.includes('n')) return c.line(curHostname(c.s)); if (a.includes('m')) return c.line('x86_64'); c.line('Linux'); };
CMD.hostname = c => {
  if (!c.a.length || c.a[0] === '-f') return c.line(curHostname(c.s)); if (c.a[0] === '-s') return c.line(shortHost(c.s)); if (c.a[0] === '-I' || c.a[0] === '-i') return c.line(activeIPs(c.s).join(' '));
  if (c.env.user !== 'root') throw err('you must be root to change the host name');
  c.s.hostname.transient = c.a[0];
};
CMD.uptime = c => c.line(` ${lsDate(c.s.clock + 8 * 3600).slice(-5)}:00 up 12 min,  1 user,  load average: ${c.s.procs.some(p => p.cpu > 50) ? '1.02, 0.88, 0.45' : '0.00, 0.02, 0.01'}`);
CMD.nproc = c => c.line('2');
CMD.which = c => { let code = 0; for (const n of c.a) { if (CMD[n] || ALIASES[n]) { if (CMD_PKG[n] && !pkgInstalled(c.s, CMD_PKG[n])) { c.err(`/usr/bin/which: no ${n} in (/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin)\n`); code = 1; continue; } c.line((/^(user|group|use|semanage|restore|setenf|fdisk|parted|mkfs|mkswap|swapo|lv|vg|pv|grubby|tuned|reboot|xfs_|resize2fs|blkid|setsebool|getsebool|sestatus|chronyd|visudo|chage|chpasswd|sshd|ip$|ss$|semod|fsck|mount|umount|partprobe)/.test(n) ? '/usr/sbin/' : '/usr/bin/') + n); } else { const lp = ['/usr/local/bin/' + n, '/usr/local/sbin/' + n].find(p => get(c.s, p)); if (lp) c.line(lp); else { c.err(`/usr/bin/which: no ${n} in (/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin)\n`); code = 1; } } } return code; };
CMD.type = c => { for (const n of c.a) { if (['cd', 'echo', 'export', 'pwd', 'read', 'test', 'umask', 'source', 'exit', 'history', 'type', 'alias', 'unalias', 'set', 'unset', 'ulimit', 'let', 'pushd', 'popd', 'dirs', 'eval', 'exec', 'trap', 'shopt', 'hash', 'jobs', 'fg', 'bg', 'disown', 'readonly', 'builtin', 'command', 'logout', 'local', 'return', 'shift', 'printf', 'wait', 'true', 'false'].includes(n)) c.line(`${n} is a shell builtin`); else if (ALIASES[n]) c.line(`${n} is aliased to \`${ALIASES[n].join(' ')}'`); else if (CMD[n]) c.line(`${n} is /usr/bin/${n}`); else { c.err(`bash: type: ${n}: not found\n`); return 1; } } };
CMD.command = c => { if (c.a[0] === '-v') return CMD.which(Object.assign(c, { a: c.a.slice(1) })); return runCmd(c.s, c.env, c.a, c.in, c.io); };
CMD.alias = c => { for (const k in ALIASES) if (!/\s/.test(k)) c.line(`alias ${k}='${ALIASES[k].join(' ')}'`); };
CMD.env = c => { c.line(`HOME=${c.env.home}`); c.line(`USER=${c.env.user}`); c.line(`SHELL=/bin/bash`); c.line(`PWD=${c.env.cwd}`); c.line('PATH=' + shVar(c.env, 'PATH')); for (const k in c.env.vars) c.line(`${k}=${c.env.vars[k]}`); };
CMD.printenv = CMD.env;
CMD.seq = c => { const n = c.a.map(Number); let [a, b, st] = n.length === 1 ? [1, n[0], 1] : n.length === 2 ? [n[0], n[1], 1] : [n[0], n[2], n[1]]; for (let i = a; st > 0 ? i <= b : i >= b; i += st) c.line(String(i)); };
CMD.basename = c => { need(c, 1); let b = basename(norm(c.a[0])); if (c.a[1] && b.endsWith(c.a[1])) b = b.slice(0, -c.a[1].length); c.line(b); };
CMD.dirname = c => { need(c, 1); c.line(dirname(norm(c.a[0]))); };
CMD.realpath = c => { for (const a of c.a.filter(x => x[0] !== '-')) c.line(real(c.s, P(c, a))); };
CMD.readlink = c => { const { o, rest } = getopt(c.a, 'fe'); for (const a of rest) { if (o.f || o.e) c.line(real(c.s, P(c, a))); else { const n = lget(c.s, P(c, a)); if (n && n.t === 'l') c.line(n.tgt); else return 1; } } };

// ---------- ls ----------
CMD.ls = c => {
  const { o, rest } = getopt(c.a, 'lahdZRirtS1FnL', { color: 1, help: 0 });
  const s = c.s; const targets = rest.length ? rest : ['.'];
  const long = o.l || o.n; const showAll = o.a; let code = 0;
  const fmtSize = n => { const z = n.t === 'b' ? '252, 16' : fsize(n); if (!o.h || typeof z !== 'number') return String(z); return z >= 1048576 ? (z / 1048576).toFixed(1) + 'M' : z >= 1024 ? (z / 1024).toFixed(1).replace(/\.0$/, '') + 'K' : String(z); };
  const lineFor = (name, p, n) => {
    if (!long) return o.Z ? `${fullCtx(n.ctx || 'unlabeled_t', p.startsWith('/home') || p.startsWith('/root') ? 'unconfined_u' : 'system_u')} ${name}` : name;
    const ctx = o.Z ? ' ' + fullCtx(n.ctx || 'unlabeled_t', 'system_u') : '';
    const us = o.n ? (s.users[n.u] ? s.users[n.u].uid : n.u) : n.u; const gs = o.n ? (s.groups[n.g] ? s.groups[n.g].gid : n.g) : n.g;
    return `${modeStr(n)} ${String(n.t === 'd' ? 2 : n.nl).padStart(2)} ${String(us).padEnd(7)} ${String(gs).padEnd(7)}${ctx} ${fmtSize(n).padStart(5)} ${lsDate(n.mt)} ${name}${n.t === 'l' ? ' -> ' + n.tgt : ''}`;
  };
  const lists = [];
  const files = [], dirs = [];
  for (const t of targets) {
    const p = P(c, t); let n = o.d ? (lget(s, real(s, dirname(p)) === '/' && p === '/' ? '/' : jp(real(s, dirname(p)) || '/', basename(p))) || get(s, p) || devNode(s, p)) : (get(s, p) || devNode(s, p));
    if (!n && !o.d) n = lget(s, p);
    if (!n) { c.err(`ls: cannot access '${t}': No such file or directory\n`); code = 2; continue; }
    if (c.env.user !== 'root' && n.t === 'd' && !o.d && !canAccess(s, c.env.user, n, 'r')) { c.err(`ls: cannot open directory '${t}': Permission denied\n`); code = 2; continue; }
    if (n.t === 'd' && !o.d) dirs.push([t, real(s, p) || p]); else files.push([t, p, n]);
  }
  const out = [];
  for (const [t, p, n] of files) out.push(lineFor(t, p, n));
  const walk = (t, p, hdr) => {
    let names = children(s, p); if (!showAll) names = names.filter(x => x[0] !== '.');
    if (showAll) names = ['.', '..', ...names];
    let ents = names.map(nm => { const fp = nm === '.' ? p : nm === '..' ? dirname(p) : jp(p, nm); return [nm, fp, nm === '.' || nm === '..' ? get(s, fp) : (lget(s, fp) || devNode(s, fp))]; }).filter(e => e[2]);
    if (o.t) ents.sort((a, b) => b[2].mt - a[2].mt); if (o.S) ents.sort((a, b) => fsize(b[2]) - fsize(a[2])); if (o.r) ents.reverse();
    if (hdr) out.push((out.length ? '\n' : '') + t + ':');
    if (long) out.push('total ' + ents.length * 4);
    if (long || o.Z || o['1'] || !c.io || c.io !== c.io) for (const e of ents) out.push(lineFor(e[0], e[1], e[2]));
    else out.push(...ents.map(e => lineFor(e[0], e[1], e[2])));
    if (o.R) for (const e of ents) if (e[2].t === 'd' && e[0] !== '.' && e[0] !== '..') walk(jp(t, e[0]), e[1], true);
  };
  const multi = dirs.length + files.length > 1 || o.R;
  for (const [t, p] of dirs) walk(t, p, multi);
  if (!long && !o.Z && !o['1'] && out.length && !multi) { c.out(out.join('  ') + '\n'); } else if (out.length) c.out(out.join('\n') + '\n');
  return code;
};
CMD.dir = CMD.ls;
CMD.tree = c => {
  const root = P(c, c.a.find(x => x[0] !== '-') || '.'); const lines = [c.a.find(x => x[0] !== '-') || '.']; let nd = 0, nf = 0;
  const walk = (p, pre) => { const ks = children(c.s, p).filter(x => x[0] !== '.'); ks.forEach((k, i) => { const last = i === ks.length - 1; const n = lget(c.s, jp(p, k)); lines.push(pre + (last ? '└── ' : '├── ') + k); if (n.t === 'd') { nd++; walk(jp(p, k), pre + (last ? '    ' : '│   ')); } else nf++; }); };
  walk(root, ''); lines.push('', `${nd} directories, ${nf} files`); c.out(lines.join('\n') + '\n');
};
CMD.stat = c => {
  const { o, rest } = getopt(c.a, 'c:Lt', { format: 1 }); const fmt = o.c || o.format; let code = 0;
  for (const a of rest) { const n = get(c.s, P(c, a)) || devNode(c.s, P(c, a)); if (!n) { c.err(`stat: cannot statx '${a}': No such file or directory\n`); code = 1; continue; }
    if (fmt) { c.line(fmt.replace(/%a/g, (n.mode & 0o7777).toString(8)).replace(/%A/g, modeStr(n).slice(0, 10)).replace(/%U/g, n.u).replace(/%G/g, n.g).replace(/%n/g, a).replace(/%s/g, fsize(n)).replace(/%C/g, fullCtx(n.ctx)).replace(/%i/g, '1' + String(Object.values(c.s.fs).indexOf(c.s.fs[real(c.s, P(c, a))])).padStart(5, '0')).replace(/%h/g, n.nl)); continue; }
    c.out(`  File: ${a}${n.t === 'l' ? ' -> ' + n.tgt : ''}\n  Size: ${fsize(n)}\t\tBlocks: 8          IO Block: 4096   ${{ d: 'directory', f: 'regular file', l: 'symbolic link', b: 'block special file', c: 'character special file' }[n.t]}\nAccess: (${octal(n.mode)}/${modeStr(n).slice(0, 10)})  Uid: (${String(c.s.users[n.u] ? c.s.users[n.u].uid : '?').padStart(5)}/${n.u.padStart(8)})   Gid: (${String(c.s.groups[n.g] ? c.s.groups[n.g].gid : '?').padStart(5)}/${n.g.padStart(8)})\nContext: ${fullCtx(n.ctx)}\nLinks: ${n.nl}\nModify: ${longDate(n.mt)}\n`); }
  return code;
};
CMD.file = c => { for (const a of c.a.filter(x => x[0] !== '-')) { const n = get(c.s, P(c, a)); if (!n) { c.line(`${a}: cannot open \`${a}' (No such file or directory)`); continue; } const t = n.c || ''; let d = n.t === 'd' ? 'directory' : n.t === 'l' ? 'symbolic link to ' + n.tgt : !t ? 'empty' : t.startsWith('GZ:') ? 'gzip compressed data, from Unix' : t.startsWith('BZ2:') ? 'bzip2 compressed data, block size = 900k' : t.startsWith('XZ:') ? 'XZ compressed data, checksum CRC64' : t.startsWith('TARv1') ? 'POSIX tar archive (GNU)' : t.startsWith('RPM:') ? 'RPM v3.0 bin i386/x86_64 ' + t.slice(4).split('\n')[0] : /^\x7fELF/.test(t) ? 'ELF 64-bit LSB pie executable, x86-64, dynamically linked' : t.startsWith('#!/bin/bash') || t.startsWith('#!/usr/bin/bash') ? 'Bourne-Again shell script, ASCII text executable' : t.startsWith('#!') ? 'a ' + t.split('\n')[0].slice(2) + ' script, ASCII text executable' : 'ASCII text'; c.line(`${a}: ${d}`); } };

// ---------- create / copy / move / remove ----------
CMD.touch = c => { for (const a of c.a.filter(x => x[0] !== '-')) { const p = P(c, a); const n = get(c.s, p); if (n) { if (c.env.user !== 'root' && !canAccess(c.s, c.env.user, n, 'w')) throw err(`cannot touch '${a}': Permission denied`); n.mt = c.s.clock; } else { try { create(c.s, c.env, p, 'f'); } catch (e) { throw err(e.message.replace(/^cannot create/, 'cannot touch')); } } } };
CMD.mkdir = c => {
  const { o, rest } = getopt(c.a, 'pvm:Z'); need(c, 1, 'mkdir [OPTION]... DIRECTORY...'); const mode = o.m ? parseInt(o.m, 8) : null;
  for (const a of rest) { const p = P(c, a); if (o.p) { mkdirp(c.s, c.env, p); if (mode != null) get(c.s, p).mode = mode; } else { if (get(c.s, p)) throw err(`cannot create directory '${a}': File exists`); if (!get(c.s, dirname(p))) throw err(`cannot create directory '${a}': No such file or directory`); const n = create(c.s, c.env, p, 'd'); if (mode != null) n.mode = mode; } if (o.v) c.line(`mkdir: created directory '${a}'`); }
};
CMD.rmdir = c => { for (const a of c.a.filter(x => x[0] !== '-')) { const p = real(c.s, P(c, a)); const n = lget(c.s, p); if (!n) throw err(`failed to remove '${a}': No such file or directory`); if (n.t !== 'd') throw err(`failed to remove '${a}': Not a directory`); if (children(c.s, p).length) throw err(`failed to remove '${a}': Directory not empty`); rmPath(c.s, p); } };
CMD.rm = c => {
  const { o, rest } = getopt(c.a, 'rRfvid', { force: 0, recursive: 0 }); let code = 0;
  for (const a of rest) {
    const p = jp(real(c.s, dirname(P(c, a))) || '/', basename(P(c, a))); const n = lget(c.s, p);
    if (!n) { if (!o.f && !o.force) { c.err(`rm: cannot remove '${a}': No such file or directory\n`); code = 1; } continue; }
    if (p === '/' || p === '/root' || /^\/(etc|usr|boot|var|dev|proc)$/.test(p)) { c.err(`rm: refusing to remove '${a}' in this simulator (it would destroy the lab VM)\n`); code = 1; continue; }
    if (n.t === 'd' && !(o.r || o.R || o.recursive)) { c.err(`rm: cannot remove '${a}': Is a directory\n`); code = 1; continue; }
    if (n.attr && /[ia]/.test(n.attr)) { c.err(`rm: cannot remove '${a}': Operation not permitted\n`); code = 1; continue; }
    if (c.s.mounts.some(m => m.mp === p || m.mp.startsWith(p + '/'))) { c.err(`rm: cannot remove '${a}': Device or resource busy\n`); code = 1; continue; }
    if (c.env.user !== 'root') { const par = get(c.s, dirname(p)); if (!canAccess(c.s, c.env.user, par, 'w') || ((par.mode & 0o1000) && n.u !== c.env.user && par.u !== c.env.user)) { c.err(`rm: cannot remove '${a}': Permission denied\n`); code = 1; continue; } }
    rmPath(c.s, p); if (o.v) c.line(`removed '${a}'`);
  }
  return code;
};
function copyTree(s, env, src, dst, preserve) {
  const n = get(s, src);
  const props = { c: n.c, tgt: n.tgt, sz: n.sz };
  if (preserve) Object.assign(props, { mode: n.mode, u: n.u, g: n.g, ctx: n.ctx, acl: n.acl ? clone(n.acl) : null, mt: n.mt });
  else props.mode = n.mode & ~umaskOf(env) & 0o777;
  const ex = lget(s, dst);
  if (ex && ex.t !== 'd' && n.t !== 'd') { ex.c = n.c; delete ex.sz; if (n.sz != null) ex.sz = n.sz; if (preserve) Object.assign(ex, { mode: n.mode, u: n.u, g: n.g, ctx: n.ctx, acl: n.acl ? clone(n.acl) : null }); return; }
  if (!ex) { const nn = create(s, env, dst, n.t, props); if (preserve) { nn.ctx = n.ctx; nn.mode = n.mode; nn.u = n.u; nn.g = n.g; } }
  if (n.t === 'd') for (const k of children(s, src)) copyTree(s, env, jp(src, k), jp(dst, k), preserve);
}
CMD.cp = c => {
  const { o, rest } = getopt(c.a, 'rRapfivnu', { preserve: 0, recursive: 0, archive: 0 }); if (rest.length < 2) throw err(`missing destination file operand after '${rest[0] || ''}'`);
  const dstA = rest.pop(); const dst = P(c, dstA); const dn = get(c.s, dst); const rec = o.r || o.R || o.a || o.recursive || o.archive; const pres = o.a || o.p || o.archive || o.preserve;
  if (rest.length > 1 && (!dn || dn.t !== 'd')) throw err(`target '${dstA}': Not a directory`);
  let code = 0;
  for (const a of rest) {
    const sp = P(c, a); const sn = get(c.s, sp);
    if (!sn) { c.err(`cp: cannot stat '${a}': No such file or directory\n`); code = 1; continue; }
    if (c.env.user !== 'root' && !canAccess(c.s, c.env.user, sn, 'r')) { c.err(`cp: cannot open '${a}' for reading: Permission denied\n`); code = 1; continue; }
    if (sn.t === 'd' && !rec) { c.err(`cp: -r not specified; omitting directory '${a}'\n`); code = 1; continue; }
    const target = dn && dn.t === 'd' ? jp(real(c.s, dst), basename(sp)) : dst;
    if (target === real(c.s, sp)) { c.err(`cp: '${a}' and '${dstA}' are the same file\n`); code = 1; continue; }
    copyTree(c.s, c.env, real(c.s, sp), target, pres); if (o.v) c.line(`'${a}' -> '${target}'`);
  }
  return code;
};
CMD.mv = c => {
  const { o, rest } = getopt(c.a, 'fivnu'); if (rest.length < 2) throw err(`missing destination file operand after '${rest[0] || ''}'`);
  const dstA = rest.pop(); const dst = P(c, dstA); const dn = get(c.s, dst);
  for (const a of rest) {
    const sp = jp(real(c.s, dirname(P(c, a))), basename(P(c, a))); const sn = lget(c.s, sp);
    if (!sn) throw err(`cannot stat '${a}': No such file or directory`);
    let target = dn && dn.t === 'd' ? jp(real(c.s, dst), basename(sp)) : jp(real(c.s, dirname(dst)), basename(dst));
    if (!get(c.s, dirname(target))) throw err(`cannot move '${a}' to '${dstA}': No such file or directory`);
    if (target.startsWith(sp + '/')) throw err(`cannot move '${a}' to a subdirectory of itself`);
    if (lget(c.s, target) && lget(c.s, target).t !== 'd') rmPath(c.s, target);
    const pre = sp + '/';
    for (const k of Object.keys(c.s.fs)) if (k === sp || k.startsWith(pre)) { const i = c.s.fs[k]; delete c.s.fs[k]; c.s.fs[target + k.slice(sp.length)] = i; }
    onWrite(c.s, target);
  }
};
CMD.ln = c => {
  const { o, rest } = getopt(c.a, 'sfvnrT'); if (rest.length < 1) throw err('missing file operand');
  const src = rest[0]; let dst = rest[1] ? P(c, rest[1]) : P(c, basename(src));
  const dn = get(c.s, dst); if (dn && dn.t === 'd' && !o.n) dst = jp(real(c.s, dst), basename(src));
  if (lget(c.s, dst)) { if (o.f) rmPath(c.s, dst); else throw err(`failed to create ${o.s ? 'symbolic' : 'hard'} link '${rest[1] || basename(src)}': File exists`); }
  if (o.s) { const n = create(c.s, c.env, dst, 'l', { tgt: src, mode: 0o777 }); n.ctx = (get(c.s, dirname(dst)) || {}).ctx; return; }
  const sp = real(c.s, P(c, src)); const sn = lget(c.s, sp); if (!sn) throw err(`failed to access '${src}': No such file or directory`);
  if (sn.t === 'd') throw err(`'${src}': hard link not allowed for directory`);
  const rd = jp(real(c.s, dirname(dst)), basename(dst)); if (!get(c.s, dirname(rd))) throw err(`failed to create hard link '${rest[1]}': No such file or directory`);
  c.s.fs[rd] = c.s.fs[sp]; sn.nl++;
};
CMD.cat = c => {
  const { o, rest } = getopt(c.a, 'nAvE'); let code = 0; let out = '';
  if (!rest.length || rest[0] === '-') out = c.in || '';
  for (const a of rest) { if (a === '-') continue; try { out += readFile(c.s, P(c, a), c.env); } catch (e) { c.err(`cat: ${e.message}\n`); code = 1; } }
  if (o.n) { const ls = out.split('\n'); if (ls[ls.length - 1] === '') ls.pop(); out = ls.map((l, i) => String(i + 1).padStart(6) + '\t' + l).join('\n') + '\n'; }
  if (o.A || o.E) out = out.replace(/\n/g, '$\n');
  c.out(out); return code;
};
CMD.tac = c => { const t = c.a.length ? readFile(c.s, P(c, c.a[0]), c.env) : c.in || ''; const l = t.split('\n'); if (l[l.length - 1] === '') l.pop(); c.out(l.reverse().join('\n') + '\n'); };
CMD.less = c => CMD.cat(c); CMD.more = CMD.less; CMD.zcat = c => { const t = readFile(c.s, P(c, c.a[0]), c.env); c.out(t.replace(/^(GZ|BZ2|XZ):/, '')); };
function inputText(c, files) { if (!files.length || files[0] === '-') return c.in || ''; return files.map(f => readFile(c.s, P(c, f), c.env)).join(''); }
function linesOf(t) { const l = t.split('\n'); if (l[l.length - 1] === '') l.pop(); return l; }
function headTail(c, tail) {
  let a = c.a.slice(); let n = 10; const files = []; let fromStart = false;
  for (let i = 0; i < a.length; i++) { if (a[i] === '-n') { const v = a[++i]; if (v[0] === '+') { fromStart = true; n = +v.slice(1); } else n = +v; } else if (/^-n\d+$/.test(a[i])) n = +a[i].slice(2); else if (/^-\d+$/.test(a[i])) n = +a[i].slice(1); else if (a[i] === '-f' || a[i] === '-F') { } else files.push(a[i]); }
  const l = linesOf(inputText(c, files));
  const r = tail ? (fromStart ? l.slice(n - 1) : l.slice(Math.max(0, l.length - n))) : l.slice(0, n);
  if (r.length) c.out(r.join('\n') + '\n');
}
CMD.head = c => headTail(c, false); CMD.tail = c => headTail(c, true);
CMD.wc = c => {
  const { o, rest } = getopt(c.a, 'lwcm'); const all = !o.l && !o.w && !o.c && !o.m;
  const fmt = (t, name) => { const parts = []; const L = (t.match(/\n/g) || []).length, W = (t.match(/\S+/g) || []).length, C = t.length; if (o.l || all) parts.push(L); if (o.w || all) parts.push(W); if (o.c || o.m || all) parts.push(C); return (parts.length === 1 && !name ? String(parts[0]) : parts.map(x => String(x).padStart(name || parts.length > 1 ? 3 : 0)).join(' ')) + (name ? ' ' + name : ''); };
  if (!rest.length) return c.line(fmt(c.in || '', ''));
  for (const f of rest) c.line(fmt(readFile(c.s, P(c, f), c.env), f));
};
CMD.sort = c => {
  const { o, rest } = getopt(c.a, 'nrufk:t:h', { 'ignore-case': 0 }); let l = linesOf(inputText(c, rest));
  const key = x => { if (!o.k) return x; const f = parseInt(o.k, 10) - 1; const parts = o.t ? x.split(o.t) : x.trim().split(/\s+/); return parts.slice(f).join(o.t || ' '); };
  l.sort((a, b) => { const ka = key(a), kb = key(b); if (o.n || o.h) return (parseFloat(ka) || 0) - (parseFloat(kb) || 0); return (o.f ? ka.toLowerCase() : ka).localeCompare(o.f ? kb.toLowerCase() : kb, 'en', { sensitivity: 'variant' }); });
  if (o.r) l.reverse(); if (o.u) l = l.filter((x, i) => i === 0 || x !== l[i - 1]);
  if (l.length) c.out(l.join('\n') + '\n');
};
CMD.uniq = c => { const { o, rest } = getopt(c.a, 'cdu'); const l = linesOf(inputText(c, rest)); const out = []; for (const x of l) { if (out.length && out[out.length - 1][0] === x) out[out.length - 1][1]++; else out.push([x, 1]); } c.out(out.filter(([x, n]) => o.d ? n > 1 : o.u ? n === 1 : true).map(([x, n]) => o.c ? String(n).padStart(7) + ' ' + x : x).join('\n') + (out.length ? '\n' : '')); };
CMD.cut = c => {
  const { o, rest } = getopt(c.a, 'd:f:c:'); const sel = (spec, len) => { const idx = new Set(); for (const p of String(spec).split(',')) { const m = p.match(/^(\d*)-(\d*)$/); if (m) { const a = m[1] ? +m[1] : 1, b = m[2] ? +m[2] : len; for (let i = a; i <= b; i++) idx.add(i); } else idx.add(+p); } return [...idx].sort((a, b) => a - b); };
  const out = linesOf(inputText(c, rest)).map(l => { if (o.c) return sel(o.c, l.length).map(i => l[i - 1] || '').join(''); const d = o.d != null ? o.d : '\t'; const f = l.split(d); if (f.length === 1) return l; return sel(o.f, f.length).map(i => f[i - 1]).filter(x => x != null).join(d); });
  if (out.length) c.out(out.join('\n') + '\n');
};
CMD.tr = c => { const { o, rest } = getopt(c.a, 'ds'); const exp = s => s.replace(/\[:upper:\]/g, 'A-Z').replace(/\[:lower:\]/g, 'a-z').replace(/\[:digit:\]/g, '0-9').replace(/\\n/g, '\n').replace(/(.)-(.)/g, (m, a, b) => { let r = ''; for (let i = a.charCodeAt(0); i <= b.charCodeAt(0); i++) r += String.fromCharCode(i); return r; }); const A = exp(rest[0] || ''), B = exp(rest[1] || ''); let t = c.in || ''; if (o.d) { t = [...t].filter(ch => !A.includes(ch)).join(''); } else t = [...t].map(ch => { const i = A.indexOf(ch); return i < 0 ? ch : B[Math.min(i, B.length - 1)] || ''; }).join(''); if (o.s) t = t.replace(/(.)\1+/g, '$1'); c.out(t); };
CMD.tee = c => { const { o, rest } = getopt(c.a, 'a'); const t = c.in || ''; for (const f of rest) writeFile(c.s, c.env, P(c, f), t, !!o.a); c.out(t); };
CMD.xargs = c => { const a = c.a.slice(); let I = null; if (a[0] === '-I') { I = a[1]; a.splice(0, 2); } const items = (c.in || '').split(/\s+/).filter(Boolean); const cmd = a.length ? a : ['echo']; if (I) { for (const it of items) { const r = runCmd(c.s, c.env, cmd.map(x => x.split(I).join(it)), null, c.io); c.out(r.o || ''); c.err(r.e || ''); } return 0; } const r = runCmd(c.s, c.env, cmd.concat(items), null, c.io); c.out(r.o || ''); c.err(r.e || ''); return r.code; };
function bre2re(p, ere) {
  p = p.replace(/\[:(alpha|digit|alnum|upper|lower|space|punct|blank):\]/g, (m, k) => ({ alpha: 'A-Za-z', digit: '0-9', alnum: 'A-Za-z0-9', upper: 'A-Z', lower: 'a-z', space: '\\s', punct: '!-\\/:-@\\[-`{-~', blank: ' \\t' }[k]));
  if (ere) return p.replace(/\\</g, '\\b').replace(/\\>/g, '\\b');
  let r = ''; for (let i = 0; i < p.length; i++) { const ch = p[i]; if (ch === '\\' && i + 1 < p.length) { const n = p[i + 1]; if ('(){}|+?'.includes(n)) { r += n; i++; continue; } if (n === '<' || n === '>') { r += '\\b'; i++; continue; } r += ch + n; i++; continue; } if ('(){}|+?'.includes(ch)) { r += '\\' + ch; continue; } r += ch; }
  return r;
}
CMD.grep = c => {
  const { o, rest } = getopt(c.a, 'ivncElLrRwoqhHFe:sx', { color: 0, colour: 0 });
  const pats = o.e != null ? arr(o.e) : [rest.shift()]; if (pats[0] == null) throw err('Usage: grep [OPTION]... PATTERNS [FILE]...', 2);
  const res = pats.map(p => { let src = o.F ? p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : bre2re(p, o.E); if (o.w) src = '\\b(?:' + src + ')\\b'; if (o.x) src = '^(?:' + src + ')$'; try { return new RegExp(src, o.i ? 'gi' : 'g'); } catch (e) { throw err(`Invalid regular expression: ${p}`, 2); } });
  const test = l => res.some(r => { r.lastIndex = 0; return r.test(l); });
  let files = rest; let total = 0;
  if ((o.r || o.R) && !files.length) files = ['.'];
  const list = [];
  for (const f of files) { const p = P(c, f); const n = get(c.s, p); if (n && n.t === 'd') { if (o.r || o.R) { for (const k of Object.keys(c.s.fs).filter(k => k.startsWith(real(c.s, p) + '/')).sort()) if (lget(c.s, k).t === 'f') list.push([f.replace(/\/$/, '') + k.slice(real(c.s, p).length), k]); } else c.err(`grep: ${f}: Is a directory\n`); } else list.push([f, p]); }
  const multi = list.length > 1 || o.r || o.R; let code = 1;
  const doText = (name, t) => {
    let cnt = 0; const ls = linesOf(t);
    ls.forEach((l, i) => { const m = test(l); if (m !== !!o.v) { cnt++; if (o.q || o.l || o.L || o.c) return; const pre = (multi && !o.h) || o.H ? name + ':' : ''; if (o.o && !o.v) { for (const r of res) { r.lastIndex = 0; let mm; while ((mm = r.exec(l))) { c.line(pre + (o.n ? (i + 1) + ':' : '') + mm[0]); if (!mm[0]) break; } } } else c.line(pre + (o.n ? (i + 1) + ':' : '') + l); } });
    if (o.c) c.line(((multi && !o.h) ? name + ':' : '') + cnt);
    if (o.l && cnt) c.line(name); if (o.L && !cnt) c.line(name);
    if (cnt) code = 0; total += cnt;
  };
  if (!list.length) doText('(standard input)', c.in || '');
  for (const [name, p] of list) { let t; try { t = readFile(c.s, p, c.env); } catch (e) { if (!o.s) c.err(`grep: ${name}: ${e.message.replace(/^.*?: /, '')}\n`); code = 2; continue; } doText(name, t); }
  return o.q ? (total ? 0 : 1) : code;
};
CMD.sed = c => {
  const { o, rest } = getopt(c.a, 'inEre:', { 'in-place': 0 });
  const scripts = o.e != null ? arr(o.e) : [rest.shift()]; if (!scripts[0]) throw err('-e expression #1, char 0: no previous regular expression');
  const cmds = [];
  for (const sc of scripts) for (const part of sc.split(/;\s*(?=[sdp\/$\d]|$)/)) {
    const x = part.trim(); if (!x) continue;
    let m = x.match(/^(?:(\d+|\$)|\/((?:\\.|[^/])*)\/)?\s*s(.)((?:\\.|(?!\3).)*)\3((?:\\.|(?!\3).)*)\3([gip0-9]*)$/);
    if (m) { cmds.push({ k: 's', addrN: m[1], addrRe: m[2] != null ? new RegExp(bre2re(m[2], o.E || o.r)) : null, re: new RegExp(bre2re(m[4], o.E || o.r), (m[6].includes('g') ? 'g' : '') + (m[6].includes('i') ? 'i' : '')), rep: m[5].replace(/\\(\d)/g, '$$$1').replace(/(^|[^\\])&/g, '$1$$&').replace(/\\&/g, '&').replace(/\\\//g, '/').replace(/\\n/g, '\n'), p: m[6].includes('p') }); continue; }
    m = x.match(/^(?:(\d+)(?:,(\d+|\$))?|\$|\/((?:\\.|[^/])*)\/)\s*([dp])$/);
    if (m) { cmds.push({ k: m[4], a: m[1] ? +m[1] : x[0] === '$' ? '$' : null, b: m[2] ? (m[2] === '$' ? Infinity : +m[2]) : null, re: m[3] != null ? new RegExp(bre2re(m[3], o.E || o.r)) : null }); continue; }
    m = x.match(/^(\$|\d+|\/((?:\\.|[^/])*)\/)?\s*([aic])\\?\s?(.*)$/);
    if (m) { cmds.push({ k: m[3], a: m[1] && /^\d+$/.test(m[1]) ? +m[1] : m[1] === '$' ? '$' : null, re: m[2] != null ? new RegExp(bre2re(m[2], o.E)) : null, text: m[4] }); continue; }
    throw err(`-e expression #1, char ${x.length}: unknown command: \`${x[0]}'`);
  }
  const proc = t => { const ls = linesOf(t); const out = []; ls.forEach((l, i) => { const ln = i + 1, last = i === ls.length - 1; let del = false; const before = [], after = []; for (const cm of cmds) {
    const hit = cm.re ? cm.re.test(l) : cm.a === '$' ? last : cm.a != null ? (cm.b != null ? ln >= cm.a && ln <= cm.b : ln === cm.a) : true;
    if (cm.k === 's') { const ah = cm.addrRe ? cm.addrRe.test(l) : cm.addrN ? (cm.addrN === '$' ? last : +cm.addrN === ln) : true; if (ah) { cm.re.lastIndex = 0; if (cm.re.test(l)) { cm.re.lastIndex = 0; l = l.replace(cm.re, cm.rep); if (cm.p) out.push(l); } } }
    else if (cm.k === 'd' && hit) { del = true; break; } else if (cm.k === 'p' && hit) out.push(l); else if (cm.k === 'a' && hit) after.push(cm.text); else if (cm.k === 'i' && hit) before.push(cm.text); else if (cm.k === 'c' && hit) { l = cm.text; } }
    out.push(...before); if (!del && !o.n) out.push(l); out.push(...after); }); return out.length ? out.join('\n') + '\n' : ''; };
  if (o.i || o['in-place']) { for (const f of rest) writeFile(c.s, c.env, P(c, f), proc(readFile(c.s, P(c, f), c.env))); return; }
  c.out(proc(inputText(c, rest)));
};
CMD.awk = c => {
  const { o, rest } = getopt(c.a, 'F:v:'); const prog = rest.shift(); if (!prog) throw err('usage: awk [-F fs] \'prog\' [file ...]', 2);
  const fs = o.F != null ? (o.F === '\\t' ? '\t' : o.F) : null; const out = [];
  const m = prog.trim().match(/^(?:(BEGIN|END)\s*)?(?:\/((?:\\.|[^/])*)\/|(\$\d+|NR|NF)\s*(==|!=|>=|<=|>|<|~)\s*("?[^{]*?"?))?\s*(?:\{\s*(.*?)\s*\})?$/s);
  if (!m) throw err(`syntax error: this simulator's awk supports  [/re/ | $N op value] { print ... }`, 2);
  const lines = linesOf(inputText(c, rest)); let nr = 0;
  const evalItem = (it, f, l) => { it = it.trim(); if (/^"(.*)"$/.test(it)) return it.slice(1, -1).replace(/\\t/g, '\t'); if (it === '$0') return l; if (/^\$\d+$/.test(it)) return f[+it.slice(1) - 1] || ''; if (it === 'NF') return String(f.length); if (it === 'NR') return String(nr); if (/^\$NF$/.test(it)) return f[f.length - 1] || ''; return it; };
  const act = (f, l) => { const body = m[6]; if (body == null || body === '' || /^print\s*;?$/.test(body)) { out.push(l); return; } const pm = body.match(/^print\s+(.+?);?$/); if (!pm) throw err('only print statements are supported in this simulator', 2); const items = []; let cur = '', q = false; for (const ch of pm[1]) { if (ch === '"') q = !q; if (ch === ',' && !q) { items.push(cur); cur = ''; } else cur += ch; } items.push(cur); out.push(items.map(it => it.trim().split(/\s+(?=(?:[^"]*"[^"]*")*[^"]*$)/).map(x => evalItem(x, f, l)).join('')).join(' ')); };
  if (m[1] === 'BEGIN') { act([], ''); }
  else for (const l of lines) { nr++; const f = fs ? l.split(fs) : l.trim().split(/\s+/); let ok = true; if (m[2] != null) ok = new RegExp(m[2]).test(l); else if (m[3]) { const lv = evalItem(m[3], f, l); let rv = m[5].trim().replace(/^"|"$/g, ''); const n1 = parseFloat(lv), n2 = parseFloat(rv); const num = !isNaN(n1) && !isNaN(n2) && !/^"/.test(m[5].trim()); ok = { '==': num ? n1 === n2 : lv === rv, '!=': num ? n1 !== n2 : lv !== rv, '>=': n1 >= n2, '<=': n1 <= n2, '>': n1 > n2, '<': n1 < n2, '~': new RegExp(rv).test(lv) }[m[4]]; } if (ok) act(f, l); }
  if (out.length) c.out(out.join('\n') + '\n');
};
CMD.diff = c => { const [a, b] = c.a.filter(x => x[0] !== '-'); const A = linesOf(readFile(c.s, P(c, a), c.env)), B = linesOf(readFile(c.s, P(c, b), c.env)); if (A.join('\n') === B.join('\n')) return 0; A.forEach(l => { if (!B.includes(l)) c.line('< ' + l); }); B.forEach(l => { if (!A.includes(l)) c.line('> ' + l); }); return 1; };
CMD.find = c => {
  const s = c.s; const a = c.a.slice(); const roots = []; while (a.length && a[0][0] !== '-' && a[0] !== '!' && a[0] !== '(') roots.push(a.shift()); if (!roots.length) roots.push('.');
  // parse expression into OR-groups of AND-terms
  const groups = [[]]; let maxd = Infinity, mind = 0; const execs = [];
  for (let i = 0; i < a.length; i++) {
    const t = a[i]; let neg = false; let tt = t;
    if (t === '-o' || t === '-or') { groups.push([]); continue; } if (t === '-a' || t === '-and' || t === '(' || t === ')') continue;
    if (t === '!' || t === '-not') { neg = true; tt = a[++i]; }
    const arg = () => { const v = a[++i]; if (v == null) throw err(`missing argument to \`${tt}'`); return v; };
    let f;
    switch (tt) {
      case '-name': case '-iname': { const re = globRe(arg()); const ci = tt === '-iname'; const re2 = ci ? new RegExp(re.source, 'i') : re; f = (p) => re2.test(basename(p)); break; }
      case '-path': { const re = new RegExp('^' + globRe(arg()).source.slice(1, -1).replace(/\[\^\/\]\*/g, '.*') + '$'); f = (p, n, d) => re.test(d); break; }
      case '-type': { const ty = arg(); f = (p, n) => ({ f: 'f', d: 'd', l: 'l', b: 'b' }[ty] === n.t); break; }
      case '-user': { const u = arg(); const nm = /^\d+$/.test(u) ? Object.keys(s.users).find(k => s.users[k].uid === +u) : u; if (!s.users[nm]) throw err(`'${u}' is not the name of a known user`); f = (p, n) => n.u === nm; break; }
      case '-group': { const g = arg(); if (!s.groups[g]) throw err(`'${g}' is not the name of an existing group`); f = (p, n) => n.g === g; break; }
      case '-nouser': f = (p, n) => !s.users[n.u]; break; case '-nogroup': f = (p, n) => !s.groups[n.g]; break;
      case '-empty': f = (p, n) => n.t === 'd' ? !children(s, p).length : fsize(n) === 0; break;
      case '-perm': { const v = arg(); const mode = v.replace(/^[-/]/, ''); const m = /^[0-7]+$/.test(mode) ? parseInt(mode, 8) : symbolicMode(mode, 0, false); f = (p, n) => { const x = n.mode & 0o7777; return v[0] === '-' ? (x & m) === m : v[0] === '/' ? (x & m) !== 0 : x === m; }; break; }
      case '-size': { const v = arg(); const mm = v.match(/^([+-]?)(\d+)([ckMGb]?)$/); if (!mm) throw err(`invalid argument \`${v}' to \`-size'`); const unit = { c: 1, k: 1024, M: 1048576, G: 1073741824, b: 512, '': 512 }[mm[3]]; const N = +mm[2]; f = (p, n) => { if (n.t !== 'f') return false; const sz = Math.ceil(fsize(n) / unit); return mm[1] === '+' ? sz > N : mm[1] === '-' ? sz < N : sz === N; }; break; }
      case '-mtime': case '-mmin': case '-newer': arg(); f = () => true; break;
      case '-maxdepth': maxd = +arg(); continue; case '-mindepth': mind = +arg(); continue;
      case '-print': case '-ls': case '-xdev': continue;
      case '-delete': execs.push({ del: true, g: groups.length - 1 }); continue;
      case '-exec': case '-ok': { const cmd = []; let j = i + 1; while (j < a.length && a[j] !== ';' && a[j] !== '+') cmd.push(a[j++]); if (j >= a.length) throw err("missing argument to `-exec'"); execs.push({ cmd, plus: a[j] === '+', g: groups.length - 1 }); i = j; continue; }
      default: throw err(`unknown predicate \`${tt}'`);
    }
    groups[groups.length - 1].push(neg ? ((p, n, d) => !f(p, n, d)) : f);
  }
  const hits = []; let code = 0;
  for (const r of roots) {
    const rp = real(s, P(c, r)); const rn = lget(s, rp); if (!rn) { c.err(`find: '${r}': No such file or directory\n`); code = 1; continue; }
    const keys = Object.keys(s.fs).filter(k => k === rp || k.startsWith(rp === '/' ? '/' : rp + '/')).sort();
    for (const k of keys) {
      if (k.startsWith('/proc/') && rp === '/') continue;
      const depth = k === rp ? 0 : k.slice(rp.length).split('/').filter(Boolean).length; if (depth > maxd || depth < mind) continue;
      const n = lget(s, k); const disp = r.replace(/\/$/, '') + k.slice(rp === '/' ? 0 : rp.length).replace(/^(?=[^/])/, rp === '/' && r !== '/' ? '' : '') ;
      const shown = rp === '/' ? (r === '/' ? k : r.replace(/\/$/, '') + k) : (r.replace(/\/$/, '') + k.slice(rp.length)) || r;
      const gi = groups.findIndex(g => g.every(fn => fn(k, n, shown)));
      if (gi >= 0) hits.push([shown, gi, k]);
    }
  }
  if (!execs.length) { if (hits.length) c.out(hits.map(h => h[0]).join('\n') + '\n'); return code; }
  for (const ex of execs) {
    const mine = hits.filter(h => h[1] === ex.g || groups.length === 1);
    if (ex.del) { for (const h of mine.reverse()) rmPath(s, h[2]); continue; }
    const runOne = (args) => { const r = runCmd(s, c.env, args, null, c.io); c.out(r.o || ''); c.err(r.e || ''); if (r.code) code = 1; };
    if (ex.plus) { const argv = []; for (const t of ex.cmd) { if (t === '{}') argv.push(...mine.map(h => h[0])); else argv.push(t); } if (mine.length) runOne(argv); }
    else for (const h of mine) runOne(ex.cmd.map(t => t.split('{}').join(h[0])));
  }
  return code;
};
CMD.locate = c => { const pat = c.a[0] || ''; const hits = Object.keys(c.s.fs).filter(k => k.includes(pat)).sort(); if (hits.length) c.out(hits.join('\n') + '\n'); else return 1; };
CMD.du = c => { const { rest } = getopt(c.a, 'shc'); for (const a of (rest.length ? rest : ['.'])) { const p = real(c.s, P(c, a)); let t = 0; for (const k in c.s.fs) if (k === p || k.startsWith(p + '/')) t += fsize(lget(c.s, k)); c.line(`${t > 1048576 ? (t / 1048576).toFixed(1) + 'M' : Math.max(4, Math.ceil(t / 1024)) + 'K'}\t${a}`); } };

// ---------- permissions ----------
function symbolicMode(spec, cur, isDir) {
  let mode = cur;
  for (const cl of spec.split(',')) {
    const m = cl.match(/^([ugoa]*)([+\-=])([rwxXst]*)$/); if (!m) throw err(`invalid mode: '${spec}'`);
    const who = m[1] || 'a'; const op = m[2]; const perms = m[3];
    let bits = 0;
    const setFor = (w) => { let b = 0; if (perms.includes('r')) b |= 4; if (perms.includes('w')) b |= 2; if (perms.includes('x') || (perms.includes('X') && (isDir || (cur & 0o111)))) b |= 1; const sh = { u: 6, g: 3, o: 0 }[w]; return b << sh; };
    for (const w of (who.includes('a') ? 'ugo' : who)) bits |= setFor(w);
    if (perms.includes('s')) { if (who.includes('u') || who.includes('a') || !m[1]) bits |= 0o4000; if (who.includes('g') || who.includes('a') || !m[1]) bits |= 0o2000; }
    if (perms.includes('t')) bits |= 0o1000;
    if (op === '+') mode |= bits; else if (op === '-') mode &= ~bits; else { let clear = 0; for (const w of (who.includes('a') ? 'ugo' : who)) clear |= 7 << { u: 6, g: 3, o: 0 }[w]; if (who.includes('u') || who.includes('a')) clear |= 0o4000; if (who.includes('g') || who.includes('a')) clear |= 0o2000; mode = (mode & ~clear) | bits; }
  }
  return mode;
}
function eachTarget(c, files, rec, fn) {
  let code = 0;
  for (const a of files) {
    const p = real(c.s, P(c, a)); const n = lget(c.s, p) || (devNode(c.s, p) ? null : null);
    if (!n) { c.err(`${c.name}: cannot access '${a}': No such file or directory\n`); code = 1; continue; }
    if (c.env.user !== 'root' && n.u !== c.env.user) { c.err(`${c.name}: changing permissions of '${a}': Operation not permitted\n`); code = 1; continue; }
    fn(n, p);
    if (rec && n.t === 'd') for (const k of Object.keys(c.s.fs)) if (k.startsWith(p + '/')) fn(lget(c.s, k), k);
  }
  return code;
}
CMD.chmod = c => {
  const { o, rest } = getopt(c.a.map(x => /^-[rwxXst]+$/.test(x) ? 'MODE' + x : x), 'Rvcf', { reference: 1 }); const r2 = rest.map(x => x.startsWith('MODE') ? x.slice(4) : x);
  if (r2.length < 2) throw err(`missing operand after '${r2[0] || ''}'`);
  const spec = r2[0];
  return eachTarget(c, r2.slice(1), o.R, (n) => { if (n.t === 'l') return; let m; if (/^[0-7]{1,4}$/.test(spec)) { m = parseInt(spec, 8); if (spec.length < 4 && n.t === 'd') m |= n.mode & 0o6000; } else m = symbolicMode(spec, n.mode & 0o7777, n.t === 'd'); n.mode = m; if (n.acl && n.acl.mask != null) n.acl.mask = (m >> 3) & 7; });
};
function parseOwner(c, spec) { let u = spec, g = null; const m = spec.match(/^([^:.]*)[:.](.*)$/); if (m) { u = m[1]; g = m[2]; } if (u && !c.s.users[u]) { const byId = Object.keys(c.s.users).find(k => String(c.s.users[k].uid) === u); if (byId) u = byId; else throw err(`invalid user: '${spec}'`); } if (g && !c.s.groups[g]) throw err(`invalid group: '${spec}'`); if (m && m[2] === '' && u) g = primaryGroup(c.s, u); return { u, g }; }
CMD.chown = c => { const { o, rest } = getopt(c.a, 'Rvchf', { reference: 1 }); if (rest.length < 2) throw err(`missing operand after '${rest[0] || ''}'`); if (c.env.user !== 'root') throw err(`changing ownership of '${rest[1]}': Operation not permitted`); const { u, g } = parseOwner(c, rest[0]); return eachTarget(c, rest.slice(1), o.R, n => { if (u) n.u = u; if (g) n.g = g; if (n.t === 'f') n.mode &= ~0o6000 | (n.mode & 0o1000); }); };
CMD.chgrp = c => { const { o, rest } = getopt(c.a, 'Rvcf'); if (rest.length < 2) throw err('missing operand'); if (!c.s.groups[rest[0]]) throw err(`invalid group: '${rest[0]}'`); return eachTarget(c, rest.slice(1), o.R, n => { n.g = rest[0]; }); };
function aclSpecParse(spec) { const m = spec.match(/^(u|user|g|group|m|mask|o|other|d|default):?([^:]*)?(?::([rwxX0-7-]*))?$/); return m; }
CMD.setfacl = c => {
  const { o, rest } = getopt(c.a, 'm:x:bkRdn', { 'remove-all': 0, modify: 1, remove: 1, test: 0 });
  const mods = arr(o.m || o.modify); const rms = arr(o.x || o.remove); const files = rest;
  if (!files.length) throw err('Usage: setfacl [-bkndRLP] { -m|-M|-x|-X ... } file ...');
  return eachTarget(c, files, o.R, (n) => {
    if (o.b || o['remove-all']) { n.acl = null; return; } if (o.k && n.acl) delete n.acl.def;
    for (const list of mods) for (let spec of String(list).split(',')) {
      let def = !!o.d; if (/^d(efault)?:/.test(spec)) { def = true; spec = spec.replace(/^d(efault)?:/, ''); }
      const parts = spec.split(':'); let [k, who, perm] = parts; if (parts.length === 2 && /^(o|other|m|mask)$/.test(k)) { perm = who; who = ''; }
      if (perm == null) throw err(`Option -m: Invalid argument near character ${spec.length + 1}`);
      const bits = permBits(perm);
      if (!n.acl) n.acl = { u: {}, g: {}, mask: null };
      const tgt = def ? (n.acl.def = n.acl.def || { u: {}, g: {}, mask: null }) : n.acl;
      if (/^u(ser)?$/.test(k)) { if (who) { if (!c.s.users[who]) throw err(`Option -m: Invalid argument near character 3`); tgt.u[who] = bits; } else if (!def) n.mode = (n.mode & ~0o700) | (bits << 6); }
      else if (/^g(roup)?$/.test(k)) { if (who) { if (!c.s.groups[who]) throw err(`Option -m: Invalid argument near character 3`); tgt.g[who] = bits; } else if (!def) n.mode = (n.mode & ~0o070) | (bits << 3); }
      else if (/^o(ther)?$/.test(k)) { if (!def) n.mode = (n.mode & ~0o007) | bits; }
      else if (/^m(ask)?$/.test(k)) { tgt.mask = bits; tgt.maskSet = true; continue; }
      if (!o.n && !tgt.maskSet) { let mk = (n.mode >> 3) & 7; for (const x in tgt.u) mk |= tgt.u[x]; for (const x in tgt.g) mk |= tgt.g[x]; tgt.mask = mk; }
    }
    for (const list of rms) for (let spec of String(list).split(',')) { const [k, who] = spec.split(':'); if (!n.acl) continue; if (/^u/.test(k)) delete n.acl.u[who]; if (/^g/.test(k)) delete n.acl.g[who]; }
    if (n.acl && !Object.keys(n.acl.u).length && !Object.keys(n.acl.g).length && !n.acl.def) n.acl = null;
    else if (n.acl && !n.acl.maskSet) { let mk = (n.mode >> 3) & 7; for (const x in n.acl.u) mk |= n.acl.u[x]; for (const x in n.acl.g) mk |= n.acl.g[x]; n.acl.mask = mk; }
  });
};
CMD.getfacl = c => {
  const files = c.a.filter(x => x[0] !== '-'); let code = 0; const out = [];
  for (const a of files) {
    const n = get(c.s, P(c, a)); if (!n) { c.err(`getfacl: ${a}: No such file or directory\n`); code = 1; continue; }
    if (P(c, a).startsWith('/')) c.err(`getfacl: Removing leading '/' from absolute path names\n`);
    const L = [`# file: ${P(c, a).replace(/^\//, '')}`, `# owner: ${n.u}`, `# group: ${n.g}`];
    const sp = (n.mode & 0o7000) ? `# flags: ${n.mode & 0o4000 ? 's' : '-'}${n.mode & 0o2000 ? 's' : '-'}${n.mode & 0o1000 ? 't' : '-'}` : null; if (sp) L.push(sp);
    const eff = (b) => n.acl && n.acl.mask != null && (b & ~n.acl.mask) ? `\t#effective:${bitsStr(b & n.acl.mask)}` : '';
    L.push(`user::${bitsStr((n.mode >> 6) & 7)}`);
    if (n.acl) for (const u in n.acl.u) L.push(`user:${u}:${bitsStr(n.acl.u[u])}${eff(n.acl.u[u])}`);
    L.push(`group::${bitsStr((n.mode >> 3) & 7)}${n.acl ? eff((n.mode >> 3) & 7) : ''}`);
    if (n.acl) for (const g in n.acl.g) L.push(`group:${g}:${bitsStr(n.acl.g[g])}${eff(n.acl.g[g])}`);
    if (n.acl && n.acl.mask != null) L.push(`mask::${bitsStr(n.acl.mask)}`);
    L.push(`other::${bitsStr(n.mode & 7)}`);
    if (n.acl && n.acl.def) { const d = n.acl.def; L.push(`default:user::${bitsStr((n.mode >> 6) & 7)}`); for (const u in d.u) L.push(`default:user:${u}:${bitsStr(d.u[u])}`); L.push(`default:group::${bitsStr((n.mode >> 3) & 7)}`); for (const g in d.g) L.push(`default:group:${g}:${bitsStr(d.g[g])}`); if (d.mask != null) L.push(`default:mask::${bitsStr(d.mask)}`); L.push(`default:other::${bitsStr(n.mode & 7)}`); }
    out.push(L.join('\n') + '\n');
  }
  c.out(out.join('\n')); return code;
};
// ---------- archives ----------
function tarCollect(s, root, rel, out) { const n = lget(s, root); if (!n) return; out.push({ p: rel, t: n.t, mode: n.mode, u: n.u, g: n.g, c: n.c, tgt: n.tgt, sz: n.sz }); if (n.t === 'd') for (const k of children(s, root)) tarCollect(s, jp(root, k), rel + '/' + k, out); }
CMD.tar = c => {
  let a = c.a.slice(); if (a[0] && a[0][0] !== '-' && /^[cxtvfzjJpaCrSu]+$/.test(a[0])) a[0] = '-' + a[0];
  const { o, rest } = getopt(a, 'cxtvf:zjJpaC:Pr', { gzip: 0, bzip2: 0, xz: 0, create: 0, extract: 0, list: 0, file: 1, directory: 1, 'auto-compress': 0, verbose: 0, selinux: 0, acls: 0, xattrs: 0 });
  const file = o.f || o.file; if (!file) throw err("Refusing to read archive contents from terminal (missing -f option?)", 2);
  const fp = P(c, file);
  if (o.c || o.create) {
    if (!rest.length) throw err('Cowardly refusing to create an empty archive', 2);
    let comp = o.z || o.gzip ? 'GZ' : o.j || o.bzip2 ? 'BZ2' : o.J || o.xz ? 'XZ' : null;
    if (o.a || o['auto-compress']) comp = /\.(tgz|gz)$/.test(file) ? 'GZ' : /\.(tbz2?|bz2)$/.test(file) ? 'BZ2' : /\.(txz|xz)$/.test(file) ? 'XZ' : null;
    if (comp === 'BZ2' && !pkgInstalled(c.s, 'bzip2')) throw err('bzip2: Cannot exec: No such file or directory', 2);
    const ents = []; const base = o.C || o.directory ? P(c, o.C || o.directory) : c.env.cwd; let warned = false;
    for (const r of rest) { const p = r[0] === '/' ? norm(r) : norm(base + '/' + r); if (!lget(c.s, real(c.s, p))) { c.err(`tar: ${r}: Cannot stat: No such file or directory\n`); continue; } const rel = r[0] === '/' ? norm(r).slice(1) : r.replace(/\/$/, ''); if (r[0] === '/' && !warned) { c.err("tar: Removing leading `/' from member names\n"); warned = true; } tarCollect(c.s, real(c.s, p), rel, ents); }
    if (o.v || o.verbose) c.out(ents.map(e => e.p + (e.t === 'd' ? '/' : '')).join('\n') + '\n');
    const body = 'TARv1\n' + JSON.stringify(ents);
    writeFile(c.s, c.env, fp, comp ? comp + ':' + body : body);
    return 0;
  }
  const raw = readFile(c.s, fp, c.env); const m = raw.match(/^(?:(GZ|BZ2|XZ):)?TARv1\n([\s\S]*)$/); if (!m) throw err('This does not look like a tar archive', 2);
  const ents = JSON.parse(m[2]);
  if (o.t || o.list) { c.out(ents.map(e => (o.v ? `${modeStr(e)} ${e.u}/${e.g} ${String(fsize(e)).padStart(8)} 2026-12-02 09:00 ` : '') + e.p + (e.t === 'd' ? '/' : '')).join('\n') + '\n'); return 0; }
  if (o.x || o.extract) {
    const base = o.C || o.directory ? P(c, o.C || o.directory) : c.env.cwd; if (!get(c.s, base)) throw err(`${o.C}: Cannot open: No such file or directory`, 2);
    for (const e of ents) { const p = norm(base + '/' + e.p); if (o.v) c.line(e.p + (e.t === 'd' ? '/' : '')); if (e.t === 'd') { mkdirp(c.s, c.env, p); const n = get(c.s, p); n.mode = e.mode; if (c.env.user === 'root') { n.u = e.u; n.g = e.g; } } else { mkdirp(c.s, c.env, dirname(p)); rmPath(c.s, p); const n = create(c.s, c.env, p, e.t, { c: e.c, tgt: e.tgt, sz: e.sz }); n.mode = e.mode & (o.p || c.env.user === 'root' ? 0o7777 : ~umaskOf(c.env)); if (c.env.user === 'root') { n.u = e.u; n.g = e.g; } } }
    return 0;
  }
  throw err('You must specify one of the \'-Acdtrux\', \'--delete\' or \'--test-label\' options', 2);
};
function compressCmd(tag, ext, inverse) { return c => { const { o, rest } = getopt(c.a, 'dkfvc9'); const dec = inverse || o.d; for (const f of rest) { const p = P(c, f); const t = readFile(c.s, p, c.env); if (dec) { if (!t.startsWith(tag + ':')) throw err(`${f}: not in ${ext.slice(1)} format`); const np = p.endsWith(ext) ? p.slice(0, -ext.length) : p + '.out'; writeFile(c.s, c.env, np, t.slice(tag.length + 1)); if (!o.k) rmPath(c.s, real(c.s, p)); } else { if (o.c) { c.out(tag + ':' + t); continue; } writeFile(c.s, c.env, p + ext, tag + ':' + t); if (!o.k) rmPath(c.s, real(c.s, p)); } } }; }
CMD.gzip = compressCmd('GZ', '.gz'); CMD.gunzip = compressCmd('GZ', '.gz', true); CMD.bzip2 = compressCmd('BZ2', '.bz2'); CMD.bunzip2 = compressCmd('BZ2', '.bz2', true); CMD.xz = compressCmd('XZ', '.xz'); CMD.unxz = compressCmd('XZ', '.xz', true);
CMD.zip = c => { const [z, ...fs] = c.a.filter(x => x[0] !== '-'); writeFile(c.s, c.env, P(c, z), 'ZIP:' + fs.join(',')); fs.forEach(f => c.line(`  adding: ${f} (deflated 42%)`)); };
