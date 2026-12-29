A=$(inside "$A")
r self stat -c '%F|%a|%A|%U|%G|%Y|%h|%i' -- "${A%/}/."
b fs; $T df -PTk -- "$A" 2>/dev/null | tail -n 1; e fs 0
b mounts; cat /proc/self/mountinfo; e mounts $?
b list
if [ -d "$A" ] && { [ ! -r "$A" ] || [ ! -x "$A" ]; }; then echo "Permission denied"; e list 1
elif find / -maxdepth 0 -printf '' >/dev/null 2>&1; then
  $T find "$A/" -mindepth 1 -maxdepth 1 -printf '%y|%Y|%m|%u|%g|%s|%T@|%n|%f\0%l\0' 2>&1 | head -c 2000000; e list 0
else
  # busybox: no -printf, and link targets are left out
  (cd "$A" && $T find . ! -name . -prune -exec stat -c '%F|-|%a|%U|%G|%s|%Y|%h|%n' {} + ) 2>&1 | head -c 2000000; e list 0
fi
