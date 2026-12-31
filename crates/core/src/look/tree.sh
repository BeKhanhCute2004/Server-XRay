guard any
A=$(inside "$A")
b self; stat -c '%F' -- "${A%/}/." 2>&1; e self $?
# Everything below, in the order of the names, so that two servers with too many files stop at the same place.
F='%y|?|%m|%u|%g|%s|%T@|%n|%P\0%l\0'; find / -maxdepth 0 -printf '' >/dev/null 2>&1 || F=""
b tree
if [ ! -r "$A" ] || [ ! -x "$A" ]; then echo "Permission denied"; e tree 1
elif [ -n "$F" ]; then $L find "$A/" -xdev -mindepth 1 -printf "$F" 2>&1 | head -c 4000000; e tree 0
# busybox: no -printf, and link targets are left out
else (cd "$A" && $L find . -xdev ! -name . -exec stat -c '%F|-|%a|%U|%G|%s|%Y|%h|%n' {} + ) 2>&1 | head -c 4000000; e tree 0
fi
# Content is compared by checksum. Large files are left to their size, or reading them would take what this server has.
b sums; (cd "$A" 2>/dev/null && $L find . -xdev -type f -size -16385k -exec sha256sum -- {} + 2>/dev/null) | head -c 4000000; e sums 0
