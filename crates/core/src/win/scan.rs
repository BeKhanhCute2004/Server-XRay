//! The scan of a Windows Server, read into the same kind of snapshot as that of a Linux one.

use super::wall::{self, way, Rule, Way};
use crate::model::*;
use crate::parse::{self, float, mb, scope, set, Graph, Section, CUT, MAX_CONNECTIONS, SAID};
use crate::{health, redact, talk};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

/// Everything Windows runs for itself is one thing in the picture: about ninety services nobody has to look at one by one.
pub(crate) const OWN: &str = "svc:@windows";

/// Parts of Windows that do something for others, under the name people know them by. The rest of what comes with Windows is plumbing.
const ROLES: [(&str, &str); 42] = [
    ("NTDS", "Active Directory"),
    ("ADWS", "AD Web Services"),
    ("adfssrv", "AD FS"),
    ("DNS", "DNS Server"),
    ("DHCPServer", "DHCP Server"),
    ("CertSvc", "Certificate Authority"),
    ("W3SVC", "IIS"),
    ("WMSVC", "IIS từ xa"),
    ("FTPSVC", "FTP Server"),
    ("MSSQLSERVER", "SQL Server"),
    ("SQLSERVERAGENT", "SQL Agent"),
    ("MSSQLServerOLAPService", "SQL Analysis"),
    ("ReportServer", "SQL Reporting"),
    ("vmms", "Hyper-V"),
    ("ClusSvc", "Failover Cluster"),
    ("docker", "Docker"),
    ("containerd", "containerd"),
    ("LanmanServer", "Chia sẻ file (SMB)"),
    ("NfsService", "NFS Server"),
    ("DFSR", "DFS Replication"),
    ("Dfs", "DFS Namespace"),
    ("WinTarget", "iSCSI Target"),
    ("TermService", "Remote Desktop"),
    ("TermServLicensing", "RD Licensing"),
    ("Tssdis", "RD Broker"),
    ("TSGateway", "RD Gateway"),
    ("sshd", "OpenSSH"),
    ("WinRM", "WinRM"),
    ("RemoteAccess", "Routing và VPN"),
    ("IAS", "Network Policy Server"),
    ("WINS", "WINS"),
    ("WDSServer", "Windows Deployment"),
    ("WsusService", "WSUS"),
    ("MSMQ", "Message Queuing"),
    ("SMTPSVC", "SMTP Server"),
    ("SNMP", "SNMP"),
    ("Wecsvc", "Gom event log"),
    ("WinDefend", "Microsoft Defender"),
    ("postgresql", "PostgreSQL"),
    ("MySQL", "MySQL"),
    ("MongoDB", "MongoDB"),
    ("Redis", "Redis"),
];

/// "MSSQL$KETOAN" is one of several SQL Servers, "postgresql-x64-14" one version of PostgreSQL.
pub(crate) fn title(name: &str) -> String {
    if let Some((_, t)) = ROLES.iter().find(|r| r.0.eq_ignore_ascii_case(name)) {
        return t.to_string();
    }
    for (head, t) in [("MSSQL$", "SQL Server"), ("SQLAgent$", "SQL Agent"), ("MSOLAP$", "SQL Analysis"), ("ReportServer$", "SQL Reporting")] {
        if let Some(x) = name.get(..head.len()).filter(|x| x.eq_ignore_ascii_case(head)).and(name.get(head.len()..)) {
            return format!("{t} {x}");
        }
    }
    name.strip_prefix("postgresql-x64-").map_or(name.into(), |v| format!("PostgreSQL {v}"))
}

/// Windows' own numbers for why a service is not running, in plain words. None: it was stopped on purpose or never started.
pub(crate) fn why(code: u32, specific: u32) -> Option<String> {
    Some(match code {
        0 | 1077 => return None,
        2 | 3 => "không tìm thấy file chương trình (mã 2)".into(),
        5 => "bị từ chối quyền (mã 5)".into(),
        1053 => "không kịp trả lời lúc khởi động (mã 1053)".into(),
        1066 => format!("chương trình tự báo lỗi {specific}"),
        1067 => "chương trình bị ngắt giữa chừng (mã 1067)".into(),
        1068 => "một service nó cần không chạy được (mã 1068)".into(),
        1069 => "đăng nhập không được, thường là sai hay hết hạn mật khẩu của tài khoản chạy service (mã 1069)".into(),
        1075 => "service nó cần không tồn tại (mã 1075)".into(),
        x => format!("mã lỗi {x}"),
    })
}

pub(crate) struct Service<'a> {
    pub name: &'a str,
    pub state: &'a str,
    pub start: &'a str,
    /// Windows starts it a few minutes after the rest, or only when something calls for it. Many such ones end by themselves.
    pub lazy: bool,
    pub pid: u32,
    pub code: u32,
    pub specific: u32,
    pub path: &'a str,
    pub about: &'a str,
}
impl<'a> Service<'a> {
    pub fn read(l: &'a str) -> Option<Self> {
        let f: Vec<&str> = l.splitn(11, '\t').collect();
        let [name, state, start, late, trigger, pid, code, specific, _user, path, about] = f[..] else { return None };
        let n = |x: &str| x.parse().unwrap_or(0);
        Some(Service { name, state, start, lazy: late == "1" || trigger == "1", pid: n(pid), code: n(code), specific: n(specific), path, about })
    }
    pub fn runs(&self) -> bool {
        self.pid > 0
    }
    pub fn plumbing(&self) -> bool {
        plumbing(self.name, self.path)
    }
}

/// Several services may share one process. The best known of them stands for it, and speaks before any part of Windows itself.
pub(crate) fn stands_for<'a>(list: impl Iterator<Item = (&'a str, &'a str)>) -> String {
    let place = |n: &str| ROLES.iter().position(|r| r.0.eq_ignore_ascii_case(n)).unwrap_or(ROLES.len());
    list.filter(|(name, path)| !plumbing(name, path)).min_by_key(|(n, _)| place(n)).map_or(OWN.into(), |(n, _)| format!("svc:{n}"))
}

/// Comes with Windows and only serves Windows itself.
fn plumbing(name: &str, path: &str) -> bool {
    let own = inside(path) || path.to_ascii_lowercase().contains("\\windows defender\\");
    // Services every user gets a copy of: "WpnUserService_a8dc0"
    own && !ROLES.iter().any(|r| r.0.eq_ignore_ascii_case(name))
}

/// A program that lies in the folder of Windows
pub(crate) fn inside(path: &str) -> bool {
    let p = path.trim_start_matches('"').to_ascii_lowercase();
    let p = p.strip_prefix("\\??\\").unwrap_or(&p);
    p.get(1..).is_some_and(|x| x.starts_with(":\\windows\\")) || p.starts_with("%systemroot%\\") || p.starts_with("\\systemroot\\")
}

/// "NT AUTHORITY\SYSTEM" and "WEB01\an" on WEB01 itself need no more than their last part.
pub(crate) fn person(user: &str, host: &str) -> String {
    match user.split_once('\\') {
        Some((d, u)) if d.eq_ignore_ascii_case(host) || ["NT AUTHORITY", "NT SERVICE", "BUILTIN", "."].iter().any(|x| d.eq_ignore_ascii_case(x)) => {
            u.into()
        }
        _ => user.into(),
    }
}

struct Proc<'a> {
    pid: u32,
    parent: u32,
    threads: u32,
    rss: u64,
    born: i64,
    user: &'a str,
    name: &'a str,
    path: &'a str,
    args: &'a str,
}
fn processes(body: &str) -> Vec<Proc<'_>> {
    body.lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.splitn(12, '\t').collect();
            let [pid, parent, _session, threads, _handles, rss, _private, born, user, name, path, args] = f[..] else { return None };
            let pid = pid.parse().ok()?;
            Some(Proc {
                pid,
                parent: parent.parse().unwrap_or(0),
                threads: threads.parse().unwrap_or(0),
                rss: rss.parse().unwrap_or(0),
                born: born.parse().unwrap_or(0),
                user,
                name,
                path,
                args,
            })
        })
        .collect()
}

/// Programs that are Windows itself. Whoever may not ask for the services and for where a program lies has only the name to go by.
const SYSTEM: [&str; 46] = [
    "system",
    "registry",
    "secure system",
    "memory compression",
    "memcompression",
    "smss.exe",
    "csrss.exe",
    "wininit.exe",
    "winlogon.exe",
    "services.exe",
    "lsass.exe",
    "lsaiso.exe",
    "svchost.exe",
    "spoolsv.exe",
    "dwm.exe",
    "fontdrvhost.exe",
    "sihost.exe",
    "taskhostw.exe",
    "ctfmon.exe",
    "explorer.exe",
    "logonui.exe",
    "rdpclip.exe",
    "runtimebroker.exe",
    "applicationframehost.exe",
    "startmenuexperiencehost.exe",
    "shellexperiencehost.exe",
    "textinputhost.exe",
    "searchapp.exe",
    "searchhost.exe",
    "searchindexer.exe",
    "securityhealthservice.exe",
    "securityhealthsystray.exe",
    "msmpeng.exe",
    "mpdefendercoreservice.exe",
    "nissrv.exe",
    "smartscreen.exe",
    "dllhost.exe",
    "wmiprvse.exe",
    "unsecapp.exe",
    "wmiapsrv.exe",
    "msdtc.exe",
    "vssvc.exe",
    "trustedinstaller.exe",
    "tiworker.exe",
    "audiodg.exe",
    "conhost.exe",
];

/// A program somebody runs by hand or from a script, even though it comes with Windows
const TOOLS: [&str; 9] =
    ["powershell.exe", "cmd.exe", "cscript.exe", "wscript.exe", "mshta.exe", "robocopy.exe", "msiexec.exe", "rundll32.exe", "certutil.exe"];

#[derive(Default)]
struct Counters<'a> {
    now: f64,
    /// Value: idle time and clock, both in tenths of a microsecond. Key None is the whole machine.
    cpu: BTreeMap<Option<u32>, (f64, f64)>,
    disk: BTreeMap<&'a str, [f64; 4]>,
    net: BTreeMap<&'a str, [f64; 3]>,
    proc: HashMap<u32, f64>,
}
impl<'a> Counters<'a> {
    fn read(body: &'a str) -> Self {
        let mut c = Counters::default();
        for l in body.lines() {
            let f: Vec<&str> = l.splitn(6, '\t').collect();
            let n = |i: usize| f.get(i).and_then(|x| float(x)).unwrap_or(0.0);
            match f[..] {
                ["now", _] => c.now = n(1),
                ["cpu", name, _, _] => {
                    c.cpu.insert(name.parse().ok(), (n(2), n(3)));
                }
                ["disk", name, ..] if name != "_Total" => {
                    c.disk.insert(name, [n(2), n(3), n(4), n(5)]);
                }
                ["net", _, _, _, name] => {
                    c.net.insert(name, [n(1), n(2), n(3)]);
                }
                ["proc", pid, _] => {
                    c.proc.extend(pid.parse::<u32>().ok().map(|p| (p, n(2))));
                }
                _ => {}
            }
        }
        c
    }
}

fn status_of(s: Option<&Section>, cut: bool) -> GroupStatus {
    match s.map(|s| s.code) {
        None if cut => GroupStatus::Timeout,
        Some(Some(0)) => GroupStatus::Ok,
        Some(Some(13)) => GroupStatus::Denied,
        Some(Some(127)) => GroupStatus::Missing,
        Some(Some(124)) => GroupStatus::Timeout,
        _ => GroupStatus::Failed,
    }
}

/// "0 C: D:" is the first drive, which holds those two.
fn letters(name: &str) -> (String, Vec<&str>) {
    let mut w = name.split(' ');
    (format!("disk{}", w.next().unwrap_or("")), w.filter(|x| x.len() == 2 && x.ends_with(':')).collect())
}

/// Paths of Windows are written with slashes wherever they are part of an id.
pub(crate) fn slashes(path: &str) -> String {
    path.replace('\\', "/")
}

/// What a scan is worth when the log says something nobody may miss.
fn from_log(log: &str, services: &[Service], g: &Graph, findings: &mut Vec<Finding>) {
    let mut add = |severity, penalty, title: String, node| findings.push(Finding { severity, penalty, title, node });
    let (mut cut, mut disk, mut memory, mut hardware, mut died) = (0, 0, 0, 0, BTreeMap::<String, usize>::new());
    for l in log.lines() {
        let f: Vec<&str> = l.splitn(7, '\t').collect();
        let [_, _, _, from, id, _, who] = f[..] else { continue };
        match (from, id) {
            ("Microsoft-Windows-Kernel-Power", "41") | ("EventLog", "6008") => cut += 1,
            ("disk", "7" | "11" | "51") | ("Ntfs" | "Microsoft-Windows-Ntfs", "55" | "137" | "140") => disk += 1,
            ("Microsoft-Windows-Resource-Exhaustion-Detector", "2004") => memory += 1,
            ("Microsoft-Windows-WHEA-Logger", _) => hardware += 1,
            ("Service Control Manager", "7031" | "7034") if !who.is_empty() => *died.entry(who.to_string()).or_default() += 1,
            _ => {}
        }
    }
    if disk > 0 {
        add(Severity::Crit, 20, format!("Log có {disk} lỗi đọc ghi ổ đĩa trong 24 giờ qua"), None);
    }
    if hardware > 0 {
        add(Severity::Crit, 15, format!("Windows ghi nhận {hardware} lỗi phần cứng (WHEA) trong 24 giờ qua"), None);
    }
    if memory > 0 {
        add(Severity::Crit, 15, "Windows từng báo cạn bộ nhớ trong 24 giờ qua".into(), None);
    }
    if cut > 0 {
        add(Severity::Warn, 8, "Máy từng tắt đột ngột trong 24 giờ qua (mất điện, treo hoặc bị tắt cứng)".into(), None);
    }
    // The log knows a service by its long name. One that is down right now has been spoken of already.
    let known = |who: &str| services.iter().find(|s| s.about == who || s.name == who);
    for (who, n) in died.into_iter().filter(|(who, _)| known(who).is_none_or(|s| s.runs() || s.start != "Auto")).take(4) {
        let s = known(&who);
        let id = s.map(|s| format!("svc:{}", s.name)).filter(|id| g.nodes.contains_key(id));
        let name = s.map_or_else(|| who.chars().take(60).collect(), |s| title(s.name));
        add(Severity::Warn, 5, format!("Service {name} tự chết {n} lần trong 24 giờ qua"), id);
    }
}

pub(crate) fn parse(raw: &str, taken_at: u64) -> Snapshot {
    let secs = parse::sections(raw);
    let body = |n: &str| secs.get(n).map(|s| s.body.as_str()).unwrap_or("");
    let status = |n: &str| status_of(secs.get(n), secs.contains_key(CUT));
    let mut g = Graph::default();
    let mut groups: BTreeMap<String, GroupStatus> = BTreeMap::new();
    let mut findings: Vec<Finding> = Vec::new();

    // Host
    let mut host = Host { system: "windows".into(), ..Host::default() };
    let (mut release, mut build, mut admin, mut me) = ("", 0u32, false, 0u32);
    for (k, v) in body("host").lines().filter_map(|l| l.split_once('=')) {
        let two = || v.split_once(' ').and_then(|(a, b)| Some((a.parse::<u64>().ok()?, b.parse::<u64>().ok()?))).unwrap_or_default();
        match k {
            "hostname" => host.hostname = v.into(),
            "domain" => host.domain = v.into(),
            "kernel" => {
                host.kernel = v.into();
                build = v.split('.').nth(2).and_then(|x| x.parse().ok()).unwrap_or(0);
            }
            "name" => host.os = v.into(),
            "release" => release = v,
            "cores" => host.cores = v.parse().unwrap_or(0),
            "uptime" => host.uptime_s = v.parse().unwrap_or(0),
            "admin" => admin = v == "1",
            "pid" => me = v.parse().unwrap_or(0),
            "visitor" => host.visitor = v.split('%').next().unwrap_or(v).into(),
            "now" => {
                let (t, z) = v.split_once(' ').unwrap_or((v, ""));
                (host.now, host.tz) = (t.parse().unwrap_or(0), z.into());
            }
            "mem" => (host.mem_total_kb, host.mem_available_kb) = two(),
            "page" => {
                let (all, used) = two();
                host.swap_total_kb += all * 1024;
                host.swap_free_kb += all.saturating_sub(used) * 1024;
            }
            "reboot" => findings.push(Finding {
                severity: Severity::Info,
                penalty: 0,
                title: "Windows đang chờ khởi động lại để cài xong bản cập nhật".into(),
                node: None,
            }),
            _ => {}
        }
    }
    // Windows 11 still calls itself 10 there.
    if build >= 22000 && host.os.starts_with("Windows 10") {
        host.os = host.os.replacen("10", "11", 1);
    }
    if !release.is_empty() && !host.os.contains(release) {
        host.os = format!("{} {release}", host.os);
    }
    let ram: Vec<u64> = body("ram").lines().next().unwrap_or("").split('\t').filter_map(|x| x.parse().ok()).collect();
    if let [free, standby, ..] = ram[..] {
        (host.mem_free_kb, host.mem_cache_kb) = (free / 1024, standby / 1024);
    } else {
        host.mem_free_kb = host.mem_available_kb;
    }
    let (c1, c2) = (Counters::read(body("c1")), Counters::read(body("c2")));
    for (core, b) in &c2.cpu {
        let Some(a) = c1.cpu.get(core).filter(|a| b.1 > a.1) else { continue };
        let p = (((1.0 - (b.0 - a.0) / (b.1 - a.1)) * 1000.0).round() / 10.0).clamp(0.0, 100.0);
        match core {
            None => host.cpu_pct = Some(p),
            Some(_) => host.core_pct.push(p),
        }
    }
    for l in body("addr").lines() {
        let f: Vec<&str> = l.splitn(5, '\t').collect();
        let [name, about, state, _speed, ips] = f[..] else { continue };
        let mut ips: Vec<String> = ips.split_whitespace().map(String::from).collect();
        // Windows names the address that only counts on this cable first.
        ips.sort_by_key(|a| {
            if !a.contains(':') {
                0
            } else if a.starts_with("fe80") {
                2
            } else {
                1
            }
        });
        let hidden = ["Teredo", "ISATAP", "6to4", "WAN Miniport", "Pseudo-Interface"].iter().any(|x| about.contains(x));
        if hidden || state != "Up" {
            continue;
        }
        host.addresses.extend(ips.iter().cloned());
        // Networks that exist only between this machine and its own containers
        if name.contains("(nat)") || name.contains("(Default Switch)") || name.contains("HNS Internal") {
            continue;
        }
        let rate = |i: usize| match (c1.net.get(name), c2.net.get(name)) {
            (Some(a), Some(b)) if b[0] > a[0] => ((b[i] - a[i]).max(0.0) / (b[0] - a[0]) * 1e7).round(),
            _ => 0.0,
        };
        host.nics.push(Nic { name: name.into(), addresses: ips, rx_bps: rate(1), tx_bps: rate(2) });
    }
    for (name, b) in &c2.disk {
        let Some(a) = c1.disk.get(name).filter(|a| b[3] > a[3]) else { continue };
        let span = b[3] - a[3];
        let (name, mounts) = letters(name);
        host.disks.push(Disk {
            name,
            read_bps: ((b[0] - a[0]).max(0.0) / span * 1e7).round(),
            write_bps: ((b[1] - a[1]).max(0.0) / span * 1e7).round(),
            busy_pct: ((1.0 - (b[2] - a[2]) / span) * 1000.0).round().clamp(0.0, 1000.0) / 10.0,
            mounts: mounts.into_iter().map(String::from).collect(),
        });
    }
    groups.insert("host".into(), status("host"));
    groups.insert("containers".into(), GroupStatus::Missing);

    // Services: what does something for others stands by itself, the rest of Windows is one block.
    let services: Vec<Service> = body("svc").lines().filter_map(Service::read).collect();
    let mut by_pid: HashMap<u32, String> = HashMap::new();
    let (mut own_count, mut sleeping) = (0, Vec::new());
    let place = |n: &str| ROLES.iter().position(|r| r.0.eq_ignore_ascii_case(n)).unwrap_or(ROLES.len());
    let mut shown: Vec<&Service> = services.iter().collect();
    shown.sort_by_key(|s| place(s.name));
    for s in shown {
        let id = format!("svc:{}", s.name);
        let failed = why(s.code, s.specific).filter(|_| !s.runs() && s.start == "Auto");
        let absent = !s.runs() && s.start == "Auto" && !s.lazy && failed.is_none();
        if s.runs() && s.plumbing() {
            own_count += 1;
            by_pid.entry(s.pid).or_insert_with(|| OWN.into());
            continue;
        }
        if !s.runs() && failed.is_none() && !absent {
            continue;
        }
        let n = g.node(&id, Kind::Service, &title(s.name));
        set(n, "service", s.name);
        set(n, "description", s.about);
        set(n, "state", if failed.is_some() { "failed".into() } else { s.state.to_ascii_lowercase() });
        if s.runs() {
            // Several services may share one process. The first of them stands for it, and speaks before any part of Windows itself.
            let e = by_pid.entry(s.pid).or_insert_with(|| id.clone());
            if e == OWN {
                *e = id;
            } else if *e != id {
                let first = e.trim_start_matches("svc:").to_string();
                set(g.node(&id, Kind::Service, ""), "shares", first);
            }
        } else if let Some(w) = failed {
            set(n, "reason", w);
        } else {
            sleeping.push(id);
        }
    }
    for id in sleeping {
        let label = g.nodes[&id].label.clone();
        findings.push(Finding {
            severity: Severity::Warn,
            penalty: 3,
            title: format!("Service {label} đặt tự chạy nhưng đang dừng"),
            node: Some(id),
        });
    }
    groups.insert("services".into(), status("svc"));

    // Processes, folded into the service that started them
    let list = processes(body("proc"));
    let at: HashMap<u32, &Proc> = list.iter().map(|p| (p.pid, p)).collect();
    let up = |p: &Proc| at.get(&p.parent).filter(|q| q.pid != p.pid && q.pid != 0 && q.born <= p.born).copied();
    // The connection this visit came through, up to the program that let it in, and the shells opened next to it
    let mut visit: HashSet<u32> = [me].into();
    let mut top = at.get(&me).copied();
    while let Some(p) = top.and_then(up).filter(|p| !by_pid.contains_key(&p.pid) && visit.len() < 12) {
        visit.insert(p.pid);
        top = Some(p);
    }
    let doors: HashSet<u32> = visit.iter().copied().filter(|p| at.get(p).is_some_and(|p| p.name.eq_ignore_ascii_case("sshd.exe"))).collect();
    for _ in 0..3 {
        let more: Vec<u32> = list
            .iter()
            .filter(|p| !visit.contains(&p.pid) && visit.contains(&p.parent))
            .filter(|p| {
                !doors.contains(&p.parent) || ["cmd.exe", "powershell.exe", "pwsh.exe", "conhost.exe"].contains(&p.name.to_ascii_lowercase().as_str())
            })
            .map(|p| p.pid)
            .collect();
        visit.extend(more);
    }
    let mut procs: HashMap<u32, String> = HashMap::new();
    let mut loose: BTreeMap<String, (String, String)> = BTreeMap::new();
    let mut usage: BTreeMap<String, (u64, f64, usize)> = BTreeMap::new();
    let mut members: BTreeMap<String, Vec<Member>> = BTreeMap::new();
    let apart = c2.now - c1.now;
    let known = status("svc") == GroupStatus::Ok;
    for p in &list {
        if p.pid == 0 || visit.contains(&p.pid) {
            continue;
        }
        let args = redact::args(if p.args.is_empty() { p.name } else { p.args });
        let mut step = Some(p);
        let mut owner = None;
        for _ in 0..40 {
            let Some(q) = step else { break };
            if let Some(id) = by_pid.get(&q.pid) {
                owner = Some(id.clone());
                break;
            }
            step = up(q);
        }
        // Whatever Windows starts for somebody else, such as a scheduled task, is not a part of Windows.
        let name = p.name.to_ascii_lowercase();
        let its_own = if known { p.path.is_empty() || inside(p.path) && !TOOLS.contains(&name.as_str()) } else { SYSTEM.contains(&name.as_str()) };
        let owner = match owner {
            Some(id) if id != OWN || by_pid.contains_key(&p.pid) || its_own => id,
            None if its_own => OWN.into(),
            _ => {
                let id = format!("proc:{}", p.name);
                loose.entry(id.clone()).or_insert((p.name.into(), args.clone()));
                id
            }
        };
        if owner == OWN && !g.nodes.contains_key(OWN) {
            let n = g.node(OWN, Kind::Service, "Nền của Windows");
            set(n, "state", "running");
            if known {
                set(n, "services", own_count);
            }
            set(
                n,
                "description",
                if known {
                    format!("{own_count} service có sẵn của Windows, cùng các tiến trình hệ thống")
                } else {
                    "Các tiến trình của chính Windows, nhận ra theo tên".into()
                },
            );
        }
        let cpu = match (c1.proc.get(&p.pid), c2.proc.get(&p.pid)) {
            (Some(a), Some(b)) if apart > 0.0 => ((b - a).max(0.0) / apart * 1000.0).round() / 10.0,
            _ => 0.0,
        };
        host.threads = host.threads.saturating_add(p.threads);
        let user = person(p.user, &host.hostname);
        members.entry(owner.clone()).or_default().push(Member {
            pid: p.pid,
            name: p.name.into(),
            user: user.clone(),
            state: String::new(),
            cpu,
            rss_kb: p.rss,
            threads: p.threads,
        });
        let u = usage.entry(owner.clone()).or_default();
        *u = (u.0 + p.rss, u.1 + cpu, u.2 + 1);
        if let Some(n) = g.nodes.get_mut(&owner).filter(|_| owner != OWN) {
            n.detail.entry("command".into()).or_insert(args);
            if !user.is_empty() {
                n.detail.entry("user".into()).or_insert(user);
            }
        }
        procs.insert(p.pid, owner);
    }
    host.process_count = procs.len();
    groups.insert(
        "processes".into(),
        match status("proc") {
            GroupStatus::Ok if procs.is_empty() => GroupStatus::Failed,
            GroupStatus::Ok if !admin => GroupStatus::Partial,
            s => s,
        },
    );

    // Listening ports. The web ports belong to the kernel, which knows who asked for them.
    let mut web: HashMap<&str, u32> = HashMap::new();
    for l in body("http").lines() {
        let Some((url, pids)) = l.split_once('\t') else { continue };
        let port = url.split("://").nth(1).and_then(|x| x.split('/').next()).and_then(|x| x.rsplit(':').next()).unwrap_or("");
        web.extend(pids.split(' ').next().and_then(|p| p.parse().ok()).map(|p: u32| (port, p)));
    }
    let mut used: BTreeSet<String> = BTreeSet::new();
    let mut listening: HashMap<String, Vec<(String, String)>> = HashMap::new();
    let (mut rpc, mut blind) = (BTreeSet::new(), false);
    let tcp: Vec<Vec<&str>> = body("conn").lines().map(|l| l.split('\t').collect::<Vec<_>>()).filter(|f| matches!(f.len(), 6 | 7)).collect();
    let doors = tcp.iter().filter(|f| f[0] == "2").map(|f| ("tcp", f[1], f[2], f[5])).chain(body("udp").lines().filter_map(|l| {
        let f: Vec<&str> = l.split('\t').collect();
        let [a, p, pid] = f[..] else { return None };
        Some(("udp", a, p, pid))
    }));
    for (proto, addr, port, pid) in doors {
        let pid: u32 = pid.parse().unwrap_or(0);
        let owner = match pid {
            4 => match (web.get(port), port) {
                (Some(p), _) => procs.get(p).cloned(),
                (None, "445" | "139") if g.nodes.contains_key("svc:LanmanServer") => Some("svc:LanmanServer".into()),
                _ => procs.get(&4).cloned(),
            },
            p => procs.get(&p).cloned(),
        };
        let high = port.parse::<u32>().is_ok_and(|p| p >= 49152);
        let plain = owner.as_deref() == Some(OWN);
        if proto == "udp" && (plain || high || owner.is_none()) {
            continue;
        }
        if plain && high {
            // Windows opens a handful of these for its own remote calls, on numbers that change with every start.
            rpc.insert(port.to_string());
            continue;
        }
        let sc = scope(addr);
        let id = format!("port:{proto}:{sc}:{port}");
        let n = g.node(&id, Kind::Port, &format!("{port}/{proto}"));
        set(
            n,
            "address",
            match sc.as_str() {
                "public" => "mọi địa chỉ",
                "local" => "chỉ trong máy (localhost)",
                a => a,
            },
        );
        match owner {
            Some(o) => {
                used.insert(o.clone());
                g.edge(&id, &o, "listens");
            }
            None => {
                blind = true;
                set(n, "owner", "Thiếu quyền đọc chi tiết");
            }
        }
        if proto == "tcp" {
            listening.entry(port.into()).or_default().push((if sc == "public" { String::new() } else { addr.into() }, id));
        }
    }
    // Databases that listen on every address: does the firewall let anybody come that far?
    let (now, walls) = wall::state(body("wall"));
    for (_, addr, port, pid) in tcp.iter().filter(|f| f[0] == "2").map(|f| ("tcp", f[1], f[2], f[5])) {
        let (Ok(number), Ok(pid)) = (port.parse::<u32>(), pid.parse::<u32>()) else { continue };
        let Some(n) = g.nodes.get_mut(&format!("port:tcp:public:{port}")).filter(|_| scope(addr) == "public" && health::risky(port)) else {
            continue;
        };
        let exes: Vec<String> =
            at.get(&pid).map(|p| if pid == 4 { "system".into() } else { p.path.replace('/', "\\").to_lowercase() }).into_iter().collect();
        let names: Vec<String> = services.iter().filter(|s| s.runs() && s.pid == pid).map(|s| s.name.to_lowercase()).collect();
        let rules: Vec<Rule> =
            body("wall").lines().filter_map(|l| Rule::kept(l.strip_prefix("rule\t")?, number)).filter(|r| r.fits(&exes, &names)).collect();
        let (text, guarded) = match way(now, &walls, &rules) {
            None => continue,
            Some(Way::Off) => ("Windows Firewall đang tắt".to_string(), false),
            Some(Way::All) => ("Windows Firewall cho mọi máy vào".into(), false),
            Some(Way::Shut) => ("Windows Firewall chặn từ ngoài vào".into(), true),
            Some(Way::Some(from)) => (format!("Windows Firewall chỉ cho {} vào", from.join(", ")), true),
        };
        set(n, "firewall", text);
        if guarded {
            set(n, "guarded", "yes");
        }
    }
    if let Some(n) = g.nodes.get_mut(OWN).filter(|_| !rpc.is_empty()) {
        set(n, "rpc", rpc.iter().cloned().collect::<Vec<_>>().join(", "));
    }
    groups.insert("network".into(), if status("conn") == GroupStatus::Ok && (blind || !admin) { GroupStatus::Partial } else { status("conn") });

    // Connections, written the way the reader of Linux ones wants them
    let ends = |f: &[&str]| format!("[{}]:{} [{}]:{} users:((\"\",pid={},fd=0))", f[1], f[2], f[3], f[4], f[5]);
    let (mut open, mut wait, mut past, mut seen) = (String::new(), String::new(), BTreeMap::<String, usize>::new(), 0);
    // A call made just now has not had the time to be answered. One counts after a second, or when it still waits at the end of the scan.
    let still: HashSet<&str> = body("wait").lines().collect();
    let long = |f: &[&str]| f.get(6).and_then(|ms| ms.parse::<i64>().ok()).is_some_and(|ms| ms > 1000);
    for f in tcp.iter().filter(|f| f[0] != "2" && (f[0] != "3" || long(f) || still.contains(f[1..5].join("\t").as_str()))) {
        // Calls nobody has answered, and those that ended within the last minutes, by who calls whom
        let out = f[0] == "3" || !listening.contains_key(f[2]);
        match f[0] {
            "5" => {
                seen += 1;
                open.push_str(&format!("tcp ESTAB 0 0 {}\n", ends(f)));
            }
            "3" | "11" => {
                let ip = |x: &str| x.split('%').next()?.parse().ok().map(parse::kernel_ip);
                let (Some(a), Some(b)) = (ip(f[1]), ip(f[3])) else { continue };
                let port: u16 = f[if out { 4 } else { 2 }].parse().unwrap_or(0);
                let (state, way) = (if f[0] == "3" { "02" } else { "06" }, if out { "out" } else { "in" });
                *past.entry(format!("- {state} {way} {a} {port:04X} {b}")).or_default() += 1;
                if f[0] == "3" {
                    wait.push_str(&format!("tcp SYN-SENT 0 1 {}\n", ends(f)));
                }
            }
            _ => {}
        }
    }
    if let Some(n) = body("conn").lines().find_map(|l| l.strip_prefix("total\t")).filter(|_| seen >= MAX_CONNECTIONS) {
        open.push_str(&format!("total ESTAB {n}\n"));
    }
    let past: String = past.into_iter().map(|(k, n)| format!("{n} {k}\n")).collect();
    let heard = {
        let (published, ways) = (HashMap::new(), HashMap::new());
        let known =
            talk::Known { own: &host.addresses, procs: &procs, listening: &listening, published: &published, ways: &ways, ips: HashMap::new() };
        talk::read(&open, &wait, &past, known, |_| None)
    };
    let talks = parse::draw_talks(heard, &mut host, &mut g, &mut used, &mut findings);
    groups.insert("connections".into(), status("conn"));
    used.remove(OWN);
    parse::weigh(&mut g, host.cores, &loose, used, &usage, members);

    // Storage
    for l in body("vol").lines() {
        let f: Vec<&str> = l.splitn(7, '\t').collect();
        let [name, kind, all, free, boot, _page, label] = f[..] else { continue };
        // The parts Windows keeps for starting up and for repairs have no letter.
        if name.starts_with("\\\\?\\") {
            continue;
        }
        let (all, free): (u64, u64) = (all.parse().unwrap_or(0), free.parse().unwrap_or(0));
        let place = name.trim_end_matches('\\');
        let n = g.node(&format!("mnt:{}", slashes(place)), Kind::Mount, place);
        let part = (all.saturating_sub(free) as f64 / all.max(1) as f64 * 100.0).ceil().min(100.0);
        set(n, "filesystem", kind);
        set(n, "size", mb(all / 1024));
        set(n, "used", format!("{part}%"));
        if !label.is_empty() {
            set(n, "name", label);
        }
        if boot == "1" {
            set(n, "system", "1");
        }
        n.load = Some(part);
        if let Some(d) = host.disks.iter().find(|d| d.mounts.iter().any(|m| m == place)) {
            set(n, "disk", &d.name);
        }
    }
    for l in body("drive").lines() {
        let f: Vec<&str> = l.splitn(5, '\t').collect();
        let [index, _size, _bus, state, model] = f[..] else { continue };
        if !matches!(state, "OK" | "") {
            findings.push(Finding {
                severity: Severity::Crit,
                penalty: 25,
                title: format!("Ổ cứng {index} ({model}) tự báo tình trạng: {state}"),
                node: None,
            });
        }
    }
    groups.insert("storage".into(), status("vol"));
    host.disks.retain(|d| !d.mounts.is_empty() || d.busy_pct > 0.0);

    from_log(body("log"), &services, &g, &mut findings);
    groups.insert("logs".into(), status("log"));

    let mut marks = Marks::default();
    for l in body("marks").lines() {
        let f: Vec<&str> = l.split('\t').collect();
        match f[..] {
            ["f", at, size, owner, sum, path] => {
                let m = FileMark {
                    mtime: at.parse().unwrap_or(0),
                    size: size.parse().unwrap_or(0),
                    mode: String::new(),
                    owner: owner.into(),
                    sum: sum.parse().ok(),
                };
                marks.files.insert(slashes(path), m);
            }
            ["p", count, sum] => {
                marks.files.insert(PROGRAMS.into(), FileMark { size: count.parse().unwrap_or(0), sum: sum.parse().ok(), ..FileMark::default() });
            }
            ["u", name, _, "0"] => {
                marks.users.insert(name.into(), "đang dùng được".into());
            }
            ["u", name, ..] => {
                marks.users.insert(name.into(), "đang khóa".into());
            }
            ["g", name, who] => {
                marks.groups.insert(name.into(), who.split(',').filter(|x| !x.is_empty()).map(String::from).collect());
            }
            _ => {}
        }
    }

    let mut reasons = BTreeMap::new();
    for (group, section) in
        [("network", "conn"), ("connections", "conn"), ("processes", "proc"), ("services", "svc"), ("storage", "vol"), ("logs", "log")]
    {
        if matches!(groups[group], GroupStatus::Ok | GroupStatus::Missing | GroupStatus::Timeout) || status(section) == GroupStatus::Ok {
            continue;
        }
        if let Some(l) = body(section).lines().chain(body(SAID).lines()).map(str::trim).find(|l| !l.is_empty()) {
            let l = redact::line(l, &mut 0);
            reasons.insert(group.to_string(), l[..l.floor_char_boundary(200)].to_string());
        }
    }
    let nodes = &g.nodes;
    g.edges.retain(|e, _| nodes.contains_key(&e.0) && nodes.contains_key(&e.1));
    let health = health::score(&host, &mut g.nodes, &groups, "", findings);
    Snapshot {
        schema: 3,
        taken_at,
        host,
        groups,
        reasons,
        marks: if status("marks") == GroupStatus::Ok { marks } else { Marks::default() },
        nodes: g.nodes.into_values().collect(),
        edges: g.edges.into_iter().map(|((from, to, kind), count)| Edge { from, to, kind, count }).collect(),
        talks,
        health,
    }
}

/// Stands for the list of installed programs among the fingerprints: how many there are, and a checksum over their names and versions.
pub(crate) const PROGRAMS: &str = "@programs";
