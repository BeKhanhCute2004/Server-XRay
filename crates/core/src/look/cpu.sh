cs() { grep -E '^(cpu|ctxt|procs)' /proc/stat; cat /proc/uptime; echo @p; cat /proc/[0-9]*/stat 2>/dev/null; }
b a; cs; e a 0; sleep 1; b b; cs; e b 0
b hz; getconf CLK_TCK 2>/dev/null || echo 100; e hz 0
r lscpu lscpu
b load; cat /proc/loadavg; cat /proc/pressure/cpu 2>/dev/null; e load 0
b ps; pl sid pid user stat ni wchan cgroup args; e ps $?
b throttle; $T find /sys/fs/cgroup -name cpu.stat 2>/dev/null | head -n 2000 | xargs grep -H -E '^(nr_periods|nr_throttled|throttled_usec) [1-9]' 2>/dev/null; e throttle 0
