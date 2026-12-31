# file: what to hand over. A folder goes as an archive that is made on the way, so nothing is written on the server.
# After the line "@@N body SIZE WHEN KIND" come the bytes and nothing else. SIZE is - when nobody can know it before.
file=$(inside "$file")
say() { printf '\n@@%s %s\n' "$N" "$*"; }
main() {
  A=$file; guard
  if [ -d "$file" ]; then
    at=$(cd -P -- "$file" 2>/dev/null && pwd -P) && [ -r "$at" ] || { say denied; return; }
    up=${at%/*}; name=${at##*/}; z=
    # Not every tar can press what it packs.
    ! tar -czf /dev/null -C / etc/hostname 2>/dev/null || z=z
    say body - 0 "t${z:+g}${z:-ar}"
    tar "-c${z}f" - -C "${up:-/}" -- "$name"
  elif [ -f "$file" ]; then
    [ -r "$file" ] || { say denied; return; }
    set -- $(stat -L -c '%s %Y' -- "$file" 2>/dev/null)
    # What the kernel makes up as it is read says it is empty. A log that grows meanwhile is cut where it ended.
    if [ "${1:-0}" = 0 ]; then say body - "${2:-0}" file; cat < "$file"; else say body "$1" "$2" file; head -c "$1" < "$file"; fi
  elif [ -e "$file" ]; then say odd
  else say gone; fi
}
main; exit
