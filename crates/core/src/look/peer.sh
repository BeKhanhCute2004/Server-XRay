# HEX is the address the way the kernel writes it, which puts more in front of it when it is an old one in the new table.
if has ss; then b conns; $T ss -tanpi "dst $A" 2>/dev/null | crowd; e conns 0; else socks 't ~ /tcp/ && $3 ~ /^(0000000000000000FFFF0000)?'"$HEX"':/'; fi
r route ip route get "$A"
b neigh; ip neigh show "$A" 2>/dev/null; e neigh 0
b hosts; grep -wF -- "$A" /etc/hosts; e hosts 0
# Not with limit: a name server that gives no answer does not make this server a slow one.
b name; if has getent; then ${LIM:+$LIM 2} getent hosts "$A" 3>&-; fi; e name 0
b logins; if has last; then { $T last -F -w -i -n 2000 2>/dev/null || $T last -w -i -n 2000 2>/dev/null; } | grep -wF -- "$A" | head -n 60; fi; e logins 0
if ! has last && has journalctl; then b came; came 2000 | grep -wF -- "$A" | head -n 60; e came 0; fi
b ssh; if has journalctl; then $T journalctl --no-pager -o short-iso -n 4000 $SSHD 2>/dev/null | grep -wF -- "$A" | tail -n 120; fi; e ssh 0
# An address that no machine has: the kernel hands on to pods whatever goes there.
b ways; for x in /var/lib/kubelet /var/lib/rancher /var/snap/microk8s /var/lib/k0s; do if [ -e $x ]; then ways | grep -F "|$A"; break; fi; done; e ways 0
