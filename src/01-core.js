// ===================== CORE: state, filesystem, users =====================
const clone = o => JSON.parse(JSON.stringify(o));
class ShErr extends Error { constructor(m, code = 1) { super(m); this.code = code; } }
class ExitSig { constructor(code) { this.code = code; } }
class RetSig { constructor(code) { this.code = code; } }
const err = (m, c) => new ShErr(m, c);
const KVER = '6.12.0-55.el10.x86_64';
const OSNAME = 'Red Hat Enterprise Linux';
const OSREL = 'Red Hat Enterprise Linux release 10.0 (Coughlan)';
const MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
const DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const p2 = n => String(n).padStart(2, '0');
function uuid() { return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, () => Math.floor(Math.random() * 16).toString(16)); }
function rhex(n) { let s = ''; for (let i = 0; i < n; i++) s += Math.floor(Math.random() * 16).toString(16); return s; }
function phash(p) { let h = 5381; for (const c of String(p)) h = ((h * 33) ^ c.charCodeAt(0)) >>> 0; return '$6$rhcsa$' + h.toString(36) + 'Xk' + (h % 977).toString(36); }
function d8(t) { return new Date(t * 1000); }
function lsDate(t) { const d = d8(t); return MON[d.getUTCMonth()] + ' ' + String(d.getUTCDate()).padStart(2, ' ') + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()); }
function longDate(t) { const d = d8(t); return DOW[d.getUTCDay()] + ' ' + MON[d.getUTCMonth()] + ' ' + String(d.getUTCDate()).padStart(2, ' ') + ' ' + p2(d.getUTCHours()) + ':' + p2(d.getUTCMinutes()) + ':' + p2(d.getUTCSeconds()) + ' ' + d.getUTCFullYear(); }

function norm(p) { const out = []; for (const seg of p.split('/')) { if (!seg || seg === '.') continue; if (seg === '..') out.pop(); else out.push(seg); } return '/' + out.join('/'); }
function dirname(p) { if (p === '/') return '/'; const i = p.lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); }
function basename(p) { return p === '/' ? '/' : p.slice(p.lastIndexOf('/') + 1); }
function abs(env, p) { if (p == null || p === '') return env.cwd; return norm(p[0] === '/' ? p : env.cwd + '/' + p); }
function jp(d, n) { return d === '/' ? '/' + n : d + '/' + n; }

// ---------- inode filesystem ----------
function mkIno(s, t, props) { const i = s.nextIno++; s.ino[i] = Object.assign({ t, mode: t === 'd' ? 0o755 : 0o644, u: 'root', g: 'root', c: '', ctx: null, acl: null, nl: 1, mt: s.clock }, props || {}); return i; }
function lget(s, p) { const i = s.fs[p]; return i !== undefined ? s.ino[i] : null; }
function real(s, p, depth) {
  depth = depth || 0; if (depth > 20) return null;
  const parts = p.split('/').filter(Boolean); let cur = '/';
  for (let k = 0; k < parts.length; k++) {
    const nxt = jp(cur, parts[k]); const n = lget(s, nxt);
    if (n && n.t === 'l') { const tgt = n.tgt[0] === '/' ? n.tgt : jp(dirname(nxt), n.tgt); const r = real(s, norm(tgt), depth + 1); cur = r || norm(tgt); }
    else cur = nxt;
  }
  return cur;
}
function get(s, p) { const r = real(s, p); if (!r) return null; let n = lget(s, r); if (!n && typeof autofsTouch === 'function' && autofsTouch(s, r)) n = lget(s, r); return n; }
function children(s, dir) {
  const pre = dir === '/' ? '/' : dir + '/'; const out = [];
  for (const k in s.fs) { if (k !== '/' && k.startsWith(pre) && k.indexOf('/', pre.length) < 0) out.push(k.slice(pre.length)); }
  if (dir === '/dev') { for (const d of allBlock(s)) if (dirname(d) === '/dev') out.push(basename(d)); out.push('null', 'zero', 'random', 'urandom', 'mapper'); for (const v in s.vgs) out.push(v); }
  if (dir === '/dev/mapper') { for (const d of allBlock(s)) if (d.startsWith('/dev/mapper/')) out.push(basename(d)); out.push('control'); }
  if (dir.startsWith('/dev/') && s.vgs[basename(dir)] && dirname(dir) === '/dev') { for (const k in s.lvs) if (k.split('/')[0] === basename(dir)) out.push(k.split('/')[1]); }
  return [...new Set(out)].sort((a, b) => a.localeCompare(b));
}
function devNode(s, p) {
  if (!p.startsWith('/dev/')) return null;
  if (['/dev/null', '/dev/zero', '/dev/random', '/dev/urandom'].includes(p)) return { t: 'c', mode: 0o666, u: 'root', g: 'root', c: '', ctx: 'null_device_t', nl: 1, mt: s.clock };
  if (p === '/dev/mapper' || (s.vgs[basename(p)] && dirname(p) === '/dev')) return { t: 'd', mode: 0o755, u: 'root', g: 'root', ctx: 'device_t', nl: 2, mt: s.clock };
  const c = canon(s, p); if (blockExists(s, c)) return { t: 'b', mode: 0o660, u: 'root', g: 'disk', c: '', ctx: 'fixed_disk_device_t', nl: 1, mt: s.clock };
  return null;
}
function anyNode(s, p) { return get(s, p) || devNode(s, real(s, p) || p); }

function umaskOf(env) { return env && env.umask != null ? env.umask : 0o022; }
function primaryGroup(s, user) { const u = s.users[user]; if (!u) return 'root'; for (const g in s.groups) if (s.groups[g].gid === u.gid) return g; return String(u.gid); }
function create(s, env, p, t, props) {
  const rp = jp(real(s, dirname(p)), basename(p));
  const par = lget(s, dirname(rp));
  if (!par) throw err(`cannot create '${p}': No such file or directory`);
  if (par.t !== 'd') throw err(`cannot create '${p}': Not a directory`);
  if (env && env.user !== 'root' && !canAccess(s, env.user, par, 'w')) throw err(`cannot create '${p}': Permission denied`);
  const base = t === 'd' ? 0o777 : 0o666;
  const user = env ? env.user : 'root';
  const g = (par.mode & 0o2000) ? par.g : primaryGroup(s, user);
  const i = mkIno(s, t, Object.assign({ mode: base & ~umaskOf(env), u: user, g, ctx: par.ctx || 'default_t' }, props || {}));
  const n = s.ino[i];
  if (t === 'd' && (par.mode & 0o2000)) n.mode |= 0o2000;
  if (par.acl && par.acl.def) { n.acl = { u: clone(par.acl.def.u || {}), g: clone(par.acl.def.g || {}), mask: par.acl.def.mask || null }; if (t === 'd') n.acl.def = clone(par.acl.def); }
  s.fs[rp] = i; onWrite(s, rp); return n;
}
function mkdirp(s, env, p, mode) {
  const parts = p.split('/').filter(Boolean); let cur = '/';
  for (const seg of parts) { cur = jp(cur, seg); const n = get(s, cur); if (!n) create(s, env, cur, 'd', mode != null ? { mode } : null); else if (n.t !== 'd') throw err(`cannot create directory '${p}': Not a directory`); }
  return get(s, p);
}
function readFile(s, p, env) {
  const r = real(s, p) || p;
  if (r === '/etc/passwd') return passwdText(s);
  if (r === '/etc/group') return groupText(s);
  if (r === '/etc/shadow') { if (env && env.user !== 'root') throw err(`${p}: Permission denied`); return shadowText(s); }
  if (r === '/proc/cmdline') return s.cmdline + '\n';
  if (r === '/proc/sys/kernel/hostname' || r === '/proc/sys/kernel/hostname') return curHostname(s) + '\n';
  if (r === '/dev/null') return '';
  const n = get(s, r);
  if (!n) { if (devNode(s, r)) return ''; throw err(`${p}: No such file or directory`); }
  if (n.t === 'd') throw err(`${p}: Is a directory`);
  if (env && env.user !== 'root' && !canAccess(s, env.user, n, 'r')) throw err(`${p}: Permission denied`);
  return n.c || '';
}
function tryRead(s, p) { try { return readFile(s, p); } catch (e) { return null; } }
const MANAGED = { '/etc/passwd': 'useradd/usermod/userdel', '/etc/group': 'groupadd/groupmod/gpasswd/usermod -aG', '/etc/shadow': 'passwd/chage', '/proc/cmdline': 'grubby (and reboot)' };
function writeFile(s, env, p, content, append) {
  const rp = real(s, p) || norm(p);
  if (rp === '/dev/null') return;
  if (MANAGED[rp]) throw err(`${p}: this simulator generates this file — use ${MANAGED[rp]} instead`);
  let n = lget(s, rp);
  if (!n) n = create(s, env, rp, 'f');
  else {
    if (n.t === 'd') throw err(`${p}: Is a directory`);
    if (n.attr && (n.attr.includes('i') || (n.attr.includes('a') && !append))) throw err(`${p}: Operation not permitted`);
    if (env && env.user !== 'root' && !canAccess(s, env.user, n, 'w')) throw err(`${p}: Permission denied`);
  }
  n.c = append ? (n.c || '') + content : content; delete n.sz; n.mt = s.clock; onWrite(s, rp);
}
function onWrite(s, rp) {
  if (rp.startsWith('/etc/systemd/system/')) s.unitDirty = true;
  if (rp === '/etc/fstab') s.fstabDirty = true;
}
function rmPath(s, p) { const pre = p + '/'; for (const k of Object.keys(s.fs)) if (k === p || k.startsWith(pre)) { const i = s.fs[k]; delete s.fs[k]; if (s.ino[i]) { s.ino[i].nl--; if (s.ino[i].nl <= 0) delete s.ino[i]; } } }
function fsize(n) { if (n.t === 'd') return 6 + 0; if (n.t === 'l') return n.tgt.length; return n.sz != null ? n.sz : (n.c || '').length; }

// ---------- permissions / ACL ----------
function userGroups(s, user) { const u = s.users[user]; if (!u) return []; return [primaryGroup(s, user), ...(u.groups || [])]; }
function permBits(str) { if (/^[0-7]$/.test(str)) return +str; let b = 0; if (str.includes('r')) b |= 4; if (str.includes('w')) b |= 2; if (/x/i.test(str)) b |= 1; return b; }
function bitsStr(b) { return (b & 4 ? 'r' : '-') + (b & 2 ? 'w' : '-') + (b & 1 ? 'x' : '-'); }
function canAccess(s, user, n, want) {
  if (!n) return false; if (user === 'root') return want !== 'x' || n.t === 'd' || (n.mode & 0o111) !== 0;
  const w = want === 'r' ? 4 : want === 'w' ? 2 : 1;
  const acl = n.acl;
  if (n.u === user) return ((n.mode >> 6) & w) !== 0;
  if (acl && acl.u && acl.u[user] != null) { const m = acl.mask != null ? acl.mask : 7; return (acl.u[user] & m & w) !== 0; }
  const gs = userGroups(s, user);
  let gmatch = false, gok = false; const m = acl && acl.mask != null ? acl.mask : 7;
  if (gs.includes(n.g)) { gmatch = true; if (((n.mode >> 3) & w) && (!acl || (m & w))) gok = true; }
  if (acl && acl.g) for (const g in acl.g) if (gs.includes(g)) { gmatch = true; if (acl.g[g] & m & w) gok = true; }
  if (gmatch) return gok;
  return (n.mode & w) !== 0;
}

// ---------- users / groups ----------
function today(s) { return Math.floor(s.clock / 86400); }
function passwdText(s) { return Object.entries(s.users).sort((a, b) => a[1].uid - b[1].uid).map(([n, u]) => `${n}:x:${u.uid}:${u.gid}:${u.gecos || ''}:${u.home}:${u.shell}`).join('\n') + '\n'; }
function groupMembers(s, g) { return Object.keys(s.users).filter(u => (s.users[u].groups || []).includes(g)); }
function groupText(s) { return Object.entries(s.groups).sort((a, b) => a[1].gid - b[1].gid).map(([n, g]) => `${n}:x:${g.gid}:${groupMembers(s, n).join(',')}`).join('\n') + '\n'; }
function shadowText(s) { return Object.entries(s.users).sort((a, b) => a[1].uid - b[1].uid).map(([n, u]) => `${n}:${u.locked ? '!' : ''}${u.pw || (u.uid < 1000 ? '*' : '!!')}:${u.lastchg}:${u.min}:${u.max}:${u.warn}:${u.inact == null ? '' : u.inact}:${u.expire == null ? '' : u.expire}:`).join('\n') + '\n'; }
function loginDefs(s) { const t = tryRead(s, '/etc/login.defs') || ''; const o = {}; for (const l of t.split('\n')) { const m = l.match(/^\s*([A-Z_]+)\s+(\S+)/); if (m) o[m[1]] = m[2]; } return o; }
function addUser(s, name, o) {
  o = o || {};
  const defs = loginDefs(s);
  let uid = o.uid; if (uid == null) { uid = Math.max(+defs.UID_MIN || 1000, ...Object.values(s.users).filter(u => u.uid >= 1000 && u.uid < 60000).map(u => u.uid + 1)); }
  let gid;
  if (o.group) { gid = s.groups[o.group] ? s.groups[o.group].gid : +o.group; }
  else { let g = uid; if (Object.values(s.groups).some(x => x.gid === g)) g = Math.max(1000, ...Object.values(s.groups).filter(x => x.gid >= 1000 && x.gid < 60000).map(x => x.gid + 1)); s.groups[name] = { gid: g }; gid = g; }
  s.users[name] = { uid, gid, gecos: o.gecos || '', home: o.home || '/home/' + name, shell: o.shell || '/bin/bash', groups: o.groups || [], pw: null, locked: false, lastchg: today(s), min: +(defs.PASS_MIN_DAYS || 0), max: +(defs.PASS_MAX_DAYS || 99999), warn: +(defs.PASS_WARN_AGE || 7), inact: null, expire: null };
  if (o.mkhome !== false) {
    const h = s.users[name].home; const pg = primaryGroup(s, name);
    if (!get(s, h)) { mkdirp(s, null, dirname(h)); create(s, null, h, 'd', { mode: 0o700, u: name, g: pg, ctx: 'user_home_dir_t' }); }
    for (const f of children(s, '/etc/skel')) { const src = get(s, '/etc/skel/' + f); if (src.t === 'f' && !get(s, h + '/' + f)) create(s, null, h + '/' + f, 'f', { c: src.c, mode: 0o644, u: name, g: pg, ctx: 'user_home_t' }); }
  }
  return s.users[name];
}
function curHostname(s) { return s.hostname.transient || (tryRead(s, '/etc/hostname') || 'localhost').trim().split('\n')[0] || 'localhost'; }
function shortHost(s) { return curHostname(s).split('.')[0]; }

// ---------- SELinux file context policy ----------
const DEF_FCTX = [
  ['/.*', 'default_t'], ['/', 'root_t'], ['/etc(/.*)?', 'etc_t'], ['/etc/shadow.*', 'shadow_t'], ['/etc/httpd(/.*)?', 'httpd_config_t'], ['/etc/selinux(/.*)?', 'selinux_config_t'],
  ['/etc/ssh(/.*)?', 'etc_t'], ['/etc/sudoers.*', 'etc_t'], ['/etc/systemd/system(/.*)?', 'systemd_unit_file_t'], ['/etc/cron.*', 'system_cron_spool_t'],
  ['/tmp(/.*)?', 'tmp_t'], ['/tmp', 'tmp_t'], ['/var/tmp(/.*)?', 'tmp_t'], ['/root(/.*)?', 'admin_home_t'], ['/root/\\.ssh(/.*)?', 'ssh_home_t'],
  ['/home', 'home_root_t'], ['/home/[^/]+', 'user_home_dir_t'], ['/home/[^/]+/.+', 'user_home_t'], ['/home/[^/]+/\\.ssh(/.*)?', 'ssh_home_t'],
  ['/var(/.*)?', 'var_t'], ['/var/log(/.*)?', 'var_log_t'], ['/var/www(/.*)?', 'httpd_sys_content_t'], ['/var/www/cgi-bin(/.*)?', 'httpd_sys_script_exec_t'],
  ['/var/ftp(/.*)?', 'public_content_t'], ['/var/spool/cron(/.*)?', 'user_cron_spool_t'], ['/var/lib(/.*)?', 'var_lib_t'],
  ['/usr(/.*)?', 'usr_t'], ['/usr/bin(/.*)?', 'bin_t'], ['/usr/sbin(/.*)?', 'bin_t'], ['/usr/local/bin(/.*)?', 'bin_t'], ['/usr/lib(/.*)?', 'lib_t'], ['/usr/share(/.*)?', 'usr_t'],
  ['/srv(/.*)?', 'var_t'], ['/mnt(/.*)?', 'mnt_t'], ['/media(/.*)?', 'mnt_t'], ['/opt(/.*)?', 'usr_t'], ['/boot(/.*)?', 'boot_t'], ['/proc(/.*)?', 'proc_t'], ['/run(/.*)?', 'var_run_t'], ['/dev(/.*)?', 'device_t'],
];
function stemLen(spec) { const m = spec.match(/^[^\\.*+?()[\]^$|]*/); return m ? m[0].length : 0; }
function specRe(spec) { try { return new RegExp('^(?:' + spec + ')$'); } catch (e) { return null; } }
function policyCtx(s, p) {
  for (let k = s.se.fctx.length - 1; k >= 0; k--) { const r = specRe(s.se.fctx[k].spec); if (r && r.test(p)) return s.se.fctx[k].type; }
  let best = null, bl = -1, bt = -1;
  for (const [spec, type] of DEF_FCTX) { const r = specRe(spec); if (r && r.test(p)) { const sl = stemLen(spec); if (sl > bl || (sl === bl && spec.length > bt)) { best = type; bl = sl; bt = spec.length; } } }
  return best || 'default_t';
}
function fullCtx(type, user) { return (user || 'system_u') + ':object_r:' + type + ':s0'; }
