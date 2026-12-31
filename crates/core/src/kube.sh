# Kubernetes. Which command asks the container runtime, and where that listens. Only root may ask, so for anybody else CRI stays empty.
cri() {
  CRI=""; S=""; [ "$(id -u)" = 0 ] || return 1
  for s in /run/k3s/containerd/containerd.sock /run/crio/crio.sock /run/cri-dockerd.sock /run/k0s/containerd.sock \
    /var/snap/microk8s/common/run/containerd.sock /run/containerd/containerd.sock; do if [ -S $s ]; then S=$s; break; fi; done
  [ -n "$S" ] || return 1
  if has crictl; then CRI=crictl; else for c in /var/lib/rancher/rke2/bin/crictl /home/kubernetes/bin/crictl; do if [ -x $c ]; then CRI=$c; break; fi; done; fi
  case "$CRI$S" in /run/k3s/*) if has k3s; then CRI="k3s crictl"; fi;; esac
  [ -n "$CRI" ] || return 1
  # Told nothing, it tries one address after the other and waits at each.
  [ -e /etc/crictl.yaml ] || CRI="$CRI -r unix://$S"
}
# boxes ps -a|pods: ps|ID|STATE|CREATED|ATTEMPT|POD ID|NAMESPACE|POD|NAME|IMAGE of each, out of an answer that is ten times as long
boxes() {
  $T $CRI "$@" -o json 2>/dev/null | awk -F '"' -v k="$1" '
    function out() { if (id != "") print k "|" id "|" st "|" at "|" n "|" box "|" ns "|" pod "|" name "|" img; id = st = at = n = box = ns = pod = name = img = "" }
    { v = $4; if (v == "") { v = $3; gsub(/[^0-9]/, "", v) } }
    /^      "id"/ { out(); id = v }
    /^      "state"/ { st = v }
    /^      "createdAt"/ { at = substr(v, 1, 10) }
    /^      "podSandboxId"/ { box = v }
    /^      "imageRef"/ { img = v }
    /^        "attempt"/ && n == "" { n = v }
    /^        "name"/ && name == "" { name = v }
    /^        "io.kubernetes.pod.namespace"/ { ns = v }
    /^        "io.kubernetes.pod.name"/ { pod = v }
    END { out() }'
}
# ended ID...: end|ID|EXIT CODE|REASON|WHEN of containers that have stopped
ended() {
  $T $CRI inspect -o json "$@" 2>/dev/null | awk -F '"' '
    { match($0, /^ */) }
    !on && $2 == "status" && /\{ *$/ { on = RLENGTH + 2; id = code = why = at = ""; next }
    on && RLENGTH == on { if ($2 == "id") id = $4; if ($2 == "finishedAt") at = $4; if ($2 == "reason") why = $4; if ($2 == "exitCode") { code = $3; gsub(/[^0-9]/, "", code) } }
    on && RLENGTH < on { on = 0; print "end|" id "|" code "|" why "|" at }'
}
# What kube-proxy has told the kernel. KIND|NAME|ADDRESS|PROTOCOL|PORT|PODS, where the kind is s for an address of the cluster, x for one with
# nobody behind it, n for a port that every node opens, h for a port that one pod asked for on its node.
ways() {
  [ "$(id -u)" = 0 ] || return 0
  for c in iptables-save iptables-legacy-save iptables-nft-save /var/lib/rancher/k3s/data/current/bin/aux/iptables-save; do
    has $c || continue
    O=$($T $c -t nat 2>/dev/null | grep -E '^-A (KUBE-|CNI-DN-)')
    case "$O" in *KUBE-SERVICES*) break;; esac
  done
  case "$O" in *KUBE-SERVICES*)
    { printf '%s\n' "$O"; $T $c -t filter 2>/dev/null | grep 'has no endpoints'; } | awk '
      function opt(k,  i) { for (i = 3; i < NF; i++) if ($i == k) return $(i + 1); return "" }
      function quoted() { return match($0, /--comment "[^"]*"/) ? substr($0, RSTART + 11, RLENGTH - 12) : opt("--comment") }
      function tell(kind, name, at) { m++; line[m] = kind "|" name "|" at "|" opt("-p") "|" opt("--dport"); way[m] = $NF }
      $2 ~ /^KUBE-SEP-/ && /--to-destination/ { end[$2] = opt("--to-destination"); next }
      $2 ~ /^CNI-DN-/ && /--to-destination/ { print "h||" opt("-d") "|" opt("-p") "|" opt("--dport") "|" opt("--to-destination"); next }
      $2 ~ /^KUBE-SVC-/ && $NF ~ /^KUBE-SEP-/ { to[$2] = to[$2] " " $NF; next }
      $2 ~ /^KUBE-(EXT|SVL)-/ && $NF ~ /^KUBE-SVC-/ { via[$2] = $NF; next }
      /has no endpoints/ { n = quoted(); sub(/ has no endpoints.*/, "", n); print "x|" n "|" opt("-d") "|" opt("-p") "|" opt("--dport") "|"; next }
      $2 == "KUBE-SERVICES" && $NF ~ /^KUBE-(SVC|EXT)-/ { n = quoted(); sub(/ (cluster|external|loadbalancer) IP.*/, "", n); tell("s", n, opt("-d")); next }
      $2 == "KUBE-NODEPORTS" && $NF ~ /^KUBE-(SVC|EXT)-/ && !/ -d 127/ { tell("n", quoted(), ""); next }
      END { for (i = 1; i <= m && i < 3000; i++) { w = way[i]; if (w in via) w = via[w]; k = split(to[w], a, " "); o = ""; for (j = 1; j <= k && j < 200; j++) o = o (j == 1 ? "" : " ") end[a[j]]; print line[i] "|" o } }';;
  *) if has nft; then $T nft list table ip kube-proxy 2>/dev/null | awk '
      # chain service-HASH-NAMESPACE/NAME/PROTOCOL/PORT and endpoint-HASH-NAMESPACE/NAME/PROTOCOL/PORT__ADDRESS/PORT
      function named(s,  a, k) { sub(/^[a-z]+-[A-Z0-9]+-/, "", s); sub(/__.*/, "", s); k = split(s, a, "/"); return a[1] "/" a[2] (a[4] == "" ? "" : ":" a[4]) }
      { gsub(/[,{}]/, " ") }
      $1 == "chain" { on = $2; next }
      $1 == "map" { map = $2; on = ""; next }
      on ~ /^service-/ { for (i = 1; i <= NF; i++) if ($i ~ /^endpoint-/) { e = $i; sub(/.*__/, "", e); sub(/\//, ":", e); to[on] = to[on] " " e } }
      on ~ /^external-/ { for (i = 1; i <= NF; i++) if ($i ~ /^service-/) via[on] = $i }
      map == "no-endpoint-services" && on == "" { for (i = 6; i < NF; i++) if ($i == "comment") { n = $(i + 1); gsub(/"/, "", n); print "x|" n "|" $(i - 5) "|" $(i - 3) "|" $(i - 1) "|" } }
      on == "" { for (i = 1; i <= NF; i++) if ($i == "goto") {
        if (map == "service-ips" && $(i - 2) ~ /^[0-9]+$/) { m++; line[m] = "s|" named($(i + 1)) "|" $(i - 6) "|" $(i - 4) "|" $(i - 2); way[m] = $(i + 1) }
        if (map == "service-nodeports" && $(i - 2) ~ /^[0-9]+$/) { m++; line[m] = "n|" named($(i + 1)) "||" $(i - 4) "|" $(i - 2); way[m] = $(i + 1) } } }
      END { for (i = 1; i <= m && i < 3000; i++) { w = way[i]; if (w in via) w = via[w]; sub(/^ /, "", to[w]); print (to[w] == "" ? "x" substr(line[i], 2) : line[i]) "|" to[w] } }'; fi;;
  esac
}
