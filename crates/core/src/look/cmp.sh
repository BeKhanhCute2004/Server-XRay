# Two servers side by side, one topic at a time. Each topic reads what sets one machine apart from another and leaves out what moves by itself.
# Settings that say something, each line with the file it stands in
said() { for f in "$@"; do [ -f "$f" ] && [ -r "$f" ] && grep -H -v -E '^[[:space:]]*([#;]|$)' "$f"; done 2>/dev/null; }
# NAME=content of small files
vals() { for f in "$@"; do [ -r "$f" ] && echo "$f=$(head -c 400 "$f" 2>/dev/null | tr '\n' ' ')"; done; }
# size, checksum and name of files somebody put there by hand
sums() { while read -r f; do [ -f "$f" ] && echo "$(stat -L -c %s -- "$f" 2>/dev/null)|$($T sha256sum -- "$f" 2>/dev/null | cut -c1-16)|$f"; done; }
D=docker; has docker || D=podman
U="service,socket,timer,path"
case "$A" in
os)
  b rel; cat /etc/os-release 2>/dev/null; echo "kernel=$(uname -r)"; echo "arch=$(uname -m)"; echo "host=$(uname -n)"; echo "machine=$(cat /etc/machine-id 2>/dev/null)"
  echo "init=$(cat /proc/1/comm 2>/dev/null)"; has systemctl && echo "systemd=$($T systemctl --version 2>/dev/null | head -n 1)"; echo "virt=$(systemd-detect-virt 2>/dev/null)"
  echo "zone=$(readlink /etc/localtime 2>/dev/null || cat /etc/timezone 2>/dev/null)"; echo "offset=$(date +%z)"; echo "uptime=$(cat /proc/uptime)"; [ -e /var/run/reboot-required ] && echo reboot=1
  echo "selinux=$(cat /sys/fs/selinux/enforce 2>/dev/null)"; echo "apparmor=$(cat /sys/module/apparmor/parameters/enabled 2>/dev/null)"; echo "cgroup=$(stat -f -c %T /sys/fs/cgroup 2>/dev/null)"; e rel 0
  r clock timedatectl show
  b sync; has systemctl && $T systemctl list-units --plain --no-legend --no-pager --state=active 'chron*.service' 'ntp*.service' 'openntpd*.service' systemd-timesyncd.service 2>/dev/null; e sync 0
  b peers; said /etc/chrony/chrony.conf /etc/chrony.conf /etc/chrony/conf.d/*.conf /etc/chrony/sources.d/*.sources /etc/chrony.d/*.conf /etc/systemd/timesyncd.conf /etc/systemd/timesyncd.conf.d/*.conf /etc/ntp.conf /etc/ntpsec/ntp.conf | grep -E ':[[:space:]]*(server|pool|peer|NTP=|FallbackNTP=)'; e peers 0
  b boot; cat /proc/cmdline; e boot 0
  b env; said /etc/environment /etc/default/locale /etc/locale.conf; e env 0;;
hw)
  b cpu; sed '/^$/q' /proc/cpuinfo; e cpu 0
  b ram; echo "cpus $(grep -c '^processor' /proc/cpuinfo)"; echo "sockets $(grep '^physical id' /proc/cpuinfo | sort -u | wc -l)"; echo "nodes $(ls -d /sys/devices/system/node/node[0-9]* 2>/dev/null | wc -l)"
  grep -E '^(MemTotal|SwapTotal|HugePages_Total|Hugepagesize):' /proc/meminfo; [ -d /sys/firmware/efi ] && echo efi; e ram 0
  b dmi; vals /sys/class/dmi/id/sys_vendor /sys/class/dmi/id/product_name /sys/class/dmi/id/product_version /sys/class/dmi/id/bios_version /sys/firmware/devicetree/base/model | tr -d '\0'; e dmi 0
  b disks; for d in /sys/block/*; do n=${d##*/}; case "$n" in loop*|ram*|zram*|fd*|sr*|dm-*|md*|nbd*|'*') continue;; esac
    echo "$n|$(cat "$d/size")|$(cat "$d/queue/rotational")|$(cat "$d/queue/scheduler")|$(cat "$d/device/model" 2>/dev/null)"; done 2>/dev/null; e disks 0
  b mounts; cat /proc/mounts; e mounts 0
  b df; local_df blocks 2>/dev/null; e df 0
  b nics; for d in /sys/class/net/*; do [ -e "$d/device" ] || continue; l=$(readlink "$d/device/driver"); echo "${d##*/}|${l##*/}|$(cat "$d/speed")|$(cat "$d/mtu")"; done 2>/dev/null; e nics 0;;
kernel)
  b sysctl; if has sysctl; then $T sysctl -a 2>/dev/null; e sysctl 0; else e sysctl 127; fi
  b limits; said /etc/security/limits.conf /etc/security/limits.d/*.conf; e limits 0
  b mm; vals /sys/kernel/mm/transparent_hugepage/enabled /sys/kernel/mm/transparent_hugepage/defrag /sys/kernel/mm/ksm/run /sys/devices/system/clocksource/clocksource0/current_clocksource /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor /sys/devices/system/cpu/smt/control
  has systemctl && $T systemctl show -p DefaultLimitNOFILE -p DefaultLimitNPROC -p DefaultLimitCORE -p DefaultTasksMax -p DefaultTimeoutStopUSec 2>/dev/null; e mm 0
  b mods; cut -d' ' -f1 /proc/modules; e mods 0;;
pkgs)
  b pkgs
  if has dpkg-query; then $T dpkg-query -W -f '${db:Status-Abbrev}|${Package}|${Architecture}|${Version}\n' 2>/dev/null; e pkgs 0
  elif has rpm; then ask_rpm -qa --qf 'ii |%{NAME}|%{ARCH}|%|EPOCH?{%{EPOCH}:}|%{VERSION}-%{RELEASE}\n' 2>/dev/null; e pkgs 0
  elif has apk; then $T apk info -v 2>/dev/null | sed 's/-\([0-9][^-]*-r[0-9]*\)$/||\1/; s/^/ii |/'; e pkgs 0
  elif has pacman; then $T pacman -Q 2>/dev/null | sed 's/ /||/; s/^/ii |/'; e pkgs 0; else e pkgs 127; fi
  b snaps; has snap && $T snap list 2>/dev/null; e snaps 0
  b repos; said /etc/apt/sources.list /etc/apt/sources.list.d/*.list /etc/apt/sources.list.d/*.sources /etc/yum.repos.d/*.repo /etc/apk/repositories; e repos 0
  b hand; find /usr/local/bin /usr/local/sbin -maxdepth 1 -type f 2>/dev/null | head -n 200 | sums; e hand 0
  b opt; for d in /opt/*; do [ -d "$d" ] && echo "$d"; done | head -n 200; e opt 0
  b pip; for d in /usr/local/lib/python3*/dist-packages/*.dist-info /usr/local/lib/python3*/site-packages/*.dist-info; do [ -d "$d" ] && echo "${d##*/}"; done; e pip 0
  b npm; for f in /usr/local/lib/node_modules/*/package.json /usr/lib/node_modules/*/package.json /usr/local/lib/node_modules/@*/*/package.json /usr/lib/node_modules/@*/*/package.json; do [ -r "$f" ] && echo "$f $(grep -m1 '"version"' "$f")"; done; e npm 0;;
units)
  if has systemctl; then
    b files; $T systemctl list-unit-files --no-legend --no-pager --type=$U 2>&1; e files $?
    b live; $T systemctl list-units --all --plain --no-legend --no-pager --type=$U 2>&1; e live $?
  else b rc; if has rc-update; then rc-update show 2>/dev/null; echo "--"; $T rc-status -a 2>/dev/null; e rc 0; else e rc 127; fi; fi
  X=/etc/systemd/system; has systemctl || X=/etc/init.d; b over; find $X -xdev -type f 2>/dev/null | head -n 400 | sums; e over 0;;
ctrs)
  b manager; echo $D; e manager 0
  b version; has $D && $T $D version --format '{{.Server.Version}}' 2>/dev/null; e version 0
  b inspect; if has $D; then I=$($T $D ps -aq 2>&1); C=$?
    if [ $C != 0 ]; then printf '%s\n' "$I"; elif [ -n "$I" ]; then $T $D inspect --type container --format '{"name":{{json .Name}},"image":{{json .Image}},"state":{{json .State.Status}},"conf":{{json .Config}},"host":{{json .HostConfig}},"nets":{{json .NetworkSettings.Networks}}}' $(printf '%s\n' "$I" | head -n 300) 2>&1; C=$?; fi; e inspect $C; else e inspect 127; fi
  b images; has $D && $T $D image ls --format '{{.Repository}}:{{.Tag}}|{{.ID}}|{{.Size}}' 2>/dev/null; e images 0
  b nets; has $D && $T $D network ls --format '{{.Name}}|{{.Driver}}' 2>/dev/null; e nets 0
  b vols; has $D && $T $D volume ls --format '{{.Name}}|{{.Driver}}' 2>/dev/null; e vols 0;;
kube)
  # The kubelet has a login of its own, which may ask about its own node and the pods on it.
  K8=""; for x in /var/lib/kubelet /var/lib/rancher/k3s /var/lib/rancher/rke2 /var/snap/microk8s /var/lib/k0s; do [ ! -e $x ] || K8=1; done
  b here; echo "$K8"; e here 0; [ -n "$K8" ] || exit 0
  b version; for c in kubelet /var/lib/rancher/rke2/bin/kubelet k3s /snap/microk8s/current/kubelite k0s; do if has $c; then $T $c --version 2>&1 | head -n 1; break; fi; done; e version 0
  b kubeadm; has kubeadm && $T kubeadm version -o short 2>/dev/null; e kubeadm 0
  cri; b cri; echo "$CRI"; [ -z "$CRI" ] || $T $CRI version 2>&1; e cri 0
  b cni; for d in /etc/cni/net.d /var/lib/rancher/k3s/agent/etc/cni/net.d; do for f in $d/*.conf $d/*.conflist; do [ -r "$f" ] && grep -m1 -hoE '"name": *"[^"]*"' "$f"; done; done 2>/dev/null; e cni 0
  b conf; for f in /var/lib/kubelet/config.yaml /etc/rancher/k3s/config.yaml /etc/rancher/rke2/config.yaml; do if [ -e $f ]; then echo "$f"; cat $f 2>&1; e conf $?; break; fi; done
  b args; P=$(grep -lxE 'kubelet|k3s|k3s-server|k3s-agent|rke2|kubelite|k0s' /proc/[0-9]*/comm 2>/dev/null | head -n 1); [ -z "$P" ] || tr '\0' '\n' < "${P%/comm}/cmdline" 2>/dev/null; e args 0
  b files; { for f in /etc/kubernetes/manifests/* /etc/kubernetes/pki/ca.crt /etc/cni/net.d/* /etc/containerd/* /etc/containerd/certs.d/*/* /etc/crio/crio.conf /etc/crio/crio.conf.d/* /etc/crictl.yaml /etc/default/kubelet /etc/sysconfig/kubelet \
    /var/lib/kubelet/kubeadm-flags.env /etc/systemd/system/kubelet.service /etc/systemd/system/kubelet.service.d/* /usr/lib/systemd/system/kubelet.service /usr/lib/systemd/system/kubelet.service.d/* \
    /etc/rancher/*/*.yaml /var/lib/rancher/*/agent/etc/containerd/* /etc/systemd/system/k3s*.service /etc/systemd/system/rke2*.service; do case "$f" in *'*'*|*/k3s.yaml|*/rke2.yaml) ;; *) echo "$f";; esac; done; } | head -n 300 | sums; e files 0
  b shut; for d in /etc/cni/net.d /etc/kubernetes/manifests; do if [ -d $d ] && ! [ -r $d ]; then echo $d; fi; done; e shut 0
  b pods
  if [ -n "$CRI" ]; then O=$(boxes ps -a); boxes pods; printf '%s\n' "$O"
    I=$(printf '%s\n' "$O" | awk -F '|' '!s[$7, $8, $9]++ && $3 ~ /EXITED/ { print $2 }' | head -n 100); [ -z "$I" ] || ended $I
    $T $CRI images 2>/dev/null | awk 'NR > 1 && NF > 3 { print "img|" $3 "|" $1 ":" $2; print "size|" $3 "|" $4 }'
  else for f in /var/log/containers/*.log; do [ -L "$f" ] && echo "log|${f##*/}"; done | head -n 800; fi; e pods 0
  # A node may go by another name than its host.
  X=$(for f in /var/lib/kubelet/pki/kubelet-client-current.pem /var/lib/rancher/k3s/agent/client-kubelet.crt /var/lib/rancher/rke2/agent/client-kubelet.crt; do
    [ -r $f ] && $T openssl x509 -noout -subject -in $f 2>/dev/null | sed -n 's/.*system:node:\([A-Za-z0-9.-]*\).*/\1/p'; done | head -n 1); X=${X:-$(uname -n | tr '[:upper:]' '[:lower:]')}
  b name; echo "$X"; e name 0
  K=""; for x in "/etc/kubernetes/kubelet.conf|kubectl" "/var/lib/rancher/k3s/agent/kubelet.kubeconfig|k3s kubectl" "/var/lib/rancher/rke2/agent/kubelet.kubeconfig|/var/lib/rancher/rke2/bin/kubectl" \
    "/var/snap/microk8s/current/credentials/kubelet.config|/snap/microk8s/current/kubectl"; do
    c=${x#*|}; if [ -r "${x%%|*}" ] && has "${c%% *}"; then K="$c --kubeconfig=${x%%|*} --cache-dir=/dev/null/x --request-timeout=4s"; break; fi; done
  b keys; echo "$K"; e keys 0; [ -n "$K" ] || exit 0
  b node; $T $K get node "$X" -o 'jsonpath={.metadata.labels}{"\n"}{.spec.taints}{"\n"}{.spec.unschedulable}{"\n"}{.spec.podCIDR}{"\n"}{.status.allocatable}{"\n"}' 2>&1; e node $?
  b owners; $T $K get pods -A --field-selector "spec.nodeName=$X" -o 'jsonpath={range .items[*]}{.metadata.namespace}|{.metadata.name}|{.metadata.ownerReferences[0].kind}{"\n"}{end}' 2>&1; e owners $?;;
cron)
  b cron; for f in /etc/crontab /etc/cron.d/* /var/spool/cron/crontabs/* /var/spool/cron/*; do [ -f "$f" ] && [ -r "$f" ] && grep -H -v -E '^[[:space:]]*(#|$)|^[A-Za-z_]+[[:space:]]*=' "$f"; done 2>/dev/null; e cron 0
  b daily; for d in hourly daily weekly monthly; do for f in /etc/cron.$d/*; do [ -f "$f" ] && echo "$d $f"; done; done; e daily 0
  b timers; if has systemctl; then $T systemctl show '*.timer' -p Id -p Unit -p ActiveState -p UnitFileState -p TimersCalendar -p TimersMonotonic 2>&1; e timers $?; else e timers 127; fi;;
users)
  b users; cat /etc/passwd; e users 0
  b groups; head -c 300000 /etc/group; e groups 0
  b nss; grep '^group:' /etc/nsswitch.conf 2>/dev/null; e nss 0
  # Whether there is a password, never what it is or how it is kept.
  b shadow; [ -r /etc/shadow ] && awk -F: '{ print $1 ":" ($2 == "" ? "empty" : $2 ~ /^[!*]/ ? "locked" : "set") }' /etc/shadow; e shadow 0
  b sudoers; F=; for f in /etc/sudoers-rs /etc/sudoers /usr/etc/sudoers; do [ -z "$F" ] && [ -e "$f" ] && F=$f; done
  for f in $F /usr/etc/sudoers.d/* /etc/sudoers.d/*; do [ -f "$f" ] || continue; if [ -r "$f" ]; then grep -H -v -E '^[[:space:]]*(#[^0-9]|#?$)' "$f"; else echo "?$f"; fi; done 2>/dev/null
  [ -d /etc/sudoers.d ] && [ ! -r /etc/sudoers.d ] && echo "?/etc/sudoers.d"; e sudoers 0
  b keys; has ssh-keygen && key_files | while read -r f; do [ -r "$f" ] && $T ssh-keygen -lf "$f" 2>/dev/null | sed "s|^|$f |"; done; e keys 0;;
ssh)
  b eff; X=$(command -v sshd 2>/dev/null); if [ "$(id -u)" = 0 ] && [ -n "$X" ]; then $T "$X" -T 2>&1; e eff $?; else e eff 127; fi
  b conf; said /etc/ssh/sshd_config.d/*.conf /etc/ssh/sshd_config /usr/etc/ssh/sshd_config; e conf 0
  b shut; for f in /etc/ssh/sshd_config /etc/ssh/sshd_config.d/*.conf; do if [ -e "$f" ] && ! [ -r "$f" ]; then echo "$f"; fi; done; e shut 0
  b host; has ssh-keygen && for f in /etc/ssh/ssh_host_*_key.pub; do [ -r "$f" ] && $T ssh-keygen -lf "$f" 2>/dev/null; done; e host 0;;
net)
  b name; uname -n; e name 0
  r link ip -o link show
  r addr ip -o addr show
  r route ip -o route show table all
  r rule ip rule show
  b dns; cat /etc/resolv.conf; grep '^hosts:' /etc/nsswitch.conf 2>/dev/null; e dns 0
  r resolved resolvectl dns
  b hosts; said /etc/hosts; e hosts 0
  b conf; for f in /etc/netplan/*.yaml /etc/network/interfaces /etc/network/interfaces.d/* /etc/NetworkManager/system-connections/* /etc/systemd/network/* /etc/sysconfig/network-scripts/ifcfg-*; do [ -f "$f" ] && echo "$f"; done | sums; e conf 0;;
fw)
  b fw
  if [ "$(id -u)" != 0 ]; then echo "Permission denied"; e fw 1
  elif has nft && [ -n "$(nft list ruleset 2>/dev/null | head -c 1)" ]; then { $T nft -s list ruleset 2>/dev/null || $T nft list ruleset 2>&1; }; e fw $?
  elif has iptables-save; then $T iptables-save 2>&1; e fw $?; else e fw 127; fi
  r ufw ufw status verbose;;
esac
