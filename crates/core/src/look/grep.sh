guard below; [ -z "$DEAD" ] || exit 0
A=$(inside "$A")
# Fixed text, any letter case. Devices and pipes are skipped, because reading them can hang.
b hits
if [ -d "$A" ]; then
  O="-D skip"; grep $O -q x /dev/null 2>/dev/null; [ $? -gt 1 ] && O=""
  { $L grep -rnIiF $O -m 40 -e "$S" "$A/" 2>/dev/null; echo "$N rc $?"; } | cut -c1-600 | head -n 1001; e hits 0
elif [ ! -r "$A" ]; then
  if [ -e "$A" ]; then echo "Permission denied"; e hits 1; else echo "No such file"; e hits 2; fi
else
  case "$A" in *.gz) C="gzip -dc";; *.xz) C="xz -dc";; *.bz2) C="bzip2 -dc";; *.zst) C="zstd -dc";; *) C="cat";; esac
  # The newest lines of a log are at its end, so the last matches are kept.
  { $L $C < "$A" 2>/dev/null | grep -niaF -C 2 -e "$S"; } | cut -c1-2000 | tail -n 1500; e hits 0
fi
