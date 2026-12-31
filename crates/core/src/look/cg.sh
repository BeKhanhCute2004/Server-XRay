# room PID: how much its group uses and may use, in the words of the newer kind of control groups whichever kind there is
room() {
  C=$(sed -n 's/^0:://p' "/proc/$1/cgroup" 2>/dev/null); C="/sys/fs/cgroup$C"
  if [ -f "$C/memory.current" ]; then
    grep -H . "$C/memory.current" "$C/memory.max" "$C/memory.events" "$C/cpu.max" "$C/cpu.stat" "$C/pids.current" "$C/pids.max" 2>/dev/null; return
  fi
  C=/sys/fs/cgroup/memory$(sed -n 's/^[0-9]*:memory://p' "/proc/$1/cgroup" 2>/dev/null)
  [ -f "$C/memory.usage_in_bytes" ] || return 0
  echo "/memory.current:$(cat "$C/memory.usage_in_bytes")"
  # No limit is written as a number that no machine has.
  X=$(cat "$C/memory.limit_in_bytes"); [ ${#X} -gt 15 ] || echo "/memory.max:$X"
  sed -n 's/^oom_kill /&/p' "$C/memory.oom_control" 2>/dev/null | sed 's|^|/memory.events:|'
  C=$(sed -n 's/^[0-9]*:\([^:]*,\)*cpu\(,[^:]*\)*:\(.*\)/\3/p' "/proc/$1/cgroup" 2>/dev/null | head -n 1)
  for d in /sys/fs/cgroup/cpu,cpuacct /sys/fs/cgroup/cpu; do if [ -f "$d$C/cpu.stat" ]; then
    echo "/cpu.max:$(cat "$d$C/cpu.cfs_quota_us") $(cat "$d$C/cpu.cfs_period_us")"; sed 's|^|/cpu.stat:|' "$d$C/cpu.stat"; break; fi; done
}
