D=/proc/$A
[ -d "$D" ] || { b gone; e gone 0; exit 0; }
for f in status limits io smaps_rollup cgroup oom_score wchan; do b $f; cat $D/$f 2>&1; e $f $?; done
b stat; cat $D/stat; cat /proc/uptime; getconf CLK_TCK 2>/dev/null || echo 100; e stat 0
b cmdline; cat $D/cmdline 2>&1; e cmdline $?
b environ; cat $D/environ 2>&1; e environ $?
for f in exe cwd root; do b $f; readlink $D/$f 2>&1; e $f $?; done
b fd
if [ -r $D/fd ]; then find $D/fd -maxdepth 1 -type l -printf '%f|%l\0' 2>/dev/null | head -c 400000; e fd 0; else echo "Permission denied"; e fd 1; fi
b fds; ls $D/fd 2>/dev/null | wc -l; e fds 0
b threads; cat $D/task/*/stat 2>/dev/null | head -n 400; e threads 0
b maps; if head -c 1 $D/maps >/dev/null 2>&1; then awk '$6 ~ /^\// { print substr($0, index($0, $6)) }' $D/maps 2>/dev/null | sort -u | head -n 300; e maps 0; else echo "Permission denied"; e maps 1; fi
if has ss; then b net; $T ss -tunap 2>/dev/null | grep -F "pid=$A,"; e net 0; else socks 'own[$10] != ""' "$A"; fi
b ps; pl sid pid ppid user rss args; e ps $?
