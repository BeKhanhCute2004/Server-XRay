#!/bin/bash
# Turns the plain root file system into "shop-prod-01", with a few deliberate faults to investigate.
set -e
R=${R:-/srv/vm/root}; H=$(dirname "$(readlink -f "$0")")
export LC_ALL=C
ch() { chroot $R "$@"; }
echo shop-prod-01 > $R/etc/hostname
cat > $R/etc/hosts <<'S'
127.0.0.1 localhost
127.0.1.1 shop-prod-01.shop.example shop-prod-01
10.20.0.5  lb01.shop.example lb01
10.20.0.30 office-gw.shop.example office-gw
10.20.0.40 storage01.shop.example storage01
10.20.0.50 db-replica.shop.example db-replica
S
printf 'nameserver 10.20.0.1\nsearch shop.example\n' > $R/etc/resolv.conf.sample
rm -f $R/etc/resolv.conf; cp $R/etc/resolv.conf.sample $R/etc/resolv.conf; rm $R/etc/resolv.conf.sample
cat > $R/etc/netplan/50-static.yaml <<'S'
network:
  version: 2
  ethernets:
    eth0:
      addresses: [10.20.0.11/24]
      routes: [{to: default, via: 10.20.0.1}]
      nameservers: {addresses: [10.20.0.1], search: [shop.example]}
    eth1:
      addresses: [192.168.50.11/24]
S
chmod 600 $R/etc/netplan/50-static.yaml
cat > $R/etc/fstab <<'S'
/dev/vda1              /                ext4  defaults,errors=remount-ro  0 1
/dev/mapper/data-shop  /data            ext4  defaults,noatime,noauto     0 0
/dev/vdc               /var/lib/docker  ext4  defaults,noatime,noauto     0 0
/swapfile              none             swap  sw,nofail                   0 0
S
mkdir -p $R/data $R/var/lib/docker
# People
ch useradd -m -s /bin/bash -G sudo deploy; ch useradd -m -s /bin/bash ops; ch useradd -m -s /bin/bash -G docker linh
echo 'deploy ALL=(ALL) NOPASSWD:ALL' > $R/etc/sudoers.d/90-deploy; chmod 440 $R/etc/sudoers.d/90-deploy
for u in root home/deploy home/ops home/linh; do mkdir -p $R/$u/.ssh; cp /srv/vm/key.pub $R/$u/.ssh/authorized_keys; chmod 700 $R/$u/.ssh; done
for u in deploy ops linh; do ch chown -R $u:$u /home/$u; done
cat > $R/home/deploy/.bash_history <<'S'
sudo systemctl status nginx
docker compose -f /opt/shop/compose.yaml up -d
docker logs -f image-resizer
df -h
sudo vim /etc/redis/redis.conf
sudo systemctl restart redis-server
S
sed -i 's/^#\?PermitRootLogin.*/PermitRootLogin prohibit-password/; s/^#\?PasswordAuthentication.*/PasswordAuthentication no/' $R/etc/ssh/sshd_config
ch ssh-keygen -A >/dev/null
# nginx: TLS in front, API and web behind. The certificate is about to run out.
mkdir -p $R/etc/nginx/ssl $R/var/www/shop/assets
openssl req -x509 -newkey rsa:2048 -nodes -days 9 -subj '/CN=shop.example' -addext 'subjectAltName=DNS:shop.example,DNS:www.shop.example' -keyout $R/etc/nginx/ssl/shop.example.key -out $R/etc/nginx/ssl/shop.example.crt 2>/dev/null
chmod 600 $R/etc/nginx/ssl/shop.example.key
cat > $R/etc/nginx/sites-available/shop.conf <<'S'
# shop.example: TLS ends here, everything behind is plain HTTP on this machine
upstream shop_api { server 127.0.0.1:8080; keepalive 32; }
upstream shop_web { server 127.0.0.1:3000; keepalive 16; }

server {
    listen 80 default_server;
    server_name shop.example www.shop.example;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl default_server;
    server_name shop.example www.shop.example;

    ssl_certificate     /etc/nginx/ssl/shop.example.crt;
    ssl_certificate_key /etc/nginx/ssl/shop.example.key;
    ssl_protocols       TLSv1.2 TLSv1.3;

    client_max_body_size 64m;
    access_log /var/log/nginx/shop.access.log;
    error_log  /var/log/nginx/shop.error.log warn;

    location /api/    { proxy_pass http://shop_api; proxy_set_header X-Request-Id $request_id; proxy_read_timeout 30s; }
    location /assets/ { root /var/www/shop; expires 7d; }
    location /        { proxy_pass http://shop_web; }
}
S
rm -f $R/etc/nginx/sites-enabled/default; ln -sf ../sites-available/shop.conf $R/etc/nginx/sites-enabled/shop.conf
echo 'body{font-family:sans-serif}' > $R/var/www/shop/assets/app.css; echo '<h1>Shop</h1>' > $R/var/www/shop/index.html
# Redis, opened to everybody "for a moment"
sed -i 's/^bind .*/# 2026-12-27 mo tam de debug tu van phong, nho dong lai\nbind 0.0.0.0/; s/^protected-mode yes/protected-mode no/; s/^# maxmemory <bytes>/maxmemory 256mb/' $R/etc/redis/redis.conf
# PostgreSQL
cat > $R/etc/postgresql/16/main/conf.d/shop.conf <<'S'
listen_addresses = '127.0.0.1,10.20.0.11,172.17.0.1'
shared_buffers = 512MB
work_mem = 16MB
max_connections = 60
log_min_duration_statement = 500
S
printf 'host shop shop 172.16.0.0/12 scram-sha-256\nhost shop shop 10.20.0.50/32 scram-sha-256\n' >> $R/etc/postgresql/16/main/pg_hba.conf
# Shop applications
mkdir -p $R/opt/shop/{api,web,resizer,shipper} $R/opt/shop-worker $R/etc/shop $R/var/log/shop
cp $H/apps/worker.py $H/apps/search_index.py $R/opt/shop-worker/
cp $H/apps/compose.yaml $H/apps/first-boot.sh $H/apps/prepare-disks.sh $R/opt/shop/; chmod +x $R/opt/shop/*.sh
cat > $R/etc/shop/worker.yaml <<'S'
# Xu ly don hang: doc hang doi Redis, ghi PostgreSQL, day file len storage01
queue:
  url: redis://127.0.0.1:6379/0
  name: orders
database:
  host: 127.0.0.1
  port: 5432
  name: shop
  user: shop
  password: Mau-khong-that-91
storage:
  endpoint: http://10.20.0.40:9000
  bucket: exports
workers: 4
batch_size: 200
S
printf 'SHOP_ENV=production\nSTORAGE_SECRET_KEY=mau-khong-that-7f3a\nSMTP_PASSWORD=mau-khong-that-22\nLOG_LEVEL=info\n' > $R/etc/shop/worker.env; chmod 640 $R/etc/shop/worker.env
cat > $R/etc/systemd/system/shop-worker.service <<'S'
[Unit]
Description=Xử lý đơn hàng
After=network-online.target postgresql.service redis-server.service
Wants=network-online.target
Requires=redis-server.service

[Service]
User=deploy
WorkingDirectory=/opt/shop-worker
EnvironmentFile=/etc/shop/worker.env
ExecStart=/usr/bin/python3 /opt/shop-worker/worker.py --config /etc/shop/worker.yaml
Restart=on-failure
RestartSec=5
LimitNOFILE=1024
MemoryMax=900M

[Install]
WantedBy=multi-user.target
S
cat > $R/etc/systemd/system/search-index.service <<'S'
[Unit]
Description=Lập chỉ mục tìm kiếm sản phẩm
After=postgresql.service

[Service]
User=deploy
ExecStart=/usr/bin/python3 /opt/shop-worker/search_index.py
Restart=always
RestartSec=20
MemoryMax=700M

[Install]
WantedBy=multi-user.target
S
cat > $R/usr/local/bin/backup-nightly <<'S'
#!/bin/bash
# Sao luu database moi dem vao /data/backup/pg, giu 21 ban gan nhat
set -euo pipefail
DEST=/data/backup/pg
FILE="$DEST/shop-$(date +%F).dump"
NEED_KB=$((48 * 1024 * 1024))
FREE_KB=$(df -Pk "$DEST" | awk 'NR==2 {print $4}')
echo "backup: bat dau, can khoang $((NEED_KB / 1024 / 1024)) GB, con trong $((FREE_KB / 1024 / 1024)) GB"
if (( FREE_KB < NEED_KB )); then
  echo "backup: /data khong du cho cho $FILE" >&2
  exit 28
fi
runuser -u postgres -- pg_dump -Fc shop > "$FILE"
find "$DEST" -name '*.dump' -mtime +21 -delete
S
chmod +x $R/usr/local/bin/backup-nightly
printf '[Unit]\nDescription=Sao lưu database hằng đêm\n[Service]\nType=oneshot\nExecStart=/usr/local/bin/backup-nightly\n' > $R/etc/systemd/system/backup-nightly.service
printf '[Unit]\nDescription=Hẹn giờ sao lưu database\n[Timer]\nOnCalendar=*-*-* 02:30\nPersistent=true\n[Install]\nWantedBy=timers.target\n' > $R/etc/systemd/system/backup-nightly.timer
printf '[Unit]\nDescription=Dựng dữ liệu mẫu lần đầu\nAfter=docker.service postgresql.service redis-server.service\n[Service]\nType=oneshot\nExecStart=/opt/shop/first-boot.sh\n[Install]\nWantedBy=multi-user.target\n' > $R/etc/systemd/system/first-boot.service
printf '[Unit]\nDescription=Chuẩn bị ổ /data và /var/lib/docker\nBefore=docker.service containerd.service postgresql.service shop-worker.service first-boot.service\n[Service]\nType=oneshot\nRemainAfterExit=yes\nExecStart=/opt/shop/prepare-disks.sh\n[Install]\nWantedBy=multi-user.target\n' > $R/etc/systemd/system/prepare-disks.service
printf '# Don file tam cua shop\n15 * * * * deploy find /var/tmp/shop -mmin +120 -delete 2>/dev/null\n0 6 * * 1 root /usr/bin/docker system prune -f >> /var/log/shop/prune.log 2>&1\n' > $R/etc/cron.d/shop
cat > $R/etc/logrotate.d/shop <<'S'
/var/log/shop/*.log {
    weekly
    rotate 4
    compress
    missingok
    notifempty
}
S
printf 'vm.swappiness = 10\nnet.core.somaxconn = 1024\n' > $R/etc/sysctl.d/60-shop.conf
ch systemctl enable prepare-disks shop-worker search-index backup-nightly.timer first-boot ssh systemd-networkd nginx postgresql redis-server >/dev/null 2>&1
ch systemctl disable apt-daily.timer apt-daily-upgrade.timer sysstat unattended-upgrades >/dev/null 2>&1 || true
ch systemctl mask systemd-networkd-wait-online.service >/dev/null 2>&1 || true
python3 $H/apps/history.py $R
rm -f $R/usr/sbin/policy-rc.d; rm -rf $R/var/cache/apt/archives/*.deb $R/var/lib/apt/lists/*
docker save shop-api:2.14.3 shop-web:1.9.0 image-resizer:0.8.1 log-shipper:0.4.0 redis:7-alpine -o $R/opt/shop/images.tar
echo CONFIGURED
