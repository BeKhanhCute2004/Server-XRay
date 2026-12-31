//! What is different between two scans of one server, in the order a person would want to know it.
//! Things one of the scans could not see are never reported as changes.

use crate::health::looping;
use crate::model::*;
use crate::parse::MAX_CONNECTIONS;
use crate::win::PROGRAMS;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum How {
    Added,
    Removed,
    Changed,
}

/// Also the order in which equally serious changes are listed.
#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
#[serde(rename_all = "snake_case")]
pub enum Group {
    Problem,
    Machine,
    Access,
    Service,
    Container,
    Port,
    Storage,
    Config,
    Package,
    Process,
    Peer,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Change {
    pub how: How,
    pub group: Group,
    /// The place to open; for something in the picture also the id of its node.
    pub id: Option<String>,
    pub title: String,
    pub before: String,
    pub after: String,
    /// When it happened by the server's clock, if the server kept that.
    pub at: Option<i64>,
    pub severity: Severity,
}

/// A number that moves all the time, so it is shown side by side and never called a change.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Meter {
    pub label: String,
    pub before: String,
    pub after: String,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Diff {
    pub from: u64,
    pub to: u64,
    pub changes: Vec<Change>,
    pub meters: Vec<Meter>,
    /// What could not be compared, and why.
    pub notes: Vec<String>,
}

/// Started by a person or by another program for a moment; coming and going is their nature.
const PASSING: &str = "bash sh zsh fish dash ash ssh sshd sshd-session sshd-auth sudo su sleep ps top htop less more vim vi nano man cat tail grep curl wget scp sftp-server login (sd-pam)";
/// Services that systemd starts on demand and that stop again by themselves.
const ON_DEMAND: &str = "systemd-hostnamed systemd-timedated systemd-localed packagekit PackageKit fwupd apt-daily apt-daily-upgrade man-db logrotate dnf-makecache fstrim e2scrub_all motd-news update-notifier-download snapd";

fn among(list: &str, name: &str) -> bool {
    list.split(' ').any(|x| x == name)
}

struct Out {
    list: Vec<Change>,
    notes: Vec<String>,
}
impl Out {
    #[allow(clippy::too_many_arguments)]
    fn add(
        &mut self,
        how: How,
        group: Group,
        severity: Severity,
        id: Option<&str>,
        title: impl Into<String>,
        before: impl Into<String>,
        after: impl Into<String>,
    ) {
        self.list.push(Change {
            how,
            group,
            id: id.map(Into::into),
            title: title.into(),
            before: before.into(),
            after: after.into(),
            at: None,
            severity,
        });
    }
}

fn gb(kb: u64) -> String {
    if kb >= 1048576 {
        format!("{:.1} GB", kb as f64 / 1048576.0)
    } else {
        format!("{} MB", kb / 1024)
    }
}
pub fn span(s: u64) -> String {
    match s {
        0..60 => format!("{s} giây"),
        60..3600 => format!("{} phút", s / 60),
        3600..86400 => format!("{} giờ", s / 3600),
        _ => format!("{} ngày", s / 86400),
    }
}
fn d<'a>(n: &'a Node, k: &str) -> &'a str {
    n.detail.get(k).map(String::as_str).unwrap_or("")
}
type Nodes<'a> = BTreeMap<&'a str, &'a Node>;
fn of(s: &Snapshot, k: Kind) -> Nodes<'_> {
    s.nodes.iter().filter(|n| n.kind == k).map(|n| (n.id.as_str(), n)).collect()
}
/// What a container is called wherever its pod runs: "web", though it says "web 7v25x" next to another copy
fn any_copy(n: &Node) -> &str {
    let end = d(n, "pod").rsplit('-').next().filter(|e| !e.is_empty());
    end.and_then(|e| n.label.strip_suffix(e)?.strip_suffix(' ')).unwrap_or(&n.label)
}
/// Who listens on a port, by name.
fn owners(s: &Snapshot, port: &str) -> String {
    let mut v: Vec<&str> = s
        .edges
        .iter()
        .filter(|e| e.from == port && e.kind == "listens")
        .filter_map(|e| s.nodes.iter().find(|n| n.id == e.to))
        .map(any_copy)
        .collect();
    v.sort();
    v.dedup();
    v.join(", ")
}
/// Root (or somebody who can do as much) read this scan.
fn full(s: &Snapshot) -> bool {
    windows(s) && s.groups.get("services") == Some(&GroupStatus::Ok) || s.marks.files.get("/etc/shadow").is_some_and(|f| f.sum.is_some())
}
fn windows(s: &Snapshot) -> bool {
    s.host.system == "windows"
}
fn join(parts: &[&str]) -> String {
    parts.iter().filter(|p| !p.is_empty()).copied().collect::<Vec<_>>().join(", ")
}

/// The older scan, with every pod that was replaced since then called by the name of the one that took its place. Kubernetes makes up new names
/// with each rollout, though they do the same as those before.
fn renamed(a: &Snapshot, b: &Snapshot) -> Option<Snapshot> {
    let pods = |s: &Snapshot| {
        let mut m: BTreeMap<(String, String), BTreeSet<String>> = BTreeMap::new();
        for n in s.nodes.iter().filter(|n| !d(n, "pod").is_empty()) {
            m.entry((d(n, "namespace").into(), d(n, "app").into())).or_default().insert(d(n, "pod").into());
        }
        m
    };
    let (x, y) = (pods(a), pods(b));
    let mut to: BTreeMap<String, String> = BTreeMap::new();
    for ((ns, app), old) in &x {
        let Some(new) = y.get(&(ns.clone(), app.clone())) else { continue };
        to.extend(old.difference(new).zip(new.difference(old)).map(|(p, q)| (format!("ctr:{ns}/{p}/"), format!("ctr:{ns}/{q}/"))));
    }
    if to.is_empty() {
        return None;
    }
    let call = |id: &mut String| {
        let end = id.match_indices('/').nth(1).map_or(0, |x| x.0 + 1);
        if let Some(new) = to.get(&id[..end]) {
            *id = format!("{new}{}", &id[end..]);
        }
    };
    let mut a = a.clone();
    for f in &mut a.health.findings {
        let Some(id) = &mut f.node else { continue };
        let was = a.nodes.iter().find(|n| n.id == *id).map(|n| n.label.clone()).unwrap_or_default();
        call(id);
        if let Some(n) = b.nodes.iter().find(|n| n.id == *id && !was.is_empty()) {
            f.title = f.title.replacen(&was, &n.label, 1);
        }
    }
    a.nodes.iter_mut().for_each(|n| call(&mut n.id));
    for e in &mut a.edges {
        call(&mut e.from);
        call(&mut e.to);
    }
    Some(a)
}

/// Compares two scans; the older one comes first whichever way they are given.
pub fn diff(a: &Snapshot, b: &Snapshot) -> Diff {
    let (a, b) = if a.taken_at <= b.taken_at { (a, b) } else { (b, a) };
    let settled = renamed(a, b);
    let a = settled.as_ref().unwrap_or(a);
    let gap = b.taken_at - a.taken_at;
    let mut o = Out { list: vec![], notes: vec![] };
    if a.host.hostname != b.host.hostname && !a.host.addresses.iter().any(|x| b.host.addresses.contains(x)) {
        o.notes.push(format!("Hai lần quét có vẻ của hai máy khác nhau: {} và {}.", a.host.hostname, b.host.hostname));
    }
    match (full(a), full(b)) {
        _ if a.marks.files.is_empty() || b.marks.files.is_empty() => {}
        (false, true) => o.notes.push("Lần trước đọc bằng quyền thường, lần sau bằng quyền root, nên có thứ mới thấy chứ không phải mới có.".into()),
        (true, false) => {
            o.notes.push("Lần sau đọc bằng quyền thường, lần trước bằng quyền root, nên có thứ không thấy nữa chứ chưa chắc đã mất.".into())
        }
        _ => {}
    }
    let rebooted = machine(a, b, gap, &mut o);
    // Whether a group can be compared: both scans saw it equally well.
    let mut both = |group: &str, name: &str, alike: bool| {
        let of = |s: &Snapshot| s.groups.get(group).copied().unwrap_or(GroupStatus::Failed);
        let good = |g| matches!(g, GroupStatus::Ok | GroupStatus::Partial) || (group == "containers" && g == GroupStatus::Missing);
        let (x, y) = (of(a), of(b));
        let fine = good(x) && good(y) && (!alike || x == y || x == GroupStatus::Missing || y == GroupStatus::Missing);
        let why = |g| match g {
            GroupStatus::Partial | GroupStatus::Denied => "thiếu quyền đọc",
            GroupStatus::Timeout => "đọc quá giờ",
            GroupStatus::Missing => "không có lệnh để đọc",
            _ => "không đọc được",
        };
        if !fine && !(x == y && x == GroupStatus::Missing) {
            let (when, g) = if x != GroupStatus::Ok { ("trước", x) } else { ("sau", y) };
            o.notes.push(format!("Không so được {name}: lần {when} {}.", why(g)));
        }
        (fine, x == GroupStatus::Ok && y == GroupStatus::Ok)
    };
    let (net, net_full) = both("network", "port", false);
    let (svc, _) = both("services", "service", true);
    let (ctr, _) = both("containers", "container", true);
    let (disk, _) = both("storage", "ổ đĩa", false);
    let (_, procs) = both("processes", "tiến trình", false);
    let (peer, _) = both("connections", "kết nối", false);
    if net {
        ports(a, b, net_full && (ctr || a.nodes.iter().all(|n| n.kind != Kind::Container)), &mut o);
    }
    if svc {
        services(a, b, rebooted, &mut o);
    }
    if ctr {
        containers(a, b, &mut o);
    }
    if disk {
        storage(a, b, gap, ctr, &mut o);
    }
    if procs {
        loose(a, b, &mut o);
    }
    if peer {
        peers(a, b, &mut o);
    }
    marks(a, b, &mut o);
    problems(a, b, &mut o);
    o.list.sort_by(|x, y| y.severity.cmp(&x.severity).then(x.group.cmp(&y.group)).then_with(|| x.title.cmp(&y.title)));
    Diff { from: a.taken_at, to: b.taken_at, changes: o.list, meters: meters(a, b), notes: o.notes }
}

/// True when the server was started again in between.
fn machine(a: &Snapshot, b: &Snapshot, gap: u64, o: &mut Out) -> bool {
    use How::*;
    use Severity::*;
    let (x, y) = (&a.host, &b.host);
    let rebooted = y.uptime_s > 0 && y.uptime_s.saturating_add(120) < x.uptime_s.saturating_add(gap);
    if rebooted {
        o.add(Changed, Group::Machine, Warn, Some("os"), "Máy đã khởi động lại", "", format!("chạy được {}", span(y.uptime_s)));
        if let Some(c) = o.list.last_mut().filter(|_| y.now > 0) {
            c.at = Some(y.now.saturating_sub(y.uptime_s as i64));
        }
    }
    for (title, p, q) in [("Tên máy", &x.hostname, &y.hostname), ("Hệ điều hành", &x.os, &y.os), ("Nhân Linux", &x.kernel, &y.kernel)] {
        if p != q && !p.is_empty() && !q.is_empty() {
            o.add(Changed, Group::Machine, Info, Some("os"), title, p, q);
        }
    }
    if x.cores != y.cores && x.cores > 0 && y.cores > 0 {
        o.add(Changed, Group::Machine, Info, Some("cpu"), "Số nhân CPU", x.cores.to_string(), y.cores.to_string());
    }
    // A new kernel keeps a little more or less for itself; only a different size counts.
    if x.mem_total_kb.abs_diff(y.mem_total_kb) * 50 > x.mem_total_kb.max(1) {
        o.add(Changed, Group::Machine, Info, Some("mem"), "Dung lượng RAM", gb(x.mem_total_kb), gb(y.mem_total_kb));
    }
    if x.swap_total_kb.abs_diff(y.swap_total_kb) * 50 > x.swap_total_kb.max(1) {
        o.add(Changed, Group::Machine, Info, Some("mem"), "Dung lượng swap", gb(x.swap_total_kb), gb(y.swap_total_kb));
    }
    let ips = |h: &Host| h.addresses.iter().filter(|i| !i.starts_with("fe80:")).cloned().collect::<BTreeSet<_>>();
    let (p, q) = (ips(x), ips(y));
    for i in q.difference(&p) {
        o.add(Added, Group::Machine, Info, Some("net"), format!("Địa chỉ {i}"), "", "vừa có");
    }
    for i in p.difference(&q) {
        o.add(Removed, Group::Machine, Info, Some("net"), format!("Địa chỉ {i}"), "", "không còn");
    }
    rebooted
}

fn ports(a: &Snapshot, b: &Snapshot, who: bool, o: &mut Out) {
    use How::*;
    // "tcp 5432" to the scopes it is open on, each with its node.
    let map = |s: &Snapshot| {
        let mut m: BTreeMap<(String, u32), Vec<Node>> = BTreeMap::new();
        for n in s.nodes.iter().filter(|n| n.kind == Kind::Port) {
            let mut f = n.id.splitn(3, ':');
            let (proto, port) = (f.nth(1).unwrap_or(""), n.id.rsplit(':').next().and_then(|p| p.parse().ok()).unwrap_or(0));
            // Programs that ask something over UDP hold a random port for a moment.
            if proto == "udp" && port >= 32768 {
                continue;
            }
            m.entry((proto.into(), port)).or_default().push(n.clone());
        }
        m
    };
    let (x, y) = (map(a), map(b));
    let public = |v: &[Node]| v.iter().any(|n| n.id.contains(":public:"));
    let reach = |v: &[Node]| v.iter().map(|n| d(n, "address")).collect::<BTreeSet<_>>().into_iter().collect::<Vec<_>>().join(", ");
    let own = |s: &Snapshot, v: &[Node]| {
        v.iter().map(|n| owners(s, &n.id)).filter(|w| !w.is_empty()).collect::<BTreeSet<_>>().into_iter().collect::<Vec<_>>().join(", ")
    };
    let name = |k: &(String, u32)| format!("Port {}/{}", k.1, k.0);
    for (k, v) in &y {
        let id = Some(v[0].id.as_str());
        match x.get(k) {
            None => {
                let s = if public(v) { Severity::Warn } else { Severity::Info };
                o.add(Added, Group::Port, s, id, name(k), "", join(&["mới mở", &reach(v), &own(b, v)]))
            }
            Some(u) => {
                if reach(u) != reach(v) {
                    let s = if public(v) && !public(u) { Severity::Warn } else { Severity::Info };
                    o.add(Changed, Group::Port, s, id, name(k), reach(u), reach(v));
                }
                let (p, q) = (own(a, u), own(b, v));
                if who && p != q && !p.is_empty() && !q.is_empty() {
                    o.add(Changed, Group::Port, Severity::Warn, id, format!("{} đổi chủ", name(k)), p, q);
                }
            }
        }
    }
    for (k, v) in x.iter().filter(|(k, _)| !y.contains_key(*k)) {
        let s = if public(v) { Severity::Warn } else { Severity::Info };
        o.add(Removed, Group::Port, s, Some(&v[0].id), name(k), join(&[&reach(v), &own(a, v)]), "không còn ai nghe");
    }
}

fn services(a: &Snapshot, b: &Snapshot, rebooted: bool, o: &mut Out) {
    use How::*;
    use Severity::*;
    let (x, y) = (of(a, Kind::Service), of(b, Kind::Service));
    let failed = |n: &Node| d(n, "state") == "failed";
    let demand = |n: &Node| among(ON_DEMAND, &n.label) || n.label.starts_with("user@") || n.label.starts_with("user-runtime-dir@");
    for (id, n) in &y {
        let Some(m) = x.get(id) else {
            let (s, t) = if failed(n) { (Crit, "bị lỗi (failed)") } else { (Info, "vừa bắt đầu chạy") };
            if !demand(n) || failed(n) {
                o.add(Added, Group::Service, s, Some(id), n.label.clone(), "", t);
            }
            continue;
        };
        match (failed(m), failed(n)) {
            (false, true) => o.add(Changed, Group::Service, Crit, Some(id), n.label.clone(), "đang chạy", "bị lỗi (failed)"),
            (true, false) => o.add(Changed, Group::Service, Info, Some(id), n.label.clone(), "bị lỗi (failed)", "đang chạy"),
            _ => {
                let old: BTreeSet<u32> = m.members.iter().map(|p| p.pid).collect();
                // Its main process stays through a reload, so none left means it was started again.
                if !rebooted && !old.is_empty() && !n.members.is_empty() && !n.members.iter().any(|p| old.contains(&p.pid)) && !demand(n) {
                    let pid = |n: &Node| n.members.iter().map(|p| p.pid).min().unwrap_or(0);
                    o.add(
                        Changed,
                        Group::Service,
                        Info,
                        Some(id),
                        format!("{} đã khởi động lại", n.label),
                        format!("PID {}", pid(m)),
                        format!("PID {}", pid(n)),
                    );
                }
            }
        }
    }
    for (id, n) in x.iter().filter(|(id, n)| !y.contains_key(*id) && !demand(n)) {
        let (s, t) = if failed(n) { (Info, "không còn báo lỗi") } else { (Warn, "không còn chạy") };
        o.add(Removed, Group::Service, s, Some(id), n.label.clone(), if failed(n) { "bị lỗi (failed)" } else { "đang chạy" }, t);
    }
}

fn containers(a: &Snapshot, b: &Snapshot, o: &mut Out) {
    use How::*;
    use Severity::*;
    let (x, y) = (of(a, Kind::Container), of(b, Kind::Container));
    let state = |n: &Node| match d(n, "state") {
        _ if looping(n) => "khởi động lại liên tục".to_string(),
        "running" if d(n, "status").contains("(unhealthy)") => "đang chạy, báo không khỏe".to_string(),
        "running" => "đang chạy".into(),
        "exited" => "đã dừng".into(),
        "paused" => "đang tạm dừng".into(),
        "waiting" => "chưa chạy được".into(),
        s => s.to_string(),
    };
    let times = |n: &Node| d(n, "restarts").parse::<u64>().unwrap_or(0);
    let name = |n: &Node| if d(n, "pod").is_empty() { n.label.clone() } else { format!("{} ({})", n.label, d(n, "namespace")) };
    // The containers of a pod come and go together, so the pod says it for all of them.
    let whole = |n: &Node| if d(n, "pod").is_empty() { n.label.clone() } else { format!("{} ({})", d(n, "app"), d(n, "namespace")) };
    let mut told: BTreeSet<(String, String)> = BTreeSet::new();
    let mut first = |n: &Node| d(n, "pod").is_empty() || told.insert((d(n, "namespace").into(), d(n, "pod").into()));
    let swapped = |m: &Node, n: &Node| d(m, "image") != d(n, "image") && !(d(m, "image").is_empty() || d(n, "image").is_empty());
    // Another image says more than another pod does.
    y.iter().filter(|(id, n)| !d(n, "pod").is_empty() && x.get(*id).is_some_and(|m| swapped(m, n))).for_each(|(_, n)| {
        first(n);
    });
    for (id, n) in &y {
        let (g, pod) = (Group::Container, !d(n, "pod").is_empty());
        let Some(m) = x.get(id) else {
            if first(n) {
                let what = if pod { format!("pod mới {}", d(n, "pod")) } else { "container mới".into() };
                o.add(Added, g, Info, Some(id), whole(n), "", join(&[&what, d(n, "image"), &state(n)]));
            }
            continue;
        };
        let new = d(m, "pod") != d(n, "pod");
        if swapped(m, n) {
            o.add(Changed, g, Info, Some(id), format!("{} đổi image", name(n)), d(m, "image"), d(n, "image"));
        } else if new {
            if first(n) {
                o.add(Changed, g, Info, Some(id), format!("{} được thay bằng pod mới", whole(n)), d(m, "pod"), d(n, "pod"));
            }
        } else if d(m, "id") != d(n, "id") && !d(m, "id").is_empty() && !(pod && times(n) > times(m)) {
            o.add(Changed, g, Info, Some(id), format!("{} được tạo lại", name(n)), d(m, "id"), d(n, "id"));
        }
        // An account without rights only knows the names of what runs in a pod.
        if state(m) != state(n) && !state(m).is_empty() && !state(n).is_empty() {
            let s = if state(n) == "đang chạy" { Info } else { Warn };
            o.add(Changed, g, s, Some(id), name(n), state(m), state(n));
        } else if times(n) > times(m) && (pod && !new || d(m, "id") == d(n, "id")) {
            let title = format!("{} khởi động lại thêm {} lần", name(n), times(n) - times(m));
            o.add(Changed, g, Warn, Some(id), title, times(m).to_string(), times(n).to_string());
        }
    }
    for (id, n) in x.iter().filter(|(id, _)| !y.contains_key(*id)) {
        if d(n, "pod").is_empty() {
            o.add(Removed, Group::Container, Warn, Some(id), n.label.clone(), join(&[d(n, "image"), &state(n)]), "đã bị gỡ");
        } else if first(n) {
            // The scheduler moves pods from node to node as it sees fit.
            o.add(Removed, Group::Container, Info, Some(id), whole(n), join(&[d(n, "pod"), &state(n)]), "không còn trên node này");
        }
    }
}

fn storage(a: &Snapshot, b: &Snapshot, gap: u64, volumes: bool, o: &mut Out) {
    use How::*;
    use Severity::*;
    let (x, y) = (of(a, Kind::Mount), of(b, Kind::Mount));
    for (id, n) in &y {
        let Some(m) = x.get(id) else {
            o.add(Added, Group::Storage, Info, Some(id), format!("Phân vùng {}", n.label), "", join(&["mới gắn", d(n, "device"), d(n, "size")]));
            continue;
        };
        if d(m, "problem") != d(n, "problem") {
            let say = |n: &Node| if d(n, "problem").is_empty() { "dùng được" } else { d(n, "problem") }.to_string();
            o.add(
                Changed,
                Group::Storage,
                if d(n, "problem").is_empty() { Info } else { Crit },
                Some(id),
                format!("Ổ mạng {}", n.label),
                say(m),
                say(n),
            );
            continue;
        }
        if m.load.is_none() || n.load.is_none() {
            continue;
        }
        if d(m, "size") != d(n, "size") && d(m, "device") == d(n, "device") {
            o.add(Changed, Group::Storage, Info, Some(id), format!("Dung lượng của {}", n.label), d(m, "size"), d(n, "size"));
        }
        let (p, q) = (m.load.unwrap_or(0.0), n.load.unwrap_or(0.0));
        let over = |v: f64| if v >= 90.0 { 2 } else { (v >= 80.0) as u8 };
        if (q - p).abs() < 2.0 && over(p) == over(q) {
            continue;
        }
        let mut after = format!("{q:.0}% của {}", d(n, "size"));
        let mut s = [Info, Warn, Crit][over(q) as usize];
        if q > p && gap >= 3600 {
            let left = (100.0 - q) / (q - p) * gap as f64;
            if left < 60.0 * 86400.0 {
                after += &format!(", cứ đà này thì đầy sau khoảng {}", span(left as u64));
                s = s.max(if left < 7.0 * 86400.0 { Warn } else { Info });
            }
        }
        o.add(Changed, Group::Storage, if q < p { Info } else { s }, Some(id), format!("Mức đầy của {}", n.label), format!("{p:.0}%"), after);
    }
    for (id, n) in x.iter().filter(|(id, _)| !y.contains_key(*id)) {
        o.add(Removed, Group::Storage, Warn, Some(id), format!("Phân vùng {}", n.label), join(&[d(n, "device"), d(n, "size")]), "không còn gắn");
    }
    if volumes {
        let (x, y) = (of(a, Kind::Volume), of(b, Kind::Volume));
        for (id, n) in y.iter().filter(|(id, _)| !x.contains_key(*id)) {
            o.add(Added, Group::Storage, Info, Some(id), format!("Volume {}", n.label), "", join(&["mới", d(n, "path")]));
        }
        for (id, n) in x.iter().filter(|(id, _)| !y.contains_key(*id)) {
            o.add(Removed, Group::Storage, Info, Some(id), format!("Volume {}", n.label), d(n, "path"), "không còn container nào dùng");
        }
    }
}

fn loose(a: &Snapshot, b: &Snapshot, o: &mut Out) {
    let (x, y) = (of(a, Kind::Process), of(b, Kind::Process));
    let passing = |n: &Node| among(PASSING, &n.label) || n.label.starts_with("kworker");
    for (id, n) in y.iter().filter(|(id, n)| !x.contains_key(*id) && !passing(n)) {
        let cpu: f64 = d(n, "cpu").trim_end_matches('%').parse().unwrap_or(0.0);
        let s = if cpu >= 50.0 { Severity::Warn } else { Severity::Info };
        o.add(
            How::Added,
            Group::Process,
            s,
            Some(id),
            n.label.clone(),
            "",
            join(&["ngoài mọi service", &format!("RAM {}", d(n, "memory")), &format!("CPU {}", d(n, "cpu"))]),
        );
    }
    for (id, n) in x.iter().filter(|(id, n)| !y.contains_key(*id) && !passing(n)) {
        o.add(How::Removed, Group::Process, Severity::Info, Some(id), n.label.clone(), join(&[&format!("RAM {}", d(n, "memory"))]), "không còn thấy");
    }
}

/// Visitors change all day long, so only new ones are mentioned, and a crowd becomes one line.
fn peers(a: &Snapshot, b: &Snapshot, o: &mut Out) {
    let (x, y) = (of(a, Kind::Peer), of(b, Kind::Peer));
    let new: Vec<_> = y.iter().filter(|(id, _)| **id != "peer:others" && !x.contains_key(*id)).collect();
    // Of a crowd only the busiest are known by name, so one without a name may still have been there.
    let crowd = x.contains_key("peer:others") || a.host.connection_count > MAX_CONNECTIONS;
    let since = if crowd { "mới vào nhóm kết nối nhiều nhất" } else { "lần trước không thấy" };
    if new.len() > 8 {
        let some: Vec<&str> = new.iter().take(5).map(|(_, n)| n.label.as_str()).collect();
        return o.add(How::Added, Group::Peer, Severity::Info, None, format!("{} máy {since}", new.len()), "", format!("{}...", some.join(", ")));
    }
    for (id, n) in new {
        let what = match (d(n, "connections"), d(n, "unanswered")) {
            ("", "") => "vừa gọi tới".into(),
            ("", _) => "đang gọi mà không ai trả lời".into(),
            (c, _) => format!("{c} kết nối"),
        };
        o.add(How::Added, Group::Peer, Severity::Info, Some(id), n.label.clone(), "", format!("{since}, {what}"));
    }
}

fn marks(a: &Snapshot, b: &Snapshot, o: &mut Out) {
    use How::*;
    use Severity::*;
    let (x, y) = (&a.marks, &b.marks);
    if x.files.is_empty() || y.files.is_empty() {
        return;
    }
    let (before, win) = (o.list.len(), windows(b));
    for (u, how) in &y.users {
        match x.users.get(u) {
            None => o.add(
                Added,
                Group::Access,
                Warn,
                Some("os"),
                format!("User {u}"),
                "",
                format!("mới có, {}{how}", if win { "" } else { "UID và shell: " }),
            ),
            Some(was) if was != how => o.add(Changed, Group::Access, Warn, Some("os"), format!("User {u}"), was, how),
            _ => {}
        }
    }
    for u in x.users.keys().filter(|u| !y.users.contains_key(*u)) {
        o.add(
            Removed,
            Group::Access,
            Info,
            Some("os"),
            format!("User {u}"),
            if win { "" } else { "đăng nhập được" },
            if win { "đã bị xóa" } else { "đã bị xóa hoặc khóa shell" },
        );
    }
    let none = vec![];
    for g in x.groups.keys().chain(y.groups.keys()).collect::<BTreeSet<_>>() {
        let (p, q) = (x.groups.get(g).unwrap_or(&none), y.groups.get(g).unwrap_or(&none));
        for u in q.iter().filter(|u| !p.contains(u)) {
            o.add(
                Added,
                Group::Access,
                Warn,
                Some("os"),
                format!("{u} vào nhóm {g}"),
                "",
                if win { "có thêm quyền của nhóm" } else { "có thêm quyền cao" },
            );
        }
        for u in p.iter().filter(|u| !q.contains(u)) {
            o.add(Removed, Group::Access, Info, Some("os"), format!("{u} ra khỏi nhóm {g}"), "", "mất quyền của nhóm");
        }
    }
    let people = o.list.len() > before;
    let same_rights = full(a) == full(b);
    // Only root can look inside these folders, so with other rights they seem to come and go.
    let closed = |p: &str| {
        p.contains("/.ssh/")
            || p.contains("/administrators_authorized_keys")
            || p.contains("/inetsrv/")
            || ["/etc/sudoers.d/", "/var/spool/cron", "/root/", "/etc/ssh/sshd_config.d/"].iter().any(|d| p.starts_with(d))
    };
    for p in x.files.keys().chain(y.files.keys()).collect::<BTreeSet<_>>() {
        if people && (p == "/etc/passwd" || p == "/etc/group") {
            continue; // said more clearly above
        }
        let package = p == PROGRAMS || ["/var/lib/dpkg/", "/var/lib/rpm/", "/lib/apk/"].iter().any(|d| p.starts_with(d));
        let (title, group, much) = if package {
            (if win { "Chương trình đã cài" } else { "Gói phần mềm" }.to_string(), Group::Package, Info)
        } else if p.ends_with("/ssh/administrators_authorized_keys") {
            ("Khóa SSH vào được mọi tài khoản quản trị".into(), Group::Access, Warn)
        } else if let Some(home) = p.strip_suffix("/.ssh/authorized_keys") {
            (format!("Khóa SSH vào được user {}", home.rsplit('/').next().unwrap_or(home)), Group::Access, Warn)
        } else if p == "/etc/shadow" {
            ("Mật khẩu của user".into(), Group::Access, Info)
        } else if p == "/etc/ld.so.preload" {
            (p.clone(), Group::Access, Crit)
        } else if p.starts_with("/etc/sudoers") || p.starts_with("/etc/ssh/") || p.ends_with("/ssh/sshd_config") {
            (p.clone(), Group::Access, Warn)
        } else if p.contains("cron") {
            (p.clone(), Group::Config, Warn)
        } else {
            (p.clone(), Group::Config, Info)
        };
        let id = if package || p == "/etc/shadow" { "os".to_string() } else { format!("file:{p}") };
        let id = Some(id.as_str());
        let count = o.list.len();
        match (x.files.get(p), y.files.get(p)) {
            (None, Some(_)) if same_rights || !closed(p) => o.add(Added, group, much, id, title, "", "file mới"),
            (Some(_), None) if same_rights || !closed(p) => o.add(Removed, group, much, id, title, "", "file đã bị xóa"),
            (Some(f), Some(g)) => {
                let edited = match (f.sum, g.sum) {
                    (Some(s), Some(t)) => s != t,
                    _ => f.size != g.size || f.mtime != g.mtime,
                };
                if edited {
                    let what = if package {
                        "vừa cài, gỡ hoặc nâng cấp"
                    } else if p == "/etc/shadow" {
                        "có người vừa đổi mật khẩu hoặc thêm user"
                    } else {
                        "nội dung đã đổi"
                    };
                    o.add(
                        Changed,
                        group,
                        much,
                        id,
                        title,
                        if package || f.size == g.size { String::new() } else { format!("{} byte", f.size) },
                        if package || f.size == g.size { what.into() } else { format!("{what}, {} byte", g.size) },
                    );
                } else if (&f.mode, &f.owner) != (&g.mode, &g.owner) && !package {
                    let open = |m: &str| m.chars().last().and_then(|c| c.to_digit(8)).is_some_and(|c| c & 2 != 0);
                    let s = if open(&g.mode) && !open(&f.mode) { Crit } else { much.max(Info) };
                    let (kept, whose) = if win { ("", "Chủ") } else { (" ", "Quyền") };
                    o.add(
                        Changed,
                        group,
                        s,
                        id,
                        format!("{whose} của {p}"),
                        format!("{}{kept}{}", f.mode, f.owner),
                        format!("{}{kept}{}", g.mode, g.owner),
                    );
                }
            }
            _ => {}
        }
        if let (true, Some(g)) = (o.list.len() > count, y.files.get(p)) {
            if let Some(c) = o.list.last_mut().filter(|_| g.mtime > 0) {
                c.at = Some(g.mtime);
            }
        }
    }
}

/// Whether a scan could have found this problem of another one: it saw the thing itself, or could read its kind at least as well.
fn seen(s: &Snapshot, other: &Snapshot, f: &Finding) -> bool {
    let id = f.node.as_deref().unwrap_or_default();
    let group = match id.split(':').next().unwrap_or_default() {
        "ctr" => "containers",
        "svc" => "services",
        "port" => "network",
        "mnt" => "storage",
        _ if f.title.contains("trong 24 giờ") => "logs",
        _ => "host",
    };
    let well = |s: &Snapshot| match s.groups.get(group) {
        Some(GroupStatus::Ok) => 2,
        Some(GroupStatus::Missing) if group == "containers" => 2,
        Some(GroupStatus::Partial) => 1,
        _ => 0,
    };
    well(s) >= well(other) || s.nodes.iter().any(|n| n.id == id)
}

/// Problems found by the health check that nothing above has explained already.
fn problems(a: &Snapshot, b: &Snapshot, o: &mut Out) {
    let key = |f: &Finding| (f.node.clone(), f.title.chars().filter(|c| !c.is_ascii_digit()).collect::<String>());
    let map = |s: &Snapshot| s.health.findings.iter().map(|f| (key(f), f.clone())).collect::<BTreeMap<_, _>>();
    let (x, y) = (map(a), map(b));
    let told = |o: &mut Out, f: &Finding, worse: bool| match o.list.iter_mut().find(|c| c.id.is_some() && c.id == f.node && c.how != How::Removed) {
        Some(c) => {
            if worse {
                c.severity = c.severity.max(f.severity);
            }
            true
        }
        None => false,
    };
    for (k, f) in &y {
        let was = x.get(k).map(|w| w.severity);
        // One that could not be seen the time before may well be old.
        if was.is_some_and(|w| w >= f.severity) || told(o, f, true) || !seen(a, b, f) {
            continue;
        }
        let how = if was.is_some() { How::Changed } else { How::Added };
        o.add(
            how,
            Group::Problem,
            f.severity,
            f.node.as_deref(),
            f.title.clone(),
            x.get(k).map(|w| w.title.clone()).unwrap_or_default(),
            if was.is_some() { "nặng hơn trước" } else { "vấn đề mới" },
        );
    }
    // Nor is a problem solved because it could not be looked for any more.
    for (_, f) in x.iter().filter(|(k, f)| !y.contains_key(*k) && f.severity > Severity::Info && seen(b, a, f)) {
        let gone = o.list.iter().any(|c| c.id.is_some() && c.id == f.node);
        if !gone {
            o.add(How::Removed, Group::Problem, Severity::Ok, f.node.as_deref(), f.title.clone(), "", "đã hết");
        }
    }
}

fn meters(a: &Snapshot, b: &Snapshot) -> Vec<Meter> {
    let (x, y) = (&a.host, &b.host);
    let cpu = |h: &Host| h.cpu_pct.map(|p| format!("{p:.0}%")).unwrap_or_else(|| "?".into());
    [
        ("Điểm sức khỏe", a.health.score.to_string(), b.health.score.to_string()),
        ("CPU", cpu(x), cpu(y)),
        ("Tải", x.load1.to_string(), y.load1.to_string()),
        ("RAM còn dùng được", gb(x.mem_available_kb), gb(y.mem_available_kb)),
        ("Tiến trình", x.process_count.to_string(), y.process_count.to_string()),
        ("Kết nối", x.connection_count.to_string(), y.connection_count.to_string()),
    ]
    .into_iter()
    .map(|(label, before, after)| Meter { label: label.into(), before, after })
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::parse;

    fn base() -> Snapshot {
        parse(include_str!("../tests/scan.txt"), 1_000_000)
    }
    fn later(f: impl FnOnce(&mut Snapshot)) -> (Snapshot, Diff) {
        let a = base();
        let mut b = a.clone();
        b.taken_at += 7200;
        b.host.now += 7200;
        b.host.uptime_s += 7200;
        f(&mut b);
        let r = diff(&a, &b);
        (b, r)
    }
    fn said(r: &Diff) -> Vec<String> {
        r.changes.iter().map(|c| format!("{:?} {}: {} -> {}", c.severity, c.title, c.before, c.after)).collect()
    }
    fn node(b: &mut Snapshot, id: &str) -> usize {
        b.nodes.iter().position(|n| n.id == id).unwrap_or_else(|| panic!("không có {id}"))
    }

    #[test]
    fn nothing_changed_means_nothing_said() {
        let (_, r) = later(|_| {});
        assert!(r.changes.is_empty() && r.notes.is_empty(), "{:?}", said(&r));
        assert_eq!(r.meters[0].label, "Điểm sức khỏe");
    }

    #[test]
    fn services_ports_and_storage() {
        let a = base();
        let svc = a.nodes.iter().find(|n| n.kind == Kind::Service && !n.members.is_empty() && !among(ON_DEMAND, &n.label)).unwrap().clone();
        let (_, r) = later(|b| {
            let i = node(b, &svc.id);
            b.nodes[i].members.iter_mut().for_each(|m| m.pid += 100_000);
            let mut p = b.nodes.iter().find(|n| n.kind == Kind::Port).unwrap().clone();
            p.id = "port:tcp:public:4444".into();
            p.label = "4444/tcp".into();
            p.detail.insert("address".into(), "mọi địa chỉ".into());
            b.nodes.push(p);
            let mut u = b.nodes.last().unwrap().clone();
            u.id = "port:udp:public:48123".into();
            b.nodes.push(u);
            let m = b.nodes.iter_mut().find(|n| n.kind == Kind::Mount).unwrap();
            m.load = Some(m.load.unwrap() + 10.0);
        });
        let t = said(&r);
        assert!(t.iter().any(|t| t.contains(&format!("{} đã khởi động lại", svc.label))), "{t:?}");
        assert!(t.iter().any(|t| t.starts_with("Warn Port 4444/tcp:  -> mới mở, mọi địa chỉ")), "{t:?}");
        assert!(t.iter().any(|t| t.contains("Mức đầy của") && t.contains("đầy sau khoảng")), "{t:?}");
        assert!(!t.iter().any(|t| t.contains("48123")), "random UDP ports are noise: {t:?}");
    }

    #[test]
    fn a_reboot_explains_every_restart() {
        let (_, r) = later(|b| {
            b.host.uptime_s = 300;
            b.nodes.iter_mut().flat_map(|n| &mut n.members).for_each(|m| m.pid += 50_000);
        });
        let t = said(&r);
        assert!(t[0].starts_with("Warn Máy đã khởi động lại"), "{t:?}");
        assert!(!t.iter().any(|t| t.contains("đã khởi động lại: PID")), "{t:?}");
        assert_eq!(r.changes[0].at, Some(base().host.now + 7200 - 300));
    }

    #[test]
    fn who_may_do_what() {
        let mark = |sum, mode: &str| FileMark { mtime: 5, size: 10, mode: mode.into(), owner: "root".into(), sum };
        let mut a = base();
        a.marks.files = [("/etc/shadow", 1), ("/etc/passwd", 2), ("/etc/ssh/sshd_config", 3), ("/etc/hosts", 4), ("/var/lib/dpkg/status", 5)]
            .map(|(p, s)| (p.to_string(), mark(Some(s), "644")))
            .into();
        a.marks.users = [("root".to_string(), "0 /bin/bash".to_string())].into();
        a.marks.groups = [("sudo".to_string(), vec![])].into();
        let mut b = a.clone();
        b.taken_at += 60;
        b.host.uptime_s += 60;
        b.marks.users.insert("mallory".into(), "0 /bin/sh".into());
        b.marks.groups.insert("sudo".into(), vec!["mallory".into()]);
        b.marks.files.insert("/etc/passwd".into(), mark(Some(20), "644"));
        b.marks.files.insert("/etc/ssh/sshd_config".into(), mark(Some(30), "644"));
        b.marks.files.insert("/etc/hosts".into(), mark(Some(4), "666"));
        b.marks.files.insert("/home/an/.ssh/authorized_keys".into(), mark(Some(9), "600"));
        b.marks.files.insert("/var/lib/dpkg/status".into(), FileMark { size: 11, sum: None, ..mark(None, "644") });
        let r = diff(&a, &b);
        let t = said(&r);
        for w in [
            "Warn User mallory",
            "Warn mallory vào nhóm sudo",
            "Warn Khóa SSH vào được user an",
            "Warn /etc/ssh/sshd_config",
            "Crit Quyền của /etc/hosts: 644 root -> 666 root",
            "Info Gói phần mềm",
        ] {
            assert!(t.iter().any(|t| t.starts_with(w)), "thiếu {w}: {t:?}");
        }
        assert!(!t.iter().any(|t| t.contains("/etc/passwd")), "the new user already says it: {t:?}");
        // The same change seen by an account that may not look into other people's folders
        let mut c = a.clone();
        c.taken_at += 60;
        c.host.uptime_s += 60;
        c.marks.files.get_mut("/etc/shadow").unwrap().sum = None;
        let (mut wide, narrow) = (a.clone(), c);
        wide.marks.files.insert("/root/.ssh/authorized_keys".into(), mark(Some(1), "600"));
        let r = diff(&wide, &narrow);
        assert!(r.changes.is_empty() && r.notes.len() == 1, "{:?} {:?}", said(&r), r.notes);
    }

    #[test]
    fn what_could_not_be_read_is_not_a_change() {
        let (_, r) = later(|b| {
            b.groups.insert("containers".into(), GroupStatus::Denied);
            b.groups.insert("services".into(), GroupStatus::Partial);
            b.nodes.retain(|n| n.kind != Kind::Container && n.kind != Kind::Service);
        });
        assert!(!r.changes.iter().any(|c| matches!(c.group, Group::Container | Group::Service)), "{:?}", said(&r));
        assert!(r.notes.iter().any(|n| n.contains("container") && n.contains("lần sau thiếu quyền đọc")), "{:?}", r.notes);
    }

    #[test]
    fn a_container_caught_between_two_restarts_is_not_well() {
        let state = |b: &mut Snapshot, state: &str, status: &str, restarts: &str| {
            let i = node(b, "ctr:image-resizer");
            for (k, v) in [("state", state), ("status", status), ("restarts", restarts)] {
                b.nodes[i].detail.insert(k.into(), v.into());
            }
        };
        let (_, r) = later(|b| state(b, "running", "Up 9 seconds", "59"));
        let c = r.changes.iter().find(|c| c.id.as_deref() == Some("ctr:image-resizer")).unwrap();
        assert!(c.title == "image-resizer khởi động lại thêm 17 lần" && c.severity == Severity::Warn, "{:?}", said(&r));
        let (_, r) = later(|b| state(b, "running", "Up 3 hours", "43"));
        let c = r.changes.iter().find(|c| c.id.as_deref() == Some("ctr:image-resizer")).unwrap();
        assert!(c.after == "đang chạy" && c.severity == Severity::Info, "{:?}", said(&r));
    }

    #[test]
    fn problems_nobody_could_see_are_neither_new_nor_solved() {
        let mut full = base();
        full.health.findings = [
            ("Ổ đĩa / đã dùng 95%", "mnt:/"),
            ("Container x đã dừng vì lỗi", "ctr:x"),
            ("Có tiến trình bị kill vì hết RAM (OOM) trong 24 giờ qua", ""),
        ]
        .map(|(t, id)| Finding { severity: Severity::Crit, penalty: 20, title: t.into(), node: (!id.is_empty()).then(|| id.into()) })
        .into();
        let mut less = full.clone();
        less.health.findings.clear();
        less.nodes.retain(|n| n.kind != Kind::Container);
        less.groups.insert("containers".into(), GroupStatus::Timeout);
        less.groups.insert("logs".into(), GroupStatus::Denied);
        let told = |a, b| diff(a, b).changes.into_iter().filter(|c| c.group == Group::Problem).map(|c| (c.title, c.after)).collect::<Vec<_>>();
        assert_eq!(told(&less, &full), [("Ổ đĩa / đã dùng 95%".to_string(), "vấn đề mới".to_string())]);
        assert_eq!(told(&full, &less), [("Ổ đĩa / đã dùng 95%".to_string(), "đã hết".to_string())]);
    }

    #[test]
    fn problems_come_and_go_once() {
        let (_, r) = later(|b| {
            b.health.findings.clear();
            b.health.findings.push(Finding { severity: Severity::Crit, penalty: 20, title: "RAM chỉ còn trống 3%".into(), node: None });
        });
        assert!(r.changes[0].severity == Severity::Crit && r.changes[0].title.starts_with("RAM chỉ"), "{:?}", said(&r));
        let had = base().health.findings.iter().filter(|f| f.severity > Severity::Info && !f.title.starts_with("RAM chỉ")).count();
        assert_eq!(r.changes.iter().filter(|c| c.after == "đã hết").count(), had);
        // Only the number moved: the same problem as before.
        let mut a = base();
        a.health.findings = vec![Finding { severity: Severity::Warn, penalty: 8, title: "RAM chỉ còn trống 9%".into(), node: None }];
        let mut b = a.clone();
        b.health.findings[0].title = "RAM chỉ còn trống 8%".into();
        assert!(diff(&a, &b).changes.is_empty());
    }

    /// A rollout gives every pod a new name. That is one change, not a loss and a gain, and a problem that stays is no news.
    #[test]
    fn a_pod_is_replaced_and_not_lost() {
        let raw = include_str!("../tests/distro/kube-root.txt");
        let a = parse(raw, 1000);
        let mut b = parse(&raw.replace("web-6b69889bd8-fwx88", "web-7c55d6bf4f-b7zkk").replace("api-7d68cdf879-7pvth", "api-6b8d9c7f5b-x2x4z"), 1600);
        b.host.uptime_s += 600;
        let said =
            |b: &Snapshot| diff(&a, b).changes.iter().map(|c| format!("{:?} {}: {} > {}", c.how, c.title, c.before, c.after)).collect::<Vec<_>>();
        assert_eq!(
            said(&b),
            [
                "Changed api (shop) được thay bằng pod mới: api-7d68cdf879-7pvth > api-6b8d9c7f5b-x2x4z",
                "Changed web (shop) được thay bằng pod mới: web-6b69889bd8-fwx88 > web-7c55d6bf4f-b7zkk",
            ]
        );
        for n in b.nodes.iter_mut().filter(|n| n.id.ends_with("/web") || n.id.ends_with("/api")) {
            n.detail.insert("image".into(), "x:2".into());
        }
        assert_eq!(said(&b), ["Changed api (shop) đổi image: alpine:3.20 > x:2", "Changed web (shop) đổi image: python:3.12-alpine > x:2"]);
        // One copy more, one kind gone from this node: nobody has to be alarmed.
        b.nodes.retain(|n| !n.id.starts_with("ctr:kube-system/coredns-66bc5c9577-2r9bb"));
        let more = b.nodes.iter().filter(|n| n.id.contains("/web-")).cloned().map(|mut n| {
            n.id = n.id.replace("b7zkk", "zzzzz");
            n.detail.insert("pod".into(), "web-7c55d6bf4f-zzzzz".into());
            n
        });
        let more: Vec<Node> = more.collect();
        b.nodes.extend(more);
        let d = diff(&a, &b);
        let of = |how: How| {
            d.changes
                .iter()
                .filter(|c| c.how == how && c.group == Group::Container)
                .map(|c| format!("{:?} {}", c.severity, c.title))
                .collect::<Vec<_>>()
        };
        assert_eq!((of(How::Added), of(How::Removed)), (vec!["Info web (shop)".to_string()], vec!["Info coredns (kube-system)".to_string()]));
    }
}
