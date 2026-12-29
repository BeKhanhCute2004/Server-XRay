#!/bin/bash
# Two people log in from the office and do ordinary work, so there are real sessions and sudo lines to find.
go() { ip netns exec office-gw ssh -tt -i /srv/vm/key -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR "$1@10.20.0.11" "$2" > /dev/null 2>&1 < /dev/null; }
go linh 'docker ps; docker logs --tail 20 image-resizer; exit'
go deploy 'df -h /data; sudo du -xsh /data/backup; sudo journalctl -u backup-nightly -n 20 --no-pager; exit'
go deploy 'sudo ufw status numbered; sudo ss -tlnp; sudo systemctl status redis-server --no-pager; exit'
go deploy 'sudo nginx -t; sudo systemctl reload nginx; exit'
