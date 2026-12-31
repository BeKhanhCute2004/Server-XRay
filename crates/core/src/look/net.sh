r route ip -o route show table all
r rule ip rule show
r addr ip -o addr show
r neigh ip neigh show
b dns; cat /etc/resolv.conf; grep '^hosts:' /etc/nsswitch.conf 2>/dev/null; e dns 0
b hosts; grep -v '^#' /etc/hosts; e hosts 0
r resolved resolvectl dns
b fw
if [ "$(id -u)" != 0 ]; then echo "Permission denied"; e fw 1
elif has nft && [ -n "$(nft list ruleset 2>/dev/null | head -c 1)" ]; then $T nft list ruleset 2>&1; e fw $?
elif has iptables-save; then $T iptables-save 2>&1; e fw $?; else e fw 127; fi
r ufw ufw status verbose
b stats; cat /proc/net/snmp /proc/net/netstat; e stats 0
b ct; cat /proc/sys/net/netfilter/nf_conntrack_count /proc/sys/net/netfilter/nf_conntrack_max 2>/dev/null; e ct 0
b sys; for f in ipv4/ip_forward core/somaxconn ipv4/tcp_max_syn_backlog ipv4/ip_local_port_range ipv4/tcp_tw_reuse ipv4/tcp_congestion_control; do echo "$f=$(cat "/proc/sys/net/$f" 2>/dev/null)"; done; e sys 0
D=docker; has docker || D=podman
b nets; if has $D; then I=$($T $D network ls -q 2>/dev/null | head -n 40); $T $D network inspect --format '{{.Name}}|{{.Driver}}|{{range .IPAM.Config}}{{.Subnet}} {{end}}|{{range .Containers}}{{.Name}}={{.IPv4Address}} {{end}}' $I 2>/dev/null; e nets 0; else e nets 127; fi
if has ss; then b conns; $T ss -tan 2>/dev/null | awk 'NR > 1 { c[$1]++ } END { for (k in c) print "total", k, c[k] }'; e conns 0; else socks 't ~ /tcp/' self 0; fi
