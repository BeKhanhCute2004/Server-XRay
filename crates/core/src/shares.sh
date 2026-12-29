# Shares over the network. Whoever touches one whose server has died waits for ever: df, ls, find, even a plain test of the shell. So the mount
# table says where they are, and nobody goes near one before it has answered.

# mounted net|local [TABLE]: "type source address place" of each, with spaces still written as \040
mounted() {
  awk -v want="$1" '{
    net = $3 ~ /^(nfs4?|cifs|smb3|smbfs|ncpfs|ceph|lustre|afs|auristorfs|coda|beegfs|beegfs_nodev|gpfs|orangefs)$/ || $3 ~ /^fuse(\.|$)/ &&
      $3 !~ /^fuse\.(lxcfs|mergerfs|gocryptfs|encfs|cryfs|bindfs|unionfs|unionfs-fuse|ntfs|ntfs-3g|exfat|snapfuse|squashfuse|fuse-overlayfs|gvfsd-fuse|portal|vmware-vmblock)$/
    a = "-"; if (match($4, /(^|,)addr=[^,]*/)) { a = substr($4, RSTART, RLENGTH); sub(/^,?addr=/, "", a) }
    if (want == "net" ? net : !net && ($1 ~ /^\/dev\// || $2 == "/")) print $3, $1, a, $2
  }' "${2:-/proc/mounts}" 2>/dev/null
}
# "/mnt/a\040b" the way it really is written
plain() { case "$1" in *\\*) printf "$(printf '%s' "$1" | sed 's/%/%%/g')";; *) printf '%s' "$1";; esac; }

# answers TYPE PATH: fails when nothing comes back in time. What a FUSE program has already taken cannot be ended, not even by kill -9, so there
# the one who asks may stay behind until the share comes back or is unmounted. It holds nothing open, and nobody asks again while it still waits.
answers() {
  case "$OLD" in *"-c xray -- $2 "*) return 1;; esac
  case "$1" in fuse*) $ASK sh -c 'stat -f -c xray -- "$0" & wait $!' "$2";; *) $ASK stat -f -c xray -- "$2";; esac < /dev/null >/dev/null 2>&1 3>&-
  case $? in 124|137|143) return 1;; esac
}
# Those that wait for two seconds or more, left behind by an earlier visit. What a scan or a look asks at this very moment is not one of them.
waiting() {
  HZ=$(getconf CLK_TCK 2>/dev/null || echo 100); read -r now x < /proc/uptime
  $ASK grep -lsF xray /proc/[0-9]*/cmdline 3>&- | while read -r f; do
    read -r x < "${f%cmdline}stat" && set -- ${x##*) } && [ $((${now%.*}${now#*.} - ${20} * 100 / HZ)) -ge 200 ] && { tr '\0' ' ' < "$f"; echo; }
  done 2>/dev/null
}

# What df says about blocks or inodes, without the shares. BusyBox has no -l, so as soon as there is a share every other file system is asked by name.
local_df() {
  if df -Pl / >/dev/null 2>&1; then
    X=$(mounted net | awk '$1 ~ /^fuse/ && !s[$1]++ { printf " -x %s", $1 }')
    if [ "$1" = inodes ]; then $T df -Pil $X; else $T df -PTkl $X; fi
  elif [ -z "$(mounted net | head -n 1)" ]; then if [ "$1" = inodes ]; then $T df -Pi; else $T df -PTk; fi
  else
    echo "By name:"
    mounted local | awk '!s[$2]++' | head -n 200 | while read -r t s a m; do
      p=$(plain "$m"); O=$($T stat -f -c '%S %b %f %a %c %d' -- "$p" 2>/dev/null) || continue
      printf '%s\n' "$O $1 $s $t $p" | awk '{
        p = $0; for (i = 0; i < 9; i++) sub(/^[^ ]+ /, "", p)
        u = $2 - $3; if ($7 == "inodes") { if ($5 != 0) printf "%s %d %d %d %d%% %s\n", $8, $5, $5 - $6, $6, ($5 - $6) * 100 / $5 + 0.999, p }
        else if ($2 != 0) printf "%s %s %.0f %.0f %.0f %d%% %s\n", $8, $9, $2 * $1 / 1024, u * $1 / 1024, $4 * $1 / 1024, u + $4 ? u * 100 / (u + $4) + 0.999 : 0, p
      }'
    done
  fi
}
# The authorized_keys of everybody. Homes on a share are left alone, for one that does not answer would hold up all the rest.
key_files() {
  for h in root home; do
    grep -qE " /$h[^ ]* (nfs|cifs|smb|fuse|autofs|ceph|afs|gluster)" /proc/mounts || case $h in root) echo /root/.ssh/authorized_keys;; *) ls -d /home/*/.ssh/authorized_keys 2>/dev/null;; esac
  done
}
