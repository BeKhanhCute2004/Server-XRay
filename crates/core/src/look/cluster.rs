//! A Kubernetes node as a whole, and the cluster it belongs to as far as this node can see it.
use super::pod::{explain, probe, reason, Klog};
use super::run::port_id;
use super::*;
use crate::kube;
use std::collections::{BTreeMap, BTreeSet};

/// What `kubectl get` prints. Every column starts below its heading, and an empty cell is just blank.
struct Sheet<'a> {
    cols: Vec<(usize, &'a str)>,
    rows: Vec<Vec<char>>,
}
impl<'a> Sheet<'a> {
    fn new(head: &'a str) -> Self {
        // A heading may itself be two words, so only two blanks end it.
        let b = head.as_bytes();
        let starts = (0..b.len()).filter(|&i| b[i] != b' ' && (i == 0 || i > 1 && b[i - 1] == b' ' && b[i - 2] == b' '));
        Sheet { cols: starts.map(|i| (i, head[i..].split("  ").next().unwrap_or("").trim())).collect(), rows: Vec::new() }
    }
    fn is_head(l: &str) -> bool {
        l.starts_with("NAME ") || l.starts_with("NAMESPACE ")
    }
    fn get(&self, row: &[char], col: &str) -> String {
        let Some(i) = self.cols.iter().position(|c| c.1 == col) else { return String::new() };
        let end = self.cols.get(i + 1).map_or(row.len(), |c| c.0).min(row.len());
        let v: String = row.get(self.cols[i].0..end).unwrap_or(&[]).iter().collect();
        let v = v.trim();
        if matches!(v, "<none>" | "<unset>" | "<unknown>") {
            String::new()
        } else {
            v.into()
        }
    }
}
/// The tables of one answer, in the order they came. Lines that belong to no table are complaints.
fn sheets(body: &str) -> (Vec<Sheet<'_>>, Vec<&str>) {
    let (mut out, mut said): (Vec<Sheet>, Vec<&str>) = (Vec::new(), Vec::new());
    let mut open = false;
    for l in body.lines() {
        if Sheet::is_head(l) && l.is_ascii() {
            out.push(Sheet::new(l));
            open = true;
        } else if l.trim().is_empty() {
            open = false;
        } else if let (true, Some(s)) = (open, out.last_mut()) {
            s.rows.push(l.chars().collect());
        } else {
            said.push(l);
        }
    }
    (out, said)
}

/// "3d4h", "24m", "55s", "2y15d": how long, in seconds
fn age(s: &str) -> Option<i64> {
    let (mut sum, mut n, mut any) = (0i64, String::new(), false);
    for c in s.chars() {
        if c.is_ascii_digit() {
            n.push(c);
            continue;
        }
        let unit = match c {
            's' => 1,
            'm' => 60,
            'h' => 3600,
            'd' => 86400,
            'y' => 31_536_000,
            _ => return None,
        };
        sum = sum.checked_add(n.parse::<i64>().ok()?.checked_mul(unit)?)?;
        n.clear();
        any = true;
    }
    (any && n.is_empty()).then_some(sum)
}

/// "0/2 nodes are available: 1 Insufficient memory, 1 node(s) had untolerated taint {a: }. preemption: ..." in plain words
fn unplaced(said: &str) -> String {
    let Some((_, why)) = said.split_once("nodes are available: ") else {
        return if said.contains("unbound immediate PersistentVolumeClaims") { "chờ ổ đĩa (PVC) được cấp".into() } else { String::new() };
    };
    let why = why.split(". ").next().unwrap_or(why).trim_end_matches('.');
    let mut out = Vec::new();
    for one in why.split(", ") {
        let (n, what) = one.split_once(' ').filter(|x| x.0.parse::<u32>().is_ok()).unwrap_or(("", one));
        let nodes = if n.is_empty() { String::new() } else { format!("{n} node ") };
        let plain = match what {
            w if w.contains("Insufficient ") => {
                let of = match w.split("Insufficient ").nth(1).unwrap_or("").trim() {
                    "cpu" => "CPU",
                    "memory" => "RAM",
                    "ephemeral-storage" => "chỗ trống trên đĩa",
                    "pods" => "chỗ cho pod",
                    x => x,
                };
                format!("{nodes}không còn đủ {of}")
            }
            w if w.contains("Too many pods") => format!("{nodes}đã đủ số pod tối đa"),
            w if w.contains("taint") => {
                let t = w.split('{').nth(1).and_then(|x| x.split([':', '}']).next()).unwrap_or("").trim();
                match t {
                    "node.kubernetes.io/not-ready" | "node.kubernetes.io/unreachable" => format!("{nodes}chưa sẵn sàng"),
                    "node.kubernetes.io/disk-pressure" => format!("{nodes}gần hết đĩa"),
                    "node.kubernetes.io/memory-pressure" => format!("{nodes}gần hết RAM"),
                    "node-role.kubernetes.io/control-plane" | "node-role.kubernetes.io/master" => format!("{nodes}chỉ dành cho control plane"),
                    t => format!("{nodes}có taint {t} mà pod không chấp nhận"),
                }
            }
            w if w.contains("unschedulable") => format!("{nodes}đang bị khóa (cordon)"),
            w if w.contains("affinity") && w.contains("volume") => format!("{nodes}không gắn được ổ đĩa của pod"),
            w if w.contains("affinity") || w.contains("selector") => format!("{nodes}không đúng nhãn mà pod chọn"),
            w if w.contains("free ports") => format!("{nodes}đã có pod khác giữ port này"),
            w if w.contains("unbound immediate PersistentVolumeClaims") => "chờ ổ đĩa (PVC) được cấp".into(),
            w => format!("{nodes}{w}"),
        };
        if !out.contains(&plain) {
            out.push(plain);
        }
    }
    out.join(", ")
}

/// What an event says, for the ones people meet every day. Everything else keeps its own words.
fn event(reason_: &str, said: &str) -> String {
    let said = said.split_whitespace().collect::<Vec<_>>().join(" ");
    match reason_ {
        "FailedScheduling" => Some(unplaced(&said)).filter(|x| !x.is_empty()).map(|x| format!("Chưa node nào nhận: {x}")),
        "BackOff" if said.contains("pulling image") => Some(explain("ImagePullBackOff", &said)),
        "BackOff" => Some("Cứ chạy lên rồi chết, đang chờ để thử lại".into()),
        "Failed" if said.contains("ull image") => Some(explain("ErrImagePull", &said)),
        "Failed" if said.ends_with("ImagePullBackOff") || said.ends_with("ErrImagePull") => Some("Không tải được image, đang chờ để thử lại".into()),
        "Unhealthy" => said.split_once(" probe failed: ").map(|(k, w)| probe(k, w)),
        "FailedCreatePodSandBox" => Some(explain("CreatePodSandboxError", &said)),
        "FailedMount" | "FailedAttachVolume" => ["configmap", "secret"].iter().find_map(|k| {
            let name = said.split_once(&format!("{k} \""))?.1.split_once("\" not found")?.0;
            Some(format!("Không gắn được volume: không có {} tên {name}", if *k == "secret" { "Secret" } else { "ConfigMap" }))
        }),
        "Evicted" => Some("Bị đuổi khỏi node vì node thiếu tài nguyên".into()),
        "NodeNotReady" => Some("Node không sẵn sàng".into()),
        _ => None,
    }
    .unwrap_or(said)
}

/// A pod as its cluster lists it.
struct Pod {
    ns: String,
    name: String,
    status: String,
    ready: (u32, u32),
    tries: u32,
    /// How long ago it was started again
    again: Option<i64>,
    age: i64,
    ip: String,
    node: String,
}
impl Pod {
    /// The word for what is wrong with it. Nothing for one that is fine, or that only needs another moment.
    fn ill(&self) -> Option<&str> {
        let s = self.status.strip_prefix("Init:").unwrap_or(&self.status);
        match s {
            "Completed" | "Succeeded" => None,
            "Running" if self.ready.0 < self.ready.1 && self.age > 60 => Some("NotReady"),
            "Running" => None,
            "ContainerCreating" | "PodInitializing" | "Terminating" | "Pending" if self.age < 90 => None,
            // "Init:1/3": the steps before it starts are still under way.
            _ if s.contains('/') => (self.age > 300).then_some("PodInitializing"),
            _ => Some(s),
        }
    }
    /// Dies and comes back often enough to notice, though it runs right now.
    fn shaky(&self) -> bool {
        self.tries >= 5 && self.again.is_some_and(|a| a < 3600)
    }
}

pub fn cluster(s: &Secs, d: &mut Detail) {
    d.title = "Kubernetes".into();
    let kind = s.line("kind");
    let k = kube::read(s.get("pods"));
    let cri = s.line("cri").to_string();
    if kind.is_empty() && cri.is_empty() {
        d.found = false;
        return;
    }
    let tool = if cri.is_empty() { "crictl".to_string() } else { cri.clone() };
    let mut keys = s.line("keys").splitn(2, '|');
    let (ask, file) = (keys.next().unwrap_or("").to_string(), keys.next().unwrap_or("").to_string());
    let (lists, said) = sheets(s.get("cluster"));
    // "deployment.apps/web" in a column of its own: every table is known by what stands before the stroke.
    let of = |want: &str| -> Option<&Sheet> {
        lists.iter().find(|x| x.rows.first().is_some_and(|r| x.get(r, "NAME").split('/').next().unwrap_or("").split('.').next() == Some(want)))
    };
    let bare = |x: &Sheet, r: &[char]| x.get(r, "NAME").rsplit('/').next().unwrap_or("").to_string();

    // The node itself
    let units: Vec<HashMap<&str, &str>> = s.get("unit").split("\n\n").map(|u| u.lines().filter_map(|l| l.split_once('=')).collect()).collect();
    let g = |u: &HashMap<&str, &str>, k: &str| u.get(k).copied().unwrap_or("").to_string();
    let unit = units.iter().filter(|u| g(u, "LoadState") == "loaded").max_by_key(|u| g(u, "ActiveState") == "active");
    let master = !s.good("static").trim().is_empty()
        || !ask.is_empty()
        || unit.is_some_and(|u| matches!(g(u, "Id").as_str(), "k3s.service" | "rke2-server.service" | "k0scontroller.service"));
    d.fact("Vai trò của máy này", if master { "control plane, nơi điều khiển cả cụm" } else { "worker, nơi chạy các pod" });
    d.some(
        "Kiểu cụm",
        match kind {
            "kubeadm" => "dựng bằng kubeadm",
            "k3s" => "k3s",
            "rke2" => "RKE2",
            "microk8s" => "MicroK8s",
            "k0s" => "k0s",
            _ => "",
        },
    );
    d.some("Phiên bản", s.line("version").trim_start_matches("Kubernetes ").trim_start_matches("k3s version "));
    if let Some(u) = unit {
        let (id, state) = (g(u, "Id"), g(u, "ActiveState"));
        let up = state == "active";
        let f = d.fact("kubelet", if up { format!("đang chạy ({id})") } else { format!("không chạy ({id})") });
        f.link = Some(format!("svc:{id}"));
        f.severity = if up { FINE } else { Crit };
        if !up {
            d.note(Crit, "log", "kubelet không chạy: node này không nhận việc từ cụm và không ai trông các pod nữa.");
        }
        let n = num(&g(u, "NRestarts"));
        if n >= 3.0 {
            d.note(Warn, "log", format!("kubelet đã tự khởi động lại {n} lần."));
        }
    }
    let runtime: Vec<&str> =
        ["RuntimeName:", "RuntimeVersion:"].iter().filter_map(|k| s.get("cri").lines().find_map(|l| l.strip_prefix(k)).map(str::trim)).collect();
    d.some("Bộ chạy container", &runtime.join(" "));
    d.some("API server", s.line("api"));
    let cni: Vec<&str> = s.get("cni").lines().filter_map(|l| l.split('"').nth(3)).collect();
    d.some("Mạng của pod (CNI)", cni.first().unwrap_or(&""));

    // Everything the cluster knows, if it may be asked
    let (pods_, _) = sheets(s.get("all"));
    let mut pods: Vec<Pod> = Vec::new();
    for x in &pods_ {
        for r in &x.rows {
            let (ready, tries) = (x.get(r, "READY"), x.get(r, "RESTARTS"));
            let (a, b) = ready.split_once('/').unwrap_or(("0", "0"));
            pods.push(Pod {
                ns: x.get(r, "NAMESPACE"),
                name: x.get(r, "NAME"),
                status: x.get(r, "STATUS"),
                ready: (a.parse().unwrap_or(0), b.parse().unwrap_or(0)),
                tries: tries.split(' ').next().and_then(|n| n.parse().ok()).unwrap_or(0),
                again: tries.split_once('(').and_then(|x| age(x.1.split(' ').next()?)),
                age: age(&x.get(r, "AGE")).unwrap_or(0),
                ip: x.get(r, "IP"),
                node: x.get(r, "NODE"),
            });
        }
    }
    // The first container of each pod that this node can show from the inside
    let mut here: BTreeMap<(&str, &str), Vec<&kube::Boxed>> = BTreeMap::new();
    for b in &k.boxes {
        let v = here.entry((&b.ns, &b.pod)).or_default();
        if !v.iter().any(|x| x.name == b.name) {
            v.push(b);
        }
    }
    let link = |ns: &str, pod: &str| -> String {
        if let Some(b) = here.get(&(ns, pod)).and_then(|v| v.iter().find(|b| b.state != "running").or(v.first())) {
            return format!("ctr:{ns}/{pod}/{}", b.name);
        }
        if k.empty.iter().any(|e| e.0 == ns && e.1 == pod) {
            format!("ctr:{ns}/{pod}/")
        } else {
            String::new()
        }
    };
    let asked = !ask.is_empty();
    let answered = asked && (!lists.is_empty() || !pods.is_empty());
    if asked && !answered {
        let why = said.iter().map(|l| l.trim()).find(|l| !l.is_empty()).unwrap_or("không nói lý do");
        let text = if why.contains("refused") || why.contains("Unable to connect") || why.contains("timeout") {
            "API server của cụm không trả lời: không ai ra lệnh được cho cụm, dù các pod đang chạy vẫn chạy tiếp"
        } else {
            "Không hỏi được cụm"
        };
        d.note(Crit, "", format!("{text}. Server báo: {}", crate::redact::text(&why[..why.floor_char_boundary(300)]).0));
    }

    // Events, the same thing said again and again counts once
    struct Seen {
        ns: String,
        on: String,
        what: String,
        text: String,
        last: i64,
        n: usize,
        vague: bool,
    }
    let mut seen: Vec<Seen> = Vec::new();
    let (news, _) = sheets(s.get("events"));
    for x in &news {
        // The last column is a sentence of any length.
        for r in &x.rows {
            let (ns, on, what) = (x.get(r, "NAMESPACE"), x.get(r, "OBJECT"), x.get(r, "REASON"));
            let said = x.get(r, "MESSAGE");
            // "Error: ErrImagePull" repeats the name of the state. Another event of the same kind says why.
            let (text, vague) = (event(&what, &said), said.starts_with("Error: "));
            let last = age(&x.get(r, "LAST SEEN")).map(|a| s.now - a).unwrap_or(0);
            let times = x.get(r, "COUNT").parse().unwrap_or(1);
            match seen.iter_mut().find(|e| e.on == on && e.ns == ns && e.what == what && (e.text == text || vague || e.vague)) {
                Some(e) => {
                    if e.vague && !vague {
                        (e.text, e.vague) = (text, false);
                    }
                    (e.last, e.n) = (e.last.max(last), e.n + times);
                }
                None => seen.push(Seen { ns, on, what, text, last, n: times, vague }),
            }
        }
    }
    seen.sort_by_key(|e| std::cmp::Reverse(e.last));
    let waits: HashMap<(&str, &str), &str> = s
        .good("waits")
        .lines()
        .filter_map(|l| l.split_once('|'))
        .filter_map(|(ns, l)| Some((ns, l.split_once('|')?)))
        .map(|(ns, (pod, said))| ((ns, pod), said))
        .collect();
    let why = |p: &Pod, word: &str| -> String {
        let of = |w: &[&str]| {
            seen.iter()
                .find(|e| !e.vague && e.ns == p.ns && e.on == format!("pod/{}", p.name) && w.contains(&e.what.as_str()))
                .map(|e| e.text.clone())
        };
        let more = match word {
            "Pending" => waits
                .get(&(p.ns.as_str(), p.name.as_str()))
                .filter(|t| !t.is_empty())
                .map(|t| event("FailedScheduling", t))
                .or_else(|| of(&["FailedScheduling"])),
            "ImagePullBackOff" | "ErrImagePull" => of(&["Failed"]),
            "ContainerCreating" | "PodInitializing" => of(&["FailedMount", "FailedAttachVolume", "FailedCreatePodSandBox"]),
            "NotReady" => of(&["Unhealthy"]),
            "CreateContainerConfigError" => of(&["Failed"]),
            _ => None,
        };
        let plain = reason(word).0;
        more.unwrap_or_else(|| if plain.is_empty() { word.to_string() } else { format!("{word}: {plain}") })
    };

    if answered {
        let top: HashMap<&str, Vec<&str>> =
            s.good("top").lines().skip(1).filter_map(|l| Some((l.split_whitespace().next()?, l.split_whitespace().skip(1).collect()))).collect();
        let mut rows = Vec::new();
        let (mut lost, mut shut) = (Vec::new(), Vec::new());
        if let Some(x) = of("node") {
            for r in &x.rows {
                let (name, status) = (bare(x, r), x.get(r, "STATUS"));
                let ready = status.split(',').next() == Some("Ready");
                if !ready {
                    lost.push(name.clone());
                }
                if status.contains("SchedulingDisabled") {
                    shut.push(name.clone());
                }
                let used = top.get(name.as_str()).filter(|t| t.len() >= 4).map(|t| format!("CPU {}, RAM {}", t[1], t[3])).unwrap_or_default();
                let n = pods.iter().filter(|p| p.node == name && p.status != "Completed").count();
                let how = match (ready, status.contains("SchedulingDisabled")) {
                    (false, _) => "mất liên lạc hoặc chưa sẵn sàng",
                    (true, true) => "đang khóa, không nhận pod mới",
                    _ => "sẵn sàng",
                };
                let role = x.get(r, "ROLES");
                rows.push(
                    Row::new([
                        name,
                        how.into(),
                        if role.is_empty() { "worker".into() } else { role },
                        x.get(r, "INTERNAL-IP"),
                        x.get(r, "VERSION"),
                        format!("{n} pod{}{used}", if used.is_empty() { "" } else { ", " }),
                    ])
                    .weight(n as f64)
                    .sev(if !ready {
                        Crit
                    } else if how != "sẵn sàng" {
                        Warn
                    } else {
                        FINE
                    }),
                );
            }
        }
        if !lost.is_empty() {
            d.note(Crit, "nodes", format!("Node không sẵn sàng: {}.", lost.join(", ")));
        }
        if !shut.is_empty() {
            d.note(Warn, "nodes", format!("Node đang bị khóa, không nhận pod mới (cordon): {}.", shut.join(", ")));
        }
        d.fact(
            "Cụm có",
            format!(
                "{} node, {} pod, {} namespace",
                rows.len(),
                if pods.is_empty() { s.line("many").to_string() } else { pods.len().to_string() },
                pods.iter().map(|p| &p.ns).collect::<BTreeSet<_>>().len()
            ),
        );
        d.fact("Hỏi cụm bằng", file.clone()).link = Some(format!("file:{file}"));
        d.table(
            "nodes",
            "Các node",
            format!("{ask} get nodes -o wide"),
            GOT,
            &["Node", "Trạng thái", "Vai trò", "Địa chỉ", "Phiên bản", "Đang chạy"],
            rows,
        );

        // Pods that need somebody
        let mut by: BTreeMap<&str, Vec<&Pod>> = BTreeMap::new();
        let mut rows = Vec::new();
        for p in &pods {
            let ill = p.ill();
            let Some(word) = ill.or_else(|| p.shaky().then_some("shaky")) else { continue };
            by.entry(word).or_default().push(p);
            let text = if word == "shaky" { "đang chạy nhưng hay chết rồi chạy lại".into() } else { why(p, word) };
            let sev = if word == "shaky" { Warn } else { reason(word).1.max(Warn) };
            rows.push(
                Row::new([
                    format!("{}/{}", p.ns, p.name),
                    text,
                    format!("{} lần", p.tries),
                    if p.node.is_empty() { "chưa có".into() } else { p.node.clone() },
                ])
                .link(link(&p.ns, &p.name))
                .sev(sev)
                .at(s.now - p.age),
            );
        }
        rows.sort_by_key(|r| std::cmp::Reverse(r.severity));
        let sick = rows.len();
        if sick > 0 {
            // One line for each reason, because one cause often hits many pods.
            for (word, list) in &by {
                let mut names: Vec<String> = list.iter().map(|p| format!("{}/{}", p.ns, kube::app(&p.name, &p.node).0)).collect();
                names.dedup();
                let more = if names.len() > 4 { format!(" và {} cái khác", names.len() - 4) } else { String::new() };
                let names = names.into_iter().take(4).collect::<Vec<_>>().join(", ");
                let text = match (*word, list.len()) {
                    ("shaky", _) => format!("Đang chạy nhưng hay chết rồi chạy lại: {names}{more}."),
                    (w, 1) => format!("{names}: {}.", why(list[0], w)),
                    (w, _) => format!("{names}{more}: {}.", Some(reason(w).0).filter(|x| !x.is_empty()).unwrap_or(w)),
                };
                d.note(if *word == "shaky" { Warn } else { reason(word).1.max(Warn) }, "sick", text);
            }
        }
        d.table("sick", "Pod cần xem", format!("{ask} get pods -A"), s.st("all"), &["Pod", "Vì sao", "Khởi động lại", "Node"], rows);

        // Everything that runs, wherever it runs, so that a name can be looked up from here
        let mut order: Vec<&Pod> = pods.iter().collect();
        order.sort_by_key(|p| (p.ill().is_none(), !p.shaky(), p.status == "Completed"));
        let rows: Vec<Row> = order
            .iter()
            .take(2000)
            .map(|p| {
                let how = match (p.ill(), p.ready) {
                    (Some("NotReady"), (a, b)) => format!("chưa sẵn sàng {a}/{b}"),
                    (Some(w), _) => w.to_string(),
                    (None, _) if matches!(p.status.as_str(), "Completed" | "Succeeded") => "đã xong việc".into(),
                    (None, (a, b)) if p.status == "Running" && b > 1 => format!("đang chạy {a}/{b}"),
                    (None, _) if p.status == "Running" => "đang chạy".into(),
                    _ => p.status.clone(),
                };
                let sev = p.ill().map(|w| reason(w).1.max(Warn)).unwrap_or(if p.shaky() { Warn } else { FINE });
                Row::new([format!("{}/{}", p.ns, p.name), how, if p.tries > 0 { format!("{} lần", p.tries) } else { String::new() }, p.node.clone()])
                    .link(link(&p.ns, &p.name))
                    .at(s.now - p.age)
                    .sev(sev)
                    .tag(if matches!(p.status.as_str(), "Completed" | "Succeeded") { "done" } else { "" })
            })
            .collect();
        if !rows.is_empty() {
            d.table("all", "Mọi pod", format!("{ask} get pods -A -o wide"), s.st("all"), &["Pod", "Trạng thái", "Khởi động lại", "Node"], rows);
        }

        // What is supposed to run, and how much of it does
        let mut rows = Vec::new();
        let mut short = Vec::new();
        for (want, name) in [("deployment", "Deployment"), ("statefulset", "StatefulSet"), ("daemonset", "DaemonSet")] {
            let Some(x) = of(want) else { continue };
            for r in &x.rows {
                let (has, all) = match x.get(r, "READY").split_once('/') {
                    Some((a, b)) => (a.to_string(), b.to_string()),
                    None => (x.get(r, "READY"), x.get(r, "DESIRED")),
                };
                let (has, all) = (num(&has), num(&all));
                let full = format!("{}/{}", x.get(r, "NAMESPACE"), bare(x, r));
                if has < all {
                    short.push(format!("{full} {has}/{all}"));
                }
                rows.push(
                    Row::new([full, name.to_string(), format!("{has}/{all}"), x.get(r, "IMAGES").replace(',', ", ")])
                        .at(age(&x.get(r, "AGE")).map_or(0, |a| s.now - a))
                        .weight(all)
                        .sev(if has >= all {
                            FINE
                        } else if has == 0.0 {
                            Crit
                        } else {
                            Warn
                        })
                        .tag(want),
                );
            }
        }
        rows.sort_by_key(|r| std::cmp::Reverse(r.severity));
        if !short.is_empty() {
            let more = if short.len() > 6 { format!(" và {} cái khác", short.len() - 6) } else { String::new() };
            d.note(Warn, "loads", format!("Chưa đủ số pod: {}{more}.", short.iter().take(6).cloned().collect::<Vec<_>>().join(", ")));
        }
        d.table("loads", "Workload", format!("{ask} get deploy,sts,ds -A -o wide"), GOT, &["Tên", "Loại", "Đủ pod", "Image"], rows);

        let mut rows = Vec::new();
        if let Some(x) = of("service") {
            let ready: BTreeMap<&str, usize> = k.services.values().chain(&k.doors).map(|w| (w.name.as_str(), w.to.len())).collect();
            for r in &x.rows {
                let full = format!("{}/{}", x.get(r, "NAMESPACE"), bare(x, r));
                let (kind, ports) = (x.get(r, "TYPE"), x.get(r, "PORT(S)"));
                let own = x.get(r, "CLUSTER-IP");
                let ip = Some(x.get(r, "EXTERNAL-IP")).filter(|i| !i.is_empty() && i != "<pending>").unwrap_or_else(|| own.clone());
                let to = match ready.get(full.as_str()) {
                    Some(n) => format!("{n} pod"),
                    None if k.idle.contains(&full) => "không có pod nào sẵn sàng".into(),
                    None if own == "None" => "gọi thẳng tới từng pod".into(),
                    None => String::new(),
                };
                // "80:30080/TCP" is a port that every node opens.
                let door = ports.split(',').find_map(|p| p.split_once(':')).map(|(_, p)| p.split_once('/').unwrap_or((p, "TCP")));
                rows.push(
                    Row::new([
                        full,
                        kind.clone(),
                        format!("{} {}", if ip == "None" { "" } else { &ip }, ports.replace(',', ", ")).trim().to_string(),
                        to.clone(),
                    ])
                    .link(match door {
                        Some((p, proto)) => port_id(&proto.to_lowercase(), "0.0.0.0", p),
                        None if own.parse::<std::net::IpAddr>().is_ok() => format!("peer:{own}"),
                        None => String::new(),
                    })
                    .sev(if to.starts_with("không có") { Warn } else { FINE })
                    .tag(match kind.as_str() {
                        "NodePort" | "LoadBalancer" => "public",
                        _ => "local",
                    }),
                );
            }
        }
        rows.sort_by_key(|r| std::cmp::Reverse(r.severity));
        d.table("svcs", "Service", format!("{ask} get svc -A"), GOT, &["Tên", "Loại", "Địa chỉ và port", "Phía sau"], rows);
        let rows: Vec<Row> = of("ingress")
            .map(|x| {
                x.rows
                    .iter()
                    .map(|r| {
                        let name = format!("{}/{}", x.get(r, "NAMESPACE"), bare(x, r));
                        Row::new([x.get(r, "HOSTS").replace(',', ", "), name, x.get(r, "ADDRESS"), x.get(r, "PORTS")])
                    })
                    .collect()
            })
            .unwrap_or_default();
        if !rows.is_empty() {
            d.table("ings", "Tên miền (Ingress)", format!("{ask} get ingress -A"), GOT, &["Tên miền", "Ingress", "Địa chỉ", "Port"], rows);
        }
        let mut stuck = Vec::new();
        let rows: Vec<Row> = of("persistentvolumeclaim")
            .map(|x| {
                x.rows
                    .iter()
                    .map(|r| {
                        let name = format!("{}/{}", x.get(r, "NAMESPACE"), bare(x, r));
                        let status = x.get(r, "STATUS");
                        let how = match status.as_str() {
                            "Bound" => "đã có ổ",
                            "Pending" => "đang chờ cấp ổ",
                            "Lost" => "mất ổ phía sau",
                            x => x,
                        };
                        if status != "Bound" {
                            stuck.push(name.clone());
                        }
                        Row::new([name, how.into(), x.get(r, "CAPACITY"), x.get(r, "STORAGECLASS")]).sev(if status == "Bound" { FINE } else { Warn })
                    })
                    .collect()
            })
            .unwrap_or_default();
        if !stuck.is_empty() {
            d.note(Warn, "pvcs", format!("PVC chưa có ổ đĩa: {}.", stuck.iter().take(5).cloned().collect::<Vec<_>>().join(", ")));
        }
        if !rows.is_empty() {
            d.table("pvcs", "Ổ đĩa (PVC)", format!("{ask} get pvc -A"), GOT, &["Tên", "Trạng thái", "Dung lượng", "Loại ổ"], rows);
        }
        let rows: Vec<Row> = of("cronjob")
            .map(|x| {
                x.rows
                    .iter()
                    .map(|r| {
                        let name = format!("{}/{}", x.get(r, "NAMESPACE"), bare(x, r));
                        let off = x.get(r, "SUSPEND") == "True";
                        Row::new([name, x.get(r, "SCHEDULE"), if off { "đang tắt" } else { "đang bật" }.into(), x.get(r, "IMAGES")])
                            .at(age(&x.get(r, "LAST SCHEDULE")).map_or(0, |a| s.now - a))
                            .tag(if off { "off" } else { "" })
                    })
                    .collect()
            })
            .unwrap_or_default();
        if !rows.is_empty() {
            d.table("crons", "CronJob", format!("{ask} get cronjob -A"), GOT, &["Tên", "Lịch chạy", "Trạng thái", "Image"], rows);
        }
        let rows = seen
            .iter()
            .take(200)
            .map(|e| {
                let (kind, name) = e.on.split_once('/').unwrap_or(("", &e.on));
                let on = if kind == "node" { format!("node {name}") } else { format!("{}/{name}", e.ns) };
                Row::new([e.text.clone(), on, e.what.clone(), format!("{} lần", e.n)])
                    .link(if kind == "pod" { link(&e.ns, name) } else { String::new() })
                    .at(e.last)
                    .sev(Warn)
            })
            .collect();
        d.table(
            "events",
            "Cảnh báo",
            format!("{ask} get events -A --field-selector type=Warning"),
            s.st("events"),
            &["Chuyện gì", "Ở đâu", "Loại", "Số lần"],
            rows,
        );
        if num(s.line("many")) > 3000.0 {
            d.note(
                Info,
                "sick",
                format!("Cụm có hơn {} pod nên chỉ đọc những pod chưa chạy, để không bắt API server làm việc nặng.", s.line("many")),
            );
        }
    } else if !asked && !cri.is_empty() {
        d.note(
            Info,
            "",
            if master {
                "Máy này không có kubectl hoặc file admin.conf nên chỉ xem được phần của riêng node này."
            } else {
                "Đây là worker, không giữ chìa khóa để hỏi cả cụm. Muốn xem toàn cụm thì mở server control plane."
            },
        );
    }

    // This node alone
    let mut rows = Vec::new();
    let ip_of: HashMap<(&str, &str), &str> = pods.iter().map(|p| ((p.ns.as_str(), p.name.as_str()), p.ip.as_str())).collect();
    for ((ns, pod), list) in &here {
        let list: Vec<_> = list.iter().filter(|b| !b.done(s.now)).collect();
        if list.is_empty() {
            continue;
        }
        let up = list.iter().filter(|b| b.state == "running").count();
        let tries = list.iter().map(|b| b.attempt).max().unwrap_or(0);
        // The names of the log files tell which containers there are, but not how they are.
        let (how, tries, up) = if k.heard {
            (format!("{up}/{} container", list.len()), format!("{tries} lần"), up)
        } else {
            ("không rõ".into(), String::new(), list.len())
        };
        rows.push(
            Row::new([format!("{ns}/{pod}"), how, tries, ip_of.get(&(*ns, *pod)).unwrap_or(&"").to_string()])
                .link(link(ns, pod))
                .weight(list.len() as f64)
                .sev(if up < list.len() { Crit } else { FINE }),
        );
    }
    for (ns, pod, _) in &k.empty {
        rows.push(
            Row::new([format!("{ns}/{pod}"), "chưa có container nào".into(), String::new(), String::new()])
                .link(format!("ctr:{ns}/{pod}/"))
                .sev(Crit),
        );
    }
    rows.sort_by_key(|r| std::cmp::Reverse(r.severity));
    if k.heard {
        d.fact("Pod trên máy này", rows.len().to_string());
    } else if !s.root {
        d.note(Info, "", "Chỉ root mới hỏi được bộ chạy container và chìa khóa của cụm trên máy này. Bật sudo rồi đọc lại để thấy đủ.");
    }
    // Where the whole cluster is listed, its pods are in that list already.
    if !(answered && k.heard && pods.iter().any(|p| here.contains_key(&(p.ns.as_str(), p.name.as_str())))) {
        d.table(
            "pods",
            "Pod trên máy này",
            format!("{tool} pods"),
            if k.heard {
                GOT
            } else if rows.is_empty() {
                Denied
            } else {
                Partial
            },
            &["Pod", "Đang chạy", "Khởi động lại", "Địa chỉ"],
            rows,
        );
    }

    // What the kubelet complains about, for every pod it looks after
    let mut heard: Vec<(Severity, String, String, i64, usize)> = Vec::new();
    for l in s.get("log").lines() {
        let Some((sev, text)) = super::pod::told(l, "") else { continue };
        let on = Klog::new(l).map(|k| k.get("pod").to_string()).unwrap_or_default();
        let same = |a: &str| a == text || a.starts_with("Cứ chạy lên rồi chết") && text.starts_with("Cứ chạy lên rồi chết");
        let at = iso(l).unwrap_or(0);
        match heard.iter_mut().find(|h| h.2 == on && same(&h.1)) {
            Some(h) => (h.1, h.3, h.4) = (text, at, h.4 + 1),
            None => heard.push((sev, text, on, at, 1)),
        }
    }
    heard.sort_by_key(|h| std::cmp::Reverse(h.3));
    // What has not been said again for a while is over.
    heard.iter_mut().filter(|h| s.now - h.3 > 900).for_each(|h| h.0 = FINE);
    let rows = heard
        .into_iter()
        .map(|(sev, text, on, at, n)| {
            let to = on.split_once('/').map(|(ns, pod)| link(ns, pod)).unwrap_or_default();
            Row::new([text, on, format!("{n} lần")]).link(to).at(at).sev(sev).weight(n as f64)
        })
        .collect();
    let name = unit.map(|u| g(u, "Id")).unwrap_or("kubelet".into());
    d.table(
        "log",
        "Kubelet báo lỗi",
        format!("journalctl -u {name} -p err --since -1h"),
        s.st("log"),
        &["Chuyện gì", "Pod", "Số lần, 1 giờ qua"],
        rows,
    );

    let mut rows = Vec::new();
    for l in s.get("certs").lines() {
        let Some((path, rest)) = l.split_once('|') else { continue };
        let Some(until) = rest.split('|').find_map(|x| x.strip_prefix("notAfter=")).and_then(gmt) else { continue };
        let who = rest.split('|').find_map(|x| x.strip_prefix("subject=")).unwrap_or("").trim().to_string();
        let days = (until - s.now).div_euclid(86400);
        let left = if days < 0 { format!("đã hết hạn {} ngày", -days) } else { format!("còn {days} ngày") };
        rows.push(Row::new([path.to_string(), left, who]).at(until).weight(days.max(0) as f64).link(format!("file:{path}")).sev(if days < 7 {
            Crit
        } else if days < 30 {
            Warn
        } else {
            FINE
        }));
    }
    rows.sort_by_key(|r| r.at);
    if let Some(r) = rows.first().filter(|r| r.severity > FINE) {
        let name = r.cells[0].rsplit('/').next().unwrap_or("").to_string();
        let fix =
            if kind == "kubeadm" { " Gia hạn bằng kubeadm certs renew all, rồi khởi động lại các pod điều khiển." } else { "" };
        d.note(r.severity, "certs", format!("Chứng chỉ {name} {}.{fix}", r.cells[1]));
    }
    d.table("certs", "Chứng chỉ", "openssl x509 -enddate -noout -in ...", s.st("certs"), &["File", "Hạn", "Cấp cho"], rows);
    let rows: Vec<Row> = s
        .good("static")
        .lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.splitn(3, '|').collect();
            Some(Row::new([f.get(2)?.rsplit('/').next()?.to_string(), bytes(num(f[0]))]).link(format!("file:{}", f[2])).at(num(f[1]) as i64))
        })
        .collect();
    if !rows.is_empty() {
        d.table("static", "Pod từ file", "ls -l /etc/kubernetes/manifests", GOT, &["File", "Dung lượng"], rows);
    }
    let conf = s.get("conf").trim_start_matches('\n');
    if let Some((path, body)) = conf.split_once('\n').filter(|x| x.0.starts_with('/')) {
        d.text("conf", "Cấu hình kubelet", format!("cat {path}"), s.st("conf"), "conf", body);
        d.fact("File cấu hình", path.to_string()).link = Some(format!("file:{path}"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tables_are_read_by_their_headings() {
        let raw = "NAMESPACE   NAME           READY   LAST SEEN   NOTE\nshop        pod/web-1      1/1     9 (55s ago)   x y  z\nshop        pod/a                  <none>\n\nerror: x\nNAME   STATUS\nn1     Ready,SchedulingDisabled\n";
        let (t, said) = sheets(raw);
        assert_eq!((t.len(), said), (2, vec!["error: x"]));
        let g = |i: usize, r: usize, c| t[i].get(&t[i].rows[r], c);
        assert_eq!(
            (g(0, 0, "NAME"), g(0, 0, "READY"), g(0, 1, "READY"), g(0, 1, "LAST SEEN")),
            ("pod/web-1".into(), "1/1".into(), String::new(), String::new())
        );
        assert_eq!(
            (g(0, 0, "LAST SEEN"), g(1, 0, "STATUS"), g(1, 0, "NOPE")),
            ("9 (55s ago)".into(), "Ready,SchedulingDisabled".into(), String::new())
        );
    }

    #[test]
    fn ages_are_added_up() {
        assert_eq!(
            ["55s", "24m", "3d4h", "2y15d", "", "5", "x", "1h2"].map(age),
            [Some(55), Some(1440), Some(273600), Some(64368000), None, None, None, None]
        );
        assert_eq!(age("99999999999999999999y"), None);
        assert_eq!(age("9999999999999999y"), None);
    }

    #[test]
    fn why_no_node_takes_a_pod() {
        for (said, want) in [
            ("0/2 nodes are available: 2 Insufficient memory. no new claims to deallocate, preemption: 0/2 nodes are available: 2 x.", "2 node không còn đủ RAM"),
            (
                "0/3 nodes are available: 1 node(s) had untolerated taint {node-role.kubernetes.io/control-plane: }, 2 node(s) didn't match Pod's node affinity/selector. preemption: x",
                "1 node chỉ dành cho control plane, 2 node không đúng nhãn mà pod chọn",
            ),
            ("0/1 nodes are available: pod has unbound immediate PersistentVolumeClaims. preemption: x", "chờ ổ đĩa (PVC) được cấp"),
            ("0/4 nodes are available: 1 Too many pods, 3 Insufficient nvidia.com/gpu.", "1 node đã đủ số pod tối đa, 3 node không còn đủ nvidia.com/gpu"),
            ("something else", ""),
        ] {
            assert_eq!(unplaced(said), want);
        }
    }

    #[test]
    fn only_pods_that_need_somebody_are_named() {
        let p = |status: &str, ready, age| Pod {
            ns: "a".into(),
            name: "b".into(),
            status: status.into(),
            ready,
            tries: 0,
            again: None,
            age,
            ip: String::new(),
            node: String::new(),
        };
        for (status, ready, age, want) in [
            ("Running", (2, 2), 5000, None),
            ("Running", (1, 2), 5000, Some("NotReady")),
            ("Running", (0, 1), 10, None),
            ("Completed", (0, 1), 5000, None),
            ("Pending", (0, 1), 20, None),
            ("Pending", (0, 1), 500, Some("Pending")),
            ("Init:0/2", (0, 1), 20, None),
            ("Init:CrashLoopBackOff", (0, 1), 20, Some("CrashLoopBackOff")),
            ("Evicted", (0, 1), 20, Some("Evicted")),
        ] {
            assert_eq!(p(status, ready, age).ill(), want, "{status}");
        }
    }
}
