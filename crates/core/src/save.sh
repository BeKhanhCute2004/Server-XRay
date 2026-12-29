# file: what to write, was: its checksum when it was opened, text and size: the new contents, copy: a name for a copy
# of the old ones, keep: stay with the new ones whatever the test says, units: who may be using it.
# A line that breaks must not stop this half way.
trap '' PIPE HUP TERM
file=$(inside "$file")
sum() { if has sha256sum; then sha256sum; else cksum; fi; }
length() { printf %s "$1" | wc -c | tr -d ' '; }
# Over the old contents first and cut to length afterwards: the file keeps its owner, rights, links and labels,
# and a full disk cannot leave it empty, because its place on the disk is never given back.
put() { printf %s "$1" | dd of="$file" bs=65536 conv=notrunc 2>&1 && dd if=/dev/null of="$file" bs=1 seek="$2" count=0 2>&1; }
back() { b back; put "$old" "$(length "$old")" >/dev/null; [ "$(sum < "$file")" = "$was" ]; e back $?; }
# Nothing runs before the last line of this script has arrived.
main() {
  is=$(sum < "$file" 2>&1) || { b closed; echo "$is"; e closed 1; return; }
  [ "$is" = "$was" ] || { b changed; e changed 0; return; }
  old=$(cat < "$file"; echo x); old=${old%x}
  # Both texts have to come through this shell unharmed before the file is touched.
  if [ "$(printf %s "$old" | sum)" != "$was" ] || [ "$(length "$text")" != "$size" ]; then b odd; e odd 0; return; fi
  want=$(printf %s "$text" | sum)
  if [ -n "$copy" ]; then b copy; cp -p -- "$file" "$copy" 2>&1; C=$?; e copy $C; [ $C = 0 ] || return; fi
  b write; out=$(put "$text" "$size"); C=$?; [ $C = 0 ] || echo "$out"; [ "$(sum < "$file")" = "$want" ] || C=1; e write $C
  if [ $C != 0 ]; then back; elif test_it || [ -n "$keep" ]; then
    for u in $units; do if systemctl cat "$u.service" >/dev/null 2>&1 || [ -e "/etc/init.d/$u" ]; then b next; echo "$u"; e next 0; break; fi; done
  else back; fi
  b sum; sum < "$file"; e sum $?
}
main
