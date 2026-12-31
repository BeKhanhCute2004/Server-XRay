# file: where it goes, size: how many bytes will come, over: 1 when it may take the place of what is there.
# Everything goes first into a file of its own beside it. What is there stays whole until the new one has arrived whole.
file=$(inside "$file")
say() { printf '\n@@%s %s\n' "$N" "$*"; }
main() {
  A=$file; guard
  [ ! -L "$file" ] || file=$(readlink -f -- "$file")
  dir=${file%/*}; dir=${dir:-/}
  [ -d "$dir" ] || { say gone; return; }
  [ ! -d "$file" ] || { say folder; return; }
  if [ -e "$file" ] && [ "$over" != 1 ]; then say there $(stat -c '%s %Y' -- "$file"); return; fi
  set -- $(stat -f -c '%a %S' -- "$dir" 2>/dev/null); left=$((${1:-0} * ${2:-0}))
  [ "$left" = 0 ] || [ "$left" -gt "$size" ] || { say full "$left"; return; }
  new=$(mktemp "$dir/.xray-XXXXXX" 2>&1) || { say denied "${new##*: }"; return; }
  # Whatever breaks from here on takes the half of a file with it.
  trap 'Z=$?; rm -f -- "$new"; b done; e done $Z' EXIT; trap 'exit 1' HUP INT TERM PIPE
  say ready
  why=$(head -c "$size" 2>&1 > "$new"); got=$(wc -c < "$new" | tr -d ' ')
  [ "$got" = "$size" ] || { say short "$got" "$why"; return; }
  if [ -e "$file" ]; then
    # The new one takes over the rights, the owner and the labels of the old one.
    chmod "$(stat -c %a -- "$file")" "$new"
    if chown "$(stat -c %u:%g -- "$file")" "$new" 2>/dev/null; then
      ! has setfacl || getfacl -p -- "$file" 2>/dev/null | setfacl --set-file=- -- "$new" 2>/dev/null
      ! has chcon || chcon --reference="$file" -- "$new" 2>/dev/null
    elif [ -w "$file" ]; then
      # Not allowed to give a file away, but to write into this one: so it keeps everything by staying the same file.
      why=$(cat < "$new" 2>&1 > "$file") && [ "$(wc -c < "$file" | tr -d ' ')" = "$size" ] || { say broken "$why"; return; }
      say kept $(stat -c '%s %a %U:%G' -- "$file"); return
    fi
  else chmod =rw "$new"; fi
  why=$(mv -f -- "$new" "$file" 2>&1) || { say denied "${why##*: }"; return; }
  say kept $(stat -c '%s %a %U:%G' -- "$file")
}
main; exit
