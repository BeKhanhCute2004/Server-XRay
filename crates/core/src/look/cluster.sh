# One node of a Kubernetes cluster, and the whole of the cluster where this node itself holds the keys to it.
cri; b cri; echo "$CRI"; [ -z "$CRI" ] || $T $CRI version 2>&1; e cri 0
# Each kind keeps its files in a place of its own.
b kind; for x in k3s:/var/lib/rancher/k3s rke2:/var/lib/rancher/rke2 microk8s:/var/snap/microk8s k0s:/var/lib/k0s kubeadm:/var/lib/kubelet/kubeadm-flags.env kubelet:/var/lib/kubelet; do
  if [ -e "${x#*:}" ]; then echo "${x%%:*}"; break; fi; done; e kind 0
b version; for c in kubelet /var/lib/rancher/rke2/bin/kubelet k3s /snap/microk8s/current/kubelite k0s; do if has $c; then $T $c --version 2>&1 | head -n 1; break; fi; done; e version 0
U="kubelet.service k3s.service k3s-agent.service rke2-server.service rke2-agent.service snap.microk8s.daemon-kubelite.service k0scontroller.service k0sworker.service"
b unit; if has systemctl; then $T systemctl show $U -p Id -p LoadState -p ActiveState -p SubState -p NRestarts -p ExecMainStartTimestamp 2>&1; e unit $?; else e unit 127; fi
b conf; for f in /var/lib/kubelet/config.yaml /etc/rancher/k3s/config.yaml /etc/rancher/rke2/config.yaml; do if [ -e $f ]; then echo "$f"; cat $f 2>&1; e conf $?; break; fi; done
b api; sed -n 's/^ *server: *//p' /etc/kubernetes/kubelet.conf /var/lib/rancher/k3s/agent/kubelet.kubeconfig /var/lib/rancher/rke2/agent/kubelet.kubeconfig 2>/dev/null | head -n 1; e api 0
b cni; for d in /etc/cni/net.d /var/lib/rancher/k3s/agent/etc/cni/net.d; do grep -hoE '"(name|type)": *"[^"]*"' $d/*.conf $d/*.conflist 2>/dev/null; done | head -n 20; e cni 0
b static; for f in /etc/kubernetes/manifests/*; do [ -f "$f" ] && stat -c '%s|%Y|%n' "$f"; done 2>/dev/null; e static 0
# Certificates, also those inside the files that log in to the cluster. Only the public half is read.
b certs
if ! has openssl; then e certs 127; else
  P="/etc/kubernetes/pki /etc/kubernetes/ssl /var/lib/kubelet/pki /var/lib/rancher/k3s/server/tls /var/lib/rancher/k3s/agent /var/lib/rancher/rke2/server/tls /var/lib/rancher/rke2/agent /var/snap/microk8s/current/certs /var/lib/k0s/pki"
  X=$(for p in $P; do if [ -d $p ] && ! [ -r $p ]; then echo "$p: Permission denied"; fi; done)
  find $P \( -name '*.crt' -o -name '*-current.pem' \) 2>/dev/null | head -n 60 | while read -r f; do
    printf '%s|%s\n' "$f" "$($T openssl x509 -noout -enddate -subject -in "$f" 2>/dev/null | tr '\n' '|')"; done
  for f in /etc/kubernetes/*.conf; do D=$(sed -n 's/^ *client-certificate-data: *//p' "$f" 2>/dev/null | head -n 1)
    [ -z "$D" ] || printf '%s|%s\n' "$f" "$(printf '%s' "$D" | base64 -d 2>/dev/null | $T openssl x509 -noout -enddate -subject 2>/dev/null | tr '\n' '|')"; done
  echo "$X"; [ -z "$X" ]; e certs $?
fi
b pods
if [ -n "$CRI" ]; then
  O=$(boxes pods; boxes ps -a); printf '%s\n' "$O"
  X=$(printf '%s\n' "$O" | awk -F '|' '$1 == "ps" && !s[$7 "/" $8 "/" $9]++ && $3 ~ /EXITED/ { print $2 }' | head -n 100); [ -z "$X" ] || ended $X
  ways
else for f in /var/log/containers/*.log; do [ -L "$f" ] && echo "log|${f##*/}"; done | head -n 500; fi; e pods 0
# What the kubelet complains about, not what it does all day
b log
if has journalctl; then
  $T journalctl $(for u in $U; do echo "-u $u"; done) --since -1h -n 6000 --no-pager -o short-iso 2>&1 | grep -E ' [EF][0-9][0-9][0-9][0-9] |Probe failed|containerMessage|ermission|Hint' | cut -c 1-1500 | tail -n 800; e log 0
else e log 127; fi
# The whole cluster, asked with the keys that lie on this node. A login of its own is only used when it leads to this very machine.
K=""
if [ "$(id -u)" = 0 ]; then
  for x in "/etc/rancher/k3s/k3s.yaml|k3s kubectl" "/etc/rancher/rke2/rke2.yaml|/var/lib/rancher/rke2/bin/kubectl" "/var/snap/microk8s/current/credentials/client.config|/snap/microk8s/current/kubectl" \
    "/var/lib/k0s/pki/admin.conf|k0s kubectl" "/etc/kubernetes/admin.conf|kubectl"; do
    c=${x#*|}; if [ -r "${x%%|*}" ] && has "${c%% *}"; then KUBECONFIG=${x%%|*}; K=$c; break; fi; done
elif [ -r "$HOME/.kube/config" ] && has kubectl; then
  KUBECONFIG=$HOME/.kube/config; S=$(KUBECONFIG=$KUBECONFIG $T kubectl config view --minify -o 'jsonpath={.clusters[0].cluster.server}' 2>/dev/null)
  S=${S#https://}; S=${S%:*}; if [ -n "$S" ] && { echo 127.0.0.1; echo localhost; ip -o addr 2>/dev/null | awk '{ sub(/\/.*/, "", $4); print $4 }'; } | grep -qxF "$S"; then K=kubectl; fi
fi
b keys; echo "$K|$KUBECONFIG"; e keys 0
[ -n "$K" ] || exit 0
export KUBECONFIG
# It would keep notes about the cluster in the home of whoever asks. A folder that cannot be made keeps them from being written.
K="$K --cache-dir=/dev/null/x --request-timeout=4s"
N1=$($T $K get --raw '/api/v1/pods?limit=1' 2>/dev/null | head -c 3000 | sed -n 's/.*"remainingItemCount":\([0-9]*\).*/\1/p'); b many; echo "${N1:-0}"; e many 0
S=nodes,deployments,statefulsets,daemonsets,cronjobs,services,ingresses,persistentvolumeclaims
O=$($T $K get $S -A -o wide 2>&1); C=$?; b cluster; printf '%s\n' "$O" | cut -c 1-500 | head -c 900000; e cluster $C
F=""; [ "${N1:-0}" -le 3000 ] || F="--field-selector status.phase!=Running,status.phase!=Succeeded"
O=$($T $K get pods -A -o wide $F 2>&1); C=$?; b all; printf '%s\n' "$O" | cut -c 1-400 | head -c 900000; e all $C
# The scheduler stops sending news about a pod that waits long. What stands on the pod itself is always the latest.
case "$O" in *" Pending "*) b waits; $T $K get pods -A --field-selector status.phase=Pending -o 'jsonpath={range .items[*]}{.metadata.namespace}|{.metadata.name}|{.status.conditions[?(@.type=="PodScheduled")].message}{"\n"}{end}' 2>&1 | cut -c 1-900 | head -c 300000; e waits 0;; esac
# How often is only said in the wide form, at the far end of a line that is as long as the longest message of all.
b events; $T $K get events -A --field-selector type=Warning -o wide 2>&1 | awk 'NR == 1 { m = index($0, "MESSAGE"); w = index($0, "FIRST SEEN") - m }
  !m || w < 9 { print; next } { print substr($0, 1, m - 1) sprintf("%-9s", NR == 1 ? "COUNT" : $(NF - 1)) substr($0, m, w < 600 ? w : 600) }' | head -c 600000; e events 0
b top; $T $K top nodes 2>&1; e top $?
