#!/bin/bash
# The machine was built minutes ago. Give its files the ages they would have on a server that has been in use.
timedatectl set-timezone Asia/Ho_Chi_Minh
old() { touch -h -d "$1" "${@:2}" 2>/dev/null; }
find /etc /opt /var/www /usr/local/bin -xdev \( -type f -o -type l \) -newermt '-6 days' -print0 | xargs -0 touch -h -d '-47 days 09:20'
find /etc /opt /var/www -xdev -type d -newermt '-6 days' -print0 | xargs -0 touch -d '-47 days 09:21'
sed -i "s/^20[0-9-]* /$(date -d '-47 days' +%F) /" /var/log/dpkg.log
old '-27 days 14:05' /etc/nginx/sites-available/shop.conf
old '-33 days 16:40' /etc/cron.d/shop
old '-8 days 17:32' /etc/shop/worker.yaml /etc/shop
old '-2 days 10:12' /etc/redis/redis.conf
old '-2 days 10:20' /etc/ufw/user.rules /etc/ufw/user6.rules
old '-1 day 21:47' /etc/systemd/system/search-index.service /opt/shop-worker/search_index.py
systemctl daemon-reload
