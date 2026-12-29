#!/bin/bash
# Builds the root file system of a throwaway sample server at native speed. Nothing here touches a real server.
set -e
R=/srv/vm/root
export DEBIAN_FRONTEND=noninteractive LC_ALL=C
debootstrap --variant=minbase --components=main,universe --include=systemd,systemd-sysv,dbus,openssh-server,iproute2,ca-certificates,python3 noble $R http://archive.ubuntu.com/ubuntu
cat > $R/etc/apt/sources.list <<'S'
deb http://archive.ubuntu.com/ubuntu noble main universe
deb http://archive.ubuntu.com/ubuntu noble-updates main universe
deb http://security.ubuntu.com/ubuntu noble-security main universe
S
printf '#!/bin/sh\nexit 101\n' > $R/usr/sbin/policy-rc.d; chmod +x $R/usr/sbin/policy-rc.d
mount -t proc proc $R/proc; mount -t sysfs sys $R/sys; mount --bind /dev $R/dev; mount -t devpts devpts $R/dev/pts
cp /etc/resolv.conf $R/etc/resolv.conf
trap 'umount -l $R/dev/pts $R/dev $R/sys $R/proc' EXIT
chroot $R apt-get update -q
chroot $R apt-get install -y -q --no-install-recommends linux-image-virtual initramfs-tools nginx postgresql redis-server cron rsyslog docker.io \
  nftables iptables ufw logrotate chrony lvm2 file acl attr lsof openssl curl procps psmisc util-linux less vim-tiny netcat-openbsd python3-psycopg2 python3-redis \
  sudo man-db postfix unattended-upgrades sysstat ethtool netplan.io systemd-resolved apparmor dnsutils e2fsprogs busybox-static
echo STAGE1_DONE
