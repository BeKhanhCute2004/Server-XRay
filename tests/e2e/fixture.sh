#!/bin/sh
# Runs inside each test container as root: people, a few real faults, secrets to hide, and sshd.
umask 022
add() { # name, extra group
  if command -v useradd >/dev/null 2>&1; then useradd -m -s /bin/sh "$1" 2>/dev/null; else adduser -D -s /bin/sh "$1" 2>/dev/null; fi
  mkdir -p "/home/$1/.ssh"; cp /xsshd/authorized "/home/$1/.ssh/authorized_keys"; chown -R "$1" "/home/$1/.ssh"; chmod 700 "/home/$1/.ssh"; chmod 600 "/home/$1/.ssh/authorized_keys"
}
add deploy; add ops; add locked; add noisy
# Some images lock root, and sshd then refuses its key as well.
sed -i 's/^\(root\|locked\|noisy\):[!*][^:]*:/\1:*:/' /etc/shadow
echo 'deploy:Mat-khau-deploy-1' | chpasswd; echo 'ops:Mat-khau-ops-1' | chpasswd
mkdir -p /root/.ssh /etc/sudoers.d; cp /xsshd/authorized /root/.ssh/authorized_keys; chmod 700 /root/.ssh; chmod 600 /root/.ssh/authorized_keys; chown -R root /root/.ssh
# deploy may use sudo, but has to type a password
echo 'deploy ALL=(ALL) ALL' > /etc/sudoers.d/deploy; chmod 440 /etc/sudoers.d/deploy
# an account that may not run commands, and one whose shell talks a lot before every command
N=$(command -v nologin || echo /sbin/nologin); [ -x "$N" ] || N=/bin/false; sed -i "s#^\(locked:.*\):[^:]*\$#\1:$N#" /etc/passwd
mkdir -p /opt/noisy; printf '#!/bin/sh\necho "Welcome! @@XRAY host"; echo "Last maintenance: never" >&2\nexec /bin/sh "$@"\n' > /opt/noisy/sh; chmod 755 /opt/noisy/sh; sed -i 's#^\(noisy:.*\):[^:]*$#\1:/opt/noisy/sh#' /etc/passwd

# Things to find: open ports, a program with a password on its command line, a broken service, a secret file
P=$(command -v python3 || command -v python || true)
mkdir -p /srv/app /var/log/app; echo 'DB_PASSWORD=Bi-mat-trong-file-77' > /srv/app/.env; chmod 640 /srv/app/.env
printf 'listen_addresses = *\npassword = "Bi-mat-cau-hinh-88"\n' > /etc/app.conf
# The shapes in which people really leave their secrets lying around
mkdir -p /etc/wireguard /etc/cron.daily /srv/app/secrets
printf "<?php\ndefine('DB_NAME', 'shop');\ndefine('DB_PASSWORD', 'Bi-mat-wordpress-22');\n" > /srv/app/wp-config.php
printf '[Interface]\nPrivateKey = Bi-mat-wireguard-33333333333333=\nAddress = 10.8.0.1/24\n' > /etc/wireguard/wg0.conf
printf '#!/bin/sh\ncurl -s -u admin:Bi-mat-curl-44 http://127.0.0.1:9000/ >/dev/null\nmysqldump -uroot -pBi-mat-mysql-55 shop\n' > /etc/cron.daily/backup-db
printf 'env:\n- name: DB_PASSWORD\n  value: Bi-mat-kube-11\n- name: MODE\n  value: prod\n' > /srv/app/deploy.yaml
echo Bi-mat-docker-12 > /srv/app/secrets/db; echo 'db:5432:shop:shop:Bi-mat-pgpass-13' > /srv/app/.pgpass
cat > /srv/app/app.py <<'PY'
import socket, sys, time, threading
def serve(host, port):
    s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind((host, port)); s.listen(16)
    held = []
    while True:
        c, _ = s.accept(); held.append(c)
for h, p in (("0.0.0.0", 8080), ("0.0.0.0", 6379), ("127.0.0.1", 9000)):
    t = threading.Thread(target=serve, args=(h, p)); t.daemon = True; t.start()
time.sleep(1); c = socket.create_connection(("127.0.0.1", 9000))
while True: time.sleep(60)
PY
A="/srv/app/app.py --name shop --db-password=Bi-mat-dong-lenh-99"
if [ -n "$P" ] && [ -d /run/systemd/system ]; then
  printf '[Unit]\nDescription=Shop API\n[Service]\nEnvironment=API_TOKEN=Bi-mat-unit-66\nExecStart=%s %s\nUser=ops\n[Install]\nWantedBy=multi-user.target\n' "$P" "$A" > /etc/systemd/system/shop-api.service
  printf '[Unit]\nDescription=Nightly backup\n[Service]\nType=oneshot\nExecStart=/bin/sh -c "echo khong ghi duoc file backup >&2; exit 3"\n' > /etc/systemd/system/backup.service
  systemctl daemon-reload; systemctl start shop-api; systemctl start backup || true
elif command -v rc-service >/dev/null 2>&1; then
  printf '#!/sbin/openrc-run\ndescription="Shop API"\ncommand="/bin/busybox"\ncommand_args="nc -lk -p 8080 -e cat --db-password=Bi-mat-dong-lenh-99"\ncommand_background="yes"\npidfile="/run/shop-api.pid"\n' > /etc/init.d/shop-api
  printf '#!/sbin/openrc-run\ndescription="Nightly backup"\ncommand="/bin/sleep"\ncommand_args="1"\ncommand_background="yes"\npidfile="/run/backup.pid"\n' > /etc/init.d/backup
  chmod 755 /etc/init.d/shop-api /etc/init.d/backup; rc-update add shop-api default; rc-service shop-api start; rc-service backup start
  (while true; do nc -l -p 6379 >/dev/null 2>&1; done) &
elif [ -n "$P" ]; then nohup $P $A >/dev/null 2>&1 &
else (while true; do nc -l -p 8080 >/dev/null 2>&1; done) & (while true; do nc -l -p 6379 >/dev/null 2>&1; done) &
fi

grep -q '^sshd:' /etc/passwd || echo 'sshd:x:74:74:sshd:/run/sshd:/bin/false' >> /etc/passwd
grep -q '^sshd:' /etc/group || echo 'sshd:x:74:' >> /etc/group
mkdir -p /run/sshd /etc/xsshd; cp /xsshd/host /etc/xsshd/host; chmod 600 /etc/xsshd/host; chown root /etc/xsshd/host
cat > /etc/xsshd/config <<'C'
Port 22
HostKey /etc/xsshd/host
PasswordAuthentication yes
KbdInteractiveAuthentication no
PermitRootLogin yes
UsePAM no
MaxSessions 4
Subsystem sftp internal-sftp
PidFile /run/xsshd.pid
C
# A second door that wants a key and then a password, and lets in one session at a time
sed -e 's/^Port .*/Port 2222/' -e 's/^MaxSessions .*/MaxSessions 1/' -e 's#xsshd.pid#xsshd2.pid#' -e '$aAuthenticationMethods publickey,password' /etc/xsshd/config > /etc/xsshd/config2
/xsshd/sshd -r -f /etc/xsshd/config -E /run/xsshd.log
/xsshd/sshd -r -f /etc/xsshd/config2 -E /run/xsshd.log
# Ubuntu 26.04 has an sshd that signs its log in another name and a sudo written anew. This image comes with neither, so they are fetched, and
# that sshd gets a port of its own.
if grep -q '"26.04"' /etc/os-release; then
  (apt-get update -qq; DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openssh-server libpam-systemd sudo-rs) >/dev/null 2>&1
  mkdir -p /etc/ssh/sshd_config.d; printf 'Port 2200\nPermitRootLogin yes\n' > /etc/ssh/sshd_config.d/10-thu.conf
  systemctl unmask ssh.service >/dev/null 2>&1; systemctl start sshd-keygen ssh
fi
sleep 1; cat /run/xsshd.log
