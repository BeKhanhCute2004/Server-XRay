file=$(inside "$file")
sum() { if has sha256sum; then sha256sum; else cksum; fi; }
b stat; stat -L -c '%F|%s|%a|%U|%G|%h' -- "$file" 2>&1; e stat $?
S=$(stat -L -c %s -- "$file" 2>/dev/null)
if [ -f "$file" ] && [ "${S:-0}" -le "$most" ]; then
  b can; [ -w "$file" ]; e can $?
  b sum; sum < "$file" 2>&1; e sum $?
  b body; cat < "$file"; e body $?
  # Read twice: a file that is being written right now should not be edited.
  b again; sum < "$file" 2>&1; e again $?
fi
