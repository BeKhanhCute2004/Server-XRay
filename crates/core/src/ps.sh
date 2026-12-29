# One line per process with the columns asked for: pl pid user args. The ps of BusyBox (Alpine)
# knows too few columns, so there the same lines are put together from /proc.
pl() {
  o=""; k=0; at=0; id=0
  for c in "$@"; do k=$((k + 1)); case $c in user|wchan) o="$o -o $c:32=";; cgroup) at=$k;; pid) id=$k; o="$o -o pid=";; *) o="$o -o $c=";; esac; done
  if ps -o user:32= -p $$ >/dev/null 2>&1; then
    if [ $at = 0 ]; then $T ps -e $o 2>&1; return; fi
    # ps cuts long control groups short, so that column is filled in from /proc: the longest path says the most.
    { grep -HE ':(name=systemd|pids|memory|):' /proc/[0-9]*/cgroup 2>/dev/null; echo @; $T ps -e $o 2>&1; } | awk -v n=$at -v p=$id '
      !go {
        if ($0 == "@") { go = 1; next }
        i = index($0, ":"); split(substr($0, 1, i), a, "/"); s = substr($0, i + 1); sub(/^[0-9]+:[^:]*:/, "", s); sub(/ \(deleted\)$/, "", s); gsub(/ /, "_", s)
        if (length(g[a[3]]) < length(s)) g[a[3]] = s
        next
      }
      {
        r = $0; h = ""; id = $p
        for (j = 1; j < n; j++) { sub(/^[ \t]+/, "", r); k = index(r, " "); h = h substr(r, 1, k); r = substr(r, k + 1) }
        sub(/^[ \t]+/, "", r); print h (g[id] == "" ? "-" : g[id]) " " r
      }'
    return
  fi
  { sed 's/^\([^:]*\):[^:]*:\([0-9]*\):.*/U \2 \1/' /etc/passwd; sed 's/^/T /' /proc/uptime; cat /proc/[0-9]*/stat
    grep -H '^Uid:' /proc/[0-9]*/status; grep -H : /proc/[0-9]*/cgroup; grep -aH . /proc/[0-9]*/cmdline | tr '\0' ' '; } 2>/dev/null |
  awk -v want="$*" -v hz="$(getconf CLK_TCK 2>/dev/null || echo 100)" -v kb="$(($(getconf PAGESIZE 2>/dev/null || echo 4096) / 1024))" '
    $1 == "U" && NF == 3 { name[$2] = $3; next }
    $1 == "T" && NF == 3 { up = $2; next }
    /^\/proc\// {
      i = index($0, ":"); split(substr($0, 1, i), p, "/"); v = substr($0, i + 1); id = p[3]
      if (p[4] == "status:") { split(v, u, /[ \t]+/); uid[id] = u[3] }
      else if (p[4] == "cgroup:") {
        rc = v ~ /^[0-9]+:name=openrc:\/./; sub(/^[0-9]+:[^:]*:/, "", v); gsub(/ /, "_", v)
        # OpenRC calls the group of a service "openrc.NAME"; said here the way systemd would.
        if (match(v, /\/openrc\.[^\/]+/)) v = substr(v, 1, RSTART) substr(v, RSTART + 8, RLENGTH - 8) ".service"; else if (rc) v = v ".service"
        if (length(cg[id]) < length(v)) cg[id] = v
      }
      else if (!(id in args)) args[id] = v
      next
    }
    /^[0-9]+ \(/ {
      id = $1; s = $0; sub(/^.*\) /, "", s); split(s, x, " "); ids[++k] = id
      comm[id] = substr($0, length(id) + 3, length($0) - length(id) - length(s) - 4)
      st[id] = x[1]; pp[id] = x[2]; ss[id] = x[4]; tk[id] = x[12] + x[13]; ni[id] = x[17]; nl[id] = x[18]; at[id] = x[20]; mem[id] = x[22]
    }
    END {
      n = split(want, w, " ")
      for (i = 1; i <= k; i++) {
        id = ids[i]; line = ""; age = up - at[id] / hz
        for (j = 1; j <= n; j++) {
          c = w[j]; v = "-"
          if (c == "pid") v = id; else if (c == "ppid") v = pp[id]; else if (c == "sid") v = ss[id]
          else if (c == "user") v = (uid[id] in name) ? name[uid[id]] : uid[id] ""
          else if (c == "stat") v = st[id]; else if (c == "ni") v = ni[id]; else if (c == "nlwp") v = nl[id]
          else if (c == "rss") v = mem[id] * kb; else if (c == "cgroup" && cg[id] != "") v = cg[id]
          else if (c == "pcpu") v = sprintf("%.1f", age < 0.1 ? 0 : tk[id] / hz / age * 100)
          else if (c == "args") v = args[id] == "" ? "[" comm[id] "]" : args[id]
          line = line (j == 1 ? "" : " ") (v == "" ? "?" : v)
        }
        print line
      }
    }'
}
