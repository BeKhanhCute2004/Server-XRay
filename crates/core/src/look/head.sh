# server-xray: a read-only look at one thing. Sent over stdin, never written to disk.
LC_ALL=C; export LC_ALL
PATH="$PATH:/usr/sbin:/sbin"; export PATH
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
# Everything this script starts shares its session id, so it can leave itself out of the process lists.
read -r X < /proc/$$/stat; X=${X##*) }; X=${X#* * * }; ME=${X%% *}
b who; id -u; date '+%s %z'; echo "$ME"; e who 0
