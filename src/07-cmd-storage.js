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
