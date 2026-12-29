guard below; [ -z "$DEAD" ] || exit 0
A=$(inside "$A")
b big
if find / -maxdepth 0 -printf '' >/dev/null 2>&1; then
  { $L find "$A" -xdev -type f -size +20M -printf '%s|%T@|%u|%p\0' 2>/dev/null; printf '\nrc %s\n' $?; } | head -c 3000000; e big 0
else e big 127; fi
