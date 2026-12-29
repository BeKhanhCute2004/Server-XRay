b rel; cat /etc/os-release; echo "kernel=$(uname -r)"; echo "arch=$(uname -m)"; echo "machine=$(cat /sys/class/dmi/id/sys_vendor /sys/class/dmi/id/product_name 2>/dev/null | tr '\n' ' ')"; echo "uptime=$(cat /proc/uptime)"; echo "now=$(date '+%s %z')"; [ -e /var/run/reboot-required ] && echo reboot=1; echo "taint=$(cat /proc/sys/kernel/tainted)"; echo "virt=$(systemd-detect-virt 2>/dev/null)"; e rel 0
r clock timedatectl show
b now; if has who; then who; fi; e now 0
b last; if has last; then $T last -F -w -i -n 60 2>/dev/null || $T last -w -i -n 60 2>/dev/null; fi; e last 0
b failed; if has journalctl; then $T journalctl --no-pager -o short-iso --since -24h -t sshd 2>/dev/null | grep -E 'Failed|Invalid user|authenticating user' | tail -n 400; e failed 0; else e failed 127; fi
b sudo; if has journalctl; then $T journalctl --no-pager -o short-iso --since -7d -t sudo 2>/dev/null | grep COMMAND= | tail -n 100; e sudo 0; else e sudo 127; fi
b users; cat /etc/passwd; e users 0
b groups; grep -E '^(sudo|wheel|admin|docker|root):' /etc/group; e groups 0
b keys; for f in /root/.ssh/authorized_keys /home/*/.ssh/authorized_keys; do [ -r "$f" ] && echo "$(grep -c -v -E '^(#|$)' "$f") $f"; done; e keys 0
r timers systemctl list-timers --all --no-pager --no-legend
b cron; for f in /etc/crontab /etc/cron.d/* /var/spool/cron/crontabs/* /var/spool/cron/*; do [ -f "$f" ] && [ -r "$f" ] && grep -H -v -E '^[[:space:]]*(#|$)|^[A-Z_]+=' "$f"; done 2>/dev/null; e cron 0
b etc; $T find /etc -xdev -type f -mtime -14 -printf '%T@|%u|%s|%p\0' 2>/dev/null | head -c 200000; e etc 0
b pkgs; if [ -r /var/log/dpkg.log ]; then grep -hE ' (install|upgrade|remove) ' /var/log/dpkg.log.1 /var/log/dpkg.log 2>/dev/null | tail -n 200; elif has rpm; then ask_rpm -qa --last 2>/dev/null | head -n 100; fi; e pkgs 0
b updates; cat /var/lib/update-notifier/updates-available 2>/dev/null; e updates 0
r failedunits systemctl list-units --failed --no-legend --plain --no-pager
r kernel journalctl -k -p warning --no-pager -o short-iso -n 200
b mods; cut -d' ' -f1,2,3 /proc/modules; e mods 0
