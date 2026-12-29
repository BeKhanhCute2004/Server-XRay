r show systemctl show --no-pager -- "$A"
r unit systemctl cat --no-pager -- "$A"
r log journalctl --no-pager -o short-iso -n 300 -u "$A"
C=$(systemctl show -p ControlGroup --value -- "$A" 2>/dev/null)
b procs; if [ -n "$C" ]; then cat "/sys/fs/cgroup$C/cgroup.procs" 2>/dev/null || cat "/sys/fs/cgroup/systemd$C/cgroup.procs" 2>/dev/null; fi; e procs 0
b cg; if [ -n "$C" ]; then grep -H . "/sys/fs/cgroup$C/memory.events" "/sys/fs/cgroup$C/cpu.stat" 2>/dev/null; fi; e cg 0
b ps; pl sid pid ppid user stat pcpu rss nlwp args; e ps $?
b listen; if has ss; then $T ss -H -tunlp 2>/dev/null; e listen 0; else e listen 127; fi
B=${A%.service}; B=${B%@*}; B=${B%-server}
b conf; ls -d "/etc/$B" "/etc/$B.conf" "/etc/$B"[.-]* "/etc/default/$B"* "/etc/sysconfig/$B"* "/var/log/$B"* 2>/dev/null | sort -u | while read -r p; do if [ -d "$p" ]; then echo "d $p"; else echo "f $p"; fi; done; e conf 0
