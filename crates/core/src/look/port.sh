case "$K" in udp) O="-unlpe";; *) O="-tnlpe";; esac
if has ss; then
  L=$($T ss $O "sport = :$P" 2>&1); C=$?; b listen; printf '%s\n' "$L"; e listen $C
  b conns; [ "$K" = udp ] || $T ss -tanpi "sport = :$P" 2>/dev/null | crowd; e conns 0
else socks 't ~ /^'"$K"'/ && $2 ~ /:'"$(printf %04X "$P")"'$/'; fi
b limits; cat /proc/sys/net/core/somaxconn; cat /proc/net/netstat; e limits 0
b fw
if [ "$(id -u)" != 0 ]; then echo "Permission denied"; e fw 1
elif has nft && [ -n "$(nft list ruleset 2>/dev/null | head -c 1)" ]; then $T nft list ruleset 2>&1; e fw $?
elif has iptables-save; then $T iptables-save 2>&1; e fw $?; else e fw 127; fi
b tls
case "$P" in 443|8443|9443|993|995|465|636|2376|6443|10250|5986)
  # One TLS handshake with this machine itself, to read the certificate it shows to visitors.
  if has openssl; then $T openssl s_client -connect "$H:$P" -servername "$(cat /proc/sys/kernel/hostname)" </dev/null 2>/dev/null | openssl x509 -noout -subject -issuer -startdate -enddate -ext subjectAltName 2>&1; fi;; esac
e tls 0
# Nobody listens on a port that the kernel hands on to a container: only its own tables know where it leads and who uses it.
case "$L" in *":$P "*) ;; *)
  b ways; for x in /var/lib/kubelet /var/lib/rancher /var/snap/microk8s /var/lib/k0s; do if [ -e $x ]; then ways | grep -F "|$P|"; break; fi; done; e ways 0
  read -r n 2>/dev/null < /proc/sys/net/netfilter/nf_conntrack_count || n=0
  b track; [ "${n:-0}" -gt 300000 ] || $T grep -F "dport=$P " /proc/net/nf_conntrack 2>/dev/null | head -n 5000; e track 0;;
esac
