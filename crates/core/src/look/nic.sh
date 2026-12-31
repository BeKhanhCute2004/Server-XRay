# BusyBox ip has no counters and no details
if ip -s -d link show dev lo >/dev/null 2>&1; then D="-s -d"; Q="-s"; else D=""; Q=""; fi
r link ip $D link show dev "$A"
r addr ip -o addr show dev "$A"
b sys; for f in operstate speed duplex mtu address carrier_changes tx_queue_len; do echo "$f=$(cat "/sys/class/net/$A/$f" 2>/dev/null)"; done; echo "driver=$(basename "$(readlink "/sys/class/net/$A/device/driver" 2>/dev/null)" 2>/dev/null)"; e sys 0
b rate; grep -F "$A:" /proc/net/dev; cat /proc/uptime; sleep 1; grep -F "$A:" /proc/net/dev; cat /proc/uptime; e rate 0
r route ip -o route show table all dev "$A"
r neigh ip $Q neigh show dev "$A"
if has ss; then r conns ss -tan state established; else socks 't ~ /tcp/ && $4 == "01"' self; fi
