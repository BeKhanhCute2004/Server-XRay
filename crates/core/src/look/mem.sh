b info; cat /proc/meminfo; e info 0
b vm; grep -E '^(pgmajfault|pswpin|pswpout|oom_kill|pgscan_direct|allocstall)' /proc/vmstat; cat /proc/uptime; sleep 1; echo @; grep -E '^(pgmajfault|pswpin|pswpout|oom_kill|pgscan_direct|allocstall)' /proc/vmstat; cat /proc/uptime; e vm 0
b psi; cat /proc/pressure/memory 2>/dev/null; e psi 0
b swap; grep -H '^VmSwap:' /proc/[0-9]*/status 2>/dev/null; cat /proc/swaps; e swap 0
b ps; pl sid pid user rss cgroup args; e ps $?
# The kernel walks through all the memory of a process to answer this, half a second for a large database, so the largest come first and all of them share one limit.
b pss; pl rss pid | sort -rn | head -n 25 | awk '{print $2}' | $T sh -c 'while read -r p; do echo "$p $(awk "/^Pss:/{print \$2}" "/proc/$p/smaps_rollup" 2>/dev/null)"; done'; e pss 0
b oom; if has journalctl; then $T journalctl -k --no-pager -o short-iso --since -7d 2>/dev/null | grep -E 'Killed process|oom-kill:|Out of memory' | tail -n 60; fi; e oom 0
b sys; for f in swappiness overcommit_memory overcommit_ratio min_free_kbytes nr_hugepages; do echo "$f=$(cat "/proc/sys/vm/$f" 2>/dev/null)"; done; e sys 0
