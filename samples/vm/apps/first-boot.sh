#!/bin/bash
# Chay mot lan: tao database, du lieu mau va cac container
[ -f /var/lib/shop-ready ] && exit 0
export HOME=/root
P=Mau-khong-that-91
runuser -u postgres -- psql -q <<S
create role shop login password '$P'; create database shop owner shop;
S
runuser -u postgres -- psql -q shop <<'S'
create table products(id serial primary key, sku text, name text, price numeric);
create table orders(id bigserial primary key, product_id int, status text, total numeric, created_at timestamptz);
insert into products(sku,name,price) select 'SP'||g, 'San pham '||g, (random()*900)::int*1000 from generate_series(1,4000) g;
insert into orders(product_id,status,total,created_at) select (random()*3999)::int+1, (array['new','paid','shipped','done'])[1+(random()*3)::int], (random()*900)::int*1000, now()-random()*interval '300 days' from generate_series(1,60000);
create index on orders(status); alter table products owner to shop; alter table orders owner to shop;
S
runuser -u postgres -- pg_dump -Fc shop > /tmp/head.dump
python3 - <<'S'
import os, random, datetime, pwd
random.seed(7); G=2**30; M=2**20
def big(path, size, head=b""):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    fd=os.open(path, os.O_CREAT|os.O_WRONLY, 0o640); os.posix_fallocate(fd,0,int(size)); os.write(fd,head) if head else None; os.close(fd)
def when(path, d, owner=None):
    t=d.timestamp(); 
    if owner: u=pwd.getpwnam(owner); os.chown(path,u.pw_uid,u.pw_gid)
    os.utime(path,(t,t))
now=datetime.datetime.now(); head=open("/tmp/head.dump","rb").read()
for i in range(2,23):
    d=(now-datetime.timedelta(days=i)).replace(hour=2,minute=34); p=f"/data/backup/pg/shop-{d:%Y-%m-%d}.dump"; big(p,(15.6-i*0.06)*G,head); when(p,d,"postgres")
for y,m in [(2024,m) for m in range(7,13)]+[(2025,m) for m in range(1,13)]:
    d=datetime.datetime(y,m,28,3); p=f"/data/archive/{y}/orders-{y}-{m:02}.tar"; big(p,random.uniform(4.6,6.4)*G); when(p,d)
rows="order_id,sku,qty,total,status,created_at\n"+"".join(f"{900000+i},SP{random.randint(1,4000)},{random.randint(1,4)},{random.randint(20,900)*1000},done,2026-12-{random.randint(1,27):02}T{random.randint(0,23):02}:{random.randint(0,59):02}:00\n" for i in range(3000))
for m in range(1,13):
    for w in range(1,5):
        d=datetime.datetime(2026,m,min(28,w*7),4)
        if d>now: continue
        p=f"/data/exports/2026/{m:02}/orders-2026-{m:02}-w{w}.csv"; big(p,random.uniform(200,380)*M,rows.encode()); when(p,d,"deploy")
for k in ("banner","catalog","landing"):
    for i in range(24):
        p=f"/data/media/{k}/{k}-{i:03}.mp4"; big(p,random.uniform(120,320)*M,b"\0\0\0\x20ftypisom\0\0\2\0isomiso2avc1mp41"); when(p,now-datetime.timedelta(days=random.randint(3,300)),"deploy")
S
rm /tmp/head.dump
docker load -q -i /opt/shop/images.tar; rm /opt/shop/images.tar
docker volume create api_uploads >/dev/null; docker volume create session_data >/dev/null
python3 - <<'S'
import os, random, datetime
random.seed(3); M=2**20; root="/var/lib/docker/volumes/api_uploads/_data"
for i in range(1500):
    d=datetime.datetime(2026,1,1)+datetime.timedelta(days=random.random()**0.5*360); ext,lo,hi=random.choice([("jpg",2,14),("jpg",2,14),("mp4",120,390),("pdf",1,30)])
    p=f"{root}/{d:%Y}/{d:%m}/{random.randrange(16**10):010x}.{ext}"; os.makedirs(os.path.dirname(p),exist_ok=True)
    fd=os.open(p,os.O_CREAT|os.O_WRONLY,0o644); os.posix_fallocate(fd,0,int(random.uniform(lo,hi)*M)); os.write(fd,{"jpg":b"\xff\xd8\xff\xe0\0\x10JFIF","mp4":b"\0\0\0\x20ftypisom","pdf":b"%PDF-1.7\n"}[ext]); os.close(fd); os.utime(p,(d.timestamp(),)*2)
S
docker run -d --name session-cache --restart unless-stopped -v session_data:/data -m 128m redis:7-alpine
docker run -d --name shop-api --restart unless-stopped -p 8080:8080 -m 512m --cpus 1.5 -e APP_NAME=shop-api -e WORKERS=4 -e DB_HOST=172.17.0.1 -e DB_PASSWORD=$P -e JWT_SECRET=mau-khong-that-c41 \
  -v api_uploads:/app/uploads -v /etc/shop:/etc/shop:ro --health-cmd 'wget -qO- http://127.0.0.1:8080/health' --health-interval 60s --label com.docker.compose.project=shop shop-api:2.14.3
docker run -d --name shop-web --restart unless-stopped -p 3000:8080 -e APP_NAME=shop-web --label com.docker.compose.project=shop shop-web:1.9.0
docker run -d --name image-resizer --restart always -v api_uploads:/uploads --label com.docker.compose.project=shop image-resizer:0.8.1
docker run -d --name log-shipper --restart unless-stopped -v /var/run/docker.sock:/var/run/docker.sock -v /var/log/shop:/logs:ro log-shipper:0.4.0
docker run --name migrate-2026-12 -m 32m shop-api:2.14.3 python -c 'print("migrate: bat dau", flush=True); x=[bytearray(b"x"*1000000) for _ in range(200)]'
docker exec shop-api sh -c 'mkdir -p /tmp/cache && echo "tam thoi" > /tmp/cache/report-1.json' ; docker exec -u 0 shop-api sh -c 'echo "DEBUG=1" >> /app/serve.env'
ufw --force reset >/dev/null; for r in 22/tcp 80/tcp 443/tcp; do ufw allow $r; done; ufw allow 6379/tcp comment 'debug tu van phong 27-12'; ufw allow from 10.20.0.50 to any port 5432 proto tcp; ufw --force enable
systemctl restart shop-worker search-index; sleep 8; fallocate -l 3200M /data/logs/worker-trace.log; rm /data/logs/worker-trace.log
systemctl start backup-nightly.service || true
touch /var/lib/shop-ready; echo first-boot: xong
