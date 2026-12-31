# server-xray: a read-only look at one thing. Sent over stdin, never written to disk.
LC_ALL=C; export LC_ALL
# sudo on some systems leaves out the places where crictl, k3s and nerdctl live.
PATH="$PATH:/usr/sbin:/sbin:/usr/local/bin:/usr/local/sbin:/snap/bin"; export PATH
# Old BusyBox wants "timeout -t 5"
if timeout -k 1 1 true >/dev/null 2>&1; then LIM="timeout -k 1"; elif timeout 1 true >/dev/null 2>&1; then LIM=timeout
elif timeout -t 1 true >/dev/null 2>&1; then LIM="timeout -t"; else LIM=""; fi
# limit SECONDS COMMAND. Behind a pipe nobody sees how a command ended, so the end of its time is said in a line of its own, past the pipe.
exec 3>&1
limit() {
  LS=$1; shift; ${LIM:+$LIM $LS} "$@" 3>&-; LS=$?
  case $LS in 124|137|143) printf '\n@@%s slow\n' "$N" >&3;; esac
  return $LS
}
T="limit 5"; L="limit 15"; if command -v ionice >/dev/null 2>&1; then L="$L ionice -c3"; fi
has() { command -v "$1" >/dev/null 2>&1; }
# N is a random word chosen for this one request, so file contents cannot fake a section.
b() { printf '\n@@%s %s\n' "$N" "$1"; }
e() { printf '\n@@%s end %s %s\n' "$N" "$1" "$2"; }
r() { n=$1; shift; b "$n"; if has "$1"; then $T "$@" 2>&1; e "$n" $?; else e "$n" 127; fi; }
# Of what ss says about single connections only the first 800 KB travel, followed by how many there are in each state.
crowd() { awk '/^[^ \t]/ && NR > 1 { c[$1]++ } (n += length($0) + 1) < 800000; END { for (k in c) print "total", k, c[k] }'; }
# Asked by root, rpm leaves lock files next to its database. Asked by nobody, it only reads.
ask_rpm() { if [ "$(id -u)" != 0 ]; then $T rpm "$@"; elif has setpriv; then $T setpriv --reuid=65534 --regid=65534 --clear-groups rpm "$@"; fi; }
# Files of a container are read through /proc/PID/root. A link inside it that starts with "/"
# must be followed from the container's own root, or the host's file would be shown instead.
inside() {
  case "$1" in /proc/[0-9]*/root/*) ;; *) printf '%s' "$1"; return;; esac
  q=${1#/proc/}; top=/proc/${q%%/*}/root; rest=${1#"$top"/}; cur=$top; i=0
  while [ -n "$rest" ] && [ $i -lt 60 ]; do
    i=$((i + 1)); p=${rest%%/*}; case "$rest" in */*) rest=${rest#*/};; *) rest="";; esac
    if [ -L "$cur/$p" ]; then
      t=$(readlink -- "$cur/$p")
      case "$t" in /*) cur=$top; rest="${t#/}${rest:+/$rest}"; continue;; esac
    fi
    [ -n "$p" ] && cur="$cur/$p"
  done
  printf '%s' "$cur"
}
# near on|below|any: "type source address place" of the shares that "$A" lies on, of those somewhere below it, or of all
near() {
  printf '%s\n' "$NET" | while read -r t s a m; do
    p=$top$(plain "$m")
    case $1 in on) case "$HERE" in "$p"/*) ;; *) continue;; esac;; below) case "$p" in "$HERE"*) ;; *) continue;; esac;; esac
    printf '%s\n' "$t $s $a $p"
  done
}
# The same, but only those that give no answer
dead() { near "$1" | { while read -r t s a p; do { answers "$t" "$p" || printf '%s\n' "$t $s $a $p"; } & done; wait; }; }
# guard [below|any]: before anything goes near "$A". On a share that does not answer there is nothing to read, so the script ends here, and says
# who else waits for it. The others asked for are left in DEAD.
guard() {
  DEAD=""; ASK="${LIM:+$LIM 3}"; HERE=${A%/}/; top=""; tab=/proc/mounts
  case "$A" in /proc/[0-9]*/root|/proc/[0-9]*/root/*) top=${A#/proc/}; top=/proc/${top%%/*}; tab=$top/mounts; top=$top/root;; esac
  NET=$(mounted net "$tab" | head -n 200); [ -n "$NET" ] && [ -n "$ASK" ] || return 0
  OLD=$(case "$NET" in (*fuse*) waiting;; esac)
  HUNG=$(dead on); WHY=""
  if [ -z "$HUNG" ] && answers fuse "$A"; then
    # It does answer. Not every answer is a good one: "Stale file handle", "Transport endpoint is not connected"...
    WHY=$($ASK stat -f -c xray -- "$A" 2>&1 3>&-); case "$WHY" in xray|*"No such file"*|*"Not a directory"*|*"ermission denied"*|*"not permitted"*) WHY="";; *) HUNG=$(near on);; esac
    [ -n "$WHY" ] || { [ -z "${1:-}" ] || { DEAD=$(dead "$1"); b dead; printf '%s\n' "$DEAD"; e dead 0; }; return 0; }
  fi
  b hung; printf '%s\n' "$HUNG"; e hung 0
  b why; printf '%s\n' "$WHY"; e why 0
  # What a process waits for is only told to root. What was asked just now ends by itself; what an earlier visit asked is shown with the others.
  b ps; [ -n "$WHY" ] || pl sid pid stat user wchan args | awk -v old="${OLD:+1}" '$6 !~ /^\[/ && $5 !~ /clone|fork/ && ($3 ~ /^D/ || $5 ~ /request_wait|nfs|rpc|cifs|smb|ceph/) && (old || !/ -c xray -- /)' | head -n 300; e ps 0
  exit 0
}
# Everything this script starts shares its session id, so it can leave itself out of the process lists.
read -r X < /proc/$$/stat; X=${X##*) }; X=${X#* * * }; ME=${X%% *}
# The last word of every script, however it ends. Without it the answer is known to be cut.
trap 'Z=$?; b "done"; e "done" $Z' 0
b who; id -u; date '+%s %z'; echo "$ME"; e who 0
