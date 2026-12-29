guard
r df df -PTk -- "$A"
r inode df -Pi -- "$A"
b mounts; cat /proc/self/mountinfo; e mounts $?
under() { [ -e "$1" ] || return; for x in "$1"/slaves/*; do if [ -e "$x" ]; then under "$x"; else basename "$(readlink -f "$1")"; fi; done; }
b under; under "/sys/dev/block/$(awk -v m="$A" '$5 == m { d = $3 } END { print d }' /proc/self/mountinfo)" 2>/dev/null | sort -u; e under 0
# Removed files that a program still has open, on this partition only. Same inode = same file.
V=$(stat -c %d -- "$A/." 2>/dev/null)
b deleted
$T find /proc/[0-9]*/fd -maxdepth 1 -lname '/* (deleted)' -printf '%p|%l\n' 2>/dev/null | head -n 400 | while IFS='|' read -r p l; do
  q=${p#/proc/}; I=$(stat -L -c '%d|%s|%i' -- "$p" 2>/dev/null)
  [ "${I%%|*}" = "$V" ] && echo "${I#*|}|${q%%/*}|$(cat "/proc/${q%%/*}/comm" 2>/dev/null)|$l"; done
e deleted 0
case "$A" in /|/var|/var/*) ;; *) exit 0;; esac
b journal; if has journalctl; then $T journalctl --disk-usage 2>/dev/null; fi; e journal 0
D=docker; has docker || D=podman
# Adding up the space of containers may take long, so first see within two seconds whether the daemon answers at all.
b ctr; echo "@$D"; if has $D; then O=$(limit 2 $D version 2>&1); C=$?; if [ $C = 0 ]; then $L $D system df 2>&1; C=$?; else printf '%s\n' "$O"; fi; e ctr $C; else e ctr 127; fi
