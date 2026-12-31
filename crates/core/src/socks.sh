# Where ss is missing (Alpine, small images) the kernel's own tables say the same, and /proc/PID/fd says whose socket it is.
# socks TEST [PID [LINES]]: the sockets that pass an awk test, where t is the table, $2 this side, $3 the other one, $4 the state and own[$10] who has
# it. Those that wait for visitors are all sent; of the others only so many lines travel, and every state is counted.
socks() {
  b sock
  { $T grep -H . /proc/${2:-[0-9]*}/comm; $T ls -l /proc/${2:-[0-9]*}/fd /dev/null
    for t in tcp tcp6 udp udp6; do echo "@$t"; $T cat /proc/net/$t; done; } 2>/dev/null | awk -v most="${3:-8000}" '
    /^@/ { t = substr($0, 2); next }
    t == "" {
      if (/^\/proc\/[0-9]+\/(comm|fd):/) { split($0, a, "/"); p = a[3]; if (a[4] ~ /^comm/) name[p] = substr($0, index($0, ":") + 1) }
      else if ($NF ~ /^socket:/) { i = substr($NF, 9, length($NF) - 9); own[i] = own[i] ",(\"" name[p] "\",pid=" p ",fd=" $(NF - 2) ")" }
      next
    }
    $1 == "sl" { print "@" t; next }
    ('"$1"') { c[$4]++; if ($4 ~ /0A|07/ || n++ < most) print t, $4, $5, $2, $3, own[$10] == "" ? "" : "users:(" substr(own[$10], 2) ")" }
    END { for (k in c) print "total", k, c[k] }'
  e sock 0
}
