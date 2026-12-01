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
