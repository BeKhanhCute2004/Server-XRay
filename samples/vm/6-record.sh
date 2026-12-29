#!/bin/bash
# Records a tour of the sample VM, then packs it into the page: 6-record.sh [minutes]
# Before that it takes the machine back to an evening without trouble for one scan, so there is something to compare with.
# Everything the scan names is read anyway; the lists below add the files and folders worth opening.
set -e
H=$(dirname "$(readlink -f "$0")"); M=${1:-22}; T=root@10.20.0.11; K=/srv/vm/key; D=${OUT:-$(mktemp -d)}
X=${XRAY:-$H/../../target/release/xray}
vm() { ssh -i $K -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR $T "$@"; }
pid() { vm "docker inspect -f '{{.State.Pid}}' $1"; }

vm 'cat > /root/earlier.sh' < "$H/apps/earlier.sh"
vm 'bash /root/earlier.sh back; sleep 60'
"$X" scan $T -i $K --accept-new --no-store -o "$D/before.json"
# The scan carries the time of this computer; the one of the server is what the story is about.
python3 - "$D/before.json" <<'P'
import json, sys
s = json.load(open(sys.argv[1], encoding="utf-8")); s["taken_at"] = s["host"]["now"]
json.dump(s, open(sys.argv[1], "w", encoding="utf-8"), ensure_ascii=False)
P
vm 'bash /root/earlier.sh forward; rm /root/earlier.sh; sleep 90'
A=()
add() { for x in "$@"; do A+=(--also "$x"); done; }

add dir:/etc size:/etc {dir,size}:/var {dir,size}:/home {dir,size}:/opt {dir,size}:/usr dir:/{root,tmp,srv} dir:/usr/local/bin
add dir:/etc/nginx dir:/etc/nginx/{sites-available,sites-enabled,ssl} file:/etc/nginx/nginx.conf file:/etc/nginx/sites-available/shop.conf file:/etc/nginx/ssl/shop.example.{crt,key}
add dir:/etc/{redis,shop,ssh,cron.d} dir:/etc/systemd/system file:/etc/redis/redis.conf file:/etc/shop/worker.{yaml,env} file:/etc/ssh/sshd_config
add dir:/etc/postgresql/16/main file:/etc/postgresql/16/main/{pg_hba.conf,conf.d/shop.conf}
add file:/etc/{fstab,hosts,resolv.conf,passwd,shadow,docker/daemon.json,netplan/50-static.yaml,sudoers.d/90-deploy,cron.d/shop}
add file:/etc/systemd/system/{shop-worker,search-index,backup-nightly}.service file:/etc/systemd/system/backup-nightly.timer file:/usr/local/bin/backup-nightly
add {dir,size}:/var/log dir:/var/log/{nginx,shop} file:/var/log/{auth.log,syslog,shop/export.log} file:/var/log/nginx/shop.{access.log,error.log,access.log.2.gz}
add {dir,size}:/data {dir,size}:/data/{backup,archive,exports,media} {dir,size}:/data/exports/2026 dir:/data/{backup/pg,archive/2025,archive/2024,exports/2026/11,exports/2026/12,media/catalog,logs}
add file:/data/exports/2026/12/orders-2026-12-w1.csv file:/data/media/catalog/catalog-010.mp4 file:/data/backup/pg/shop-2026-12-27.dump
add dir:/home/{deploy,linh,ops,deploy/.ssh} file:/home/deploy/{.bash_history,.ssh/authorized_keys} dir:/opt/{shop,shop/api,shop-worker} file:/opt/shop/compose.yaml file:/opt/shop-worker/{worker,search_index}.py
add {dir,size}:/var/lib {dir,size}:/var/lib/docker {dir,size}:/var/lib/docker/volumes {dir,size}:/var/lib/docker/volumes/api_uploads/_data dir:/var/www dir:/var/www/shop big:/ big:/data big:/var/lib/docker file:/usr/bin/python3 file:/bin/ls
add grep:/etc:6379 grep:/etc:10.20.0 grep:/opt:storage01 grep:/var/log/nginx/shop.error.log:upstream grep:/var/log/syslog:oom grep:/var/log/auth.log:Accepted

p=/proc/$(pid shop-api)/root
add dir:$p dir:$p/app dir:$p/etc dir:$p/app/uploads file:$p/app/serve.{py,env} file:$p/etc/os-release
p=/proc/$(pid shop-web)/root; add dir:$p dir:$p/app file:$p/app/serve.py
p=/proc/$(pid log-shipper)/root; add dir:$p dir:$p/app file:$p/app/shipper.py

"$X" record $T -i $K --accept-new -o "$D/session.json" --minutes "$M" "${A[@]}"
"$X" diff "$D/before.json" "$D/session.json" --json -o "$D/diff.json"
python3 "$H/../pack.py" "$D/session.json" "$H/../session.json.gz" "$D/before.json" "$D/diff.json"
