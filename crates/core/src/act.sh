# Around one command that changes something. K kind of place, A its name, G when a process began, M who manages it.
# A line that breaks must not stop this half way. What gets started here still sees the usual signals.
trap : PIPE HUP TERM
now() {
  case "$K" in
    svc) if [ "$M" = 0 ]; then systemctl show -p ActiveState -p SubState -p Result -p NRestarts -- "$A" 2>&1; else rc-service "${A%.service}" status 2>&1; fi;;
    ctr) $M inspect --type container --format '{{.State.Status}} {{.State.ExitCode}}' -- "$A" 2>&1;;
    # Whether the container that was meant still runs, or which one has come in its place
    pod) X=${A#*/}; for i in $($T $M ps -q --state Running --label "io.kubernetes.pod.namespace=${A%%/*}" --label "io.kubernetes.pod.name=${X%%/*}" \
      --label "io.kubernetes.container.name=${X#*/}" 2>/dev/null); do if [ "$i" = "$G" ]; then echo there; else echo "new $i"; fi; done;;
    pid) s=$(cat "/proc/$A/stat" 2>/dev/null); set -f; set -- ${s##*) }; [ "${20}" != "$G" ] || [ "$1" = Z ] || echo there;;
  esac
}
# Something that starts well may still fall over right away, and something that was asked to stop may take a moment.
after() {
  case "$K" in pid) n=2;; pod) n=15;; *) n=1;; esac
  i=0; while [ $i -lt $n ]; do
    case "$K" in pid|pod) case "$K $(now)" in "pid "|"pod new"*) break;; esac;; esac
    sleep 1; i=$((i + 1)); done
  b after; now; e after 0
  if [ "$K" = svc ] && [ "$M" = 0 ]; then b log; $T journalctl -u "$A" -n 15 --no-pager -o cat 2>&1; e log 0; fi
}
