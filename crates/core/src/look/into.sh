# Which container of a pod runs right now, and who can open it. A is NAMESPACE/POD/CONTAINER.
X=${A#*/}; cri; b cri; echo "$CRI"; e cri 0
b id; [ -z "$CRI" ] || $T $CRI ps -q --state Running --label "io.kubernetes.pod.namespace=${A%%/*}" --label "io.kubernetes.pod.name=${X%%/*}" \
  --label "io.kubernetes.container.name=${X#*/}" 2>/dev/null; e id 0
