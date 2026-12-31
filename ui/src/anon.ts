import { isShare, windows } from './names';
import type { Snapshot, XNode } from './types';

/** Programs everybody knows by name, so naming them gives nothing away. */
const KNOWN = new Set(`accounts-daemon acpid agetty amazon-ssm-agent apache2 atd auditd avahi-daemon bash bind9 caddy certbot chrony chronyd cloud-init code-server consul containerd containerd-shim-runc-v2 cri-dockerd cron crond crowdsec cups dbus dbus-broker dnsmasq docker docker-proxy dockerd dotnet elasticsearch envoy etcd exim4 fail2ban filebeat firewalld fluentd fluent-bit fwupd getty gitlab-runner gitea grafana grafana-server haproxy httpd influxdb irqbalance iscsid java jenkins k3s kafka keepalived kibana kubelet lighttpd logrotate logstash mariadb mariadbd memcached minio ModemManager mongod mongodb mosquitto multipathd mysql mysqld named netdata networkd-dispatcher NetworkManager nfs-server nginx node node_exporter nomad ntpd openvpn packagekit php-fpm pihole podman polkit polkitd portainer postfix postgres postgresql prometheus promtail proxysql puppet python python3 qemu-guest-agent rabbitmq rabbitmq-server redis redis-server registry rpcbind rsyslog rsyslogd salt-minion samba serial-getty sh smbd snapd snmpd squid ssh sshd supervisor supervisord systemd systemd-journald systemd-logind systemd-networkd systemd-resolved systemd-timesyncd systemd-udevd systemd-machined telegraf thermald tomcat traefik tuned udisks2 ufw unattended-upgrades unbound uwsgi vault vector vsftpd wazuh-agent wpa_supplicant xinetd zabbix-agent zabbix_agentd zookeeper`.split(/\s+/));
/** The same for Windows, where upper and lower case are one */
const KNOWN_THERE = new Set(`acronis_agent anydesk backupexec balloonservice certsrv chrome cloudbase-init cmd conhost csfalconservice csrss ctfmon dfsrs dfssvc dhcpserver dllhost dns dwm ec2launch edgeupdate esensor explorer fdhost fdlauncher filezilla firefox fontdrvhost gceagent git googleosconfigagent iexplore inetinfo inetmgr ismserv javaw logonui lsass memurai metricbeat microsoftedgeupdate mongod mpdefendercoreservice mqsvc msbuild msdtc msedge msiexec msmdsrv msmpeng mssqlserver mstsc mysqld nisrv nissrv notepad nscp nssm nsclient++ ntds php-cgi pg_ctl powershell pwsh qemu-ga rdpclip registry reportingservicesservice runtimebroker searchindexer sentinelagent services sihost smss sqlagent sqlbrowser sqlserveragent sqlservr sqlwriter spoolsv ssh-agent ssm-agent-worker svchost taskhostw teamviewer_service tiworker tomcat8 tomcat9 tomcat10 trustedinstaller vds veeamagent veeamdeploymentsvc vgauthservice vm3dservice vmcompute vmms vmtoolsd vmwp w3wp waappagent wasecagentprov windows_exporter windowsazureguestagent winlogbeat wininit winlogon wmiadap wmiprvse zabbix_agent2`.split(/\s+/));
/** Folders that every machine has. The others in the path of an own program may name a customer or a project. */
const PLAIN = new Set(`bin|sbin|usr|opt|srv|var|lib|lib64|libexec|home|local|share|etc|tmp|www|html|run|app|apps|snap|current|releases|src|dist|build|node_modules|root|mnt|data|log|logs|conf|config|proc|dev|program files|program files (x86)|programdata|common files|windows|system32|syswow64|inetpub|wwwroot|users|appdata|roaming|locallow|temp|programs|dotnet|java|nodejs|public|default|bin64|x64|x86`.split('|'));
/** Accounts that come with the system or with well-known software. */
const SYSTEM = new Set(`root daemon bin sys adm nobody nogroup www-data www http nginx apache mysql postgres redis mongodb rabbitmq messagebus dbus syslog sshd polkitd chrony ntp systemd+ _apt avahi tss uuidd tcpdump landscape pollinate grafana prometheus jenkins git docker elasticsearch zabbix postfix memcache memcached haproxy lxd ubuntu debian ec2-user centos rocky almalinux admin`.split(/\s+/));
const SYSTEM_THERE = new Set('system|local service|network service|local system|localsystem|administrator|administrators|guest|defaultaccount|wdagutilityaccount|iusr|krbtgt|everyone|users|public|default|default user|all users|trustedinstaller|domain admins|domain users|enterprise admins|schema admins|mssqlserver|sqlserveragent|sqltelemetry|defaultapppool|nt authority|nt service|builtin|iis apppool|window manager|font driver host|workgroup'.split('|'));
/** Names of .NET such as "System.IO.IOException" only look like one. */
const DOMAIN = /(?<![\w@./-])(?!(?:Microsoft|System|ASP|ADO|VB)\.(?:NET|IO|AI)(?![\w-]))(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|net|org|vn|io|dev|app|cloud|local|internal|lan|corp|home|info|biz|me|ai|edu|gov|asia|eu|uk|us|de|fr|jp|kr|cn|sg|au|xyz|site|online|tech|shop|store|co)(?![\w-])/gi;
const V4 = /(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.]*\d)/g;
/** An address of a person; "getty@tty1.service" only looks like one. */
const MAIL = /[\w.+-]+@(?![\w.-]*\.(?:service|socket|timer|target|slice|scope|mount|path|device|swap)(?![\w-]))[\w-]+(?:\.[\w-]+)+/g;
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Makes a copy that can be shown to outsiders: machine names, people, addresses and domains get
 * invented names, the same one everywhere, so the relations stay readable.
 * `names` also hides programs that are not widely known. `text` does the same to any other text.
 */
export function masker(s: Snapshot, names = false): { snapshot: Snapshot; text: (t: string) => string } {
  const alias = new Map<string, string>(), count: Record<string, number> = {}, win = windows(s), key = (x: string) => (win ? x.toLowerCase() : x);
  const give = (real: string, kind: string) => { if (real.length > 1 && !alias.has(key(real))) alias.set(key(real), `${kind}-${(count[kind] = (count[kind] ?? 0) + 1)}`); };
  const host = s.host.hostname;
  give(host, 'server');
  if (host.includes('.')) alias.set(key(host.split('.')[0]), alias.get(key(host))!);
  // Machines whose shares are used here, and the accounts used for that.
  const shares = s.nodes.filter(isShare), far = shares.flatMap(n => n.detail.server.split(', ')).filter(x => !/^[\d.]*$|:/.test(x)), login = shares.flatMap(n => /^([\w.-]+)@/.exec(n.detail.device ?? '')?.[1] ?? []);
  for (const x of far) give(x, 'server');
  const own = (u: string) => u && !SYSTEM.has(u) && !(win && (SYSTEM_THERE.has(key(u)) || /^(dwm|umfd|defaultapppool)-?\d*$/i.test(u))) && !u.startsWith('systemd') && !u.startsWith('_') && !/^\d+$/.test(u);
  const people = new Set([...Object.keys(s.marks?.users ?? {}), ...Object.values(s.marks?.groups ?? {}).flat(), ...s.nodes.flatMap(n => [n.detail.user ?? '', ...n.members.map(m => m.user)]), ...login]);
  for (const m of JSON.stringify(s).matchAll(win ? /[A-Z]:[\\/]+Users[\\/]+([^\\/"*?<>|:]+)/gi : /\/home\/([\w.-]+)/g)) people.add(m[1]);
  if (win) {
    // The domain has two names: "cty.local" and, in front of its accounts, "CTY".
    if (own(s.host.domain ?? '')) { give(s.host.domain!.split('.')[0], 'domain'); give(s.host.domain!, 'domain'); }
    for (const u of [...people]) {
      const [team, name] = u.includes('\\') ? u.split('\\') : ['', u];
      people.delete(u);
      if (own(team)) give(team, 'domain');
      // An instance of SQL Server runs as "MSSQL$NAME", an account of its own.
      if (/^\w+\$\w+$/.test(name)) give(name.split('$')[1], 'instance'); else people.add(name);
    }
  }
  // "postgre+" is how ps shortens a long name.
  for (const u of [...people].filter(u => own(u) && !u.endsWith('+') && !KNOWN.has(u)).sort()) give(u, 'user');
  const famous = (x: string) => KNOWN.has(x) || (win && [KNOWN, KNOWN_THERE].some(k => k.has(key(x).replace(/\.(exe|com|bat|cmd)$/, ''))));
  if (names) for (const n of s.nodes) {
    // A service of Windows that goes by the name of a product here is one that everybody knows.
    if (win && n.kind === 'service' && (n.id === 'svc:@windows' || n.label !== n.detail.service)) continue;
    const bare = (x: XNode) => (x.kind === 'container' ? x.label.replace(/ \([0-9a-f]+\)$/, '') : win ? x.label : x.label.replace(/@.*$/, ''));
    if (n.kind === 'volume') give(n.label, 'volume');
    else if (['container', 'service', 'process'].includes(n.kind) && !famous(bare(n))) {
      give(bare(n), n.kind);
      const d = n.detail.description;
      if (win && d && !alias.has(key(d))) alias.set(key(d), alias.get(key(bare(n)))!);
      for (const m of (n.detail.command ?? '').matchAll(win ? /[A-Za-z]:\\[^"<>|*?]+/g : /(?:\/[\w.@+~-]+)+/g)) {
        const [at, ...rest] = m[0].split(win ? /\.(?:exe|com|bat|cmd|ps1|dll|jar|py|js)\b|\s-|\s\// : /(?!)/), all = at.split(win ? '\\' : '/').slice(win ? 1 : 0), last = all.pop() ?? '';
        for (const f of all) if (f && !PLAIN.has(f.toLowerCase()) && !famous(f) && !/^[\d.v]+$/.test(f)) give(f, 'folder');
        if (rest.length === 0 && !win && last && !PLAIN.has(last) && !famous(last)) give(last, 'file');
      }
    }
    if (n.kind === 'container' && n.detail.image && !KNOWN.has(n.detail.image.replace(/[:@].*$/, '').split('/').pop()!)) give(n.detail.image.replace(/[:@].*$/, ''), 'image');
  }

  // Addresses of one network stay together, so what is near what can still be seen.
  const nets = new Map<string, number>(), hosts = new Map<string, number>(), ips = new Map<string, string>();
  let outside = 0;
  const ip = (a: string) => {
    if (/^(127\.|0\.0\.0\.0$|255\.|169\.254\.)/.test(a) || a.split('.').some(x => Number(x) > 255)) return a;
    if (ips.has(a)) return ips.get(a)!;
    let to: string;
    if (/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(a)) {
      const net = a.replace(/\.\d+$/, '');
      if (!nets.has(net)) nets.set(net, nets.size + 1);
      hosts.set(net, (hosts.get(net) ?? 0) + 1);
      to = `10.0.${nets.get(net)}.${hosts.get(net)}`;
    } else to = `${['203.0.113', '198.51.100', '192.0.2'][Math.floor(outside / 254) % 3]}.${(outside++ % 254) + 1}`;
    ips.set(a, to);
    return to;
  };
  const six = new Map<string, string>(), known6 = [...s.host.addresses, ...s.host.nics.flatMap(n => n.addresses), ...s.nodes.filter(n => n.kind === 'peer').map(n => n.label), ...s.nodes.filter(n => n.kind === 'port').map(n => n.id.split(':').slice(2, -1).join(':'))];
  for (const a of known6) if ((a.match(/:/g) ?? []).length > 1 && a !== '::1' && a !== '::' && !six.has(a)) six.set(a, a.startsWith('fe80') ? `fe80::${six.size + 1}` : `2001:db8::${six.size + 1}`);

  const words = [...alias.keys()].sort((a, b) => b.length - a.length).map(literal);
  // A name stands on its own, or right behind a switch of one letter, as in "sqlservr.exe -sKETOAN" and "mysql -uanh".
  const swap = words.length ? new RegExp(`(?:(?<![\\p{L}\\p{N}_-])|(?<=\\s-[A-Za-z]))(?:${words.join('|')})(?![\\p{L}\\p{N}_-])`, win ? 'giu' : 'gu') : null;
  const long6 = [...six.keys()].sort((a, b) => b.length - a.length).map(literal), swap6 = long6.length ? new RegExp(`(?<![0-9a-f])(?:${long6.join('|')})(?![0-9a-f])`, 'g') : null;
  const sites = new Map<string, string>();
  const site = (d: string) => { const k = d.toLowerCase(); if (!sites.has(k)) sites.set(k, `site-${sites.size + 1}.example`); return sites.get(k)!; };
  const text = (t: string) => {
    let x = t.replace(MAIL, 'someone@site.example').replace(/S-1-5-21(-\d+){3}/g, 'S-1-5-21-0-0-0');
    if (swap6) x = x.replace(swap6, a => six.get(a)!);
    x = x.replace(V4, ip).replace(DOMAIN, site);
    return swap ? x.replace(swap, a => alias.get(key(a)) ?? a) : x;
  };
  const walk = (v: unknown): unknown => (typeof v === 'string' ? text(v) : Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [text(k), walk(x)])) : v);
  // Fingerprints of files and lists of people say too much and explain nothing.
  const { marks: _, ...rest } = s;
  return { snapshot: walk(rest) as Snapshot, text };
}
