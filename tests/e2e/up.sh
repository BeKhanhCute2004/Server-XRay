#!/bin/sh
# Starts one container per distribution, each with its own systemd (or none), users, faults and a real sshd.
# The distributions' package mirrors are not needed: sshd comes from this machine, with its own libraries.
#   ./up.sh            start all
#   ./up.sh debian12   start one
#   ./up.sh down       remove them
set -e
cd "$(dirname "$0")"
OUT=${OUT:-/tmp/e2e}; NET=xray-e2e
ALL="ubuntu2404 ubuntu2204 ubuntu2004 ubuntu1804 ubuntu1604 debian12 debian11 debian10 rockylinux9 rockylinux8 centos7 alpine openrc ubuntu2604 debian13 rockylinux10 amazonlinux2023 opensuseleap16 opensuseleap15"
if [ "$1" = down ]; then for i in $ALL; do docker rm -f "xe-$i" >/dev/null 2>&1 || true; done; docker network rm $NET >/dev/null 2>&1 || true; exit 0; fi

mkdir -p "$OUT/sshd/lib"
[ -f "$OUT/key" ] || ssh-keygen -q -t ed25519 -N '' -f "$OUT/key" -C xray-e2e
[ -f "$OUT/sshd/host" ] || ssh-keygen -q -t ed25519 -N '' -f "$OUT/sshd/host" -C host
if [ ! -x "$OUT/sshd/sshd" ]; then
  S=$(command -v sshd || echo /usr/sbin/sshd); cp "$S" "$OUT/sshd/sshd.bin"
  ldd "$S" | grep -o '/[^ ]*' | while read -r l; do cp -L "$l" "$OUT/sshd/lib/"; done
  # glibc loads these on demand for user names and passwords.
  cp -L /lib/x86_64-linux-gnu/libnss_files.so.2 "$OUT/sshd/lib/" 2>/dev/null || true
  printf '#!/bin/sh\nexec /xsshd/lib/ld-linux-x86-64.so.2 --library-path /xsshd/lib /xsshd/sshd.bin "$@"\n' > "$OUT/sshd/sshd"; chmod +x "$OUT/sshd/sshd"
fi
cp "$OUT/key.pub" "$OUT/sshd/authorized"; cp fixture.sh "$OUT/sshd/"
docker network inspect $NET >/dev/null 2>&1 || docker network create --subnet 10.77.0.0/24 $NET >/dev/null

n=10
for i in $ALL; do
  n=$((n + 1)); [ $# -gt 0 ] && case " $* " in *" $i "*) ;; *) continue;; esac
  docker rm -f "xe-$i" >/dev/null 2>&1 || true
  case $i in
    # Alpine with nothing but BusyBox, then Alpine that boots with OpenRC
    alpine) docker run -d --name "xe-$i" --hostname "e2e-$i" --network $NET --ip 10.77.0.$n --init -v "$OUT/sshd:/xsshd:ro" alpine:3.20 sleep infinity >/dev/null;;
    openrc) docker run -d --name "xe-$i" --hostname "e2e-$i" --network $NET --ip 10.77.0.$n --privileged --tmpfs /run --tmpfs /tmp -v "$OUT/sshd:/xsshd:ro" robertdebock/alpine:latest >/dev/null;;
    # The newest systemd only starts on cgroup version 2, which a machine that still uses version 1 keeps one folder deeper.
    *) CG=/sys/fs/cgroup; if [ "$i" = ubuntu2604 ] && [ -d $CG/unified ]; then CG=$CG/unified; fi
       docker run -d --name "xe-$i" --hostname "e2e-$i" --network $NET --ip 10.77.0.$n --privileged --cgroupns=host -v $CG:/sys/fs/cgroup:rw --tmpfs /run --tmpfs /tmp \
         -v "$OUT/sshd:/xsshd:ro" "geerlingguy/docker-$i-ansible" >/dev/null;;
  esac
  (sleep 3; docker exec "xe-$i" sh /xsshd/fixture.sh >"$OUT/fixture-$i.log" 2>&1 && echo "$i 10.77.0.$n ready" || echo "$i 10.77.0.$n FAILED, see $OUT/fixture-$i.log") &
done
wait
