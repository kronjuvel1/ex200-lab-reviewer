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
