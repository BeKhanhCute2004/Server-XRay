# server-xray: read-only scan. Sent over stdin, never written to disk.
# Every section is framed as: @@XRAY <name> / output / @@END <name> <exit code>
LC_ALL=C; export LC_ALL
PATH="$PATH:/usr/sbin:/sbin"; export PATH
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
b conn; if has ss; then $T ss -tnp state established 2>&1 | awk 'NR < 5002; END { if (NR > 5001) print "total", NR - 1 }'; e conn 0; else e conn 127; fi
# Without ss (Alpine, small images) the kernel's own tables say the same, and /proc/PID/fd says whose socket it is.
b sock; if ! has ss; then
  for f in tcp tcp6 udp udp6; do echo "@$f"; awk 'NR < 8001; $4 == "01" { n++ } END { if (NR > 8000) print "total", n + 0 }' /proc/net/$f 2>/dev/null; done
  echo @fd; ls -l /proc/[0-9]*/fd 2>/dev/null | sed -n -e 's#^/proc/\([0-9]*\)/fd:$#p \1#p' -e 's/.*socket:\[\([0-9]*\)\]$/s \1/p'
fi; e sock 0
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
  if [ -n "$I" ]; then $T $D inspect --type container --format '{{.Id}}|{{.RestartCount}}|{{json .NetworkSettings.Ports}}|{{json .Mounts}}' $I 2>/dev/null; fi
  e ctrx $?
else e ctrx 127; fi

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
b c2; counters; e c2 0
