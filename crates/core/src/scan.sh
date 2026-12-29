# server-xray: read-only scan. Sent over stdin, never written to disk.
# Every section is framed as: @@XRAY <name> / output / @@END <name> <exit code>
LC_ALL=C; export LC_ALL
PATH="$PATH:/usr/sbin:/sbin"; export PATH
if command -v timeout >/dev/null 2>&1; then T="timeout ${W:-2}"; else T=""; fi
b() { printf '\n@@XRAY %s\n' "$1"; }
e() { printf '\n@@END %s %s\n' "$1" "$2"; }
has() { command -v "$1" >/dev/null 2>&1; }

# Counters are read at the start and again at the end; the difference is the current speed.
counters() { grep '^cpu' /proc/stat; echo "now $(cat /proc/uptime)"; cat /proc/net/dev; echo "@disk"; cat /proc/diskstats; echo "@proc"
  # pid and CPU ticks used so far. The name is in brackets and may hold spaces, so cut after the last one.
  cat /proc/[0-9]*/stat 2>/dev/null | awk '{ p = $1; sub(/^.*\) /, ""); print p, $12 + $13 }'; }
b c1; counters; e c1 0
b host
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
grep '^PRETTY_NAME=' /etc/os-release
grep -E '^(MemTotal|MemFree|MemAvailable|Buffers|Cached|SReclaimable|Shmem|SwapTotal|SwapFree):' /proc/meminfo
e host 0

b addr; if has ip; then $T ip -o addr show; e addr $?; else e addr 127; fi
b listen; if has ss; then $T ss -H -tunlp; e listen $?; else e listen 127; fi
b conn; if has ss; then $T ss -H -tnp state established | head -n 5000; e conn 0; else e conn 127; fi
b proc; pl sid pid ppid user stat pcpu rss nlwp cgroup args | cut -c 1-600; e proc $?
b svc; if has systemctl; then $T systemctl list-units --type=service --all --no-legend --plain --no-pager 2>&1; e svc $?; else e svc 127; fi
# -l: local file systems only, so a dead NFS mount cannot hang the scan. BusyBox does not know it.
if df -Pl / >/dev/null 2>&1; then l=l; else l=""; fi
b df; $T df -PTk$l; e df $?
b inode; $T df -Pi$l; e inode $?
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
if has journalctl; then $T journalctl -p err --since -24h -n 200 --no-pager -o short-iso 2>&1; e log $?; else e log 127; fi
sleep 0.5 2>/dev/null || sleep 1
b c2; counters; e c2 0
