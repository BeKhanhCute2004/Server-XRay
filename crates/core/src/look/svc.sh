B=${A%.service}
if has systemctl; then
  r show systemctl show --no-pager -- "$A"
  # Without a connection to systemd the unit file can still be read from disk.
  b unit; $T systemctl cat --no-pager -- "$A" 2>/dev/null || for f in "/etc/systemd/system/$A" "/run/systemd/system/$A" "/usr/lib/systemd/system/$A" "/lib/systemd/system/$A"; do
    if [ -r "$f" ]; then echo "# $f"; cat "$f"; break; fi; done; e unit 0
else
  # OpenRC, said with the names systemd uses
  b show; if has rc-service && [ -e "/etc/init.d/$B" ]; then
    $T rc-service "$B" status 2>&1 | awk '/started/ { s = "active running" } /crashed/ { s = "failed failed" } END { split(s == "" ? "inactive dead" : s, a, " "); print "ActiveState=" a[1] "\nSubState=" a[2] "\nInit=openrc" }'
    sed -n '/^ *extra_started_commands=/,/"[^"]*"/p' "/etc/init.d/$B" 2>/dev/null | grep -qw reload && echo "CanReload=yes"
    echo "LoadState=loaded"; if rc-update show 2>/dev/null | grep -qE "^ *$B \|"; then echo "UnitFileState=enabled"; else echo "UnitFileState=disabled"; fi
    echo "Description=$(sed -n 's/^description="*\([^"]*\)"*$/\1/p' "/etc/init.d/$B" 2>/dev/null | head -n 1)"; echo "FragmentPath=/etc/init.d/$B"
    [ -f "/etc/conf.d/$B" ] && echo "EnvironmentFiles=/etc/conf.d/$B"; e show 0; else e show 127; fi
  b unit; if [ -e "/etc/init.d/$B" ]; then cat "/etc/init.d/$B" 2>&1; e unit $?; else e unit 127; fi
fi
r log journalctl --no-pager -o short-iso -n 300 -u "$A"
C=$(systemctl show -p ControlGroup -- "$A" 2>/dev/null); C=${C#ControlGroup=}
# Asked of /proc, which also finds what the service started in groups of its own.
b procs
grep -lF "/$A" /proc/[0-9]*/cgroup 2>/dev/null | cut -d / -f 3
has systemctl || for f in "/run/$B.pid" "/run/$B/$B.pid" "/run/openrc/daemons/$B"/*; do [ -f "$f" ] && sed -n -e 's/^pidfile=//p' -e 's/^\([0-9][0-9]*\)$/\1/p' "$f"; done 2>/dev/null | while read -r p; do case "$p" in /*) cat "$p" 2>/dev/null;; *) echo "$p";; esac; done
e procs 0
b cg; if [ -n "$C" ]; then grep -H . "/sys/fs/cgroup$C/memory.events" "/sys/fs/cgroup$C/cpu.stat" 2>/dev/null; fi; e cg 0
b ps; pl sid pid ppid user stat pcpu rss nlwp args; e ps $?
if has ss; then b listen; $T ss -tunlp 2>/dev/null; e listen 0; else socks '$4 ~ /0A|07/'; fi
B=${A%.service}; B=${B%@*}; B=${B%-server}
b conf; ls -d "/etc/$B" "/etc/$B.conf" "/etc/$B"[.-]* "/etc/default/$B"* "/etc/sysconfig/$B"* "/var/log/$B"* 2>/dev/null | sort -u | while read -r p; do if [ -d "$p" ]; then echo "d $p"; else echo "f $p"; fi; done; e conf 0
