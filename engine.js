const RH = (function(){
"use strict";
// ---- 01-core.js ----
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

// ---- 02-system.js ----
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

// ---- 03-shell.js ----
// ===================== SHELL: tokenizer, expansion, control flow, pipelines =====================
const OPS = ['2>&1', '1>&2', '>&2', '&>>', '&>', '2>>', '2>', '1>>', '1>', '<<<', '<<-', '<<', '>>', '>|', '&&', '||', '>', '<', '|', ';', '&'];
function matchClose(str, i, open, close) { // i at the open char
  let d = 0;
  for (let j = i; j < str.length; j++) {
    const c = str[j];
    if (c === '\\') { j++; continue; }
    if (c === "'" && open !== "'") { const k = str.indexOf("'", j + 1); if (k < 0) return -1; j = k; continue; }
    if (c === '"' && open === '(') { let k = j + 1; while (k < str.length && str[k] !== '"') { if (str[k] === '\\') k++; k++; } j = k; continue; }
    if (c === open) d++; else if (c === close) { d--; if (d === 0) return j; }
  }
  return -1;
}
function tokenize(line) {
  const T = []; let cur = null; let i = 0; const n = line.length;
  const push = () => { if (cur !== null) { T.push({ w: cur }); cur = null; } };
  while (i < n) {
    const c = line[i];
    if (c === ' ' || c === '\t' || c === '\n' || c === '\r') { push(); i++; continue; }
    if (c === "'") { const j = line.indexOf("'", i + 1); if (j < 0) throw err("syntax error: unexpected EOF while looking for matching `''", 2); cur = (cur || '') + line.slice(i, j + 1); i = j + 1; continue; }
    if (c === '"') { let j = i + 1; while (j < n && line[j] !== '"') { if (line[j] === '\\') j++; else if (line[j] === '$' && line[j + 1] === '(') { const k = matchClose(line, j + 1, '(', ')'); if (k > 0) j = k; } j++; } if (j >= n) throw err('syntax error: unexpected EOF while looking for matching `"\'', 2); cur = (cur || '') + line.slice(i, j + 1); i = j + 1; continue; }
    if (c === '\\') { cur = (cur || '') + line.slice(i, i + 2); i += 2; continue; }
    if (c === '$' && line[i + 1] === '(') { const k = matchClose(line, i + 1, '(', ')'); if (k < 0) throw err('syntax error: unexpected EOF while looking for matching `)\'', 2); cur = (cur || '') + line.slice(i, k + 1); i = k + 1; continue; }
    if (c === '$' && line[i + 1] === '{') { const k = line.indexOf('}', i); cur = (cur || '') + line.slice(i, k + 1); i = k + 1; continue; }
    if (c === '`') { const k = line.indexOf('`', i + 1); if (k < 0) throw err('syntax error: unexpected EOF while looking for matching ``\'', 2); cur = (cur || '') + line.slice(i, k + 1); i = k + 1; continue; }
    if (c === '#' && cur === null) break;
    let op = null;
    for (const o of OPS) if (line.startsWith(o, i)) { if (/^[12]/.test(o) && cur !== null) continue; op = o; break; }
    if (op) { push(); T.push({ op }); i += op.length; continue; }
    cur = (cur || '') + c; i++;
  }
  push(); return T;
}
// parse tokens into list of {op, pipe:[{words:[], redirs:[]}]}
function parseLine(tokens, heredocs) {
  const chains = []; let pipe = []; let cmd = { words: [], redirs: [] }; let joinOp = ';'; let bg = false;
  const endCmd = () => { if (cmd.words.length || cmd.redirs.length) pipe.push(cmd); cmd = { words: [], redirs: [] }; };
  const endChain = (next) => { endCmd(); if (pipe.length) chains.push({ op: joinOp, pipe, bg }); else if (next === '&&' || next === '||' || next === '|') throw err(`syntax error near unexpected token \`${next}'`, 2); pipe = []; joinOp = next; bg = false; };
  for (let k = 0; k < tokens.length; k++) {
    const t = tokens[k];
    if (t.w !== undefined) { cmd.words.push(t.w); continue; }
    const o = t.op;
    if (o === '|') { endCmd(); if (!pipe.length) throw err("syntax error near unexpected token `|'", 2); continue; }
    if (o === '&&' || o === '||' || o === ';') { endChain(o); continue; }
    if (o === '&') { bg = true; endChain(';'); continue; }
    if (o === '2>&1' || o === '1>&2' || o === '>&2') { cmd.redirs.push({ op: o }); continue; }
    const nx = tokens[k + 1]; if (!nx || nx.w === undefined) throw err("syntax error near unexpected token `newline'", 2);
    k++;
    if (o === '<<' || o === '<<-') { const delimRaw = nx.w; const quoted = /['"\\]/.test(delimRaw); const body = heredocs.length ? heredocs.shift() : ''; cmd.redirs.push({ op: '<<', body, quoted }); continue; }
    cmd.redirs.push({ op: o, target: nx.w });
  }
  endChain(';');
  return chains;
}
// split script text into statements; handles quotes, heredocs, keywords
function splitStatements(text) {
  const out = []; let cur = ''; let i = 0; const n = text.length; let pendingHere = [];
  const flush = () => { const t = cur.trim(); cur = ''; if (!t) return; out.push({ text: t, here: [] }); return out[out.length - 1]; };
  let lastStmt = null;
  while (i < n) {
    const c = text[i];
    if (c === "'") { const j = text.indexOf("'", i + 1); const e = j < 0 ? n - 1 : j; cur += text.slice(i, e + 1); i = e + 1; continue; }
    if (c === '"') { let j = i + 1; while (j < n && text[j] !== '"') { if (text[j] === '\\') j++; j++; } cur += text.slice(i, j + 1); i = j + 1; continue; }
    if (c === '\\' && text[i + 1] === '\n') { i += 2; cur += ' '; continue; }
    if (c === '\\') { cur += text.slice(i, i + 2); i += 2; continue; }
    if (c === '$' && text[i + 1] === '(') { const k = matchClose(text, i + 1, '(', ')'); const e = k < 0 ? n - 1 : k; cur += text.slice(i, e + 1); i = e + 1; continue; }
    if (c === '#' && (cur === '' || /\s$/.test(cur))) { const j = text.indexOf('\n', i); i = j < 0 ? n : j; continue; }
    if (c === ';' && text[i + 1] === ';') { cur += ';;'; i += 2; continue; }
    if (c === ';' || c === '\n') {
      const hm = [...cur.matchAll(/<<-?\s*(['"]?)(\w+)\1/g)];
      const st = flush(); if (st) lastStmt = st;
      if (c === '\n' && hm.length && st) {
        for (const m of hm) {
          const strip = m[0].startsWith('<<-'); const delim = m[2]; const body = [];
          let j = i + 1;
          while (j <= n) { let e = text.indexOf('\n', j); if (e < 0) e = n; const ln = text.slice(j, e); j = e + 1; if ((strip ? ln.replace(/^\t+/, '') : ln) === delim) break; body.push(strip ? ln.replace(/^\t+/, '') : ln); if (e >= n) break; }
          st.here.push(body.join('\n') + (body.length ? '\n' : '')); i = j - 1;
        }
      }
      i++; continue;
    }
    cur += c; i++;
  }
  flush();
  // split leading keywords (and join multi-line case statements)
  const res = [];
  const emit = (t, here) => {
    for (;;) {
      t = t.trim(); if (!t) return;
      let m = t.match(/^(then|do|else)(\s+|$)(.*)$/s);
      if (m) { res.push({ kw: m[1] }); t = m[3]; continue; }
      m = t.match(/^done\s*<\s*(\S+)$/); if (m) { res.push({ kw: 'done', input: m[1] }); return; }
      m = t.match(/^done\s*\|\s*(.+)$/s); if (m) { res.push({ kw: 'done', pipeTo: m[1] }); return; }
      m = t.match(/^(fi|done|esac|\})$/); if (m) { res.push({ kw: m[1] }); return; }
      m = t.match(/^\{(\s+|$)(.*)$/s); if (m) { res.push({ kw: '{' }); t = m[2]; continue; }
      m = t.match(/^(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\s*\)\s*(.*)$/s) || t.match(/^function\s+([A-Za-z_][\w-]*)\s*(.*)$/s);
      if (m && !/^(if|while|for|until|case)$/.test(m[1])) { res.push({ kw: 'func', name: m[1] }); t = m[2]; continue; }
      break;
    }
    let m3 = t.match(/^(if|elif|while|until)\s+(.*)$/s);
    if (m3) { res.push({ kw: m3[1] }); res.push({ text: m3[2], here }); return; }
    const pw = t.match(/^(.*[^|])\|\s*(while|until)\s+(.*)$/s);
    if (pw && !/^\s*(if|for)\b/.test(pw[1])) { res.push({ kw: 'p' + pw[2], src: pw[1].trim() }); res.push({ text: pw[3], here }); return; }
    const m4 = t.match(/^for\s+(\w+)(?:\s+in\s+(.*))?$/s);
    if (m4) { res.push({ kw: 'for', v: m4[1], list: m4[2] == null ? '"$@"' : m4[2] }); return; }
    res.push({ text: t, here });
  };
  for (let k = 0; k < out.length; k++) {
    const st = out[k]; let t = st.text;
    const lead = t.match(/^(?:(?:then|do|else)\s+)?(case\s[\s\S]*)$/);
    if (lead) {
      const pre = t.slice(0, t.length - lead[1].length); if (pre.trim()) emit(pre, st.here);
      let txt = lead[1];
      while (!/(^|\s|;;|;)esac$/.test(txt) && k + 1 < out.length) { k++; txt += '\n' + out[k].text; }
      if (!/(^|\s|;;|;)esac$/.test(txt)) throw err("syntax error: unexpected end of file (missing `esac')", 2);
      res.push({ kw: 'case', text: txt }); continue;
    }
    emit(t, st.here);
  }
  return res;
}
function parseCase(text) {
  const m = text.match(/^case\s+(.+?)\s+in\b([\s\S]*?)(?:;;)?\s*esac$/); if (!m) throw err("syntax error near unexpected token `case'", 2);
  const items = []; let cur = '', q = null; const body = m[2];
  for (let i = 0; i < body.length; i++) { const c = body[i]; if (q) { cur += c; if (c === q) q = null; continue; } if (c === "'" || c === '"') { q = c; cur += c; continue; } if (c === ';' && body[i + 1] === ';') { items.push(cur); cur = ''; i++; continue; } cur += c; }
  if (cur.trim()) items.push(cur);
  return { k: 'case', word: m[1], items: items.map(it => { const x = it.trim(); if (!x) return null; let depth = 0, k = -1; for (let i = 0; i < x.length; i++) { if (x[i] === '(' && i > 0) depth++; else if (x[i] === ')') { if (depth === 0) { k = i; break; } depth--; } } if (k < 0) throw err(`syntax error near \`${x.split(/\s/)[0]}' in case`, 2); return { pats: x.slice(0, k).replace(/^\(/, '').split('|').map(p => p.trim()), body: parseBlock(splitStatements(x.slice(k + 1)), 0, []).nodes }; }).filter(Boolean) };
}
function parseBlock(sts, i, stops) {
  const nodes = [];
  while (i < sts.length) {
    const st = sts[i];
    if (st.kw && stops.includes(st.kw)) return { nodes, i };
    if (st.kw === 'if' || st.kw === 'while' || st.kw === 'until') {
      const kind = st.kw;
      if (kind === 'if') {
        const br = []; let els = null; let k = i + 1;
        let c = parseBlock(sts, k, ['then']); if (!sts[c.i]) throw err("syntax error: expected `then'", 2);
        let b = parseBlock(sts, c.i + 1, ['elif', 'else', 'fi']); br.push({ cond: c.nodes, body: b.nodes }); k = b.i;
        while (sts[k] && sts[k].kw === 'elif') { c = parseBlock(sts, k + 1, ['then']); b = parseBlock(sts, c.i + 1, ['elif', 'else', 'fi']); br.push({ cond: c.nodes, body: b.nodes }); k = b.i; }
        if (sts[k] && sts[k].kw === 'else') { b = parseBlock(sts, k + 1, ['fi']); els = b.nodes; k = b.i; }
        if (!sts[k] || sts[k].kw !== 'fi') throw err("syntax error: unexpected end of file (missing `fi')", 2);
        nodes.push({ k: 'if', br, els }); i = k + 1; continue;
      }
      const c = parseBlock(sts, i + 1, ['do']); if (!sts[c.i]) throw err("syntax error: expected `do'", 2);
      const b = parseBlock(sts, c.i + 1, ['done']); if (!sts[b.i]) throw err("syntax error: unexpected end of file (missing `done')", 2);
      nodes.push({ k: kind, cond: c.nodes, body: b.nodes, input: sts[b.i].input, pipeTo: sts[b.i].pipeTo }); i = b.i + 1; continue;
    }
    if (st.kw === 'for') {
      if (!sts[i + 1] || sts[i + 1].kw !== 'do') throw err("syntax error near unexpected token: expected `do'", 2);
      const b = parseBlock(sts, i + 2, ['done']); if (!sts[b.i]) throw err("syntax error: unexpected end of file (missing `done')", 2);
      nodes.push({ k: 'for', v: st.v, list: st.list, body: b.nodes }); i = b.i + 1; continue;
    }
    if (st.kw === 'case') { nodes.push(parseCase(st.text)); i++; continue; }
    if (st.kw === 'func') { let j = i + 1; if (sts[j] && sts[j].kw === '{') j++; else throw err(`syntax error near unexpected token: function ${st.name} needs { ... }`, 2); const b = parseBlock(sts, j, ['}']); if (!sts[b.i]) throw err("syntax error: unexpected end of file (missing `}')", 2); nodes.push({ k: 'func', name: st.name, body: b.nodes }); i = b.i + 1; continue; }
    if (st.kw === '{') { const b = parseBlock(sts, i + 1, ['}']); if (!sts[b.i]) throw err("syntax error: unexpected end of file (missing `}')", 2); nodes.push({ k: 'group', body: b.nodes }); i = b.i + 1; continue; }
    if (st.kw === 'pwhile' || st.kw === 'puntil') { const c = parseBlock(sts, i + 1, ['do']); if (!sts[c.i]) throw err("syntax error: expected `do'", 2); const b = parseBlock(sts, c.i + 1, ['done']); if (!sts[b.i]) throw err("syntax error: unexpected end of file (missing `done')", 2); nodes.push({ k: st.kw.slice(1), src: st.src, cond: c.nodes, body: b.nodes, pipeTo: sts[b.i].pipeTo }); i = b.i + 1; continue; }
    if (st.kw) throw err(`syntax error near unexpected token \`${st.kw}'`, 2);
    nodes.push({ k: 'cmd', text: st.text, here: st.here || [] }); i++;
  }
  return { nodes, i };
}

// ---------- expansion ----------
function shVar(env, name) {
  if (/^\d+$/.test(name)) { const k = +name; return k === 0 ? (env.arg0 || 'bash') : (env.args && env.args[k - 1] != null ? env.args[k - 1] : ''); }
  if (name === '#') return String(env.args ? env.args.length : 0);
  if (name === '?') return String(env.last || 0);
  if (name === '$') return '1330';
  if (name === '@' || name === '*') return (env.args || []).join(' ');
  if (name === 'HOME') return env.vars.HOME != null ? env.vars.HOME : env.home;
  if (name === 'USER' || name === 'LOGNAME') return env.vars[name] != null ? env.vars[name] : env.user;
  if (name === 'PWD') return env.cwd;
  if (name === 'HOSTNAME') return env.host || 'localhost';
  if (name === 'SHELL') return '/bin/bash';
  if (name === 'PATH') return env.vars.PATH || '/root/.local/bin:/root/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin';
  if (name === 'RANDOM') return String(Math.floor(Math.random() * 32768));
  if (name === 'UID') return String(env.uid != null ? env.uid : 0);
  return env.vars[name] != null ? env.vars[name] : '';
}
function arith(env, expr) {
  const e = expr.replace(/\$?([A-Za-z_]\w*)/g, (m, v) => String(parseInt(shVar(env, v), 10) || 0)).replace(/\$(\d+|#)/g, (m, v) => String(parseInt(shVar(env, v), 10) || 0));
  if (!/^[\d\s+\-*/%()<>=!&|]*$/.test(e)) throw err(`${expr}: syntax error in expression`);
  try { const v = Function('"use strict";return (' + (e.trim() || '0') + ')')(); return String(typeof v === 'boolean' ? +v : Math.trunc(v)); } catch (x) { throw err(`${expr}: syntax error in expression`); }
}
function dollar(raw, i, X) { // returns {v, end}
  const env = X.env;
  if (raw.startsWith('$((', i)) { const k = raw.indexOf('))', i); return { v: arith(env, raw.slice(i + 3, k)), end: k + 2 }; }
  if (raw[i + 1] === '(') { const k = matchClose(raw, i + 1, '(', ')'); return { v: X.sub(raw.slice(i + 2, k)), end: k + 1 }; }
  if (raw[i + 1] === '{') {
    const k = raw.indexOf('}', i); const inner = raw.slice(i + 2, k);
    let m = inner.match(/^#(\w+)$/); if (m) return { v: String(shVar(env, m[1]).length), end: k + 1 };
    m = inner.match(/^(\w+):?-(.*)$/); if (m) { const v = shVar(env, m[1]); return { v: v === '' ? m[2] : v, end: k + 1 }; }
    m = inner.match(/^(\w+)(%%|%|##|#)(.*)$/); if (m) { const v = shVar(env, m[1]); const src = globRe(m[3]).source.slice(1, -1).replace(/\[\^\/\]\*/g, '.*').replace(/\[\^\/\]/g, '.'); const lazy = m[2].length === 1; const re = m[2][0] === '%' ? new RegExp('(' + (lazy ? src.replace(/\.\*/g, '.*?') : src) + ')$') : new RegExp('^(' + (lazy ? src.replace(/\.\*/g, '.*?') : src) + ')'); if (m[2][0] === '%') { for (let i = lazy ? v.length : 0; lazy ? i >= 0 : i <= v.length; i += lazy ? -1 : 1) { if (new RegExp('^(?:' + src + ')$').test(v.slice(i))) return { v: v.slice(0, i), end: k + 1 }; } return { v, end: k + 1 }; } for (let i = lazy ? 0 : v.length; lazy ? i <= v.length : i >= 0; i += lazy ? 1 : -1) { if (new RegExp('^(?:' + src + ')$').test(v.slice(0, i))) return { v: v.slice(i), end: k + 1 }; } return { v, end: k + 1 }; }
    m = inner.match(/^(\w+)\/(.*?)\/(.*)$/); if (m) { const v = shVar(env, m[1]); return { v: v.split(m[2]).join(m[3]), end: k + 1 }; }
    return { v: shVar(env, inner), end: k + 1 };
  }
  const m = raw.slice(i + 1).match(/^([A-Za-z_]\w*|\d|[#?$@*!])/);
  if (!m) return { v: '$', end: i + 1 };
  return { v: shVar(env, m[1]), end: i + 1 + m[1].length };
}
function expandWord(raw, X) {
  const env = X.env;
  if (raw === '"$@"') return (env.args || []).slice();
  const fields = []; let cur = ''; let has = false; let glob = false;
  const lit = t => { cur += t; has = true; };
  const split = t => { if (t === '') return; const parts = t.split(/[ \t\n]+/); for (let k = 0; k < parts.length; k++) { if (k > 0 && has) { fields.push(cur); cur = ''; has = false; } if (parts[k]) { cur += parts[k]; has = true; } } };
  let i = 0;
  if (raw[0] === '~' && (raw.length === 1 || raw[1] === '/')) { lit(env.home); i = 1; }
  else { const tm = raw.match(/^~([a-z_][\w-]*)(?=\/|$)/); if (tm && X.s.users[tm[1]]) { lit(X.s.users[tm[1]].home); i = tm[0].length; } }
  while (i < raw.length) {
    const c = raw[i];
    if (c === "'") { const j = raw.indexOf("'", i + 1); lit(raw.slice(i + 1, j)); i = j + 1; continue; }
    if (c === '"') {
      i++; let buf = ''; has = true;
      while (i < raw.length && raw[i] !== '"') {
        const ch = raw[i];
        if (ch === '\\' && '"\\$`'.includes(raw[i + 1])) { buf += raw[i + 1]; i += 2; continue; }
        if (ch === '$') { const r = dollar(raw, i, X); buf += r.v; i = r.end; continue; }
        if (ch === '`') { const k = raw.indexOf('`', i + 1); buf += X.sub(raw.slice(i + 1, k)); i = k + 1; continue; }
        buf += ch; i++;
      }
      lit(buf); i++; continue;
    }
    if (c === '\\') { lit(raw[i + 1] || ''); i += 2; continue; }
    if (c === '$') { const r = dollar(raw, i, X); if (r.v === '$') lit('$'); else split(r.v); i = r.end; continue; }
    if (c === '`') { const k = raw.indexOf('`', i + 1); split(X.sub(raw.slice(i + 1, k))); i = k + 1; continue; }
    if (c === '*' || c === '?' || (c === '[' && raw.indexOf(']', i) > i)) glob = true;
    lit(c); i++;
  }
  if (has) fields.push(cur);
  if (glob && !X.noglob && !/^\[\[?$/.test(raw)) {
    const res = []; for (const f of fields) { const g = globExpand(X.s, env, f); if (g.length) res.push(...g); else res.push(f); } return res;
  }
  return fields;
}
function globRe(seg) { let r = '^'; for (let k = 0; k < seg.length; k++) { const c = seg[k]; if (c === '*') r += '[^/]*'; else if (c === '?') r += '[^/]'; else if (c === '[') { const e = seg.indexOf(']', k); if (e < 0) { r += '\\['; continue; } let cls = seg.slice(k + 1, e); if (cls[0] === '!') cls = '^' + cls.slice(1); r += '[' + cls.replace(/\\/g, '\\\\') + ']'; k = e; } else r += c.replace(/[.+^${}()|\\]/g, '\\$&'); } return new RegExp(r + '$'); }
function globExpand(s, env, pat) {
  const isAbs = pat[0] === '/'; const segs = pat.split('/').filter(Boolean);
  let paths = [isAbs ? '/' : env.cwd];
  for (const seg of segs) {
    const nx = [];
    if (!/[*?[]/.test(seg)) { for (const p of paths) { const q = jp(p, seg); if (anyNode(s, q) || seg === '..' || seg === '.') nx.push(norm(q)); } }
    else { const re = globRe(seg); for (const p of paths) { const n = anyNode(s, p); if (!n || n.t !== 'd') continue; for (const c of children(s, real(s, p) || p)) if ((c[0] !== '.' || seg[0] === '.') && re.test(c)) nx.push(jp(p, c)); } }
    paths = nx; if (!paths.length) return [];
  }
  const base = env.cwd === '/' ? '/' : env.cwd + '/';
  return paths.map(p => isAbs ? p : (p.startsWith(base) ? p.slice(base.length) : p)).sort();
}

// ---------- getopt ----------
function getopt(args, short, long) {
  long = long || {}; const o = {}; const rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--') { rest.push(...args.slice(i + 1)); break; }
    if (a.startsWith('--') && a.length > 2) { const eq = a.indexOf('='); const k = eq > 0 ? a.slice(2, eq) : a.slice(2); let v = eq > 0 ? a.slice(eq + 1) : undefined; if (long[k] && v === undefined) v = args[++i]; if (Array.isArray(o[k])) o[k].push(v === undefined ? true : v); else if (o[k] !== undefined && long[k] === 'multi') o[k] = [o[k], v]; else o[k] = v === undefined ? true : v; continue; }
    if (a[0] === '-' && a.length > 1 && !/^-\d+$/.test(a)) {
      let ok = true; for (let j = 1; j < a.length; j++) { const c = a[j]; const idx = short.indexOf(c); if (idx < 0) { ok = false; break; } if (short[idx + 1] === ':') break; }
      if (!ok) { o['?'] = a; rest.push(a); continue; }
      for (let j = 1; j < a.length; j++) { const c = a[j]; const idx = short.indexOf(c); if (short[idx + 1] === ':') { const v = a.slice(j + 1) || args[++i]; if (o[c] !== undefined) o[c] = [].concat(o[c], v); else o[c] = v; break; } o[c] = (o[c] || 0) + 1; }
      continue;
    }
    rest.push(a);
  }
  return { o, rest };
}
const arr = v => v == null ? [] : Array.isArray(v) ? v : [v];

// ---------- execution ----------
function mkX(s, env, io) { const X = { s, env, io }; X.sub = (cmd) => { const sub = { out: [], heredocs: [] }; const sv = env.last; execText(s, env, cmd, sub, true); env.last = env.last; return sub.out.filter(x => x.t === 'o').map(x => x.s).join('').replace(/\n+$/, ''); }; return X; }
function execText(s, env, text, io, isSub) {
  const sts = splitStatements(text);
  const { nodes } = parseBlock(sts, 0, []);
  return execNodes(s, env, nodes, io);
}
function execNodes(s, env, nodes, io) {
  let r = { code: 0 };
  for (const nd of nodes) {
    r = execNode(s, env, nd, io);
    if (r.ask || r.edit || r.clear || r.tui) { if (!io.interactive || nodes.length > 1) { if (r.ask || r.edit || r.tui) { io.out.push({ t: 'e', s: '(interactive prompt skipped — not available inside scripts or multi-command lines; use non-interactive options)\n' }); r = { code: 1 }; continue; } } return r; }
  }
  return r;
}
function execNode(s, env, nd, io) {
  if (nd.k === 'cmd') { const r = execChain(s, env, nd.text, nd.here.slice(), io); env.last = r.code; return r; }
  if (nd.k === 'if') {
    for (const b of nd.br) { const c = execNodes(s, env, b.cond, io); if (c.code === 0) return execNodes(s, env, b.body, io); }
    if (nd.els) return execNodes(s, env, nd.els, io);
    env.last = 0; return { code: 0 };
  }
  if (nd.k === 'for') {
    const X = mkX(s, env, io); const toks = tokenize(nd.list).filter(t => t.w !== undefined);
    const items = []; for (const t of toks) items.push(...expandWord(t.w, X));
    let r = { code: 0 }; let guard = 0;
    for (const it of items) { if (++guard > 5000) break; env.vars[nd.v] = it; r = execNodes(s, env, nd.body, io); if (r.brk) { r = { code: 0 }; break; } }
    return r;
  }
  if (nd.k === 'case') {
    const X = mkX(s, env, io); const w = expandWord(nd.word, X).join(' ');
    for (const it of nd.items) for (const p of it.pats) { const pat = expandWord(p, Object.assign({}, X, { noglob: true }))[0] || ''; if (globRe(pat).test(w)) return execNodes(s, env, it.body, io); }
    env.last = 0; return { code: 0 };
  }
  if (nd.k === 'func') { env.funcs = env.funcs || {}; env.funcs[nd.name] = nd.body; return { code: 0 }; }
  if (nd.k === 'group') return execNodes(s, env, nd.body, io);
  if (nd.k === 'while' || nd.k === 'until') {
    const savedIn = env.stdin;
    if (nd.src != null) { const sub = { out: [], heredocs: [] }; execText(s, env, nd.src, sub); for (const x of sub.out) if (x.t === 'e') io.out.push(x); env.stdin = sub.out.filter(x => x.t === 'o').map(x => x.s).join(''); }
    else if (nd.input) { try { env.stdin = readFile(s, abs(env, expandWord(nd.input, mkX(s, env, io))[0]), env); } catch (e) { io.out.push({ t: 'e', s: 'bash: ' + e.message + '\n' }); return { code: 1 }; } }
    if (nd.pipeTo) { const sub = { out: [], heredocs: [] }; try { loopWhile(s, env, nd, sub); } finally { if (nd.src != null || nd.input) env.stdin = savedIn; } for (const x of sub.out) if (x.t === 'e') io.out.push(x); const r = execChain(s, env, nd.pipeTo, [], io, sub.out.filter(x => x.t === 'o').map(x => x.s).join('')); env.last = r.code; return r; }
    try { return loopWhile(s, env, nd, io); } finally { if (nd.src != null || nd.input) env.stdin = savedIn; }
  }
  return { code: 0 };
}
function loopWhile(s, env, nd, io) {
  {
    let r = { code: 0 }; let guard = 0;
    for (;;) { if (++guard > 1000) { io.out.push({ t: 'e', s: 'bash: loop stopped after 1000 iterations (simulator safety limit)\n' }); break; } const c = execNodes(s, env, nd.cond, io); if ((c.code === 0) !== (nd.k === 'while')) break; r = execNodes(s, env, nd.body, io); if (r.brk) { r = { code: 0 }; break; } }
    return r;
  }
  return { code: 0 };
}
function execChain(s, env, text, here, io, firstIn) {
  const chains = parseLine(tokenize(text), here);
  let last = { code: env.last || 0 };
  for (const ch of chains) {
    if (ch.op === '&&' && last.code !== 0) continue;
    if (ch.op === '||' && last.code === 0) continue;
    last = runPipeline(s, env, ch.pipe, io, firstIn); firstIn = undefined;
    env.last = last.code;
    if (ch.bg) io.out.push({ t: 'o', s: `[1] ${2000 + Math.floor(Math.random() * 3000)}\n` });
    if (last.ask || last.edit || last.clear || last.tui || last.brk) return last;
  }
  return last;
}
function runPipeline(s, env, pipe, io, firstIn) {
  const X = mkX(s, env, io);
  let stdin = null; let res = { code: 0 };
  for (let k = 0; k < pipe.length; k++) {
    const c = pipe[k];
    let argv = []; for (const w of c.words) argv.push(...expandWord(w, X));
    const assigns = []; while (argv.length && /^[A-Za-z_]\w*=/.test(argv[0]) && c.words.length) { assigns.push(argv.shift()); }
    let inp = k === 0 ? (firstIn != null ? firstIn : null) : stdin;
    let outT = null, outApp = false, errT = null, errApp = false, merge = false, toErr = false;
    try {
      for (const r of c.redirs) {
        if (r.op === '<<') { inp = r.quoted ? r.body : X.sub ? expandHeredoc(r.body, X) : r.body; continue; }
        if (r.op === '2>&1') { merge = true; continue; }
        if (r.op === '1>&2' || r.op === '>&2') { toErr = true; continue; }
        const tgt = expandWord(r.target, X)[0];
        if (r.op === '<') inp = readFile(s, abs(env, tgt), env);
        else if (r.op === '<<<') inp = tgt + '\n';
        else if (r.op === '>' || r.op === '1>' || r.op === '>|') { outT = tgt; outApp = false; writeFile(s, env, abs(env, tgt), '', false); }
        else if (r.op === '>>' || r.op === '1>>') { outT = tgt; outApp = true; }
        else if (r.op === '2>') { errT = tgt; errApp = false; writeFile(s, env, abs(env, tgt), '', false); }
        else if (r.op === '2>>') { errT = tgt; errApp = true; }
        else if (r.op === '&>' || r.op === '&>>') { outT = tgt; outApp = r.op === '&>>'; merge = true; if (!outApp) writeFile(s, env, abs(env, tgt), '', false); }
      }
    } catch (e) { if (e instanceof ShErr) { io.out.push({ t: 'e', s: 'bash: ' + e.message + '\n' }); return { code: 1 }; } throw e; }
    if (!argv.length) { for (const a of assigns) { const q = a.indexOf('='); env.vars[a.slice(0, q)] = a.slice(q + 1); } res = { code: 0 }; stdin = ''; continue; }
    res = runCmd(s, env, argv, inp, io);
    if (res.ask || res.edit || res.clear || res.tui) { if (pipe.length === 1 && !outT) return res;
      // A prompt before output that is redirected (ssh host cat f > local, after a password): send the final output to the file.
      if (pipe.length === 1 && res.ask && !res.edit && !res.tui) { const tgt = abs(env, outT); const wrap = r => { if (r && r.ask) return Object.assign({}, r, { k: a => wrap(r.k(a)) }); if (r && r.o) { try { writeFile(s, env, tgt, r.o, true); } catch (x) { /* target vanished */ } r = Object.assign({}, r, { o: '' }); } return r; }; return wrap(res); }
      res = Object.assign({}, res, { ask: null, edit: null, tui: null, k: null }); res.e = (res.e || '') + '(interactive command cannot be used in a pipeline in this simulator)\n'; res.code = 1; }
    let o = res.o || '', e = res.e || '';
    if (toErr) { e += o; o = ''; }
    if (merge && !errT) { o = o + e; e = ''; }
    try {
      if (errT) { writeFile(s, env, abs(env, errT), e, true); e = ''; }
      if (outT) { writeFile(s, env, abs(env, outT), o, true); o = ''; }
    } catch (x) { if (x instanceof ShErr) { io.out.push({ t: 'e', s: 'bash: ' + x.message + '\n' }); return { code: 1 }; } throw x; }
    if (e) io.out.push({ t: 'e', s: e });
    if (k === pipe.length - 1) { if (o) io.out.push({ t: 'o', s: o }); }
    else stdin = o;
  }
  return res;
}
function expandHeredoc(body, X) {
  let out = ''; let i = 0;
  while (i < body.length) { const c = body[i]; if (c === '\\' && '$`\\'.includes(body[i + 1])) { out += body[i + 1]; i += 2; continue; } if (c === '$') { const r = dollar(body, i, X); out += r.v; i = r.end; continue; } out += c; i++; }
  return out;
}
const ALIASES = { ll: ['ls', '-l'], la: ['ls', '-la'], 'l.': ['ls', '-d', '.*'], vi: ['vim'], view: ['vim'], egrep: ['grep', '-E'], fgrep: ['grep', '-F'], yum: ['dnf'], 'mkfs.ext3': ['mkfs.ext4'], mkdosfs: ['mkfs.vfat'], 'mkfs.fat': ['mkfs.vfat'], poweroff: ['__poweroff'], halt: ['__poweroff'], shutdown: ['__shutdown'], 'systemctl reboot': ['reboot'], lvresize: ['lvextend', '--resize-mode'], 'grub2-mkconfig': ['grub2_mkconfig'], 'grub2-set-default': ['grub2_set_default'] };
function runCmd(s, env, argv, stdin, io) {
  let name = argv[0]; let args = argv.slice(1);
  if (env.funcs && env.funcs[name]) {
    const sv = env.args, sub = { out: [], heredocs: [] }; env.args = args; let code = 0;
    const svIn = env.stdin; if (stdin != null) env.stdin = stdin;
    try { code = execNodes(s, env, env.funcs[name], sub).code; } catch (x) { if (x instanceof RetSig) code = x.code; else { env.args = sv; throw x; } } finally { env.args = sv; env.stdin = svIn; }
    return { o: sub.out.filter(x => x.t === 'o').map(x => x.s).join(''), e: sub.out.filter(x => x.t === 'e').map(x => x.s).join(''), code };
  }
  if (env.aliases && env.aliases[name] != null && !env.inAlias) { const t = tokenize(env.aliases[name]).filter(w => w.w != null).map(w => w.w.replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1')); env.inAlias = true; try { return runCmd(s, env, t.concat(args), stdin, io); } finally { env.inAlias = false; } }
  if (ALIASES[name] && !(env.unalias && env.unalias.includes(name))) { const a = ALIASES[name]; name = a[0]; args = a.slice(1).concat(args); }
  s.clock += 3;
  if (name.includes('/')) return runScriptPath(s, env, abs(env, name), args, stdin, io, name);
  const fn = CMD[name];
  if (!fn) {
    for (const d of ['/usr/local/bin', '/usr/local/sbin', '/root/bin']) { const p = d + '/' + name; const n = get(s, p); if (n && n.t === 'f' && !/^\x7fELF/.test(n.c || '')) return runScriptPath(s, env, p, args, stdin, io, name); }
    if (env.user !== 'root') for (const d of [env.home + '/bin', env.home + '/.local/bin']) { const p = d + '/' + name; const n = get(s, p); if (n && n.t === 'f') return runScriptPath(s, env, p, args, stdin, io, name); }
    const known = { gcc: 'gcc', make: 'make', python: 'python3', docker: 'podman-docker', podman: 'podman', ifconfig: 'net-tools', netstat: 'net-tools', ifup: 'NetworkManager (use nmcli con up)', 'system-config-firewall': '(removed; use firewall-cmd)' };
    return { e: `bash: ${name}: command not found\n` + (known[name] ? `(hint: ${name === 'ifconfig' || name === 'netstat' ? `use 'ip addr' / 'ss -tlnp' on RHEL 10` : 'not part of this lab'})\n` : ''), code: 127 };
  }
  const pk = CMD_PKG[name]; if (pk && !pkgInstalled(s, pk)) return { e: `bash: ${name}: command not found\n`, code: 127 };
  const c = { s, env, a: args, in: stdin, io, name, o: '', e: '' };
  c.out = (t) => { c.o += t; }; c.err = (t) => { c.e += t; };
  c.line = (t) => { c.o += t + '\n'; };
  c.X = mkX(s, env, io);
  try {
    const r = fn(c);
    if (r && typeof r === 'object') return Object.assign({ o: c.o, e: c.e, code: 0 }, r);
    return { o: c.o, e: c.e, code: r == null ? (c.e && !c.o ? 1 : 0) : r };
  } catch (x) {
    if (x instanceof ShErr) return { o: c.o, e: c.e + `${name}: ${x.message}\n`, code: x.code || 1 };
    if (x instanceof ExitSig || x instanceof RetSig) throw x;
    return { o: c.o, e: c.e + `${name}: internal simulator error: ${x.message}\n`, code: 1 };
  }
}
function runScriptPath(s, env, p, args, stdin, io, shown) {
  const n = get(s, p);
  if (!n && !devNode(s, p)) return { e: `bash: ${shown}: No such file or directory\n`, code: 127 };
  if (!n || n.t === 'd') return { e: `bash: ${shown}: Is a directory\n`, code: 126 };
  if (!(n.mode & 0o111) || !canAccess(s, env.user, n, 'x')) return { e: `bash: ${shown}: Permission denied\n`, code: 126 };
  if (/^\x7fELF/.test(n.c || '')) { return runCmd(s, env, [basename(p)].concat(args), stdin, io); }
  return runScriptText(s, env, n.c || '', args, stdin, io, shown);
}
function runScriptText(s, env, text, args, stdin, io, arg0) {
  const sub = Object.assign({}, env, { vars: Object.assign({}, env.vars), args: args.slice(), arg0, last: 0, stack: [] });
  sub.stdin = stdin;
  const sio = { out: [], heredocs: [] };
  let code = 0;
  try { const r = execText(s, sub, text, sio); code = r.code || 0; }
  catch (x) { if (x instanceof ExitSig || x instanceof RetSig) code = x.code; else if (x instanceof ShErr) { sio.out.push({ t: 'e', s: `${arg0}: ${x.message}\n` }); code = x.code || 2; } else throw x; }
  return { o: sio.out.filter(x => x.t === 'o').map(x => x.s).join(''), e: sio.out.filter(x => x.t === 'e').map(x => x.s).join(''), code };
}

// ---- 04-cmd-files.js ----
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

// ---- 05-cmd-admin.js ----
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

// ---- 06-cmd-svc.js ----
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

// ---- 07-cmd-storage.js ----
// ===================== COMMANDS: storage =====================
function diskOf(c, dev) { const d = c.s.disks[dev]; if (!d) throw err(`cannot open ${dev}: No such file or directory`); return d; }
function partsFree(d) { const ps = d.parts.slice().sort((a, b) => a.start - b.start); const gaps = []; let cur = 1; for (const p of ps) { if (p.start > cur) gaps.push([cur, p.start]); cur = Math.max(cur, p.end); } if (cur < d.size - 1) gaps.push([cur, d.size - 1]); return gaps; }
function typeName(label, t) { if (label === 'gpt') return { linux: 'Linux filesystem', lvm: 'Linux LVM', swap: 'Linux swap', efi: 'EFI System' }[t] || 'Linux filesystem'; return { linux: 'Linux', lvm: 'Linux LVM', swap: 'Linux swap / Solaris', efi: 'EFI (FAT-12/16/32)' }[t] || 'Linux'; }
function fdiskPrint(dev, d) {
  let o = `Disk ${dev}: ${sizeStr(d.size).replace(/([MG])$/, ' $1iB')}, ${d.size * 1048576} bytes, ${d.size * 2048} sectors\nUnits: sectors of 1 * 512 = 512 bytes\nSector size (logical/physical): 512 bytes / 512 bytes\nI/O size (minimum/optimal): 512 bytes / 512 bytes\n`;
  if (d.label) o += `Disklabel type: ${d.label === 'gpt' ? 'gpt' : 'dos'}\nDisk identifier: ${d.label === 'gpt' ? d.guid || (d.guid = uuid().toUpperCase()) : '0x' + (d.did || (d.did = rhex(8)))}\n`;
  if (d.parts.length) o += `\nDevice${' '.repeat(dev.length - 2)}${d.label === 'msdos' ? ' Boot' : ''}   Start      End  Sectors  Size Type\n` + d.parts.slice().sort((a, b) => a.n - b.n).map(p => `${dev}${p.n}${d.label === 'msdos' ? '     ' : ''} ${String(p.start * 2048).padStart(7)} ${String(p.end * 2048 - 1).padStart(8)} ${String((p.end - p.start) * 2048).padStart(8)} ${sizeStr(p.end - p.start).padStart(5)} ${typeName(d.label, p.type)}`).join('\n') + '\n';
  return o;
}
function typeFromCode(label, v) { v = String(v).toLowerCase().trim(); if (['8e', '31', '44', 'lvm', 'linux lvm', 'e6d6d379-f507-44c2-a23c-238f2a3df928'].includes(v)) return 'lvm'; if (['82', '19', 'swap', 'linux swap', '0657fd6d-a4ab-43c4-84e5-0933c84b4f4f'].includes(v)) return 'swap'; if (['83', '20', 'linux', 'linux filesystem', '0fc63daf-8483-4772-8e79-3d69d8477de4'].includes(v)) return 'linux'; if (['1', 'uefi', 'ef', 'efi'].includes(v)) return 'efi'; return null; }
CMD.fdisk = c => {
  const s = c.s; const { o, rest } = getopt(c.a, 'l');
  if (o.l) { const ds = rest.length ? rest : Object.keys(s.disks); let out = ''; for (const d of ds) { if (!s.disks[d]) { const lk = lvKeyOf(s, canon(s, d)); if (lk) { out += `Disk ${canon(s, d)}: ${sizeStr(bsize(s, canon(s, d)))}iB\n\n`; continue; } c.err(`fdisk: cannot open ${d}: No such file or directory\n`); continue; } out += fdiskPrint(d, s.disks[d]) + '\n'; } for (const k in s.lvs) if (!rest.length) out += `\nDisk ${lvDev(k)}: ${sizeStr(s.lvs[k].size).replace(/([MG])$/, ' $1iB')}, ${s.lvs[k].size * 1048576} bytes, ${s.lvs[k].size * 2048} sectors\n`; c.out(out); return 0; }
  const dev = rest[0]; if (!dev) return { e: 'Usage:\n fdisk [options] <disk>         change partition table\n fdisk [options] -l [<disk>...] list partition table(s)\n', code: 1 };
  if (c.env.user !== 'root') return { e: `fdisk: cannot open ${dev}: Permission denied\n`, code: 1 };
  if (!s.disks[dev]) { if (partOf(s, dev)) return { e: `(${dev} is a partition — run fdisk on the whole disk, e.g. ${dev.replace(/\d+$/, '')})\n`, code: 1 }; return { e: `fdisk: cannot open ${dev}: No such file or directory\n`, code: 1 }; }
  const work = clone(s.disks[dev]); let pre = `\nWelcome to fdisk (util-linux 2.40.2).\nChanges will remain in memory only, until you decide to write them.\nBe careful before using the write command.\n\n`;
  if (!work.label) { work.label = 'msdos'; work.did = rhex(8); pre += `Device does not contain a recognized partition table.\nCreated a new DOS (MBR) disklabel with disk identifier 0x${work.did}.\n\n`; }
  const menu = cmdOut => ({ o: cmdOut, ask: { q: 'Command (m for help): ' }, k: handle });
  const ask = (out, q, fn) => ({ o: out, ask: { q }, k: fn });
  const help = `\nHelp:\n\n  Generic\n   d   delete a partition\n   l   list known partition types\n   n   add a new partition\n   p   print the partition table\n   t   change a partition type\n\n  Misc\n   m   print this menu\n\n  Save & Exit\n   w   write table to disk and exit\n   q   quit without saving changes\n\n  Create a new label\n   g   create a new empty GPT partition table\n   o   create a new empty MBR (DOS) partition table\n\n`;
  const maxN = () => work.label === 'gpt' ? 128 : 4;
  const freeN = () => { for (let i = 1; i <= maxN(); i++) if (!work.parts.some(p => p.n === i)) return i; return null; };
  function newPart(num) {
    const gaps = partsFree(work); if (!gaps.length) return menu('No free sectors available.\n');
    const g = gaps[0]; const fs = g[0] * 2048, le = g[1] * 2048 - (work.label === 'gpt' ? 34 : 1);
    return ask('', `First sector (${fs}-${le}, default ${fs}): `, a1 => {
      let st = a1.trim() === '' ? g[0] : Math.ceil(+a1 / 2048); if (isNaN(st) || st < g[0] || st >= g[1]) return menu('Value out of range.\n');
      return ask('', `Last sector, +/-sectors or +/-size{K,M,G,T,P} (${st * 2048}-${le}, default ${le}): `, a2 => {
        const t = a2.trim(); let end;
        if (t === '') end = g[1];
        else { const m = t.match(/^\+(\d+(?:\.\d+)?)([KMGTP])$/i); if (m) end = st + parseSize(m[1] + m[2]); else if (/^\+\d+$/.test(t)) end = st + Math.ceil(+t.slice(1) / 2048); else if (/^\d+$/.test(t)) end = Math.ceil((+t + 1) / 2048); else return menu('Value out of range.\n'); }
        end = Math.round(end); if (end > g[1] || end <= st) return menu('Value out of range.\n');
        work.parts.push({ n: num, start: st, end, type: 'linux', name: '' });
        return menu(`\nCreated a new partition ${num} of type '${typeName(work.label, 'linux')}' and of size ${sizeStr(end - st).replace(/([MG])$/, ' $1iB')}.\n\n`);
      });
    });
  }
  function handle(ans) {
    const k = ans.trim();
    switch (k) {
      case 'm': return menu(help);
      case 'p': return menu(fdiskPrint(dev, work) + '\n');
      case 'g': work.label = 'gpt'; work.parts = []; work.guid = uuid().toUpperCase(); return menu(`Created a new GPT disklabel (GUID: ${work.guid}).\n\n`);
      case 'o': work.label = 'msdos'; work.parts = []; work.did = rhex(8); return menu(`Created a new DOS (MBR) disklabel with disk identifier 0x${work.did}.\n\n`);
      case 'n': {
        const n = freeN(); if (!n) return menu('All primary partitions are in use.\n');
        if (work.label === 'msdos') { const used = work.parts.length; return ask(`Partition type\n   p   primary (${used} primary, 0 extended, ${4 - used} free)\n   e   extended (container for logical partitions)\n`, 'Select (default p): ', a => { if (a.trim() === 'e') return menu('(extended/logical partitions are not simulated — use GPT for more than 4 partitions)\n'); return ask('', `Partition number (${n}-4, default ${n}): `, b => { const num = b.trim() ? +b : n; if (work.parts.some(p => p.n === num) || num < 1 || num > 4) return menu(`Partition ${num} is already defined or out of range.\n`); return newPart(num); }); }); }
        return ask('', `Partition number (${n}-128, default ${n}): `, b => { const num = b.trim() ? +b : n; if (work.parts.some(p => p.n === num) || num < 1 || num > 128) return menu(`Partition ${num} is already defined. Delete it before re-adding it.\n`); return newPart(num); });
      }
      case 'd': { if (!work.parts.length) return menu('No partition is defined yet!\n'); const last = Math.max(...work.parts.map(p => p.n)); if (work.parts.length === 1) { const n1 = work.parts[0].n; work.parts = []; return menu(`Selected partition ${n1}\nPartition ${n1} has been deleted.\n\n`); } return ask('', `Partition number (${work.parts.map(p => p.n).join(',')}, default ${last}): `, a => { const n = a.trim() ? +a : last; const i = work.parts.findIndex(p => p.n === n); if (i < 0) return menu('Value out of range.\n'); work.parts.splice(i, 1); return menu(`\nPartition ${n} has been deleted.\n\n`); }); }
      case 't': { if (!work.parts.length) return menu('No partition is defined yet!\n'); const last = Math.max(...work.parts.map(p => p.n)); const doType = n => ask('', `${work.label === 'gpt' ? 'Partition type or alias (type L to list all)' : 'Hex code or alias (type L to list all)'}: `, a => { if (a.trim().toUpperCase() === 'L') return menu(work.label === 'gpt' ? '  1 EFI System\n 19 Linux swap\n 20 Linux filesystem\n 44 Linux LVM\nAliases:\n   linux - 0FC63DAF-8483-4772-8E79-3D69D8477DE4\n   swap  - 0657FD6D-A4AB-43C4-84E5-0933C84B4F4F\n   lvm   - E6D6D379-F507-44C2-A23C-238F2A3DF928\n' : ' 82  Linux swap / So\n 83  Linux\n 8e  Linux LVM\n ef  EFI (FAT-12/16/\nAliases:\n   linux - 83\n   swap  - 82\n   lvm   - 8E\n'); const ty = typeFromCode(work.label, a); if (!ty) return menu(`Failed to parse partition type: ${a}\n`); const p = work.parts.find(x => x.n === n); const old = typeName(work.label, p.type); p.type = ty; return menu(`Changed type of partition '${old}' to '${typeName(work.label, ty)}'.\n\n`); });
        if (work.parts.length === 1) return doType(work.parts[0].n);
        return ask('', `Partition number (${work.parts.map(p => p.n).join(',')}, default ${last}): `, a => doType(a.trim() ? +a : last)); }
      case 'l': case 'L': return menu(' 82  Linux swap\n 83  Linux\n 8e  Linux LVM\n (GPT aliases: linux, swap, lvm)\n');
      case 'w': {
        const inuse = s.disks[dev].parts.filter(p => !work.parts.some(q => q.n === p.n && q.start === p.start && q.end === p.end)).map(p => partDev(dev, p.n)).filter(d => devInUse(s, d));
        if (inuse.length) return { o: `\nThe partition table has been altered.\nCalling ioctl() to re-read partition table.\nRe-reading the partition table failed.: Device or resource busy\n(${inuse.join(', ')} is in use — the simulator refuses to change it)\n`, code: 1 };
        for (const p of s.disks[dev].parts) { const d = partDev(dev, p.n); const nw = work.parts.find(q => q.n === p.n); if (!nw || nw.start !== p.start) { delete s.fsys[d]; delete s.pvs[d]; } }
        s.disks[dev] = work; return { o: '\nThe partition table has been altered.\nCalling ioctl() to re-read partition table.\nSyncing disks.\n', code: 0 };
      }
      case 'q': return { o: '', code: 0 };
      case '': return menu('');
      default: return menu(`${k}: unknown command\n`);
    }
  }
  return menu(pre);
};
CMD.gdisk = c => ({ o: '(gdisk is not simulated — use fdisk (press g for GPT) or parted -s)\n', code: 1 });
CMD.parted = c => {
  const s = c.s; const a = c.a.slice(); let script = false; const flags = []; while (a[0] && a[0][0] === '-') { const f = a.shift(); if (f === '-s' || f === '--script') script = true; else if (f === '-l' || f === '--list') { let out = ''; for (const d in s.disks) out += partedPrint(d, s.disks[d]) + '\n'; c.out(out); return 0; } else flags.push(f); }
  const dev = a.shift(); if (!dev) return { e: 'Usage: parted [OPTION]... [DEVICE [COMMAND [PARAMETERS]...]...]\n', code: 1 };
  if (c.env.user !== 'root') return { e: `Error: Error opening ${dev}: Permission denied\n`, code: 1 };
  if (!s.disks[dev]) return { e: `Error: Could not stat device ${dev} - No such file or directory.\n`, code: 1 };
  if (!a.length) return { e: `(interactive parted is not simulated — run it as a one-liner, e.g.\n  parted -s ${dev} mklabel gpt\n  parted -s ${dev} mkpart data xfs 1MiB 1GiB\n or use fdisk ${dev})\n`, code: 1 };
  const d = clone(s.disks[dev]); const isSize = t => /^-?[\d.]+(%|s|B|[kKMGT]i?B|[kKMGT])?$/.test(t);
  while (a.length) {
    const cmd = a.shift();
    if (cmd === 'print' || cmd === 'p') { c.out(partedPrint(dev, d)); continue; }
    if (cmd === 'mklabel' || cmd === 'mktable') { const l = a.shift(); if (!['gpt', 'msdos'].includes(l)) return { e: `Error: Invalid label type ${l}\n`, code: 1 }; if (d.parts.some(p => devInUse(s, partDev(dev, p.n)))) return { e: `Error: Partition(s) on ${dev} are being used.\n`, code: 1 }; d.label = l; d.parts = []; continue; }
    if (cmd === 'mkpart') {
      if (!d.label) return { e: `Error: ${dev}: unrecognised disk label\n(hint: run 'parted -s ${dev} mklabel gpt' first)\n`, code: 1 };
      const words = []; const sizes = []; while (a.length && sizes.length < 2) { const t = a.shift(); if (isSize(t) && !/^(primary|logical|extended)$/.test(t)) sizes.push(t); else words.push(t); }
      if (sizes.length < 2) return { e: 'Error: Expecting a start and end position (e.g. mkpart data xfs 1MiB 513MiB)\n', code: 1 };
      let st = partedSize(sizes[0], d), en = partedSize(sizes[1], d); st = Math.max(1, Math.round(st)); en = Math.min(d.size - 1, Math.round(en));
      if (en <= st) return { e: 'Error: Can\'t have the end before the start!\n', code: 1 };
      if (d.parts.some(p => st < p.end && en > p.start)) return { e: `Error: Can't have overlapping partitions.\n`, code: 1 };
      const n = (() => { for (let i = 1; i <= (d.label === 'gpt' ? 128 : 4); i++) if (!d.parts.some(p => p.n === i)) return i; })(); if (!n) return { e: 'Error: Too many primary partitions.\n', code: 1 };
      const fst = words.find(w => /^(xfs|ext[234]|linux-swap|fat(16|32)|btrfs)$/.test(w));
      d.parts.push({ n, start: st, end: en, type: fst === 'linux-swap' ? 'swap' : 'linux', name: d.label === 'gpt' ? (words.find(w => w !== fst) || '') : '' }); continue;
    }
    if (cmd === 'rm') { const n = +a.shift(); const i = d.parts.findIndex(p => p.n === n); if (i < 0) return { e: `Error: Partition doesn't exist.\n`, code: 1 }; if (devInUse(s, partDev(dev, n))) return { e: `Error: Partition ${dev}${n} is being used. You must unmount it before you modify it with Parted.\n`, code: 1 }; d.parts.splice(i, 1); delete s.fsys[partDev(dev, n)]; delete s.pvs[partDev(dev, n)]; continue; }
    if (cmd === 'set') { const n = +a.shift(), fl = a.shift(), st = a.shift(); const p = d.parts.find(x => x.n === n); if (!p) return { e: `Error: Partition doesn't exist.\n`, code: 1 }; if (fl === 'lvm') p.type = st === 'on' ? 'lvm' : 'linux'; if (fl === 'swap') p.type = st === 'on' ? 'swap' : 'linux'; continue; }
    if (cmd === 'name') { const n = +a.shift(); const p = d.parts.find(x => x.n === n); if (p) p.name = a.shift(); continue; }
    if (cmd === 'unit') { a.shift(); continue; }
    return { e: `Error: Unknown or unsupported command: ${cmd}\n`, code: 1 };
  }
  s.disks[dev] = d; c.out('Information: You may need to update /etc/fstab.\n');
  return 0;
};
function partedPrint(dev, d) { return `Model: Virtio Block Device (virtblk)\nDisk ${dev}: ${(d.size * 1.048576).toFixed(0)}MB\nSector size (logical/physical): 512B/512B\nPartition Table: ${d.label || 'unknown'}\nDisk Flags: \n\nNumber  Start   End     Size    ${d.label === 'gpt' ? 'File system  Name     Flags' : 'Type     File system  Flags'}\n` + d.parts.slice().sort((a, b) => a.n - b.n).map(p => ` ${p.n}      ${(p.start * 1.048576).toFixed(0) + 'MB'}`.padEnd(16) + `${(p.end * 1.048576).toFixed(0)}MB`.padEnd(8) + `${((p.end - p.start) * 1.048576).toFixed(0)}MB`.padEnd(8) + (d.label === 'gpt' ? `             ${p.name.padEnd(9)}${p.type === 'lvm' ? 'lvm' : p.type === 'swap' ? 'swap' : ''}` : `primary               ${p.type === 'lvm' ? 'lvm' : ''}`)).join('\n') + '\n'; }
CMD.partprobe = () => 0; CMD.udevadm = () => 0; CMD.partx = () => 0;
CMD.wipefs = c => { const { o, rest } = getopt(c.a, 'af'); const d = canon(c.s, rest[0]); if (!blockExists(c.s, d)) return { e: `wipefs: error: ${rest[0]}: probing initialization failed: No such file or directory\n`, code: 1 }; if (devInUse(c.s, d)) return { e: `wipefs: error: ${rest[0]}: probing initialization failed: Device or resource busy\n`, code: 1 }; if (o.a) { delete c.s.fsys[d]; if (c.s.pvs[d] && !c.s.pvs[d].vg) delete c.s.pvs[d]; if (c.s.disks[d]) { c.s.disks[d].label = null; c.s.disks[d].parts = []; } } };
// ---------- lsblk / blkid ----------
function mountpointsOf(s, dev) { const l = s.mounts.filter(m => m.src === dev).map(m => m.mp); if (s.swaps.includes(dev)) l.push('[SWAP]'); return l.join(','); }
CMD.lsblk = c => {
  const s = c.s; const { o, rest } = getopt(c.a, 'fpnlo:'); const f = o.f;
  const lines = [f ? 'NAME          FSTYPE      FSVER LABEL   UUID                                 FSAVAIL FSUSE% MOUNTPOINTS' : 'NAME          MAJ:MIN RM  SIZE RO TYPE MOUNTPOINTS'];
  let minor = 0;
  const row = (pre, name, dev, type) => { const fsx = s.fsys[dev] || (s.pvs[dev] ? { type: 'LVM2_member', uuid: s.pvs[dev].uuid || (s.pvs[dev].uuid = rhex(6) + '-' + rhex(4) + '-' + rhex(4)), label: '' } : null); const mp = mountpointsOf(s, dev); const nm = (pre + (o.p ? dev : name)).padEnd(14); if (f) return `${nm}${(fsx ? fsx.type : '').padEnd(12)}${(fsx && fsx.type === 'xfs' ? '' : fsx && fsx.type === 'ext4' ? '1.0' : fsx && fsx.type === 'LVM2_member' ? 'LVM2 001' : '').padEnd(6)}${((fsx && fsx.label) || '').padEnd(8)}${((fsx && fsx.uuid) || '').padEnd(37)}${mp ? '  ' + sizeStr(bsize(s, dev) * 0.9) + '     5% ' : '               '}${mp}`; return `${nm}${('252:' + (minor++)).padEnd(8)} 0 ${sizeStr(bsize(s, dev)).padStart(5)}  0 ${type.padEnd(5)}${mp}`; };
  const want = rest.length ? rest.map(x => canon(s, x)) : null;
  for (const d of Object.keys(s.disks)) {
    if (want && !want.includes(d)) continue;
    lines.push(row('', basename(d), d, 'disk'));
    const parts = s.disks[d].parts.slice().sort((a, b) => a.n - b.n);
    const childLV = dv => holdersOf(s, dv);
    if (!parts.length) { const lvs = childLV(d); lvs.forEach((k, i) => lines.push(row(i === lvs.length - 1 ? '└─' : '├─', basename(lvDev(k)), lvDev(k), 'lvm'))); }
    parts.forEach((p, i) => { const last = i === parts.length - 1; const pd = partDev(d, p.n); lines.push(row(last ? '└─' : '├─', basename(pd), pd, 'part')); const lvs = childLV(pd); lvs.forEach((k, j) => lines.push(row((last ? '  ' : '│ ') + (j === lvs.length - 1 ? '└─' : '├─'), basename(lvDev(k)), lvDev(k), 'lvm'))); });
  }
  c.out(lines.join('\n') + '\n');
};
CMD.blkid = c => { const s = c.s; const bo = getopt(c.a, 's:o:p'); if (bo.o.o === 'value' && bo.o.s) { const d = canon(s, bo.rest[0] || ''); const f = s.fsys[d]; if (!f) return 2; const v = { UUID: f.uuid, LABEL: f.label, TYPE: f.type }[bo.o.s]; if (v) c.line(v); return v ? 0 : 2; } const devs = bo.rest.map(x => canon(s, x)); const l = (devs.length ? devs : allBlock(s)).filter(d => s.fsys[d] || s.pvs[d]); if (!l.length) return 2; for (const d of l) { const f = s.fsys[d]; if (f) c.line(`${d}: ${f.label ? `LABEL="${f.label}" ` : ''}UUID="${f.uuid}" ${f.type === 'xfs' ? 'BLOCK_SIZE="512" ' : f.type === 'ext4' ? 'BLOCK_SIZE="4096" ' : ''}TYPE="${f.type}"${partOf(s, d) ? ` PARTUUID="${(f.puuid || (f.puuid = uuid()))}"` : ''}`); else c.line(`${d}: UUID="${s.pvs[d].uuid || (s.pvs[d].uuid = rhex(6) + '-' + rhex(4))}" TYPE="LVM2_member"`); } };
CMD.findfs = c => { const d = canon(c.s, c.a[0]); if (!blockExists(c.s, d)) return { e: `findfs: unable to resolve '${c.a[0]}'\n`, code: 1 }; c.line(d); };
// ---------- LVM ----------
function lvmRoot(c) { if (c.env.user !== 'root') throw err('  WARNING: Running as a non-root user. Functionality may be unavailable.\n  /run/lock/lvm/P_global:aux: open failed: Permission denied'); }
CMD.pvcreate = c => {
  lvmRoot(c); const s = c.s; const { rest } = getopt(c.a, 'fyv'); if (!rest.length) return { e: '  Please enter a physical volume path.\n  Run `pvcreate --help\' for more information.\n', code: 3 };
  for (const d0 of rest) { const d = canon(c.s, d0); if (!blockExists(s, d) || lvKeyOf(s, d)) { c.err(`  No device found for ${d0}.\n`); return 5; } if (s.disks[d] && s.disks[d].parts.length) { c.err(`  Cannot use ${d0}: device is partitioned\n`); return 5; } if (s.pvs[d]) { c.err(`  Can't initialize physical volume "${d0}" of volume group "${s.pvs[d].vg}" without -ff\n`); return 5; } if (devInUse(s, d)) { c.err(`  Can't open ${d0} exclusively.  Mounted filesystem?\n`); return 5; } if (s.fsys[d] && !c.a.includes('-f') && !c.a.includes('-y')) { c.err(`WARNING: ${s.fsys[d].type} signature detected on ${d0}. Wipe it? [y/n]: y\n  Wiping ${s.fsys[d].type} signature on ${d0}.\n`); } delete s.fsys[d]; s.pvs[d] = { vg: null, uuid: rhex(6) + '-' + rhex(4) + '-' + rhex(4) }; c.line(`  Physical volume "${d0}" successfully created.`); }
};
CMD.pvremove = c => { lvmRoot(c); for (const d0 of c.a.filter(x => x[0] !== '-')) { const d = canon(c.s, d0); if (!c.s.pvs[d]) { c.err(`  No PV found on device ${d0}.\n`); return 5; } if (c.s.pvs[d].vg) { c.err(`  PV ${d0} is used by VG ${c.s.pvs[d].vg} so please use vgreduce first.\n`); return 5; } delete c.s.pvs[d]; c.line(`  Labels on physical volume "${d0}" successfully wiped.`); } };
CMD.pvs = c => { const s = c.s; c.line('  PV         VG     Fmt  Attr PSize   PFree  '); for (const d in s.pvs) { const v = s.pvs[d].vg; const vi = v ? vgInfo(s, v) : null; const ps = v ? Math.floor((bsize(s, d) - 1) / vi.pe) * vi.pe : bsize(s, d); const used = v ? Math.min(ps, Math.max(0, vi.used - vi.pvs.slice(0, vi.pvs.indexOf(d)).reduce((a, p) => a + Math.floor((bsize(s, p) - 1) / vi.pe) * vi.pe, 0))) : 0; c.line(`  ${d.padEnd(10)} ${(v || '').padEnd(6)} lvm2 ${v ? 'a--' : '---'}  ${(sizeStr(ps).replace(/([MG])$/, '').padStart(5) + (ps >= 1024 ? 'g' : 'm')).padEnd(7)} ${sizeStr(ps - used).replace(/([MG])$/, '') + (ps - used >= 1024 ? 'g' : 'm')}`); } };
CMD.pvdisplay = c => { const s = c.s; for (const d in s.pvs) { const v = s.pvs[d].vg; c.out(`  --- Physical volume ---\n  PV Name               ${d}\n  VG Name               ${v || ''}\n  PV Size               ${sizeStr(bsize(s, d))}iB\n  Allocatable           ${v ? 'yes' : 'NO'}\n  PE Size               ${v ? s.vgs[v].pe + '.00 MiB' : '0'}\n  PV UUID               ${s.pvs[d].uuid || ''}\n\n`); } };
CMD.pvscan = c => CMD.pvs(c);
CMD.vgcreate = c => {
  lvmRoot(c); const s = c.s; const { o, rest } = getopt(c.a, 's:yf', { physicalextentsize: 1 }); const name = rest[0]; const devs = rest.slice(1).map(d => canon(s, d));
  if (!name || !devs.length) return { e: '  Please enter a volume group name and physical volumes.\n', code: 3 };
  if (s.vgs[name]) return { e: `  A volume group called ${name} already exists.\n`, code: 5 };
  const pe = o.s || o.physicalextentsize ? parseSize(o.s || o.physicalextentsize, 'M') : 4; if (!pe || (pe & (pe - 1)) !== 0 && pe >= 1) return { e: `  Invalid physical extent size ${o.s}: must be a power of 2.\n`, code: 3 };
  for (const d of devs) { if (!blockExists(s, d)) return { e: `  No device found for ${d}.\n`, code: 5 }; if (s.pvs[d] && s.pvs[d].vg) return { e: `  Physical volume '${d}' is already in volume group '${s.pvs[d].vg}'\n  Unable to add physical volume '${d}' to volume group '${s.pvs[d].vg}'\n`, code: 5 }; if (s.disks[d] && s.disks[d].parts.length) return { e: `  Cannot use ${d}: device is partitioned\n`, code: 5 }; if (devInUse(s, d)) return { e: `  Cannot use ${d}: device is in use\n`, code: 5 }; }
  for (const d of devs) { if (!s.pvs[d]) { delete s.fsys[d]; s.pvs[d] = { vg: null, uuid: rhex(6) + '-' + rhex(4) }; c.line(`  Physical volume "${d}" successfully created.`); } s.pvs[d].vg = name; }
  s.vgs[name] = { pe, uuid: rhex(6) }; c.line(`  Volume group "${name}" successfully created`);
};
CMD.vgextend = c => { lvmRoot(c); const s = c.s; const { rest } = getopt(c.a, 'yf'); const name = rest[0]; if (!s.vgs[name]) return { e: `  Volume group "${name}" not found\n  Cannot process volume group ${name}\n`, code: 5 }; for (const d0 of rest.slice(1)) { const d = canon(s, d0); if (!blockExists(s, d)) return { e: `  No device found for ${d0}.\n`, code: 5 }; if (s.pvs[d] && s.pvs[d].vg) return { e: `  Physical volume '${d0}' is already in volume group '${s.pvs[d].vg}'\n`, code: 5 }; if (s.disks[d] && s.disks[d].parts.length) return { e: `  Cannot use ${d0}: device is partitioned\n`, code: 5 }; if (devInUse(s, d)) return { e: `  Cannot use ${d0}: device is in use\n`, code: 5 }; if (!s.pvs[d]) { delete s.fsys[d]; s.pvs[d] = { vg: null, uuid: rhex(6) }; c.line(`  Physical volume "${d0}" successfully created.`); } s.pvs[d].vg = name; } c.line(`  Volume group "${name}" successfully extended`); };
CMD.vgreduce = c => { lvmRoot(c); const s = c.s; const [name, d0] = c.a.filter(x => x[0] !== '-'); const d = canon(s, d0); if (!s.pvs[d] || s.pvs[d].vg !== name) return { e: `  Physical Volume "${d0}" not found in Volume Group "${name}".\n`, code: 5 }; const vi = vgInfo(s, name); const after = vi.size - Math.floor((bsize(s, d) - 1) / vi.pe) * vi.pe; if (after < vi.used) return { e: `  Physical volume "${d0}" still in use\n`, code: 5 }; s.pvs[d].vg = null; c.line(`  Removed "${d0}" from volume group "${name}"`); };
CMD.vgremove = c => { lvmRoot(c); const s = c.s; const { rest } = getopt(c.a, 'fy'); const name = rest[0]; if (!s.vgs[name]) return { e: `  Volume group "${name}" not found\n`, code: 5 }; if (name === 'rhel') return { e: '  (refusing to remove the system volume group in the simulator)\n', code: 5 }; const lvs = vgInfo(s, name).lvs; if (lvs.some(k => devInUse(s, lvDev(k)))) return { e: `  Logical volume ${lvs.find(k => devInUse(s, lvDev(k)))} contains a filesystem in use.\n`, code: 5 }; for (const k of lvs) { delete s.fsys[lvDev(k)]; delete s.lvs[k]; } for (const d in s.pvs) if (s.pvs[d].vg === name) s.pvs[d].vg = null; delete s.vgs[name]; c.line(`  Volume group "${name}" successfully removed`); };
CMD.vgs = c => { const s = c.s; c.line('  VG     #PV #LV #SN Attr   VSize   VFree  '); for (const v in s.vgs) { const i = vgInfo(s, v); c.line(`  ${v.padEnd(6)} ${String(i.pvs.length).padStart(3)} ${String(i.lvs.length).padStart(3)}   0 wz--n- ${(sizeStr(i.size).replace(/([MG])$/, '') + (i.size >= 1024 ? 'g' : 'm')).padStart(7)} ${sizeStr(i.free).replace(/([MG])$/, '') + (i.free >= 1024 ? 'g' : 'm')}`); } };
CMD.vgdisplay = c => { const s = c.s; const names = c.a.filter(x => x[0] !== '-'); for (const v of (names.length ? names : Object.keys(s.vgs))) { const i = vgInfo(s, v); if (!i) { c.err(`  Volume group "${v}" not found\n`); return 5; } c.out(`  --- Volume group ---\n  VG Name               ${v}\n  Format                lvm2\n  VG Access             read/write\n  VG Status             resizable\n  Cur LV                ${i.lvs.length}\n  Open LV               ${i.lvs.filter(k => devInUse(s, lvDev(k))).length}\n  Cur PV                ${i.pvs.length}\n  VG Size               ${sizeStr(i.size)}iB\n  PE Size               ${i.pe}.00 MiB\n  Total PE              ${i.size / i.pe}\n  Alloc PE / Size       ${i.used / i.pe} / ${sizeStr(i.used)}iB\n  Free  PE / Size       ${i.free / i.pe} / ${sizeStr(i.free)}iB\n  VG UUID               ${s.vgs[v].uuid}\n\n`); } };
CMD.vgscan = c => c.line('  Found volume group' + Object.keys(c.s.vgs).map(v => ` "${v}"`).join(',') + ' using metadata type lvm2');
CMD.vgchange = () => 0; CMD.lvscan = c => { for (const k in c.s.lvs) c.line(`  ACTIVE            '/dev/${k}' [${sizeStr(c.s.lvs[k].size)}iB] inherit`); };
function lvKeyFrom(s, x) { const d = canon(s, x); return lvKeyOf(s, d) || (s.lvs[x] ? x : null); }
CMD.lvcreate = c => {
  lvmRoot(c); const s = c.s; const { o, rest } = getopt(c.a, 'n:L:l:yW:Z:', { name: 1, size: 1, extents: 1, wipesignatures: 1 });
  const name = o.n || o.name; let vg = rest[0]; if (vg && vg.startsWith('/dev/')) vg = vg.slice(5);
  if (!name) return { e: '  (simulator) please name the LV with -n NAME\n', code: 3 };
  if (!vg || !s.vgs[vg]) return { e: `  Volume group "${vg || ''}" not found\n  Cannot process volume group ${vg || ''}\n`, code: 5 };
  if (s.lvs[vg + '/' + name]) return { e: `  Logical Volume "${name}" already exists in volume group "${vg}"\n`, code: 5 };
  const i = vgInfo(s, vg); let size;
  const L = o.L || o.size, l = o.l || o.extents;
  if (L) { const v = parseSize(L, 'M'); if (v == null) return { e: `  Invalid argument for --size: ${L}\n`, code: 3 }; size = Math.ceil(v / i.pe) * i.pe; if (size !== v) c.line(`  Rounding up size to full physical extent ${sizeStr(size)}iB`); }
  else if (l) { const m = String(l).match(/^(\d+)(%(FREE|VG|PVS))?$/i); if (!m) return { e: `  Invalid argument for --extents: ${l}\n`, code: 3 }; size = m[2] ? Math.floor((m[3].toUpperCase() === 'FREE' ? i.free : i.size) * (+m[1]) / 100 / i.pe) * i.pe : (+m[1]) * i.pe; }
  else return { e: '  Please specify either size or extents but not both.\n', code: 3 };
  if (size > i.free) return { e: `  Volume group "${vg}" has insufficient free space (${i.free / i.pe} extents): ${size / i.pe} required.\n`, code: 5 };
  s.lvs[vg + '/' + name] = { size }; c.line(`  Logical volume "${name}" created.`);
};
CMD.lvextend = c => {
  lvmRoot(c); const s = c.s; const { o, rest } = getopt(c.a, 'L:l:rnfy', { size: 1, extents: 1, resizefs: 0, 'resize-mode': 0 });
  const allowShrink = c.a.includes('--resize-mode'); const k = lvKeyFrom(s, rest[0] || ''); if (!k) return { e: `  Failed to find logical volume "${rest[0] || ''}"\n`, code: 5 };
  const vg = k.split('/')[0]; const i = vgInfo(s, vg); const cur = s.lvs[k].size; let ns;
  const L = o.L || o.size, l = o.l || o.extents;
  if (L) { const plus = /^\+/.test(L), minus = /^-/.test(L); const v = parseSize(L.replace(/^[+-]/, ''), 'M'); if (v == null) return { e: `  Invalid argument for --size: ${L}\n`, code: 3 }; ns = plus ? cur + v : minus ? cur - v : v; ns = Math.ceil(ns / i.pe) * i.pe; }
  else if (l) { const m = String(l).match(/^([+-]?)(\d+)(%(FREE|VG|PVS))?$/i); if (!m) return { e: `  Invalid argument for --extents: ${l}\n`, code: 3 }; let ext = m[3] ? Math.floor((m[4].toUpperCase() === 'FREE' ? i.free : i.size) * (+m[2]) / 100 / i.pe) * i.pe : (+m[2]) * i.pe; ns = m[1] === '+' ? cur + ext : m[1] === '-' ? cur - ext : ext; }
  else if (rest[1]) { const pv = canon(s, rest[1]); ns = cur + i.free; void pv; }
  else return { e: '  Please specify either size or extents.\n', code: 3 };
  if (ns === cur) return { e: `  New size (${ns / i.pe} extents) matches existing size (${cur / i.pe} extents).\n`, code: 5 };
  if (ns < cur && !allowShrink) return { e: `  New size given (${ns / i.pe} extents) not larger than existing size (${cur / i.pe} extents)\n`, code: 3 };
  const f = s.fsys[lvDev(k)];
  if (ns < cur && f && f.type === 'xfs') return { e: '  xfs filesystems cannot be reduced.\n', code: 5 };
  if (ns - cur > i.free) return { e: `  Insufficient free space: ${(ns - cur) / i.pe} extents needed, but only ${i.free / i.pe} available\n`, code: 5 };
  s.lvs[k].size = ns;
  c.line(`  Size of logical volume ${k} changed from ${sizeStr(cur)}iB (${cur / i.pe} extents) to ${sizeStr(ns)}iB (${ns / i.pe} extents).\n  Logical volume ${k} successfully resized.`);
  if ((o.r || o.resizefs) && f) { if (f.type === 'xfs' && !s.mounts.some(m => m.src === lvDev(k))) { c.err('  xfs_growfs: /dev/... is not a mounted XFS filesystem (mount it first)\n'); return 1; } f.size = ns; c.line(f.type === 'xfs' ? `meta-data=${lvDev(k)}  isize=512    agcount=4\ndata blocks changed from ${cur * 256} to ${ns * 256}` : `resize2fs 1.47.1 (20-May-2024)\nThe filesystem on ${lvDev(k)} is now ${ns * 256} (4k) blocks long.`); }
};
CMD.lvreduce = c => { c.a.push('--resize-mode'); return CMD.lvextend(c); };
CMD.lvremove = c => { lvmRoot(c); const s = c.s; const { rest } = getopt(c.a, 'fy'); for (const x of rest) { const k = lvKeyFrom(s, x); if (!k) return { e: `  Failed to find logical volume "${x}"\n`, code: 5 }; if (devInUse(s, lvDev(k))) return { e: `  Logical volume ${k} contains a filesystem in use.\n`, code: 5 }; if (k.startsWith('rhel/')) return { e: '  (refusing to remove a system LV in the simulator)\n', code: 5 }; delete s.lvs[k]; delete s.fsys[lvDev(k)]; c.line(`  Logical volume "${k.split('/')[1]}" successfully removed.`); } };
CMD.lvs = c => { const s = c.s; c.line('  LV     VG     Attr       LSize   Pool Origin Data%  Meta%  Move Log Cpy%Sync Convert'); for (const k in s.lvs) { const [vg, lv] = k.split('/'); const sz = s.lvs[k].size; c.line(`  ${lv.padEnd(6)} ${vg.padEnd(6)} -wi-${devInUse(s, lvDev(k)) ? 'ao' : 'a-'}---- ${(sizeStr(sz).replace(/([MG])$/, '') + (sz >= 1024 ? 'g' : 'm')).padStart(7)}`); } };
CMD.lvdisplay = c => { const s = c.s; const names = c.a.filter(x => x[0] !== '-'); for (const k of Object.keys(s.lvs).filter(k => !names.length || names.some(n => lvKeyFrom(s, n) === k || n === k.split('/')[0]))) { const [vg, lv] = k.split('/'); c.out(`  --- Logical volume ---\n  LV Path                /dev/${vg}/${lv}\n  LV Name                ${lv}\n  VG Name                ${vg}\n  LV Write Access        read/write\n  LV Status              available\n  # open                 ${devInUse(s, lvDev(k)) ? 1 : 0}\n  LV Size                ${sizeStr(s.lvs[k].size)}iB\n  Current LE             ${s.lvs[k].size / s.vgs[vg].pe}\n  Block device           253:${Object.keys(s.lvs).indexOf(k)}\n\n`); } };
// ---------- filesystems ----------
function mkfsGeneric(c, type, label, force, dev0) {
  const s = c.s; const d = canon(s, dev0);
  if (!dev0) throw err(`no device specified`);
  if (!blockExists(s, d)) throw err(`${dev0}: No such file or directory`);
  if (s.disks[d] && s.disks[d].parts.length) throw err(`${dev0} contains a partition table — did you mean ${dev0}1? (use -f to overwrite)`);
  if (devInUse(s, d) === 'mounted' || devInUse(s, d) === 'swap') throw err(`cannot open ${dev0}: Device or resource busy`);
  if (s.pvs[d]) throw err(`${dev0} is an LVM physical volume — create the filesystem on a logical volume instead`);
  if (s.fsys[d] && type === 'xfs' && !force) throw err(`${dev0} appears to contain an existing filesystem (${s.fsys[d].type}).\nmkfs.xfs: Use the -f option to force overwrite.`);
  s.fsys[d] = { type, uuid: type === 'vfat' ? (rhex(4) + '-' + rhex(4)).toUpperCase() : uuid(), label: label || '', size: bsize(s, d) };
  return d;
}
CMD['mkfs.xfs'] = c => { const { o, rest } = getopt(c.a, 'fL:qK'); if (c.env.user !== 'root') throw err('Permission denied'); if (o.L && o.L.length > 12) throw err(`label ${o.L} is too long (max 12 chars)`); const d = mkfsGeneric(c, 'xfs', o.L, o.f, rest[0]); const sz = bsize(c.s, d); c.out(`meta-data=${rest[0].padEnd(22)} isize=512    agcount=4, agsize=${sz * 64} blks\n         =                       sectsz=512   attr=2, projid32bit=1\ndata     =                       bsize=4096   blocks=${sz * 256}, imaxpct=25\nnaming   =version 2              bsize=4096   ascii-ci=0, ftype=1\nlog      =internal log           bsize=4096   blocks=16384, version=2\nrealtime =none                   extsz=4096   blocks=0, rtextents=0\n`); };
CMD['mkfs.ext4'] = c => { const { o, rest } = getopt(c.a, 'FL:qm:'); if (c.env.user !== 'root') throw err('Permission denied'); const go = () => { const d = mkfsGeneric(c, 'ext4', o.L, true, rest[0]); return { o: `mke2fs 1.47.1 (20-May-2024)\nCreating filesystem with ${bsize(c.s, d) * 256} 4k blocks and ${bsize(c.s, d) * 64} inodes\nFilesystem UUID: ${c.s.fsys[d].uuid}\nAllocating group tables: done\nWriting inode tables: done\nCreating journal (16384 blocks): done\nWriting superblocks and filesystem accounting information: done\n\n` }; }; const d0 = canon(c.s, rest[0]); if (c.s.fsys[d0] && !o.F) return { o: `mke2fs 1.47.1 (20-May-2024)\n${rest[0]} contains a ${c.s.fsys[d0].type} file system\n`, ask: { q: 'Proceed anyway? (y,N) ' }, k: a => /^y/i.test(a) ? go() : { code: 1 } }; return go(); };
CMD['mkfs.vfat'] = c => { const { o, rest } = getopt(c.a, 'n:F:I'); if (c.env.user !== 'root') throw err('Permission denied'); if (o.n && o.n.length > 11) throw err('Label can be no longer than 11 characters'); mkfsGeneric(c, 'vfat', o.n ? o.n.toUpperCase() : '', true, rest[0]); c.line('mkfs.fat 4.2 (2021-01-31)'); };
CMD.mkfs = c => { const { o, rest } = getopt(c.a, 't:fL:n:'); const t = (o.t || 'ext2').toLowerCase(); const map = { xfs: 'mkfs.xfs', ext4: 'mkfs.ext4', ext3: 'mkfs.ext4', vfat: 'mkfs.vfat', fat: 'mkfs.vfat', msdos: 'mkfs.vfat' }; if (!map[t]) throw err(`unsupported filesystem type ${t}`); if (map[t] === 'mkfs.vfat' && !pkgInstalled(c.s, 'dosfstools')) return { e: 'mkfs: failed to execute mkfs.vfat: No such file or directory\n', code: 1 }; const args = []; if (o.f) args.push('-f'); if (o.L) args.push(map[t] === 'mkfs.vfat' ? '-n' : '-L', o.L); if (o.n) args.push('-n', o.n); return CMD[map[t]](Object.assign(c, { a: args.concat(rest) })); };
CMD.mkswap = c => { const { o, rest } = getopt(c.a, 'fL:'); if (c.env.user !== 'root') throw err('Permission denied'); const s = c.s; const d0 = rest[0]; const d = canon(s, d0); if (!d0) throw err('no device specified'); if (!blockExists(s, d)) { const n = get(s, P(c, d0)); if (n && n.t === 'f') throw err(`(swap files are not modelled in this simulator — use a partition or LV)`); throw err(`cannot open ${d0}: No such file or directory`); } if (s.disks[d] && s.disks[d].parts.length) throw err(`${d0}: Device contains a partition table — use a partition like ${d0}1`); if (devInUse(s, d)) throw err(`${d0}: Device or resource busy`); if (s.pvs[d]) throw err(`${d0} is an LVM physical volume`); s.fsys[d] = { type: 'swap', uuid: uuid(), label: o.L || '', size: bsize(s, d) }; c.line(`Setting up swapspace version 1, size = ${sizeStr(bsize(s, d))}iB (${bsize(s, d) * 1048576 - 4096} bytes)\nno label, UUID=${s.fsys[d].uuid}`); };
CMD.swapon = c => {
  const s = c.s; const { o, rest } = getopt(c.a, 'asv', { show: 0, summary: 0 });
  if (o.s || o.show || o.summary || (!rest.length && !o.a)) { if (!s.swaps.length) return 0; c.line('NAME      TYPE      SIZE USED PRIO'); for (const d of s.swaps) c.line(`${d.padEnd(9)} ${lvKeyOf(s, d) ? 'partition' : 'partition'} ${sizeStr(bsize(s, d)).padStart(5)}   0B   -2`); return 0; }
  if (c.env.user !== 'root') throw err('Permission denied');
  if (o.a) { for (const e of fstabEntries(s)) if (e.type === 'swap') { const d = canon(s, e.spec); if (s.swaps.includes(d)) continue; if (!blockExists(s, d)) { c.err(`swapon: cannot find the device for ${e.spec}\n`); continue; } if (!s.fsys[d] || s.fsys[d].type !== 'swap') { c.err(`swapon: ${e.spec}: read swap header failed\n`); continue; } s.swaps.push(d); } return 0; }
  for (const x of rest) { const d = canon(s, x); if (!blockExists(s, d)) { c.err(`swapon: cannot open ${x}: No such file or directory\n`); return 1; } if (!s.fsys[d] || s.fsys[d].type !== 'swap') { c.err(`swapon: ${x}: read swap header failed\n`); return 1; } if (s.swaps.includes(d)) { c.err(`swapon: ${x}: swapon failed: Device or resource busy\n`); return 1; } s.swaps.push(d); }
};
CMD.swapoff = c => { const s = c.s; if (c.a.includes('-a')) { s.swaps = []; return 0; } for (const x of c.a) { const d = canon(s, x); if (!s.swaps.includes(d)) { c.err(`swapoff: ${x}: swapoff failed: Invalid argument\n`); return 1; } s.swaps = s.swaps.filter(y => y !== d); } };
CMD.mount = c => {
  const s = c.s; const { o, rest } = getopt(c.a, 't:o:avlr');
  if (!rest.length && !o.a) { const all = s.mounts.map(m => `${m.src} on ${m.mp} type ${m.type} (${m.opts})`); const proc = ['proc on /proc type proc (rw,nosuid,nodev,noexec,relatime)', 'sysfs on /sys type sysfs (rw,nosuid,nodev,noexec,relatime,seclabel)', 'tmpfs on /run type tmpfs (rw,nosuid,nodev,seclabel,size=744288k,nr_inodes=819200,mode=755,inode64)']; if (s.svc.autofs && s.svc.autofs.act) for (const e of autofsMaps(s)) if (!e.missing && e.mp !== '/-') proc.push(`${e.map} on ${e.mp} type autofs (rw,relatime,fd=17,pgrp=1,timeout=300,minproto=5,maxproto=5,indirect)`); c.out(proc.concat(all).join('\n') + '\n'); return 0; }
  if (c.env.user !== 'root') throw err('only root can do that');
  if (s.fstabDirty) c.err('mount: (hint) your fstab has been modified, but systemd still uses\n       the old version; use \'systemctl daemon-reload\' to reload.\n');
  if (o.a) { let code = 0; for (const e of fstabEntries(s)) { if (e.bad) { c.err(`mount: /etc/fstab: parse error at line ${e.line} -- ignored\n`); code = 1; continue; } if (e.type === 'swap' || e.mp === 'none' || /(^|,)noauto(,|$)/.test(e.opts) || s.mounts.some(m => m.mp === e.mp)) continue; const r = mountOne(s, e.spec, e.mp, e.type, e.opts); if (r) { c.err(`mount: ${e.mp}: ${r}\n`); code = 32; } else if (o.v) c.line(`${e.mp.padEnd(20)}: successfully mounted`); } return code; }
  let [src, mp] = rest; const opts = o.o || 'defaults';
  if (o.o && /remount/.test(o.o)) { const m = s.mounts.find(x => x.mp === P(c, src) || x.src === canon(s, src)); if (!m) throw err(`${src}: mount point not mounted or bad option.`); m.opts = m.opts.replace(/^r[ow]/, /(^|,)ro(,|$)/.test(o.o) ? 'ro' : 'rw'); return 0; }
  if (!mp) { const e = fstabEntries(s).find(x => x.mp === P(c, src) || canon(s, x.spec) === canon(s, src)); if (!e) throw err(`${src}: can't find in /etc/fstab.`); src = e.spec; mp = e.mp; return (r => r ? { e: `mount: ${mp}: ${r}\n`, code: 32 } : 0)(mountOne(s, src, mp, o.t || e.type, e.opts)); }
  const r = mountOne(s, src, P(c, mp), o.t, opts); if (r) return { e: `mount: ${P(c, mp)}: ${r}\n${/wrong fs type/.test(r) ? '       dmesg(1) may have more information after failed mount system call.\n' : ''}`, code: 32 };
};
CMD.umount = c => { const s = c.s; const { rest } = getopt(c.a, 'lfa'); if (c.env.user !== 'root') throw err('only root can do that'); for (const x of rest) { const p = P(c, x); const d = canon(s, x); const i = s.mounts.findIndex(m => m.mp === p || m.src === d || m.src === x); if (i < 0) { c.err(`umount: ${x}: not mounted.\n`); return 32; } const m = s.mounts[i]; if (m.mp === '/' || m.mp === '/boot') { c.err(`umount: ${m.mp}: target is busy.\n`); return 32; } if (c.env.cwd === m.mp || c.env.cwd.startsWith(m.mp + '/')) { c.err(`umount: ${m.mp}: target is busy.\n`); return 32; } if (m.mat) for (const q of m.mat) rmPath(s, q); s.mounts.splice(i, 1); } };
CMD.findmnt = c => {
  const s = c.s; const { o, rest } = getopt(c.a, 'snlD', { verify: 0, fstab: 0 });
  if (o.verify) { let errs = 0; const out = []; for (const e of fstabEntries(s)) { out.push(e.mp); if (e.bad) { out.push('   [E] parse error'); errs++; continue; } if (e.type === 'swap') { const d = canon(s, e.spec); if (!blockExists(s, d)) { out.push(`   [E] ${e.spec} does not exist`); errs++; } continue; } if (/^[^/]+:\//.test(e.spec)) { if (!pkgInstalled(s, 'nfs-utils')) { out.push('   [E] unsupported filesystem type'); errs++; } continue; } const d = canon(s, e.spec); if (!blockExists(s, d)) { out.push(`   [E] ${e.spec} does not exist`); errs++; continue; } if (!get(s, e.mp)) { out.push(`   [E] target ${e.mp} does not exist`); errs++; } const f = s.fsys[d]; if (!f) { out.push(`   [E] cannot detect on-disk filesystem type`); errs++; } else if (e.type !== 'auto' && e.type !== f.type) { out.push(`   [E] ${e.type} does not match with on-disk ${f.type}`); errs++; } } c.out(out.join('\n') + `\n\n${errs} parse errors, ${errs} errors, 0 warnings\n`); return errs ? 1 : 0; }
  let ms = s.mounts; if (rest.length) ms = ms.filter(m => rest.some(r => m.mp === P(c, r) || m.src === canon(s, r))); if (!ms.length) return 1;
  c.out('TARGET'.padEnd(28) + 'SOURCE'.padEnd(36) + 'FSTYPE  OPTIONS\n' + ms.map(m => m.mp.padEnd(28) + m.src.padEnd(36) + m.type.padEnd(8) + m.opts).join('\n') + '\n');
};
CMD.df = c => { const s = c.s; const { o, rest } = getopt(c.a, 'hTiP'); let ms = s.mounts; if (rest.length) ms = ms.filter(m => rest.some(r => P(c, r) === m.mp || P(c, r).startsWith(m.mp === '/' ? '/' : m.mp + '/'))).slice(-1); const sz = m => { const f = s.fsys[m.src]; return f ? f.size : 2048; }; c.out(`Filesystem${' '.repeat(26)}${o.T ? 'Type ' : ''} ${o.h ? ' Size  Used Avail' : '1K-blocks    Used Available'} Use% Mounted on\n` + ms.map(m => { const t = sz(m); const u = Math.round(t * 0.06) || 1; const f = v => o.h ? sizeStr(v).padStart(5) : String(v * 1024).padStart(9); return `${m.src.padEnd(36)}${o.T ? m.type.padEnd(5) + ' ' : ''}${f(t)} ${f(u)} ${f(t - u)}   6% ${m.mp}`; }).join('\n') + '\n'); };
CMD.xfs_growfs = c => { const s = c.s; const t = c.a.filter(x => x[0] !== '-')[0]; const m = s.mounts.find(x => x.mp === P(c, t || '') || x.src === canon(s, t || '')); if (!m) return { e: `xfs_growfs: ${t} is not a mounted XFS filesystem\n`, code: 1 }; const f = s.fsys[m.src]; if (!f || f.type !== 'xfs') return { e: `xfs_growfs: ${t} is not a mounted XFS filesystem\n`, code: 1 }; const old = f.size; f.size = bsize(s, m.src); c.out(`meta-data=${m.src}  isize=512    agcount=4, agsize=${old * 64} blks\ndata     =                       bsize=4096   blocks=${old * 256}, imaxpct=25\ndata blocks changed from ${old * 256} to ${f.size * 256}\n`); };
CMD.resize2fs = c => { const s = c.s; const t = c.a.filter(x => x[0] !== '-')[0]; const d = canon(s, t || ''); const f = s.fsys[d]; if (!f) return { e: `resize2fs: No such file or directory while trying to open ${t}\nCouldn't find valid filesystem superblock.\n`, code: 1 }; if (f.type !== 'ext4') return { e: `resize2fs: Bad magic number in super-block while trying to open ${t}\n(${t} has ${f.type} — use xfs_growfs for XFS)\n`, code: 1 }; f.size = bsize(s, d); c.out(`resize2fs 1.47.1 (20-May-2024)\nResizing the filesystem on ${t} to ${f.size * 256} (4k) blocks.\nThe filesystem on ${t} is now ${f.size * 256} (4k) blocks long.\n\n`); };
CMD.e2label = c => { const d = canon(c.s, c.a[0]); const f = c.s.fsys[d]; if (!f || f.type !== 'ext4') return { e: `e2label: Bad magic number in super-block while trying to open ${c.a[0]}\n`, code: 1 }; if (c.a[1] == null) return c.line(f.label); f.label = c.a[1]; };
CMD.tune2fs = c => { const { o, rest } = getopt(c.a, 'L:l'); const d = canon(c.s, rest[0]); const f = c.s.fsys[d]; if (!f || f.type !== 'ext4') return { e: `tune2fs: Bad magic number in super-block while trying to open ${rest[0]}\n`, code: 1 }; if (o.L != null) f.label = o.L; if (o.l) c.out(`Filesystem volume name:   ${f.label || '<none>'}\nFilesystem UUID:          ${f.uuid}\n`); };
CMD.xfs_admin = c => { const { o, rest } = getopt(c.a, 'L:lu'); const d = canon(c.s, rest[0]); const f = c.s.fsys[d]; if (!f || f.type !== 'xfs') return { e: `xfs_admin: ${rest[0]} is not a valid XFS filesystem\n`, code: 1 }; if (o.l) return c.line(`label = "${f.label}"`); if (o.u) return c.line(`UUID = ${f.uuid}`); if (o.L != null) { if (c.s.mounts.some(m => m.src === d)) return { e: `xfs_admin: ${rest[0]} contains a mounted filesystem\n\nfatal error -- couldn't initialize XFS library\n`, code: 1 }; f.label = o.L === '--' ? '' : o.L; c.line(`writing all SBs\nnew label = "${f.label}"`); } };
CMD.fatlabel = c => { const d = canon(c.s, c.a[0]); const f = c.s.fsys[d]; if (!f || f.type !== 'vfat') return { e: `fatlabel: ${c.a[0]}: not a FAT filesystem\n`, code: 1 }; if (c.a[1] == null) return c.line(f.label); f.label = c.a[1].toUpperCase(); };
CMD.xfs_info = c => { const m = c.s.mounts.find(x => x.mp === P(c, c.a[0] || '') || x.src === canon(c.s, c.a[0] || '')); const f = m ? c.s.fsys[m.src] : c.s.fsys[canon(c.s, c.a[0] || '')]; if (!f || f.type !== 'xfs') return { e: `xfs_info: ${c.a[0]} is not a mounted XFS filesystem\n`, code: 1 }; c.out(`meta-data=${m ? m.src : c.a[0]} isize=512 agcount=4\ndata     = bsize=4096 blocks=${f.size * 256}, imaxpct=25\n`); };
CMD.showmount = c => { const h = nfsHost(c.a.filter(x => x[0] !== '-')[0] || 'localhost'); const ex = NFS_EXPORTS[h]; if (!ex) return { e: `clnt_create: RPC: Unknown host\n`, code: 1 }; c.out(`Export list for ${h}:\n` + Object.keys(ex).map(e => `${e.padEnd(16)} *`).join('\n') + '\n'); };
CMD.automount = c => ({ o: '(run autofs with: systemctl enable --now autofs)\n' });

// ---- 08-cmd-misc.js ----
// ===================== COMMANDS: network, time, scheduling, logs, boot, tuned, editors, help =====================
function activeIPs(s) { const a = s.nm.active.enp1s0; if (!a) return []; const v4 = a.ipv4.method === 'auto' ? [s.dhcpIP || '172.25.250.99'] : []; for (const x of (a.ipv4.addresses || '').split(/[,\s]+/).filter(Boolean)) v4.push(x.split('/')[0]); return v4; }
function hostsEntries(s) { const out = []; for (const l of (tryRead(s, '/etc/hosts') || '').split('\n')) { const x = l.replace(/#.*/, '').trim(); if (!x) continue; const f = x.split(/\s+/); for (const n of f.slice(1)) out.push([n, f[0]]); } return out; }
function resolveHost(s, name) { if (/^\d+\.\d+\.\d+\.\d+$/.test(name)) return name; const h = hostsEntries(s).find(e => e[0] === name); if (h) return h[1]; if (name === curHostname(s) || name === shortHost(s)) return activeIPs(s)[0] || '127.0.0.1'; if (DNS[name]) return DNS[name]; const sh = Object.keys(DNS).find(k => k.split('.')[0] === name); return sh ? DNS[sh] : null; }
const NM_KEYS = { 'ipv4.addresses': ['ipv4', 'addresses'], ip4: ['ipv4', 'addresses'], 'ipv4.address': ['ipv4', 'addresses'], 'ipv4.gateway': ['ipv4', 'gateway'], gw4: ['ipv4', 'gateway'], 'ipv4.dns': ['ipv4', 'dns'], 'ipv4.method': ['ipv4', 'method'], 'ipv6.addresses': ['ipv6', 'addresses'], ip6: ['ipv6', 'addresses'], 'ipv6.gateway': ['ipv6', 'gateway'], gw6: ['ipv6', 'gateway'], 'ipv6.dns': ['ipv6', 'dns'], 'ipv6.method': ['ipv6', 'method'], 'connection.autoconnect': ['', 'autoconnect'], autoconnect: ['', 'autoconnect'], 'ipv4.dns-search': ['ipv4', 'search'], 'connection.id': ['', 'id'], con: null };
function nmKeyfile(name, cn) { return `[connection]\nid=${name}\nuuid=${cn.uuid}\ntype=ethernet\ninterface-name=${cn.dev}\n${cn.autoconnect === 'no' ? 'autoconnect=false\n' : ''}\n[ethernet]\n\n[ipv4]\n${(cn.ipv4.addresses || '').split(',').filter(Boolean).map((a, i) => `address${i + 1}=${a.trim()}${i === 0 && cn.ipv4.gateway ? ',' + cn.ipv4.gateway : ''}`).join('\n')}${cn.ipv4.addresses ? '\n' : ''}${cn.ipv4.dns ? 'dns=' + cn.ipv4.dns.replace(/[, ]+/g, ';') + ';\n' : ''}method=${cn.ipv4.method}\n\n[ipv6]\naddr-gen-mode=default\n${(cn.ipv6.addresses || '').split(',').filter(Boolean).map((a, i) => `address${i + 1}=${a.trim()}${i === 0 && cn.ipv6.gateway ? ',' + cn.ipv6.gateway : ''}`).join('\n')}${cn.ipv6.addresses ? '\n' : ''}method=${cn.ipv6.method}\n\n[proxy]\n`; }
function validIPv4CIDR(x) { const m = x.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)(?:\/(\d+))?$/); return m && m.slice(1, 5).every(n => +n <= 255) && (m[5] == null || +m[5] <= 32); }
function validIPv6(x) { return /^[0-9a-f:]+(\/\d{1,3})?$/i.test(x) && x.includes(':'); }
CMD.nmcli = c => {
  const s = c.s; const a = c.a.filter(x => !/^-[tpfg]$/.test(x)); const obj = a[0] || 'general'; const verb = a[1]; const rest = a.slice(2);
  const isObj = (x, full) => full.startsWith(x) && x.length >= 1;
  const conName = n => { if (n === 'id' || n === 'uuid') return null; return Object.keys(s.nm.cons).find(k => k === n || s.nm.cons[k].uuid === n); };
  const root = () => { if (c.env.user !== 'root') throw err('Error: Insufficient privileges.'); };
  if (isObj(obj, 'connection')) {
    if (!verb || isObj(verb, 'show')) {
      const name = rest[0] === 'id' ? rest[1] : rest[0];
      if (!name) { c.out('NAME     UUID                                  TYPE      DEVICE \n' + Object.entries(s.nm.cons).map(([k, v]) => `${k.padEnd(9)}${v.uuid}  ${v.type.padEnd(9)} ${s.nm.active[k] ? v.dev : '--'}`).join('\n') + '\nlo       ' + 'a1b2c3d4-0000-4000-8000-00000000000a  loopback  lo     \n'); return 0; }
      const k = conName(name); if (!k) return { e: `Error: ${name} - no such connection profile.\n`, code: 10 }; const v = s.nm.cons[k]; const act = s.nm.active[k];
      c.out(`connection.id:                          ${k}\nconnection.uuid:                        ${v.uuid}\nconnection.type:                        802-3-ethernet\nconnection.interface-name:              ${v.dev}\nconnection.autoconnect:                 ${v.autoconnect === 'no' ? 'no' : 'yes'}\nipv4.method:                            ${v.ipv4.method}\nipv4.dns:                               ${v.ipv4.dns.replace(/\s+/g, ',') || '--'}\nipv4.addresses:                         ${v.ipv4.addresses || '--'}\nipv4.gateway:                           ${v.ipv4.gateway || '--'}\nipv6.method:                            ${v.ipv6.method}\nipv6.addresses:                         ${v.ipv6.addresses || '--'}\nipv6.gateway:                           ${v.ipv6.gateway || '--'}\n` + (act ? `GENERAL.STATE:                          activated\n` + activeIPs(s).map((ip, i) => `IP4.ADDRESS[${i + 1}]:                         ${ip}/24`).join('\n') + `\nIP4.GATEWAY:                            ${act.ipv4.method === 'auto' ? '172.25.250.254' : act.ipv4.gateway || '--'}\n` + (act.ipv6.addresses ? act.ipv6.addresses.split(',').map((x, i) => `IP6.ADDRESS[${i + 1}]:                         ${x.trim()}`).join('\n') + '\n' : '') : ''));
      return 0;
    }
    if (isObj(verb, 'modify')) {
      root(); let args = rest.slice(); if (args[0] === 'id') args.shift(); const k = conName(args.shift()); if (!k) return { e: `Error: unknown connection '${rest[0]}'.\n`, code: 10 };
      const cn = clone(s.nm.cons[k]);
      if (args.length % 2) return { e: `Error: value for '${args[args.length - 1]}' is missing.\n`, code: 2 };
      for (let i = 0; i < args.length; i += 2) {
        let key = args[i]; const val = args[i + 1]; let op = '='; if (key[0] === '+' || key[0] === '-') { op = key[0]; key = key.slice(1); }
        const m = NM_KEYS[key]; if (!m) return { e: `Error: invalid <setting>.<property> '${key}'.\n`, code: 2 };
        const [sec, prop] = m; const tgt = sec ? cn[sec] : cn;
        if (prop === 'method' && !['auto', 'manual', 'disabled', 'link-local', 'shared', 'ignore', 'dhcp'].includes(val)) return { e: `Error: failed to modify ${key}: '${val}' not among [auto, link-local, manual, shared, disabled].\n`, code: 2 };
        if (prop === 'addresses') for (const x of val.split(/[,\s]+/).filter(Boolean)) { if (sec === 'ipv4' && !validIPv4CIDR(x)) return { e: `Error: failed to modify ipv4.addresses: invalid IP address: Invalid IPv4 address '${x}'.\n`, code: 2 }; if (sec === 'ipv6' && !validIPv6(x)) return { e: `Error: failed to modify ipv6.addresses: invalid IP address: Invalid IPv6 address '${x}'.\n`, code: 2 }; }
        if (prop === 'gateway' && val && !(sec === 'ipv4' ? validIPv4CIDR(val) : validIPv6(val))) return { e: `Error: failed to modify ${key}: invalid IP address: Invalid ${sec === 'ipv4' ? 'IPv4' : 'IPv6'} address '${val}'.\n`, code: 2 };
        let v = val; if (prop === 'addresses' && sec === 'ipv4') v = val.split(/[,\s]+/).filter(Boolean).map(x => x.includes('/') ? x : x + '/32').join(', ');
        if (prop === 'dns') v = val.split(/[,\s]+/).filter(Boolean).join(',');
        if (prop === 'autoconnect') v = /^(yes|true|1)$/i.test(val) ? 'yes' : 'no';
        if (op === '+' && (prop === 'addresses' || prop === 'dns')) tgt[prop] = [tgt[prop], v].filter(Boolean).join(prop === 'dns' ? ',' : ', '); else if (op === '-') tgt[prop] = (tgt[prop] || '').split(/,\s*/).filter(x => x !== v).join(', '); else tgt[prop] = v;
      }
      for (const sec of ['ipv4', 'ipv6']) if (cn[sec].method === 'manual' && !cn[sec].addresses) return { e: `Error: Failed to modify connection '${k}': ${sec}.addresses: this property cannot be empty for '${sec}.method=manual'\n`, code: 10 };
      s.nm.cons[k] = cn; writeFile(s, null, `/etc/NetworkManager/system-connections/${k}.nmconnection`, nmKeyfile(k, cn)); get(s, `/etc/NetworkManager/system-connections/${k}.nmconnection`).mode = 0o600; return 0;
    }
    if (verb === 'up') { root(); const k = conName(rest[0] === 'id' ? rest[1] : rest[0]); if (!k) return { e: `Error: unknown connection '${rest[0]}'.\n`, code: 10 }; s.nm.active[k] = clone(s.nm.cons[k]); c.line(`Connection successfully activated (D-Bus active path: /org/freedesktop/NetworkManager/ActiveConnection/${Object.keys(s.nm.cons).indexOf(k) + 3})`); return 0; }
    if (verb === 'down') { root(); const k = conName(rest[0]); if (!k) return { e: `Error: '${rest[0]}' is not an active connection.\n`, code: 10 }; delete s.nm.active[k]; c.line(`Connection '${k}' successfully deactivated.`); return 0; }
    if (isObj(verb, 'reload')) return 0;
    if (isObj(verb, 'add')) { root(); const o = {}; for (let i = 0; i < rest.length; i += 2) o[rest[i]] = rest[i + 1]; const name = o['con-name'] || o['connection.id'] || 'ethernet-' + (o.ifname || 'enp1s0'); if (s.nm.cons[name]) return { e: `Error: connection '${name}' already exists.\n`, code: 2 }; const cn = { dev: o.ifname || o['connection.interface-name'] || 'enp1s0', type: 'ethernet', uuid: uuid(), autoconnect: o.autoconnect === 'no' ? 'no' : 'yes', ipv4: { method: o['ipv4.method'] || (o.ip4 || o['ipv4.addresses'] ? 'manual' : 'auto'), addresses: o.ip4 || o['ipv4.addresses'] || '', gateway: o.gw4 || o['ipv4.gateway'] || '', dns: o['ipv4.dns'] || '' }, ipv6: { method: o['ipv6.method'] || (o.ip6 || o['ipv6.addresses'] ? 'manual' : 'auto'), addresses: o.ip6 || o['ipv6.addresses'] || '', gateway: o.gw6 || o['ipv6.gateway'] || '', dns: o['ipv6.dns'] || '' } }; s.nm.cons[name] = cn; writeFile(s, null, `/etc/NetworkManager/system-connections/${name}.nmconnection`, nmKeyfile(name, cn)); c.line(`Connection '${name}' (${cn.uuid}) successfully added.`); return 0; }
    if (isObj(verb, 'delete')) { root(); const k = conName(rest[0]); if (!k) return { e: `Error: unknown connection '${rest[0]}'.\n`, code: 10 }; delete s.nm.cons[k]; delete s.nm.active[k]; rmPath(s, `/etc/NetworkManager/system-connections/${k}.nmconnection`); c.line(`Connection '${k}' successfully deleted.`); return 0; }
    if (isObj(verb, 'edit')) return { e: '(nmcli interactive editor is not simulated — use nmcli con mod)\n', code: 1 };
  }
  if (isObj(obj, 'device')) { if (!verb || isObj(verb, 'status')) { c.out('DEVICE  TYPE      STATE                   CONNECTION \n' + `enp1s0  ethernet  ${Object.keys(s.nm.active).length ? 'connected              ' : 'disconnected           '} ${Object.keys(s.nm.active)[0] || '--'}\nlo      loopback  connected (externally)  lo         \n`); return 0; } if (isObj(verb, 'show')) { c.out(`GENERAL.DEVICE:                         enp1s0\nGENERAL.TYPE:                           ethernet\nGENERAL.HWADDR:                         52:54:00:01:FA:0A\n` + activeIPs(s).map((x, i) => `IP4.ADDRESS[${i + 1}]:                         ${x}/24`).join('\n') + '\n'); return 0; } if (verb === 'reapply' || verb === 'connect') { const k = Object.keys(s.nm.cons).find(x => s.nm.cons[x].dev === (rest[0] || 'enp1s0')); if (k) s.nm.active[k] = clone(s.nm.cons[k]); c.line(`Connection successfully reapplied to device '${rest[0]}'.`); return 0; } }
  if (isObj(obj, 'general')) { if (verb === 'hostname') { if (!rest[0]) return c.line(curHostname(s)); root(); writeFile(s, null, '/etc/hostname', rest[0] + '\n'); s.hostname.transient = null; return 0; } c.out('STATE      CONNECTIVITY  WIFI-HW  WIFI     WWAN-HW  WWAN    \nconnected  full          missing  enabled  missing  enabled \n'); return 0; }
  if (isObj(obj, 'networking')) { c.line('enabled'); return 0; }
  return { e: `Error: argument '${obj}' not understood. Try passing --help instead.\n`, code: 2 };
};
CMD.nmtui = c => ({ o: '(nmtui is a full-screen UI and is not simulated — use nmcli connection modify ...)\n', code: 1 });
CMD.ip = c => {
  const s = c.s; const a = c.a.filter(x => !/^-(4|6|c|color|br|brief)$/.test(x)); const sub = a[0] || 'help'; const act = s.nm.active.enp1s0;
  if (/^a(d(d(r(e(s(s)?)?)?)?)?)?$/.test(sub)) {
    let out = '1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 qdisc noqueue state UNKNOWN group default qlen 1000\n    link/loopback 00:00:00:00:00:00 brd 00:00:00:00:00:00\n    inet 127.0.0.1/8 scope host lo\n       valid_lft forever preferred_lft forever\n    inet6 ::1/128 scope host noprefixroute \n       valid_lft forever preferred_lft forever\n';
    out += `2: enp1s0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc fq_codel state UP group default qlen 1000\n    link/ether 52:54:00:01:fa:0a brd ff:ff:ff:ff:ff:ff\n`;
    if (act) { if (act.ipv4.method === 'auto') out += `    inet ${s.dhcpIP || '172.25.250.99'}/24 brd 172.25.250.255 scope global dynamic noprefixroute enp1s0\n       valid_lft 3498sec preferred_lft 3498sec\n`; for (const x of (act.ipv4.addresses || '').split(/,\s*/).filter(Boolean)) out += `    inet ${x} brd 172.25.250.255 scope global noprefixroute enp1s0\n       valid_lft forever preferred_lft forever\n`; for (const x of (act.ipv6.addresses || '').split(/,\s*/).filter(Boolean)) out += `    inet6 ${x} scope global noprefixroute \n       valid_lft forever preferred_lft forever\n`; out += '    inet6 fe80::5054:ff:fe01:fa0a/64 scope link noprefixroute \n       valid_lft forever preferred_lft forever\n'; }
    c.out(out); return 0;
  }
  if (/^r(o(u(t(e)?)?)?)?$/.test(sub)) { if (!act) return 0; const gw = act.ipv4.method === 'auto' ? '172.25.250.254' : act.ipv4.gateway; const ip = activeIPs(s)[0] || ''; c.out((gw ? `default via ${gw} dev enp1s0 proto ${act.ipv4.method === 'auto' ? 'dhcp' : 'static'} metric 100 \n` : '') + `172.25.250.0/24 dev enp1s0 proto kernel scope link src ${ip} metric 100 \n`); return 0; }
  if (/^l(i(n(k)?)?)?$/.test(sub)) { c.out('1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 qdisc noqueue state UNKNOWN mode DEFAULT group default qlen 1000\n2: enp1s0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc fq_codel state UP mode DEFAULT group default qlen 1000\n    link/ether 52:54:00:01:fa:0a brd ff:ff:ff:ff:ff:ff\n'); return 0; }
  return { e: 'Usage: ip [ OPTIONS ] OBJECT { COMMAND | help }\n(supported here: ip addr, ip route, ip link — configure with nmcli)\n', code: 1 };
};
CMD.ifconfig = c => ({ e: 'bash: ifconfig: command not found\n(hint: net-tools is not installed on RHEL 10 by default — use ip addr)\n', code: 127 });
CMD.ping = c => { const s = c.s; const h = c.a.filter(x => x[0] !== '-' && !/^\d+$/.test(x)).pop(); if (!h) return { e: 'ping: usage error: Destination address required\n', code: 1 }; const ip = resolveHost(s, h); if (!ip) return { e: `ping: ${h}: Name or service not known\n`, code: 2 }; if (!s.nm.active.enp1s0 && !/^127\./.test(ip)) return { e: 'ping: connect: Network is unreachable\n', code: 2 }; const known = ['127.0.0.1', '172.25.250.254', '172.25.254.254', '172.25.250.220', ...activeIPs(s)]; const own = known.includes(ip) || /^172\.25\.250\.(9|1[0-9]|2[0-9])$/.test(ip); c.out(`PING ${h} (${ip}) 56(84) bytes of data.\n` + (own ? [1, 2, 3].map(i => `64 bytes from ${h} (${ip}): icmp_seq=${i} ttl=64 time=0.${300 + i * 41} ms`).join('\n') + `\n\n--- ${h} ping statistics ---\n3 packets transmitted, 3 received, 0% packet loss, time 2003ms\n` : `\n--- ${h} ping statistics ---\n3 packets transmitted, 0 received, 100% packet loss, time 2050ms\n`)); return own ? 0 : 1; };
CMD.ss = c => { const s = c.s; const L = ['State  Recv-Q Send-Q Local Address:Port  Peer Address:Port Process', 'LISTEN 0      128          0.0.0.0:22         0.0.0.0:*     users:(("sshd",pid=950,fd=3))', 'LISTEN 0      4096       127.0.0.1:323        0.0.0.0:*     users:(("chronyd",pid=812,fd=5))']; if (s.svc.httpd && s.svc.httpd.act) for (const p of httpdPorts(s)) L.push(`LISTEN 0      511                *:${p}${' '.repeat(Math.max(1, 10 - String(p).length))}*:*     users:(("httpd",pid=2210,fd=4))`); if (s.svc['cockpit.socket'] && s.svc['cockpit.socket'].act) L.push('LISTEN 0      4096               *:9090              *:*     users:(("systemd",pid=1,fd=60))'); c.out(L.join('\n') + '\n'); };
CMD.netstat = c => ({ e: 'bash: netstat: command not found\n(hint: use ss -tlnp)\n', code: 127 });
CMD.curl = c => {
  const s = c.s; const { o, rest } = getopt(c.a, 'sSIkLvo:', { silent: 0, head: 0 }); const url = rest[0]; if (!url) return { e: "curl: try 'curl --help' for more information\n", code: 2 };
  const m = url.match(/^(?:(https?):\/\/)?([^/:]+)(?::(\d+))?(\/.*)?$/); if (!m) return { e: `curl: (3) URL rejected: Malformed input to a URL function\n`, code: 3 };
  const host = m[2], port = +(m[3] || (m[1] === 'https' ? 443 : 80)), path = m[4] || '/';
  const ip = resolveHost(s, host); if (!ip) return { e: `curl: (6) Could not resolve host: ${host}\n`, code: 6 };
  if (!isLocalHost(s, host) && !isLocalHost(s, ip)) { if (host === 'content.example.com' || host === 'classroom.example.com') { c.out(`<html><body><h1>${host}</h1><p>Lab content server</p></body></html>\n`); return 0; } return { e: `curl: (7) Failed to connect to ${host} port ${port} after 3 ms: Couldn't connect to server\n`, code: 7 }; }
  const listening = s.svc.httpd && s.svc.httpd.act && httpdPorts(s).includes(port);
  if (!listening) return { e: `curl: (7) Failed to connect to ${host} port ${port} after 0 ms: Couldn't connect to server\n`, code: 7 };
  const root = httpdDocRoot(s); let fp = norm(root + path); let n = get(s, fp); if (n && n.t === 'd') { fp = jp(fp, 'index.html'); n = get(s, fp); }
  const resp = (code, body) => { if (o.I || o.head) { c.out(`HTTP/1.1 ${code}\nDate: Wed, 02 Dec 2026 01:12:00 GMT\nServer: Apache/2.4.63 (Red Hat Enterprise Linux)\nContent-Type: text/html; charset=UTF-8\n\n`); return 0; } c.out(body); return 0; };
  if (!n) return resp('404 Not Found', `<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML 2.0//EN">\n<html><head>\n<title>404 Not Found</title>\n</head><body>\n<h1>Not Found</h1>\n<p>The requested URL was not found on this server.</p>\n</body></html>\n`);
  const okCtx = ['httpd_sys_content_t', 'httpd_sys_rw_content_t', 'public_content_t', 'public_content_rw_t', 'httpd_sys_ra_content_t'];
  let denied = false; let p = fp; const chain = []; while (p !== '/' && p.startsWith(root)) { chain.push(p); p = dirname(p); } chain.push(root);
  if (!canAccess(s, 'apache', n, 'r')) denied = true;
  for (const q of chain.slice(1)) { const dn = get(s, q); if (dn && !canAccess(s, 'apache', dn, 'x')) denied = true; }
  if (s.se.mode === 'enforcing' && (!okCtx.includes(n.ctx) || chain.slice(1).some(q => { const dn = get(s, q); return dn && !okCtx.includes(dn.ctx) && !['var_t', 'usr_t', 'root_t', 'default_t'].includes(dn.ctx) && q !== root; }))) { denied = true; s.avc.push(`type=AVC msg=audit(${s.clock}.412:533): avc:  denied  { read } for  pid=2212 comm="httpd" name="${basename(fp)}" dev="dm-0" ino=${Math.floor(Math.random() * 90000)} scontext=system_u:system_r:httpd_t:s0 tcontext=system_u:object_r:${n.ctx}:s0 tclass=file permissive=0`); }
  if (denied) return resp('403 Forbidden', `<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML 2.0//EN">\n<html><head>\n<title>403 Forbidden</title>\n</head><body>\n<h1>Forbidden</h1>\n<p>You don't have permission to access this resource.</p>\n</body></html>\n`);
  return resp('200 OK', n.c || '');
};
CMD.wget = c => { const url = c.a.filter(x => x[0] !== '-').pop(); const r = CMD.curl(Object.assign({}, c, { a: ['-s', url], o: '', e: '', out: t => { c._b = (c._b || '') + t; } })); if (c._b == null) return { e: `--2026-12-02 09:12:00--  ${url}\nResolving... failed: Name or service not known.\n`, code: 4 }; writeFile(c.s, c.env, P(c, basename(url) || 'index.html'), c._b); c.line(`'${basename(url) || 'index.html'}' saved`); };
CMD.hostnamectl = c => {
  const s = c.s; const sub = c.a[0];
  if (!sub || sub === 'status') { c.out(` Static hostname: ${(tryRead(s, '/etc/hostname') || 'localhost').trim()}\n${s.hostname.transient ? `Transient hostname: ${s.hostname.transient}\n` : ''}       Icon name: computer-vm\n         Chassis: vm 🖴\n      Machine ID: ${s.machineId || (s.machineId = rhex(32))}\n Operating System: ${OSNAME} 10.0 (Coughlan)\n     CPE OS Name: cpe:/o:redhat:enterprise_linux:10::baseos\n          Kernel: Linux ${KVER}\n    Architecture: x86-64\n`); return 0; }
  if (sub === 'set-hostname' || sub === 'hostname') { if (!c.a[1]) return c.line(curHostname(s)); if (c.env.user !== 'root') return { e: 'Could not set static hostname: Access denied\n', code: 1 }; const h = c.a.find((x, i) => i > 0 && x[0] !== '-'); if (!/^[A-Za-z0-9][A-Za-z0-9.-]*$/.test(h)) return { e: `Invalid hostname '${h}'\n`, code: 1 }; writeFile(s, null, '/etc/hostname', h + '\n'); s.hostname.transient = null; return 0; }
  return { e: `Unknown command verb '${sub}'.\n`, code: 1 };
};
CMD.host = c => { const ip = DNS[c.a[0]]; if (!ip) return { e: `Host ${c.a[0]} not found: 3(NXDOMAIN)\n`, code: 1 }; c.line(`${c.a[0]} has address ${ip}`); };
CMD.dig = c => { const h = c.a.filter(x => x[0] !== '+' && x[0] !== '-')[0]; const ip = DNS[h]; c.out(`;; ANSWER SECTION:\n${ip ? `${h}.\t\t600\tIN\tA\t${ip}` : ''}\n`); }; CMD.nslookup = CMD.host;
// ---------- time ----------
const TZS = ['UTC', 'Asia/Manila', 'Asia/Tokyo', 'Asia/Singapore', 'America/New_York', 'America/Chicago', 'America/Los_Angeles', 'Europe/London', 'Europe/Berlin', 'Australia/Sydney', 'Asia/Kolkata'];
CMD.timedatectl = c => {
  const s = c.s; const sub = c.a[0]; const sync = s.svc.chronyd && s.svc.chronyd.act && s.chronyApplied.some(h => resolveHost(s, h));
  if (!sub || sub === 'status') { c.out(`               Local time: ${longDate(s.clock + 8 * 3600).replace(/(\d{4})$/, '')}${tzAbbr(s)}\n           Universal time: ${longDate(s.clock).replace(/(\d{4})$/, '')}UTC\n                 RTC time: ${longDate(s.clock)}\n                Time zone: ${s.tz || 'Asia/Manila'} (${tzAbbr(s)}, +0800)\nSystem clock synchronized: ${sync ? 'yes' : 'no'}\n              NTP service: ${s.svc.chronyd && s.svc.chronyd.act ? 'active' : 'inactive'}\n          RTC in local TZ: no\n`); return 0; }
  if (sub === 'list-timezones') { c.out(TZS.join('\n') + '\n'); return 0; }
  if (c.env.user !== 'root') return { e: 'Failed to set: Access denied\n', code: 1 };
  if (sub === 'set-timezone') { if (!TZS.includes(c.a[1]) && !/^[A-Z][a-z]+\/[A-Za-z_]+$/.test(c.a[1] || '')) return { e: `Failed to set time zone: Invalid or not installed time zone '${c.a[1]}'\n`, code: 1 }; s.tz = c.a[1]; return 0; }
  if (sub === 'set-ntp') { const on = /^(1|yes|true|on)$/i.test(c.a[1]); const st = s.svc.chronyd; st.en = on; if (on) startUnit(s, 'chronyd'); else st.act = false; return 0; }
  if (sub === 'set-time') return { e: 'Failed to set time: Automatic time synchronization is enabled\n', code: 1 };
  return { e: `Unknown command verb '${sub}'.\n`, code: 1 };
};
CMD.chronyc = c => {
  const s = c.s; const sub = c.a.filter(x => x[0] !== '-')[0] || 'tracking';
  if (!s.svc.chronyd || !s.svc.chronyd.act) return { e: '506 Cannot talk to daemon\n', code: 1 };
  if (sub === 'sources' || sub === 'sourcestats') { const l = s.chronyApplied; c.out(`MS Name/IP address         Stratum Poll Reach LastRx Last sample               \n===============================================================================\n` + l.map((h, i) => { const ok = resolveHost(s, h) && (DNS[h] || /^172\.25\./.test(resolveHost(s, h))); return `^${ok ? (i === l.findIndex(x => resolveHost(s, x)) ? '*' : '-') : '?'} ${h.padEnd(27)}${ok ? '  3   6   377    35    -12us[  -18us] +/-  540us' : '  0   7     0     -     +0ns[   +0ns] +/-    0ns'}`; }).join('\n') + '\n'); return 0; }
  if (sub === 'tracking') { const h = s.chronyApplied.find(x => DNS[x]); c.out(`Reference ID    : ${h ? 'AC19FEFE (' + h + ')' : '00000000 ()'}\nStratum         : ${h ? 4 : 0}\nLeap status     : ${h ? 'Normal' : 'Not synchronised'}\n`); return 0; }
  if (sub === 'makestep') { c.line('200 OK'); return 0; }
  return { e: `Unrecognized command\n`, code: 1 };
};
// ---------- cron / at ----------
const CRON_RANGES = [[0, 59, 'minute'], [0, 23, 'hour'], [1, 31, 'day-of-month'], [1, 12, 'month'], [0, 7, 'day-of-week']];
function cronValidate(text) {
  const lines = text.split('\n'); for (let i = 0; i < lines.length; i++) { const l = lines[i].trim(); if (!l || l[0] === '#' || /^[A-Za-z_]+\s*=/.test(l)) continue; if (/^@(reboot|yearly|annually|monthly|weekly|daily|midnight|hourly)\s+\S/.test(l)) continue; const f = l.split(/\s+/); if (f.length < 6) return `"-":${i + 1}: bad ${f.length < 5 ? CRON_RANGES[f.length] ? CRON_RANGES[Math.max(0, f.length - 1)][2] : 'command' : 'command'}\nerrors in crontab file, can't install.`;
    for (let k = 0; k < 5; k++) { const [lo, hi, nm] = CRON_RANGES[k]; const v = f[k]; const names = k === 3 ? /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)$/i : k === 4 ? /^(sun|mon|tue|wed|thu|fri|sat)(-(sun|mon|tue|wed|thu|fri|sat))?$/i : null; if (names && names.test(v)) continue; const ok = v.split(',').every(part => { const m = part.match(/^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/); if (!m) return false; if (m[2] != null && (+m[2] < lo || +m[2] > hi)) return false; if (m[3] != null && (+m[3] < lo || +m[3] > hi)) return false; return true; }); if (!ok) return `"-":${i + 1}: bad ${nm}\nerrors in crontab file, can't install.`; } }
  return null;
}
function cronEntries(text) { return (text || '').split('\n').map(l => l.trim()).filter(l => l && l[0] !== '#' && !/^[A-Za-z_]+\s*=/.test(l)).map(l => { const f = l.split(/\s+/); if (l[0] === '@') return { spec: f[0], cmd: f.slice(1).join(' ') }; return { min: f[0], hour: f[1], dom: f[2], mon: f[3], dow: f[4], cmd: f.slice(5).join(' ') }; }); }
CMD.crontab = c => {
  const s = c.s; const { o, rest } = getopt(c.a, 'u:elri'); const user = o.u || c.env.user;
  if (o.u && c.env.user !== 'root') return { e: 'must be privileged to use -u\n', code: 1 }; if (!s.users[user]) return { e: `crontab: user '${user}' unknown\n`, code: 1 };
  if (o.l) { if (!s.cron[user]) return { e: `no crontab for ${user}\n`, code: 1 }; c.out(s.cron[user]); return 0; }
  if (o.r) { if (!s.cron[user]) return { e: `no crontab for ${user}\n`, code: 1 }; delete s.cron[user]; return 0; }
  if (o.e) return { edit: { path: `(crontab for ${user})`, content: s.cron[user] || '', kind: 'crontab', user } };
  const src = rest[0]; if (!src) return { e: `crontab: usage error: file name or - (for stdin) must be specified\n`, code: 1 };
  const text = src === '-' ? (c.in || '') : readFile(s, P(c, src), c.env); const bad = cronValidate(text); if (bad) return { e: bad + '\n', code: 1 };
  s.cron[user] = text.endsWith('\n') ? text : text + '\n'; return 0;
};
function atParse(s, spec) {
  const t = spec.trim().toLowerCase(); const base = s.clock + 8 * 3600; const d = d8(base); let when = null;
  let m = t.match(/^now\s*\+\s*(\d+)\s*(min|minute|minutes|hour|hours|day|days|week|weeks)$/); if (m) { const mul = /^min/.test(m[2]) ? 60 : /^hour/.test(m[2]) ? 3600 : /^day/.test(m[2]) ? 86400 : 604800; when = base + (+m[1]) * mul; }
  m = t.match(/^(\d{1,2}):(\d{2})\s*(am|pm)?(?:\s+(today|tomorrow))?(?:\s+(\d{4}-\d{2}-\d{2}))?$/); if (m) { let h = +m[1]; if (m[3] === 'pm' && h < 12) h += 12; if (m[3] === 'am' && h === 12) h = 0; if (h > 23 || +m[2] > 59) return null; let day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 1000; if (m[5]) day = Date.parse(m[5] + 'T00:00:00Z') / 1000; when = day + h * 3600 + (+m[2]) * 60; if (m[4] === 'tomorrow') when += 86400; else if (!m[5] && when <= base) when += 86400; }
  m = t.match(/^(noon|midnight|teatime)(\s+tomorrow)?$/); if (m) { const hh = { noon: 12, midnight: 0, teatime: 16 }[m[1]]; when = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 1000 + hh * 3600; if (m[2] || when <= base) when += 86400; }
  return when;
}
CMD.at = c => {
  const s = c.s; const { o, rest } = getopt(c.a, 'lcd:f:mq:'); if (o.l) return CMD.atq(c); if (o.d) return CMD.atrm(Object.assign(c, { a: [o.d] }));
  if (o.c) { const j = s.at.find(x => x.id === +o.c); if (!j) return { e: `Cannot find jobid ${o.c}\n`, code: 1 }; c.out(`#!/bin/sh\n# atrun uid=${s.users[j.user].uid} gid=${s.users[j.user].gid}\numask 22\ncd ${s.users[j.user].home} || {\n\t echo 'Execution directory inaccessible' >&2\n\t exit 1\n}\n${j.cmds}`); return 0; }
  const spec = rest.join(' '); if (!spec) return { e: 'Garbled time\n', code: 1 }; const when = atParse(s, spec); if (when == null) return { e: 'syntax error. Last token seen: ' + rest[rest.length - 1] + '\nGarbled time\n', code: 1 };
  const finish = cmds => { const id = s.atNext++; s.at.push({ id, when, user: c.env.user, cmds: cmds.endsWith('\n') ? cmds : cmds + '\n', spec }); return { e: `warning: commands will be executed using /bin/sh\njob ${id} at ${longDate(when).replace(/:\d\d (\d{4})$/, ' $1')}\n`, code: 0 }; };
  const body = o.f ? tryRead(s, P(c, o.f)) : c.in; if (body != null) return finish(body);
  const lines = []; const more = () => ({ ask: { q: 'at> ' }, k: l => { if (l === '' || /^(\^D|<EOT>|EOT)$/i.test(l.trim())) { if (!lines.length) return { e: 'at: no commands given (type a command, then an empty line to finish)\n', code: 1 }; const f = finish(lines.join('\n')); return { o: 'at> <EOT>\n' + f.e, code: 0 }; } lines.push(l); return more(); } });
  return Object.assign(more(), { o: '(type commands, then press Enter on an empty line to finish — like Ctrl+D)\n' });
};
CMD.atq = c => { const l = c.s.at.filter(j => c.env.user === 'root' || j.user === c.env.user).sort((a, b) => a.when - b.when); c.out(l.map(j => `${j.id}\t${longDate(j.when).replace(/:\d\d (\d{4})$/, ' $1')} a ${j.user}`).join('\n') + (l.length ? '\n' : '')); };
CMD.atrm = c => { for (const id of c.a) { const i = c.s.at.findIndex(j => j.id === +id); if (i < 0) { c.err(`Cannot find jobid ${id}\n`); continue; } c.s.at.splice(i, 1); } };
CMD.batch = c => CMD.at(Object.assign(c, { a: ['now', '+', '1', 'min'] }));
// ---------- logs ----------
CMD.journalctl = c => {
  const s = c.s; const { o } = getopt(c.a, 'u:p:n:bfxekr', { unit: 1, priority: 1, lines: 1, since: 1, until: 1, flush: 0, 'list-boots': 0, 'disk-usage': 0, 'no-pager': 0, output: 1, boot: 0 });
  if (o.flush) { if (c.env.user !== 'root') return { e: 'Failed to flush: Access denied\n', code: 1 }; journalApply(s); return 0; }
  if (o['list-boots']) { c.out(s.journal.mode === 'persistent' ? 'IDX BOOT ID                          FIRST ENTRY                 LAST ENTRY\n -1 ' + rhex(32) + ' Tue 2026-12-01 08:00:01 PST Tue 2026-12-01 18:12:44 PST\n  0 ' + rhex(32) + ' Wed 2026-12-02 08:59:01 PST Wed 2026-12-02 09:12:00 PST\n' : 'IDX BOOT ID                          FIRST ENTRY                 LAST ENTRY\n  0 ' + rhex(32) + ' Wed 2026-12-02 08:59:01 PST Wed 2026-12-02 09:12:00 PST\n'); return 0; }
  if (o['disk-usage']) { c.line(`Archived and active journals take up 8.0M in the file system.${s.journal.mode === 'persistent' ? '' : ' (volatile: /run/log/journal)'}`); return 0; }
  let l = s.log.slice(); const u = o.u || o.unit; if (u) l = l.filter(x => x.u === unitKey(u) || x.u === u);
  const pr = o.p || o.priority; if (pr) { const map = { emerg: 0, alert: 1, crit: 2, err: 3, warning: 4, notice: 5, info: 6, debug: 7 }; const lv = /^\d$/.test(pr) ? +pr : map[pr]; l = l.filter(x => x.p <= lv); }
  const n = o.n || o.lines; if (n) l = l.slice(-(+n));
  if (!l.length) { c.line('-- No entries --'); return 0; }
  c.out(l.map(x => `${lsDate(x.t + 8 * 3600)}:${p2(x.t % 60)} ${shortHost(s)} ${x.m}`).join('\n') + '\n');
};
CMD.logger = c => { const { o, rest } = getopt(c.a, 'p:t:'); const msg = rest.join(' ') || (c.in || '').trim(); const tag = o.t || c.env.user; c.s.log.push({ u: tag, m: `${tag}[${2400 + c.s.log.length}]: ${msg}`, p: /err/.test(o.p || '') ? 3 : 5, t: c.s.clock }); const n = get(c.s, '/var/log/messages'); if (n) n.c += `${lsDate(c.s.clock + 8 * 3600)}:00 ${shortHost(c.s)} ${tag}[${2400 + c.s.log.length}]: ${msg}\n`; };
CMD.dmesg = c => c.out('[    0.000000] Linux version ' + KVER + ' (mockbuild@x86-64-01.build.eng.rdu2.redhat.com) (gcc (GCC) 14.2.1) #1 SMP PREEMPT_DYNAMIC\n[    0.000000] Command line: ' + c.s.cmdline + '\n[    1.204211] virtio_blk virtio2: [vda] 41943040 512-byte logical blocks (21.5 GB/20.0 GiB)\n[    1.205512] virtio_blk virtio3: [vdb] 20971520 512-byte logical blocks (10.7 GB/10.0 GiB)\n[    1.206610] virtio_blk virtio4: [vdc] 10485760 512-byte logical blocks (5.37 GB/5.00 GiB)\n');
// ---------- boot loader ----------
function argsApply(cur, add, rm) { let t = cur.split(/\s+/).filter(Boolean); for (const a of (rm || '').split(/\s+/).filter(Boolean)) { const k = a.split('=')[0]; t = t.filter(x => !(x === a || (!a.includes('=') && x.split('=')[0] === k))); } for (const a of (add || '').split(/\s+/).filter(Boolean)) { const k = a.split('=')[0]; const i = t.findIndex(x => x.split('=')[0] === k); if (i >= 0) t[i] = a; else t.push(a); } return t.join(' '); }
CMD.grubby = c => {
  const s = c.s; const { o } = getopt(c.a, '', { info: 1, 'update-kernel': 1, args: 1, 'remove-args': 1, 'default-kernel': 0, 'default-index': 0, 'default-title': 0, 'set-default': 1, 'set-default-index': 1 });
  const E = s.boot.entries; const sel = k => k === 'ALL' ? E.map((_, i) => i) : k === 'DEFAULT' ? [s.boot.def] : /^\d+$/.test(k) ? [+k] : E.map((e, i) => e.kernel === k ? i : -1).filter(i => i >= 0);
  const info = i => { const e = E[i]; return `index=${i}\nkernel="${e.kernel}"\nargs="${e.args}"\nroot="/dev/mapper/rhel-root"\ninitrd="/boot/initramfs-${e.kernel.replace('/boot/vmlinuz-', '')}.img"\ntitle="${e.title}"\nid="${e.id}"\n`; };
  if (o.info) { const l = sel(o.info); if (!l.length) return { e: `The param ${o.info} is incorrect\n`, code: 1 }; c.out(l.map(info).join('')); return 0; }
  if (o['default-kernel']) return c.line(E[s.boot.def].kernel); if (o['default-index']) return c.line(String(s.boot.def)); if (o['default-title']) return c.line(E[s.boot.def].title);
  if (c.env.user !== 'root') return { e: 'grubby: permission denied\n', code: 1 };
  if (o['set-default']) { const l = sel(o['set-default']); if (!l.length) return { e: `The param ${o['set-default']} is incorrect\n`, code: 1 }; s.boot.def = l[0]; c.line(`The default is ${E[l[0]].kernel} with index ${l[0]} and kernel ${E[l[0]].kernel}`); return 0; }
  if (o['set-default-index'] != null) { const i = +o['set-default-index']; if (!E[i]) return { e: 'invalid index\n', code: 1 }; s.boot.def = i; return 0; }
  if (o['update-kernel']) { const l = sel(o['update-kernel']); if (!l.length) return { e: `The param ${o['update-kernel']} is incorrect\n`, code: 1 }; if (!o.args && !o['remove-args']) return { e: 'grubby: no action specified (use --args or --remove-args)\n', code: 1 }; for (const i of l) E[i].args = argsApply(E[i].args, o.args, o['remove-args']); return 0; }
  return { e: 'Usage: grubby [OPTION...]\n  --info=KERNEL-PATH|ALL|DEFAULT  --update-kernel=KERNEL-PATH|ALL|DEFAULT --args="..." --remove-args="..."  --set-default=KERNEL-PATH  --default-kernel\n', code: 1 };
};
CMD.grub2_mkconfig = c => {
  const s = c.s; const { o } = getopt(c.a, 'o:', { output: 1, 'update-bls-cmdline': 0 }); if (c.env.user !== 'root') return { e: 'grub2-mkconfig: You must run this as root\n', code: 1 };
  const out = o.o || o.output; if (!out) { c.out('#\n# DO NOT EDIT THIS FILE\n# It is automatically generated by grub2-mkconfig\n'); return 0; }
  if (!/^\/boot\/grub2\/grub\.cfg$|^\/etc\/grub2\.cfg$|^\/boot\/efi\/EFI\/redhat\/grub\.cfg$/.test(out)) c.err(`(note) on RHEL 10 the usual target is /boot/grub2/grub.cfg\n`);
  const t = tryRead(s, '/etc/default/grub') || ''; const m = t.match(/^GRUB_CMDLINE_LINUX="([^"]*)"/m);
  c.err('Generating grub configuration file ...\n');
  if (o['update-bls-cmdline'] && m) { for (const e of s.boot.entries) e.args = 'ro ' + m[1]; c.err('Adding boot menu entry for UEFI Firmware Settings ...\ndone\n'); }
  else c.err(`done\n(note) BLS entries keep their own kernel options: changes to GRUB_CMDLINE_LINUX are NOT applied unless you add --update-bls-cmdline (or use grubby)\n`);
  return 0;
};
CMD.grub2_set_default = c => { const i = +c.a[0]; if (!c.s.boot.entries[i]) return { e: 'invalid entry\n', code: 1 }; c.s.boot.def = i; };
CMD['grub2-editenv'] = c => { c.line(`saved_entry=${c.s.boot.entries[c.s.boot.def].id}\nkernelopts=${c.s.boot.entries[c.s.boot.def].args}`); };
// ---------- tuned ----------
const TUNED = ['accelerator-performance', 'aws', 'balanced', 'balanced-battery', 'desktop', 'hpc-compute', 'intel-sst', 'latency-performance', 'network-latency', 'network-throughput', 'optimize-serial-console', 'powersave', 'throughput-performance', 'virtual-guest', 'virtual-host'];
CMD['tuned-adm'] = c => {
  const s = c.s; const sub = c.a[0]; const running = s.svc.tuned && s.svc.tuned.act;
  if (sub === 'list') { c.out('Available profiles:\n' + TUNED.map(p => `- ${p.padEnd(30)}- ${p.replace(/-/g, ' ')}`).join('\n') + `\nCurrent active profile: ${s.tuned || 'none'}\n`); return 0; }
  if (sub === 'active') { if (!running) return { e: 'Cannot talk to TuneD daemon via DBus. Is TuneD daemon running?\n', o: `Current active profile: ${s.tuned || 'none'}\n`, code: 1 }; c.line(s.tuned ? `Current active profile: ${s.tuned}` : 'No current active profile.'); return 0; }
  if (sub === 'recommend') return c.line('virtual-guest');
  if (sub === 'verify') { c.line('Verification succeeded, current system settings match the preset profile.'); return 0; }
  if (c.env.user !== 'root') return { e: 'Unable to switch profile: Access denied\n', code: 1 };
  if (sub === 'off') { s.tuned = null; return 0; }
  if (sub === 'profile') { const ps = c.a.slice(1); if (!ps.length) return CMD['tuned-adm'](Object.assign(c, { a: ['list'] })); for (const p of ps) if (!TUNED.includes(p)) return { e: `Requested profile '${p}' doesn't exist.\nUnable to switch profile.\n`, code: 1 }; s.tuned = ps.join(' '); if (!running) c.err('Trying to (re)start tuned...\nTuneD (re)started, changes applied.\n'); if (s.svc.tuned) s.svc.tuned.act = true; return 0; }
  return { e: 'usage: tuned-adm [-h] [--version] {list,active,off,profile,recommend,verify,auto_profile,profile_mode,instance_acquire_devices,get_instances,instance_get_devices} ...\n', code: 1 };
};
// ---------- editors / help ----------
CMD.vim = c => { const f = c.a.filter(x => x[0] !== '-' && x[0] !== '+')[0]; if (!f) return { e: '(open a file: vim /path/to/file)\n', code: 1 }; const p = P(c, f); const rp = real(c.s, p) || p; const n = get(c.s, rp); if (n && n.t === 'd') return { e: `"${f}" is a directory\n`, code: 1 }; let content = ''; try { content = n || MANAGED[rp] ? readFile(c.s, rp, c.env) : ''; } catch (e) { return { e: e.message + '\n', code: 1 }; } return { edit: { path: rp, content, kind: 'file', isNew: !n, ro: !!MANAGED[rp] } }; };
CMD.nano = CMD.vim; CMD.vimtutor = c => ({ o: '(vimtutor is not available — the simulator uses a simple editor. Esc then :wq saves, :q! quits)\n' }); CMD.gedit = CMD.vim; CMD.sudoedit = c => CMD.vim(c);
CMD.man = c => { const t = c.a.filter(x => x[0] !== '-').pop(); if (!t) return { e: 'What manual page do you want?\nFor example, try \'man man\'.\n', code: 1 }; const m = MAN[t]; if (!m && !CMD[t]) return { e: `No manual entry for ${t}\n`, code: 16 }; c.out(`${t.toUpperCase()}(8)                 System Manager's Manual\n\nNAME\n       ${t} - ${m ? m[0] : 'see the command itself with --help'}\n\n${m && m[1] ? 'EXAMPLES\n' + m[1].split('\n').map(x => '       ' + x).join('\n') + '\n' : ''}`); };
CMD.info = CMD.man; CMD.whatis = c => { for (const t of c.a) c.line(MAN[t] ? `${t} (8) - ${MAN[t][0]}` : `${t}: nothing appropriate.`); };
CMD.apropos = c => { const q = (c.a.filter(x => x[0] !== '-')[0] || '').toLowerCase(); const l = Object.entries(MAN).filter(([k, v]) => k.includes(q) || v[0].toLowerCase().includes(q)); if (!l.length) return { e: `${q}: nothing appropriate.\n`, code: 16 }; c.out(l.map(([k, v]) => `${k} (8)`.padEnd(24) + ' - ' + v[0]).join('\n') + '\n'); };
CMD.mandb = c => c.line('Purging old database entries in /usr/share/man...\nProcessing manual pages under /usr/share/man...\n0 man subdirectories contained newer manual pages.');
CMD.help = c => { c.out('This is a simulated RHEL 10 shell. Supported commands include:\n\n' + Object.keys(CMD).filter(k => !k.startsWith('__') && !k.includes('_mk') && !k.includes('_set')).sort().join('  ') + '\n\nAliases: ll, yum→dnf, vi→vim, lvresize, grub2-mkconfig, poweroff\nTips: heredocs (cat > f <<EOF), pipes, redirects, &&, ||, loops and if all work.\nEditors (vim/nano/crontab -e/visudo) open a built-in editor window.\n'); };
const MAN = {
  useradd: ['create a new user or update default new user information', 'useradd -u 2000 -G wheel -s /bin/bash alice'], usermod: ['modify a user account', 'usermod -aG sysmgrs harry\nusermod -s /sbin/nologin sarah'], passwd: ['update user\'s authentication tokens', 'echo flectrag | passwd --stdin natasha'], chage: ['change user password expiry information', 'chage -M 90 -d 0 natasha'],
  semanage: ['SELinux Policy Management tool', 'semanage fcontext -a -t httpd_sys_content_t "/srv/web(/.*)?"\nsemanage port -a -t http_port_t -p tcp 82'], restorecon: ['restore file(s) default SELinux security contexts', 'restorecon -Rv /srv/web'], setsebool: ['set SELinux boolean value', 'setsebool -P httpd_enable_homedirs on'],
  'firewall-cmd': ['firewalld command line client', 'firewall-cmd --permanent --add-service=http\nfirewall-cmd --reload'], nmcli: ['command-line tool for controlling NetworkManager', 'nmcli con mod enp1s0 ipv4.addresses 172.25.250.10/24 ipv4.gateway 172.25.250.254 ipv4.dns 172.25.250.254 ipv4.method manual\nnmcli con up enp1s0'],
  lvcreate: ['Create a logical volume', 'lvcreate -n datalv -l 50 datavg'], lvextend: ['Add space to a logical volume', 'lvextend -r -L 600M /dev/vgsrv/database'], vgcreate: ['Create a volume group', 'vgcreate -s 16M datavg /dev/vdb1'], fdisk: ['manipulate disk partition table', 'fdisk /dev/vdb   (g = new GPT, n = new partition, t = type, w = write)'], parted: ['a partition manipulation program', 'parted -s /dev/vdb mklabel gpt mkpart data 1MiB 2GiB'],
  mount: ['mount a filesystem', 'mount -a\nmount -t nfs classroom.example.com:/exports/share /mnt/share'], systemctl: ['Control the systemd system and service manager', 'systemctl enable --now httpd\nsystemctl set-default multi-user.target'], tar: ['an archiving utility', 'tar -cjvf /root/backup.tar.bz2 /usr/local'],
  crontab: ['maintains crontab files for individual users', 'crontab -e -u natasha\n(minute hour dom month dow command)'], at: ['queue, examine, or delete jobs for later execution', 'echo "touch /tmp/x" | at 23:00'], find: ['search for files in a directory hierarchy', 'find / -user julia -type f -exec cp -a {} /root/findfiles/ \\;'],
  flatpak: ['Build, install and run applications and runtimes', 'flatpak remote-add NAME URL\nflatpak install -y NAME APP-ID'], grubby: ['command line tool for configuring grub and zipl', 'grubby --update-kernel=ALL --args="audit=1"'], 'tuned-adm': ['command line tool for switching between different tuning profiles', 'tuned-adm recommend\ntuned-adm profile virtual-guest'],
  autofs: ['Format of the automounter maps', '/etc/auto.master.d/rhome.autofs:  /rhome  /etc/auto.rhome\n/etc/auto.rhome:  remoteuser1  -rw,sync  classroom.example.com:/rhome/remoteuser1'], 'auto.master': ['Master Map for automounter consulted by autofs', '/rhome  /etc/auto.rhome'],
  'ssh-keygen': ['OpenSSH authentication key utility', 'ssh-keygen -t ed25519 -N "" -f ~/.ssh/id_ed25519'], 'ssh-copy-id': ['use locally available keys to authorise logins on a remote machine', 'ssh-copy-id root@localhost'], setfacl: ['set file access control lists', 'setfacl -m u:natasha:rw /var/tmp/fstab'], chmod: ['change file mode bits', 'chmod 2770 /shared/reports\nchmod g+s,o-rwx dir'],
  journalctl: ['Print log entries from the systemd journal', 'journalctl -u httpd -p err'], 'journald.conf': ['Journal service configuration files', '/etc/systemd/journald.conf.d/00-persist.conf:\n[Journal]\nStorage=persistent'], 'systemd.timer': ['Timer unit configuration', '[Timer]\nOnCalendar=*-*-* 02:00:00\n[Install]\nWantedBy=timers.target'], 'systemd.time': ['Time and date specifications', 'OnCalendar=*-*-* 02:00:00   (every day at 02:00)\nOnCalendar=Mon *-*-* 09:00'],
  'chrony.conf': ['chronyd configuration file', 'server classroom.example.com iburst'], sudoers: ['default sudo security policy plugin', '%sysmgrs ALL=(ALL) NOPASSWD: ALL'], fstab: ['static information about the filesystems', 'UUID=xxxx  /mnt/data  ext4  defaults  0 0\nclassroom.example.com:/exports/share /mnt/share nfs defaults,_netdev 0 0'], renice: ['alter priority of running processes', 'renice -n 10 -p 4310'],
};
CMD.free2 = undefined; delete CMD.free2;

// ---- 09-api.js ----
// ===================== PUBLIC API =====================
function promptOf(s) { if (s.rescue) return rescuePrompt(s); if (!s.sh) s.sh = freshShell(s); const e = s.sh; const cwd = e.cwd === e.home ? '~' : e.cwd === '/' ? '/' : basename(e.cwd); return `[${e.user}@${shortHost(s)} ${cwd}]${e.user === 'root' ? '#' : '$'} `; }
function toOut(r) { const out = []; if (r.e) out.push({ t: 'e', s: r.e }); if (r.o) out.push({ t: 'o', s: r.o }); return out; }
function finishRun(s, io, r) {
  const res = { out: io.out, code: r ? r.code || 0 : 0 };
  if (r && r.ask) res.pending = { ask: r.ask, k: r.k };
  if (r && r.edit) res.edit = r.edit;
  if (r && r.tui) res.tui = r.tui;
  if (r && r.clear) res.clear = true;
  if (r && r.rebooted) res.rebooted = true;
  res.prompt = promptOf(termOf(s)); return res;
}
function handleExit(s, io, x) {
  const e = s.sh;
  if (s.peerName && !e.stack.length) { s.disconnect = true; io.out.push({ t: 'o', s: 'logout\n' }); return; }
  if (e.stack.length) { const st = e.stack.pop(); Object.assign(e, st); io.out.push({ t: 'o', s: 'logout\n' }); }
  else io.out.push({ t: 'o', s: 'logout\n(You are already the top-level root shell — the simulator keeps you logged in.)\n' });
}
function run(s, text) {
  if (s.rescue) return rescueRun(s, text);
  const io = { out: [], heredocs: [], interactive: true };
  if (!s.sh) s.sh = freshShell(s);
  const t = text.replace(/\s+$/, '');
  if (t.trim()) { s.hist.push(t.split('\n')[0] + (t.includes('\n') ? ' …' : '')); if (s.hist.length > 500) s.hist.shift(); }
  try { const r = execText(s, s.sh, t, io); if (r && (r.ask || r.edit || r.tui)) { io.out.push(...toOut(r)); r.o = ''; r.e = ''; } return finishRun(s, io, r); }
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
    seport: (p) => sePortHas(s, 'http_port_t', p), peer: n => (s.peers && s.peers[n] ? mkH(s.peers[n]) : null), keyAuthTo: (from, n, to) => !!(s.peers && s.peers[n]) && keyAuthX(s, from, s.peers[n], to), autofs: p => autofsResolve(s, p), repos: () => activeRepos(s),
    run: (line, asUser) => { const c2 = clone(s); c2.sh = freshShell(c2); if (asUser && asUser !== 'root') { const U = c2.users[asUser]; Object.assign(c2.sh, { user: asUser, home: U.home, cwd: U.home, uid: U.uid }); } const r = run(c2, line); return { out: r.out.map(x => x.s).join(''), stdout: r.out.filter(x => x.t === 'o').map(x => x.s).join(''), code: r.code, s: c2 }; },
  };
  return H;
}
function grade(s, task) {
  const doCheck = (m) => { try { return task.check(m, mkH(m)); } catch (e) { return [['Checker could not evaluate the machine (' + e.message + ')', false]]; } };
  const live = doCheck(clone(s));
  let after = null, bootErrs = [];
  if (task.persist) { const b = clone(s); bootErrs = boot(b); if (b.peers) for (const n in b.peers) bootErrs = bootErrs.concat(boot(b.peers[n]).map(e => n + ': ' + e)); after = doCheck(b); }
  const items = live.map((it, i) => ({ label: it[0], live: !!it[1], boot: after ? !!(after[i] && after[i][1]) : null }));
  const pass = items.every(x => x.live && x.boot !== false) && !bootErrs.length;
  return { items, bootErrs, pass };
}
function serialize(s) { return JSON.stringify(s); }
function deserialize(t) { const s = JSON.parse(t); return s && s.v === 3 ? s : null; }
function hardReset(s, toGrub) {
  const io = { out: [{ t: 'o', s: '\n[Power cycle: the VM console reset button was pressed]\n' }], heredocs: [] };
  s.rescue = null;
  if (toGrub || s.grubPause) { const g = grubAsk(s); io.out.push({ t: 'o', s: g.o }); return finishRun(s, io, { ask: g.ask, k: g.k }); }
  const r = normalBoot(s, null); io.out.push({ t: 'o', s: r.o }); return finishRun(s, io, { rebooted: true });
}
function grubCancel(s) { return normalBoot(s, null).o; }
const API = { newMachine, complete, grubCancel, hardReset, coach: (s, task) => { try { return coach(s, task, grade(s, task)); } catch (e) { return []; } }, run, answer, needsMore, saveEdit, grade, boot, clone, promptOf, serialize, deserialize, mkH,
  _: { get, lget, writeFile, readFile, mkdirp, create, addUser, installPkg, relabel, policyCtx, canon, lvDev, uuid, rhex, phash, today, FP_REPO, REPO_BASE, WORDS, fstabEntries, autofsResolve, journalConf, sePortHas, unitKey, parseRepos, activeRepos, mountOne, httpdDocRoot, norm, KVER } };

// ---- 10-rescue.js ----
// ===================== BOOT LOADER MENU & RESCUE SHELLS (root password recovery) =====================
function grubEntryText(s) {
  const e = s.boot.entries[s.boot.def] || s.boot.entries[0];
  return `load_video\nset gfxpayload=keep\ninsmod gzio\nlinux ($root)/vmlinuz-${KVER} root=/dev/mapper/rhel-root ${e.args}\ninitrd ($root)/initramfs-${KVER}.img $tuned_initrd\n`;
}
const GRUB_MENU = s => `\n                         GRUB version 2.12\n\n  ┌────────────────────────────────────────────────────────────────────────┐\n  │*${(s.boot.entries[s.boot.def] || s.boot.entries[0]).title.padEnd(70)}│\n  │ ${s.boot.entries.filter((_, i) => i !== s.boot.def).map(e => e.title).join('').slice(0, 70).padEnd(70)}│\n  └────────────────────────────────────────────────────────────────────────┘\n   Use the ↑ and ↓ keys to change the selection.\n   Press 'e' to edit the selected item, or 'c' for a command prompt.\n   The selected entry will be started automatically in 5s.\n\n`;
function grubAsk(s) {
  return { o: GRUB_MENU(s), ask: { q: "GRUB — type 'e' to edit the entry, or press Enter to boot: " }, k: a => {
    if (/^e$/i.test(a.trim())) return { o: '(Editing the boot entry: change the linux line, then save with Ctrl+X / :wq to boot it once.)\n', edit: { path: 'GRUB boot entry (one-time)', content: grubEntryText(s), kind: 'grub' } };
    if (/^c$/i.test(a.trim())) return { o: '(the GRUB command prompt is not simulated — use e to edit the entry)\n', ask: grubAsk(s).ask, k: grubAsk(s).k };
    return normalBoot(s, null);
  } };
}
function bootBanner(s) { return `${OSNAME} 10.0 (Coughlan)\nKernel ${KVER} on x86_64\n\n`; }
function normalBoot(s, oneTimeArgs) {
  const errs = boot(s);
  if (oneTimeArgs) { s.cmdline = 'BOOT_IMAGE=(hd0,gpt2)/vmlinuz-' + KVER + ' root=/dev/mapper/rhel-root ' + oneTimeArgs; const w = oneTimeArgs.split(/\s+/); const u = (w.find(a => a.startsWith('systemd.unit=')) || '').slice(13); if (/^(multi-user|graphical|rescue|emergency)\.target$/.test(u)) s.curTarget = u; else if (w.some(a => a === 'emergency' || a === '-b')) s.curTarget = 'emergency.target'; else if (w.some(a => a === 'single' || a === 's' || a === 'S' || a === '1' || a === 'rescue')) s.curTarget = 'rescue.target'; else if (w.includes('3')) s.curTarget = 'multi-user.target'; else if (w.includes('5')) s.curTarget = 'graphical.target'; }
  const tgt = s.curTarget || s.defTarget;
  let out = `\n[  OK  ] Started systemd-journald.service.\n[  OK  ] Reached target ${tgt}.\n\n` + bootBanner(s);
  if (errs.length) out += errs.map(e => `[FAILED] ${e}`).join('\n') + '\nYou are in emergency mode. (SIMULATOR: fix the problem, then reboot again.)\n';
  out += `${curHostname(s)} login: ${s.sh.user} (auto-login)\n`;
  if (s.shadowBad && s.se.mode === 'enforcing') out += `\n(warning: /etc/shadow carries the wrong SELinux label — password logins will fail until it is relabeled)\n`;
  return { o: out, rebooted: true };
}
function grubBootEdited(s, text) {
  const line = text.split('\n').find(l => /^\s*linux(efi)?\s/.test(l));
  if (!line) return { ok: false, msg: 'error: no linux line — the entry cannot boot. (Keep the line that starts with "linux".)' };
  const args = line.trim().split(/\s+/).slice(2).filter(a => !/^root=/.test(a));
  const has = k => args.some(a => a === k || a.startsWith(k + '='));
  let rw = false; for (const a of args) { if (a === 'rw') rw = true; if (a === 'ro') rw = false; }
  const consoleNote = args.some(a => /^console=/.test(a)) ? '' : '';
  if (has('rd.break')) {
    s.rescue = { stage: 'initramfs', rw: false, policy: false, relabel: false, kind: 'rd.break' }; s.cmdline = 'BOOT_IMAGE=... ' + args.join(' ');
    return { ok: true, msg: `[  OK  ] Reached target Initrd Root File System.\n\nGenerating "/run/initramfs/rdsosreport.txt"\n\nEntering emergency mode. Exit the shell to continue.\nType "journalctl" to view system logs.\nYou might want to save "/run/initramfs/rdsosreport.txt" to a USB stick or /boot\nafter mounting them and attach it to a bug report.\n\n(The real root file system is mounted READ-ONLY at /sysroot.)\n` + consoleNote };
  }
  const ini = args.find(a => /^init=\/(usr\/)?bin\/(ba)?sh$/.test(a));
  if (ini) {
    s.rescue = { stage: 'initbash', rw, policy: false, relabel: false, kind: 'init' }; s.cmdline = 'BOOT_IMAGE=... ' + args.join(' ');
    return { ok: true, msg: `[    2.913104] Run ${ini.slice(5)} as init process\nbash: cannot set terminal process group (-1): Inappropriate ioctl for device\nbash: no job control in this shell\n\n(The root file system is mounted ${rw ? 'READ-WRITE (you replaced ro with rw)' : 'READ-ONLY'} at /. SELinux policy is not loaded.)\n` };
  }
  if (args.includes('systemd.unit=emergency.target') || args.includes('systemd.unit=rescue.target') || args.includes('emergency') || args.includes('single') || args.includes('1')) {
    const r = normalBoot(s, args.join(' '));
    return { ok: true, msg: `You are in ${args.includes('systemd.unit=rescue.target') || args.includes('single') || args.includes('1') ? 'rescue' : 'emergency'} mode. After logging in, type "journalctl -xb" to view system logs.\nGive root password for maintenance\n(or press Control-D to continue): \n\nLogin incorrect — this mode needs the ROOT password, which you don't have.\nUse init=/bin/bash (RHEL 10) or rd.break instead.\n\n(Continuing normal boot.)\n` + r.o };
  }
  const r = normalBoot(s, args.join(' ')); return { ok: true, msg: r.o };
}
function rescuePrompt(s) { const r = s.rescue; return r.stage === 'initramfs' ? 'switch_root:/# ' : r.stage === 'chroot' ? 'sh-5.2# ' : 'bash-5.2# '; }
function finishRescue(s, how) {
  const r = s.rescue; s.rescue = null;
  let out = how || '';
  if (r.relabel) { out += `\n[  OK  ] Started selinux-autorelabel.service - Relabel all filesystems.\n*** Warning -- SELinux targeted policy relabel is required.\n*** Relabeling could take a very long time, depending on file\n*** system size and speed of hard drives.\nRunning: /sbin/fixfiles -T 0 restore\n${'*'.repeat(40)}\nRelabel complete. Rebooting...\n`; s.shadowBad = false; for (const p in s.fs) { const n = s.ino[s.fs[p]]; if (n) n.ctx = policyCtx(s, p); } const sh = get(s, '/etc/shadow'); if (sh) sh.ctx = 'shadow_t'; const pw = get(s, '/etc/passwd'); if (pw) pw.ctx = 'passwd_file_t'; rmPath(s, '/.autorelabel'); }
  const nb = normalBoot(s, null); return { o: out + nb.o, rebooted: true };
}
function rescueRun(s, text) {
  const r = s.rescue; const io = { out: [], heredocs: [] };
  const say = (t, e) => io.out.push({ t: e ? 'e' : 'o', s: t.endsWith('\n') ? t : t + '\n' });
  const done = (extra) => { extra = extra || {}; if (extra.o) { io.out.push({ t: 'o', s: extra.o }); delete extra.o; } return Object.assign({ out: io.out, code: 0, prompt: s.rescue ? rescuePrompt(s) : promptOf(s) }, extra); };
  const line = text.trim(); if (!line) return done();
  s.hist.push(line);
  const words = line.split(/\s+/); const cmd = words[0]; const a = words.slice(1);
  const rootIsSys = r.stage === 'initramfs';
  const rwRoot = () => r.rw;
  const setPw = (pw) => { if (!rwRoot()) return 'passwd: Authentication token manipulation error\npasswd: password unchanged\n(hint: the root file system is still mounted read-only)'; s.users.root.pw = phash(pw); s.users.root.lastchg = today(s); s.users.root.locked = false; if (!r.policy) { s.shadowBad = true; const sh = get(s, '/etc/shadow'); if (sh) sh.ctx = 'unlabeled_t'; } return null; };
  for (const part of line.split(/\s*(?:;|&&)\s*/)) {
    const w = part.split(/\s+/); const c0 = w[0]; const args = w.slice(1);
    if (!c0) continue;
    if (c0 === 'mount') {
      if (!args.length) { say(rootIsSys ? `rootfs on / type rootfs (rw)\n/dev/mapper/rhel-root on /sysroot type xfs (${r.rw ? 'rw' : 'ro'},relatime,seclabel,attr2,inode64)` : `/dev/mapper/rhel-root on / type xfs (${r.rw ? 'rw' : 'ro'},relatime,attr2,inode64)`); continue; }
      const o = args.indexOf('-o'); const opts = o >= 0 ? args[o + 1] : ''; const tgt = args.filter((x, i) => x[0] !== '-' && i !== o + 1).pop();
      if (/remount/.test(opts) && /\brw\b/.test(opts)) { if ((rootIsSys && tgt === '/sysroot') || (!rootIsSys && tgt === '/')) { r.rw = true; continue; } if (rootIsSys && tgt === '/') { continue; } say(`mount: ${tgt}: mount point not mounted or bad option.`, 1); continue; }
      say('(only "mount -o remount,rw ..." is needed here)', 1); continue;
    }
    if (c0 === 'chroot') { if (!rootIsSys) { say('chroot: (you are already in the real root file system)', 1); continue; } if (args[0] !== '/sysroot') { say(`chroot: cannot change root directory to '${args[0] || ''}': No such file or directory`, 1); continue; } r.stage = 'chroot'; continue; }
    if (c0 === 'passwd' || c0 === 'chpasswd') {
      if (rootIsSys) { say('sh: passwd: command not found\n(hint: the tools live in the real root — chroot /sysroot first)', 1); continue; }
      if (c0 === 'passwd' && (args.includes('--stdin'))) { say('(use plain "passwd" or "echo root:NEWPASS | chpasswd")', 1); continue; }
      if (args.length && args[0] !== 'root' && c0 === 'passwd') { if (!s.users[args[0]]) { say(`passwd: user '${args[0]}' does not exist`, 1); continue; } }
      if (c0 === 'chpasswd') { say('(chpasswd needs piped input — use: echo "root:NEWPASS" | chpasswd)', 1); continue; }
      const who = args[0] || 'root';
      return done({ pending: { ask: { q: `Changing password for user ${who}.\nNew password: `, secret: true }, k: p1 => ({ ask: { q: 'Retype new password: ', secret: true }, k: p2 => { if (p1 !== p2) return { e: 'Sorry, passwords do not match.\npasswd: Authentication token manipulation error\n', code: 1 }; if (who !== 'root') { if (!rwRoot()) return { e: 'passwd: Authentication token manipulation error\n', code: 1 }; s.users[who].pw = phash(p1); return { o: 'passwd: all authentication tokens updated successfully.\n' }; } const e = setPw(p1); return e ? { e: e + '\n', code: 1 } : { o: 'passwd: all authentication tokens updated successfully.\n' }; } }) } });
    }
    if (/^echo$/.test(c0) && /\|\s*(chpasswd|passwd)/.test(line)) {
      if (rootIsSys) { say('sh: chpasswd: command not found', 1); break; }
      const m = line.match(/echo\s+['"]?(?:root:)?([^'"|\s]+)['"]?\s*\|\s*(?:chpasswd|passwd\s+--stdin\s+root)/); if (!m) { say('(could not parse — use: echo "root:NEWPASS" | chpasswd)', 1); break; }
      const e = setPw(m[1]); if (e) say(e, 1); else if (/passwd/.test(line.split('|')[1])) say('Changing password for user root.\npasswd: all authentication tokens updated successfully.'); break;
    }
    if (c0 === 'touch') { if (rootIsSys && args[0] === '/.autorelabel') { say("touch: (this creates it in the initramfs, not on the real disk — chroot /sysroot first, or touch /sysroot/.autorelabel)", 1); continue; } const tgt = args[0] === '/sysroot/.autorelabel' ? '/.autorelabel' : args[0]; if (tgt !== '/.autorelabel') { say('(only /.autorelabel matters here)'); continue; } if (!rwRoot()) { say("touch: cannot touch '/.autorelabel': Read-only file system", 1); continue; } r.relabel = true; if (!get(s, '/.autorelabel')) create(s, null, '/.autorelabel', 'f'); continue; }
    if (c0 === 'load_policy') { if (rootIsSys) { say('sh: load_policy: command not found', 1); continue; } r.policy = true; say(`[  ${(Math.random() * 90 + 30).toFixed(6)}] SELinux:  policy capability network_peer_controls=1\n[  ${(Math.random() * 90 + 30).toFixed(6)}] SELinux:  policy loaded`); continue; }
    if (c0 === 'restorecon') { if (rootIsSys) { say('sh: restorecon: command not found', 1); continue; } if (!r.policy) { say('restorecon: SELinux: Could not set context for /etc/shadow:  Operation not supported (policy not loaded — run load_policy -i first, or use /.autorelabel)', 1); continue; } if (args.some(x => x.includes('shadow'))) { s.shadowBad = false; const sh = get(s, '/etc/shadow'); if (sh) sh.ctx = 'shadow_t'; if (args.includes('-v')) say('Relabeled /etc/shadow from system_u:object_r:unlabeled_t:s0 to system_u:object_r:shadow_t:s0'); } continue; }
    if (c0 === 'getenforce') { say(r.policy ? 'Permissive' : 'Disabled'); continue; }
    if (c0 === 'setenforce') { say('setenforce: SELinux is disabled', 1); continue; }
    if (c0 === 'sync') continue;
    if (c0 === 'ls') { const t = args.filter(x => x[0] !== '-')[0] || '/'; say(rootIsSys && t === '/' ? 'bin  dev  etc  init  lib  lib64  proc  root  run  sbin  shellinit  sys  sysroot  tmp  usr  var' : 'afs  bin  boot  dev  etc  home  lib  lib64  media  mnt  opt  proc  root  run  sbin  srv  sys  tmp  usr  var' + (get(s, '/.autorelabel') ? '\n(.autorelabel present — ls -a to see it)' : '')); continue; }
    if (c0 === 'cat' && args[0] && /shadow/.test(args[0])) { say(shadowText(s).split('\n')[0]); continue; }
    if (c0 === 'id' || c0 === 'whoami') { say(c0 === 'id' ? 'uid=0(root) gid=0(root) groups=0(root)' : 'root'); continue; }
    if (c0 === 'exit' || c0 === 'logout') {
      if (r.stage === 'chroot') { r.stage = 'initramfs'; say('exit'); continue; }
      if (r.stage === 'initramfs') return done(finishRescue(s, '\nexit\n[  OK  ] Started initrd-switch-root.service - Switch Root.\n'));
      return done(finishRescue(s, '\nexit\n[   54.112093] Kernel panic - not syncing: Attempted to kill init! exitcode=0x00000000\n(Simulator: the VM is power-cycled — your saved changes are kept. Next time use: exec /sbin/init)\n'));
    }
    if (c0 === 'exec' && /^\/(usr\/)?(s?bin|lib\/systemd)\/(init|systemd)$/.test(args[0] || '')) { if (r.stage !== 'initbash') { say('(use exit to continue booting from this shell)', 1); continue; } return done(finishRescue(s, '\n[  OK  ] Reached target default.target.\n')); }
    if (/^(\/usr\/sbin\/|\/sbin\/)?reboot$/.test(c0) || c0 === 'systemctl') { if (args.includes('-f') || args.includes('--force')) return done(finishRescue(s, '\n[   61.0] reboot: Restarting system\n')); say('System has not been booted with systemd as init system (PID 1). Can\'t operate.\nFailed to connect to bus: Host is down\n(use "exec /sbin/init" to continue booting, or "reboot -f")', 1); continue; }
    if (c0 === 'vi' || c0 === 'vim' || c0 === 'nano') { say('(editing files is possible here, but this task only needs passwd and /.autorelabel)'); continue; }
    if (c0 === 'clear') return done({ clear: true });
    say(`${r.stage === 'initramfs' ? 'sh' : 'bash'}: ${c0}: command not found (this minimal shell only has the recovery tools)`, 1);
  }
  return done();
}

// ---- 11-coach.js ----
// ===================== COACH: explain likely reasons a check is failing (no answers, just diagnosis) =====================
function coach(s, task, g) {
  const tips = []; const add = (t, w) => tips.push({ t, w: w || 2 });
  if (s.rescue) add('You are still in a recovery shell — finish booting (exec /sbin/init, or exit twice after rd.break).', 3);
  if (g && g.bootErrs && g.bootErrs.length) add('A reboot would fail: ' + g.bootErrs.join(' · ') + (g.bootErrs.some(e => /mount|swap|fstab|device/i.test(e)) ? ' — check /etc/fstab (findmnt --verify helps).' : ''), 3);
  if (s.unitDirty) add('Unit files in /etc/systemd/system changed since the last daemon-reload — run systemctl daemon-reload.');
  if (s.fstabDirty) add('/etc/fstab was edited: run systemctl daemon-reload, then mount -a (or swapon -a) to prove the new lines work before rebooting.');
  // firewall drift
  if (!s.fw.running) add('firewalld is not running — firewall-cmd changes cannot take effect (systemctl enable --now firewalld).', 3);
  else {
    const onlyRt = s.fw.rt.services.filter(x => !s.fw.perm.services.includes(x)).concat(s.fw.rt.ports.filter(x => !s.fw.perm.ports.includes(x)));
    const onlyPerm = s.fw.perm.services.filter(x => !s.fw.rt.services.includes(x)).concat(s.fw.perm.ports.filter(x => !s.fw.rt.ports.includes(x)));
    const rmRt = s.fw.perm.services.length !== s.fw.rt.services.length || onlyPerm.length;
    if (onlyRt.length) add(`Firewall: ${onlyRt.join(', ')} is open now but NOT in the permanent config — it disappears on reboot (use --permanent, or --runtime-to-permanent).`);
    if (onlyPerm.length) add(`Firewall: ${onlyPerm.join(', ')} is in the permanent config but not active yet — run firewall-cmd --reload.`);
    void rmRt;
  }
  // SELinux
  const cm = seConfigMode(s);
  if (cm && cm !== s.se.mode && s.se.mode !== 'disabled') add(`SELinux is ${s.se.mode} now but /etc/selinux/config says ${cm} — the two must agree to survive a reboot.`);
  for (const b in s.se.bools) if (s.se.bools[b][0] !== s.se.bools[b][1]) add(`SELinux boolean ${b} is ${s.se.bools[b][0] ? 'on' : 'off'} now but ${s.se.bools[b][1] ? 'on' : 'off'} after reboot — use setsebool -P.`);
  const chconned = Object.keys(s.fs).filter(k => /^\/(srv|web|data|var\/www|home)\b/.test(k)).filter(k => { const n = lget(s, k); return n && n.ctx && n.ctx !== policyCtx(s, k) && /httpd|public_content/.test(n.ctx); });
  if (chconned.length) add(`${chconned[0]}${chconned.length > 1 ? ` (+${chconned.length - 1} more)` : ''} has a label set with chcon that the policy does not agree with — restorecon/relabel will undo it. Make it permanent with semanage fcontext, then restorecon.`);
  const wrong = Object.keys(s.fs).filter(k => /^\/(srv|web|data|var\/www)\b/.test(k)).filter(k => { const n = lget(s, k); return n && n.ctx !== policyCtx(s, k) && !/httpd|public_content/.test(n.ctx || ''); });
  if (wrong.length && task && /fcontext|httpd|web/.test(task.id)) add(`${wrong[0]} does not carry the label its policy rule says (ls -Z vs. matchpathcon) — run restorecon -Rv on it.`);
  if (s.svc.httpd && s.svc.httpd.failed) { const bad = httpdPorts(s).filter(p => s.se.mode === 'enforcing' && !sePortHas(s, 'http_port_t', p)); add(`httpd failed to start${bad.length ? `: SELinux blocks binding to port ${bad.join(', ')} (see sealert -a /var/log/audit/audit.log or semanage port -l)` : ' — check systemctl status httpd'}.`, 3); }
  if (s.shadowBad) add('/etc/shadow was written while SELinux policy was not loaded and now has the wrong label — password logins fail. Relabel (/.autorelabel and boot, or load_policy -i; restorecon /etc/shadow).', 3);
  // services
  for (const n in s.svc) { const v = s.svc[n]; if (v.static || ['sshd', 'chronyd', 'firewalld', 'crond', 'tuned', 'NetworkManager', 'auditd', 'rsyslog'].includes(n) && v.en && v.act) continue; if (v.act && !v.en && !v.masked) add(`${n} is running but not enabled — it will not start after a reboot (systemctl enable).`); if (v.en && !v.act && !v.failed && !v.masked) add(`${n} is enabled but not running right now (systemctl start, or enable --now).`); if (v.masked) add(`${n} is masked — it cannot start until you unmask it.`); }
  if (s.svc.chronyd && s.svc.chronyd.act) { const cfg = chronyServers(s).map(x => x.host).join(','); if (cfg !== s.chronyApplied.join(',')) add('chrony.conf changed but chronyd still uses the old servers — restart chronyd.'); }
  // storage
  const fst = fstabEntries(s);
  for (const m of s.mounts) { if (m.mp === '/' || m.mp === '/boot' || autofsResolve(s, m.mp)) continue; if (!fst.some(e => e.mp === m.mp)) add(`${m.mp} is mounted now but has no /etc/fstab entry — it will be gone after a reboot.`); }
  for (const e of fst) { if (e.type === 'swap') { const d = canon(s, e.spec); if (blockExists(s, d) && !s.swaps.includes(d)) add(`fstab swap line for ${e.spec} is not active — run swapon -a to test it.`); } else if (e.mp !== '/' && e.mp !== '/boot' && !/noauto/.test(e.opts) && !s.mounts.some(m => m.mp === e.mp)) add(`fstab line for ${e.mp} is not mounted — run mount -a and read the error.`); }
  for (const d of s.swaps) if (d !== '/dev/mapper/rhel-swap' && !fst.some(e => e.type === 'swap' && canon(s, e.spec) === d)) add(`${d} is active swap but not in /etc/fstab — it will not come back after a reboot.`);
  for (const k in s.lvs) { const f = s.fsys[lvDev(k)]; if (f && f.size < s.lvs[k].size) add(`LV ${k} is ${sizeStr(s.lvs[k].size)} but its ${f.type} filesystem is still ${sizeStr(f.size)} — grow the filesystem (lvextend -r, xfs_growfs or resize2fs).`); }
  // network / naming
  for (const c in s.nm.cons) { const a = s.nm.active[c]; if (a && JSON.stringify(a) !== JSON.stringify(s.nm.cons[c])) add(`Connection ${c} was modified but not re-activated — run nmcli con up ${c}.`); }
  if (s.hostname.transient && s.hostname.transient !== (tryRead(s, '/etc/hostname') || '').trim()) add('The hostname was changed only for this boot — use hostnamectl set-hostname for a persistent change.');
  // users / sudo / packages
  const hist = s.hist.slice(-80).join('\n');
  if (/usermod\s+(?![^\n]*-a)[^\n]*-G\b/.test(hist)) add('usermod -G without -a REPLACES all secondary groups. Use usermod -aG to add one.');
  const sd = sudoersParse(s); if (sd.errors.length) add('A sudoers file has a syntax error, which breaks sudo for everyone: ' + sd.errors[0].split('\n')[0] + ' (visudo -c).', 3);
  for (const r of activeRepos(s)) { if (r.err && r.enabled !== false) add(`Repo ${r.id || '?'}: ${r.err}`); else if (r.enabled && r.gpgcheck && !r.gpgok) add(`Repo ${r.id} has gpgcheck on but no usable gpgkey — installs will fail the GPG check.`); }
  // scripts
  for (const d of ['/usr/local/bin', '/root']) for (const f of children(s, d)) { const p = jp(d, f); const n = lget(s, p); if (n && n.t === 'f' && n.mt > s.clock - 3600 && /(^|\n)\s*(if|for|while|echo|case)\b/.test(n.c || '') && !(n.mode & 0o111)) add(`${p} looks like a script but is not executable (chmod +x).`); if (n && n.t === 'f' && n.mt > s.clock - 3600 && (n.mode & 0o111) && n.c && !/^#!/.test(n.c) && !/\x7fELF/.test(n.c)) add(`${p} has no #!/bin/bash line on top.`); }
  if (s.unitDirty === false) { for (const f of unitFiles(s)) { const t = tryRead(s, '/etc/systemd/system/' + f) || ''; if (f.endsWith('.timer') && !/WantedBy\s*=/.test(t)) add(`${f} has no [Install] WantedBy= line, so it cannot be enabled.`); } }
  if (s.journal.mode !== 'persistent' && (journalConf(s) === 'persistent' || get(s, '/var/log/journal'))) add('journald is configured for persistent storage but still writing to /run — restart systemd-journald (or journalctl --flush).', 1);
  return tips.sort((a, b) => b.w - a.w).map(x => x.t).filter((t, i, a) => a.indexOf(t) === i).slice(0, 8);
}

// ---- 12-cmd-extra.js ----
// ===================== COMMANDS: nmtui, sysctl, hardware info, text utils, hashes, misc admin =====================
Object.assign(PKGS, {
  'NetworkManager-tui': ['BaseOS', '1.52.0-1.el10', 'NetworkManager curses-based UI'], sysstat: ['AppStream', '12.7.6-2.el10', 'Collection of performance monitoring tools for Linux'],
  traceroute: ['BaseOS', '2.1.6-2.el10', 'Traces the route taken by packets over an IPv4/IPv6 network'], mtr: ['AppStream', '0.95-11.el10', 'Network diagnostic tool combining traceroute and ping'],
  strace: ['AppStream', '6.12-1.el10', 'Tracks and displays system calls associated with a running process'], podman: ['AppStream', '5.4.0-1.el10', 'A tool for managing OCI containers and pods'],
  'cloud-utils-growpart': ['AppStream', '0.33-10.el10', 'Script for growing a partition'], lsof: ['BaseOS', '4.98.0-6.el10', 'A utility which lists open files on a Linux/UNIX system'],
  psmisc: ['BaseOS', '23.6-8.el10', 'Utilities for managing processes on your system'], 'dnf-utils': ['BaseOS', '4.10.0-5.el10', 'Yum-utils CLI compatibility layer'],
});
BASE_PKGS.push('NetworkManager-tui', 'psmisc', 'lsof');
Object.assign(CMD_PKG, { sar: 'sysstat', iostat: 'sysstat', pidstat: 'sysstat', mpstat: 'sysstat', traceroute: 'traceroute', mtr: 'mtr', strace: 'strace', podman: 'podman', growpart: 'cloud-utils-growpart', seinfo: 'setools-console' });

const rootMsg = (c, what) => { if (c.env.user !== 'root') throw err(`${what || 'Permission denied'}`); };
const subRun = (c, argv, inp) => runCmd(c.s, c.env, argv, inp === undefined ? c.in : inp, c.io);
const users = s => Object.keys(s.users);

// ---------- nmtui ----------
function nmState(s) {
  const cons = Object.entries(s.nm.cons).map(([name, v]) => ({ name, dev: v.dev, type: v.type, uuid: v.uuid, autoconnect: v.autoconnect !== 'no', active: !!s.nm.active[name],
    ipv4: { method: v.ipv4.method, addresses: (v.ipv4.addresses || '').split(/,\s*/).filter(Boolean), gateway: v.ipv4.gateway || '', dns: (v.ipv4.dns || '').split(/[,\s]+/).filter(Boolean) },
    ipv6: { method: v.ipv6.method, addresses: (v.ipv6.addresses || '').split(/,\s*/).filter(Boolean), gateway: v.ipv6.gateway || '', dns: (v.ipv6.dns || '').split(/[,\s]+/).filter(Boolean) } }));
  return { cons, hostname: curHostname(s), devices: ['enp1s0'], root: !!(s.sh && s.sh.user === 'root') };
}
function nmApply(s, op) {
  if (!s.sh) s.sh = freshShell(s);
  const env = s.sh; const io = { out: [], heredocs: [] };
  const R = argv => { const r = runCmd(s, env, argv, null, io); return r.code ? { ok: false, msg: ((r.e || '') + (r.o || '')).replace(/^nmcli: /, '').trim() || 'Could not apply the change.' } : { ok: true, msg: (r.o || '').trim() }; };
  if (env.user !== 'root') return { ok: false, msg: 'Insufficient privileges: run nmtui as root (or with sudo) to change system connections.' };
  const props = cn => { const a = []; for (const f of ['ipv4', 'ipv6']) { const x = cn[f]; if (!x) continue; a.push(f + '.method', x.method, f + '.addresses', (x.addresses || []).filter(Boolean).join(', '), f + '.gateway', x.gateway || '', f + '.dns', (x.dns || []).filter(Boolean).join(',')); } if (cn.autoconnect != null) a.push('connection.autoconnect', cn.autoconnect ? 'yes' : 'no'); return a; };
  switch (op.kind) {
    case 'hostname': { const h = String(op.hostname || '').trim(); if (!h) return { ok: false, msg: 'Hostname cannot be empty.' }; return R(['hostnamectl', 'set-hostname', h]); }
    case 'up': return R(['nmcli', 'connection', 'up', op.name]);
    case 'down': return R(['nmcli', 'connection', 'down', op.name]);
    case 'delete': return R(['nmcli', 'connection', 'delete', op.name]);
    case 'add': {
      const name = String(op.newName || '').trim(); if (!name) return { ok: false, msg: 'Profile name cannot be empty.' };
      const r = R(['nmcli', 'connection', 'add', 'type', 'ethernet', 'con-name', name, 'ifname', op.dev || 'enp1s0']); if (!r.ok) return r;
      const m = R(['nmcli', 'connection', 'modify', name].concat(props(op))); if (!m.ok) { R(['nmcli', 'connection', 'delete', name]); return m; } return { ok: true, msg: '' };
    }
    case 'edit': {
      const name = op.name; if (!s.nm.cons[name]) return { ok: false, msg: `Connection '${name}' no longer exists.` };
      const m = R(['nmcli', 'connection', 'modify', name].concat(props(op))); if (!m.ok) return m;
      const nn = String(op.newName || name).trim();
      if (nn && nn !== name) {
        if (s.nm.cons[nn]) return { ok: false, msg: `A connection named '${nn}' already exists.` };
        s.nm.cons[nn] = s.nm.cons[name]; delete s.nm.cons[name]; if (s.nm.active[name]) { s.nm.active[nn] = s.nm.active[name]; delete s.nm.active[name]; }
        rmPath(s, `/etc/NetworkManager/system-connections/${name}.nmconnection`); writeFile(s, null, `/etc/NetworkManager/system-connections/${nn}.nmconnection`, nmKeyfile(nn, s.nm.cons[nn])); get(s, `/etc/NetworkManager/system-connections/${nn}.nmconnection`).mode = 0o600;
      }
      return { ok: true, msg: '' };
    }
  }
  return { ok: false, msg: 'Unknown operation.' };
}
API.nmState = nmState; API.nmApply = nmApply;
CMD.nmtui = c => {
  const sub = c.a[0]; const pages = { edit: 'edit', connect: 'connect', hostname: 'hostname' };
  if (sub === '-h' || sub === '--help') { c.out('Usage: nmtui [edit [connection] | connect [connection] | hostname [name]]\n'); return 0; }
  if (sub && !pages[sub]) return { e: `nmtui: unknown command '${sub}'.\nUsage: nmtui [edit|connect|hostname]\n`, code: 1 };
  if (sub === 'hostname' && c.a[1]) { const r = nmApply(c.s, { kind: 'hostname', hostname: c.a[1] }); return r.ok ? 0 : { e: r.msg + '\n', code: 1 }; }
  if (sub === 'connect' && c.a[1]) { const r = nmApply(c.s, { kind: 'up', name: c.a[1] }); return r.ok ? { o: r.msg + '\n' } : { e: r.msg + '\n', code: 1 }; }
  return { tui: { kind: 'nmtui', page: sub ? pages[sub] : 'main', arg: c.a[1] || null } };
};
CMD['nmtui-edit'] = c => CMD.nmtui(Object.assign(c, { a: ['edit'].concat(c.a) }));
CMD['nmtui-connect'] = c => CMD.nmtui(Object.assign(c, { a: ['connect'].concat(c.a) }));
CMD['nmtui-hostname'] = c => CMD.nmtui(Object.assign(c, { a: ['hostname'].concat(c.a) }));

// ---------- sysctl ----------
const SYSCTL_DEF = {
  'fs.file-max': '9223372036854775807', 'fs.inotify.max_user_watches': '29393', 'fs.protected_hardlinks': '1', 'fs.protected_symlinks': '1', 'fs.suid_dumpable': '0',
  'kernel.core_pattern': '|/usr/lib/systemd/systemd-coredump %P %u %g %s %t %c %h %d %F', 'kernel.dmesg_restrict': '0', 'kernel.kptr_restrict': '1', 'kernel.panic': '0', 'kernel.pid_max': '4194304', 'kernel.randomize_va_space': '2', 'kernel.shmmax': '18446744073692774399', 'kernel.sysrq': '16', 'kernel.threads-max': '29766',
  'net.core.somaxconn': '4096', 'net.ipv4.conf.all.accept_redirects': '0', 'net.ipv4.conf.all.rp_filter': '1', 'net.ipv4.icmp_echo_ignore_all': '0', 'net.ipv4.icmp_echo_ignore_broadcasts': '1', 'net.ipv4.ip_forward': '0', 'net.ipv4.ip_local_port_range': '32768\t60999', 'net.ipv4.tcp_syncookies': '1',
  'net.ipv6.conf.all.disable_ipv6': '0', 'net.ipv6.conf.all.forwarding': '0', 'net.ipv6.conf.default.disable_ipv6': '0',
  'vm.dirty_background_ratio': '10', 'vm.dirty_ratio': '30', 'vm.max_map_count': '65530', 'vm.min_free_kbytes': '67584', 'vm.nr_hugepages': '0', 'vm.overcommit_memory': '0', 'vm.swappiness': '30', 'vm.vfs_cache_pressure': '100',
};
const sysctlKey = k => String(k).replace(/\//g, '.');
function sysctlParse(text) { const out = []; for (const l of (text || '').split('\n')) { const x = l.replace(/[#;].*/, '').trim(); if (!x) continue; const m = x.match(/^-?\s*([^=\s]+)\s*=\s*(.*)$/); if (m) out.push([sysctlKey(m[1]), m[2].trim()]); } return out; }
function sysctlFiles(s) { const d = '/etc/sysctl.d'; const l = (get(s, d) ? children(s, d) : []).filter(f => f.endsWith('.conf')).sort().map(f => d + '/' + f); if (get(s, '/etc/sysctl.conf')) l.push('/etc/sysctl.conf'); return l; }
function sysctlBoot(s) { const v = Object.assign({}, SYSCTL_DEF); for (const f of sysctlFiles(s)) for (const [k, x] of sysctlParse(tryRead(s, f))) if (k in v) v[k] = x.replace(/\s+/g, '\t'); return v; }
function sysctlGet(s, k) { if (!s.sysctl) s.sysctl = sysctlBoot(s); if (k === 'kernel.hostname') return curHostname(s); if (k === 'kernel.osrelease') return KVER; return s.sysctl[k]; }
CMD.sysctl = c => {
  const s = c.s; if (!s.sysctl) s.sysctl = sysctlBoot(s);
  const { o, rest } = getopt(c.a, 'anwpqeNA', { system: 0, all: 0, values: 0, write: 0, load: 0, quiet: 0 });
  const show = (k, v) => { if (o.q || o.quiet) return; c.line(o.n || o.values ? v : o.N ? k : `${k} = ${v}`); };
  const all = Object.keys(s.sysctl).concat(['kernel.hostname', 'kernel.osrelease']).sort();
  const set = (k, v, src) => { if (c.env.user !== 'root') { c.err(`sysctl: permission denied on key "${k}"\n`); return 1; } if (!(k in s.sysctl)) { c.err(`sysctl: cannot stat /proc/sys/${k.replace(/\./g, '/')}: No such file or directory\n`); return 1; } if (k === 'kernel.hostname') { s.hostname.transient = v; show(k, v); return 0; } s.sysctl[k] = v.replace(/\s+/g, '\t'); show(k, v); return 0; };
  if (o.system) { let code = 0; for (const f of sysctlFiles(s)) { if (!o.q) c.line(`* Applying ${f} ...`); for (const [k, v] of sysctlParse(tryRead(s, f))) code |= set(k, v); } return code; }
  if (o.p || o.load) { const f = rest[0] || (typeof o.p === 'string' ? o.p : '/etc/sysctl.conf'); let t; try { t = readFile(s, P(c, f), c.env); } catch (e) { return { e: `sysctl: cannot open "${f}": No such file or directory\n`, code: 1 }; } let code = 0; for (const [k, v] of sysctlParse(t)) code |= set(k, v); return code; }
  if (o.a || o.A || o.all || (!rest.length)) { if (!rest.length && !o.a && !o.A && !o.all) return { e: 'sysctl: no variables specified\nTry `sysctl --help\' for more information.\n', code: 1 }; for (const k of all) show(k, sysctlGet(s, k)); return 0; }
  let code = 0;
  for (const a of rest) {
    const eq = a.indexOf('='); if (eq > 0) { code |= set(sysctlKey(a.slice(0, eq).trim()), a.slice(eq + 1).trim()); continue; }
    if (o.w) { c.err(`sysctl: "${a}" must be of the form name=value\n`); code = 1; continue; }
    const k = sysctlKey(a); const v = sysctlGet(s, k); if (v == null) { c.err(`sysctl: cannot stat /proc/sys/${k.replace(/\./g, '/')}: No such file or directory\n`); code = 255; continue; } show(k, v);
  }
  return code;
};

// ---------- hardware / system info ----------
CMD.lscpu = c => c.out(`Architecture:             x86_64\n  CPU op-mode(s):         32-bit, 64-bit\n  Address sizes:          46 bits physical, 48 bits virtual\n  Byte Order:             Little Endian\nCPU(s):                   2\n  On-line CPU(s) list:    0,1\nVendor ID:                GenuineIntel\n  Model name:             Intel Xeon Processor (Icelake)\n    CPU family:           6\n    Model:                106\n    Thread(s) per core:   1\n    Core(s) per socket:   1\n    Socket(s):            2\n    Stepping:             0\n    BogoMIPS:             5187.81\n    Flags:                fpu vme de pse tsc msr pae mce cx8 apic sep mtrr pge mca cmov pat pse36 clflush mmx fxsr sse sse2 ss syscall nx pdpe1gb rdtscp lm constant_tsc rep_good nopl xtopology cpuid tsc_known_freq pni pclmulqdq ssse3 fma cx16 pcid sse4_1 sse4_2 x2apic movbe popcnt aes xsave avx f16c rdrand hypervisor lahf_lm abm avx512f avx2\nVirtualization features:\n  Hypervisor vendor:      KVM\n  Virtualization type:    full\nCaches (sum of all):\n  L1d:                    96 KiB (2 instances)\n  L1i:                    64 KiB (2 instances)\n  L2:                     2.5 MiB (2 instances)\n  L3:                     32 MiB (2 instances)\nNUMA:\n  NUMA node(s):           1\n  NUMA node0 CPU(s):      0,1\n`);
CMD.nproc = CMD.nproc || (c => c.line('2'));
CMD.arch = c => c.line('x86_64');
CMD.lsmem = c => c.out('RANGE                                  SIZE  STATE REMOVABLE BLOCK\n0x0000000000000000-0x00000000bfffffff    3G online       yes  0-23\n0x0000000100000000-0x000000013fffffff    1G online       yes 32-39\n\nMemory block size:       128M\nTotal online memory:       4G\nTotal offline memory:      0B\n');
CMD.lspci = c => c.out('00:00.0 Host bridge: Intel Corporation 82G33/G31/P35/P31 Express DRAM Controller\n00:01.0 VGA compatible controller: Red Hat, Inc. Virtio 1.0 GPU (rev 01)\n00:02.0 PCI bridge: Red Hat, Inc. QEMU PCIe Root port\n00:1f.0 ISA bridge: Intel Corporation 82801IB (ICH9) LPC Interface Controller (rev 02)\n00:1f.2 SATA controller: Intel Corporation 82801IR/IO/IH (ICH9R/DO/DH) 6 port SATA Controller [AHCI mode] (rev 02)\n01:00.0 Ethernet controller: Red Hat, Inc. Virtio 1.0 network device (rev 01)\n04:00.0 SCSI storage controller: Red Hat, Inc. Virtio 1.0 block device (rev 01)\n05:00.0 SCSI storage controller: Red Hat, Inc. Virtio 1.0 block device (rev 01)\n06:00.0 SCSI storage controller: Red Hat, Inc. Virtio 1.0 block device (rev 01)\n');
CMD.lsusb = c => c.out('Bus 001 Device 001: ID 1d6b:0002 Linux Foundation 2.0 root hub\nBus 001 Device 002: ID 0627:0001 Adomax Technology Co., Ltd QEMU Tablet\nBus 002 Device 001: ID 1d6b:0003 Linux Foundation 3.0 root hub\n');
CMD.dmidecode = c => { if (c.env.user !== 'root') return { e: '/sys/firmware/dmi/tables/smbios_entry_point: Permission denied\nScanning /dev/mem for entry point.\n/dev/mem: Permission denied\n', code: 1 }; const t = (c.a[c.a.indexOf('-t') + 1] || c.a[c.a.indexOf('-s') + 1] || ''); if (c.a.includes('-s')) { const m = { 'system-manufacturer': 'Red Hat', 'system-product-name': 'KVM', 'system-serial-number': 'Not Specified', 'bios-version': '1.16.3-4.el10', 'system-uuid': '6a1f0c2e-77b3-4d5e-9f20-1b2c3d4e5f60' }; return m[t] ? c.line(m[t]) : { e: `Invalid string keyword: ${t}\n`, code: 1 }; } c.out(`# dmidecode 3.6\nGetting SMBIOS data from sysfs.\nSMBIOS 3.0.0 present.\n\nHandle 0x0100, DMI type 1, 27 bytes\nSystem Information\n\tManufacturer: Red Hat\n\tProduct Name: KVM\n\tVersion: RHEL-10.0.0 PC (Q35 + ICH9, 2009)\n\tSerial Number: Not Specified\n\tUUID: 6a1f0c2e-77b3-4d5e-9f20-1b2c3d4e5f60\n\tFamily: Red Hat Enterprise Linux\n${/memory|17/.test(t) ? '\nHandle 0x1100, DMI type 17, 40 bytes\nMemory Device\n\tSize: 4 GB\n\tType: RAM\n' : ''}`); };
CMD.lsmod = c => c.out('Module                  Size  Used by\nxfs                  3489792  2\nvirtio_net             77824  0\nnet_failover           24576  1 virtio_net\nvirtio_blk             28672  4\nnft_fib_inet           12288  1\nnf_tables             376832  193 nft_fib_inet\nlibcrc32c              12288  3 nf_conntrack,nf_tables,xfs\ndm_mod                249856  9\nsunrpc                847872  1\nfuse                  212992  1\n');
CMD.modinfo = c => { const m = c.a.filter(x => x[0] !== '-')[0]; if (!m) return { e: 'modinfo: ERROR: missing module or filename.\n', code: 1 }; if (!/^(xfs|ext4|virtio_net|dm_mod|fuse|nfs|vfat|loop|sunrpc|br_netfilter|overlay)$/.test(m)) return { e: `modinfo: ERROR: Module ${m} not found.\n`, code: 1 }; c.out(`filename:       /lib/modules/${KVER}/kernel/fs/${m}/${m}.ko.xz\nlicense:        GPL\ndescription:    ${m} kernel module\nrhelversion:    10.0\nsrcversion:     ${rhex(24).toUpperCase()}\nname:           ${m}\nvermagic:       ${KVER} SMP preempt mod_unload modversions\n`); };
CMD.modprobe = c => { rootMsg(c, 'modprobe: ERROR: could not insert module: Operation not permitted'); const m = c.a.filter(x => x[0] !== '-')[0]; if (!m) return { e: 'modprobe: ERROR: missing parameters. See -h.\n', code: 1 }; if (c.a.includes('-r')) return 0; if (!/^(xfs|ext4|vfat|loop|nfs|br_netfilter|overlay|fuse|dm_mod|bonding|8021q|team)$/.test(m)) return { e: `modprobe: FATAL: Module ${m} not found in directory /lib/modules/${KVER}\n`, code: 1 }; return 0; };
CMD.insmod = c => { rootMsg(c, 'insmod: ERROR: could not insert module: Operation not permitted'); return 0; }; CMD.rmmod = c => { rootMsg(c, 'rmmod: ERROR: ../libkmod/libkmod-module.c:799 kmod_module_remove_module() could not remove module: Operation not permitted'); return 0; }; CMD.depmod = c => { rootMsg(c, 'depmod: ERROR: could not open directory: Permission denied'); return 0; };
CMD.ethtool = c => { const d = c.a.filter(x => x[0] !== '-')[0]; if (!d) return { e: 'ethtool: bad command line argument(s)\nFor more information run ethtool -h\n', code: 1 }; if (d !== 'enp1s0' && d !== 'lo') return { e: `netlink error: no device matches name (offset 24)\nnetlink error: No such device\n`, code: 1 }; if (c.a.includes('-i')) return c.out('driver: virtio_net\nversion: 1.0.0\nfirmware-version: \nbus-info: 0000:01:00.0\nsupports-statistics: yes\n'); c.out(`Settings for ${d}:\n\tSupported ports: [  ]\n\tSupported link modes:   Not reported\n\tSpeed: Unknown!\n\tDuplex: Unknown! (255)\n\tAuto-negotiation: off\n\tPort: Other\n\tTransceiver: internal\n\tLink detected: ${d === 'lo' || c.s.nm.active.enp1s0 ? 'yes' : 'no'}\n`); };
CMD.hwclock = c => { if (c.env.user !== 'root') return { e: 'hwclock: Cannot access the Hardware Clock via any known method.\nhwclock: Use the --verbose option to see the details of our search for an access method.\n', code: 1 }; if (c.a.some(x => /^(-w|--systohc|-s|--hctosys)$/.test(x))) return 0; c.line(new Date(c.s.clock * 1000 + 8 * 3600e3).toISOString().replace('T', ' ').slice(0, 19) + '.512341+08:00'); };
CMD.cal = c => { const d = new Date(c.s.clock * 1000 + 8 * 3600e3); const y = d.getUTCFullYear(), m = d.getUTCMonth(); const names = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']; const first = new Date(Date.UTC(y, m, 1)).getUTCDay(); const days = new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); const head = `${names[m]} ${y}`; let out = ' '.repeat(Math.floor((20 - head.length) / 2)) + head + '\nSu Mo Tu We Th Fr Sa\n'; let line = '   '.repeat(first); for (let i = 1; i <= days; i++) { line += String(i).padStart(2) + ' '; if ((first + i) % 7 === 0) { out += line.trimEnd() + '\n'; line = ''; } } if (line) out += line.trimEnd() + '\n'; c.out(out); };
CMD.lastb = c => { if (c.env.user !== 'root') return { e: 'lastb: cannot open /var/log/btmp: Permission denied\n', code: 1 }; c.out('\nbtmp begins Wed Dec  2 08:58:00 2026\n'); };
CMD.tput = c => { const k = c.a[0]; const v = { cols: '120', lines: '32', colors: '256', bold: '\x1b[1m', sgr0: '\x1b[m', clear: '' }[k]; if (v == null) return { e: `tput: unknown terminfo capability '${k}'\n`, code: 4 }; c.out(/^\d+$/.test(v) ? v + '\n' : ''); };
CMD.reset = c => ({ clear: true });

// ---------- network diagnostics ----------
function hopsTo(c, h) { const s = c.s; const ip = resolveHost(s, h); if (!ip) return { err: `${h}: Name or service not known` }; if (!s.nm.active.enp1s0 && !/^127\./.test(ip)) return { err: 'connect: Network is unreachable' }; const local = /^127\./.test(ip) || activeIPs(s).includes(ip) || /^172\.25\.250\./.test(ip); return { ip, hops: local ? [[ip, h]] : [['172.25.250.254', '_gateway'], ['172.25.254.254', ip === '172.25.254.254' ? h : 'classroom.example.com']].concat(ip === '172.25.254.254' ? [] : [[ip, h]]) }; }
CMD.tracepath = c => { const h = c.a.filter(x => x[0] !== '-')[0]; if (!h) return { e: 'Usage\n  tracepath [options] <destination>\n', code: 2 }; const r = hopsTo(c, h); if (r.err) return { e: `tracepath: ${r.err}\n`, code: 1 }; c.out(' 1?: [LOCALHOST]                      pmtu 1500\n' + r.hops.map(([ip, n], i) => ` ${i + 1}:  ${n.padEnd(34)}${(0.3 + i * 0.41).toFixed(3)}ms ${i === r.hops.length - 1 ? 'reached' : ''}`).join('\n') + `\n     Resume: pmtu 1500 hops ${r.hops.length} back ${r.hops.length}\n`); };
CMD.traceroute = c => { const h = c.a.filter(x => x[0] !== '-')[0]; if (!h) return { e: 'Usage:\n  traceroute [ -46dFITnreAUDV ] host [ packetlen ]\n', code: 1 }; const r = hopsTo(c, h); if (r.err) return { e: `${h}: ${r.err}\nCannot handle "host" cmdline arg \`${h}' on position 1 (argc 1)\n`, code: 2 }; c.out(`traceroute to ${h} (${r.ip}), 30 hops max, 60 byte packets\n` + r.hops.map(([ip, n], i) => ` ${i + 1}  ${n} (${ip})  ${(0.3 + i * 0.4).toFixed(3)} ms  ${(0.31 + i * 0.4).toFixed(3)} ms  ${(0.33 + i * 0.4).toFixed(3)} ms`).join('\n') + '\n'); };
CMD.mtr = c => { const h = c.a.filter(x => x[0] !== '-')[0]; if (!h) return { e: 'mtr: No destination specified\n', code: 1 }; const r = hopsTo(c, h); if (r.err) return { e: `mtr: Failed to resolve host: ${h}: ${r.err}\n`, code: 1 }; c.out(`Start: 2026-12-02T09:12:00+0800\nHOST: ${shortHost(c.s).padEnd(26)}Loss%   Snt   Last   Avg  Best  Wrst StDev\n` + r.hops.map(([ip, n], i) => `  ${i + 1}.|-- ${n.padEnd(26)}0.0%    10    0.${4 + i}   0.${4 + i}   0.${3 + i}   0.${6 + i}   0.1`).join('\n') + '\n(report mode shown — the interactive display is not simulated)\n'); };
CMD.ping6 = c => { const h = c.a.filter(x => x[0] !== '-' && !/^\d+$/.test(x)).pop(); if (!h) return { e: 'ping: usage error: Destination address required\n', code: 1 }; const v6 = (c.s.nm.active.enp1s0 && c.s.nm.active.enp1s0.ipv6.addresses || '').split(/,\s*/).filter(Boolean).map(x => x.split('/')[0]); if (h !== '::1' && h !== 'localhost' && !v6.includes(h)) return { e: 'ping: connect: Network is unreachable\n', code: 2 }; c.out(`PING ${h} (${h === 'localhost' ? '::1' : h}) 56 data bytes\n` + [1, 2, 3].map(i => `64 bytes from ${h === 'localhost' ? '::1' : h}: icmp_seq=${i} ttl=64 time=0.0${40 + i} ms`).join('\n') + `\n\n--- ${h} ping statistics ---\n3 packets transmitted, 3 received, 0% packet loss, time 2042ms\n`); };
CMD.nc = c => { const s = c.s; const { o, rest } = getopt(c.a, 'zvlunw:4k'); if (o.l) return { o: '(Ncat listening is not simulated — use ss -tlnp to inspect listening ports)\n', code: 1 }; const [h, port] = rest; if (!h || !port) return { e: 'Ncat: You must specify a host to connect to. QUITTING.\n', code: 2 }; const ip = resolveHost(s, h); if (!ip) return { e: `Ncat: Could not resolve hostname "${h}": Name or service not known. QUITTING.\n`, code: 2 }; const local = isLocalHost(s, h) || isLocalHost(s, ip); const open = local ? (+port === 22 || (s.svc.httpd && s.svc.httpd.act && httpdPorts(s).includes(+port)) || (+port === 9090 && s.svc['cockpit.socket'] && s.svc['cockpit.socket'].act) || +port === 323) : ['172.25.254.254', '172.25.250.220'].includes(ip) && [22, 80, 111, 2049].includes(+port); if (!open) return { e: `${o.v ? 'Ncat: Version 7.92 ( https://nmap.org/ncat )\n' : ''}Ncat: Connection refused.\n`, code: 1 }; return { e: o.v ? `Ncat: Version 7.92 ( https://nmap.org/ncat )\nNcat: Connected to ${ip}:${port}.\n${o.z ? 'Ncat: 0 bytes sent, 0 bytes received in 0.01 seconds.\n' : ''}` : '', o: o.z ? '' : +port === 22 ? 'SSH-2.0-OpenSSH_9.9\n' : '', code: 0 }; };
CMD.ncat = CMD.nc;
CMD['ssh-keyscan'] = c => { const h = c.a.filter(x => x[0] !== '-' && !/^(rsa|ecdsa|ed25519)$/.test(x)).pop(); if (!h || !resolveHost(c.s, h)) return { e: h ? `getaddrinfo ${h}: Name or service not known\n` : 'usage: ssh-keyscan [-46cDHv] [-f file] [-p port] [-T timeout] [-t type] [host | addrlist namelist]\n', code: 1 }; c.err(`# ${h}:22 SSH-2.0-OpenSSH_9.9\n`); c.line(`${h} ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI${btoa(h).replace(/=/g, '').padEnd(43, 'Q').slice(0, 43)}`); };
CMD['ssh-agent'] = c => { const sock = `/tmp/ssh-${rhex(6)}/agent.${3100 + c.s.hist.length}`; c.env.vars.SSH_AUTH_SOCK = sock; c.out(`SSH_AUTH_SOCK=${sock}; export SSH_AUTH_SOCK;\nSSH_AGENT_PID=${3101 + c.s.hist.length}; export SSH_AGENT_PID;\necho Agent pid ${3101 + c.s.hist.length};\n`); };
CMD['ssh-add'] = c => { if (!c.env.vars.SSH_AUTH_SOCK) return { e: 'Could not open a connection to your authentication agent.\n', code: 2 }; if (c.a.includes('-l')) return { o: 'The agent has no identities.\n', code: 1 }; const k = c.a.filter(x => x[0] !== '-')[0] || ['id_ed25519', 'id_rsa', 'id_ecdsa'].map(f => c.env.home + '/.ssh/' + f).find(f => get(c.s, f)); if (!k || !get(c.s, P(c, k))) return { e: k ? `${k}: No such file or directory\n` : '', code: 1 }; c.err(`Identity added: ${P(c, k)} (${c.env.user}@${shortHost(c.s)})\n`); };

// ---------- processes / job control ----------
CMD.pstree = c => { const l = c.s.procs.filter(p => p.pid !== 1); const names = {}; for (const p of l) { const n = basename(p.cmd.split(' ')[0]).replace(/[:\[\]]/g, ''); names[n] = (names[n] || 0) + 1; } const keys = Object.keys(names).sort(); c.out('systemd─┬─' + keys.map((k, i) => (i ? '        ' + (i === keys.length - 1 ? '└─' : '├─') : '') + (names[k] > 1 ? `${names[k]}*[${k}]` : k)).join('\n') + '\n'); };
CMD.jobs = c => 0;
CMD.fg = c => ({ e: `bash: fg: ${c.a[0] || 'current'}: no such job\n`, code: 1 }); CMD.bg = c => ({ e: `bash: bg: ${c.a[0] || 'current'}: no such job\n`, code: 1 }); CMD.disown = c => ({ e: `bash: disown: ${c.a[0] || 'current'}: no such job\n`, code: 1 });
CMD.nohup = c => { if (!c.a.length) return { e: "nohup: missing operand\nTry 'nohup --help' for more information.\n", code: 125 }; const r = subRun(c, c.a); writeFile(c.s, c.env, P(c, 'nohup.out'), (r.o || ''), true); return { o: '', e: "nohup: ignoring input and appending output to 'nohup.out'\n" + (r.e || ''), code: r.code }; };
CMD.timeout = c => { const a = c.a.filter((x, i) => !(x[0] === '-' && i < 2)); if (a.length < 2) return { e: "timeout: missing operand\nTry 'timeout --help' for more information.\n", code: 125 }; return subRun(c, a.slice(1)); };
CMD.time = c => { if (!c.a.length) return { e: '\nreal\t0m0.000s\nuser\t0m0.000s\nsys\t0m0.000s\n' }; const r = subRun(c, c.a); return Object.assign({}, r, { e: (r.e || '') + `\nreal\t0m0.0${10 + (c.s.hist.length % 80)}s\nuser\t0m0.001s\nsys\t0m0.004s\n` }); };
CMD.watch = c => { const a = []; for (let i = 0; i < c.a.length; i++) { if (/^-(n|d|-interval)$/.test(c.a[i])) { if (c.a[i] !== '-d') i++; continue; } if (/^-[a-z]$/.test(c.a[i]) && !a.length) continue; a.push(c.a[i]); } if (!a.length) return { e: 'Usage:\n watch [options] command\n', code: 1 }; const line = a.join(' '); const io = { out: [], heredocs: [] }; execText(c.s, c.env, line, io); return { o: `Every 2.0s: ${line}${' '.repeat(Math.max(2, 50 - line.length))}${shortHost(c.s)}: Wed Dec  2 09:12:00 2026\n\n` + io.out.map(x => x.s).join('') + '\n(watch shows a single refresh here — press ↑ Enter to refresh)\n' }; };
CMD.ionice = c => { const { o, rest } = getopt(c.a, 'c:n:p:t'); if (rest.length) return subRun(c, rest); c.line(o.c === '3' ? 'idle' : `${o.c === '1' ? 'realtime' : 'best-effort'}: prio ${o.n || 4}`); };
CMD.taskset = c => { if (c.a[0] === '-p' || c.a[0] === '-cp') { const pid = c.a[c.a.length - 1]; if (!c.s.procs.some(p => String(p.pid) === pid)) return { e: `taskset: failed to get pid ${pid}'s affinity: No such process\n`, code: 1 }; return c.line(c.a[0] === '-cp' ? `pid ${pid}'s current affinity list: 0,1` : `pid ${pid}'s current affinity mask: 3`); } const a = c.a.filter(x => x[0] !== '-'); return subRun(c, a.slice(1)); };
CMD.chrt = c => { if (c.a.includes('-p')) { const pid = c.a[c.a.length - 1]; return c.out(`pid ${pid}'s current scheduling policy: SCHED_OTHER\npid ${pid}'s current scheduling priority: 0\n`); } if (c.a.includes('-m')) return c.out('SCHED_OTHER min/max priority\t: 0/0\nSCHED_FIFO min/max priority\t: 1/99\nSCHED_RR min/max priority\t: 1/99\nSCHED_BATCH min/max priority\t: 0/0\nSCHED_IDLE min/max priority\t: 0/0\nSCHED_DEADLINE min/max priority\t: 0/0\n'); const a = c.a.filter(x => x[0] !== '-'); return subRun(c, a.slice(1)); };
CMD.lsns = c => c.out('        NS TYPE   NPROCS PID USER   COMMAND\n4026531834 time      ' + String(c.s.procs.length).padStart(3) + '   1 root   /usr/lib/systemd/systemd --switched-root --system\n4026531835 cgroup    ' + String(c.s.procs.length).padStart(3) + '   1 root   /usr/lib/systemd/systemd --switched-root --system\n4026531836 pid       ' + String(c.s.procs.length).padStart(3) + '   1 root   /usr/lib/systemd/systemd --switched-root --system\n4026531840 net       ' + String(c.s.procs.length).padStart(3) + '   1 root   /usr/lib/systemd/systemd --switched-root --system\n4026531841 mnt       ' + String(c.s.procs.length - 3).padStart(3) + '   1 root   /usr/lib/systemd/systemd --switched-root --system\n');
CMD.lsof = c => { const s = c.s; const { o, rest } = getopt(c.a, 'nPiu:p:c:t', {}); let l = s.procs.map(p => ({ cmd: basename(p.cmd.split(' ')[0]).slice(0, 9), pid: p.pid, user: p.user || 'root' })); if (o.i) { const L = [['sshd', 950, 'root', 'TCP *:ssh (LISTEN)'], ['chronyd', 812, 'chrony', 'UDP localhost:323']]; if (s.svc.httpd && s.svc.httpd.act) for (const p of httpdPorts(s)) L.push(['httpd', 2210, 'root', `TCP *:${p} (LISTEN)`]); return c.out('COMMAND  PID   USER   FD   TYPE DEVICE SIZE/OFF NODE NAME\n' + L.map(([n, p, u, x]) => `${n.padEnd(8)} ${String(p).padEnd(5)} ${u.padEnd(6)} 3u   IPv4  ${20000 + p}      0t0  ${x.startsWith('TCP') ? 'TCP' : 'UDP'} ${x.slice(4)}`).join('\n') + '\n'); } if (o.u) l = l.filter(p => p.user === o.u); if (o.p) l = l.filter(p => String(p.pid) === String(o.p)); if (o.c) l = l.filter(p => p.cmd.startsWith(o.c)); const f = rest[0] ? P(c, rest[0]) : null; if (f) { const m = s.mounts.find(x => x.mp === f); if (!m && !get(s, f)) return { e: `lsof: status error on ${rest[0]}: No such file or directory\n`, code: 1 }; const users = (s.procs.filter(p => p.cwd && (p.cwd === f || p.cwd.startsWith(f + '/')))); if (!users.length) return 1; l = users.map(p => ({ cmd: basename(p.cmd.split(' ')[0]), pid: p.pid, user: p.user || 'root' })); } if (o.t) return c.out(l.map(p => p.pid).join('\n') + '\n'); c.out('COMMAND     PID USER   FD   TYPE DEVICE SIZE/OFF   NODE NAME\n' + l.slice(0, 40).map(p => `${p.cmd.padEnd(9)} ${String(p.pid).padStart(5)} ${p.user.padEnd(6)} cwd    DIR  253,0      224    128 ${f || '/'}`).join('\n') + '\n'); };
CMD.fuser = c => { const s = c.s; const { o, rest } = getopt(c.a, 'mkvuci', {}); const f = rest[0]; if (!f) return { e: 'No process specification given\n', code: 1 }; const p = P(c, f); if (!get(s, p) && !blockExists(s, p)) return { e: `${f}: No such file or directory\n`, code: 1 }; const mp = (s.mounts.find(m => m.src === p || m.mp === p) || {}).mp || p; const hit = s.procs.filter(x => x.cwd && (x.cwd === mp || x.cwd.startsWith(mp + '/'))); if (o.k && hit.length) { if (c.env.user !== 'root') return { e: 'Could not kill process: Operation not permitted\n', code: 1 }; s.procs = s.procs.filter(x => !hit.includes(x)); } if (!hit.length) return 1; c.err(`${f}: `); c.out(hit.map(x => ' ' + x.pid + 'c').join('') + '\n'); };
CMD.pidstat = c => c.out(`Linux ${KVER} (${curHostname(c.s)}) \t12/02/2026 \t_x86_64_\t(2 CPU)\n\n09:12:00 AM   UID       PID    %usr %system  %guest   %wait    %CPU   CPU  Command\n` + c.s.procs.filter(p => p.cpu).map(p => `09:12:00 AM     0  ${String(p.pid).padStart(8)}  ${p.cpu.toFixed(2).padStart(6)}    0.10    0.00    0.00  ${p.cpu.toFixed(2).padStart(6)}     1  ${basename(p.cmd.split(' ')[0])}`).join('\n') + '\n');
CMD.iostat = c => c.out(`Linux ${KVER} (${curHostname(c.s)}) \t12/02/2026 \t_x86_64_\t(2 CPU)\n\navg-cpu:  %user   %nice %system %iowait  %steal   %idle\n           0.84    0.01    0.62    0.05    0.02   98.46\n\nDevice             tps    kB_read/s    kB_wrtn/s    kB_dscd/s    kB_read    kB_wrtn    kB_dscd\n` + Object.keys(c.s.disks).map(d => `${basename(d).padEnd(14)}${(d === '/dev/vda' ? 4.12 : 0.05).toFixed(2).padStart(7)}       ${d === '/dev/vda' ? ' 98.31' : '  0.42'}        ${d === '/dev/vda' ? ' 41.07' : '  0.00'}         0.00     ${d === '/dev/vda' ? '287112' : '  1204'}     ${d === '/dev/vda' ? '119880' : '     0'}          0`).join('\n') + '\n');
CMD.sar = c => { if (!c.s.svc.sysstat || !c.s.svc.sysstat.act) { if (c.a.filter(x => /^\d+$/.test(x)).length < 1) return { e: 'Cannot open /var/log/sa/sa02: No such file or directory\nPlease check if data collecting is enabled\n', code: 2 }; } c.out(`Linux ${KVER} (${curHostname(c.s)}) \t12/02/2026 \t_x86_64_\t(2 CPU)\n\n09:10:01 AM     CPU     %user     %nice   %system   %iowait    %steal     %idle\n09:12:00 AM     all      0.81      0.00      0.55      0.04      0.01     98.59\nAverage:        all      0.81      0.00      0.55      0.04      0.01     98.59\n`); };
CMD.mpstat = c => c.out(`Linux ${KVER} (${curHostname(c.s)}) \t12/02/2026 \t_x86_64_\t(2 CPU)\n\n09:12:00 AM  CPU    %usr   %nice    %sys %iowait    %irq   %soft  %steal  %guest  %gnice   %idle\n09:12:00 AM  all    0.82    0.01    0.48    0.05    0.09    0.04    0.02    0.00    0.00   98.49\n`);
CMD.ldd = c => { const f = c.a.filter(x => x[0] !== '-')[0]; if (!f) return { e: 'ldd: missing file arguments\n', code: 1 }; const p = f.includes('/') ? P(c, f) : null; if (p && !get(c.s, p)) return { e: `ldd: ${f}: No such file or directory\n`, code: 1 }; c.out(`\tlinux-vdso.so.1 (0x00007ffd1c3f2000)\n\tlibselinux.so.1 => /lib64/libselinux.so.1 (0x00007f3a1c2a0000)\n\tlibc.so.6 => /lib64/libc.so.6 (0x00007f3a1c000000)\n\tlibpcre2-8.so.0 => /lib64/libpcre2-8.so.0 (0x00007f3a1bf60000)\n\t/lib64/ld-linux-x86-64.so.2 (0x00007f3a1c2f0000)\n`); };
CMD.strace = c => { const a = c.a.filter((x, i, A) => !(x[0] === '-' || /^-[oepu]$/.test(A[i - 1] || ''))); if (!a.length) return { e: 'strace: must have PROG [ARGS] or -p PID\n', code: 1 }; const r = subRun(c, a); return Object.assign({}, r, { e: `execve("/usr/bin/${a[0]}", [${a.map(x => JSON.stringify(x)).join(', ')}], 0x7ffd4e1c0a88 /* 24 vars */) = 0\nbrk(NULL)                               = 0x55d3c0a4e000\nopenat(AT_FDCWD, "/etc/ld.so.cache", O_RDONLY|O_CLOEXEC) = 3\n...\n` + (r.e || '') + `exit_group(${r.code || 0})                           = ?\n+++ exited with ${r.code || 0} +++\n` }); };

// ---------- shell builtins ----------
CMD.alias = c => { if (!c.env.aliases) c.env.aliases = {}; const A = c.env.aliases; const all = () => { const m = {}; for (const k in ALIASES) if (!/\s|^__/.test(k) && !/^__/.test(ALIASES[k][0]) && !(c.env.unalias || []).includes(k)) m[k] = ALIASES[k].join(' '); return Object.assign(m, A); }; if (!c.a.length || c.a[0] === '-p') { const m = all(); for (const k of Object.keys(m).sort()) c.line(`alias ${k}='${m[k]}'`); return 0; } let code = 0; for (const a of c.a) { const q = a.indexOf('='); if (q > 0) { A[a.slice(0, q)] = a.slice(q + 1); c.env.unalias = (c.env.unalias || []).filter(x => x !== a.slice(0, q)); } else { const m = all(); if (m[a] != null) c.line(`alias ${a}='${m[a]}'`); else { c.err(`bash: alias: ${a}: not found\n`); code = 1; } } } return code; };
CMD.unalias = c => { if (c.a[0] === '-a') { c.env.aliases = {}; c.env.unalias = Object.keys(ALIASES); return 0; } let code = 0; for (const a of c.a) { const had = (c.env.aliases && c.env.aliases[a] != null) || (ALIASES[a] && !(c.env.unalias || []).includes(a)); if (!had) { c.err(`bash: unalias: ${a}: not found\n`); code = 1; continue; } if (c.env.aliases) delete c.env.aliases[a]; c.env.unalias = (c.env.unalias || []).concat(a); } return code; };
const SET_OPTS = ['allexport', 'braceexpand', 'emacs', 'errexit', 'errtrace', 'functrace', 'hashall', 'histexpand', 'history', 'ignoreeof', 'interactive-comments', 'keyword', 'monitor', 'noclobber', 'noexec', 'noglob', 'nolog', 'notify', 'nounset', 'onecmd', 'physical', 'pipefail', 'posix', 'privileged', 'verbose', 'vi', 'xtrace'];
CMD.set = c => { const e = c.env; if (!e.setopts) e.setopts = { braceexpand: 1, emacs: 1, hashall: 1, histexpand: 1, history: 1, 'interactive-comments': 1, monitor: 1 }; if (!c.a.length) { const v = Object.assign({ BASH: '/bin/bash', HOME: e.home, HOSTNAME: curHostname(c.s), PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin', PWD: e.cwd, SHELL: '/bin/bash', USER: e.user, UID: String((c.s.users[e.user] || {}).uid || 0) }, e.vars); for (const k of Object.keys(v).sort()) c.line(`${k}=${/[\s'"$]/.test(v[k]) ? "'" + v[k] + "'" : v[k]}`); return 0; } const map = { e: 'errexit', u: 'nounset', x: 'xtrace', v: 'verbose', f: 'noglob', C: 'noclobber', m: 'monitor', a: 'allexport', n: 'noexec' }; for (let i = 0; i < c.a.length; i++) { const a = c.a[i]; if (a === '--') { e.args = c.a.slice(i + 1); return 0; } if (a === '-o' || a === '+o') { const n = c.a[++i]; if (!n) { for (const k of SET_OPTS) c.line(a === '-o' ? `${k.padEnd(15)}\t${e.setopts[k] ? 'on' : 'off'}` : `set ${e.setopts[k] ? '-' : '+'}o ${k}`); continue; } if (!SET_OPTS.includes(n)) return { e: `bash: set: ${n}: invalid option name\n`, code: 1 }; e.setopts[n] = a === '-o' ? 1 : 0; continue; } if (/^[-+]\w+$/.test(a)) { for (const ch of a.slice(1)) { if (!map[ch]) return { e: `bash: set: ${a[0]}${ch}: invalid option\nset: usage: set [-abefhkmnptuvxBCEHPT] [-o option-name] [--] [-] [arg ...]\n`, code: 2 }; e.setopts[map[ch]] = a[0] === '-' ? 1 : 0; } continue; } e.args = c.a.slice(i); return 0; } return 0; };
CMD.shopt = c => { const O = ['autocd', 'cdspell', 'checkwinsize', 'cmdhist', 'dotglob', 'expand_aliases', 'extglob', 'globstar', 'histappend', 'nocaseglob', 'nullglob']; const on = c.env.shopt || (c.env.shopt = { checkwinsize: 1, cmdhist: 1, expand_aliases: 1, extglob: 1, histappend: 1 }); const { o, rest } = getopt(c.a, 'supq'); if (o.s || o.u) { for (const n of rest) { if (!O.includes(n)) return { e: `bash: shopt: ${n}: invalid shell option name\n`, code: 1 }; on[n] = o.s ? 1 : 0; } return 0; } for (const n of rest.length ? rest : O) c.line(`${n.padEnd(15)}\t${on[n] ? 'on' : 'off'}`); };
CMD.ulimit = c => { const L = { c: ['core file size', 'blocks', '0'], d: ['data seg size', 'kbytes', 'unlimited'], f: ['file size', 'blocks', 'unlimited'], i: ['pending signals', '', '14641'], l: ['max locked memory', 'kbytes', '8192'], m: ['max memory size', 'kbytes', 'unlimited'], n: ['open files', '', '1024'], p: ['pipe size', '512 bytes', '8'], s: ['stack size', 'kbytes', '8192'], t: ['cpu time', 'seconds', 'unlimited'], u: ['max user processes', '', '14641'], v: ['virtual memory', 'kbytes', 'unlimited'] }; const fl = c.a.filter(x => x[0] === '-').join('').replace(/[-SH]/g, ''); const val = c.a.find(x => x[0] !== '-'); if (fl.includes('a')) { for (const k in L) c.line(`${(L[k][0] + ' ' + (L[k][1] ? '(' + L[k][1] + ', -' + k + ')' : '(-' + k + ')')).padEnd(37)}${(c.env.ulim || {})[k] || L[k][2]}`); return 0; } const k = fl[0] || 'f'; if (val) { c.env.ulim = Object.assign(c.env.ulim || {}, { [k]: val }); return 0; } c.line((c.env.ulim || {})[k] || L[k][2]); };
CMD.let = c => { let v = '0'; for (const ex of c.a) { const m = ex.match(/^([A-Za-z_]\w*)\s*([-+*/%]?=)\s*(.+)$/); if (m) { const cur = m[2] === '=' ? null : (c.env.vars[m[1]] || '0'); v = arith(c.env, cur == null ? m[3] : `${cur} ${m[2][0]} (${m[3]})`); c.env.vars[m[1]] = v; } else { const inc = ex.match(/^([A-Za-z_]\w*)(\+\+|--)$/); if (inc) { const n = parseInt(c.env.vars[inc[1]] || '0', 10) + (inc[2] === '++' ? 1 : -1); c.env.vars[inc[1]] = String(n); v = String(n); } else v = arith(c.env, ex); } } return v === '0' ? 1 : 0; };
CMD.expr = c => { const a = c.a; if (a[0] === 'length') return c.line(String((a[1] || '').length)); if (a[0] === 'substr') return c.line((a[1] || '').substr(+a[2] - 1, +a[3])); if (a.length === 1) return c.line(a[0]); if (a.length !== 3) return { e: 'expr: syntax error: unexpected argument\n', code: 2 }; const [x, op, y] = a; const nx = Number(x), ny = Number(y); const num = !isNaN(nx) && !isNaN(ny); let r; switch (op) { case '+': case '-': case '*': case '/': case '%': if (!num) return { e: 'expr: non-integer argument\n', code: 2 }; if ((op === '/' || op === '%') && ny === 0) return { e: 'expr: division by zero\n', code: 2 }; r = op === '+' ? nx + ny : op === '-' ? nx - ny : op === '*' ? nx * ny : op === '/' ? Math.trunc(nx / ny) : nx % ny; break; case '=': case '==': r = +(x === y); break; case '!=': r = +(x !== y); break; case '<': r = +(num ? nx < ny : x < y); break; case '>': r = +(num ? nx > ny : x > y); break; case '<=': r = +(num ? nx <= ny : x <= y); break; case '>=': r = +(num ? nx >= ny : x >= y); break; case ':': { const m = x.match(new RegExp('^(?:' + y.replace(/\\\(/g, '(').replace(/\\\)/g, ')') + ')')); r = m ? (m[1] != null ? m[1] : m[0].length) : 0; break; } default: return { e: 'expr: syntax error\n', code: 2 }; } c.line(String(r)); return r === 0 || r === '' ? 1 : 0; };
CMD.bc = c => { let scale = 0; const out = []; const vars = {}; for (let l of (c.a.filter(x => x[0] !== '-').length ? c.a.filter(x => x[0] !== '-').map(f => readFile(c.s, P(c, f), c.env)).join('\n') : c.in || '').split(/[\n;]/)) { l = l.trim(); if (!l || l === 'quit') continue; const sm = l.match(/^scale\s*=\s*(\d+)$/); if (sm) { scale = +sm[1]; continue; } const am = l.match(/^([a-z]\w*)\s*=\s*(.+)$/); const ex = (am ? am[2] : l).replace(/\b([a-z]\w*)\b/g, (m, v) => v === 'scale' ? scale : (vars[v] != null ? vars[v] : 0)).replace(/\^/g, '**'); if (!/^[\d\s+\-*/%().]*$/.test(ex)) { out.push('(standard_in) 1: syntax error'); continue; } let v; try { v = Function('"use strict";return (' + ex + ')')(); } catch (e) { out.push('(standard_in) 1: syntax error'); continue; } if (!isFinite(v)) { out.push('Runtime error (func=(main), adr=5): Divide by zero'); continue; } v = scale ? (Math.trunc(v * 10 ** scale) / 10 ** scale).toFixed(scale).replace(/^(-?)0\./, '$1.') : String(Math.trunc(v)); if (am) vars[am[1]] = v; else out.push(v); } if (out.length) c.out(out.join('\n') + '\n'); };
CMD.eval = c => { const io = { out: [], heredocs: [] }; const r = execText(c.s, c.env, c.a.join(' '), io); return { o: io.out.filter(x => x.t === 'o').map(x => x.s).join(''), e: io.out.filter(x => x.t === 'e').map(x => x.s).join(''), code: r.code || 0 }; };
CMD.exec = c => c.a.length ? subRun(c, c.a) : 0;
CMD.builtin = c => subRun(c, c.a); CMD.command = CMD.command || (c => { const a = c.a.filter(x => !/^-[pvV]$/.test(x)); if (c.a.includes('-v')) return CMD.which(Object.assign(c, { a })); return subRun(c, a); });
CMD.hash = c => { if (c.a[0] === '-r') return 0; c.line('hash: hash table empty'); };
CMD.logout = c => CMD.exit(c);
CMD.trap = c => { if (!c.a.length || c.a[0] === '-p') { for (const [k, v] of Object.entries(c.env.traps || {})) c.line(`trap -- '${v}' ${k}`); return 0; } if (c.a[0] === '-l') return c.line(' 1) SIGHUP\t 2) SIGINT\t 3) SIGQUIT\t 9) SIGKILL\t15) SIGTERM'); c.env.traps = c.env.traps || {}; for (const sig of c.a.slice(1)) c.env.traps[sig] = c.a[0]; };
CMD.readonly = c => { for (const a of c.a.filter(x => x[0] !== '-')) { const q = a.indexOf('='); if (q > 0) c.env.vars[a.slice(0, q)] = a.slice(q + 1); } };
CMD.pushd = c => { const e = c.env; e.dstack = e.dstack || []; const t = c.a[0]; if (!t) { if (!e.dstack.length) return { e: 'bash: pushd: no other directory\n', code: 1 }; const top = e.dstack.shift(); e.dstack.unshift(e.cwd); const r = subRun(c, ['cd', top]); if (r.code) return r; } else { const old = e.cwd; const r = subRun(c, ['cd', t]); if (r.code) return r; e.dstack.unshift(old); } c.line([e.cwd].concat(e.dstack).map(d => d.replace(new RegExp('^' + e.home.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?=/|$)'), '~')).join(' ')); };
CMD.popd = c => { const e = c.env; if (!e.dstack || !e.dstack.length) return { e: 'bash: popd: directory stack empty\n', code: 1 }; const d = e.dstack.shift(); const r = subRun(c, ['cd', d]); if (r.code) return r; c.line([e.cwd].concat(e.dstack).join(' ')); };
CMD.dirs = c => { const e = c.env; const l = [e.cwd].concat(e.dstack || []); if (c.a.includes('-v')) l.forEach((d, i) => c.line(` ${i}  ${d}`)); else c.line(l.join(' ')); };
CMD.yes = c => { const w = c.a.length ? c.a.join(' ') : 'y'; c.out((w + '\n').repeat(200)); };
CMD.sg = c => { const g = c.a[0]; if (!c.s.groups[g]) return { e: `sg: group '${g}' does not exist\n`, code: 1 }; const cmd = c.a.slice(c.a[1] === '-c' ? 2 : 1).join(' '); if (!cmd) return 0; const io = { out: [], heredocs: [] }; execText(c.s, c.env, cmd, io); return { o: io.out.filter(x => x.t === 'o').map(x => x.s).join(''), e: io.out.filter(x => x.t === 'e').map(x => x.s).join('') }; };

// ---------- text utilities ----------
function utf8(t) { return new TextEncoder().encode(String(t)); }
function sha256(str) { const b = utf8(str); const l = b.length; const n = ((l + 9 + 63) >> 6) << 6; const m = new Uint8Array(n); m.set(b); m[l] = 0x80; const dv = new DataView(m.buffer); dv.setUint32(n - 4, (l * 8) >>> 0); dv.setUint32(n - 8, Math.floor(l * 8 / 2 ** 32)); const primes = []; for (let x = 2; primes.length < 64; x++) if (primes.every(p => x % p)) primes.push(x); const frac = v => Math.floor((v - Math.floor(v)) * 2 ** 32) >>> 0; const K = primes.map(p => frac(Math.cbrt(p))); let H = primes.slice(0, 8).map(p => frac(Math.sqrt(p))); const W = new Uint32Array(64); const r = (x, k) => (x >>> k) | (x << (32 - k)); for (let o = 0; o < n; o += 64) { for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4); for (let i = 16; i < 64; i++) { const x = W[i - 15], y = W[i - 2]; W[i] = (W[i - 16] + (r(x, 7) ^ r(x, 18) ^ (x >>> 3)) + W[i - 7] + (r(y, 17) ^ r(y, 19) ^ (y >>> 10))) >>> 0; } let [a, bb, cc, d, e, f, g, h] = H; for (let i = 0; i < 64; i++) { const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0; const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & bb) ^ (a & cc) ^ (bb & cc))) >>> 0; h = g; g = f; f = e; e = (d + t1) >>> 0; d = cc; cc = bb; bb = a; a = (t1 + t2) >>> 0; } H = [a, bb, cc, d, e, f, g, h].map((v, i) => (v + H[i]) >>> 0); } return H.map(v => v.toString(16).padStart(8, '0')).join(''); }
function sha1(str) { const b = utf8(str); const l = b.length; const n = ((l + 9 + 63) >> 6) << 6; const m = new Uint8Array(n); m.set(b); m[l] = 0x80; const dv = new DataView(m.buffer); dv.setUint32(n - 4, (l * 8) >>> 0); dv.setUint32(n - 8, Math.floor(l * 8 / 2 ** 32)); let H = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0]; const W = new Uint32Array(80); const rl = (x, k) => (x << k) | (x >>> (32 - k)); for (let o = 0; o < n; o += 64) { for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4); for (let i = 16; i < 80; i++) W[i] = rl(W[i - 3] ^ W[i - 8] ^ W[i - 14] ^ W[i - 16], 1); let [a, bb, cc, d, e] = H; for (let i = 0; i < 80; i++) { const f = i < 20 ? (bb & cc) | (~bb & d) : i < 40 ? bb ^ cc ^ d : i < 60 ? (bb & cc) | (bb & d) | (cc & d) : bb ^ cc ^ d; const k = i < 20 ? 0x5A827999 : i < 40 ? 0x6ED9EBA1 : i < 60 ? 0x8F1BBCDC : 0xCA62C1D6; const t = (rl(a, 5) + f + e + k + W[i]) >>> 0; e = d; d = cc; cc = rl(bb, 30) >>> 0; bb = a; a = t; } H = [a, bb, cc, d, e].map((v, i) => (v + H[i]) >>> 0); } return H.map(v => v.toString(16).padStart(8, '0')).join(''); }
function md5(str) { const b = utf8(str); const l = b.length; const n = ((l + 9 + 63) >> 6) << 6; const m = new Uint8Array(n); m.set(b); m[l] = 0x80; const dv = new DataView(m.buffer); dv.setUint32(n - 8, (l * 8) >>> 0, true); dv.setUint32(n - 4, Math.floor(l * 8 / 2 ** 32), true); const S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21]; const K = [...Array(64)].map((_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0); let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476; for (let o = 0; o < n; o += 64) { const M = [...Array(16)].map((_, i) => dv.getUint32(o + i * 4, true)); let A = a0, B = b0, C = c0, D = d0; for (let i = 0; i < 64; i++) { let F, g; if (i < 16) { F = (B & C) | (~B & D); g = i; } else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16; } else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16; } else { F = C ^ (B | ~D); g = (7 * i) % 16; } F = (F + A + K[i] + M[g]) >>> 0; A = D; D = C; C = B; const sh = S[(i >> 4) * 4 + (i % 4)]; B = (B + ((F << sh) | (F >>> (32 - sh)))) >>> 0; } a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0; } return [a0, b0, c0, d0].map(v => [0, 1, 2, 3].map(k => ((v >>> (8 * k)) & 255).toString(16).padStart(2, '0')).join('')).join(''); }
API._.hashes = { md5, sha1, sha256 };
function sumCmd(name, fn) {
  return c => {
    const { o, rest } = getopt(c.a, 'cb', { check: 0, quiet: 0, status: 0 }); const files = rest.length ? rest : ['-'];
    if (o.c || o.check) { let bad = 0; for (const f of files) { const t = f === '-' ? c.in || '' : readFile(c.s, P(c, f), c.env); for (const l of linesOf(t)) { const m = l.match(/^([0-9a-f]+)\s+\*?(.+)$/); if (!m) continue; let ok = false; try { ok = fn(readFile(c.s, P(c, m[2]), c.env)) === m[1]; } catch (e) { c.err(`${name}: ${m[2]}: No such file or directory\n`); } if (!ok) bad++; if (!o.status && !(o.quiet && ok)) c.line(`${m[2]}: ${ok ? 'OK' : 'FAILED'}`); } } if (bad && !o.status) c.err(`${name}: WARNING: ${bad} computed checksum${bad > 1 ? 's' : ''} did NOT match\n`); return bad ? 1 : 0; }
    let code = 0; for (const f of files) { try { const t = f === '-' ? c.in || '' : readFile(c.s, P(c, f), c.env); if (f !== '-' && get(c.s, P(c, f)).t === 'd') throw err(`${f}: Is a directory`); c.line(`${fn(t)}  ${f}`); } catch (e) { c.err(`${name}: ${e.message.replace(/^cat: /, '')}\n`); code = 1; } } return code;
  };
}
CMD.md5sum = sumCmd('md5sum', md5); CMD.sha1sum = sumCmd('sha1sum', sha1); CMD.sha256sum = sumCmd('sha256sum', sha256);
CMD.sum = c => { const t = inputText(c, c.a.filter(x => x[0] !== '-')); let s = 0; for (const ch of utf8(t)) { s = (s >> 1) + ((s & 1) << 15); s = (s + ch) & 0xffff; } c.line(`${String(s).padStart(5, '0')} ${String(Math.ceil(utf8(t).length / 1024)).padStart(5)}${c.a[0] && c.a[0][0] !== '-' ? ' ' + c.a[0] : ''}`); };
CMD.cksum = c => { let crc = 0; const b = utf8(inputText(c, c.a)); const step = x => { for (let k = 0; k < 8; k++) x = x & 0x80000000 ? ((x << 1) ^ 0x04C11DB7) >>> 0 : (x << 1) >>> 0; return x; }; for (const ch of b) crc = step((crc ^ (ch << 24)) >>> 0); let len = b.length; while (len) { crc = step((crc ^ ((len & 255) << 24)) >>> 0); len = Math.floor(len / 256); } c.line(`${(~crc) >>> 0} ${b.length}${c.a[0] ? ' ' + c.a[0] : ''}`); };
CMD.base64 = c => { const { o, rest } = getopt(c.a, 'diw:', { decode: 0, wrap: 1 }); const t = inputText(c, rest); if (o.d || o.decode) { try { const bin = atob(t.replace(/\s+/g, '')); c.out(new TextDecoder().decode(Uint8Array.from(bin, ch => ch.charCodeAt(0)))); } catch (e) { return { e: 'base64: invalid input\n', code: 1 }; } return 0; } let enc = ''; const b = utf8(t); for (let i = 0; i < b.length; i += 8192) enc += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); enc = btoa(enc); const w = +(o.w != null ? o.w : o.wrap != null ? o.wrap : 76); c.out((w ? enc.match(new RegExp(`.{1,${w}}`, 'g')) || [''] : [enc]).join('\n') + '\n'); };
CMD.nl = c => { const { o, rest } = getopt(c.a, 'b:w:s:n:v:'); const all = o.b === 'a'; let n = +(o.v || 1); const w = +(o.w || 6); const sep = o.s != null ? o.s : '\t'; c.out(linesOf(inputText(c, rest)).map(l => (all || l.trim()) ? String(n++).padStart(w) + sep + l : ' '.repeat(w) + (sep === '\t' ? '' : '') + l).join('\n') + '\n'); };
CMD.paste = c => { const { o, rest } = getopt(c.a, 'd:s'); const d = (o.d != null ? o.d : '\t').replace(/\\t/g, '\t').replace(/\\n/g, '\n'); const ins = (rest.length ? rest : ['-']).map(f => linesOf(f === '-' ? c.in || '' : readFile(c.s, P(c, f), c.env))); const D = i => d.length ? d[i % d.length] : ''; if (o.s) { c.out(ins.map(l => l.reduce((a, x, i) => i ? a + D(i - 1) + x : x, '')).join('\n') + '\n'); return; } const n = Math.max(0, ...ins.map(l => l.length)); const out = []; for (let i = 0; i < n; i++) out.push(ins.map(l => l[i] || '').reduce((a, x, k) => k ? a + D(k - 1) + x : x, '')); if (out.length) c.out(out.join('\n') + '\n'); };
CMD.comm = c => { const { o, rest } = getopt(c.a, '123'); if (rest.length < 2) return { e: `comm: missing operand${rest.length ? ` after '${rest[0]}'` : ''}\n`, code: 1 }; const A = linesOf(rest[0] === '-' ? c.in || '' : readFile(c.s, P(c, rest[0]), c.env)), B = linesOf(rest[1] === '-' ? c.in || '' : readFile(c.s, P(c, rest[1]), c.env)); let i = 0, j = 0; const out = []; const col = (k, x) => { if (o[k]) return; let pre = ''; for (let q = 1; q < k; q++) if (!o[q]) pre += '\t'; out.push(pre + x); }; while (i < A.length || j < B.length) { if (j >= B.length || (i < A.length && A[i] < B[j])) col(1, A[i++]); else if (i >= A.length || B[j] < A[i]) col(2, B[j++]); else { col(3, A[i]); i++; j++; } } if (out.length) c.out(out.join('\n') + '\n'); };
CMD.column = c => { const { o, rest } = getopt(c.a, 'ts:o:xc:N:'); const l = linesOf(inputText(c, rest)); if (!o.t) { c.out(l.join('  ') + (l.length ? '\n' : '')); return; } const rows = l.filter(x => x.trim()).map(x => o.s ? x.split(new RegExp('[' + o.s.replace(/[\]\\^-]/g, '\\$&') + ']+')) : x.trim().split(/\s+/)); if (o.N) rows.unshift(o.N.split(',')); const w = []; for (const r of rows) r.forEach((x, i) => { w[i] = Math.max(w[i] || 0, x.length); }); const sep = o.o != null ? o.o : '  '; c.out(rows.map(r => r.map((x, i) => i === r.length - 1 ? x : x.padEnd(w[i])).join(sep)).join('\n') + (rows.length ? '\n' : '')); };
CMD.rev = c => { const l = linesOf(inputText(c, c.a)); if (l.length) c.out(l.map(x => [...x].reverse().join('')).join('\n') + '\n'); };
CMD.fold = c => { const { o, rest } = getopt(c.a, 'w:sb'); const w = +(o.w || 80); c.out(linesOf(inputText(c, rest)).map(l => { const out = []; let x = l; while (x.length > w) { let k = w; if (o.s) { const sp = x.lastIndexOf(' ', w - 1); if (sp > 0) k = sp + 1; } out.push(x.slice(0, k)); x = x.slice(k); } out.push(x); return out.join('\n'); }).join('\n') + '\n'); };
CMD.expand = c => { const { o, rest } = getopt(c.a, 't:i'); const t = +(o.t || 8); c.out(linesOf(inputText(c, rest)).map(l => { let out = ''; for (const ch of l) { if (ch === '\t') out += ' '.repeat(t - (out.length % t)); else out += ch; } return out; }).join('\n') + '\n'); };
CMD.unexpand = c => { const t = linesOf(inputText(c, c.a.filter(x => x[0] !== '-'))); c.out(t.map(l => l.replace(/^( {8})+/, m => '\t'.repeat(m.length / 8))).join('\n') + '\n'); };
CMD.join = c => { const { o, rest } = getopt(c.a, 't:1:2:j:i'); if (rest.length < 2) return { e: 'join: missing operand\n', code: 1 }; const d = o.t; const sp = x => d ? x.split(d) : x.trim().split(/\s+/); const f1 = +(o['1'] || o.j || 1) - 1, f2 = +(o['2'] || o.j || 1) - 1; const A = linesOf(readFile(c.s, P(c, rest[0]), c.env)).map(sp), B = linesOf(readFile(c.s, P(c, rest[1]), c.env)).map(sp); const out = []; for (const a of A) for (const b of B) if (a[f1] === b[f2]) out.push([a[f1]].concat(a.filter((_, i) => i !== f1), b.filter((_, i) => i !== f2)).join(d || ' ')); if (out.length) c.out(out.join('\n') + '\n'); };
CMD.split = c => { const { o, rest } = getopt(c.a, 'l:b:n:da:', { 'additional-suffix': 1 }); const t = inputText(c, rest.slice(0, 1)); const pre = rest[1] || 'x'; const sl = +(o.a || 2); let parts = []; if (o.b) { const m = String(o.b).match(/^(\d+)([KMG]?)/i); const n = +m[1] * ({ k: 1024, m: 1048576, g: 1073741824 }[(m[2] || '').toLowerCase()] || 1); for (let i = 0; i < t.length; i += n) parts.push(t.slice(i, i + n)); } else if (o.n) { const n = +o.n; const k = Math.ceil(t.length / n); for (let i = 0; i < n; i++) parts.push(t.slice(i * k, (i + 1) * k)); } else { const n = +(o.l || 1000); const l = linesOf(t); for (let i = 0; i < l.length; i += n) parts.push(l.slice(i, i + n).join('\n') + '\n'); } const suf = i => o.d ? String(i).padStart(sl, '0') : [...Array(sl)].map((_, k) => String.fromCharCode(97 + Math.floor(i / 26 ** (sl - 1 - k)) % 26)).join(''); parts.forEach((p, i) => writeFile(c.s, c.env, P(c, pre + suf(i) + (o['additional-suffix'] || '')), p)); };
CMD.shuf = c => { const { o, rest } = getopt(c.a, 'n:i:e', {}); let l; if (o.i) { const [a, b] = String(o.i).split('-').map(Number); l = []; for (let k = a; k <= b; k++) l.push(String(k)); } else if (o.e) l = rest.slice(); else l = linesOf(inputText(c, rest)); for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; } if (o.n != null) l = l.slice(0, +o.n); if (l.length) c.out(l.join('\n') + '\n'); };
CMD.cmp = c => { const { o, rest } = getopt(c.a, 'sl'); if (rest.length < 2) return { e: `cmp: missing operand after '${rest[0] || 'cmp'}'\n`, code: 2 }; let A, B; try { A = readFile(c.s, P(c, rest[0]), c.env); B = readFile(c.s, P(c, rest[1]), c.env); } catch (e) { return { e: `cmp: ${e.message.replace(/^cat: /, '')}\n`, code: 2 }; } if (A === B) return 0; if (o.s) return 1; let i = 0; while (i < A.length && i < B.length && A[i] === B[i]) i++; if (i === A.length || i === B.length) return { e: `cmp: EOF on ${i === A.length ? rest[0] : rest[1]} after byte ${i}${i ? ', line ' + (A.slice(0, i).split('\n').length - (A[i - 1] === '\n' ? 1 : 0)) : ''}\n`, code: 1 }; c.line(`${rest[0]} ${rest[1]} differ: byte ${i + 1}, line ${A.slice(0, i).split('\n').length}`); return 1; };
CMD.mkfifo = c => { const { o, rest } = getopt(c.a, 'm:Z'); let code = 0; for (const f of rest) { if (lget(c.s, P(c, f))) { c.err(`mkfifo: cannot create fifo '${f}': File exists\n`); code = 1; continue; } const n = create(c.s, c.env, P(c, f), 'f', { c: '' }); n.fifo = true; if (o.m) n.mode = parseInt(o.m, 8); } return code; };
CMD.mktemp = c => { const { o, rest } = getopt(c.a, 'dupt', { tmpdir: 0 }); const tpl = rest[0] || 'tmp.XXXXXXXXXX'; const ch = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'; const name = tpl.replace(/X{3,}$/, m => [...m].map(() => ch[Math.floor(Math.random() * ch.length)]).join('')); const p = tpl.includes('/') && !o.t && !o.p ? P(c, name) : jp(typeof o.p === 'string' ? o.p : '/tmp', name); if (!o.u) { if (o.d) create(c.s, c.env, p, 'd', { mode: 0o700, ctx: 'user_tmp_t' }); else create(c.s, c.env, p, 'f', { c: '', mode: 0o600, ctx: 'user_tmp_t' }); } c.line(p); };
CMD.install = c => { const { o, rest } = getopt(c.a, 'm:o:g:dDvpCZ'); const mode = o.m != null ? parseInt(o.m, 8) : 0o755; const own = n => { if (o.o) { if (!c.s.users[o.o]) throw err(`invalid user '${o.o}'`); n.u = o.o; } if (o.g) { if (!c.s.groups[o.g]) throw err(`invalid group '${o.g}'`); n.g = o.g; } }; if ((o.o || o.g) && c.env.user !== 'root') throw err('cannot change ownership: Operation not permitted'); if (o.d) { for (const d of rest) { mkdirp(c.s, c.env, P(c, d)); const n = get(c.s, P(c, d)); n.mode = (n.mode & ~0o7777) | mode; own(n); if (o.v) c.line(`install: creating directory '${d}'`); } return 0; } if (rest.length < 2) throw err(`missing destination file operand after '${rest[0] || ''}'`); const dst0 = rest[rest.length - 1]; for (const f of rest.slice(0, -1)) { const t = readFile(c.s, P(c, f), c.env); let dst = P(c, dst0); const dn = get(c.s, dst); if (dn && dn.t === 'd') dst = jp(real(c.s, dst), basename(f)); if (o.D) mkdirp(c.s, c.env, dirname(dst)); if (lget(c.s, dst)) rmPath(c.s, real(c.s, dst)); const n = create(c.s, c.env, dst, 'f', { c: t }); n.mode = mode; n.ctx = policyCtx(c.s, dst); own(n); if (o.v) c.line(`'${f}' -> '${dst0}'`); } return 0; };

// ---------- archives / compressed text ----------
CMD.xzcat = c => CMD.zcat(c); CMD.bzcat = c => CMD.zcat(c);
CMD.zgrep = c => { const files = c.a.filter((x, i) => i > 0 && x[0] !== '-' && get(c.s, P(c, x))); const pat = c.a.filter(x => !files.includes(x)); const txt = files.map(f => readFile(c.s, P(c, f), c.env).replace(/^(GZ|BZ2|XZ):/, '')).join(''); return subRun(c, ['grep'].concat(pat), files.length ? txt : c.in); };
CMD.zip = c => { const { o, rest } = getopt(c.a, 'rqv9'); const [z, ...src] = rest; if (!z || !src.length) return { e: 'zip error: Nothing to do!\n', code: 12 }; const zp = P(c, z.endsWith('.zip') ? z : z + '.zip'); const ents = []; const add = (rel) => { const p = P(c, rel); const n = get(c.s, p); if (!n) { c.err(`\tzip warning: name not matched: ${rel}\n`); return; } if (n.t === 'd') { ents.push([rel.replace(/\/?$/, '/'), null]); c.line(`  adding: ${rel.replace(/\/?$/, '/')} (stored 0%)`); if (o.r) for (const k of children(c.s, real(c.s, p))) add(jp(rel, k)); return; } ents.push([rel, n.c || '']); c.line(`  adding: ${rel} (deflated ${30 + (rel.length * 7) % 50}%)`); }; for (const f of src) add(f); writeFile(c.s, c.env, zp, 'ZIP:' + JSON.stringify(ents)); };
function zipEntries(t) { const b = t.replace(/^ZIP:/, ''); try { const j = JSON.parse(b); if (Array.isArray(j)) return j; } catch (e) {} return b.split(',').filter(Boolean).map(n => [n, '']); }
CMD.unzip = c => { const { o, rest } = getopt(c.a, 'lqod:'); const z = rest[0]; if (!z) return { e: 'UnZip 6.00 of 20 April 2009, by Info-ZIP.\nUsage: unzip [-Z] [-opts[modifiers]] file[.zip] [list] [-x xlist] [-d exdir]\n', code: 10 }; let t; try { t = readFile(c.s, P(c, z), c.env); } catch (e) { return { e: `unzip:  cannot find or open ${z}, ${z}.zip or ${z}.ZIP.\n`, code: 9 }; } if (!t.startsWith('ZIP:')) return { e: `  End-of-central-directory signature not found.  Either this file is not\n  a zipfile, or it constitutes one disk of a multi-part archive.\n`, code: 9 }; const ents = zipEntries(t); if (o.l) { c.out('Archive:  ' + z + '\n  Length      Date    Time    Name\n---------  ---------- -----   ----\n' + ents.map(([n, x]) => `${String(x == null ? 0 : x.length).padStart(9)}  12-02-2026 09:12   ${n}`).join('\n') + `\n---------                     -------\n${String(ents.reduce((a, [, x]) => a + (x ? x.length : 0), 0)).padStart(9)}                     ${ents.length} file${ents.length === 1 ? '' : 's'}\n`); return 0; } const dest = o.d ? P(c, o.d) : c.env.cwd; if (o.d) mkdirp(c.s, c.env, dest); if (!o.q) c.line(`Archive:  ${z}`); for (const [n, x] of ents) { const p = norm(jp(dest, n.replace(/\/$/, ''))); if (x == null) { mkdirp(c.s, c.env, p); if (!o.q) c.line(`   creating: ${n}`); continue; } mkdirp(c.s, c.env, dirname(p)); if (lget(c.s, p) && !o.o) { c.line(`replace ${n}? [y]es, [n]o, [A]ll, [N]one, [r]ename: A (assumed — use -o to overwrite silently)`); } writeFile(c.s, c.env, p, x); if (!o.q) c.line(`  inflating: ${n}`); } };
CMD.rpm2cpio = c => { const f = c.a[0]; if (!f || !get(c.s, P(c, f))) return { e: `rpm2cpio: ${f || '-'}: No such file or directory\n`, code: 1 }; c.out('CPIO:' + basename(f) + '\n'); };
CMD.cpio = c => { if (/-[a-z]*i/.test(c.a.join(' '))) { if (!(c.in || '').startsWith('CPIO:')) return { e: 'cpio: premature end of archive\n', code: 2 }; return { e: '(cpio extraction of RPM payloads is not simulated)\n0 blocks\n' }; } if (/-[a-z]*o/.test(c.a.join(' '))) { c.out('CPIO:' + (c.in || '').split('\n').filter(Boolean).join(',')); c.err('1 block\n'); return 0; } return { e: 'cpio: You must specify one of -oipt options.\nTry \'cpio --help\' or \'cpio --usage\' for more information.\n', code: 2 }; };

// ---------- filesystem attributes / repair / block devices ----------
CMD.lsattr = c => { const { o, rest } = getopt(c.a, 'adRv'); let code = 0; const show = (p, label) => { const n = get(c.s, p); c.line(`${'----' + ((n.attr || '').includes('i') ? 'i' : '-') + ((n.attr || '').includes('a') ? 'a' : '-') + '--------e-------'} ${label}`); }; for (const f of rest.length ? rest : ['.']) { const p = P(c, f); const n = get(c.s, p); if (!n) { c.err(`lsattr: No such file or directory while trying to stat ${f}\n`); code = 1; continue; } if (n.t === 'd' && !o.d) for (const k of children(c.s, real(c.s, p)).filter(k => o.a || k[0] !== '.')) show(jp(real(c.s, p), k), (f === '.' && !rest.length ? './' : f.replace(/\/$/, '') + '/') + k); else show(p, f); } return code; };
CMD.chattr = c => { const a = c.a.slice(); const R = a[0] === '-R' ? a.shift() : null; const spec = a.shift(); if (!spec || !/^[-+=][aAcCdDeijPsStTux]+$/.test(spec)) return { e: 'Usage: chattr [-RVf] [-+=aAcCdDeijPsStTux] [-v version] files...\n', code: 1 }; if (c.env.user !== 'root' && /[ia]/.test(spec)) return { e: `chattr: Operation not permitted while setting flags on ${a[0]}\n`, code: 1 }; let code = 0; for (const f of a) { const n = get(c.s, P(c, f)); if (!n) { c.err(`chattr: No such file or directory while trying to stat ${f}\n`); code = 1; continue; } let cur = n.attr || ''; const fl = spec.slice(1); if (spec[0] === '=') cur = fl; else for (const ch of fl) { if (spec[0] === '+' && !cur.includes(ch)) cur += ch; if (spec[0] === '-') cur = cur.replace(ch, ''); } if (cur) n.attr = cur; else delete n.attr; } return code; };
const fsDevArg = (c, d0) => { const d = canon(c.s, P(c, d0)); return { d, fs: c.s.fsys[d], mounted: c.s.mounts.find(m => m.src === d) }; };
CMD.xfs_repair = c => { rootMsg(c, 'xfs_repair: cannot open device: Permission denied'); const { o, rest } = getopt(c.a, 'nLv'); if (!rest[0]) return { e: 'Usage: xfs_repair [options] device\n', code: 1 }; const { d, fs, mounted } = fsDevArg(c, rest[0]); if (!blockExists(c.s, d)) return { e: `xfs_repair: cannot open ${rest[0]}: No such file or directory\n`, code: 1 }; if (mounted) return { e: `xfs_repair: ${rest[0]} contains a mounted filesystem\nxfs_repair: ${rest[0]} contains a mounted and writable filesystem\n\nfatal error -- couldn't initialize XFS library\n`, code: 1 }; if (!fs || fs.type !== 'xfs') return { e: `Phase 1 - find and verify superblock...\nbad primary superblock - bad magic number !!!\n\nattempting to find secondary superblock...\n...Sorry, could not find valid secondary superblock\nExiting now.\n`, code: 1 }; c.out(`Phase 1 - find and verify superblock...\nPhase 2 - using internal log\n        - zero log...\n        - scan filesystem freespace and inode maps...\nPhase 3 - for each AG...\nPhase 4 - check for duplicate blocks...\nPhase 5 - rebuild AG headers and trees...\nPhase 6 - check inode connectivity...\nPhase 7 - verify and correct link counts...\n${o.n ? 'No modify flag set, skipping filesystem flush and exiting.\n' : 'done\n'}`); };
CMD.e2fsck = c => { rootMsg(c, 'e2fsck: Permission denied while trying to open device'); const { rest } = getopt(c.a, 'fnypvC:'); if (!rest[0]) return { e: 'Usage: e2fsck [-panyrcdfktvDFV] [-b superblock] [-B blocksize] device\n', code: 16 }; const { d, fs, mounted } = fsDevArg(c, rest[0]); if (!blockExists(c.s, d)) return { e: `e2fsck: No such file or directory while trying to open ${rest[0]}\nPossibly non-existent device?\n`, code: 8 }; if (mounted) return { e: `e2fsck 1.47.1 (20-May-2024)\n${rest[0]} is mounted.\ne2fsck: Cannot continue, aborting.\n\n`, code: 8 }; if (!fs || !/^ext/.test(fs.type)) return { e: `e2fsck 1.47.1 (20-May-2024)\next2fs_open2: Bad magic number in super-block\ne2fsck: Superblock invalid, trying backup blocks....\n`, code: 8 }; c.out(`e2fsck 1.47.1 (20-May-2024)\nPass 1: Checking inodes, blocks, and sizes\nPass 2: Checking directory structure\nPass 3: Checking directory connectivity\nPass 4: Checking reference counts\nPass 5: Checking group summary information\n${fs.label || rest[0]}: 11/${Math.floor(bsize(c.s, d) * 64)} files (0.0% non-contiguous), ${Math.floor(bsize(c.s, d) * 9)}/${bsize(c.s, d) * 256} blocks\n`); };
CMD['fsck.ext4'] = CMD.e2fsck; CMD['fsck.xfs'] = c => c.a.includes('-f') ? { e: 'If you wish to check the consistency of an XFS filesystem or\nrepair a damaged filesystem, see xfs_repair(8).\n' } : 0;
CMD.fsck = c => { const dev = c.a.filter(x => x[0] !== '-')[0]; if (!dev) return { e: 'fsck from util-linux 2.40.2\n(use: fsck /dev/DEVICE — the filesystem must be unmounted)\n', code: 8 }; const { fs } = fsDevArg(c, dev); c.err('fsck from util-linux 2.40.2\n'); if (fs && fs.type === 'xfs') return CMD['fsck.xfs'](c); return CMD.e2fsck(c); };
CMD.dumpe2fs = c => { rootMsg(c, 'dumpe2fs: Permission denied while trying to open device'); const dev = c.a.filter(x => x[0] !== '-')[0]; if (!dev) return { e: 'Usage: dumpe2fs [-bfghimxV] [-o superblock=<num>] [-o blocksize=<num>] device\n', code: 1 }; const { d, fs } = fsDevArg(c, dev); if (!fs || !/^ext/.test(fs.type)) return { e: `dumpe2fs 1.47.1 (20-May-2024)\ndumpe2fs: Bad magic number in super-block while trying to open ${dev}\nCouldn't find valid filesystem superblock.\n`, code: 1 }; const blocks = bsize(c.s, d) * 256; c.out(`dumpe2fs 1.47.1 (20-May-2024)\nFilesystem volume name:   ${fs.label || '<none>'}\nLast mounted on:          ${(c.s.mounts.find(m => m.src === d) || {}).mp || '<not available>'}\nFilesystem UUID:          ${fs.uuid}\nFilesystem magic number:  0xEF53\nFilesystem revision #:    1 (dynamic)\nFilesystem features:      has_journal ext_attr resize_inode dir_index filetype extent 64bit flex_bg sparse_super large_file huge_file dir_nlink extra_isize metadata_csum\nFilesystem state:         clean\nErrors behavior:          Continue\nFilesystem OS type:       Linux\nInode count:              ${blocks / 4}\nBlock count:              ${blocks}\nReserved block count:     ${Math.floor(blocks * 0.05)}\nBlock size:               4096\nMount count:              1\nMaximum mount count:      -1\n` + (c.a.includes('-h') ? '' : '\nGroup 0: (Blocks 0-32767) csum 0x1a2b [ITABLE_ZEROED]\n  Primary superblock at 0, Group descriptors at 1-1\n')); };
CMD.blockdev = c => { const a = c.a; const dev = a.filter(x => x[0] !== '-').pop(); if (a.includes('--report')) { c.out('RO    RA   SSZ   BSZ        StartSec            Size   Device\n' + allBlock(c.s).filter(d => !d.startsWith('/dev/mapper')).map(d => `rw   256   512  4096               0 ${String(bsize(c.s, d) * 1048576).padStart(15)}   ${d}`).join('\n') + '\n'); return 0; } if (!dev) return { e: 'Usage:\n  blockdev -V\n  blockdev --report [devices]\n  blockdev [-v|-q] commands devices\n', code: 1 }; const d = canon(c.s, dev); if (!blockExists(c.s, d)) return { e: `blockdev: cannot open ${dev}: No such file or directory\n`, code: 1 }; if (c.env.user !== 'root') return { e: `blockdev: cannot open ${dev}: Permission denied\n`, code: 1 }; for (const x of a.filter(x => x[0] === '-')) { if (x === '--getsize64') c.line(String(bsize(c.s, d) * 1048576)); else if (x === '--getsz') c.line(String(bsize(c.s, d) * 2048)); else if (x === '--getss' || x === '--getpbsz') c.line('512'); else if (x === '--getbsz') c.line('4096'); else if (x === '--getro') c.line('0'); else if (x === '--rereadpt' || x === '--flushbufs' || x === '--setro' || x === '--setrw') { } else return { e: `blockdev: Unknown command: ${x}\n`, code: 1 }; } return 0; };
CMD.growpart = c => { rootMsg(c, 'FAILED: must be root'); const [disk, num] = c.a.filter(x => x[0] !== '-'); if (!disk || !num) return { e: 'growpart disk partition\n   rewrite partition table so that partition takes up all the space it can\n', code: 2 }; const D = c.s.disks[disk]; if (!D) return { e: `FAILED: ${disk}: does not exist\n`, code: 2 }; const ps = D.parts.slice().sort((x, y) => x.start - y.start); const p = ps.find(x => String(x.n) === String(num)); if (!p) return { e: `FAILED: failed to get start and end for ${disk}${num} in ${disk}\n`, code: 2 }; const next = ps.find(x => x.start > p.start); const lim = next ? next.start : D.size - 1; if (lim <= p.end) return { o: `NOCHANGE: partition ${num} is size ${(p.end - p.start) * 2048}. it cannot be grown\n`, code: 1 }; const old = p.end - p.start; p.end = lim; c.line(`CHANGED: partition=${num} start=${p.start * 2048} old: size=${old * 2048} end=${(p.start + old) * 2048} new: size=${(p.end - p.start) * 2048} end=${p.end * 2048}`); };
CMD.fstrim = c => { rootMsg(c, 'fstrim: cannot open: Permission denied'); if (c.a.some(x => /^(-a|--all|-A|--fstab)$/.test(x))) { for (const m of c.s.mounts) if (c.a.includes('-v')) c.line(`${m.mp}: 0 B (0 bytes) trimmed on ${m.src}`); return 0; } const mp = c.a.filter(x => x[0] !== '-')[0]; if (!mp) return { e: 'fstrim: no mountpoint specified\n', code: 1 }; if (!c.s.mounts.find(m => m.mp === P(c, mp))) return { e: `fstrim: ${mp}: not a mountpoint\n`, code: 32 }; if (c.a.includes('-v')) c.line(`${mp}: 0 B (0 bytes) trimmed`); };
CMD.dd = c => { const o = {}; for (const a of c.a) { const q = a.indexOf('='); if (q > 0) o[a.slice(0, q)] = a.slice(q + 1); } const unit = v => { const m = String(v || '512').match(/^(\d+)([kKMG]?)/); return +m[1] * ({ k: 1024, K: 1024, M: 1048576, G: 1073741824 }[m[2]] || 1); }; const bs = unit(o.bs), cnt = o.count != null ? +o.count : null; const bytes = cnt != null ? bs * cnt : 0; if (o.of) { const p = P(c, o.of); if (p.startsWith('/dev/')) { if (c.env.user !== 'root') return { e: `dd: failed to open '${o.of}': Permission denied\n`, code: 1 }; const d = canon(c.s, p); if (!blockExists(c.s, d) && p !== '/dev/null') return { e: `dd: failed to open '${o.of}': No such file or directory\n`, code: 1 }; if (/^\/dev\/(zero|urandom)$/.test(o.if || '') && c.s.fsys[d] && p !== '/dev/null') { if (c.s.mounts.some(m => m.src === d)) return { e: `dd: error writing '${o.of}': Device or resource busy\n`, code: 1 }; delete c.s.fsys[d]; } } else { const src = o.if && !o.if.startsWith('/dev/') ? readFile(c.s, P(c, o.if), c.env) : o.if ? '\0'.repeat(Math.min(bytes, 4096)) : c.in || ''; writeFile(c.s, c.env, p, src); const n = get(c.s, p); if (o.if && o.if.startsWith('/dev/') && bytes) n.sz = bytes; } } const n = cnt != null ? cnt : 1; const tot = bytes || (o.if && !o.if.startsWith('/dev/') ? readFile(c.s, P(c, o.if), c.env).length : 0); const human = tot >= 1073741824 ? (tot / 1073741824).toFixed(1) + ' GiB' : tot >= 1048576 ? (tot / 1048576).toFixed(0) + ' MiB' : tot >= 1024 ? (tot / 1024).toFixed(0) + ' KiB' : tot + ' B'; c.err(`${n}+0 records in\n${n}+0 records out\n${tot} bytes (${human}) copied, 0.0${12 + n % 80} s, ${tot ? '1.2 GB/s' : '0.0 kB/s'}\n`); };

// ---------- LVM extras ----------
function renameLv(s, oldKey, newKey) { const od = lvDev(oldKey), nd = lvDev(newKey); s.lvs[newKey] = s.lvs[oldKey]; delete s.lvs[oldKey]; if (s.fsys[od]) { s.fsys[nd] = s.fsys[od]; delete s.fsys[od]; } for (const m of s.mounts) if (m.src === od) m.src = nd; s.swaps = s.swaps.map(d => d === od ? nd : d); }
CMD.lvrename = c => { rootMsg(c, '  WARNING: Running as a non-root user. Functionality may be unavailable.\n  /run/lock/lvm/P_global:aux: open failed: Permission denied'); const s = c.s; let a = c.a.filter(x => x[0] !== '-'); let vg, from, to; if (a.length === 3) [vg, from, to] = a; else if (a.length === 2) { const m = (a[0].replace(/^\/dev\//, '')).split('/'); if (m.length !== 2) return { e: '  Old and new logical volume names required\n  Run `lvrename --help\' for more information.\n', code: 3 }; [vg, from] = m; to = a[1].split('/').pop(); } else return { e: '  Old and new logical volume names required\n  Run `lvrename --help\' for more information.\n', code: 3 }; from = from.split('/').pop(); to = to.split('/').pop(); if (!s.vgs[vg]) return { e: `  Volume group "${vg}" not found\n  Cannot process volume group ${vg}\n`, code: 5 }; if (!s.lvs[vg + '/' + from]) return { e: `  Existing logical volume "${from}" not found in volume group "${vg}"\n`, code: 5 }; if (s.lvs[vg + '/' + to]) return { e: `  Logical Volume "${to}" already exists in volume group "${vg}"\n`, code: 5 }; renameLv(s, vg + '/' + from, vg + '/' + to); c.line(`  Renamed "${from}" to "${to}" in volume group "${vg}"`); };
CMD.vgrename = c => { rootMsg(c, '  /run/lock/lvm/P_global:aux: open failed: Permission denied'); const s = c.s; const [from, to] = c.a.filter(x => x[0] !== '-'); if (!from || !to) return { e: '  Old and new volume group names need specifying\n  Run `vgrename --help\' for more information.\n', code: 3 }; if (!s.vgs[from]) return { e: `  Volume group "${from}" not found\n  Cannot process volume group ${from}\n`, code: 5 }; if (s.vgs[to]) return { e: `  New volume group "${to}" already exists\n`, code: 5 }; if (from === 'rhel') return { e: '  (renaming the root volume group would leave this VM unbootable — the simulator refuses)\n', code: 5 }; s.vgs[to] = s.vgs[from]; delete s.vgs[from]; for (const k of Object.keys(s.lvs).filter(k => k.split('/')[0] === from)) renameLv(s, k, to + '/' + k.split('/')[1]); for (const p in s.pvs) if (s.pvs[p].vg === from) s.pvs[p].vg = to; c.line(`  Volume group "${from}" successfully renamed to "${to}"`); };
CMD.pvmove = c => { rootMsg(c, '  /run/lock/lvm/P_global:aux: open failed: Permission denied'); const s = c.s; const [src, dst] = c.a.filter(x => x[0] !== '-'); if (!src) return { e: '  Please specify a physical volume path.\n  Run `pvmove --help\' for more information.\n', code: 3 }; const p = s.pvs[src]; if (!p) return { e: `  Failed to find physical volume "${src}".\n`, code: 5 }; if (!p.vg) return { e: `  Physical volume ${src} not in a volume group.\n`, code: 5 }; if (dst && (!s.pvs[dst] || s.pvs[dst].vg !== p.vg)) return { e: `  Physical Volume "${dst}" not found in Volume Group "${p.vg}".\n`, code: 5 }; const others = Object.keys(s.pvs).filter(x => x !== src && s.pvs[x].vg === p.vg); if (!others.length) return { e: `  No extents available for allocation.\n`, code: 5 }; c.out(`  ${src}: Moved: 23.53%\n  ${src}: Moved: 100.00%\n`); };

// ---------- users / auth ----------
CMD.newusers = c => { rootMsg(c, 'newusers: Permission denied.'); const t = inputText(c, c.a.filter(x => x[0] !== '-')); let code = 0; for (const [i, l] of linesOf(t).entries()) { if (!l.trim()) continue; const f = l.split(':'); if (f.length !== 7) { c.err(`newusers: line ${i + 1}: invalid line\n`); code = 1; continue; } const [name, pw, uid, gid, gecos, home, shell] = f; if (!/^[a-z_][a-z0-9_-]*\$?$/.test(name)) { c.err(`newusers: line ${i + 1}: invalid user name '${name}'\n`); code = 1; continue; } if (!c.s.users[name]) { const o = { gecos, home: home || undefined, shell: shell || undefined }; if (uid) o.uid = +uid; if (gid) { if (!c.s.groups[gid] && !Object.values(c.s.groups).some(g => String(g.gid) === gid)) { if (/^\d+$/.test(gid)) c.s.groups[name] = { gid: +gid }; else c.s.groups[gid] = { gid: Math.max(1000, ...Object.values(c.s.groups).filter(g => g.gid >= 1000 && g.gid < 60000).map(g => g.gid + 1)) }; } o.group = /^\d+$/.test(gid) ? (Object.keys(c.s.groups).find(g => String(c.s.groups[g].gid) === gid)) : gid; } addUser(c.s, name, o); } if (pw) { c.s.users[name].pw = phash(pw); c.s.users[name].lastchg = today(c.s); } } return code; };
CMD.pwck = c => { rootMsg(c, 'pwck: cannot lock /etc/passwd; try again later.'); const bad = Object.entries(c.s.users).filter(([n, u]) => u.home && !get(c.s, u.home) && u.uid >= 1000); for (const [n, u] of bad) c.line(`user '${n}': directory '${u.home}' does not exist`); c.line(`pwck: no changes`); return bad.length ? 2 : 0; };
CMD.grpck = c => { rootMsg(c, 'grpck: cannot lock /etc/group; try again later.'); return 0; };
CMD.pwconv = c => { rootMsg(c, 'pwconv: Permission denied.'); return 0; }; CMD.grpconv = CMD.pwconv;
CMD.vipw = c => { rootMsg(c, 'vipw: Permission denied.'); const f = c.a.includes('-s') ? '/etc/shadow' : '/etc/passwd'; return { edit: { path: f, content: tryRead(c.s, f) || '', kind: 'file', ro: !!MANAGED[f] } }; };
CMD.vigr = c => { rootMsg(c, 'vigr: Permission denied.'); const f = c.a.includes('-s') ? '/etc/gshadow' : '/etc/group'; return { edit: { path: f, content: tryRead(c.s, f) || '', kind: 'file', ro: !!MANAGED[f] } }; };
CMD.chsh = c => { const { o, rest } = getopt(c.a, 's:l'); if (o.l) return c.out(readFile(c.s, '/etc/shells')); const u = rest[0] || c.env.user; if (!c.s.users[u]) return { e: `chsh: user "${u}" does not exist.\n`, code: 1 }; if (u !== c.env.user && c.env.user !== 'root') return { e: 'chsh: running UID doesn\'t match UID of user we\'re altering, shell change denied\n', code: 1 }; if (!o.s) return { e: '(interactive prompt not simulated — use chsh -s /path/to/shell USER)\n', code: 1 }; const shells = linesOf(tryRead(c.s, '/etc/shells') || ''); if (!shells.includes(o.s) && c.env.user !== 'root') return { e: `chsh: "${o.s}" is not listed in /etc/shells.\nUse chsh -l to see list.\n`, code: 1 }; c.s.users[u].shell = o.s; c.line('Changing shell for ' + u + '.\nShell changed.'); };
CMD.chfn = c => { const { o, rest } = getopt(c.a, 'f:o:p:h:'); const u = rest[0] || c.env.user; if (!c.s.users[u]) return { e: `chfn: user "${u}" does not exist.\n`, code: 1 }; if (u !== c.env.user && c.env.user !== 'root') return { e: 'chfn: running UID doesn\'t match UID of user we\'re altering, change denied\n', code: 1 }; if (o.f == null) return { e: '(interactive prompt not simulated — use chfn -f "Full Name" USER)\n', code: 1 }; c.s.users[u].gecos = o.f; c.line(`Changing finger information for ${u}.\nFinger information changed.`); };
CMD.faillock = c => { const { rest } = getopt(c.a, '', { user: 1, reset: 0, dir: 1 }); const o = getopt(c.a, '', { user: 1, reset: 0, dir: 1 }).o; if (o.reset) { if (c.env.user !== 'root') return { e: 'Error opening the tally file for root:Permission denied\n', code: 3 }; return 0; } const list = o.user ? [o.user] : users(c.s).filter(u => c.s.users[u].uid === 0 || c.s.users[u].uid >= 1000); for (const u of list) { if (!c.s.users[u]) return { e: `Unknown user: ${u}\n`, code: 4 }; c.out(`${u}:\nWhen                Type  Source                                           Valid\n`); } };
CMD.authselect = c => { const sub = c.a[0]; const prof = c.s.authsel || (c.s.authsel = { id: 'local', feats: ['with-silent-lastlog'] }); switch (sub) { case 'current': c.out(`Profile ID: ${prof.id}\nEnabled features:\n${prof.feats.map(f => '- ' + f).join('\n')}\n`); return 0; case 'list': c.out('- local\t Local users only\n- nis\t Enable NIS for system authentication\n- sssd\t Enable SSSD for system authentication (also for local users only)\n- winbind\t Enable winbind for system authentication\n'); return 0; case 'check': c.line('Current configuration is valid.'); return 0; case 'select': case 'enable-feature': case 'disable-feature': case 'apply-changes': { if (c.env.user !== 'root') return { e: '[error] Unable to write to /etc/authselect: Permission denied\n', code: 1 }; if (sub === 'select') { if (!/^(local|sssd|nis|winbind)$/.test(c.a[1] || '')) return { e: `[error] Profile "${c.a[1]}" was not found.\n`, code: 1 }; prof.id = c.a[1]; prof.feats = c.a.slice(2).filter(x => x[0] !== '-'); c.line(`Profile "${prof.id}" was selected.`); } else if (sub === 'enable-feature') { if (!prof.feats.includes(c.a[1])) prof.feats.push(c.a[1]); } else if (sub === 'disable-feature') prof.feats = prof.feats.filter(f => f !== c.a[1]); else c.line('Changes were successfully applied.'); return 0; } case 'show': c.out(`${c.a[1] || 'local'} profile\n\nAvailable optional features\n---------------------------\n\nwith-faillock::\n    Enable account locking in case of too many consecutive\n    authentication failures.\n\nwith-mkhomedir::\n    Enable automatic creation of home directories.\n\nwith-silent-lastlog::\n    Do not produce pam_lastlog message during login.\n`); return 0; default: return { e: `Usage:\n  authselect COMMAND COMMAND-ARGS\n\nCommands:\n  select, apply-changes, list, show, current, check, enable-feature, disable-feature\n`, code: 1 }; } };
CMD.loginctl = c => { const s = c.s; const sub = c.a[0] || 'list-sessions'; const lingerDir = '/var/lib/systemd/linger'; switch (sub) { case 'list-sessions': c.out(`SESSION  UID USER ${' '.repeat(5)}SEAT TTY   STATE  IDLE SINCE\n      1    0 root      -    pts/0 active no   -\n\n1 sessions listed.\n`); return 0; case 'list-users': c.out(' UID USER  LINGER STATE \n   0 root  no     active\n\n1 users listed.\n'); return 0; case 'enable-linger': case 'disable-linger': { const u = c.a[1] || c.env.user; if (!s.users[u]) return { e: `Failed to look up user ${u}: No such process\n`, code: 1 }; if (u !== c.env.user && c.env.user !== 'root') return { e: 'Could not enable linger: Access denied\n', code: 1 }; mkdirp(s, null, lingerDir); if (sub === 'enable-linger') writeFile(s, null, jp(lingerDir, u), ''); else rmPath(s, jp(lingerDir, u)); return 0; } case 'show-user': case 'user-status': { const u = c.a[1] || c.env.user; if (!s.users[u]) return { e: `Failed to get user: User ID ${u} is not logged in or lingering\n`, code: 1 }; c.out(`UID=${s.users[u].uid}\nName=${u}\nLinger=${get(s, jp(lingerDir, u)) ? 'yes' : 'no'}\nState=${u === 'root' ? 'active' : get(s, jp(lingerDir, u)) ? 'lingering' : 'offline'}\n`); return 0; } case 'terminate-user': case 'terminate-session': case 'kill-user': case 'kill-session': rootMsg(c, 'Could not terminate: Access denied'); return 0; case 'session-status': case 'show-session': c.out('1 - root (0)\n           Since: Wed 2026-12-02 08:58:01 PST\n          Leader: 1702 (sshd-session)\n             TTY: pts/0\n          Remote: 172.25.250.250\n         Service: sshd; type tty; class user\n           State: active\n'); return 0; default: return { e: `Unknown command verb '${sub}'.\n`, code: 1 }; } };
CMD['update-crypto-policies'] = c => { const s = c.s; const cur = s.cryptoPolicy || 'DEFAULT'; if (c.a.includes('--show')) return c.line(cur); if (c.a.includes('--is-applied')) return c.line('The configured policy is applied'); if (c.a.includes('--check')) return c.line('The configured policy matches the generated policy'); const i = c.a.indexOf('--set'); if (i >= 0) { rootMsg(c, 'Could not open /etc/crypto-policies/config: Permission denied'); const p = c.a[i + 1]; if (!p || !/^(DEFAULT|LEGACY|FUTURE|FIPS|DEFAULT:SHA1|DEFAULT:NO-SHA1|LEGACY:AD-SUPPORT|FUTURE:AD-SUPPORT)$/.test(p)) return { e: `Unknown policy \`${p}\`\n`, code: 1 }; s.cryptoPolicy = p; writeFile(s, null, '/etc/crypto-policies/config', p + '\n'); c.out(`Setting system policy to ${p}\nNote: System-wide crypto policies are applied on application start-up.\nIt is recommended to restart the system for the change of policies\nto fully take place.\n`); return 0; } return { e: 'usage: update-crypto-policies [--set POLICY | --show | --is-applied | --check]\n', code: 2 }; };
CMD['subscription-manager'] = c => { const sub = c.a[0]; if (c.env.user !== 'root' && sub !== 'version') return { e: 'Error: this command requires root access to execute\n', code: 1 }; switch (sub) { case 'status': c.out('+-------------------------------------------+\n   System Status Details\n+-------------------------------------------+\nOverall Status: Unknown\n\nSystem Purpose Status: Unknown\n\n(This lab VM is not registered — packages come from the classroom repos in /etc/yum.repos.d)\n'); return 1; case 'identity': return { e: 'This system is not yet registered. Try \'subscription-manager register --help\' for more information.\n', code: 1 }; case 'register': return { e: 'Unable to reach the server at subscription.rhsm.redhat.com:443/subscription\n(The lab network is offline — configure the provided repos with dnf config-manager or a .repo file.)\n', code: 70 }; case 'repos': case 'list': return { e: 'This system has no repositories available through subscriptions.\n', code: 1 }; case 'version': c.out('subscription management server: Unknown\nsubscription management rules: Unknown\nsubscription-manager: 1.30.6-1.el10\n'); return 0; default: return { e: `Usage: subscription-manager MODULE-NAME [MODULE-OPTIONS] [--help]\n`, code: 1 }; } };
CMD.openssl = c => { const sub = c.a[0]; if (sub === 'version') return c.line('OpenSSL 3.2.2 4 Jun 2024 (Library: OpenSSL 3.2.2 4 Jun 2024)'); if (sub === 'rand') { const n = +(c.a[c.a.length - 1]) || 16; const hex = c.a.includes('-hex'); const b = [...Array(n)].map(() => Math.floor(Math.random() * 256)); return c.line(hex ? b.map(x => x.toString(16).padStart(2, '0')).join('') : btoa(String.fromCharCode(...b))); } if (sub === 'passwd') { const pw = c.a.slice(1).filter(x => x[0] !== '-').pop() || (c.in || '').trim(); return c.line(phash(pw)); } if (sub === 'dgst' || /^(md5|sha1|sha256)$/.test(sub)) { const alg = sub === 'dgst' ? (c.a.find(x => /^-(md5|sha1|sha256)$/.test(x)) || '-sha256').slice(1) : sub; const fn = { md5, sha1, sha256 }[alg]; const f = c.a.slice(1).filter(x => x[0] !== '-')[0]; const t = f ? readFile(c.s, P(c, f), c.env) : c.in || ''; return c.line(`${alg.toUpperCase()}(${f || 'stdin'})= ${fn(t)}`); } if (sub === 's_client' || sub === 'x509' || sub === 'req' || sub === 'genrsa' || sub === 'genpkey') return { e: `(openssl ${sub} is not simulated — TLS certificates are outside the EX200 objectives)\n`, code: 1 }; return { e: `Invalid command '${sub || ''}'; type "help" for a list.\n`, code: 1 }; };
CMD.mkpasswd = c => { const pw = c.a.filter(x => x[0] !== '-')[0] || (c.in || '').trim(); c.line(phash(pw)); };
CMD.rpmkeys = c => { if (c.a.includes('--import')) return subRun(c, ['rpm'].concat(c.a)); if (c.a.includes('--checksig') || c.a.includes('-K')) { const f = c.a.filter(x => x[0] !== '-').pop(); return c.line(`${f}: digests signatures OK`); } return { e: 'rpmkeys: no arguments given\n', code: 1 }; };

// ---------- SELinux extras ----------
const SE_TYPES = ['admin_home_t', 'auditd_log_t', 'autofs_t', 'bin_t', 'boot_t', 'cert_t', 'chronyd_t', 'container_file_t', 'cron_spool_t', 'default_t', 'device_t', 'etc_t', 'fixed_disk_device_t', 'ftpd_t', 'home_root_t', 'httpd_cache_t', 'httpd_config_t', 'httpd_log_t', 'httpd_sys_content_t', 'httpd_sys_rw_content_t', 'httpd_sys_script_exec_t', 'httpd_t', 'httpd_user_content_t', 'init_t', 'lib_t', 'mnt_t', 'nfs_t', 'passwd_file_t', 'public_content_rw_t', 'public_content_t', 'root_t', 'samba_share_t', 'shadow_t', 'ssh_home_t', 'ssh_port_t', 'sshd_t', 'system_cron_spool_t', 'tmp_t', 'unconfined_t', 'user_home_dir_t', 'user_home_t', 'user_tmp_t', 'usr_t', 'var_lib_t', 'var_log_t', 'var_t', 'http_port_t', 'http_cache_port_t', 'mysqld_port_t', 'ftp_port_t', 'mysqld_db_t', 'tftpdir_t', 'xferlog_t'];
const SE_MODS = ['abrt', 'accountsd', 'apache', 'auditadm', 'authlogin', 'automount', 'chronyd', 'cron', 'dbus', 'dhcp', 'ftp', 'init', 'logging', 'mount', 'mysql', 'networkmanager', 'nfs', 'ntp', 'rpc', 'samba', 'ssh', 'sssd', 'sysadm', 'systemd', 'tftp', 'unconfined', 'userdomain', 'virt'];
CMD.seinfo = c => { const s = c.s; if (c.a.some(x => /^-t|^--type/.test(x))) { const t = c.a.filter(x => x[0] !== '-')[0]; if (t) { if (!SE_TYPES.includes(t)) return { e: '', o: '\nTypes: 0\n', code: 1 }; return c.out(`\nTypes: 1\n   ${t}\n`); } return c.out(`\nTypes: ${SE_TYPES.length}\n` + SE_TYPES.slice().sort().map(t => '   ' + t).join('\n') + '\n'); } if (c.a.some(x => /^-b|^--bool/.test(x))) return c.out(`\nBooleans: ${Object.keys(s.se.bools).length}\n` + Object.keys(s.se.bools).sort().map(b => '   ' + b).join('\n') + '\n'); c.out(`\nStatistics for policy file: /sys/fs/selinux/policy\nPolicy Version:             33 (MLS enabled)\nTarget Policy:              selinux\nHandle unknown classes:     allow\n  Classes:             137    Permissions:         462\n  Sensitivities:         1    Categories:         1024\n  Types:              5174    Attributes:          261\n  Users:                 8    Roles:                15\n  Booleans:            ${Object.keys(s.se.bools).length}    Cond. Expr.:         393\n`); };
CMD.semodule = c => { const s = c.s; const { o, rest } = getopt(c.a, 'lLi:r:e:d:BRX:', { list: 0, list_modules: 0, install: 1, remove: 1 }); s.semods = s.semods || []; if (o.l || o.list || o.list_modules) { c.out(SE_MODS.concat(s.semods).sort().join('\n') + '\n'); return 0; } if (c.env.user !== 'root') return { e: 'libsemanage.semanage_create_store: Could not read from module store, active modules subdirectory at /var/lib/selinux/targeted/active/modules. (Permission denied).\n', code: 1 }; const inst = o.i || o.install; if (inst) { const f = P(c, inst); if (!get(s, f)) return { e: `libsemanage.semanage_direct_install_file: Unable to open ${inst}: No such file or directory.\nsemodule:  Failed on ${inst}!\n`, code: 1 }; const n = basename(f).replace(/\.(pp|cil)$/, ''); if (!s.semods.includes(n)) s.semods.push(n); return 0; } const rm = o.r || o.remove; if (rm) { if (!s.semods.includes(rm)) return { e: `libsemanage.semanage_direct_remove_key: Unable to remove module ${rm} at priority 400. (No such file or directory).\nsemodule:  Failed!\n`, code: 1 }; s.semods = s.semods.filter(x => x !== rm); return 0; } return 0; };
CMD.audit2why = c => { const t = c.in || (c.a.includes('-a') || c.a.includes('-b') ? c.s.avc.join('\n') : ''); const avcs = t.split('\n').filter(l => /avc:\s+denied/.test(l)); if (!avcs.length) return { e: c.in == null && !c.a.length ? 'audit2why: no input — try: ausearch -m AVC -ts recent | audit2why\n' : '', code: c.in == null && !c.a.length ? 1 : 0 }; c.out(avcs.map(l => { const tc = (l.match(/tcontext=\S+:object_r:(\w+)/) || [])[1]; const sc = (l.match(/scontext=\S+:system_r:(\w+)/) || [])[1]; return `${l}\n\n\tWas caused by:\n\t\tMissing type enforcement (TE) allow rule.\n\n\t\tYou can use audit2allow to generate a loadable module to allow this access.\n${tc && /^(httpd|ftpd)/.test(sc || '') ? `\n\t\t(Hint: a ${sc} process was denied access to a file labelled ${tc}. If the file\n\t\tis meant to be served, fix its label: semanage fcontext + restorecon.)\n` : ''}`; }).join('\n') + '\n'); };
CMD.audit2allow = c => { const { o } = getopt(c.a, 'aibwM:R'); const t = c.in || (o.a || o.b || o.M ? c.s.avc.join('\n') : ''); const avcs = t.split('\n').filter(l => /avc:\s+denied/.test(l)); if (o.w) return CMD.audit2why(c); const rules = [...new Set(avcs.map(l => { const sc = (l.match(/scontext=\S+?:\S+?:(\w+)/) || [])[1]; const tc = (l.match(/tcontext=\S+?:\S+?:(\w+)/) || [])[1]; const cl = (l.match(/tclass=(\w+)/) || [])[1]; const perm = (l.match(/\{\s*([^}]+?)\s*\}/) || [])[1]; return `allow ${sc} ${tc}:${cl} ${perm.includes(' ') ? '{ ' + perm + ' }' : perm};`; }))]; if (o.M) { if (c.env.user !== 'root' && !get(c.s, c.env.cwd)) return 1; writeFile(c.s, c.env, P(c, o.M + '.te'), `\nmodule ${o.M} 1.0;\n\nrequire {\n}\n\n${rules.join('\n')}\n`); writeFile(c.s, c.env, P(c, o.M + '.pp'), 'SELINUX-PP:' + o.M); c.out(`******************** IMPORTANT ***********************\nTo make this policy package active, execute:\n\nsemodule -i ${o.M}.pp\n\n`); return 0; } c.out(rules.length ? `\n\n#============= ${(rules[0].split(' ')[1])} ==============\n` + rules.join('\n') + '\n' : ''); };
CMD.aureport = c => { if (c.env.user !== 'root') return { e: 'Error opening config file (Permission denied)\nNOTE - using built-in logs: /var/log/audit/audit.log\nError opening /var/log/audit/audit.log (Permission denied)\n', code: 1 }; if (c.a.includes('-a') || c.a.includes('--avc')) { c.out('\nAVC Report\n===============================================================\n# date time comm subj syscall class permission obj result event\n===============================================================\n' + c.s.avc.map((l, i) => `${i + 1}. 12/02/2026 09:12:00 ${(l.match(/comm="(\w+)"/) || [])[1]} ${(l.match(/scontext=(\S+)/) || [])[1]} 257 ${(l.match(/tclass=(\w+)/) || [])[1]} ${(l.match(/\{\s*([^}]+?)\s*\}/) || [])[1]} ${(l.match(/tcontext=(\S+)/) || [])[1]} denied ${533 + i}`).join('\n') + '\n'); return 0; } c.out(`\nSummary Report\n======================\nRange of time in logs: 12/02/2026 08:58:00.120 - 12/02/2026 09:12:00.412\nSelected time for report: 12/02/2026 08:58:00 - 12/02/2026 09:12:00.412\nNumber of changes in configuration: 12\nNumber of changes to accounts, groups, or roles: ${Object.keys(c.s.users).filter(u => c.s.users[u].uid >= 1000).length}\nNumber of logins: 1\nNumber of failed logins: 0\nNumber of authentications: 3\nNumber of failed authentications: 0\nNumber of users: 2\nNumber of terminals: 4\nNumber of host names: 1\nNumber of executables: 9\nNumber of commands: 7\nNumber of files: 0\nNumber of AVC's: ${c.s.avc.length}\nNumber of MAC events: 10\nNumber of failed syscalls: 0\nNumber of anomaly events: 0\nNumber of responses to anomaly events: 0\nNumber of crypto events: 18\nNumber of integrity events: 0\nNumber of virt events: 0\nNumber of keys: 0\nNumber of process IDs: 74\nNumber of events: 912\n\n`); };
CMD.fixfiles = c => { rootMsg(c, 'fixfiles: Permission denied'); const s = c.s; const a = c.a.slice(); const F = a.includes('-F'); const act = a.filter(x => x[0] !== '-')[0]; if (act === 'onboot') { writeFile(s, null, '/.autorelabel', F ? '-F \n' : ''); c.out('System will relabel on next boot\n'); return 0; } if (act === 'restore' || act === 'relabel' || act === 'verify' || act === 'check') { const paths = a.filter(x => x[0] !== '-').slice(1); const ps = paths.length ? paths.map(p => P(c, p)) : ['/']; const changes = []; for (const p of ps) { const pre = p === '/' ? '/' : p + '/'; for (const k in s.fs) if (k === p || k.startsWith(pre)) { const n = s.ino[s.fs[k]]; if (!n) continue; const want = policyCtx(s, k); if (n.ctx !== want) { changes.push([k, n.ctx, want]); if (act !== 'verify' && act !== 'check') n.ctx = want; } } } if (act === 'verify' || act === 'check' || a.includes('-v')) for (const [k, f, t] of changes) c.line(`${act === 'verify' || act === 'check' ? 'Would relabel' : 'Relabeled'} ${k} from system_u:object_r:${f}:s0 to system_u:object_r:${t}:s0`); return 0; } return { e: 'usage:  fixfiles [-v] [-F] [-f] relabel\nusage:  fixfiles [-v] [-F] [-B | -N time ] { check | restore | verify } [[dir/file] ... ]\nusage:  fixfiles [-F] [-B] onboot\n', code: 1 }; };
CMD.load_policy = c => { rootMsg(c, 'load_policy:  Can\'t load policy:  Permission denied'); return 0; };
CMD.matchpathcon = CMD.matchpathcon || (c => { for (const f of c.a.filter(x => x[0] !== '-')) c.line(`${P(c, f)}\tsystem_u:object_r:${policyCtx(c.s, P(c, f))}:s0`); });

// ---------- systemd extras ----------
const _systemctl = CMD.systemctl;
CMD.systemctl = c => {
  const s = c.s; const { o, rest } = getopt(c.a, 'alqt:p:P:', { now: 0, type: 1, all: 0, 'no-pager': 0, quiet: 0, failed: 0, user: 0, force: 0, property: 1, value: 0, state: 1, full: 0, 'plain': 0, 'no-legend': 0 });
  const sub = rest[0]; const units = rest.slice(1); const k = u => u.endsWith('.timer') || u.endsWith('.socket') || u.endsWith('.target') ? u : unitKey(u); const disp = u => /\.(timer|socket|target)$/.test(u) ? u : unitKey(u) + '.service';
  const root = () => { if (c.env.user !== 'root') throw err('Failed to ' + sub + ': Access denied (run as root or with sudo)'); };
  switch (sub) {
    case undefined: return _systemctl(Object.assign(c, { a: ['list-units'].concat(c.a) }));
    case 'show': { const u = units[0]; const st = u ? s.svc[k(u)] || { en: false, act: false } : null; const props = u ? { Id: disp(u), Names: disp(u), Description: SVC_DESC[unitKey(u)] || u, LoadState: st ? 'loaded' : 'not-found', ActiveState: st.act ? 'active' : st.failed ? 'failed' : 'inactive', SubState: st.act ? 'running' : 'dead', UnitFileState: st.masked ? 'masked' : st.static ? 'static' : st.en ? 'enabled' : 'disabled', MainPID: st.act ? String(2000 + (unitKey(u).length * 37) % 900) : '0', Restart: 'on-failure', User: '', FragmentPath: `/usr/lib/systemd/system/${disp(u)}`, WantedBy: 'multi-user.target' } : { Version: '257-9.el10', Architecture: 'x86-64', DefaultStandardOutput: 'journal', SystemState: s.emergency ? 'degraded' : 'running', NNames: '312' }; const want = arr(o.p).concat(arr(o.property)).flatMap(x => String(x).split(',')).filter(Boolean); const keys = want.length ? want : Object.keys(props); for (const key of keys) if (props[key] != null || want.length) c.line(o.value ? (props[key] || '') : `${key}=${props[key] || ''}`); return 0; }
    case 'list-dependencies': { const t = units[0] || 'default.target'; const en = Object.entries(s.svc).filter(([, v]) => v.en && !v.static).map(([n]) => n); c.out(`${t === 'default.target' ? s.defTarget : t}\n` + en.sort().map((n, i) => `${i === en.length - 1 ? '└─' : '├─'}${s.svc[n].act ? '●' : '○'} ${disp(n)}`).join('\n') + (en.length ? '\n' : '')); return 0; }
    case 'reenable': root(); _systemctl(Object.assign({}, c, { a: ['disable'].concat(units) })); return _systemctl(Object.assign(c, { a: ['enable'].concat(units) }));
    case 'kill': root(); for (const u of units) { const st = s.svc[k(u)]; if (st) st.act = false; } return 0;
    case 'reset-failed': root(); for (const v of Object.values(s.svc)) if (!units.length || units.some(u => s.svc[k(u)] === v)) v.failed = false; return 0;
    case 'daemon-reexec': root(); s.unitDirty = false; return 0;
    case 'preset': case 'preset-all': root(); return 0;
    case 'revert': root(); for (const u of units) { rmPath(s, `/etc/systemd/system/${disp(u)}.d`); const st = s.svc[k(u)]; if (st) st.masked = false; c.line(`Removed "/etc/systemd/system/${disp(u)}.d".`); } return 0;
    case 'rescue': case 'emergency': case 'default': root(); return { o: `(the simulator keeps your shell open instead of switching to ${sub === 'default' ? s.defTarget : sub + '.target'})\n` };
    case 'list-sockets': c.out('LISTEN                          UNIT                  ACTIVATES\n/run/dbus/system_bus_socket     dbus.socket           dbus-broker.service\n/run/systemd/journal/socket     systemd-journald.socket systemd-journald.service\n' + (s.svc['cockpit.socket'] && s.svc['cockpit.socket'].act ? '[::]:9090                       cockpit.socket        cockpit.service\n' : '') + '\n'); return 0;
    case 'help': return _systemctl(Object.assign(c, { a: ['status'].concat(units) }));
    case 'suspend': case 'hibernate': case 'hybrid-sleep': return { e: `(${sub} is not available on this virtual machine)\n`, code: 1 };
  }
  return _systemctl(c);
};
CMD.chkconfig = c => { const [svc, st] = c.a.filter(x => x[0] !== '-'); if (!svc || c.a.includes('--list')) { c.out('\nNote: This output shows SysV services only and does not include native\n      systemd services. SysV configuration data might be overridden by native\n      systemd configuration.\n\n      If you want to list systemd services use \'systemctl list-unit-files\'.\n      To see services enabled on particular target use\n      \'systemctl list-dependencies [target]\'.\n\n'); return 0; } if (!st) return subRun(c, ['systemctl', 'is-enabled', svc]); const act = /^on$/i.test(st) ? 'enable' : /^off$/i.test(st) ? 'disable' : null; if (!act) return { e: `chkconfig: invalid state '${st}'\n`, code: 1 }; const r = subRun(c, ['systemctl', act, svc]); return Object.assign({}, r, { e: `Note: Forwarding request to 'systemctl ${act} ${unitKey(svc)}.service'.\n` + (r.e || '') }); };
CMD['systemd-analyze'] = c => { const s = c.s; const sub = c.a[0] || 'time'; switch (sub) { case 'time': c.out(`Startup finished in 1.402s (kernel) + 2.311s (initrd) + 8.915s (userspace) = 12.629s \n${s.defTarget} reached after 8.877s in userspace.\n`); return 0; case 'blame': c.out('5.012s NetworkManager-wait-online.service\n1.802s tuned.service\n1.177s firewalld.service\n 912ms dnf-makecache.service\n 701ms sssd.service\n 402ms chronyd.service\n 331ms sshd.service\n 214ms systemd-journald.service\n'); return 0; case 'critical-chain': c.out(`The time when unit became active or started is printed after the "@" character.\nThe time the unit took to start is printed after the "+" character.\n\n${s.defTarget} @8.877s\n└─multi-user.target @8.876s\n  └─tuned.service @7.071s +1.802s\n    └─network.target @7.066s\n      └─NetworkManager.service @6.902s +161ms\n        └─basic.target @6.881s\n`); return 0; case 'calendar': { const spec = c.a.slice(1).join(' '); if (!spec) return { e: 'Too few arguments.\n', code: 1 }; const m = spec.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?/); const daily = /^(daily|midnight)$/.test(spec); const hourly = spec === 'hourly'; const weekly = spec === 'weekly'; if (!m && !daily && !hourly && !weekly && !/^(monthly|yearly|annually|minutely|quarterly)$/.test(spec) && !/^(\*|[\d*-]+-[\d*]+-[\d*]+)/.test(spec) && !/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun)/.test(spec)) return { e: `Failed to parse calendar specification '${spec}': Invalid argument\nHint: this expression is a valid timestamp. Use 'systemd-analyze timestamp "${spec}"' instead?\n`, code: 1 }; const norm = daily ? '*-*-* 00:00:00' : hourly ? '*-*-* *:00:00' : weekly ? 'Mon *-*-* 00:00:00' : m ? `${spec.replace(/\s*\d{1,2}:\d{2}(:\d{2})?.*$/, '').trim() || '*-*-*'} ${String(m[1]).padStart(2, '0')}:${m[2]}:${m[3] || '00'}` : spec; const next = nextCalendar(spec); c.out(`  Original form: ${spec}\nNormalized form: ${norm}\n    Next elapse: ${next}\n       (in UTC): ${next.replace(/PST$/, 'UTC')}\n       From now: ${m ? '14h left' : '14h left'}\n`); return 0; } case 'verify': { let code = 0; for (const f of c.a.slice(1)) { const t = tryRead(s, P(c, f)) || tryRead(s, '/etc/systemd/system/' + f); if (t == null) { c.err(`Failed to prepare filename ${f}: No such file or directory\n`); code = 1; continue; } if (/\.service$/.test(f) && !/^\s*ExecStart\s*=/m.test(t) && !/Type\s*=\s*oneshot/.test(t)) { c.err(`${basename(f)}: Service has no ExecStart=, ExecStop=, or SuccessAction=. Refusing.\n`); code = 1; } } return code; } case 'timespan': c.out(`Original: ${c.a[1]}\n      μs: 0\n   Human: ${c.a[1]}\n`); return 0; case 'security': c.out('UNIT                                 EXPOSURE PREDICATE HAPPY\nNetworkManager.service                    7.8 EXPOSED   🙁\nchronyd.service                           3.5 OK        🙂\nsshd.service                              9.6 UNSAFE    😨\n'); return 0; default: return { e: `Unknown command verb '${sub}'.\n`, code: 1 }; } };
CMD['systemd-run'] = c => { const s = c.s; const { o, rest } = getopt(c.a, 'tPqu:', { 'on-calendar': 1, 'on-active': 1, 'on-boot': 1, unit: 1, user: 0, scope: 0, pty: 0, wait: 0, collect: 0, quiet: 0, property: 1, 'timer-property': 1, uid: 1 }); if (!rest.length) return { e: 'Command line to execute required.\n', code: 1 }; if (c.env.user !== 'root' && !o.user) return { e: 'Failed to start transient service unit: Access denied\n', code: 1 }; const name = o.unit || o.u || `run-r${rhex(32)}`; if (o['on-calendar'] || o['on-active'] || o['on-boot']) { s.svc[name + '.timer'] = { en: false, act: true, transient: true }; c.err(`Running timer as unit: ${name}.timer\nWill run service as unit: ${name}.service\n`); return 0; } if (o.scope) { const r = subRun(c, rest); return Object.assign({}, r, { e: `Running as unit: ${name}.scope; invocation ID: ${rhex(32)}\n` + (r.e || '') }); } const r = subRun(c, rest); s.log.push({ u: name, m: `${rest[0]}[${2600 + s.log.length}]: ${(r.o || '').trim().split('\n')[0] || ''}`, t: s.clock }); c.err(`Running as unit: ${name}.service; invocation ID: ${rhex(32)}\n`); if (o.P || o.pty || o.t || o.wait) { c.out(r.o || ''); c.err(r.e || ''); } return 0; };
CMD['systemd-cat'] = c => { const { o, rest } = getopt(c.a, 't:p:', { identifier: 1, priority: 1 }); const tag = o.t || o.identifier || (rest[0] ? basename(rest[0]) : 'cat'); let text = c.in || ''; if (rest.length) { const r = subRun(c, rest); text = (r.o || '') + (r.e || ''); } for (const l of linesOf(text)) c.s.log.push({ u: tag, m: `${tag}[${2700 + c.s.log.length}]: ${l}`, t: c.s.clock }); };
CMD['systemd-tmpfiles'] = c => { const s = c.s; const { o, rest } = getopt(c.a, '', { create: 0, clean: 0, remove: 0, boot: 0, prefix: 1, 'cat-config': 0 }); if (o['cat-config']) { const files = (get(s, '/etc/tmpfiles.d') ? children(s, '/etc/tmpfiles.d') : []).filter(f => f.endsWith('.conf')); for (const f of files) c.out(`# /etc/tmpfiles.d/${f}\n${tryRead(s, '/etc/tmpfiles.d/' + f)}\n`); return 0; } if (!o.create && !o.clean && !o.remove) return { e: 'You need to specify at least one of --clean, --create, or --remove.\n', code: 1 }; if (c.env.user !== 'root') return { e: 'Failed to create directory or subvolume: Permission denied\n', code: 1 }; const files = rest.length ? rest.map(f => P(c, f)) : (get(s, '/etc/tmpfiles.d') ? children(s, '/etc/tmpfiles.d').filter(f => f.endsWith('.conf')).map(f => '/etc/tmpfiles.d/' + f) : []); let code = 0; for (const f of files) { const t = tryRead(s, f); if (t == null) { c.err(`Failed to open '${f}': No such file or directory\n`); code = 1; continue; } for (const l of linesOf(t)) { const x = l.trim(); if (!x || x[0] === '#') continue; const [ty, path, mode, user, group, age] = x.split(/\s+/); if (!path) continue; if (/^[dD]$/.test(ty) && o.create) { if (!get(s, path)) mkdirp(s, null, path); const n = get(s, path); if (mode && mode !== '-') n.mode = (n.mode & ~0o7777) | parseInt(mode, 8); if (user && user !== '-' && s.users[user]) n.u = user; if (group && group !== '-' && s.groups[group]) n.g = group; n.ctx = policyCtx(s, path); if (ty === 'D' && o.remove) for (const ch of children(s, path)) rmPath(s, jp(path, ch)); } else if (/^[fF]$/.test(ty) && o.create) { if (!get(s, path) || ty === 'F') writeFile(s, null, path, ''); const n = get(s, path); if (mode && mode !== '-') n.mode = (n.mode & ~0o7777) | parseInt(mode, 8); if (user && user !== '-' && s.users[user]) n.u = user; } else if (/^[rR]$/.test(ty) && o.remove) rmPath(s, path); else if (/^[dD]$/.test(ty) && o.clean && age && age !== '-') { /* aging: nothing old in a fresh VM */ } } } return code; };
CMD.coredumpctl = c => { if ((c.a[0] || 'list') === 'list') return { e: 'No coredumps found.\n', code: 1 }; return { e: 'No match found.\n', code: 1 }; };
CMD['systemd-escape'] = c => { const { o, rest } = getopt(c.a, 'pu', { path: 0, unescape: 0, suffix: 1, template: 1, mangle: 0 }); for (const x of rest) { let v; if (o.u || o.unescape) v = x.replace(/\\x([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16))).replace(/-/g, '/'); else { const src = o.p || o.path ? x.replace(/^\/+|\/+$/g, '').replace(/\/+/g, '/') || '/' : x; v = src === '/' && (o.p || o.path) ? '-' : [...src].map((ch, i) => ch === '/' ? '-' : /[A-Za-z0-9:_]/.test(ch) || (ch === '.' && i) ? ch : '\\x' + ch.charCodeAt(0).toString(16).padStart(2, '0')).join(''); if (o.suffix) v += '.' + o.suffix; if (o.template) v = o.template.replace('@', '@' + v); } c.line(v); } };
CMD.localectl = c => { const s = c.s; const sub = c.a[0] || 'status'; const lang = () => ((tryRead(s, '/etc/locale.conf') || 'LANG=en_US.UTF-8').match(/LANG=(\S+)/) || [, 'en_US.UTF-8'])[1]; switch (sub) { case 'status': c.out(`System Locale: LANG=${lang()}\n    VC Keymap: ${s.keymap || 'us'}\n   X11 Layout: ${s.keymap || 'us'}\n`); return 0; case 'list-locales': c.out(['C.UTF-8', 'en_GB.UTF-8', 'en_PH.UTF-8', 'en_US.UTF-8', 'fil_PH.UTF-8', 'ja_JP.UTF-8'].join('\n') + '\n'); return 0; case 'list-keymaps': c.out(['de', 'es', 'fr', 'gb', 'jp106', 'us', 'us-acentos'].join('\n') + '\n'); return 0; case 'set-locale': rootMsg(c, 'Failed to issue method call: Access denied'); { const v = (c.a[1] || '').replace(/^LANG=/, ''); if (!v) return { e: 'Failed to issue method call: Invalid locale\n', code: 1 }; writeFile(s, null, '/etc/locale.conf', `LANG=${v}\n`); return 0; } case 'set-keymap': case 'set-x11-keymap': rootMsg(c, 'Failed to issue method call: Access denied'); s.keymap = c.a[1] || 'us'; writeFile(s, null, '/etc/vconsole.conf', `KEYMAP=${s.keymap}\nFONT=eurlatgr\n`); return 0; default: return { e: `Unknown command verb '${sub}'.\n`, code: 1 }; } };
CMD.locale = c => { const lang = ((tryRead(c.s, '/etc/locale.conf') || 'LANG=en_US.UTF-8').match(/LANG=(\S+)/) || [, 'en_US.UTF-8'])[1]; if (c.a.includes('-a')) return c.out('C\nC.utf8\nen_PH.utf8\nen_US.utf8\nPOSIX\n'); c.out(`LANG=${lang}\n` + ['LC_CTYPE', 'LC_NUMERIC', 'LC_TIME', 'LC_COLLATE', 'LC_MONETARY', 'LC_MESSAGES', 'LC_PAPER', 'LC_NAME', 'LC_ADDRESS', 'LC_TELEPHONE', 'LC_MEASUREMENT', 'LC_IDENTIFICATION'].map(k => `${k}="${lang}"`).join('\n') + '\nLC_ALL=\n'); };

// ---------- boot / initramfs ----------
CMD.dracut = c => { rootMsg(c, 'dracut: Cannot write to /boot: Permission denied'); if (c.a.includes('--list-modules')) return c.out('bash\nsystemd\nsystemd-initrd\ni18n\nlvm\ndm\nkernel-modules\nxfs\nresume\nrootfs-block\nterminfo\nudev-rules\nbase\nfs-lib\nshutdown\n'); const f = c.a.filter(x => x[0] !== '-')[0] || `/boot/initramfs-${KVER}.img`; if (get(c.s, f) && !c.a.includes('-f') && !c.a.includes('--force') && !c.a.includes('--regenerate-all')) return { e: `dracut[F]: Will not override existing initramfs (${f}) without --force\n`, code: 1 }; if (c.a.includes('-v') || c.a.includes('--verbose')) c.err(`dracut[I]: Executing: /usr/bin/dracut ${c.a.join(' ')}\ndracut[I]: *** Including module: bash ***\ndracut[I]: *** Including module: systemd ***\ndracut[I]: *** Including module: lvm ***\ndracut[I]: *** Creating image file '${f}' ***\ndracut[I]: *** Creating initramfs image file '${f}' done ***\n`); return 0; };
CMD.lsinitrd = c => { const f = c.a.filter(x => x[0] !== '-')[0] || `/boot/initramfs-${KVER}.img`; c.out(`Image: ${f}: 38M\n========================================================================\nEarly CPIO image\n========================================================================\ndrwxr-xr-x   3 root     root            0 Dec  2 08:50 .\n-rw-r--r--   1 root     root            2 Dec  2 08:50 early_cpio\n========================================================================\nVersion: dracut-103-3.el10\n\nArguments:  --kver '${KVER}' -f\n\ndracut modules:\nbash\nsystemd\nsystemd-initrd\nlvm\ndm\nkernel-modules\nxfs\nrootfs-block\nbase\nfs-lib\n========================================================================\n`); };
CMD['grub2-install'] = c => { rootMsg(c, 'grub2-install: error: failed to get canonical path of `/boot/grub2\'.'); if (c.a.some(x => x === '/dev/vda')) return { o: 'Installing for i386-pc platform.\nInstallation finished. No error reported.\n' }; return { e: 'grub2-install: error: install device isn\'t specified.\n', code: 1 }; };
CMD.efibootmgr = c => ({ e: 'EFI variables are not supported on this system.\n', code: 2 });
CMD['grub2-editenv'] = CMD['grub2-editenv'] || (c => { if (c.a[1] === 'list') return c.out(`saved_entry=${(c.s.boot && c.s.boot.def) || 0}\nkernelopts=root=/dev/mapper/rhel-root ro crashkernel=1G-4G:192M,4G-64G:256M,64G-:512M resume=/dev/mapper/rhel-swap rd.lvm.lv=rhel/root rd.lvm.lv=rhel/swap rhgb quiet ${c.s.cmdline || ''}\nboot_success=1\n`); return 0; });
CMD.sshd = c => { if (c.a.includes('-t') || c.a.includes('-T')) { const t = tryRead(c.s, '/etc/ssh/sshd_config') || ''; const bad = linesOf(t).map((l, i) => [l.trim(), i + 1]).filter(([l]) => l && l[0] !== '#' && !/^(Include|Port|ListenAddress|PermitRootLogin|PasswordAuthentication|PubkeyAuthentication|AuthorizedKeysFile|ChallengeResponseAuthentication|KbdInteractiveAuthentication|UsePAM|X11Forwarding|PrintMotd|Subsystem|AllowUsers|AllowGroups|DenyUsers|DenyGroups|ClientAliveInterval|ClientAliveCountMax|MaxAuthTries|LoginGraceTime|Banner|Match|HostKey|SyslogFacility|LogLevel|AcceptEnv|PermitEmptyPasswords|GSSAPIAuthentication|UseDNS|MaxSessions|AllowTcpForwarding|ForceCommand|ChrootDirectory)\b/i.test(l)); if (bad.length) return { e: bad.map(([l, n]) => `/etc/ssh/sshd_config: line ${n}: Bad configuration option: ${l.split(/\s+/)[0]}`).join('\n') + '\n/etc/ssh/sshd_config: terminating, 1 bad configuration options\n', code: 255 }; if (c.a.includes('-T')) c.out(`port ${(t.match(/^\s*Port\s+(\d+)/mi) || [, '22'])[1]}\npermitrootlogin ${((t.match(/^\s*PermitRootLogin\s+(\S+)/mi) || [, 'prohibit-password'])[1]).toLowerCase()}\npasswordauthentication ${((t.match(/^\s*PasswordAuthentication\s+(\S+)/mi) || [, 'yes'])[1]).toLowerCase()}\npubkeyauthentication yes\nusepam yes\n`); return 0; } return { e: 'sshd re-exec requires execution with an absolute path\n', code: 1 }; };
CMD['needs-restarting'] = c => { if (c.a.includes('-r') || c.a.includes('--reboothint')) return c.out('No core libraries or services have been updated since boot-up.\nReboot should not be necessary.\n'); if (c.a.includes('-s') || c.a.includes('--services')) return 0; };

// ---------- package-manager aliases / NFS / firewalld offline ----------
CMD.dnf5 = c => CMD.dnf(c);
CMD['yum-config-manager'] = c => CMD.dnf(Object.assign(c, { a: ['config-manager'].concat(c.a.map(x => x === '--enable' ? '--set-enabled' : x === '--disable' ? '--set-disabled' : x)) }));
CMD.exportfs = c => { const s = c.s; if (!pkgInstalled(s, 'nfs-utils')) return { e: 'bash: exportfs: command not found\n', code: 127 }; rootMsg(c, 'exportfs: could not open /var/lib/nfs/.etab.lock for locking: errno 13 (Permission denied)'); const ex = linesOf(tryRead(s, '/etc/exports') || '').concat((get(s, '/etc/exports.d') ? children(s, '/etc/exports.d').filter(f => f.endsWith('.exports')).flatMap(f => linesOf(tryRead(s, '/etc/exports.d/' + f) || '')) : [])).map(l => l.replace(/#.*/, '').trim()).filter(Boolean); for (const l of ex) { const p = l.split(/\s+/)[0]; if (!get(s, p)) c.err(`exportfs: Failed to stat ${p}: No such file or directory\n`); } if (c.a.some(x => /v/.test(x))) c.out(ex.map(l => { const [p, ...cl] = l.split(/\s+/); return cl.map(x => `${p.padEnd(15)}\t${x.replace(/\(.*/, '')}(${(x.match(/\((.*)\)/) || [, 'ro'])[1]},sync,wdelay,hide,no_subtree_check,sec=sys,secure,root_squash,no_all_squash)`).join('\n'); }).join('\n') + (ex.length ? '\n' : '')); return 0; };
CMD['firewall-offline-cmd'] = c => { rootMsg(c, 'You need to be root to run firewall-offline-cmd.'); const s = c.s; const was = s.fw.running; s.fw.running = true; try { const a = c.a.filter(x => x !== '--permanent'); const q = a.some(x => /^--(list|get|query|info|state)/.test(x)); const r = runCmd(s, c.env, ['firewall-cmd'].concat(q ? a.concat('--permanent') : ['--permanent'].concat(a)), c.in, c.io); return r; } finally { s.fw.running = was; } };
CMD.podman = c => { const sub = c.a[0]; switch (sub) { case 'version': case '--version': case '-v': return c.line('podman version 5.4.0'); case 'ps': c.line('CONTAINER ID  IMAGE       COMMAND     CREATED     STATUS      PORTS       NAMES'); return 0; case 'images': c.line('REPOSITORY  TAG         IMAGE ID    CREATED     SIZE'); return 0; case 'info': c.out('host:\n  arch: amd64\n  os: linux\n  distribution:\n    distribution: rhel\n    version: "10.0"\nversion:\n  Version: 5.4.0\n'); return 0; case 'pull': case 'run': case 'login': case 'search': return { e: `Error: initializing source docker://${c.a.filter(x => x[0] !== '-')[1] || 'registry.access.redhat.com'}: pinging container registry: Get "https://registry.lab.example.com/v2/": dial tcp: lookup registry.lab.example.com: no such host\n(containers are not part of the RHEL 10 EX200 objectives — podman is a stub here)\n`, code: 125 }; default: return { e: `Error: unrecognized command \`podman ${sub || ''}\`\nTry 'podman --help' for more information\n`, code: 125 }; } };
CMD.tmux = c => ({ e: '(tmux sessions are not simulated — the lab terminal is a single pts)\n', code: 1 });
CMD.updatedb = c => { rootMsg(c, 'updatedb: can not open a temporary file for `/var/lib/mlocate/mlocate.db\''); return 0; };
CMD.whereis = c => { for (const n of c.a.filter(x => x[0] !== '-')) { const bin = CMD[n] ? (/^(user|group|semanage|restorecon|fdisk|parted|mkfs|mkswap|swap|lv|vg|pv|grubby|tuned|xfs_|sysctl|ip$|ss$|sshd|fsck|mount|umount|modprobe|dracut)/.test(n) ? '/usr/sbin/' : '/usr/bin/') + n : null; c.line(`${n}:${bin ? ' ' + bin : ''}${MAN[n] || CMD[n] ? ` /usr/share/man/man${/^(user|group|semanage|mount|fdisk|lv|vg|pv|sysctl|systemctl)/.test(n) ? 8 : 1}/${n}.${/^(user|group|semanage|mount|fdisk|lv|vg|pv|sysctl)/.test(n) ? 8 : 1}.gz` : ''}`); } };
CMD.apropos = CMD.apropos || (c => { const k = (c.a[0] || '').toLowerCase(); const hits = Object.keys(MAN).filter(n => n.includes(k) || (MAN[n][0] || '').toLowerCase().includes(k)); if (!hits.length) return { e: `${k}: nothing appropriate.\n`, code: 16 }; c.out(hits.sort().map(n => `${n} (8)${' '.repeat(Math.max(1, 20 - n.length))}- ${MAN[n][0]}`).join('\n') + '\n'); });

// ---- 13-complete.js ----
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

// ---- 14-peers.js ----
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

// ---- 15-docs.js ----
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

return API;
})();
if (typeof module !== "undefined") module.exports = RH;
