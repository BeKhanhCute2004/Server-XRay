#!/bin/bash
# Boots the sample VM with software emulation, on a private bridge that has no route out.
set -e
V=${V:-/srv/vm}; R=$V/root
if [ ! -f $V/vda.img ]; then
  truncate -s 40G $V/vda.img; echo 'start=2048, type=83' | sfdisk -q $V/vda.img
  mkfs.ext4 -q -L root -E offset=$((2048*512)),lazy_itable_init=1 -d $R $V/vda.img $(( (40*1024*1024 - 2048) ))k
  truncate -s 500G $V/vdb.img; truncate -s 200G $V/vdc.img
fi
ip link show br20 >/dev/null 2>&1 || { ip link add br20 type bridge; ip addr add 10.20.0.1/24 dev br20; ip link set br20 up; }
for t in tap20 tap50; do ip link show $t >/dev/null 2>&1 || { ip tuntap add $t mode tap; ip link set $t up; }; done
ip link set tap20 master br20
K=$(ls $R/boot/vmlinuz-* | tail -1); I=$(ls $R/boot/initrd.img-* | tail -1)
exec qemu-system-x86_64 -name shop-prod-01 -machine q35 -accel tcg,thread=multi -cpu max -smp 4 -m 4096 -nographic -no-reboot \
  -kernel $K -initrd $I -append 'root=/dev/vda1 rw console=ttyS0 net.ifnames=0 quiet' \
  -drive file=$V/vda.img,if=virtio,format=raw,cache=unsafe -drive file=$V/vdb.img,if=virtio,format=raw,cache=unsafe,discard=unmap -drive file=$V/vdc.img,if=virtio,format=raw,cache=unsafe,discard=unmap \
  -netdev tap,id=n0,ifname=tap20,script=no,downscript=no -device virtio-net-pci,netdev=n0,mac=52:54:00:20:00:11 \
  -netdev tap,id=n1,ifname=tap50,script=no,downscript=no -device virtio-net-pci,netdev=n1,mac=52:54:00:50:00:11
