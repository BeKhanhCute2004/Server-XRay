guard any
A=$(inside "$A")
r self stat -c '%F|%a|%A|%U|%G|%Y|%h|%i' -- "${A%/}/."
b fs; $T df -PTk -- "$A" 2>/dev/null | tail -n 1; e fs 0
b mounts; cat /proc/self/mountinfo; e mounts $?
# Where a link leads is found by going there, and that may be the share that does not answer.
Y=%Y; [ -z "$DEAD" ] || Y="?"
F="%y|$Y|%m|%u|%g|%s|%T@|%n|%f\\0%l\\0"; find / -maxdepth 0 -printf '' >/dev/null 2>&1 || F=""
# busybox: no -printf, and link targets are left out
C='%F|-|%a|%U|%G|%s|%Y|%h|%n'
# find goes to everything it lists. With such a share right in this folder, everything else is asked for by name.
near=$(printf '%s\n' "$DEAD" | while read -r t s a p; do case "${p#"$HERE"}" in "$p"|*/*) ;; *) echo yes; break;; esac; done)
by_name() {
  set --; for f in * .[!.]* ..?*; do
    case "$DEAD
" in *" $HERE$f
"*) continue;; esac
    # A pattern that matches nothing stays as it is.
    case "$f" in '*'|'.[!.]*'|'..?*') [ -L "$f" ] || [ -e "$f" ] || continue;; esac
    set -- "$@" "./$f"; [ $# -lt 2000 ] || break
  done
  [ $# = 0 ] || if [ -n "$F" ]; then $T find "$@" -maxdepth 0 -printf "$F"; else $T stat -c "$C" -- "$@"; fi
}
b list
if [ -d "$A" ] && { [ ! -r "$A" ] || [ ! -x "$A" ]; }; then echo "Permission denied"; e list 1
elif [ -n "$near" ]; then (cd "$A" && by_name) 2>&1 | head -c 2000000; e list 0
elif [ -n "$F" ]; then $T find "$A/" -mindepth 1 -maxdepth 1 -printf "$F" 2>&1 | head -c 2000000; e list 0
else (cd "$A" && $T find . ! -name . -prune -exec stat -c "$C" {} + ) 2>&1 | head -c 2000000; e list 0
fi
