# Around one command that changes something. K kind of place, A its name, G when a process began, M who manages it.
# A line that breaks must not stop this half way. What gets started here still sees the usual signals.
trap : PIPE HUP TERM
now() {
  case "$K" in
    svc) if [ "$M" = 0 ]; then systemctl show -p ActiveState -p SubState -p Result -p NRestarts -- "$A" 2>&1; else rc-service "${A%.service}" status 2>&1; fi;;
    ctr) $M inspect --type container --format '{{.State.Status}} {{.State.ExitCode}}' -- "$A" 2>&1;;
    pid) s=$(cat "/proc/$A/stat" 2>/dev/null); set -f; set -- ${s##*) }; [ "${20}" != "$G" ] || [ "$1" = Z ] || echo there;;
  esac
}
# Something that starts well may still fall over right away, and something that was asked to stop may take a moment.
after() {
  i=0; while [ $i -lt 2 ]; do if [ "$K" = pid ] && [ -z "$(now)" ]; then break; fi; sleep 1; i=$((i + 1)); [ "$K" = pid ] || break; done
  b after; now; e after 0
  if [ "$K" = svc ] && [ "$M" = 0 ]; then b log; $T journalctl -u "$A" -n 15 --no-pager -o cat 2>&1; e log 0; fi
}
