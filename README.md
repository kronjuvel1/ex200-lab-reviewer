# RHCSA 10 Lab

**Live:** https://ex200-lab-reviewer.vercel.app

A browser-based practice lab for the **Red Hat Certified System Administrator (EX200) exam on RHEL 10**. You get a simulated RHEL 10 server with a root shell, a task sheet, and a grader that inspects the *state of the machine* — not the commands you typed — so any valid method passes.

> Unofficial study aid. Not affiliated with or endorsed by Red Hat. The shell is a simulation written in JavaScript; for final preparation, also practise on a real RHEL 10 / CentOS Stream 10 VM (see [Real-VM mode](#real-vm-mode)).

## Features

- **53 tasks** covering every objective in the published RHEL 10 EX200 list: users and groups, permissions and ACLs, SELinux (modes, file contexts, port labels, booleans), firewalld, NetworkManager (IPv4 + IPv6), DNF repositories and GPG, updating a single package and installing an RPM from a URL, Flatpak, LVM (creating, extending and **removing** storage), swap, XFS / ext4 / VFAT, mounting by UUID and label, NFS, autofs, cron, `at`, systemd timers, chrony, tuned, journald persistence, switching targets for one boot, kernel arguments with `grubby`, SSH keys, **copying files between machines with `scp`**, using `man -k` and `/usr/share/doc`, umask, shell scripting, and **root password recovery through the GRUB menu** (`init=/bin/bash` and `rd.break`).
- **Reboot-aware grading.** Tasks that must persist are also checked against a simulated reboot. Runtime-only fixes fail. A bad `/etc/fstab` line drops the VM into emergency mode, just like a real server.
- **Randomised variants.** Every task has parameters (names, sizes, ports, times, users…). "New variant" re-rolls them, so answers can't be memorised.
- **Two machines.** The terminal starts on servera; `serverb` is a second simulated RHEL 10 machine on the same network. `ssh user@serverb` logs you in to it (the prompt, editor, Tab completion and `nmtui` follow you, and the title bar turns amber), `ssh serverb COMMAND` runs one command, and `scp`, `rsync` and `ssh-copy-id` work between the two. The first connection asks you to confirm the host key, root cannot log in with a password (RHEL 10's `PermitRootLogin prohibit-password`), and a stopped `sshd` or a firewall without `ssh` on serverb blocks you, as it would for real.
- **Mock exams:** three fixed exams (Mock C uses both machines) and an endless **random exam** generator (about 23 tasks on one shared server, 150-minute timer, graded after a reboot, pass mark 210/300).
- **Coach.** "Why is it failing?" diagnoses common mistakes from the machine state without giving the answer away. Examples: `usermod -G` without `-a`, a firewall rule that is runtime-only, a label set with `chcon` that a relabel would undo, a missing `daemon-reload`, an LV grown without its filesystem.
- **Spaced repetition and speed.** Solved tasks come back for review on a 0.25 / 1 / 3 / 7 / 16 / 35-day schedule. Each task has a par time, and beating it without hints earns a bonus.
- **Realistic shell:** pipes, redirection, heredocs, `if` / `for` / `while` / `case`, functions, `$( )`, `$(( ))`, `${var%%…}`, globbing, aliases, history, and interactive prompts (`passwd`, `fdisk`, `ssh-keygen`, `at`). `vim` / `crontab -e` / `visudo` open a CodeMirror editor with real **vim keybindings**.
- **bash-completion style Tab.** Completion knows each command's arguments: `systemctl start <Tab>` lists only stopped units, `nmcli con mod enp1s0 <Tab>` lists properties, `firewall-cmd --add-service=<Tab>` lists services, plus packages, users, groups, SELinux booleans and types, LVs, block devices and time zones. Press Tab twice to list matches in columns, like a real terminal.
- **`nmtui`.** A keyboard-driven, newt-style NetworkManager TUI for editing connections (IPv4/IPv6 method, addresses, gateway, DNS, autoconnect), activating them, and setting the hostname. `nmtui-edit`, `nmtui-connect` and `nmtui-hostname` also work.
- **Clean, shadcn/ui-style interface** (zinc palette, Geist type, themed scrollbars) with a light / dark / system toggle, task search (Ctrl+K), keyboard shortcuts (Alt+↑/↓ to switch tasks, Alt+C for the coach), and confirmation dialogs for anything that costs XP or wipes a VM. The terminal is a real window: drag its title bar to pop it out, move it anywhere, resize it from the corner, and double-click or press Dock to put it back. Its position is remembered.
- **Readiness by objective.** The chart button shows a score per exam objective, built from tasks solved with and without the solution, reviews that are due, and your recent mock-exam results on that objective, with the three weakest objectives and a button to practise each.
- **Exam conditions** for practice: one switch hides hints, the coach, the solution and the live checklist. *Check my work* grades the VM on demand, including the simulated reboot.
- **Export / import progress** as a JSON file, so you can move between browsers and devices or keep a backup.
- Runs entirely in the browser as a single HTML file. Progress is saved in `localStorage`.

## How it works

```
src/01-core.js        inode filesystem, permissions + ACLs, users, SELinux file-context policy
src/02-system.js      disks/partitions/LVM, packages & repos, services, boot() and mounting, autofs
src/03-shell.js       tokenizer, word expansion, control flow (if/for/while/case/functions), pipelines
src/04..08-cmd-*.js   ~200 commands (coreutils, useradd…, dnf/rpm/flatpak, systemctl, firewall-cmd,
                      semanage, fdisk/parted, lvm, mkfs, mount, nmcli, chrony, cron/at, grubby, tuned…)
src/12-cmd-extra.js   ~150 more: nmtui, sysctl, chattr/lsattr, md5/sha*sum, text tools, job control,
                      fixfiles, systemd-analyze/run/tmpfiles, loginctl, lvrename/vgrename, hardware info…
src/13-complete.js    per-command Tab completion
src/14-peers.js       serverb: ssh, ssh-copy-id, scp and rsync between machines; routes the terminal to the host you are on
src/15-docs.js        man sections, man -k / apropos / whatis, and a small /usr/share/doc tree
src/09-api.js         run / answer prompts / save editor buffers / grade(task) incl. reboot simulation
src/10-rescue.js      GRUB menu, init=/bin/bash and rd.break shells, SELinux relabel on boot
src/11-coach.js       state-based diagnostics
tasks.js              task bank: vary(rng) → params, build(params) → {desc, setup, sol, check}
index.src.html, ui.css  the UI; build.js inlines everything into dist/index.html
real-vm/rhcsa-lab.sh  set up + grade the same tasks on a real VM
```

Grading is declarative. Each task's `check(state, helpers)` returns `[label, boolean]` pairs. For persistent tasks the grader deep-clones the machine, runs `boot()` on the clone (which re-reads `/etc/fstab`, `/etc/selinux/config`, enabled units, permanent firewall rules and NetworkManager profiles), and checks again.

## Tests

```bash
npm test              # every task × 12 random variants + 3 fixed and 12 random mock exams + alternate paths
node tests/grade-all.js 40   # heavier: 40 variants per task, 43 exams
```

The test suite checks that each task fails on a fresh VM and passes after its reference solution, for every variant; tasks with interactive prompts (host keys, passwords) list the answers the reference solution gives. `tests/terminal.js` covers Tab completion, the extra commands, configuring the network through `nmtui`, and working on serverb over SSH. The suite also runs full mock exams on one shared machine, confirms that alternative methods pass (interactive `fdisk`, `crontab -e`, the editor), and confirms that classic mistakes fail (no `-j` on `tar`, `chcon` instead of `semanage fcontext`, swap missing from fstab, a skipped SELinux relabel after a password reset, `dnf update` of everything when one package was approved, `set-default` instead of switching the running target, a leftover fstab line after removing an LV, and so on).

## Build and run

```bash
npm run build         # → dist/index.html (single self-contained file)
xdg-open dist/index.html
```

## Real-VM mode

`real-vm/rhcsa-lab.sh` sets up and grades the classic variant of most tasks on a **real** RHEL 10 / CentOS Stream 10 / Rocky / Alma 10 VM. It uses local NFS exports in place of `classroom.example.com`.

```bash
sudo ./rhcsa-lab.sh list
sudo ./rhcsa-lab.sh setup se-port
sudo ./rhcsa-lab.sh check se-port      # reboot, then check again for [reboot] tasks
DISK1=/dev/vdb DISK2=/dev/vdc sudo -E ./rhcsa-lab.sh setup lvm-new
DISK3=/dev/vdd sudo -E ./rhcsa-lab.sh setup lvm-remove
SERVERB=192.168.122.12 sudo -E ./rhcsa-lab.sh setup scp
```

Use a disposable VM with a snapshot. Storage setups refuse to touch non-empty disks. For the two-machine tasks (`scp`, `ssh-remote`), set `SERVERB` to a second VM that root on this one can already reach with an SSH key; without it, `localhost` stands in for serverb. `dnf-update` is web-only, because a real VM cannot be given an older package version on demand.

## Known limitations

Simulated rather than emulated: there's no real kernel, network or package payload. Some commands accept only their common options, and `parted` works only in script mode (`fdisk` is fully interactive). Only the `public` firewalld zone is modelled. serverb is the only other host: from serverb you cannot open a new connection back to servera (type `exit` instead), `scp` between two remote hosts is not simulated, and `sftp` has no interactive mode. Real-VM mode has not been run on every distribution, and the new tasks in it (`docs`, `scp`, `target-now`, `lvm-remove`, `ssh-remote`) have not yet been run on a real VM; please report failures.

## License

MIT for this project. Bundled CodeMirror 5 is MIT-licensed (see `vendor/codemirror/LICENSE`).
