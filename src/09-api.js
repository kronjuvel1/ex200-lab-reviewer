// ===================== PUBLIC API =====================
function promptOf(s) { if (s.rescue) return rescuePrompt(s); if (!s.sh) s.sh = freshShell(s); const e = s.sh; const cwd = e.cwd === e.home ? '~' : e.cwd === '/' ? '/' : basename(e.cwd); return `[${e.user}@${shortHost(s)} ${cwd}]${e.user === 'root' ? '#' : '$'} `; }
function toOut(r) { const out = []; if (r.e) out.push({ t: 'e', s: r.e }); if (r.o) out.push({ t: 'o', s: r.o }); return out; }
function finishRun(s, io, r) {
  const res = { out: io.out, code: r ? r.code || 0 : 0 };
  if (r && r.ask) res.pending = { ask: r.ask, k: r.k };
  if (r && r.edit) res.edit = r.edit;
  if (r && r.clear) res.clear = true;
  if (r && r.rebooted) res.rebooted = true;
  res.prompt = promptOf(s); return res;
}
function handleExit(s, io, x) {
  const e = s.sh;
  if (e.stack.length) { const st = e.stack.pop(); Object.assign(e, st); io.out.push({ t: 'o', s: 'logout\n' }); }
  else io.out.push({ t: 'o', s: 'logout\n(You are already the top-level root shell — the simulator keeps you logged in.)\n' });
}
function run(s, text) {
  if (s.rescue) return rescueRun(s, text);
  const io = { out: [], heredocs: [], interactive: true };
  if (!s.sh) s.sh = freshShell(s);
  const t = text.replace(/\s+$/, '');
  if (t.trim()) { s.hist.push(t.split('\n')[0] + (t.includes('\n') ? ' …' : '')); if (s.hist.length > 500) s.hist.shift(); }
  try { const r = execText(s, s.sh, t, io); return finishRun(s, io, r); }
  catch (x) {
    if (x instanceof ExitSig) { handleExit(s, io, x); return finishRun(s, io, null); }
    if (x instanceof RetSig) return finishRun(s, io, { code: x.code });
    if (x instanceof ShErr) { io.out.push({ t: 'e', s: 'bash: ' + x.message + '\n' }); return finishRun(s, io, { code: x.code || 2 }); }
    io.out.push({ t: 'e', s: 'simulator error: ' + x.message + '\n' }); return finishRun(s, io, { code: 1 });
  }
}
function answer(s, pending, text) {
  const io = { out: [], heredocs: [] };
  try { const r = pending.k(text) || { code: 0 }; io.out.push(...toOut(r)); return finishRun(s, io, r); }
  catch (x) {
    if (x instanceof ExitSig) { handleExit(s, io, x); return finishRun(s, io, null); }
    if (x instanceof ShErr) { io.out.push({ t: 'e', s: x.message + '\n' }); return finishRun(s, io, { code: 1 }); }
    io.out.push({ t: 'e', s: 'simulator error: ' + x.message + '\n' }); return finishRun(s, io, { code: 1 });
  }
}
function needsMore(text) {
  const hm = [...text.matchAll(/<<-?\s*(['"]?)(\w+)\1/g)];
  if (hm.length) { const lines = text.split('\n'); const last = hm[hm.length - 1]; const delim = last[2]; const idx = lines.findIndex(l => l.includes(last[0])); const rest = lines.slice(idx + 1).map(l => l.replace(/^\t+/, '')); if (!rest.includes(delim)) return 'heredoc'; }
  if (/\\$/.test(text)) return 'cont';
  try { tokenize(text.replace(/<<-?\s*(['"]?)\w+\1[\s\S]*/, '')); } catch (e) { if (/matching/.test(e.message)) return 'quote'; }
  try { parseBlock(splitStatements(text), 0, []); } catch (e) { if (/unexpected end of file|expected `then'|expected `do'|missing/.test(e.message)) return 'block'; }
  return null;
}
function saveEdit(s, edit, text) {
  if (edit.kind === 'grub') { const r = grubBootEdited(s, text); return Object.assign({ rebooted: r.ok }, r); }
  if (!text.endsWith('\n') && text.length) text += '\n';
  if (edit.kind === 'crontab') { const bad = cronValidate(text); if (bad) return { ok: false, msg: 'crontab: installing new crontab\n' + bad + '\nDo you want to retry the same edit? (fix the line and save again)' }; s.cron[edit.user] = text; return { ok: true, msg: 'crontab: installing new crontab' }; }
  if (edit.ro) return { ok: false, msg: `E45: this simulator manages ${edit.path} for you — use ${MANAGED[edit.path]}` };
  const env = s.sh;
  try {
    if (edit.mkdirs) mkdirp(s, env, dirname(edit.path));
    if (!get(s, dirname(edit.path))) return { ok: false, msg: `"${edit.path}" E212: Can't open file for writing (the directory does not exist)` };
    const old = tryRead(s, edit.path); const existed = !!get(s, edit.path);
    writeFile(s, env, edit.path, text);
    if (edit.kind === 'sudoers') { const { errors } = sudoersParse(s); if (errors.length) { if (existed) writeFile(s, env, edit.path, old); else rmPath(s, real(s, edit.path)); return { ok: false, msg: `visudo: >>> ${errors[0].split('\n')[0]} <<<\nWhat now? (fix the syntax and save again)` }; } if (!existed) get(s, edit.path).mode = 0o440; }
    return { ok: true, msg: `"${edit.path}" ${linesOf(text).length}L, ${text.length}B written` };
  } catch (x) { return { ok: false, msg: x.message }; }
}
// ---------- grading helpers ----------
function mkH(s) {
  const H = {
    get: p => get(s, p), lget: p => lget(s, p), read: p => tryRead(s, p), user: n => s.users[n], group: n => s.groups[n],
    inGroup: (u, g) => !!s.users[u] && userGroups(s, u).includes(g), svc: n => s.svc[n] || { en: false, act: false }, pkg: n => pkgInstalled(s, n),
    ctx: p => (get(s, p) || {}).ctx, policy: p => policyCtx(s, p), canon: d => canon(s, d), fsys: d => s.fsys[canon(s, d)], lv: k => s.lvs[k], vg: v => vgInfo(s, v),
    mountAt: mp => s.mounts.find(m => m.mp === mp), fstab: () => fstabEntries(s), access: (u, p, w) => canAccess(s, u, get(s, p), w), sudo: u => sudoRule(s, u),
    cron: u => s.cron[u], resolve: h => resolveHost(s, h), host: () => curHostname(s), staticHost: () => (tryRead(s, '/etc/hostname') || '').trim(), keyAuth: (a, b) => sshKeyAuth(s, a, b), journalConf: () => journalConf(s),
    files: (dir) => Object.keys(s.fs).filter(k => k.startsWith(dir + '/') && lget(s, k).t === 'f'), partsOf: d => (s.disks[d] ? s.disks[d].parts.map(p => ({ dev: partDev(d, p.n), size: p.end - p.start, type: p.type })) : []), bsize: d => bsize(s, canon(s, d)),
    seport: (p) => sePortHas(s, 'http_port_t', p), autofs: p => autofsResolve(s, p), repos: () => activeRepos(s),
    run: (line, asUser) => { const c2 = clone(s); c2.sh = freshShell(c2); if (asUser && asUser !== 'root') { const U = c2.users[asUser]; Object.assign(c2.sh, { user: asUser, home: U.home, cwd: U.home, uid: U.uid }); } const r = run(c2, line); return { out: r.out.map(x => x.s).join(''), stdout: r.out.filter(x => x.t === 'o').map(x => x.s).join(''), code: r.code, s: c2 }; },
  };
  return H;
}
function grade(s, task) {
  const doCheck = (m) => { try { return task.check(m, mkH(m)); } catch (e) { return [['Checker could not evaluate the machine (' + e.message + ')', false]]; } };
  const live = doCheck(clone(s));
  let after = null, bootErrs = [];
  if (task.persist) { const b = clone(s); bootErrs = boot(b); after = doCheck(b); }
  const items = live.map((it, i) => ({ label: it[0], live: !!it[1], boot: after ? !!(after[i] && after[i][1]) : null }));
  const pass = items.every(x => x.live && x.boot !== false) && !bootErrs.length;
  return { items, bootErrs, pass };
}
function serialize(s) { return JSON.stringify(s); }
function deserialize(t) { const s = JSON.parse(t); return s && s.v === 3 ? s : null; }
function complete(s, line) {
  const m = line.match(/(\S*)$/); const word = m[1]; const before = line.slice(0, line.length - word.length);
  const first = !before.trim() || /(\||&&|;|\bsudo)\s*$/.test(before);
  let cands = [];
  if (first && !word.includes('/')) cands = Object.keys(CMD).concat(Object.keys(ALIASES).filter(k => !/\s/.test(k))).filter(k => k.startsWith(word) && !k.startsWith('__') && !/_mk|_set/.test(k)).map(k => k + ' ');
  else { const env = s.sh; const exp = word.replace(/^~(?=\/|$)/, env.home); const dpart = exp.includes('/') ? exp.slice(0, exp.lastIndexOf('/') + 1) : ''; const base = exp.slice(dpart.length); const dir = abs(env, dpart || '.'); const n = get(s, dir) || devNode(s, dir); if (n && n.t === 'd') cands = children(s, real(s, dir) || dir).filter(k => k.startsWith(base) && (base[0] === '.' || k[0] !== '.')).map(k => { const full = jp(real(s, dir) || dir, k); const cn = get(s, full) || devNode(s, full); return (word.startsWith('~') ? word.slice(0, word.length - base.length) : dpart) + k + (cn && cn.t === 'd' ? '/' : ' '); }); }
  cands = [...new Set(cands)].sort();
  let common = cands[0] || ''; for (const c of cands) { let i = 0; while (i < common.length && c[i] === common[i]) i++; common = common.slice(0, i); }
  return { before, word, cands, common };
}
function hardReset(s, toGrub) {
  const io = { out: [{ t: 'o', s: '\n[Power cycle: the VM console reset button was pressed]\n' }], heredocs: [] };
  s.rescue = null;
  if (toGrub || s.grubPause) { const g = grubAsk(s); io.out.push({ t: 'o', s: g.o }); return finishRun(s, io, { ask: g.ask, k: g.k }); }
  const r = normalBoot(s, null); io.out.push({ t: 'o', s: r.o }); return finishRun(s, io, { rebooted: true });
}
function grubCancel(s) { return normalBoot(s, null).o; }
const API = { newMachine, complete, grubCancel, hardReset, coach: (s, task) => { try { return coach(s, task, grade(s, task)); } catch (e) { return []; } }, run, answer, needsMore, saveEdit, grade, boot, clone, promptOf, serialize, deserialize, mkH,
  _: { get, lget, writeFile, readFile, mkdirp, create, addUser, installPkg, relabel, policyCtx, canon, lvDev, uuid, rhex, phash, today, FP_REPO, REPO_BASE, WORDS, fstabEntries, autofsResolve, journalConf, sePortHas, unitKey, parseRepos, activeRepos, mountOne, httpdDocRoot, norm, KVER } };
