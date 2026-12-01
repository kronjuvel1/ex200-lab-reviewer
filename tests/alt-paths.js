// Alternative methods must pass; classic mistakes must fail. Also covers interactive prompts and GRUB recovery.
global.RH = require('../engine.js'); const LAB = require('../tasks.js');
let bad = 0; const X = RH._;
const mk = id => { const t = LAB.make(id, 0); return { t, s: LAB.practiceMachine(t) }; };
function feed(s, cmd, answers) { let r = RH.run(s, cmd); for (const a of answers || []) { if (!r.pending) throw new Error('no prompt for ' + a + ' in ' + cmd); r = RH.answer(s, r.pending, a); } return r; }
function expect(name, { t, s }, want) { const g = RH.grade(s, t); const ok = g.pass === want; if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + name + (ok ? '' : '\n' + g.items.map(i => '     ' + (i.live ? '✓' : '✗') + (i.boot === false ? '✗b' : '') + ' ' + i.label).join('\n') + (g.bootErrs.length ? '\n     boot: ' + g.bootErrs.join('; ') : ''))); }
let c;
c = mk('swap-part'); feed(c.s, 'fdisk /dev/vdb', ['g', 'n', '', '', '+512M', 't', 'swap', 'w']); ['mkswap /dev/vdb1', 'echo "/dev/vdb1 none swap defaults 0 0" >> /etc/fstab', 'swapon -a'].forEach(x => RH.run(c.s, x)); expect('swap via interactive fdisk', c, true);
c = mk('swap-part'); ['parted -s /dev/vdb mklabel gpt mkpart s linux-swap 1MiB 513MiB', 'mkswap /dev/vdb1', 'swapon /dev/vdb1'].forEach(x => RH.run(c.s, x)); expect('swap without fstab (mistake)', c, false);
c = mk('tar-bz2'); RH.run(c.s, 'tar -cf /root/backup.tar.bz2 /usr/local'); expect('tar without -j (mistake)', c, false);
c = mk('se-fcontext'); RH.run(c.s, 'chcon -R -t httpd_sys_content_t /srv/web'); expect('chcon only (mistake)', c, false);
c = mk('se-enforcing'); RH.run(c.s, 'setenforce 1'); expect('setenforce only (mistake)', c, false);
c = mk('lvm-new'); feed(c.s, 'fdisk /dev/vdb', ['g', 'n', '', '', '+2G', 't', 'lvm', 'w']); ['pvcreate /dev/vdb1', 'vgcreate -s 16M datavg /dev/vdb1', 'lvcreate -n datalv -l 50 datavg', 'mkfs.ext4 /dev/datavg/datalv', 'mkdir /mnt/data', 'echo "/dev/datavg/datalv /mnt/data ext4 defaults 0 0" >> /etc/fstab', 'mount -a'].forEach(x => RH.run(c.s, x)); expect('LVM mounted by device name instead of UUID (mistake)', c, false);
c = mk('cron'); let r = RH.run(c.s, 'crontab -e -u natasha'); RH.saveEdit(c.s, r.edit, '23 14 * * * logger "RHCSA daily"\n'); expect('crontab -e', c, true);
c = mk('at'); RH.run(c.s, 'dnf install -y at'); RH.run(c.s, 'systemctl enable --now atd'); feed(c.s, 'at 23:00', ['touch /root/at-done', '']); expect('at, interactive', c, true);
c = mk('uid'); RH.run(c.s, 'useradd -u 3456 -c "Alex Admin" alex'); feed(c.s, 'passwd alex', ['redhat', 'redhat']); expect('passwd, interactive', c, true);
c = mk('users'); ['groupadd sysmgrs', 'useradd natasha', 'useradd harry', 'usermod -aG sysmgrs natasha', 'usermod -aG sysmgrs harry', 'useradd -s /bin/false sarah', "echo -e 'natasha:flectrag\\nharry:flectrag\\nsarah:flectrag' | chpasswd"].forEach(x => RH.run(c.s, x)); expect('users via usermod -aG + chpasswd', c, true);
c = mk('script-greet'); RH.run(c.s, "cat > /usr/local/bin/greet <<'EOF'\n#!/bin/bash\nif [ \"$1\" = me ]; then echo you; elif [ \"$1\" = you ]; then echo me; else echo 'Usage: greet me|you'; exit 1; fi\nEOF"); RH.run(c.s, 'chmod 755 /usr/local/bin/greet'); expect('greet with if/elif', c, true);
c = mk('timer'); RH.run(c.s, 'printf "[Service]\\nType=oneshot\\nExecStart=/usr/local/bin/cleanup.sh\\n" > /etc/systemd/system/cleanup.service'); r = RH.run(c.s, 'vim /etc/systemd/system/cleanup.timer'); RH.saveEdit(c.s, r.edit, '[Timer]\nOnCalendar=02:00\n[Install]\nWantedBy=timers.target\n'); ['systemctl daemon-reload', 'systemctl enable --now cleanup.timer'].forEach(x => RH.run(c.s, x)); expect('timer via editor, OnCalendar=02:00', c, true);
// GRUB recovery
const rec = (edit, cmds, label, want) => { const c2 = mk('root-recover'); let r2 = RH.hardReset(c2.s, true); r2 = RH.answer(c2.s, r2.pending, 'e'); RH.saveEdit(c2.s, r2.edit, edit(r2.edit.content)); for (const x of cmds) { let q = RH.run(c2.s, x); while (q.pending) q = RH.answer(c2.s, q.pending, 'RedHat10!'); } expect(label, c2, want); };
rec(t => t.replace(' ro ', ' rw ').replace(' rhgb quiet', '').replace(/(linux[^\n]*)/, '$1 init=/bin/bash'), ['passwd', 'touch /.autorelabel', 'exec /sbin/init'], 'root recovery: init=/bin/bash', true);
rec(t => t.replace(/(linux[^\n]*)/, '$1 rd.break'), ['mount -o remount,rw /sysroot', 'chroot /sysroot', 'passwd', 'touch /.autorelabel', 'exit', 'exit'], 'root recovery: rd.break', true);
rec(t => t.replace(' ro ', ' rw ').replace(/(linux[^\n]*)/, '$1 init=/bin/bash'), ['passwd', 'exec /sbin/init'], 'root recovery without relabel (mistake)', false);
rec(t => t.replace(/(linux[^\n]*)/, '$1 init=/bin/bash'), ['passwd', 'touch /.autorelabel', 'exec /sbin/init'], 'root recovery with / still read-only (mistake)', false);
// shell features
const s = RH.newMachine(); const out = l => RH.run(s, l).out.map(x => x.s).join('');
const sh = [['case x in a|x) echo hit;; *) echo miss;; esac', 'hit\n'], ['f() { echo "a$1"; return 4; }; f b; echo $?', 'ab\n4\n'], ['printf "1\\n2\\n3\\n" | while read n; do echo $((n*2)); done | tail -1', '6\n'], ['v=/a/b.tar.gz; echo ${v##*/} ${v%%.*}', 'b.tar.gz /a/b\n']];
for (const [cmd, want] of sh) { const got = out(cmd); const ok = got === want; if (!ok) bad++; console.log((ok ? 'ok   ' : 'FAIL ') + 'shell: ' + cmd + (ok ? '' : `  → ${JSON.stringify(got)}`)); }
console.log(bad ? `${bad} failing` : 'all passed'); process.exit(bad ? 1 : 0);
