#!/bin/bash
# Runs inside the sample VM. "back" turns it into how it was on the evening of 26 December, before the trouble,
# "forward" lets the trouble happen again. A scan taken in between is what the page compares with.
set -e
cd /
PG=/data/backup/pg; LATE=("$PG/shop-2026-12-26.dump" "$PG/shop-2026-12-27.dump")
case "$1" in
back)
  systemctl stop chrony 2>/dev/null || true; timedatectl set-ntp false 2>/dev/null || true
  # The nightly backup runs by itself when the clock jumps over its hour.
  systemctl stop backup-nightly.timer
  date +%s > /run/real-now; cut -d. -f1 /proc/uptime > /run/real-up
  sed -i 's/^bind 0.0.0.0/bind 127.0.0.1/' /etc/redis/redis.conf; ufw --force delete allow 6379/tcp >/dev/null
  gpasswd -d linh docker >/dev/null || true
  for f in "${LATE[@]}"; do [ -f "$f" ] && stat -c '%s %Y %n' "$f" && truncate -s 0 "$f" && mv "$f" "$f.later"; done > /root/late.txt || true
  docker rm migrate-2026-12 >/dev/null 2>&1 || true
  date -s '2026-12-26 21:40:12' >/dev/null
  systemctl restart redis-server shop-worker search-index
  ;;
forward)
  date -s "@$(( $(cat /run/real-now) + $(cut -d. -f1 /proc/uptime) - $(cat /run/real-up) ))" >/dev/null
  while read -r size when name; do mv "$name.later" "$name"; fallocate -l "$size" "$name"; chown postgres:postgres "$name"; touch -d "@$when" "$name"; done < /root/late.txt; rm -f /root/late.txt
  sed -i 's/^bind 127.0.0.1/bind 0.0.0.0/' /etc/redis/redis.conf; ufw allow 6379/tcp comment 'debug tu van phong 27-12' >/dev/null
  gpasswd -a linh docker >/dev/null
  # A key for a new laptop. Nobody has the other half.
  k=$(mktemp -u); ssh-keygen -q -t ed25519 -N '' -C linh@laptop-moi -f "$k"; cat "$k.pub" >> /home/deploy/.ssh/authorized_keys; rm -f "$k" "$k.pub"
  systemctl restart redis-server shop-worker search-index
  docker run --name migrate-2026-12 -m 32m shop-api:2.14.3 python -c 'print("migrate: bat dau", flush=True); x=[bytearray(b"x"*1000000) for _ in range(200)]' || true
  systemctl start backup-nightly.timer; systemctl start backup-nightly.service || true
  ;;
*) echo "earlier.sh back|forward"; exit 2;;
esac
