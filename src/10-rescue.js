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
