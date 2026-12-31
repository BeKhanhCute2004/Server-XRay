# One container of a pod. A is NAMESPACE/POD/CONTAINER; a pod that has not got one yet is asked for with nothing at the end.
NS=${A%%/*}; X=${A#*/}; POD=${X%%/*}; C=${X#*/}
cri; b cri; echo "$CRI"; e cri 0
O=""; I=""; S=""; P=""; LOG=""
if [ -n "$CRI" ]; then
  O=$({ boxes pods; boxes ps -a; } | awk -F '|' -v n="$NS" -v p="$POD" '$7 == n && $8 == p')
  # The newest one speaks for it, and one that runs is always the newest.
  I=$(printf '%s\n' "$O" | awk -F '|' -v c="$C" '$1 == "ps" && $9 == c { t = $3 ~ /RUNNING/ ? 99999999999 : $4; if (t > best) { best = t; id = $2 } } END { print id }')
  S=$(printf '%s\n' "$O" | awk -F '|' '$1 == "pods" { t = $3 == "SANDBOX_READY" ? 99999999999 : $4; if (t > best) { best = t; id = $2 } } END { print id }')
elif [ -n "$C" ]; then
  # Nobody but root may ask the runtime. The name of the log file still tells the id, and the id tells the processes.
  for f in "/var/log/containers/${POD}_${NS}_$C"-*.log; do
    X=${f%.log}; X=${X##*-}; if grep -qF "$X" /proc/[0-9]*/cgroup 2>/dev/null; then I=$X; LOG=$f; break; fi; done
fi
b all; printf '%s\n' "$O"; e all 0
b id; echo "$I"; e id 0
if [ -n "$CRI" ] && [ -n "$I" ]; then
  J=$($T $CRI inspect -o json "$I" 2>&1); b inspect; printf '%s\n' "$J"; e inspect $?
  LOG=$(printf '%s\n' "$J" | sed -n 's/^    "logPath": *"\(.*\)".*/\1/p' | head -n 1)
  if [ -n "$LOG" ]; then
    K=${LOG##*/}; K=${K%.log}; case "$K" in ''|*[!0-9]*) K=0;; esac
    if [ "$K" -gt 0 ] && [ -f "${LOG%/*}/$((K - 1)).log" ]; then b prev; echo "${LOG%/*}/$((K - 1)).log"; $T tail -n 100 -- "${LOG%/*}/$((K - 1)).log" 2>&1; e prev $?; fi
  fi
  # Those of its neighbours that have stopped
  X=$(printf '%s\n' "$O" | awk -F '|' '$1 == "ps" && !s[$9]++ && $3 ~ /EXITED/ { print $2 }' | head -n 20); b ended; [ -z "$X" ] || ended $X; e ended 0
fi
if [ -n "$LOG" ]; then b logs; $T tail -n 300 -- "$LOG" 2>&1; e logs $?; fi
if [ -n "$S" ]; then b pod; $T $CRI inspectp -o json "$S" 2>&1; e pod $?; fi
if [ -n "$I" ]; then
  b mine; grep -lF "$I" /proc/[0-9]*/cgroup 2>/dev/null | cut -d / -f 3; e mine 0
  b ps; pl sid pid ppid user stat pcpu rss nlwp args; e ps $?
  P=$(grep -lF "$I" /proc/[0-9]*/cgroup 2>/dev/null | cut -d / -f 3 | sort -n | head -n 1)
  b cg; [ -z "$P" ] || room "$P"; e cg 0
  # Open connections in there, as its own process sees them
  b net; [ -z "$P" ] || cat "/proc/$P/net/tcp" "/proc/$P/net/tcp6" 2>/dev/null | awk '$4 == "01" { n++ } END { if (n) print n }'; e net 0
fi
b ways; [ -z "$CRI" ] || ways; e ways 0
# What the kubelet had to say about this pod, without what it repeats every few seconds
b kubelet
if has journalctl; then
  X=$(for u in kubelet k3s k3s-agent rke2-server rke2-agent snap.microk8s.daemon-kubelite; do echo "-u $u"; done)
  $T journalctl $X --since -6h -n 6000 --no-pager -o short-iso 2>&1 | grep -F "$POD" | grep -vE '\] "(SyncLoop|Observed pod startup|Generic \(PLEG\)|Finished parsing|Started container|Created container)' | cut -c 1-1500 | tail -n 200; e kubelet 0
else e kubelet 127; fi
