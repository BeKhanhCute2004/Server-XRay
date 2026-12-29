# server-xray: a read-only look at one thing. Sent over stdin, never written to disk.
LC_ALL=C; export LC_ALL
PATH="$PATH:/usr/sbin:/sbin"; export PATH
if command -v timeout >/dev/null 2>&1; then T="timeout 5"; L="timeout 15"; else T=""; L=""; fi
if command -v ionice >/dev/null 2>&1; then L="ionice -c3 $L"; fi
has() { command -v "$1" >/dev/null 2>&1; }
# N is a random word chosen for this one request, so file contents cannot fake a section.
b() { printf '\n@@%s %s\n' "$N" "$1"; }
e() { printf '\n@@%s end %s %s\n' "$N" "$1" "$2"; }
r() { n=$1; shift; b "$n"; if has "$1"; then $T "$@" 2>&1; e "$n" $?; else e "$n" 127; fi; }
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
