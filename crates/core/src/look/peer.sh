b conns; if has ss; then $T ss -tanpi "dst $A" 2>/dev/null | crowd; e conns 0; else e conns 127; fi
r route ip route get "$A"
b neigh; ip neigh show "$A" 2>/dev/null; e neigh 0
b hosts; grep -wF -- "$A" /etc/hosts; e hosts 0
b name; if has getent; then timeout 2 getent hosts "$A"; fi; e name 0
b logins; if has last; then { $T last -F -w -i -n 2000 2>/dev/null || $T last -w -i -n 2000 2>/dev/null; } | grep -wF -- "$A" | head -n 60; fi; e logins 0
if ! has last && has journalctl; then b came; came 2000 | grep -wF -- "$A" | head -n 60; e came 0; fi
b ssh; if has journalctl; then $T journalctl --no-pager -o short-iso -n 4000 $SSHD 2>/dev/null | grep -wF -- "$A" | tail -n 120; fi; e ssh 0
