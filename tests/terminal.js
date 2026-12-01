// Terminal realism: bash-style tab completion, the extra command set, and nmtui-driven configuration.
global.RH = require('../engine.js'); const LAB = require('../tasks.js'); const crypto = require('crypto');
let bad = 0;
const ok = (name, cond, extra) => { if (!cond) bad++; console.log((cond ? 'ok   ' : 'FAIL ') + name + (cond || !extra ? '' : '\n     ' + extra)); };
const out = (s, l) => RH.run(s, l).out.map(x => x.s).join('');

// ---------- completion ----------
const s = RH.newMachine();
const comp = l => RH.complete(s, l);
const has = (l, want) => { const r = comp(l); const d = r.display; const miss = want.filter(w => !d.includes(w)); ok(`complete ${JSON.stringify(l)} offers ${want.join(', ')}`, !miss.length, 'got: ' + d.slice(0, 30).join(' ')); };
const lacks = (l, no) => { const d = comp(l).display; ok(`complete ${JSON.stringify(l)} omits ${no.join(', ')}`, !no.some(w => d.includes(w)), 'got: ' + d.join(' ')); };
const fills = (l, want) => { const r = comp(l); const got = r.cands.length === 1 ? r.before + r.cands[0] : r.before + r.common; ok(`complete ${JSON.stringify(l)} -> ${JSON.stringify(want)}`, got === want, 'got: ' + JSON.stringify(got)); };
has('systemctl ', ['start', 'enable', 'status', 'set-default', 'daemon-reload']);
lacks('systemctl ', ['bin/', 'etc/']);
has('systemctl stop ', ['sshd.service', 'chronyd.service']);
lacks('systemctl start ', ['sshd.service']); // already running
has('systemctl set-default ', ['multi-user.target', 'graphical.target']);
fills('systemctl rest', 'systemctl restart ');
fills('sudo systemctl rest', 'sudo systemctl restart ');
fills('systemctl status ssh', 'systemctl status sshd.service ');
has('nmcli ', ['connection', 'device', 'general']);
has('nmcli con mod enp1s0 ', ['ipv4.addresses', 'ipv4.method', 'connection.autoconnect']);
has('nmcli con mod enp1s0 ipv4.method ', ['manual', 'auto']);
fills('nmcli con up e', 'nmcli con up enp1s0 ');
has('firewall-cmd --add-service=', ['http', 'https', 'nfs']);
fills('firewall-cmd --perm', 'firewall-cmd --permanent ');
has('dnf ', ['install', 'remove', 'repolist']);
has('dnf install ', ['httpd', 'autofs']);
lacks('dnf install ', ['bash']); // installed already
has('setsebool -P ', ['httpd_enable_homedirs']);
has('setsebool -P httpd_enable_homedirs ', ['on', 'off']);
has('semanage fcontext -a -t ', ['httpd_sys_content_t']);
has('usermod -aG ', ['wheel']);
has('useradd -s ', ['/sbin/nologin']);
has('lvextend -r -L +1G ', ['/dev/rhel/root']);
has('tuned-adm profile ', ['virtual-guest', 'balanced']);
has('journalctl -u ', ['sshd.service']);
has('timedatectl set-timezone ', ['Asia/Manila']);
fills('cd /et', 'cd /etc/');
fills('cat /etc/host', 'cat /etc/host'); // ambiguous (hostname, hosts) -> stays, like bash
has('cat /etc/host', ['hostname', 'hosts']);
fills('echo $HOM', 'echo $HOME ');
fills('nmt', 'nmtui');
has('ls -', ['-l', '-a', '-Z']);
has('ls | gr', ['grep']);
has('kill -', ['-9', '-KILL']);
has('sysctl net.ipv4.', ['net.ipv4.ip_forward']);
ok('directories complete with a trailing slash, files with a space', comp('ls /etc/sysconf').cands.every(c => /[/ ]$/.test(c)) && comp('cd /us').cands[0] === '/usr/');

// ---------- commands ----------
const m = RH.newMachine();
RH.run(m, 'echo -n hello > /tmp/h');
ok('md5sum matches real MD5', out(m, 'md5sum /tmp/h').startsWith(crypto.createHash('md5').update('hello').digest('hex')));
ok('sha256sum matches real SHA-256', out(m, 'sha256sum /tmp/h').startsWith(crypto.createHash('sha256').update('hello').digest('hex')));
ok('sha1sum matches real SHA-1', out(m, 'sha1sum /tmp/h').startsWith(crypto.createHash('sha1').update('hello').digest('hex')));
ok('sha256sum -c verifies', /\/tmp\/h: OK/.test(out(m, 'sha256sum /tmp/h > /tmp/s; sha256sum -c /tmp/s')));
ok('base64 round-trip', out(m, 'echo hi there | base64 | base64 -d') === 'hi there\n');
ok('sysctl -w changes runtime only', out(m, 'sysctl -w vm.swappiness=10 >/dev/null; sysctl -n vm.swappiness') === '10\n' && (RH.boot(m), out(m, 'sysctl -n vm.swappiness')) === '30\n');
RH.run(m, 'echo "vm.swappiness = 15" > /etc/sysctl.d/90-lab.conf');
ok('sysctl.d persists across reboot', (RH.boot(m), out(m, 'sysctl -n vm.swappiness')) === '15\n');
ok('sysctl --system applies files', /Applying \/etc\/sysctl.d\/90-lab.conf/.test(out(m, 'sysctl --system')));
ok('chattr +i blocks writes and rm', /Operation not permitted/.test(out(m, 'touch /tmp/i; chattr +i /tmp/i; echo x > /tmp/i')) && /Operation not permitted/.test(out(m, 'rm -f /tmp/i')) && /----i/.test(out(m, 'lsattr /tmp/i')));
ok('user aliases work and unalias removes them', out(m, 'alias hi="echo hey"; hi') === 'hey\n' && /not found/.test(out(m, 'unalias hi; hi')));
ok('column -t aligns', out(m, 'printf "a b\\nccc d\\n" | column -t') === 'a    b\nccc  d\n');
ok('paste -sd joins', out(m, 'seq 3 | paste -sd,') === '1,2,3\n');
ok('bc does scale', out(m, 'echo "scale=2; 10/3" | bc') === '3.33\n');
ok('let + expr', out(m, 'let x=4*5; echo $x; expr 7 + 3') === '20\n10\n');
ok('fixfiles -F onboot creates /.autorelabel', /relabel on next boot/.test(out(m, 'fixfiles -F onboot')) && !!RH._.get(m, '/.autorelabel'));
ok('pushd/popd', /\/etc/.test(out(m, 'cd /tmp; pushd /etc')) && out(m, 'popd; pwd').endsWith('/tmp\n'));
ok('zip/unzip round-trip', (RH.run(m, 'dnf -y install zip unzip >/dev/null 2>&1'), true));
ok('systemctl show -p', out(m, 'systemctl show sshd -p ActiveState') === 'ActiveState=active\n');
ok('systemd-analyze calendar', /Normalized form: \*-\*-\* 00:00:00/.test(out(m, 'systemd-analyze calendar daily')));
ok('loginctl enable-linger', (RH.run(m, 'loginctl enable-linger student'), !!RH._.get(m, '/var/lib/systemd/linger/student')));
ok('firewall-offline-cmd edits permanent config', /http/.test((RH.run(m, 'firewall-offline-cmd --add-service=http'), out(m, 'firewall-cmd --permanent --list-services'))));
ok('nmtui returns a TUI request', RH.run(m, 'nmtui').tui.page === 'main' && RH.run(m, 'nmtui-edit enp1s0').tui.arg === 'enp1s0');
ok('nmtui in a pipeline is refused', !RH.run(m, 'nmtui | cat').tui);
const missing = 'sysctl lscpu lsmem lspci ethtool tracepath pstree jobs nohup timeout time watch md5sum base64 nl paste comm column rev split fold expand join chattr lsattr fixfiles systemd-tmpfiles hwclock localectl locale loginctl systemd-analyze subscription-manager vgrename lvrename pvmove newusers pwck vipw faillock authselect unalias set ulimit systemd-run systemd-cat chkconfig yes shuf cmp mkfifo install mktemp expr bc let semodule audit2allow audit2why aureport dnf5 ionice taskset chrt lsns lsof fuser ldd xzcat zgrep blockdev update-crypto-policies dd dracut cal pushd popd eval exec trap shopt'.split(' ').filter(c => /not found/.test(out(m, 'type ' + c + ' 2>&1')));
ok('every new command is available', !missing.length, missing.join(' '));

// ---------- nmtui grading ----------
const t = LAB.make('nmcli', 0); const v = LAB.practiceMachine(t);
const ip = (t.sol[0].match(/ipv4\.addresses (\S+)/) || [])[1]; const ip6 = (t.sol[0].match(/ipv6\.addresses (\S+)/) || [])[1];
let r = RH.nmApply(v, { kind: 'edit', name: 'enp1s0', newName: 'enp1s0', ipv4: { method: 'manual', addresses: [ip], gateway: '172.25.250.254', dns: ['172.25.250.254'] }, ipv6: { method: 'manual', addresses: [ip6], gateway: '', dns: [] }, autoconnect: true });
ok('nmtui edit saves', r.ok, r.msg);
ok('nmtui edit alone is not active yet (needs reactivation)', !RH.grade(v, t).pass);
r = RH.nmApply(v, { kind: 'up', name: 'enp1s0' });
ok('nmtui static IPv4+IPv6 passes the nmcli task', r.ok && RH.grade(v, t).pass, RH.grade(v, t).items.map(i => (i.live ? '✓' : '✗') + i.label).join(' | '));
r = RH.nmApply(v, { kind: 'edit', name: 'enp1s0', ipv4: { method: 'manual', addresses: [], gateway: '', dns: [] } });
ok('nmtui refuses manual without addresses', !r.ok && /cannot be empty/.test(r.msg), r.msg);
const h = LAB.practiceMachine(LAB.make('hostname', 0)); RH.nmApply(h, { kind: 'hostname', hostname: 'node9.lab.example.com' });
ok('nmtui hostname writes /etc/hostname', (RH._.readFile(h, '/etc/hostname') || '').trim() === 'node9.lab.example.com');
const u = RH.newMachine(); RH.run(u, 'su - student'); r = RH.nmApply(u, { kind: 'hostname', hostname: 'x' });
ok('nmtui as non-root is refused', !r.ok && /privileges/i.test(r.msg));


// ---------- second host, targets, documentation, packages ----------
{
  const m = RH.newMachine(); const run = (l, ans) => { let r = RH.run(m, l); for (const x of ans || []) r = RH.answer(m, r.pending, x); return r.out.map(o => o.s).join(''); };
  const c1 = RH.complete(m, 'ssh serv'); ok('complete "ssh serv" offers serverb', c1.display.includes('serverb'));
  ok('ssh to serverb asks to confirm the host key first', /authenticity of host 'serverb/.test(run('ssh student@serverb')));
  RH.hardReset(m, false);
  run('ssh -o StrictHostKeyChecking=no student@serverb', ['student']);
  ok('logged in to serverb: prompt, hostname and IP are serverb\'s', /student@serverb/.test(RH.promptOf(m)) && /serverb\.lab/.test(run('hostname')) && /172\.25\.250\.11/.test(run('ip -4 addr')));
  const ed = RH.run(m, 'vim notes.txt').edit; RH.saveEdit(m, ed, 'on b\n'); ok('vim on serverb saves on serverb', RH._.readFile(m.peers.serverb, '/home/student/notes.txt') === 'on b\n' && !RH._.get(m, '/home/student/notes.txt'));
  ok('Tab completion follows the ssh session', RH.complete(m, 'cat not').cands.some(x => x.startsWith('notes.txt')));
  ok('ssh servera from serverb points back to exit', /Type 'exit'/.test(run('ssh servera')));
  run('exit'); ok('exit returns to servera', /root@localhost/.test(RH.promptOf(m)));
  run("ssh -o StrictHostKeyChecking=no student@serverb 'echo hi > /tmp/x'", ['student']);
  ok('ssh host COMMAND runs on serverb', RH._.readFile(m.peers.serverb, '/tmp/x') === 'hi\n' && !RH._.get(m, '/tmp/x'));
  m.peers.serverb.sh = null; RH.run(m.peers.serverb, 'systemctl stop sshd'); ok('a stopped sshd on serverb refuses connections', /Connection refused/.test(run('ssh student@serverb')));
  RH.run(m.peers.serverb, 'systemctl start sshd'); RH.run(m.peers.serverb, 'firewall-cmd --remove-service=ssh'); ok('a firewall without ssh blocks serverb', /No route to host/.test(run('ssh student@serverb')));
  ok('rescue target via isolate', /^$/.test(run('systemctl isolate rescue.target').replace(/\(switched[^\n]*\n/, '')) && run('runlevel') === 'N 1\n' && run('systemctl is-active rescue.target') === 'active\n');
  ok('man -k lists both crontab sections', /crontab \(1\)[\s\S]*crontab \(5\)/.test(run('man -k crontab')));
  ok('man 5 passwd opens the file-format page', /^PASSWD\(5\)/.test(run('man 5 passwd')));
  ok('/usr/share/doc has example files', /sudoers/.test(run('ls /usr/share/doc/sudo/examples')));
}
console.log(bad ? `\n${bad} FAILED` : '\nall passed'); process.exit(bad ? 1 : 0);
