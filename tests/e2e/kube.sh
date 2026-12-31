#!/bin/sh
# A Kubernetes cluster of two nodes for tests/ui/kube.mjs: a control plane at 10.77.0.60 and a worker at 10.77.0.61, with workloads that
# are fine, that crash, that run out of memory, whose image does not exist and that no node has room for. Needs Docker and up.sh once before it.
#   ./kube.sh          start both
#   ./kube.sh down     remove them
set -e
cd "$(dirname "$0")"
OUT=${OUT:-/tmp/e2e}; NET=xray-e2e; V=v1.34.0; A=xk-node; B=xk-work
if [ "$1" = down ]; then docker rm -fv $A $B >/dev/null 2>&1 || true; exit 0; fi
[ -x "$OUT/sshd/sshd" ] || { echo "Run up.sh first"; exit 1; }
docker network inspect $NET >/dev/null 2>&1 || docker network create --subnet 10.77.0.0/24 $NET >/dev/null
say() { echo "$(date +%H:%M:%S) $*"; }
wait_for() { n=$1; shift; for try in $(seq "$n"); do "$@" >/dev/null 2>&1 && return 0; sleep 1; done; echo "Gave up on: $*"; return 1; }

ip=60; for i in $A $B; do
  docker rm -fv $i >/dev/null 2>&1 || true
  docker run -d --name $i --hostname $i --network $NET --ip 10.77.0.$ip --privileged --cgroupns private --security-opt label=disable --tmpfs /tmp --tmpfs /run -v /var \
    -e HTTP_PROXY= -e HTTPS_PROXY= -e NO_PROXY= -v "$OUT/sshd:/xsshd:ro" kindest/node:$V >/dev/null
  ip=$((ip + 1))
done
for i in $A $B; do
  wait_for 60 docker exec $i crictl version
  # Where nobody may lower this number, no container starts until containerd stops trying.
  docker exec $i sh -c 'sh -c "echo -998 > /proc/self/oom_score_adj" 2>/dev/null || { sed -i "s/restrict_oom_score_adj = false/restrict_oom_score_adj = true/" /etc/containerd/config.toml; systemctl restart containerd; }'
  wait_for 60 docker exec $i crictl version
done

# The image of a node brings most of what a cluster runs. What is missing is fetched here, under the second name where the first is out of reach.
give() {
  name=$1 from=${2:-$1}; shift; [ $# -gt 0 ] && shift
  for i in ${*:-$A $B}; do
    docker exec $i crictl inspecti "$name" >/dev/null 2>&1 && continue
    docker image inspect "$name" >/dev/null 2>&1 || docker pull -q "$name" >/dev/null 2>&1 || { docker pull -q "$from" >/dev/null; docker tag "$from" "$name"; }
    docker save "$name" | docker exec -i $i ctr -n k8s.io images import - >/dev/null
  done
}
say "images"
give registry.k8s.io/etcd:3.6.4-0 gcr.io/etcd-development/etcd:v3.6.4 $A
give registry.k8s.io/coredns/coredns:v1.12.1 coredns/coredns:1.12.1
for i in $(docker exec $A sh -c "grep -ho 'image: .*' /kind/manifests/*.yaml | sort -u | sed 's/image: //; s#^docker.io/##'") alpine:3.20 python:3.12-alpine redis:7-alpine; do give "$i"; done

say "control plane"
docker exec -i $A sh -c 'cat > /root/kubeadm.yaml' <<X
apiVersion: kubeadm.k8s.io/v1beta4
kind: InitConfiguration
bootstrapTokens: [{token: abcdef.0123456789abcdef, ttl: 2h0m0s}]
localAPIEndpoint: {advertiseAddress: 10.77.0.60}
nodeRegistration: {name: $A, criSocket: "unix:///run/containerd/containerd.sock"}
---
apiVersion: kubeadm.k8s.io/v1beta4
kind: ClusterConfiguration
kubernetesVersion: $V
networking: {podSubnet: 10.244.0.0/16, serviceSubnet: 10.96.0.0/16}
---
apiVersion: kubelet.config.k8s.io/v1beta1
kind: KubeletConfiguration
failCgroupV1: false
failSwapOn: false
imageGCHighThresholdPercent: 100
evictionHard: {nodefs.available: "0%", nodefs.inodesFree: "0%", imagefs.available: "0%"}
---
apiVersion: kubeproxy.config.k8s.io/v1alpha1
kind: KubeProxyConfiguration
conntrack: {maxPerCore: 0}
X
docker exec $A kubeadm init --config /root/kubeadm.yaml --ignore-preflight-errors=all --skip-token-print > "$OUT/kube-init.log" 2>&1 || { tail -20 "$OUT/kube-init.log"; exit 1; }
k() { docker exec -i -e KUBECONFIG=/etc/kubernetes/admin.conf $A kubectl "$@"; }
docker exec $A sh -c "sed 's|{{ .PodSubnet }}|10.244.0.0/16|' /kind/manifests/default-cni.yaml" | k apply -f - >/dev/null
docker exec $A cat /kind/manifests/default-storage.yaml | k apply -f - >/dev/null
k taint nodes --all node-role.kubernetes.io/control-plane- >/dev/null

say "worker"
HASH=$(docker exec $A sh -c "openssl x509 -pubkey -in /etc/kubernetes/pki/ca.crt | openssl pkey -pubin -outform der 2>/dev/null | sha256sum | cut -d' ' -f1")
docker exec $B kubeadm join 10.77.0.60:6443 --token abcdef.0123456789abcdef --discovery-token-ca-cert-hash "sha256:$HASH" --ignore-preflight-errors=all > "$OUT/kube-join.log" 2>&1 || { tail -20 "$OUT/kube-join.log"; exit 1; }
wait_for 90 k wait --for=condition=Ready nodes --all --timeout=2s

say "people and workloads"
for i in $A $B; do docker exec $i sh /xsshd/fixture.sh > "$OUT/fixture-$i.log" 2>&1; done
# Somebody with a key to the cluster of their own
docker exec $A sh -c 'useradd -m -s /bin/bash dev; mkdir -p /home/dev/.ssh /home/dev/.kube; cp /xsshd/authorized /home/dev/.ssh/authorized_keys; cp /etc/kubernetes/admin.conf /home/dev/.kube/config; chown -R dev /home/dev; chmod 700 /home/dev/.ssh'
k apply -f - < shop.yaml >/dev/null
k -n shop wait --for=condition=Ready pod -l app=web --timeout=90s >/dev/null; k -n shop wait --for=condition=Ready pod -l app=cache --timeout=90s >/dev/null
say "ready"; k get nodes -o wide | cut -c1-100
