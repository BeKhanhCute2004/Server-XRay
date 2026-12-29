#!/bin/bash
# Mo cac may khach gia, moi may mot network namespace
H=$(dirname "$(readlink -f "$0")")
# Docker tren may nay chan goi tin di qua bridge, mo cho rieng bridge mau
sysctl -qw net.bridge.bridge-nf-call-iptables=0 2>/dev/null || true
for x in lb01:5 office-gw:30 storage01:40 db-replica:50 stranger:99; do
  n=${x%:*}; i=${x#*:}; ip netns list | grep -qw $n && continue
  ip netns add $n; ip link add v$i type veth peer name eth0 netns $n; ip link set v$i master br20 up
  ip -n $n addr add 10.20.0.$i/24 dev eth0; ip -n $n link set eth0 up; ip -n $n link set lo up
  ip netns exec $n nohup python3 $H/clients.py $n > /dev/null 2>&1 < /dev/null &
done
