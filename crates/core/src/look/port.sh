case "$K" in udp) O="-unlpe";; *) O="-tnlpe";; esac
if has ss; then
  b listen; $T ss $O "sport = :$P" 2>&1; e listen $?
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
