D=docker; has docker || D=podman
b manager; echo $D; e manager 0
b inspect; if has $D; then $T $D inspect --type container -- "$A" 2>&1; C=$?; else C=127; fi; e inspect $C
# A daemon that gives no answer is asked once, not six times.
[ $C = 0 ] || exit 0
I=$($T $D inspect --type container --format '{{.State.Pid}} {{.Image}}' -- "$A" 2>/dev/null)
P=${I%% *}; I=${I#* }
b history; [ -n "$I" ] && $T $D history --no-trunc --format '{{.CreatedAt}}|{{.Size}}|{{.CreatedBy}}' "$I" 2>&1; e history $?
r logs $D logs --tail 300 --timestamps -- "$A"
b diff; $T $D diff -- "$A" 2>&1 | head -n 400; e diff 0
b top; case "$P" in ''|0) ;; *) $T $D top "$A" -eo pid,ppid,uid,stat,pcpu,rss,nlwp,args 2>&1 | tail -n +2;; esac; e top 0
b cg
case "$P" in ''|0) ;; *)
  C=$(sed -n 's/^0:://p' "/proc/$P/cgroup" 2>/dev/null); C="/sys/fs/cgroup$C"
  [ -f "$C/memory.current" ] && grep -H . "$C/memory.current" "$C/memory.max" "$C/memory.events" "$C/cpu.max" "$C/cpu.stat" "$C/pids.current" "$C/pids.max" 2>/dev/null;;
esac; e cg 0
# Joins only the network view of the container; nothing runs from its image.
b net; case "$P" in ''|0) e net 0;; *) if has nsenter && has ss; then $T nsenter -t "$P" -n ss -tuna 2>&1; e net $?; else e net 127; fi;; esac
