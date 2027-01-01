use crate::health;
use crate::model::*;
use crate::{kube, redact, talk};
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

pub(crate) const MAX_PEERS: usize = 12;
/// How many connections a scan takes along one by one; the rest are only counted.
pub(crate) const MAX_CONNECTIONS: usize = 5000;
pub(crate) const MAX_LOOSE_PROCESSES: usize = 8;
pub(crate) const MAX_MEMBERS: usize = 16;

pub(crate) struct Section {
    pub body: String,
    pub code: Option<i32>,
}

/// Its time was up before the end, so whatever is missing was not reached.
pub(crate) const CUT: &str = "@cut";
/// The shell stopped before the end: what the server said about it.
pub(crate) const SAID: &str = "@said";

pub(crate) fn sections(raw: &str) -> HashMap<String, Section> {
    let mut out: HashMap<String, Section> = HashMap::new();
    let mut cur: Option<(String, String)> = None;
    let mut slow = false;
    for line in raw.lines() {
        if let Some((name, mut body)) = cur.take() {
            let end = line.strip_prefix("@@END ").and_then(|r| r.split_once(' ')).filter(|(n, _)| *n == name);
            if let Some((_, code)) = end {
                // Something ran out of time behind a pipe, where the exit code does not show it.
                let code = code.trim().parse().ok().map(|c| if c == 0 && slow { 124 } else { c });
                out.insert(name, Section { body, code });
            } else if line == "@@SLOW" {
                slow = true;
                cur = Some((name, body));
            } else if line == "@@CUT" {
                out.insert(name, Section { body, code: Some(124) });
                out.insert(CUT.into(), Section { body: String::new(), code: None });
            } else if let Some(said) = line.strip_prefix("@@SAID ") {
                out.insert(name, Section { body, code: None });
                out.insert(SAID.into(), Section { body: said.into(), code: None });
            } else {
                if !line.is_empty() {
                    body.push_str(line);
                    body.push('\n');
                }
                cur = Some((name, body));
            }
        } else if let Some(name) = line.strip_prefix("@@XRAY ") {
            cur = Some((name.trim().into(), String::new()));
            slow = false;
        } else if line == "@@CUT" {
            out.insert(CUT.into(), Section { body: String::new(), code: None });
        } else if let Some(said) = line.strip_prefix("@@SAID ") {
            out.insert(SAID.into(), Section { body: said.into(), code: None });
        }
    }
    // The connection dropped half way: keep what arrived, without an exit code.
    if let Some((name, body)) = cur {
        out.insert(name, Section { body, code: None });
    }
    out
}

fn status_of(s: Option<&Section>, cut: bool) -> GroupStatus {
    match s {
        None if cut => GroupStatus::Timeout,
        None => GroupStatus::Failed,
        Some(s) => {
            let low = s.body.to_ascii_lowercase();
            match s.code {
                Some(0) => GroupStatus::Ok,
                Some(127) => GroupStatus::Missing,
                // 124 from coreutils, 143 from BusyBox, 137 when the command had to be killed
                Some(124 | 137 | 143) => GroupStatus::Timeout,
                _ if low.contains("not been booted with systemd") => GroupStatus::Missing,
                _ if low.contains("permission denied") || low.contains("insufficient permissions") => GroupStatus::Denied,
                _ => GroupStatus::Failed,
            }
        }
    }
}

pub(crate) fn split_addr(s: &str) -> Option<(String, String)> {
    let (a, p) = s.rsplit_once(':')?;
    let a = a.trim_start_matches('[').trim_end_matches(']');
    let a = a.split('%').next().unwrap_or(a);
    let a = a.strip_prefix("::ffff:").unwrap_or(a);
    Some((a.to_string(), p.to_string()))
}

pub(crate) fn scope(addr: &str) -> String {
    match addr {
        "0.0.0.0" | "::" | "*" | "" => "public".into(),
        a if a.starts_with("127.") || a == "::1" => "local".into(),
        a => a.into(),
    }
}

/// All pids in `users:(("nginx",pid=12,fd=6),...)`, or `users:(("nginx",12,6))` as versions before 2014 write it.
pub(crate) fn pids(s: &str) -> Vec<u32> {
    let mark = if s.contains("pid=") { "pid=" } else { "\"," };
    s.split(mark).skip(1).filter_map(|r| r.split(|c: char| !c.is_ascii_digit()).next()?.parse().ok()).collect()
}

/// One line of `ss`. Which columns it starts with depends on what was asked, but the two queues always stand right before the two addresses.
pub(crate) struct Socket<'a> {
    pub proto: &'a str,
    pub state: &'a str,
    pub queue: (f64, f64),
    pub here: &'a str,
    pub there: &'a str,
}

pub(crate) fn socket(l: &str) -> Option<Socket<'_>> {
    let f: Vec<&str> = l.split_whitespace().collect();
    let count = |x: &str| x.bytes().all(|b| b.is_ascii_digit()).then(|| float(x)).flatten();
    let (i, queue) = f.windows(4).enumerate().filter(|(_, w)| w[2].contains(':')).find_map(|(i, w)| Some((i, (count(w[0])?, count(w[1])?))))?;
    let before = |n: usize| i.checked_sub(n).map_or("", |k| f[k]);
    Some(Socket { proto: before(2), state: before(1), queue, here: f[i + 2], there: f[i + 3] })
}

/// The kernel prints each group of four bytes in the machine's own order.
pub(crate) fn kernel_ip(ip: std::net::IpAddr) -> String {
    let words = |b: &[u8]| b.chunks(4).map(|c| c.iter().rev().map(|x| format!("{x:02X}")).collect::<String>()).collect();
    match ip {
        std::net::IpAddr::V4(x) => words(&x.octets()),
        std::net::IpAddr::V6(x) => words(&x.octets()),
    }
}

/// "0100007F:1F90" -> "127.0.0.1:8080"
pub(crate) fn kernel_addr(s: &str) -> Option<String> {
    let (a, p) = s.split_once(':')?;
    let port = u16::from_str_radix(p, 16).ok()?;
    let words: Vec<u32> = a.as_bytes().chunks(8).map(|c| u32::from_str_radix(std::str::from_utf8(c).ok()?, 16).ok()).collect::<Option<_>>()?;
    match words[..] {
        [w] => Some(format!("{}:{port}", std::net::Ipv4Addr::from(w.swap_bytes()))),
        [a, b, c, d] => {
            let v6 = std::net::Ipv6Addr::from([a, b, c, d].iter().fold(0u128, |n, w| n << 32 | w.swap_bytes() as u128));
            Some(v6.to_ipv4_mapped().map_or_else(|| format!("[{v6}]:{port}"), |v4| format!("{v4}:{port}")))
        }
        _ => None,
    }
}

/// Writes what socks.sh found in the kernel's own tables the way `ss -tunap` would, so everything after this reads one format.
/// Nothing at all when none of the tables could be read.
pub(crate) fn from_kernel(sock: &str) -> Option<String> {
    let state = |hex: &str| match hex {
        "01" => "ESTAB",
        "02" => "SYN-SENT",
        "03" | "0C" => "SYN-RECV",
        "04" => "FIN-WAIT-1",
        "05" => "FIN-WAIT-2",
        "06" => "TIME-WAIT",
        "07" => "UNCONN",
        "08" => "CLOSE-WAIT",
        "09" => "LAST-ACK",
        "0A" => "LISTEN",
        "0B" => "CLOSING",
        _ => "UNKNOWN",
    };
    let line = |l: &str| {
        let mut f = l.splitn(6, ' ');
        let (table, st) = (f.next()?, state(f.next()?));
        if table == "total" {
            return Some(format!("total {st} {}\n", f.next()?));
        }
        let (sent, got) = f.next()?.split_once(':')?;
        let queue = |x| u32::from_str_radix(x, 16).ok();
        let (here, there) = (kernel_addr(f.next()?)?, kernel_addr(f.next()?)?);
        Some(format!("{} {st} {} {} {here} {there} {}\n", table.trim_end_matches('6'), queue(got)?, queue(sent)?, f.next().unwrap_or("")))
    };
    sock.lines().any(|l| l.starts_with('@')).then(|| sock.lines().filter_map(line).collect())
}

pub(crate) fn container_ids(cgroup: &str) -> impl Iterator<Item = &str> {
    cgroup.split(|c: char| !c.is_ascii_hexdigit()).filter(|p| p.len() == 64)
}
pub(crate) fn container_id(cgroup: &str) -> Option<&str> {
    container_ids(cgroup).last()
}

pub(crate) fn service_name(cgroup: &str) -> Option<&str> {
    cgroup.split('/').find(|p| p.ends_with(".service"))
}

/// A number that can be reckoned with. "nan" and "inf" would spread into every sum.
pub(crate) fn float(s: &str) -> Option<f64> {
    s.parse().ok().filter(|x: &f64| x.is_finite())
}

fn pct(s: &str) -> Option<u32> {
    s.trim_end_matches('%').parse().ok()
}

/// What a share that gives no answer is said to do.
pub(crate) const SILENT: &str = "không trả lời";

/// Names in the mount table have their spaces written as \040.
pub(crate) fn unescape(s: &str) -> String {
    s.replace("\\040", " ").replace("\\011", "\t").replace("\\012", "\n").replace("\\134", "\\")
}

/// Where a share comes from, as the mount table tells it, without the password some people write into it.
pub(crate) fn share_source(raw: &str) -> String {
    let s = redact::line(&unescape(raw), &mut 0);
    match s.rsplit_once('@').and_then(|(login, rest)| Some((login.split_once(':')?.0, login, rest))) {
        Some((user, login, rest)) if !login.contains('/') => format!("{user}:***@{rest}"),
        _ => s,
    }
}

/// The machine behind "nas01:/data", "//nas01/data", "backup@nas01:/data" or "https://nas01/data", with its address when the mount table tells.
pub(crate) fn share_host(kind: &str, source: &str, addr: &str) -> String {
    let s = source.split_once("://").map(|x| x.1).unwrap_or(source.trim_start_matches('/'));
    let s = s.rsplit_once('@').filter(|(u, _)| !u.contains('/')).map(|x| x.1).unwrap_or(s);
    let named = kind != "fuse.rclone" && (source.starts_with("//") || source.contains("://") || source.contains(':'));
    let host = match s.strip_prefix('[') {
        Some(six) => six.split(']').next().unwrap_or(""),
        None => s.split([':', '/']).next().unwrap_or(""),
    };
    match (if named { host } else { "" }, if addr == "-" { "" } else { addr }) {
        ("", a) => a.into(),
        (h, a) if a.is_empty() || a == h => h.into(),
        (h, a) => format!("{h}, {a}"),
    }
}

pub(crate) fn mb(kb: u64) -> String {
    if kb >= 1024 * 1024 * 1024 {
        format!("{:.1} TB", kb as f64 / 1024.0 / 1024.0 / 1024.0)
    } else if kb >= 1024 * 1024 {
        format!("{:.1} GB", kb as f64 / 1024.0 / 1024.0)
    } else {
        format!("{} MB", kb / 1024)
    }
}

#[derive(Default)]
struct Counters {
    now: f64,
    /// Key None is the whole machine, then each core in number order. Value: (total, idle) ticks.
    cpu: BTreeMap<Option<u32>, (f64, f64)>,
    net: BTreeMap<String, (f64, f64)>,
    disk: BTreeMap<String, (f64, f64, f64)>,
    /// CPU ticks each process has used so far.
    proc: HashMap<u32, f64>,
}

impl Counters {
    fn read(s: &str) -> Self {
        let mut c = Counters::default();
        let (s, procs) = s.split_once("@proc\n").unwrap_or((s, ""));
        for l in procs.lines() {
            if let Some((pid, ticks)) = l.split_once(' ').and_then(|(p, t)| Some((p.parse().ok()?, float(t)?))) {
                c.proc.insert(pid, ticks);
            }
        }
        let mut in_disk = false;
        for l in s.lines() {
            let f: Vec<&str> = l.split_whitespace().collect();
            let num = |i: usize| f.get(i).and_then(|x| float(x)).unwrap_or(0.0);
            if l == "@disk" {
                in_disk = true;
            } else if in_disk {
                let Some(name) = f.get(2) else { continue };
                let skip = ["loop", "ram", "sr", "dm-", "md", "zram", "fd"].iter().any(|p| name.starts_with(p));
                if f.len() >= 13 && !skip && whole_disk(name) == *name {
                    c.disk.insert(name.to_string(), (num(5), num(9), num(12)));
                }
            } else if let Some(core) = f.first().and_then(|x| x.strip_prefix("cpu")) {
                let total: f64 = (1..9).map(num).sum();
                c.cpu.insert(core.parse().ok(), (total, num(4) + num(5)));
            } else if f.first() == Some(&"now") {
                c.now = num(1);
            } else if let Some((name, rest)) = l.split_once(':') {
                let v: Vec<f64> = rest.split_whitespace().filter_map(float).collect();
                if v.len() >= 9 {
                    c.net.insert(name.trim().into(), (v[0], v[8]));
                }
            }
        }
        c
    }
}

/// nvme0n1p2 -> nvme0n1, sda1 -> sda, mmcblk0p1 -> mmcblk0
pub(crate) fn whole_disk(name: &str) -> &str {
    let base = name.trim_end_matches(|c: char| c.is_ascii_digit());
    if name.starts_with("nvme") || name.starts_with("mmcblk") || name.starts_with("nbd") {
        match base.strip_suffix('p') {
            Some(b) if base.len() < name.len() && b.ends_with(|c: char| c.is_ascii_digit()) => b,
            _ => name,
        }
    } else {
        base
    }
}

/// What lies below LVM, RAID and encrypted volumes, from the `dm` section.
#[derive(Default)]
struct Below<'a> {
    names: BTreeMap<&'a str, &'a str>,
    parts: BTreeMap<&'a str, Vec<&'a str>>,
}
impl<'a> Below<'a> {
    fn new(text: &'a str) -> Self {
        let mut b = Below::default();
        for f in text.lines().map(|l| l.split('/').collect::<Vec<_>>()) {
            match f[..] {
                ["", "sys", "block", dev, "slaves", part] => b.parts.entry(dev).or_default().push(part),
                ["", "sys", "block", dev, "dm", name] => {
                    b.names.extend(name.strip_prefix("name:").map(|n| (n, dev)));
                }
                _ => {}
            }
        }
        b
    }
    /// The whole drives that hold a device: vg-root -> dm-0 -> sda3 and sdb1 -> sda, sdb
    fn drives(&self, dev: &'a str) -> BTreeSet<&'a str> {
        let (mut out, mut todo, mut steps) = (BTreeSet::new(), vec![*self.names.get(dev).unwrap_or(&dev)], 0);
        while let Some(d) = todo.pop() {
            steps += 1;
            let parts = self.parts.get(d).or_else(|| d.rsplit_once('p').and_then(|(array, _)| self.parts.get(array)));
            match parts {
                Some(p) if steps < 200 => todo.extend(p),
                _ => {
                    out.insert(whole_disk(d));
                }
            }
        }
        out
    }
}

#[derive(Default)]
pub(crate) struct Graph {
    pub nodes: BTreeMap<String, Node>,
    pub edges: BTreeMap<(String, String, String), usize>,
}

impl Graph {
    pub fn node(&mut self, id: &str, kind: Kind, label: &str) -> &mut Node {
        self.nodes.entry(id.into()).or_insert_with(|| Node {
            id: id.into(),
            kind,
            label: label.into(),
            severity: Severity::Ok,
            detail: BTreeMap::new(),
            load: None,
            members: Vec::new(),
        })
    }
    pub fn edge(&mut self, from: &str, to: &str, kind: &str) {
        self.edges.entry((from.into(), to.into(), kind.into())).or_default();
    }
    pub fn traffic(&mut self, from: &str, to: &str, kind: &str, n: usize) {
        *self.edges.entry((from.into(), to.into(), kind.into())).or_default() += n;
    }
}

/// Containers of one pod share a network. The one that only holds it open is the smallest and never the one that talks.
fn who_talks<'a>(
    by_id: &'a HashMap<String, String>,
    g: &'a Graph,
    usage: &'a BTreeMap<String, (u64, f64, usize)>,
) -> impl Fn(&str) -> Option<String> + 'a {
    let known = |id: &str| by_id.iter().find(|(k, _)| k.starts_with(id)).map(|(_, v)| v.clone());
    let node = move |id: &str| known(id).or_else(|| Some(format!("ctr:{id}")).filter(|x| g.nodes.contains_key(x)));
    move |ids: &str| ids.split(',').filter_map(&node).max_by_key(|id| usage.get(id).map_or(0, |u| u.0))
}

pub(crate) fn set(n: &mut Node, k: &str, v: impl ToString) {
    n.detail.insert(k.into(), v.to_string());
}

fn marks(text: &str) -> Marks {
    let mut m = Marks::default();
    for l in text.lines() {
        let Some((kind, rest)) = l.split_once('|') else { continue };
        let f: Vec<&str> = rest.splitn(5, '|').collect();
        match (kind, &f[..]) {
            ("s", [mtime, size, mode, owner, path]) => {
                let e = m.files.entry(path.to_string()).or_default();
                (e.mtime, e.size, e.mode, e.owner) = (mtime.parse().unwrap_or(0), size.parse().unwrap_or(0), mode.to_string(), owner.to_string());
            }
            ("k", _) => {
                // "<sum> <size> <path>"
                let mut w = rest.splitn(3, ' ');
                if let (Some(sum), Some(_), Some(path)) = (w.next().and_then(|x| x.parse().ok()), w.next(), w.next()) {
                    m.files.entry(path.to_string()).or_default().sum = Some(sum);
                }
            }
            ("u", [name, uid, shell]) => {
                m.users.insert(name.to_string(), format!("{uid} {shell}"));
            }
            ("g", [name, members]) => {
                m.groups.insert(name.to_string(), members.split(',').filter(|x| !x.is_empty()).map(String::from).collect());
            }
            _ => {}
        }
    }
    m
}

/// Puts the connections into the picture: links between what runs here, the other machines, and calls that nobody answers.
pub(crate) fn draw_talks(heard: talk::Heard, host: &mut Host, g: &mut Graph, used: &mut BTreeSet<String>, findings: &mut Vec<Finding>) -> Vec<Talk> {
    host.connection_count = heard.count;
    if let Some(n) = heard.crowd.filter(|n| *n > host.connection_count) {
        let title =
            format!("Đang có {n} kết nối cùng lúc. Cảnh chỉ vẽ theo {} cái đầu, nên số của từng máy và từng port còn thiếu", host.connection_count);
        findings.push(Finding { severity: Severity::Info, penalty: 0, title, node: None });
        host.connection_count = n;
    }
    for (ip, c) in heard.ips {
        if let Some(n) = g.nodes.get_mut(&c) {
            let ip = n.detail.get("ip").map_or(ip.clone(), |have| format!("{have}, {ip}"));
            set(n, "ip", ip);
        }
    }
    for ((from, to), n) in heard.near {
        used.insert(from.clone());
        g.traffic(&from, &to, "calls", n);
    }
    for (p, c) in heard.per_port {
        if let Some(n) = g.nodes.get_mut(&p) {
            set(n, "connections", c);
        }
    }
    let mut talks = heard.far;
    // Somebody who came by a minute ago is worth a line in the list, but no place in the picture.
    let mut order: HashMap<&str, usize> = HashMap::new();
    for t in talks.iter().filter(|t| t.out || t.open > 0) {
        let next = order.len();
        order.entry(&t.ip).or_insert(next);
    }
    let others = order.len().saturating_sub(MAX_PEERS);
    for t in talks.iter().filter(|t| t.out || t.open > 0) {
        let (id, label) = if order[t.ip.as_str()] < MAX_PEERS {
            (format!("peer:{}", t.ip), if t.via.is_empty() { t.ip.clone() } else { t.via.clone() })
        } else {
            ("peer:others".into(), format!("{others} máy khác"))
        };
        let n = g.node(&id, Kind::Peer, &label);
        for (k, more) in [("connections", t.open), ("recent", if t.out { t.past } else { 0 }), ("unanswered", t.stuck)] {
            let had: usize = n.detail.get(k).and_then(|x| x.parse().ok()).unwrap_or(0);
            if had + more > 0 {
                set(n, k, had + more);
            }
        }
        if t.out {
            set(n, "remote_port", t.port);
        }
        if !t.via.is_empty() && id != "peer:others" {
            set(n, "service", &t.via);
        }
        if !t.who.is_empty() {
            let (from, to) = if t.out { (&t.who, &id) } else { (&id, &t.who) };
            g.traffic(from, to, "connects", t.open);
            used.insert(t.who.clone());
        }
    }
    // Asked for and never answered: a firewall that swallows it, a wrong address, or a machine that is off.
    let mut mute: BTreeMap<(&str, u16), BTreeSet<&str>> = BTreeMap::new();
    for t in talks.iter().filter(|t| t.stuck > 0) {
        mute.entry((&t.ip, t.port)).or_default().extend(g.nodes.get(&t.who).map(|n| n.label.as_str()));
    }
    for ((ip, port), who) in mute.into_iter().take(5) {
        let who = if who.is_empty() { "Có chương trình".to_string() } else { who.into_iter().collect::<Vec<_>>().join(", ") };
        findings.push(Finding {
            severity: Severity::Warn,
            penalty: 5,
            title: format!("{who} gọi {ip}:{port} mà không ai trả lời"),
            node: Some(format!("peer:{ip}")),
        });
    }
    talks.truncate(talk::MAX_TALKS);
    talks
}

/// Processes outside any service: keeps those on the network and the largest few. Then says of everything how much it uses and what runs in it.
pub(crate) fn weigh(
    g: &mut Graph,
    cores: u32,
    loose: &BTreeMap<String, (String, String)>,
    used: BTreeSet<String>,
    usage: &BTreeMap<String, (u64, f64, usize)>,
    mut members: BTreeMap<String, Vec<Member>>,
) {
    let mut big: Vec<(&String, u64)> = loose.keys().map(|k| (k, usage[k].0)).collect();
    big.sort_by(|a, b| b.1.cmp(&a.1).then(a.0.cmp(b.0)));
    let keep: BTreeSet<String> = big.iter().take(MAX_LOOSE_PROCESSES).map(|x| x.0.clone()).chain(used).collect();
    for (id, (name, args)) in loose {
        if keep.contains(id) {
            let n = g.node(id, Kind::Process, name);
            set(n, "command", args);
        }
    }
    for (id, (rss, cpu, count)) in usage {
        if let Some(n) = g.nodes.get_mut(id) {
            set(n, "memory", mb(*rss));
            set(n, "cpu", format!("{cpu:.1}%"));
            set(n, "processes", count);
            let mut m = members.remove(id).unwrap_or_default();
            m.sort_by(|a, b| b.rss_kb.cmp(&a.rss_kb).then(a.pid.cmp(&b.pid)));
            m.truncate(MAX_MEMBERS);
            n.members = m;
            // One busy core is 100% in ps, so scale to the whole machine.
            n.load = Some((cpu / cores.max(1) as f64).min(100.0));
        }
    }
}

/// What the machine calls its system.
fn system(raw: &str) -> &str {
    raw.lines().find_map(|l| l.strip_prefix("system=")).unwrap_or("")
}
/// The raw scan of something this program cannot read, such as a Mac or a BSD machine.
pub fn other_system(raw: &str) -> Option<&str> {
    Some(system(raw)).filter(|s| !matches!(*s, "Linux" | "Windows" | ""))
}

pub fn parse(raw: &str, taken_at: u64) -> Snapshot {
    if system(raw) == "Windows" {
        return crate::win::parse(raw, taken_at);
    }
    let mut secs = sections(raw);
    if let Some((body, code)) = secs.get("sock").and_then(|s| Some((from_kernel(&s.body)?, s.code))) {
        for n in ["listen", "conn"] {
            secs.insert(n.into(), Section { body: body.clone(), code });
        }
    }
    let body = |n: &str| secs.get(n).map(|s| s.body.as_str()).unwrap_or("");
    let status = |n: &str| status_of(secs.get(n), secs.contains_key(CUT));
    let mut g = Graph::default();
    let mut groups: BTreeMap<String, GroupStatus> = BTreeMap::new();
    let mut findings: Vec<Finding> = Vec::new();

    // Host
    let mut host = Host::default();
    let mut uid = String::new();
    let mut me = "";
    let mut shmem = 0;
    let mut hz = 100.0;
    // The container ids every process of this server carries, when the server is a container itself.
    let mut own_box: Vec<&str> = Vec::new();
    for l in body("host").lines() {
        // No server has a million terabytes. A line that says so is broken, and must not spoil the sums.
        let kb = |v: &str| v.split_whitespace().next().and_then(|x| x.parse().ok()).filter(|kb| *kb < 1 << 50).unwrap_or(0);
        if let Some((k, v)) = l.split_once('=') {
            match k {
                "hostname" => host.hostname = v.into(),
                "kernel" => host.kernel = v.into(),
                "cores" => host.cores = v.parse().unwrap_or(0),
                "uptime" => host.uptime_s = v.split('.').next().and_then(|x| x.parse().ok()).unwrap_or(0),
                "loadavg" => host.load1 = v.split_whitespace().next().and_then(float).unwrap_or(0.0),
                "uid" => uid = v.into(),
                "sid" => me = v,
                "visitor" => host.visitor = v.strip_prefix("::ffff:").unwrap_or(v).into(),
                "init" => {
                    own_box = v.split(|c: char| !c.is_ascii_hexdigit()).filter(|p| p.len() == 64).collect();
                    host.boxed = !own_box.is_empty() || v.contains(":/lxc");
                }
                "hz" => hz = float(v).filter(|x| *x > 0.0).unwrap_or(100.0),
                "now" => {
                    let (t, z) = v.split_once(' ').unwrap_or((v, ""));
                    host.now = t.parse().unwrap_or(0);
                    host.tz = z.into();
                }
                "PRETTY_NAME" => host.os = v.trim_matches('"').into(),
                _ => {}
            }
        } else if let Some((k, v)) = l.split_once(':') {
            match k {
                "MemTotal" => host.mem_total_kb = kb(v),
                "MemAvailable" => host.mem_available_kb = kb(v),
                "MemFree" => host.mem_free_kb = kb(v),
                "Buffers" | "Cached" | "SReclaimable" => host.mem_cache_kb += kb(v),
                // Shared memory is counted inside Cached but cannot be handed back.
                "Shmem" => shmem = kb(v),
                "SwapTotal" => host.swap_total_kb = kb(v),
                "SwapFree" => host.swap_free_kb = kb(v),
                _ => {}
            }
        }
    }
    host.mem_cache_kb = host.mem_cache_kb.saturating_sub(shmem);
    if host.mem_available_kb == 0 {
        // Kernels before 3.14 do not say it; free memory plus what the cache can hand back comes close.
        host.mem_available_kb = host.mem_free_kb + host.mem_cache_kb;
    }
    let (c1, c2) = (Counters::read(body("c1")), Counters::read(body("c2")));
    let secs_apart = c2.now - c1.now;
    if secs_apart > 0.05 {
        for (name, b) in &c2.cpu {
            let Some(a) = c1.cpu.get(name) else { continue };
            let total = b.0 - a.0;
            let p = if total > 0.0 { ((1.0 - (b.1 - a.1) / total) * 1000.0).round() / 10.0 } else { 0.0 };
            let p = p.clamp(0.0, 100.0);
            if name.is_none() {
                host.cpu_pct = Some(p)
            } else {
                host.core_pct.push(p)
            }
        }
        let rate = |a: f64, b: f64| ((b - a).max(0.0) / secs_apart).round();
        for (name, b) in &c2.net {
            let virt =
                ["lo", "veth", "br-", "docker", "cni", "flannel", "cali", "virbr", "ifb", "dummy", "tunl", "sit"].iter().any(|p| name.starts_with(p));
            if let (Some(a), false) = (c1.net.get(name), virt) {
                host.nics.push(Nic { name: name.clone(), addresses: vec![], rx_bps: rate(a.0, b.0), tx_bps: rate(a.1, b.1) });
            }
        }
        for (name, b) in &c2.disk {
            if let Some(a) = c1.disk.get(name) {
                // /proc/diskstats counts 512-byte sectors, and busy time in milliseconds.
                let busy = ((b.2 - a.2) / secs_apart / 10.0).clamp(0.0, 100.0);
                host.disks.push(Disk {
                    name: name.clone(),
                    read_bps: rate(a.0, b.0) * 512.0,
                    write_bps: rate(a.1, b.1) * 512.0,
                    busy_pct: (busy * 10.0).round() / 10.0,
                    mounts: vec![],
                });
            }
        }
    }
    groups.insert("host".into(), status("host"));
    for l in body("addr").lines() {
        let f: Vec<&str> = l.split_whitespace().collect();
        if f.len() > 3 && f[2].starts_with("inet") && f[1] != "lo" {
            let ip = f[3].split('/').next().unwrap_or("").to_string();
            if let Some(n) = host.nics.iter_mut().find(|n| n.name == f[1].split('@').next().unwrap_or("")) {
                n.addresses.push(ip.clone());
            }
            host.addresses.push(ip);
        }
    }

    // Containers first: processes and ports are attached to them.
    let mut ctr_status = status("ctr");
    let mut by_id: HashMap<String, String> = HashMap::new();
    let mut published: HashMap<(String, String), (String, String)> = HashMap::new();
    // The same doors from the inside: container and its port, to the port out here.
    let mut doors: HashMap<(String, String), String> = HashMap::new();
    let mut ips: HashMap<String, String> = HashMap::new();
    let mut sources: Vec<(String, String)> = Vec::new();
    let mut pods = kube::read(body("kube"));
    if ctr_status == GroupStatus::Ok {
        for l in body("ctr").lines() {
            let f: Vec<&str> = l.splitn(5, '|').collect();
            if f.len() != 5 {
                continue;
            }
            // Older clusters still run their pods through Docker: k8s_CONTAINER_POD_NAMESPACE_UID_ATTEMPT
            let pod: Vec<&str> = f[1].strip_prefix("k8s_").map(|x| x.split('_').collect()).filter(|x: &Vec<&str>| x.len() == 5).unwrap_or_default();
            if pod.first() == Some(&"POD") {
                pods.frames.insert(f[0].into());
                continue;
            }
            let id = format!("ctr:{}", f[1]);
            by_id.insert(f[0].into(), id.clone());
            let n = g.node(&id, Kind::Container, f[1]);
            if let [name, pod, ns, ..] = pod[..] {
                let app = kube::app(pod, &host.hostname).0;
                n.label = if app == name { app.into() } else { format!("{app}/{name}") };
                for (k, v) in [("pod", pod), ("namespace", ns), ("app", app), ("container", name)] {
                    set(n, k, v);
                }
            }
            set(n, "id", f[0].get(..12).unwrap_or(f[0]));
            set(n, "image", f[2]);
            set(n, "state", f[3]);
            set(n, "status", f[4]);
        }
        for l in body("ctrx").lines() {
            let f: Vec<&str> = l.splitn(4, '|').collect();
            let Some(id) = f.first().and_then(|i| by_id.get(*i)).cloned() else { continue };
            if f.len() != 4 {
                ctr_status = GroupStatus::Partial;
                continue;
            }
            if let Some(n) = g.nodes.get_mut(&id) {
                // How often it was started again, then the addresses it has.
                let mut w = f[1].split_whitespace();
                set(n, "restarts", w.next().unwrap_or(""));
                ips.extend(w.map(|ip| (ip.to_string(), id.clone())));
            }
            if let Ok(serde_json::Value::Object(ports)) = serde_json::from_str(f[2]) {
                for (inner, binds) in ports {
                    let (port, proto) = inner.split_once('/').unwrap_or((&inner, "tcp"));
                    for b in binds.as_array().into_iter().flatten() {
                        if let Some(p) = b["HostPort"].as_str().filter(|p| !p.is_empty()) {
                            published.insert((proto.into(), p.into()), (id.clone(), scope(b["HostIp"].as_str().unwrap_or(""))));
                            if proto == "tcp" {
                                doors.insert((id.clone(), port.into()), p.into());
                            }
                        }
                    }
                }
            }
            if let Ok(serde_json::Value::Array(mounts)) = serde_json::from_str(f[3]) {
                for m in mounts {
                    let src = m["Source"].as_str().unwrap_or("");
                    let name = m["Name"].as_str().filter(|n| !n.is_empty());
                    let vid = name.map(|n| format!("vol:{n}")).unwrap_or_else(|| format!("bind:{src}"));
                    let n = g.node(&vid, Kind::Volume, name.unwrap_or(src));
                    set(n, "type", if name.is_some() { "volume" } else { "bind mount" });
                    set(n, "path", src);
                    g.edge(&id, &vid, "uses");
                    if src.ends_with("/docker.sock") {
                        findings.push(Finding {
                            severity: Severity::Info,
                            penalty: 0,
                            title: format!("Container {} được gắn docker.sock, tức là có quyền gần như root", &id[4..]),
                            node: Some(id.clone()),
                        });
                    }
                    sources.push((vid, src.into()));
                }
            }
        }
        if !by_id.is_empty() && status("ctrx") != GroupStatus::Ok {
            ctr_status = GroupStatus::Partial;
        }
    }
    // Containers of pods, which Docker knows nothing about
    if status("kube") == GroupStatus::Ok {
        // Without the runtime only the names are known, and what runs right now.
        let alive: HashSet<&str> = if pods.heard { HashSet::new() } else { body("proc").lines().flat_map(container_ids).collect() };
        let mut seen = HashSet::new();
        let shown: Vec<&kube::Boxed> = pods
            .boxes
            .iter()
            .filter(|b| if pods.heard { !b.done(host.now) } else { alive.contains(b.id.as_str()) })
            .filter(|b| seen.insert((&b.ns, &b.pod, &b.name)))
            .collect();
        let names = kube::labels(&shown, &host.hostname);
        for b in &shown {
            let id = format!("ctr:{}/{}/{}", b.ns, b.pod, b.name);
            by_id.insert(b.id.clone(), id.clone());
            let n = g.node(&id, Kind::Container, &names[&(b.ns.clone(), b.pod.clone(), b.name.clone())]);
            let app = kube::app(&b.pod, &host.hostname).0;
            for (k, v) in [
                ("id", b.id.get(..12).unwrap_or(&b.id)),
                ("pod", &b.pod),
                ("namespace", &b.ns),
                ("app", app),
                ("container", &b.name),
                ("image", &b.image),
            ] {
                if !v.is_empty() {
                    set(n, k, v);
                }
            }
            if pods.heard {
                let (state, status) = b.told(host.now);
                set(n, "state", state);
                set(n, "status", status);
                set(n, "restarts", b.attempt);
                if b.state == "exited" && !b.why.is_empty() {
                    set(n, "reason", &b.why);
                }
            }
        }
        for (ns, pod, at) in pods.empty.iter().filter(|x| host.now - x.2 > 120) {
            let app = kube::app(pod, &host.hostname).0;
            let n = g.node(&format!("ctr:{ns}/{pod}/"), Kind::Container, app);
            for (k, v) in [
                ("pod", pod.as_str()),
                ("namespace", ns),
                ("app", app),
                ("state", "waiting"),
                ("status", &format!("Waiting {}", kube::since(host.now - at))),
            ] {
                set(n, k, v);
            }
        }
        ctr_status = match ctr_status {
            _ if !pods.heard => GroupStatus::Partial,
            GroupStatus::Missing => GroupStatus::Ok,
            s => s,
        };
    }
    groups.insert("containers".into(), ctr_status);

    // Services
    let svc_status = status("svc");
    if svc_status == GroupStatus::Ok {
        for l in body("svc").lines() {
            let f: Vec<&str> = l.trim_start_matches(|c: char| !c.is_ascii_alphanumeric()).split_whitespace().collect();
            if f.len() < 4 || !f[0].ends_with(".service") || (f[3] != "running" && f[2] != "failed") {
                continue;
            }
            let n = g.node(&format!("svc:{}", f[0]), Kind::Service, f[0].trim_end_matches(".service"));
            set(n, "state", f[3]);
            set(n, "description", f[4..].join(" "));
        }
    }

    // Processes, folded into the service or container that owns them
    let mut procs: HashMap<u32, String> = HashMap::new();
    let mut loose: BTreeMap<String, (String, String)> = BTreeMap::new();
    let mut usage: BTreeMap<String, (u64, f64, usize)> = BTreeMap::new();
    let mut members: BTreeMap<String, Vec<Member>> = BTreeMap::new();
    let mut hidden = false;
    // The connection the scan came through. A terminal opened next to it is as much part of the visit as the scan is;
    // what somebody starts in that terminal is not, so only the shell itself is left out.
    let door = body("proc").lines().find_map(|l| {
        let f: Vec<&str> = l.split_whitespace().take(3).collect();
        (f.len() == 3 && f[1] == me).then(|| f[2]).filter(|p| !matches!(*p, "0" | "1"))
    });
    for l in body("proc").lines() {
        let (sid, mut rest) = l.trim_start().split_once(char::is_whitespace).unwrap_or((l, ""));
        if sid == me {
            continue; // the scan itself
        }
        rest = rest.trim_start();
        let mut f = [""; 8];
        for x in f.iter_mut() {
            let (a, b) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
            *x = a;
            rest = b.trim_start();
        }
        let (Ok(pid), Ok(ppid)) = (f[0].parse::<u32>(), f[1].parse::<u32>()) else { continue };
        if pid == 2 || ppid == 2 {
            continue; // kernel threads
        }
        if door == Some(f[1]) && f[0] == sid {
            continue;
        }
        let args = redact::args(rest);
        let owner = if let Some(c) = container_ids(f[7]).find(|c| !own_box.contains(c)) {
            match by_id.get(c) {
                Some(id) => id.clone(),
                // It holds the network of a pod open and does nothing else.
                None if pods.frames.contains(c) || f[7].contains("kubepods") && args == "/pause" => "ctr:frame".into(),
                None => {
                    hidden = true;
                    let id = format!("ctr:{}", &c[..12]);
                    if !g.nodes.contains_key(&id) {
                        // Without docker's own list, the first program inside is the best name there is.
                        let prog = rest.split_whitespace().next().unwrap_or("?").rsplit('/').next().unwrap_or("?").trim_end_matches(':').to_string();
                        let n = g.node(&id, Kind::Container, &format!("{prog} ({})", &c[..6]));
                        set(n, "id", &c[..12]);
                        set(n, "note", if f[7].contains("kubepods") { "Container của Kubernetes" } else { "Thiếu quyền đọc chi tiết" });
                    }
                    id
                }
            }
        } else if let Some(s) = service_name(f[7]) {
            let id = format!("svc:{s}");
            g.node(&id, Kind::Service, s.trim_end_matches(".service"));
            id
        } else {
            let prog = rest.split_whitespace().next().unwrap_or("?").trim_start_matches('-').trim_end_matches(':');
            let name = prog.rsplit('/').next().unwrap_or(prog).to_string();
            let id = format!("proc:{name}");
            loose.entry(id.clone()).or_insert((name, args.clone()));
            id
        };
        // ps only knows the average since the process started; the two samples give the load now.
        let cpu = match (c1.proc.get(&pid), c2.proc.get(&pid)) {
            (Some(a), Some(b)) if secs_apart > 0.05 => ((b - a).max(0.0) / hz / secs_apart * 1000.0).round() / 10.0,
            _ => float(f[4]).unwrap_or(0.0),
        };
        let rss: u64 = f[5].parse().ok().filter(|kb| *kb < 1 << 50).unwrap_or(0);
        let threads: u32 = f[6].parse().unwrap_or(1);
        let state = f[3].chars().next().unwrap_or('?').to_string();
        *host.states.entry(state.clone()).or_default() += 1;
        host.threads = host.threads.saturating_add(threads);
        let short = rest.split_whitespace().next().unwrap_or("?").trim_end_matches(':').trim_start_matches('-');
        members.entry(owner.clone()).or_default().push(Member {
            pid,
            name: short.rsplit('/').next().unwrap_or(short).into(),
            user: f[2].into(),
            state,
            cpu,
            rss_kb: rss,
            threads,
        });
        let u = usage.entry(owner.clone()).or_default();
        *u = (u.0 + rss, u.1 + cpu, u.2 + 1);
        if let Some(n) = g.nodes.get_mut(&owner) {
            n.detail.entry("command".into()).or_insert(args);
            n.detail.entry("user".into()).or_insert(f[2].into());
        }
        procs.insert(pid, owner);
    }
    // systemctl may be closed to this account while the control groups still name the services.
    let svc_status =
        if svc_status != GroupStatus::Ok && g.nodes.values().any(|n| n.kind == Kind::Service) { GroupStatus::Partial } else { svc_status };
    groups.insert("services".into(), svc_status);
    host.process_count = procs.len();
    let mut proc_status = status("proc");
    if proc_status == GroupStatus::Ok && procs.is_empty() {
        proc_status = GroupStatus::Failed;
    }
    // hidepid: an ordinary account that cannot see pid 1 sees only itself.
    if proc_status == GroupStatus::Ok && !procs.contains_key(&1) && uid != "0" {
        proc_status = GroupStatus::Partial;
    }
    if status("kube") == GroupStatus::Ok {
        const KUBELET: [&str; 8] = ["kubelet", "k3s", "k3s-server", "k3s-agent", "rke2", "k0s", "kubelite", "hyperkube"];
        let runs = members.values().flatten().any(|m| KUBELET.contains(&m.name.as_str()));
        kube::findings(&pods, host.now, if runs || proc_status == GroupStatus::Ok { Some(runs) } else { None }, &mut findings);
    }
    groups.insert("processes".into(), proc_status);
    if hidden && groups["containers"] == GroupStatus::Ok {
        groups.insert("containers".into(), GroupStatus::Partial);
    }

    // The address of every container that has a network of its own
    ips.extend({
        let of = who_talks(&by_id, &g, &usage);
        body("talk")
            .lines()
            .filter_map(|l| l.strip_prefix("ip ")?.split_once(' '))
            .filter_map(|(ids, ip)| Some((ip.to_string(), of(ids)?)))
            .collect::<Vec<_>>()
    });

    let mut used: BTreeSet<String> = BTreeSet::new();
    // Listening ports
    let mut listening: HashMap<String, Vec<(String, String)>> = HashMap::new();
    let mut listen_status = status("listen");
    let reach = |sc: &str| match sc {
        "public" => "mọi địa chỉ".to_string(),
        "local" => "chỉ trong máy (localhost)".to_string(),
        a => a.to_string(),
    };
    for l in body("listen").lines() {
        let Some(x) = socket(l).filter(|x| matches!(x.state, "LISTEN" | "UNCONN")) else { continue };
        let Some((addr, port)) = split_addr(x.here) else { continue };
        let (proto, sc) = (x.proto, scope(&addr));
        let id = format!("port:{proto}:{sc}:{port}");
        let owners: BTreeSet<String> = match published.get(&(proto.into(), port.clone())) {
            Some((c, _)) => [c.clone()].into(),
            None => {
                // Behind ssh.socket and the like, systemd opened the port and still holds it. Who answers there is the service.
                let mut who = pids(l);
                if who.iter().any(|p| *p != 1) {
                    who.retain(|p| *p != 1);
                }
                who.iter().filter_map(|p| procs.get(p)).cloned().collect()
            }
        };
        let n = g.node(&id, Kind::Port, &format!("{port}/{proto}"));
        set(n, "address", reach(&sc));
        // Whom the kernel has let in and the program has not picked up yet. Once there is no room left, every new caller is dropped.
        // The kernel's own table does not say how much room there is.
        let (wait, room) = x.queue;
        if x.state == "LISTEN" && wait > 0.0 {
            let full = room > 0.0 && wait > room;
            set(n, "waiting", format!("{wait}{}", if full { ", đã đầy" } else { "" }));
            if full {
                findings.push(Finding {
                    severity: Severity::Crit,
                    penalty: 15,
                    title: format!("Port {port} đã đầy hàng chờ ({wait} kết nối): chương trình không nhận thêm, ai gọi vào cũng bị treo"),
                    node: Some(id.clone()),
                });
            }
        }
        if owners.is_empty() && uid != "0" {
            set(n, "owner", "Thiếu quyền đọc chi tiết");
            if listen_status == GroupStatus::Ok {
                listen_status = GroupStatus::Partial;
            }
        }
        for o in owners {
            used.insert(o.clone());
            g.edge(&id, &o, "listens");
        }
        if proto == "tcp" {
            listening.entry(port).or_default().push((addr, id));
        }
    }
    // Docker may lead visitors into a container without any program listening out here.
    for ((proto, port), (c, sc)) in published {
        if g.nodes.values().any(|n| n.kind == Kind::Port && n.label == format!("{port}/{proto}")) {
            continue;
        }
        let id = format!("port:{proto}:{sc}:{port}");
        set(g.node(&id, Kind::Port, &format!("{port}/{proto}")), "address", reach(&sc));
        used.insert(c.clone());
        g.edge(&id, &c, "listens");
        if proto == "tcp" {
            listening.entry(port).or_default().push((if sc == "public" { String::new() } else { sc }, id));
        }
    }
    // The kernel may also hand a port on to pods.
    for w in &pods.doors {
        let sc = if w.ip.is_empty() { "public".to_string() } else { scope(&w.ip) };
        let id = format!("port:{}:{sc}:{}", w.proto, w.port);
        let n = g.node(&id, Kind::Port, &format!("{}/{}", w.port, w.proto));
        set(n, "address", reach(&sc));
        if !w.name.is_empty() {
            set(n, "service", &w.name);
        }
        for (ip, port) in w.to.iter().filter_map(|x| split_addr(x)) {
            if let Some(c) = ips.get(&ip) {
                used.insert(c.clone());
                g.edge(&id, c, "listens");
                doors.entry((c.clone(), port)).or_insert(w.port.clone());
            }
        }
        if w.proto == "tcp" {
            listening.entry(w.port.clone()).or_default().push((if sc == "public" { String::new() } else { sc }, id));
        }
    }
    groups.insert("network".into(), listen_status);

    // Connections: who talks to whom
    let heard = {
        let known = talk::Known { own: &host.addresses, procs: &procs, listening: &listening, published: &doors, ways: &pods.services, ips };
        talk::read(body("conn"), body("wait"), &talk::patient(body("talk"), body("late")), known, who_talks(&by_id, &g, &usage))
    };
    let talks = draw_talks(heard, &mut host, &mut g, &mut used, &mut findings);
    groups.insert("connections".into(), status("conn"));

    weigh(&mut g, host.cores, &loose, used, &usage, members);

    // Storage
    let below = Below::new(body("dm"));
    let mut mounts: Vec<String> = Vec::new();
    let mut seen: BTreeSet<String> = BTreeSet::new();
    let mut rows: Vec<Vec<&str>> = body("df").lines().skip(1).map(|l| l.split_whitespace().collect()).filter(|f: &Vec<&str>| f.len() >= 7).collect();
    rows.sort_by_key(|f| f[6].len());
    for f in rows {
        let mp = f[6..].join(" ");
        let virt = matches!(f[1], "tmpfs" | "devtmpfs" | "overlay" | "squashfs" | "efivarfs" | "ramfs");
        if (virt && mp != "/") || !seen.insert(f[0].into()) {
            continue;
        }
        let id = format!("mnt:{mp}");
        let n = g.node(&id, Kind::Mount, &mp);
        set(n, "device", f[0]);
        set(n, "filesystem", f[1]);
        set(n, "size", mb(f[2].parse().unwrap_or(0)));
        set(n, "used", f[5]);
        n.load = pct(f[5]).map(f64::from);
        let on = below.drives(f[0].rsplit('/').next().unwrap_or(""));
        for d in host.disks.iter_mut().filter(|d| on.contains(d.name.as_str())) {
            d.mounts.push(mp.clone());
            // Drawn at the first drive; the others get a line to it.
            match n.detail.get("disk").cloned() {
                None => set(n, "disk", &d.name),
                Some(first) => {
                    let more = n.detail.get("disks").cloned().unwrap_or(first);
                    set(n, "disks", format!("{more}, {}", d.name));
                }
            }
        }
        mounts.push(mp);
    }
    for l in body("inode").lines().skip(1) {
        let f: Vec<&str> = l.split_whitespace().collect();
        if f.len() >= 6 && pct(f[4]).is_some() {
            if let Some(n) = g.nodes.get_mut(&format!("mnt:{}", f[5..].join(" "))) {
                set(n, "inodes_used", f[4]);
            }
        }
    }
    // Shares over the network: exit code, type, source, address, place, then the numbers or what went wrong
    for l in body("share").lines() {
        let f: Vec<&str> = l.splitn(6, ' ').collect();
        if f.len() < 5 {
            continue;
        }
        let (mp, said) = (unescape(f[4]), f.get(5).copied().unwrap_or("").trim());
        let n = g.node(&format!("mnt:{mp}"), Kind::Mount, &mp);
        set(n, "device", share_source(f[2]));
        set(n, "filesystem", f[1]);
        set(n, "server", share_host(f[1], f[2], f[3]));
        let x: Vec<u64> = said.split(' ').map_while(|v| v.parse().ok()).collect();
        match (f[0], &x[..]) {
            ("0", [unit, all, free, left, files, spare]) => {
                let part = |used: u64, of: u64| (used as f64 / of as f64 * 100.0).ceil().min(100.0);
                let used = all.saturating_sub(*free);
                if used.saturating_add(*left) > 0 {
                    n.load = Some(part(used, used.saturating_add(*left)));
                    set(n, "size", mb(all.saturating_mul(*unit) / 1024));
                    set(n, "used", format!("{}%", n.load.unwrap_or(0.0)));
                }
                if *files > 0 {
                    set(n, "inodes_used", format!("{}%", part(files.saturating_sub(*spare), *files)));
                }
            }
            ("124" | "137" | "143", _) => set(n, "problem", SILENT),
            // Somebody else's share, which this account may not look at.
            _ if said.is_empty() || said.contains("ermission denied") || said.contains("not permitted") => {}
            _ => set(n, "problem", said.rsplit(": ").next().unwrap_or(said).chars().take(100).collect::<String>()),
        }
        mounts.push(mp);
    }
    for l in body("ro").lines() {
        let (mp, wanted) = l.split_once(' ').unwrap_or((l, "-"));
        if let Some(n) = g.nodes.get_mut(&format!("mnt:{}", unescape(mp))) {
            // A CD is read-only whatever fstab says; these take writes unless told otherwise.
            let writes = matches!(n.detail.get("filesystem").map_or("", |t| t), "ext2" | "ext3" | "ext4" | "xfs" | "btrfs" | "f2fs" | "jfs" | "vfat");
            let locked = wanted == "!" || writes && wanted == "rw";
            set(n, "read_only", if locked { "locked" } else { "yes" });
        }
    }
    for (vid, src) in sources {
        let under = |m: &&String| m.as_str() == "/" || src == **m || src.starts_with(&format!("{m}/"));
        if let Some(m) = mounts.iter().filter(under).max_by_key(|m| m.len()) {
            g.edge(&vid, &format!("mnt:{m}"), "stored_on");
        }
    }
    // df exits 1 when it skips one unreadable mount but still lists the rest.
    let mut st = status("df");
    if st != GroupStatus::Ok && !mounts.is_empty() {
        st = GroupStatus::Partial;
    }
    groups.insert("storage".into(), st);

    // Idle drives with nothing mounted are noise.
    host.disks.retain(|d| !d.mounts.is_empty() || d.busy_pct > 0.0);

    // Log
    let log = body("log");
    let mut st = status("log");
    if log.contains("insufficient permissions") {
        st = GroupStatus::Denied;
    } else if st == GroupStatus::Ok && log.contains("not seeing messages") {
        st = GroupStatus::Partial;
    } else if log.contains("No journal files were found") {
        st = GroupStatus::Missing;
    }
    groups.insert("logs".into(), st);

    // In the server's own words, so that "could not read" is never the whole story.
    let mut reasons = BTreeMap::new();
    for (group, section) in [
        ("network", "listen"),
        ("connections", "conn"),
        ("processes", "proc"),
        ("services", "svc"),
        ("storage", "df"),
        ("containers", "ctr"),
        ("logs", "log"),
    ] {
        if matches!(groups[group], GroupStatus::Ok | GroupStatus::Missing | GroupStatus::Timeout) || status(section) == GroupStatus::Ok {
            continue;
        }
        // Where the shell itself gave up, its own complaint is the reason for everything it did not reach.
        let own = if secs.contains_key(section) { body(section) } else { "" };
        if let Some(l) = own.lines().chain(body(SAID).lines()).map(str::trim).find(|l| !l.is_empty()) {
            let l = redact::line(l, &mut 0);
            reasons.insert(group.to_string(), l[..l.floor_char_boundary(200)].to_string());
        }
    }

    // Edges to nodes that were folded away are dropped.
    let nodes = &g.nodes;
    g.edges.retain(|e, _| nodes.contains_key(&e.0) && nodes.contains_key(&e.1));

    let health = health::score(&host, &mut g.nodes, &groups, log, findings);
    Snapshot {
        schema: 3,
        taken_at,
        host,
        groups,
        reasons,
        // Half a list would look as if the rest had been deleted.
        marks: if status("marks") == GroupStatus::Ok { marks(body("marks")) } else { Marks::default() },
        nodes: g.nodes.into_values().collect(),
        edges: g.edges.into_iter().map(|((from, to, kind), count)| Edge { from, to, kind, count }).collect(),
        talks,
        health,
    }
}

#[cfg(test)]
mod tests {
    use super::{from_kernel, kernel_addr, kernel_ip, pids, share_host, share_source, socket, whole_disk, Below};
    #[test]
    fn reads_the_kernel_tables_without_ss() {
        for (hex, there) in [
            ("0100007F:1F90", "127.0.0.1:8080"),
            ("00000000000000000000000001000000:0050", "[::1]:80"),
            ("0000000000000000FFFF00000100000A:0050", "10.0.0.1:80"),
        ] {
            assert_eq!(kernel_addr(hex).as_deref(), Some(there));
        }
        for (ip, hex) in [("10.77.0.1", "01004D0A"), ("fd00::5", "000000FD000000000000000005000000")] {
            assert_eq!(kernel_ip(ip.parse().unwrap()), hex);
        }
        let own = "users:((\"nginx\",pid=12,fd=6))";
        let sock = format!(
            "@tcp\ntcp 0A 00000000:00000003 00000000:0050 00000000:0000 {own}\ntcp 06 00000000:00000000 0100007F:0050 0100007F:C000 \n\
             @udp6\nudp6 07 00000000:00000000 00000000000000000000000001000000:0035 00000000000000000000000000000000:0000 \ntotal 0A 1\n"
        );
        assert_eq!(
            from_kernel(&sock).unwrap(),
            format!("tcp LISTEN 3 0 0.0.0.0:80 0.0.0.0:0 {own}\ntcp TIME-WAIT 0 0 127.0.0.1:80 127.0.0.1:49152 \nudp UNCONN 0 0 [::1]:53 [::]:0 \ntotal LISTEN 1\n")
        );
        // An empty table is an answer, no table is none.
        assert_eq!((from_kernel("@tcp\n"), from_kernel("")), (Some(String::new()), None));
    }
    /// ss leaves out the columns that were asked for.
    #[test]
    fn every_form_of_ss() {
        for (l, proto, state) in [
            ("udp   UNCONN 0      7      127.0.0.1%lo:53   0.0.0.0:*    users:((\"a\",pid=5,fd=1),(\"b\",pid=6,fd=1))", "udp", "UNCONN"),
            ("LISTEN 0 7 127.0.0.1%lo:53 *:* users:((\"a\",5,1),(\"b\",6,1)) uid:101 ino:12 sk:3 cgroup:/x", "", "LISTEN"),
            ("0 7 127.0.0.1%lo:53 10.0.0.9:4000", "", ""),
        ] {
            let x = socket(l).unwrap();
            assert_eq!((x.proto, x.state, x.queue, x.here), (proto, state, (0.0, 7.0), "127.0.0.1%lo:53"));
            assert_eq!(pids(l).len(), if l.contains("users") { 2 } else { 0 });
        }
        for l in ["", "total ESTAB 9000", "State Recv-Q Send-Q Local Address:Port Peer Address:Port", "\t cubic rto:204 rtt:1.5/0.7 mss:1448 cwnd:10"]
        {
            assert!(socket(l).is_none(), "{l}");
        }
    }
    #[test]
    fn who_holds_a_share() {
        for (kind, source, addr, host) in [
            ("nfs4", "nas01:/data", "10.0.0.5", "nas01, 10.0.0.5"),
            ("nfs4", "10.0.0.5:/data", "10.0.0.5", "10.0.0.5"),
            ("nfs", "[fd00::5]:/data", "fd00::5", "fd00::5"),
            ("cifs", "//nas01/chung", "-", "nas01"),
            ("fuse.sshfs", "an@nas01:/home/an", "-", "nas01"),
            ("fuse.davfs2", "https://nas01/dav", "-", "nas01"),
            ("ceph", "10.0.0.1:6789,10.0.0.2:6789:/", "-", "10.0.0.1"),
            // A nickname in somebody's settings, and programs that only give their own name
            ("fuse.rclone", "gdrive:sao-luu", "-", ""),
            ("fuse.s3fs", "s3fs", "-", ""),
        ] {
            assert_eq!(share_host(kind, source, addr), host, "{source}");
        }
        for (raw, shown) in [
            ("nas01:/anh\\040chụp", "nas01:/anh chụp"),
            ("an:matkhau@nas01:/x", "an:***@nas01:/x"),
            ("curlftpfs#ftp://an:matkhau@nas01/", "curlftpfs#ftp://an:***@nas01/"),
            ("an@nas01:/x", "an@nas01:/x"),
        ] {
            assert_eq!(share_source(raw), shown);
        }
    }
    #[test]
    fn partition_names() {
        for (p, d) in [
            ("nvme0n1p2", "nvme0n1"),
            ("nvme0n1", "nvme0n1"),
            ("sda1", "sda"),
            ("sda", "sda"),
            ("mmcblk0p1", "mmcblk0"),
            ("vdb", "vdb"),
            ("xvda1", "xvda"),
        ] {
            assert_eq!(whole_disk(p), d);
        }
    }
    #[test]
    fn drives_below_lvm_raid_and_luks() {
        let b = Below::new(
            "/sys/block/dm-0/dm/name:rhel-root\n/sys/block/dm-1/dm/name:luks-home\n/sys/block/dm-0/slaves/sda3\n/sys/block/dm-0/slaves/sdb1\n\
             /sys/block/dm-1/slaves/md0\n/sys/block/md0/slaves/nvme0n1p2\n/sys/block/md0/slaves/nvme1n1p2",
        );
        let on = |d| b.drives(d).into_iter().collect::<Vec<_>>().join(" ");
        assert_eq!(on("rhel-root"), "sda sdb");
        assert_eq!(on("luks-home"), "nvme0n1 nvme1n1");
        assert_eq!(on("md0p1"), "nvme0n1 nvme1n1");
        assert_eq!(on("nvme0n1p1"), "nvme0n1");
        assert_eq!(on("sda1"), "sda");
    }
}
