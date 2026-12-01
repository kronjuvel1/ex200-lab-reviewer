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
