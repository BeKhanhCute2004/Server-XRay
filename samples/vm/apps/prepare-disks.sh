#!/bin/bash
# Chay truoc docker: tao LVM cho /data va o rieng cho docker, chi lam mot lan
if ! blkid /dev/vdc >/dev/null; then mkfs.ext4 -q -L docker /dev/vdc; fi
if ! blkid /dev/vdb >/dev/null; then
  pvcreate -q /dev/vdb; vgcreate -q data /dev/vdb; lvcreate -q -n shop -l 100%FREE data; mkfs.ext4 -q -L data /dev/data/shop
fi
vgchange -ay data; udevadm settle -t 10
mount /var/lib/docker; mount /data
mkdir -p /data/{backup/pg,exports,archive,media,logs}; chown deploy /data/{exports,media,logs}; chown postgres /data/backup/pg
[ -f /swapfile ] || { fallocate -l 1G /swapfile; chmod 600 /swapfile; mkswap /swapfile; }; swapon -a
