b rel; cat /etc/os-release; echo "kernel=$(uname -r)"; echo "arch=$(uname -m)"; echo "machine=$(cat /sys/class/dmi/id/sys_vendor /sys/class/dmi/id/product_name 2>/dev/null | tr '\n' ' ')"; echo "uptime=$(cat /proc/uptime)"; echo "now=$(date '+%s %z')"; [ -e /var/run/reboot-required ] && echo reboot=1; echo "taint=$(cat /proc/sys/kernel/tainted)"; echo "virt=$(systemd-detect-virt 2>/dev/null)"; e rel 0
r clock timedatectl show
# Where there is no utmp any more, who has nothing to read, and logind knows.
b now; W=$(who 2>/dev/null); if [ -n "$W" ]; then printf '%s\n' "$W"; elif has loginctl; then $T loginctl list-sessions --no-legend --no-pager 2>/dev/null | awk '$6 ~ /^user/ { print $3 }'; fi; e now 0
b last; W=$(if has last; then $T last -F -w -i -n 60 2>/dev/null || $T last -w -i -n 60 2>/dev/null; fi); printf '%s\n' "$W"; e last 0
if ! printf '%s\n' "$W" | grep -v -e '^reboot ' -e '^wtmp' -e '^$' | grep -q .; then
  b came; if has journalctl; then came 150; e came 0; else e came 127; fi
  b boots; if has journalctl; then $T journalctl -q --no-pager --list-boots -o json 2>/dev/null; fi; e boots 0
fi
# Nobody refused is good news only from a log that saw somebody come in: this visit, if nothing else.
b failed; if has journalctl; then
  W=$($T journalctl -q --no-pager -o short-iso --since -24h $SSHD 2>/dev/null | grep -E 'Failed|Invalid user|authenticating user' | tail -n 400); printf '%s\n' "$W"
  [ -n "$W" ] || $T journalctl -q --no-pager -r -n 5000 $SSHD 2>/dev/null | grep -q ': Accepted ' || echo silent
  e failed 0; else e failed 127; fi
b sudo; if has journalctl; then $T journalctl --no-pager -o short-iso --since -7d -t sudo 2>/dev/null | grep COMMAND= | tail -n 100; e sudo 0; else e sudo 127; fi
b users; cat /etc/passwd; e users 0
b groups; head -c 300000 /etc/group; e groups 0
b nss; grep "^group:" /etc/nsswitch.conf 2>/dev/null; e nss 0
if has sudo || [ -e /etc/sudoers ]; then
  b sudoers; F=; for f in /etc/sudoers-rs /etc/sudoers /usr/etc/sudoers; do [ -z "$F" ] && [ -e "$f" ] && F=$f; done
  for f in $F /usr/etc/sudoers.d/* /etc/sudoers.d/*; do [ -f "$f" ] || continue; if [ -r "$f" ]; then grep -H -v -E '^[[:space:]]*(#[^0-9]|#?$)' "$f"; else echo "?$f"; fi; done 2>/dev/null
  [ -d /etc/sudoers.d ] && [ ! -r /etc/sudoers.d ] && echo "?/etc/sudoers.d"; e sudoers 0
fi
b keys; key_files | while read -r f; do [ -r "$f" ] && echo "$(grep -c -v -E '^(#|$)' "$f") $f"; done; e keys 0
r timers systemctl list-timers --all --no-pager --no-legend
b cron; for f in /etc/crontab /etc/cron.d/* /var/spool/cron/crontabs/* /var/spool/cron/*; do [ -f "$f" ] && [ -r "$f" ] && grep -H -v -E '^[[:space:]]*(#|$)|^[A-Z_]+=' "$f"; done 2>/dev/null; e cron 0
b etc; $T find /etc -xdev -type f -mtime -14 -printf '%T@|%u|%s|%p\0' 2>/dev/null | head -c 200000; e etc 0
b pkgs; if [ -r /var/log/dpkg.log ]; then grep -hE ' (install|upgrade|remove) ' /var/log/dpkg.log.1 /var/log/dpkg.log 2>/dev/null | tail -n 200; elif has rpm; then ask_rpm -qa --last 2>/dev/null | head -n 100; fi; e pkgs 0
b updates; cat /var/lib/update-notifier/updates-available 2>/dev/null; e updates 0
r failedunits systemctl list-units --failed --no-legend --plain --no-pager
r kernel journalctl -k -p warning --no-pager -o short-iso -n 200
b mods; cut -d' ' -f1,2,3 /proc/modules; e mods 0
