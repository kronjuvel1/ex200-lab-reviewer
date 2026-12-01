#!/bin/bash
# rhcsa-lab.sh — set up and grade RHCSA (EX200, RHEL 10) practice tasks on a REAL
# RHEL 10 / CentOS Stream 10 / Rocky / Alma 10 virtual machine.
#
#   sudo ./rhcsa-lab.sh list              # show tasks
#   sudo ./rhcsa-lab.sh setup  <task>     # prepare the machine for a task
#   sudo ./rhcsa-lab.sh check  <task>     # grade the current state
#   sudo ./rhcsa-lab.sh check  all        # grade everything
#
# Use a THROWAWAY VM WITH A SNAPSHOT. Storage tasks need spare, empty disks:
#   DISK1=/dev/vdb DISK2=/dev/vdc DISK3=/dev/vdd sudo -E ./rhcsa-lab.sh setup lvm-new
# Two-machine tasks (scp, ssh-remote) use SERVERB=<host> when root here can already ssh to
# root@SERVERB with a key; otherwise this machine (localhost) stands in for serverb.
# Tasks marked [reboot] must also pass after you reboot — run "check" again after rebooting.
# Task names, wording and default values match the "Classic" variants of the RHCSA 10 Lab web app.
set -u
DISK1=${DISK1:-/dev/vdb}
DISK2=${DISK2:-/dev/vdc}
DISK3=${DISK3:-/dev/vdd}
SERVERB=${SERVERB:-localhost}
LAB=/root/rhcsa-lab
PASS=0; FAIL=0
G=$'\e[32m'; R=$'\e[31m'; Y=$'\e[33m'; B=$'\e[1m'; N=$'\e[0m'

die()  { echo "${R}error:${N} $*" >&2; exit 1; }
info() { echo "${Y}::${N} $*"; }
ok()   { echo "  ${G}✓${N} $1"; PASS=$((PASS+1)); }
no()   { echo "  ${R}✗${N} $1"; FAIL=$((FAIL+1)); }
t()    { if eval "$2" >/dev/null 2>&1; then ok "$1"; else no "$1"; fi; }   # t "label" 'shell test'
need_root() { [ "$(id -u)" -eq 0 ] || die "run as root (sudo)"; }
ensure_user() { id "$1" &>/dev/null || { useradd "$1" && echo redhat | passwd --stdin "$1" >/dev/null; }; }
disk_empty() { local d=$1; [ -b "$d" ] || die "$d is not a block device (set DISK1/DISK2)"; [ -z "$(lsblk -no NAME "$d" | tail -n +2)" ] && ! blkid "$d" &>/dev/null; }
require_empty() { disk_empty "$1" || die "$1 is not empty. Wipe it yourself (wipefs -a) or pick another disk — this script never destroys data."; }
pkg() { rpm -q "$1" &>/dev/null || dnf install -y "$1" >/dev/null || die "could not install $1 (are repos configured?)"; }
active()  { systemctl is-active  "$1" &>/dev/null; }
enabled() { systemctl is-enabled "$1" &>/dev/null; }
# Run a command on serverb as root (or here, when localhost stands in for it).
onb() { if [ "$SERVERB" = localhost ]; then bash -c "$1"; else ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new "root@$SERVERB" "$1"; fi; }

TASKS="grep-words tar-bz2 links find-julia logs-secure docs httpd flatpak-remove script-greet script-mkusers script-count scp target target-now tuned procs journal grub-arg swap-part lvm-new lv-extend vg-extend lvm-remove vfat-label nfs autofs cron at timer chrony hostname fw-services users uid aging sudo userdel setgid acl perm-fix umask ssh-key ssh-remote se-enforcing se-port se-fcontext se-bool"
declare -A DESC=(
 [grep-words]="Lines of $LAB/words containing 'strato' → /root/lines.txt (original order)"
 [tar-bz2]="bzip2 tar archive of /usr/local → /root/backup.tar.bz2"
 [links]="Hard link /root/hosts.hard and symlink /root/hosts.soft to /etc/hosts"
 [find-julia]="Copy all regular files owned by julia into /root/findfiles/"
 [logs-secure]="Lines of $LAB/secure containing 'Failed password' → /root/failed.txt"
 [docs]="man page for the crontab file format → /root/manpage.txt as name(N); copy the example sudoers from /usr/share/doc to /root/sudoers.example"
 [httpd]="[reboot] httpd installed, running, enabled; http allowed permanently"
 [flatpak-remove]="Remove the flatpak app org.gnome.TextEditor (needs Internet: flathub)"
 [script-greet]="/usr/local/bin/greet: me→you, you→me, else 'Usage: greet me|you' + exit 1"
 [script-mkusers]="/usr/local/bin/mkusers FILE: create users from file, skip existing; no arg → usage, exit 2"
 [script-count]="/root/countfiles.sh DIR...: prints 'DIR: N' regular files directly inside"
 [scp]="Copy /srv/reports/inventory.csv to operator's home on serverb ($SERVERB); copy serverb:/etc/app/settings.conf to /root/serverb-settings.conf"
 [target]="[reboot] Default target multi-user.target"
 [target-now]="Switch the running system to multi-user.target for this boot only; default stays graphical.target"
 [tuned]="[reboot] Recommended tuned profile active"
 [procs]="Kill the CPU hog started by setup; renice the 'sleep 7777' process to 10"
 [journal]="[reboot] Persistent systemd journal"
 [grub-arg]="[reboot] Kernel argument audit=1 on all kernels"
 [swap-part]="[reboot] 512 MiB GPT swap partition on DISK1, active at boot"
 [lvm-new]="[reboot] VG datavg (PE 16M) on 2 GiB partition of DISK1; LV datalv 50 extents ext4 on /mnt/data by UUID"
 [lv-extend]="[reboot] Grow vgsrv/database (on DISK2) to 600 MiB with its filesystem"
 [vg-extend]="[reboot] Add whole DISK2 to appvg (on DISK1) and grow applv by 1 GiB"
 [lvm-remove]="[reboot] Remove oldvg/oldlv (mounted on /old, in fstab), the VG, the PV and partition 1 of DISK3; remove the PV label from DISK3 partition 2"
 [vfat-label]="[reboot] 300 MiB VFAT partition on DISK2, label BACKUP, mounted on /mnt/backup by LABEL"
 [nfs]="[reboot] Mount localhost:/exports/share on /mnt/share persistently (setup creates a local export)"
 [autofs]="[reboot] autofs: /rhome/remoteuser1 → localhost:/rhome/remoteuser1 (local export)"
 [cron]="natasha runs '/usr/bin/logger \"RHCSA daily\"' daily at 14:23"
 [at]="at job 'touch /root/at-done' at 23:00; atd enabled and running"
 [timer]="[reboot] cleanup.service + cleanup.timer daily at 02:00, timer enabled and active"
 [chrony]="[reboot] chronyd uses 'server 0.rhel.pool.ntp.org iburst' (any server you choose; see check)"
 [hostname]="[reboot] Hostname servera.lab.example.com; serverb(.lab.example.com) → 172.25.250.11"
 [fw-services]="[reboot] Firewall: allow https, remove cockpit — runtime and permanent"
 [users]="Group sysmgrs; natasha & harry in it; sarah nologin; passwords flectrag"
 [uid]="User alex, UID 3456, comment 'Alex Admin', password redhat"
 [aging]="PASS_MAX_DAYS 90 for new users; natasha max 90 and must change password at next login"
 [sudo]="%sysmgrs may run everything via sudo without password"
 [userdel]="Remove user oldtemp and their home"
 [setgid]="/shared/reports: group finance, 2770"
 [acl]="/var/tmp/fstab copy; natasha rw, harry no access, others r"
 [perm-fix]="quinn (devops) can create files in /srv/project and edit plan.txt; others no access"
 [umask]="natasha login shells get umask 027"
 [ssh-key]="natasha has an ed25519 key without passphrase that logs in to root@localhost"
 [ssh-remote]="ravi logs in to ravi@serverb ($SERVERB) with an ed25519 key (no password) and created ~/from-servera there"
 [se-enforcing]="[reboot] SELinux enforcing now and in /etc/selinux/config"
 [se-port]="[reboot] httpd on port 82: SELinux port label, firewall 82/tcp permanent, enabled & running"
 [se-fcontext]="[reboot] Content in /srv/web served by httpd with persistent fcontext rule"
 [se-bool]="[reboot] httpd_enable_homedirs on, persistently"
)

# ------------------------------------------------------------------ setups
setup_grep-words() { mkdir -p $LAB; printf '%s\n' abacus stratagem stratosphere banner stratocumulus strato stratum zenith > $LAB/words; info "Word list is $LAB/words (use it instead of /usr/share/dict/words)."; }
setup_find-julia() { ensure_user julia; for f in /var/tmp/julia-notes.txt /opt/reports/q3-summary.csv /usr/share/doc/julia-guide.txt /tmp/.julia-cache; do mkdir -p "$(dirname $f)"; echo x > $f; chown julia:julia $f; done; echo x > /opt/reports/q4-summary.csv; }
setup_logs-secure() { mkdir -p $LAB; printf '%s\n' 'Dec  1 08:20:11 servera sshd[1288]: Failed password for invalid user admin from 172.25.250.66 port 50112 ssh2' 'Dec  1 09:02:47 servera sudo[1402]:  natasha : TTY=pts/0 ; COMMAND=/usr/bin/systemctl restart httpd' 'Dec  1 13:05:58 servera sshd[1702]: Failed password for root from 203.0.113.44 port 60001 ssh2' > $LAB/secure; info "Use $LAB/secure as the log file."; }
setup_flatpak-remove() { pkg flatpak; flatpak remote-add --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo; flatpak install -y flathub org.gnome.TextEditor org.gnome.Calculator; }
setup_script-mkusers() { ensure_user harry; }
setup_script-count() { mkdir -p /srv/a /srv/b/sub; touch /srv/a/1.txt /srv/a/2.txt /srv/a/3.log /srv/b/only.txt /srv/b/sub/deep.txt; }
setup_docs() { rpm -q man-pages &>/dev/null || dnf install -y man-pages man-db >/dev/null 2>&1 || info "Install man-pages if man 5 crontab is missing."; rm -f /root/manpage.txt /root/sudoers.example; }
setup_scp() { mkdir -p /srv/reports; printf 'id,item,qty\n1,widget,64\n2,gadget,17\n3,doohickey,8\n' > /srv/reports/inventory.csv; onb 'id operator &>/dev/null || { useradd operator && echo redhat | passwd --stdin operator >/dev/null; }; mkdir -p /etc/app; printf "# app settings on serverb\nlisten_port=8443\nlog_level=warn\nowner=operator\n" > /etc/app/settings.conf; chmod 644 /etc/app/settings.conf' || die "could not prepare serverb ($SERVERB) — root needs key-based ssh to it"; info "serverb is $SERVERB."; }
setup_target-now() { systemctl set-default graphical.target >/dev/null 2>&1; systemctl isolate graphical.target; info "Default and running target are now graphical.target."; }
setup_lvm-remove() { require_empty $DISK3; parted -s $DISK3 mklabel gpt mkpart oldvg 1MiB 1025MiB set 1 lvm on mkpart spare 1025MiB 1537MiB set 2 lvm on; udevadm settle; vgcreate oldvg ${DISK3}1 >/dev/null && pvcreate -q ${DISK3}2 && lvcreate -y -n oldlv -L 500M oldvg >/dev/null && mkfs.xfs -q /dev/oldvg/oldlv && mkdir -p /old && echo "UUID=$(blkid -s UUID -o value /dev/oldvg/oldlv) /old xfs defaults 0 0" >> /etc/fstab && systemctl daemon-reload && mount /old; }
setup_ssh-remote() { ensure_user ravi; onb 'id ravi &>/dev/null || { useradd ravi && echo redhat | passwd --stdin ravi >/dev/null; }' || die "could not prepare serverb ($SERVERB)"; info "serverb is $SERVERB."; }
setup_tuned() { tuned-adm profile balanced; }
setup_procs() { ensure_user batchsvc; su -s /bin/bash batchsvc -c 'nohup sh -c "while :; do :; done" >/dev/null 2>&1 &'; nohup sleep 7777 >/dev/null 2>&1 & info "Started a CPU hog (user batchsvc) and 'sleep 7777'."; }
setup_lv-extend() { require_empty $DISK2; parted -s $DISK2 mklabel gpt mkpart db 1MiB 2049MiB set 1 lvm on; udevadm settle; vgcreate vgsrv ${DISK2}1 >/dev/null && lvcreate -y -n database -L 300M vgsrv >/dev/null && mkfs.xfs -q /dev/vgsrv/database && mkdir -p /srv/db && echo "/dev/vgsrv/database /srv/db xfs defaults 0 0" >> /etc/fstab && systemctl daemon-reload && mount /srv/db && echo "important data" > /srv/db/records.db; }
setup_vg-extend() { require_empty $DISK1; disk_empty $DISK2 || die "$DISK2 must be empty"; parted -s $DISK1 mklabel gpt mkpart app 1MiB 1025MiB set 1 lvm on; udevadm settle; vgcreate appvg ${DISK1}1 >/dev/null && lvcreate -y -n applv -l 100%FREE appvg >/dev/null && mkfs.xfs -q /dev/appvg/applv && mkdir -p /app && echo "/dev/appvg/applv /app xfs defaults 0 0" >> /etc/fstab && systemctl daemon-reload && mount /app; }
setup_swap-part() { require_empty $DISK1; }
setup_lvm-new() { disk_empty $DISK1 || info "$DISK1 is not empty — that's fine if it has free space for a new 2 GiB partition."; }
setup_vfat-label() { disk_empty $DISK2 || info "$DISK2 is not empty — make sure there is free space."; }
setup_nfs() { pkg nfs-utils; mkdir -p /exports/share; echo "shared file" > /exports/share/README.txt; grep -q '^/exports/share' /etc/exports || echo "/exports/share localhost(rw,sync)" >> /etc/exports; systemctl enable --now nfs-server >/dev/null; exportfs -ra; info "Local NFS export localhost:/exports/share is ready (stands in for classroom.example.com)."; }
setup_autofs() { pkg nfs-utils; mkdir -p /exports/rhome/remoteuser1; echo hi > /exports/rhome/remoteuser1/notes.txt; grep -q '^/exports/rhome' /etc/exports || echo "/exports/rhome localhost(rw,sync)" >> /etc/exports; systemctl enable --now nfs-server >/dev/null; exportfs -ra; id remoteuser1 &>/dev/null || useradd -M -d /rhome/remoteuser1 -u 1501 remoteuser1; info "Export localhost:/exports/rhome/remoteuser1 stands in for classroom.example.com:/rhome/remoteuser1 — map /rhome/remoteuser1 to localhost:/exports/rhome/remoteuser1."; }
setup_cron() { ensure_user natasha; }
setup_timer() { printf '#!/bin/bash\nfind /var/tmp -name "*.tmp" -mtime +7 -delete\n' > /usr/local/bin/cleanup.sh; chmod 755 /usr/local/bin/cleanup.sh; }
setup_aging() { ensure_user natasha; }
setup_sudo() { getent group sysmgrs >/dev/null || groupadd sysmgrs; ensure_user harry; usermod -aG sysmgrs harry; ensure_user natasha; }
setup_userdel() { ensure_user oldtemp; echo x > /home/oldtemp/report.txt; }
setup_setgid() { getent group finance >/dev/null || groupadd finance; }
setup_acl() { ensure_user natasha; ensure_user harry; }
setup_perm-fix() { getent group devops >/dev/null || groupadd devops; ensure_user quinn; usermod -aG devops quinn; mkdir -p /srv/project; chgrp devops /srv/project; chmod 750 /srv/project; echo "Q1 plan" > /srv/project/plan.txt; chgrp devops /srv/project/plan.txt; chmod 640 /srv/project/plan.txt; }
setup_umask() { ensure_user natasha; }
setup_ssh-key() { ensure_user natasha; }
setup_se-enforcing() { setenforce 0; sed -i 's/^SELINUX=.*/SELINUX=permissive/' /etc/selinux/config; }
setup_se-port() { pkg httpd; sed -i 's/^Listen .*/Listen 82/' /etc/httpd/conf/httpd.conf; echo '<h1>Welcome to servera</h1>' > /var/www/html/index.html; systemctl disable --now httpd &>/dev/null; info "httpd now listens on 82 and will fail to start until you fix SELinux."; }
setup_se-fcontext() { pkg httpd; mkdir -p /srv/web; echo '<h1>Hello from /srv/web</h1>' > /srv/web/index.html; printf 'DocumentRoot "/srv/web"\n<Directory "/srv/web">\n    Require all granted\n</Directory>\n' > /etc/httpd/conf.d/web.conf; restorecon -R /srv/web; systemctl enable --now httpd >/dev/null; }
setup_se-bool() { setsebool -P httpd_enable_homedirs off; }

# ------------------------------------------------------------------ checks
check_grep-words() { t "/root/lines.txt has exactly the matching lines" 'diff <(grep strato '$LAB'/words) /root/lines.txt'; }
check_tar-bz2() { t "/root/backup.tar.bz2 is bzip2 data" 'file /root/backup.tar.bz2 | grep -q bzip2'; t "archive contains usr/local" 'tar -tjf /root/backup.tar.bz2 | grep -q "^usr/local"'; }
check_links() { t "hosts.hard shares the inode of /etc/hosts" '[ "$(stat -c %i /root/hosts.hard)" = "$(stat -c %i /etc/hosts)" ]'; t "hosts.soft is a symlink to /etc/hosts" '[ -L /root/hosts.soft ] && [ "$(readlink -f /root/hosts.soft)" = /etc/hosts ]'; }
check_find-julia() { t "/root/findfiles exists" '[ -d /root/findfiles ]'; local miss=0; while read -r f; do [ -e "/root/findfiles/$(basename "$f")" ] || miss=1; done < <(find / -xdev -user julia -type f -not -path '/root/findfiles/*' -not -path '/proc/*' 2>/dev/null); t "all of julia's files copied" "[ $miss -eq 0 ]"; }
check_logs-secure() { t "/root/failed.txt has exactly the failed-password lines" 'diff <(grep "Failed password" '$LAB'/secure) /root/failed.txt'; }
check_httpd() { t "httpd installed" 'rpm -q httpd'; t "httpd running" 'active httpd'; t "httpd enabled" 'enabled httpd'; t "http allowed (runtime)" 'firewall-cmd --query-service=http'; t "http allowed (permanent)" 'firewall-cmd --permanent --query-service=http'; }
check_flatpak-remove() { t "TextEditor removed" '! flatpak list --app | grep -q org.gnome.TextEditor'; t "Calculator still installed" 'flatpak list --app | grep -q org.gnome.Calculator'; }
check_script-greet() { t "executable" '[ -x /usr/local/bin/greet ]'; t "greet me → you" '[ "$(/usr/local/bin/greet me)" = you ]'; t "greet you → me" '[ "$(/usr/local/bin/greet you)" = me ]'; t "other → usage, exit 1" '/usr/local/bin/greet xyz | grep -q "Usage: greet me|you"; [ ${PIPESTATUS[0]} -eq 1 ]'; }
check_script-mkusers() { t "executable" '[ -x /usr/local/bin/mkusers ]'; printf 'labalpha\nlabbeta\nharry\n' > /tmp/u.txt; /usr/local/bin/mkusers /tmp/u.txt >/dev/null 2>&1; t "creates listed users" 'id labalpha && id labbeta'; userdel -r labalpha &>/dev/null; userdel -r labbeta &>/dev/null; t "no arg → usage, exit 2" '/usr/local/bin/mkusers | grep -q "Usage: mkusers FILE"; [ ${PIPESTATUS[0]} -eq 2 ]'; }
check_script-count() { t "executable" '[ -x /root/countfiles.sh ]'; t "output is '/srv/a: 3' and '/srv/b: 1'" '[ "$(/root/countfiles.sh /srv/a /srv/b | tr -s " ")" = "$(printf "/srv/a: 3\n/srv/b: 1")" ]'; }
check_docs() { t "/root/manpage.txt says crontab(5)" '[ "$(tr -d " \n" < /root/manpage.txt | tr A-Z a-z)" = "crontab(5)" ]'; t "/root/sudoers.example is the example from /usr/share/doc" 'f=$(find /usr/share/doc -type f -name sudoers | head -1); [ -n "$f" ] && cmp -s "$f" /root/sudoers.example'; }
check_scp() { t "inventory.csv is in operator's home on serverb" '[ "$(onb "cat ~operator/inventory.csv")" = "$(cat /srv/reports/inventory.csv)" ]'; t "...owned by operator" '[ "$(onb "stat -c %U ~operator/inventory.csv")" = operator ]'; t "/root/serverb-settings.conf matches serverb:/etc/app/settings.conf" '[ "$(onb "cat /etc/app/settings.conf")" = "$(cat /root/serverb-settings.conf)" ]'; }
check_target-now() { t "multi-user.target active, graphical.target not" 'active multi-user.target && ! active graphical.target'; t "default target is still graphical.target" '[ "$(systemctl get-default)" = graphical.target ]'; }
check_lvm-remove() { t "/old not mounted" '! findmnt /old'; t "no /old in /etc/fstab" '! grep -qE "\s/old\s" /etc/fstab'; t "VG oldvg gone" '! vgs oldvg'; t "partition ${DISK3}1 deleted" '[ ! -b ${DISK3}1 ]'; t "partition ${DISK3}2 kept" '[ -b ${DISK3}2 ]'; t "${DISK3}2 is no longer a PV" '! pvs ${DISK3}2'; }
check_ssh-remote() { t "ravi has an ed25519 key" '[ -f /home/ravi/.ssh/id_ed25519 ] && ssh-keygen -y -P "" -f /home/ravi/.ssh/id_ed25519'; t "ravi → ravi@serverb by key, no password" 'su - ravi -c "ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new ravi@$SERVERB true"'; t "serverb:~ravi/from-servera exists, owned by ravi" '[ "$(onb "stat -c %U ~ravi/from-servera")" = ravi ]'; }
check_target() { t "default target is multi-user" '[ "$(systemctl get-default)" = multi-user.target ]'; }
check_tuned() { t "active profile = recommended" '[ "$(tuned-adm active | awk -F": " "{print \$2}")" = "$(tuned-adm recommend)" ]'; t "tuned enabled & running" 'enabled tuned && active tuned'; }
check_procs() { t "CPU hog of batchsvc gone" '! pgrep -u batchsvc -f "while :"'; t "sleep 7777 still running" 'pgrep -f "sleep 7777"'; t "sleep 7777 has nice 10" '[ "$(ps -o ni= -p $(pgrep -f "sleep 7777" | head -1) | tr -d " ")" = 10 ]'; }
check_journal() { t "journal persistent (/var/log/journal in use)" '[ -d /var/log/journal ] && journalctl --header 2>/dev/null | grep -q "/var/log/journal" || [ -n "$(ls -A /var/log/journal 2>/dev/null)" ]'; }
check_grub-arg() { t "all kernels have audit=1" '! grubby --info=ALL | grep "^args=" | grep -v -q "audit=1"'; t "running kernel has audit=1 (after reboot)" 'grep -qw audit=1 /proc/cmdline'; }
check_swap-part() { t "$DISK1 has a GPT label" '[ "$(lsblk -dno PTTYPE '$DISK1')" = gpt ]'; t "~512 MiB swap partition on $DISK1 is active" 'swapon --show=NAME,SIZE --bytes --noheadings | awk -v d='$DISK1' '"'"'index($1,d)==1 && $2>500000000 && $2<570000000 {f=1} END{exit !f}'"'"''; t "swap listed in /etc/fstab" 'grep -E "\sswap\s" /etc/fstab | grep -v -q "^#" && grep -qE "UUID=$(lsblk -no UUID $(swapon --show=NAME --noheadings | grep '$DISK1' | head -1))|$(swapon --show=NAME --noheadings | grep '$DISK1' | head -1)" /etc/fstab'; }
check_lvm-new() { t "VG datavg with 16 MiB extents" '[ "$(vgs --noheadings --units m -o vg_extent_size datavg | tr -d " ")" = 16.00m ]'; t "LV datalv = 50 extents" '[ "$(lvs --noheadings -o seg_size_pe datavg/datalv | tr -d " ")" = 50 ]'; t "ext4 on datalv" '[ "$(blkid -s TYPE -o value /dev/datavg/datalv)" = ext4 ]'; t "fstab mounts it by UUID on /mnt/data" 'grep -q "^UUID=$(blkid -s UUID -o value /dev/datavg/datalv)\s\+/mnt/data" /etc/fstab'; t "mounted on /mnt/data" 'findmnt -no SOURCE /mnt/data | grep -q datavg-datalv'; }
check_lv-extend() { local s; s=$(lvs --noheadings --units m --nosuffix -o lv_size vgsrv/database 2>/dev/null | tr -d ' ' | cut -d. -f1); t "LV size 570–630 MiB" "[ ${s:-0} -ge 570 ] && [ ${s:-0} -le 630 ]"; t "filesystem grown" '[ "$(df -m --output=size /srv/db | tail -1 | tr -d " ")" -ge 540 ]'; t "data intact" 'grep -q important /srv/db/records.db'; }
check_vg-extend() { t "$DISK2 is a PV in appvg" '[ "$(pvs --noheadings -o vg_name '$DISK2' | tr -d " ")" = appvg ]'; t "applv ≥ 2000 MiB" '[ "$(lvs --noheadings --units m --nosuffix -o lv_size appvg/applv | tr -d " " | cut -d. -f1)" -ge 2000 ]'; t "XFS grown" '[ "$(df -m --output=size /app | tail -1 | tr -d " ")" -ge 1950 ]'; }
check_vfat-label() { t "a VFAT filesystem labeled BACKUP exists" '[ "$(blkid -L BACKUP 2>/dev/null)" != "" ] && [ "$(blkid -s TYPE -o value $(blkid -L BACKUP))" = vfat ]'; t "fstab uses LABEL=BACKUP" 'grep -q "^LABEL=BACKUP\s\+/mnt/backup" /etc/fstab'; t "mounted on /mnt/backup" 'findmnt /mnt/backup'; }
check_nfs() { t "localhost:/exports/share mounted on /mnt/share" 'findmnt -no SOURCE /mnt/share | grep -q ":/exports/share"'; t "in /etc/fstab" 'grep -q "/exports/share\s\+/mnt/share\s\+nfs" /etc/fstab'; }
check_autofs() { t "autofs enabled & running" 'enabled autofs && active autofs'; t "/rhome/remoteuser1 automounts" 'ls /rhome/remoteuser1/notes.txt'; }
check_cron() { t "natasha has 23 14 * * * logger \"RHCSA daily\"" 'crontab -l -u natasha | grep -v "^#" | grep -E "^23\s+14\s+\*\s+\*\s+\*\s+.*logger.*RHCSA daily"'; t "crond running & enabled" 'enabled crond && active crond'; }
check_at() { t "atd enabled & running" 'enabled atd && active atd'; local ok=0; for j in $(atq | awk '{print $1}'); do atq | grep -q "^$j.* 23:00:00 " && at -c $j | grep -q "touch /root/at-done" && ok=1; done; t "job at 23:00 runs touch /root/at-done" "[ $ok -eq 1 ]"; }
check_timer() { t "service runs cleanup.sh" 'grep -q "^ExecStart=/usr/local/bin/cleanup.sh" /etc/systemd/system/cleanup.service'; t "timer daily at 02:00" 'systemd-analyze calendar "$(grep -oP "^OnCalendar=\K.*" /etc/systemd/system/cleanup.timer)" | grep -q "Normalized form: \*-\*-\* 02:00:00"'; t "timer enabled & active" 'enabled cleanup.timer && active cleanup.timer'; }
check_chrony() { t "chrony.conf has a server/pool line" 'grep -qE "^(server|pool)\s" /etc/chrony.conf'; t "chronyd enabled & running" 'enabled chronyd && active chronyd'; t "chronyc reports a source" 'chronyc sources | grep -qE "^\^[*+-]"'; }
check_hostname() { t "static hostname" '[ "$(hostnamectl --static)" = servera.lab.example.com ]'; t "serverb resolves" '[ "$(getent hosts serverb | awk "{print \$1}")" = 172.25.250.11 ]'; t "serverb.lab.example.com resolves" '[ "$(getent hosts serverb.lab.example.com | awk "{print \$1}")" = 172.25.250.11 ]'; }
check_fw-services() { t "https runtime" 'firewall-cmd --query-service=https'; t "https permanent" 'firewall-cmd --permanent --query-service=https'; t "cockpit removed runtime" '! firewall-cmd --query-service=cockpit'; t "cockpit removed permanent" '! firewall-cmd --permanent --query-service=cockpit'; }
pwis() { python3 - "$1" "$2" <<'PY' 2>/dev/null
import sys,crypt,spwd
h=spwd.getspnam(sys.argv[1]).sp_pwdp
sys.exit(0 if crypt.crypt(sys.argv[2],h)==h else 1)
PY
}
check_users() { t "group sysmgrs" 'getent group sysmgrs'; t "natasha in sysmgrs" 'id -nG natasha | grep -qw sysmgrs'; t "harry in sysmgrs" 'id -nG harry | grep -qw sysmgrs'; t "sarah nologin" 'getent passwd sarah | grep -qE "(nologin|false)$"'; t "sarah not in sysmgrs" '! id -nG sarah | grep -qw sysmgrs'; t "passwords are flectrag" 'pwis natasha flectrag && pwis harry flectrag && pwis sarah flectrag'; }
check_uid() { t "alex UID 3456" '[ "$(id -u alex)" = 3456 ]'; t "comment Alex Admin" 'getent passwd alex | cut -d: -f5 | grep -qx "Alex Admin"'; t "password redhat" 'pwis alex redhat'; }
check_aging() { t "PASS_MAX_DAYS 90" 'grep -qE "^PASS_MAX_DAYS\s+90\b" /etc/login.defs'; t "natasha max 90" '[ "$(chage -l natasha | grep -i "^Maximum" | awk -F: "{print \$2}" | tr -d " ")" = 90 ]'; t "natasha must change password" 'chage -l natasha | grep -qi "password must be changed"'; }
check_sudo() { t "sudoers valid" 'visudo -c'; t "harry: sudo without password" 'sudo -l -U harry | grep -q "NOPASSWD: ALL"'; t "natasha: no sudo" '! sudo -l -U natasha | grep -q "(ALL"'; }
check_userdel() { t "oldtemp gone" '! id oldtemp'; t "home gone" '[ ! -e /home/oldtemp ]'; }
check_setgid() { t "/shared/reports is 2770 root:finance" '[ "$(stat -c "%a %G" /shared/reports)" = "2770 finance" ]'; }
check_acl() { t "/var/tmp/fstab exists, root:root" '[ "$(stat -c %U:%G /var/tmp/fstab)" = root:root ]'; t "natasha rw" 'getfacl -p /var/tmp/fstab | grep -qx "user:natasha:rw-"'; t "harry none" 'getfacl -p /var/tmp/fstab | grep -qx "user:harry:---"'; t "others r, nobody x" '[ "$(stat -c %A /var/tmp/fstab | cut -c8-10)" = "r--" ] && [ -z "$(find /var/tmp/fstab -perm /111)" ]'; }
check_perm-fix() { t "quinn can create files" 'su - quinn -c "touch /srv/project/.labtest" && rm -f /srv/project/.labtest'; t "quinn can edit plan.txt" 'su - quinn -c "test -w /srv/project/plan.txt"'; t "setgid on /srv/project" '[ -g /srv/project ]'; t "others no access" '[ "$(stat -c %A /srv/project | cut -c8-10)" = "---" ]'; }
check_umask() { t "natasha login umask 0027" '[ "$(su - natasha -c umask)" = 0027 ]'; }
check_ssh-key() { t "ed25519 key without passphrase" 'ssh-keygen -y -P "" -f /home/natasha/.ssh/id_ed25519'; t "natasha → root@localhost by key" 'su - natasha -c "ssh -o BatchMode=yes -o StrictHostKeyChecking=accept-new root@localhost true"'; }
check_se-enforcing() { t "enforcing now" '[ "$(getenforce)" = Enforcing ]'; t "enforcing in config" 'grep -qx "SELINUX=enforcing" /etc/selinux/config'; }
check_se-port() { t "82/tcp is http_port_t" 'semanage port -l | grep -E "^http_port_t\s" | grep -qw 82'; t "httpd running & enabled" 'active httpd && enabled httpd'; t "82/tcp runtime + permanent" 'firewall-cmd --query-port=82/tcp && firewall-cmd --permanent --query-port=82/tcp'; t "curl localhost:82 works" 'curl -s http://localhost:82/ | grep -q Welcome'; }
check_se-fcontext() { t "fcontext rule exists" 'semanage fcontext -l -C | grep -q "^/srv/web"'; t "files labeled httpd_sys_content_t" '[ "$(stat -c %C /srv/web/index.html | cut -d: -f3)" = httpd_sys_content_t ]'; t "matchpathcon agrees (survives relabel)" 'matchpathcon -V /srv/web/index.html'; t "curl localhost works" 'curl -s http://localhost/ | grep -q "Hello from /srv/web"'; }
check_se-bool() { t "httpd_enable_homedirs on" 'getsebool httpd_enable_homedirs | grep -q "on$"'; t "persistent" 'semanage boolean -l -C | grep -q "^httpd_enable_homedirs.*(on"'; }

# ------------------------------------------------------------------ main
need_root
cmd=${1:-help}; task=${2:-}
case $cmd in
  list) for k in $TASKS; do printf "  ${B}%-15s${N} %s\n" "$k" "${DESC[$k]}"; done ;;
  setup) [ -n "$task" ] || die "usage: $0 setup TASK"; [[ " $TASKS " == *" $task "* ]] || die "unknown task $task"
         echo "${B}$task${N}: ${DESC[$task]}"; if declare -F "setup_$task" >/dev/null; then "setup_$task"; fi; info "ready — solve it, then: $0 check $task" ;;
  check) [ -n "$task" ] || die "usage: $0 check TASK|all"
         list=$task; [ "$task" = all ] && list=$TASKS
         for k in $list; do [[ " $TASKS " == *" $k "* ]] || die "unknown task $k"; echo "${B}$k${N} — ${DESC[$k]}"; "check_$k"; done
         echo; echo "${B}$PASS passed, $FAIL failed${N}"; [ $FAIL -eq 0 ] ;;
  *) sed -n '2,15p' "$0" | sed 's/^# \{0,1\}//' ;;
esac
