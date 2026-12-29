guard
A=$(inside "$A")
F='%F|%a|%A|%U|%u|%G|%g|%s|%b|%B|%h|%i|%X|%Y|%Z|%W'
r stat stat -c "$F" -- "$A"
[ -L "$A" ] && r target stat -L -c "$F" -- "$A"
# A link of a container resolves inside that container, so its own root goes in front.
case "$A" in /proc/[0-9]*/root/*) C=${A#/proc/}; C=/proc/${C%%/*}/root;; *) C="";; esac
b real; echo "$C$(readlink -f -- "$A" 2>/dev/null)"; e real 0
# Inside a container the resolved path would name a file of the host, so keep the full one.
case "$A" in /proc/[0-9]*/root/*) R="";; *) R=$(readlink -f -- "$A" 2>/dev/null);; esac
[ -n "$R" ] || R=$A
SZ=$(stat -L -c %s -- "$A" 2>/dev/null || echo 0)
r mime file -bL --mime -- "$A"
r what file -bL -- "$A"
r acl getfacl -cpE -- "$A"
r attr lsattr -d -- "$A"
r cap getcap -- "$A"
b pkg
if [ "${R#/proc/}" != "$R" ]; then :
elif has dpkg; then
  Q=$($T dpkg -S "$R" 2>/dev/null || $T dpkg -S "${R#/usr}" 2>/dev/null); echo "$Q"
  K=${Q%%:*}; K=${K%%,*}
  if [ -n "$K" ]; then dpkg-query -W -f='version ${Version}\n${Conffiles}\n' "$K" 2>/dev/null | grep -F -e version -e " $R "; [ -r "$R" ] && echo "md5 $($T md5sum < "$R")"; fi
elif has rpm; then ask_rpm -qf -- "$R"; ask_rpm -Vf -- "$R" 2>/dev/null | grep -F -- "$R"
elif has apk; then $T apk info -W "$R"; fi
e pkg 0
b users
$T find /proc/[0-9]*/fd -maxdepth 1 -lname "$G" -printf '%h\n' 2>/dev/null | sort -u | head -n 40 | while read -r d; do p=${d%/fd}; echo "${p#/proc/} $(cat "$p/comm" 2>/dev/null)"; done
e users 0
b sha; if [ -f "$A" ] && [ -r "$A" ] && [ "$SZ" -le 33554432 ]; then $T sha256sum < "$A"; fi; e sha 0
b body
case "$R" in
  # Reading these takes data away from others, or never ends.
  /proc/kmsg|/proc/sysrq-trigger|/proc/kcore|*/trace_pipe|/proc/kpage*) echo special; e body 3;;
  *)
  if [ ! -f "$A" ]; then e body 4
  elif [ ! -r "$A" ]; then echo "Permission denied"; e body 1
  else
    if has base64; then C="base64"; else C="od -An -v -tx1"; echo hex; fi
    case "$P" in end) K=$((SZ / 65536 - 1)); [ "$K" -lt 0 ] && K=0;; *) K=$P;; esac
    # noatime: do not even touch the "last read" time, when this account is allowed to ask for that
    O=""; dd if="$A" of=/dev/null bs=1 count=0 iflag=noatime 2>/dev/null && O="iflag=noatime"
    echo "page $K"
    case "$R" in
      *.gz) echo unpacked; $T gzip -dc < "$A" 2>/dev/null | head -c 262144 | $C;;
      *.xz) echo unpacked; $T xz -dc < "$A" 2>/dev/null | head -c 262144 | $C;;
      *.bz2) echo unpacked; $T bzip2 -dc < "$A" 2>/dev/null | head -c 262144 | $C;;
      *.zst) echo unpacked; $T zstd -dc < "$A" 2>/dev/null | head -c 262144 | $C;;
      *) $T dd if="$A" bs=65536 skip="$K" count=2 $O 2>/dev/null | $C;;
    esac
    e body 0
  fi;;
esac
