# The lsblk of BusyBox has no columns to choose, so there the same is read from /sys.
b blk; if lsblk -P -o NAME >/dev/null 2>&1; then $T lsblk -b -P -o NAME,TYPE,SIZE,FSTYPE,MOUNTPOINT,LABEL,MODEL,SERIAL,ROTA,TRAN,VENDOR,PKNAME "/dev/$A" 2>&1; e blk $?
else
  for d in "/sys/block/$A" "/sys/block/$A/$A"*; do [ -r "$d/size" ] || continue
    n=${d##*/}; t=part; [ "$n" = "$A" ] && t=disk
    m=$(awk -v d="/dev/$n" '$1 == d { print "FSTYPE=\"" $3 "\" MOUNTPOINT=\"" $2 "\""; exit }' /proc/mounts)
    echo "NAME=\"$n\" TYPE=\"$t\" SIZE=\"$(($(cat "$d/size") * 512))\" $m MODEL=\"$(cat "$d/device/model" 2>/dev/null)\" ROTA=\"$(cat "$d/queue/rotational" 2>/dev/null)\" PKNAME=\"$A\""
  done; e blk 0
fi
b queue; for f in scheduler nr_requests rotational logical_block_size read_ahead_kb write_cache; do echo "$f=$(cat "/sys/block/$A/queue/$f" 2>/dev/null)"; done; echo "inflight=$(cat "/sys/block/$A/inflight" 2>/dev/null)"; e queue 0
io() { grep -w "$A" /proc/diskstats; cat /proc/uptime; grep -H _bytes /proc/[0-9]*/io 2>/dev/null; }
b io1; io; e io1 0; sleep 1; b io2; io; e io2 0
b names; grep -H . /proc/[0-9]*/comm 2>/dev/null; e names 0
b df; local_df blocks; e df $?
b ro; awk '$4 ~ /(^|,)ro(,|$)/ { print $2 }' /proc/mounts; e ro 0
r pvs pvs --noheadings --separator '|' -o pv_name,vg_name,pv_size,pv_free --units g
r lvs lvs --noheadings --separator '|' -o lv_name,vg_name,lv_size,lv_attr --units g
b raid; cat /proc/mdstat 2>/dev/null; e raid 0
r smart smartctl -H -A "/dev/$A"
b kernel; if has journalctl; then $T journalctl -k --no-pager -o short-iso -n 3000 2>/dev/null | grep -wE -- "$A|EXT4-fs error|XFS.*error|I/O error" | tail -n 60; fi; e kernel 0
