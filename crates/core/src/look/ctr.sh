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
b cg; case "$P" in ''|0) ;; *) room "$P";; esac; e cg 0
# Open connections in there, as its own process sees them
b net; case "$P" in ''|0) ;; *) cat "/proc/$P/net/tcp" "/proc/$P/net/tcp6" 2>/dev/null | awk '$4 == "01" { n++ } END { if (n) print n }';; esac; e net 0
