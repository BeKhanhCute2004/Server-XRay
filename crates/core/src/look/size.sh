guard below; [ -z "$DEAD" ] || exit 0
A=$(inside "$A")
Z=""; du -0 -s /dev/null >/dev/null 2>&1 && Z="-0"
# -x: stay on this file system. Stops after 15 seconds and keeps what it has measured so far.
b du; { $L du $Z -xk -d 2 -- "$A" 2>/dev/null; printf '\nrc %s\n' $?; } | head -c 3000000; e du 0
