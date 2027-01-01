# server-xray: read-only scan. Sent over stdin, never written to disk.
# Every section is framed as: @@XRAY <name> / output / @@END <name> <exit code>
LC_ALL=C; export LC_ALL
PATH="$PATH:/usr/sbin:/sbin:/usr/local/bin:/usr/local/sbin:/snap/bin"; export PATH
# Old BusyBox wants "timeout -t 2". Tried once here, so a wrong form cannot break every command below.
if timeout -k 1 1 true >/dev/null 2>&1; then LIM="timeout -k 1 ${W:-2}"; elif timeout 1 true >/dev/null 2>&1; then LIM="timeout ${W:-2}"
elif timeout -t 1 true >/dev/null 2>&1; then LIM="timeout -t ${W:-2}"; else LIM=""; fi
# Behind a pipe nobody sees how a command ended, so the end of its time is said in a line of its own, past the pipe.
exec 3>&1
limit() {
  $LIM "$@" 3>&-; LS=$?
  case $LS in 124|137|143) printf '\n@@SLOW\n' >&3;; esac
  return $LS
}
T=limit
b() { printf '\n@@XRAY %s\n' "$1"; }
e() { printf '\n@@END %s %s\n' "$1" "$2"; }
has() { command -v "$1" >/dev/null 2>&1; }
trap 'Z=$?; b "done"; e "done" $Z' 0

# Counters are read at the start and again at the end; the difference is the current speed.
counters() { grep '^cpu' /proc/stat; echo "now $(cat /proc/uptime)"; cat /proc/net/dev; echo "@disk"; cat /proc/diskstats; echo "@proc"
  # pid and CPU ticks used so far. The name is in brackets and may hold spaces, so cut after the last one.
  cat /proc/[0-9]*/stat 2>/dev/null | awk '{ p = $1; sub(/^.*\) /, ""); print p, $12 + $13 }'; }
b c1; counters; e c1 0
b host
echo "system=$(uname -s)"
echo "hostname=$(cat /proc/sys/kernel/hostname)"
echo "kernel=$(uname -r)"
echo "cores=$(grep -c '^processor' /proc/cpuinfo)"
echo "uptime=$(cat /proc/uptime)"
echo "loadavg=$(cat /proc/loadavg)"
echo "uid=$(id -u)"
# Everything the scan starts shares its session id, so it can leave itself out of the process list.
read -r X < /proc/$$/stat; X=${X##*) }; X=${X#* * * }; echo "sid=${X%% *}"
# Where this visit comes from, as the server sees it. sudo forgets that, but the shell that started sudo still knows.
X=${SSH_CONNECTION:-$(tr '\0' '\n' 2>/dev/null < /proc/$PPID/environ | sed -n 's/^SSH_CONNECTION=//p')}; echo "visitor=${X%% *}"
echo "now=$(date '+%s %z')"
echo "hz=$(getconf CLK_TCK 2>/dev/null || echo 100)"
grep '^PRETTY_NAME=' /etc/os-release 2>/dev/null || echo "PRETTY_NAME=$(head -n 1 /etc/redhat-release 2>/dev/null)"
# When the server is itself a container, every process carries this same prefix.
echo "init=$(tr '\n' ' ' < /proc/1/cgroup 2>/dev/null)"
grep -E '^(MemTotal|MemFree|MemAvailable|Buffers|Cached|SReclaimable|Shmem|SwapTotal|SwapFree):' /proc/meminfo
e host 0

b addr; if has ip; then $T ip -o addr show; e addr $?
else awk '/32 host/ && ip !~ /^127/ { print "0: ? inet " ip } { ip = $2 }' /proc/net/fib_trie 2>/dev/null | sort -u; e addr 0; fi
# No -H here: ss learned to leave out its heading only in 2016.
b listen; if has ss; then $T ss -tunlp 2>&1; e listen $?; else e listen 127; fi
# A crowd is cut to 5000 lines, with the full count below them.
b conn; if has ss; then $T ss -tnp state established 2>&1 | awk 'NR < 5002; END { if (NR > 5001) print "total ESTAB", NR - 1 }'; e conn 0; else e conn 127; fi
has ss || socks 't ~ /tcp/ ? $4 ~ /01|0A/ : $4 == "07"'
# What that list leaves out: calls that ended within the last minute, calls nobody answers, and everything inside containers, which have a network
# of their own. The kernel's tables show it to everybody, and the number of the file tells which ones share a network. Counted here, by
# who calls whom, so that a crowd stays small: COUNT CONTAINER STATE DIRECTION HERE PORT THERE, the port being the one that answers.
b talk
TC=$(grep -HoE '[0-9a-f]{64}' /proc/[0-9]*/cgroup 2>/dev/null | awk -F'[/:]' '!s[$NF]++ { print $3, $NF }' | head -n 300)
TN=$({ ls -i /proc/self/net/tcp; [ -z "$TC" ] || ls -i $(printf '%s\n' "$TC" | sed 's|^\([0-9]*\).*|/proc/\1/net/tcp|'); } 2>/dev/null)
TF=$(printf '%s\n' "$TN" | awk '$2 && !s[$1]++ { print $2 }' | head -n 130)
# $1 are the states to look for. Nobody had the time to answer a call that was only just made: it gets a line of its own, with state 00 and the
# port it comes from behind it. If it still waits at the end of the scan, it counts as well.
calls() { { printf '%s\n' "$TC" "$TN"; [ "$1" = 02 ] || $LIM grep -HB1 '32 host LOCAL' $(printf '%s\n' "$TF" | sed -n 's/tcp$/fib_trie/p' | grep -v self) /dev/null 2>/dev/null 3>&-
  $LIM grep -HE "^ *[0-9]+: [0-9A-F]+:[0-9A-F]+ [0-9A-F]+:[0-9A-F]+ ($1) " $(printf '%s\n' "$TF" | sed 'p; s/$/6/') 2>/dev/null 3>&-; } | awk '
  NF == 2 && $2 !~ /^\// { id[$1] = substr($2, 1, 12); next }
  NF == 2 { split($2, a, "/"); p = a[3]; if (!($1 in net)) { net[$1] = p; who[p] = p == "self" ? "-" : id[p] } else if (net[$1] != "self") who[net[$1]] = who[net[$1]] "," id[p]; next }
  NF == 3 && $3 !~ /^127\./ { split($1, a, "/"); p = a[3]; if (!((p, $3) in seen)) { seen[p, $3]; addr[++m] = p " " $3 } next }
  NF < 8 { next }
  { sub(/:/, " "); split($1, a, "/"); p = a[3]; split($3, h, ":"); split($4, t, ":") }
  $5 == "0A" { open[$1, h[2]]; next }
  # This machine to itself, and what the list above has
  h[1] == t[1] || ($5 == "01" && p == "self") { next }
  $5 == "02" && $8 == "00000000" { just[who[p] " 00 out " h[1] " " t[2] " " t[1] " " h[2]]; next }
  # A visitor may outlive the program that let it in.
  { y = $5 != "02" && ((($1, h[2]) in open) || (h[2] < "8000" && "8000" <= t[2])); c[who[p] " " $5 " " (y ? "in " h[1] " " h[2] : "out " h[1] " " t[2]) " " t[1]]++ }
  END { near = "(0A|A8C0|1[0-9A-F]AC)$|^......F[CD]"
    for (r = 1; r <= m; r++) { split(addr[r], f, " "); print "ip", who[f[1]], f[2] }
    for (r = 1; r < 4; r++) for (k in c) { split(k, f, " "); if ((f[3] == "out" ? 1 : f[6] ~ near ? 2 : 3) == r && n++ < 1500) print c[k], k }
    for (k in just) if (j++ < 300) print 1, k }'; }
O=$(calls '01|02|06|0A'); [ -z "$O" ] || printf '%s\n' "$O"; e talk 0
J=""; case "$O" in (*' 00 out '*) J=1;; esac
case "$O" in (*' - 02 '*|*' - 00 '*) if has ss; then b wait; $T ss -tnp state syn-sent 2>/dev/null | head -n 300; e wait 0; fi;; esac
b proc; pl sid pid ppid user stat pcpu rss nlwp cgroup args | cut -c 1-800; e proc $?
b svc; if has systemctl; then $T systemctl list-units --type=service --all --no-legend --plain --no-pager 2>&1; e svc $?
elif has rc-status; then
  # OpenRC, written in the columns systemctl uses
  $T rc-status -a 2>&1 | sed 's/\x1b\[[0-9;]*[A-Za-z]//g' | awk '/\[ *(started|crashed|stopped|inactive)/ { n = $1; w = ($0 ~ /started/) ? "active running" : ($0 ~ /crashed/) ? "failed failed" : "inactive dead"; if (!(n in seen)) print n ".service loaded " w " " n; seen[n] = 1 }'; e svc 0
else e svc 127; fi
b df; local_df blocks; e df $?
b inode; local_df inodes; e inode $?
# Shares are asked all at once, each on its own. Not with limit: that says this server is slow, and here it is another one that does not answer.
b share; ASK=$LIM; NET=$(mounted net | awk '!s[$2]++' | head -n 40)
if [ -n "$NET" ] && [ -n "$ASK" ]; then
  OLD=$(case "$NET" in (*fuse*) waiting;; esac)
  printf '%s\n' "$NET" | { while read -r t s a m; do {
    p=$(plain "$m"); O=""; C=124; if answers "$t" "$p"; then O=$($ASK stat -f -c '%S %b %f %a %c %d' -- "$p" 2>&1 3>&-); C=$?; fi
    printf '%s %s %s %s %s %s\n' "$C" "$t" "$s" "$a" "$m" "$O"
  } & done; wait; }
fi; e share 0
# File systems nobody can write to, each with what /etc/fstab wants: "ro", "rw", or "-" when it has no line there. One that should take writes
# was locked by the kernel after an error; newer kernels say so themselves, and get a "!". The options stay here, passwords of shares are in them.
b ro; F=/etc/fstab; [ -r $F ] || F=/dev/null
awk -v F=$F 'FILENAME == F { if ($1 !~ /^#/) o[$2] = $4 ~ /(^|,)ro(,|$)/ ? "ro" : "rw"; next } $3 !~ /^(tmpfs|overlay|squashfs|proc|sysfs|cgroup|nsfs)/ { r[$2] = $4 ~ /,(emergency_ro|shutdown)(,|$)/ ? 2 : $4 ~ /^ro(,|$)/ }
  END { for (m in r) if (r[m]) print m, r[m] == 2 ? "!" : (m in o) ? o[m] : "-" }' $F /proc/mounts | head -n 500; e ro 0
# Which drives lie below LVM, RAID and encrypted volumes.
b dm; grep -H . /sys/block/dm-*/dm/name 2>/dev/null; ls -d /sys/block/dm-*/slaves/* /sys/block/md*/slaves/* 2>/dev/null; e dm 0

D=""; if has docker; then D=docker; elif has podman; then D=podman; fi
b ctr
if [ -n "$D" ]; then
  O=$($T $D ps -a --no-trunc --format '{{.ID}}|{{.Names}}|{{.Image}}|{{.State}}|{{.Status}}' 2>&1); C=$?
  printf '%s\n' "$O"; e ctr $C
else e ctr 127; fi
b ctrx
if [ -n "$D" ]; then
  # Starting the docker command is the most expensive step of the scan, so the ids come from the list above.
  I=$(printf '%s\n' "$O" | cut -d '|' -f 1 | grep -E '^[0-9a-f]{12,}$' | head -n 300)
  # Environment variables are never requested: they often hold secrets.
  if [ -n "$I" ]; then $T $D inspect --type container --format '{{.Id}}|{{.RestartCount}}{{range .NetworkSettings.Networks}} {{.IPAddress}}{{end}}|{{json .NetworkSettings.Ports}}|{{json .Mounts}}' $I 2>/dev/null; fi
  e ctrx $?
else e ctrx 127; fi
# On a Kubernetes node the names of the log files say which container is which, and everybody may list them. The rest is only told to root.
b kube
if [ -d /var/log/containers ] || [ -d /var/lib/kubelet ]; then
  if cri; then
    O=$(boxes ps -a); boxes pods; printf '%s\n' "$O"
    I=$(printf '%s\n' "$O" | awk -F '|' '!s[$7, $8, $9]++ && $3 ~ /EXITED/ { print $2 }' | head -n 40); [ -z "$I" ] || ended $I
    $T $CRI images 2>/dev/null | awk 'NR > 1 && NF > 2 { print "img|" $3 "|" $1 ":" $2 }'
  else for f in /var/log/containers/*.log; do printf 'log|%s\n' "${f##*/}"; done | head -n 800; fi
  ways
  for f in /etc/kubernetes/pki/apiserver.crt /var/lib/kubelet/pki/kubelet-client-current.pem; do [ ! -r $f ] || echo "cert|$f|$($T openssl x509 -noout -enddate -in $f 2>/dev/null)"; done
  [ ! -e /var/lib/kubelet/config.yaml ] || echo "kubelet|"
  e kube 0
else e kube 127; fi

b log
if has journalctl; then $T journalctl -p err --since -24h -n 200 --no-pager -o short-iso 2>&1; e log $?
else
  F=""; for f in /var/log/messages /var/log/syslog; do [ -e "$f" ] && F=$f; done
  if [ -z "$F" ]; then e log 127; elif [ ! -r "$F" ]; then echo "Permission denied"; e log 1
  else tail -c 400000 "$F" | grep -E "^($(date '+%b %e')|$(date '+%Y-%m-%d')|$(date -d @$(($(date +%s) - 86400)) '+%b %e' 2>/dev/null || date '+%b %e'))" | grep -iE 'error|fail|panic|out of memory|oom-kill|segfault' | tail -n 200; e log 0; fi
fi
# A cheap fingerprint of the files that decide who may do what. Only size, time, owner and a checksum: never the contents.
b marks
real() { for f in "$@"; do [ -f "$f" ] && printf '%s\n' "$f"; done | head -n 300; }
O=$IFS; IFS='
'
set -- $(real /etc/passwd /etc/group /etc/shadow /etc/sudoers /etc/sudoers.d/* /etc/ssh/sshd_config /etc/ssh/sshd_config.d/* /etc/crontab /etc/cron.d/* /var/spool/cron/crontabs/* /var/spool/cron/* \
  $(key_files) /etc/hosts /etc/resolv.conf /etc/fstab /etc/sysctl.conf /etc/sysctl.d/* /etc/ld.so.preload /etc/docker/daemon.json /etc/nginx/nginx.conf)
IFS=$O
P=$(real /var/lib/dpkg/status /var/lib/rpm/rpmdb.sqlite /var/lib/rpm/Packages /lib/apk/db/installed)
$T stat -L -c 's|%Y|%s|%a|%U|%n' "$@" $P 2>/dev/null
$T cksum "$@" 2>/dev/null | sed 's/^/k|/'
# People who can log in, and who belongs to the powerful groups
awk -F: '$7 !~ /(nologin|false|sync|halt|shutdown)$/ && $7 != "" { print "u|" $1 "|" $3 "|" $7 }' /etc/passwd
grep -E '^(root|sudo|wheel|admin|docker|adm|libvirt|lxd):' /etc/group | awk -F: '{ print "g|" $1 "|" $4 }'
e marks 0
sleep 0.5 2>/dev/null || sleep 1
[ -z "$J" ] || { b late; calls 02; e late 0; }
b c2; counters; e c2 0
