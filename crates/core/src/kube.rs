//! What a Kubernetes node knows about its pods: their names, how they are, and which address leads to which of them.
use crate::model::{Finding, Severity};
use std::collections::{BTreeSet, HashMap, HashSet};

/// One container of a pod.
#[derive(Default, Clone, Debug, PartialEq)]
pub(crate) struct Boxed {
    pub id: String,
    pub ns: String,
    pub pod: String,
    pub name: String,
    pub image: String,
    /// "running", "exited", "created", or nothing when only its log file told of it
    pub state: &'static str,
    pub created: i64,
    pub attempt: u32,
    /// The pod it belongs to still holds its place, so the kubelet will start the container again.
    pub held: bool,
    pub code: Option<i32>,
    pub why: String,
    pub ended: i64,
}

/// An address or a port that the kernel hands on to pods. Nobody listens there, and no list of ports shows it.
#[derive(Default, Clone, Debug, PartialEq)]
pub(crate) struct Way {
    /// "shop/cache", or nothing for a port that one pod asked for on its node
    pub name: String,
    pub ip: String,
    pub proto: String,
    pub port: String,
    /// "10.244.2.3:6379"
    pub to: Vec<String>,
}

impl Boxed {
    /// It did what it was there for: a job, or the step that prepares a pod. That is history, not something this node runs.
    pub(crate) fn done(&self, now: i64) -> bool {
        self.state == "exited" && self.code == Some(0) && !(self.held && self.attempt >= 3 && now - self.ended < 600)
    }
    /// How it is, in the words Docker has for it, which the rest of the program reads.
    pub(crate) fn told(&self, now: i64) -> (&'static str, String) {
        let code = self.code.unwrap_or(0);
        match self.state {
            "running" => ("running", format!("Up {}", since(now - self.created))),
            // Its pod is still there, so the kubelet only waits a while before it tries again.
            "exited" if self.held => ("restarting", format!("Restarting ({code}) {} ago", since(now - self.ended))),
            "exited" => ("exited", format!("Exited ({code}) {} ago", since(now - self.ended))),
            s => (s, String::new()),
        }
    }
}

#[derive(Default, Debug)]
pub(crate) struct Kube {
    /// The runtime itself has answered, not only the names of the log files.
    pub heard: bool,
    pub boxes: Vec<Boxed>,
    /// Ids of what only holds the network of a pod open
    pub frames: HashSet<String>,
    /// Pods that got a place on this node but not a single container: namespace, name, since when
    pub empty: Vec<(String, String, i64)>,
    /// Addresses of the cluster, by address and port
    pub services: HashMap<(String, String), Way>,
    /// Ports that this node opens for pods
    pub doors: Vec<Way>,
    /// Addresses with nobody behind them
    pub idle: BTreeSet<String>,
    /// File, and until when it is valid
    pub certs: Vec<(String, i64)>,
    /// There is supposed to be a kubelet here.
    pub joined: bool,
}

/// The letters Kubernetes makes up endings from. There are no vowels, so that they never spell a word.
fn made_up(s: &str) -> bool {
    s.bytes().all(|b| b"bcdfghjklmnpqrstvwxz2456789".contains(&b))
}

/// "web-7dc654f49b-2xqnw" is one of the copies of "web", and "2xqnw" tells it from the others.
pub(crate) fn app<'a>(pod: &'a str, node: &str) -> (&'a str, &'a str) {
    // A pod described by a file on the node itself carries the name of that node.
    if let Some(x) = pod.strip_suffix(node).and_then(|x| x.strip_suffix('-')).filter(|x| !x.is_empty() && !node.is_empty()) {
        return (x, "");
    }
    let Some((base, end)) = pod.rsplit_once('-').filter(|(b, e)| !b.is_empty() && e.len() == 5 && made_up(e)) else { return (pod, "") };
    match base.rsplit_once('-') {
        // The version of a Deployment, or the minute at which a CronJob ran
        Some((b, v)) if !b.is_empty() && ((7..=10).contains(&v.len()) && made_up(v) || v.len() >= 8 && v.bytes().all(|b| b.is_ascii_digit())) => {
            (b, end)
        }
        _ => (base, end),
    }
}

/// A Service without the name of its port: "shop/web:http" is "shop/web".
pub(crate) fn plain(service: &str) -> &str {
    service.split(':').next().unwrap_or(service)
}

/// One line of `ways` in kube.sh, with its kind: "s" an address of the cluster, "x" one with nobody behind it, "n" a port that every node
/// opens, "h" one that a single pod asked for.
pub(crate) fn way(l: &str) -> Option<(&str, Way)> {
    let [kind, name, ip, proto, port, to] = l.split('|').collect::<Vec<_>>()[..] else { return None };
    let ip = ip.trim_end_matches("/32").trim_end_matches("/128");
    let to = to.split_whitespace().map(Into::into).collect();
    Some((kind, Way { name: plain(name).into(), ip: ip.into(), proto: proto.into(), port: port.into(), to }))
}

pub(crate) fn read(body: &str) -> Kube {
    let mut k = Kube::default();
    let (mut ready, mut names, mut ends) = (HashMap::new(), Vec::new(), HashMap::new());
    for l in body.lines() {
        let f: Vec<&str> = l.split('|').collect();
        match f[..] {
            ["pods", id, state, at, _, _, ns, pod, ..] => {
                k.heard = true;
                k.frames.insert(id.into());
                if state == "SANDBOX_READY" {
                    ready.insert(id, (ns, pod, at.parse().unwrap_or(0)));
                }
            }
            ["ps", id, state, at, attempt, frame, ns, pod, name, image, ..] => {
                k.heard = true;
                k.boxes.push(Boxed {
                    id: id.into(),
                    ns: ns.into(),
                    pod: pod.into(),
                    name: name.into(),
                    image: image.into(),
                    state: match state {
                        "CONTAINER_RUNNING" => "running",
                        "CONTAINER_EXITED" => "exited",
                        _ => "created",
                    },
                    created: at.parse().unwrap_or(0),
                    attempt: attempt.parse().unwrap_or(0),
                    held: ready.contains_key(frame),
                    ..Default::default()
                });
                if let Some(r) = ready.get_mut(frame) {
                    r.2 = 0; // not empty
                }
            }
            ["end", id, code, why, at] => {
                ends.insert(id, (code.parse().ok(), why, crate::look::iso(at).unwrap_or(0)));
            }
            ["img", id, name] if id.len() > 9 => names.push((id, name)),
            // PODNAME_NAMESPACE_CONTAINER-ID.log
            ["log", file] => {
                let Some((rest, id)) = file.strip_suffix(".log").and_then(|x| x.rsplit_once('-')).filter(|x| x.1.len() == 64) else { continue };
                if let [pod, ns, name] = rest.split('_').collect::<Vec<_>>()[..] {
                    k.boxes.push(Boxed { id: id.into(), ns: ns.into(), pod: pod.into(), name: name.into(), ..Default::default() });
                }
            }
            ["s" | "n" | "h" | "x", ..] => match way(l) {
                Some(("s", w)) if w.proto == "tcp" => {
                    k.services.insert((w.ip.clone(), w.port.clone()), w);
                }
                Some(("n" | "h", w)) => k.doors.push(w),
                Some(("x", w)) => {
                    k.idle.insert(w.name);
                }
                _ => {}
            },
            ["cert", file, end] => {
                if let Some(t) = end.strip_prefix("notAfter=").and_then(crate::look::gmt) {
                    k.certs.push((file.into(), t));
                }
            }
            ["kubelet", _] => k.joined = true,
            _ => {}
        }
    }
    for b in &mut k.boxes {
        if let Some((code, why, at)) = ends.get(b.id.as_str()) {
            (b.code, b.why, b.ended) = (*code, why.to_string(), *at);
        }
        let hash = b.image.rsplit(':').next().unwrap_or("").to_string();
        // "kube-proxy" is also there as "kube-proxy-amd64".
        if let Some((_, name)) = names.iter().filter(|(id, _)| hash.starts_with(id)).min_by_key(|x| x.1.len()) {
            b.image = name.trim_end_matches(":<none>").trim_start_matches("docker.io/library/").trim_start_matches("docker.io/").into();
        }
    }
    let mut left: Vec<_> = ready.into_values().filter(|r| r.2 > 0).map(|(ns, pod, at)| (ns.to_string(), pod.to_string(), at)).collect();
    left.sort();
    k.empty = left;
    // The newest attempt speaks for a container; a running one is always the newest.
    k.boxes.sort_by_key(|b| (b.state != "running", std::cmp::Reverse((b.created, b.attempt))));
    k
}

/// Which container of which pod: namespace, pod, container
pub(crate) type Place = (String, String, String);
/// What a container is called wherever its pod runs, and the ending that tells the copies of the pod apart
pub(crate) fn names(boxes: &[&Boxed], node: &str) -> HashMap<Place, (String, String)> {
    let mut mates: HashMap<(&str, &str), usize> = HashMap::new();
    for b in boxes {
        *mates.entry((&b.ns, &b.pod)).or_default() += 1;
    }
    boxes
        .iter()
        .map(|b| {
            let (base, end) = app(&b.pod, node);
            let alone = mates[&(b.ns.as_str(), b.pod.as_str())] == 1 || b.name == base || b.name.is_empty();
            let name = if alone { base.to_string() } else { format!("{base}/{}", b.name) };
            ((b.ns.clone(), b.pod.clone(), b.name.clone()), (name, end.to_string()))
        })
        .collect()
}
/// What a container is called on the screen: by what it does, not by the ending that changes with each rollout.
pub(crate) fn labels(boxes: &[&Boxed], node: &str) -> HashMap<Place, String> {
    let all = names(boxes, node);
    let mut same: HashMap<(&str, &str), usize> = HashMap::new();
    for (at, (name, _)) in &all {
        *same.entry((&at.0, name)).or_default() += 1;
    }
    // Copies of the same thing on one node are told apart by the ending of their pod.
    let twice = |at: &Place, name: &str, end: &str| same[&(at.0.as_str(), name)] > 1 && !end.is_empty();
    all.iter().map(|(at, (name, end))| (at.clone(), if twice(at, name, end) { format!("{name} {end}") } else { name.clone() })).collect()
}

/// Whether it is up to the scheduler on which node this pod runs, told by its name alone. A DaemonSet runs on every node, and a file on the
/// node itself makes a pod that never leaves it.
pub(crate) fn roams(pod: &str, node: &str) -> bool {
    let (base, end) = app(pod, node);
    if end.is_empty() {
        base == pod
    } else {
        pod.len() > base.len() + 1 + end.len()
    }
}

/// "16473216Ki", "1500m", "4": amounts the way Kubernetes writes them
pub(crate) fn amount(s: &str) -> f64 {
    let (n, unit) = s.split_at(s.find(|c: char| !c.is_ascii_digit() && c != '.').unwrap_or(s.len()));
    let by = match unit {
        "m" => 0.001,
        "k" => 1e3,
        "M" => 1e6,
        "G" => 1e9,
        "T" => 1e12,
        "Ki" => 1024.0,
        "Mi" => 1048576.0,
        "Gi" => 1073741824.0,
        "Ti" => 1099511627776.0,
        _ => 1.0,
    };
    n.parse().unwrap_or(0.0) * by
}

/// "3 minutes", the way Docker writes it, because the rest of the program reads that
pub(crate) fn since(s: i64) -> String {
    let s = s.max(0);
    let (n, unit) = match s {
        0..=59 => (s, "second"),
        60..=3599 => (s / 60, "minute"),
        3600..=86399 => (s / 3600, "hour"),
        _ => (s / 86400, "day"),
    };
    format!("{n} {unit}{}", if n == 1 { "" } else { "s" })
}

/// What is wrong with the node itself, apart from what its containers say.
pub(crate) fn findings(k: &Kube, now: i64, kubelet: Option<bool>, out: &mut Vec<Finding>) {
    let mut add = |severity, penalty, title: String| out.push(Finding { severity, penalty, title, node: Some("kube".into()) });
    if k.joined && kubelet == Some(false) {
        add(Severity::Crit, 20, "kubelet không chạy: node này không nhận việc từ cụm Kubernetes và không ai trông các pod nữa".into());
    }
    for (file, until) in &k.certs {
        let days = (until - now).div_euclid(86400);
        let name = file.rsplit('/').next().unwrap_or(file);
        if days < 0 {
            add(Severity::Crit, 25, format!("Chứng chỉ của Kubernetes đã hết hạn {} ngày trước ({name})", -days));
        } else if days < 30 {
            let (s, p) = if days < 7 { (Severity::Crit, 15) } else { (Severity::Warn, 8) };
            add(s, p, format!("Chứng chỉ của Kubernetes hết hạn sau {days} ngày nữa ({name})"));
        }
    }
    if !k.idle.is_empty() {
        let some: Vec<&str> = k.idle.iter().take(4).map(String::as_str).collect();
        let more = if k.idle.len() > 4 { format!(" và {} cái khác", k.idle.len() - 4) } else { String::new() };
        add(Severity::Warn, 5, format!("Service không có pod nào sẵn sàng phía sau, gọi vào là bị từ chối: {}{more}", some.join(", ")));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_name_of_an_app_is_found_in_the_name_of_its_pod() {
        for (pod, want) in [
            ("web-7dc654f49b-2xqnw", ("web", "2xqnw")),
            ("coredns-66bc5c9577-bh4l6", ("coredns", "bh4l6")),
            ("ingress-nginx-controller-6d59d95796-5vxqg", ("ingress-nginx-controller", "5vxqg")),
            ("kube-proxy-qwdkb", ("kube-proxy", "qwdkb")),
            ("backup-29978672-p5pfs", ("backup", "p5pfs")),
            ("cache-0", ("cache-0", "")),
            ("etcd-node-a", ("etcd", "")),
            ("my-tool", ("my-tool", "")),
            // Real words have vowels.
            ("node-agent-green", ("node-agent-green", "")),
            ("node-a", ("node-a", "")),
            ("-bcdfg", ("-bcdfg", "")),
            ("", ("", "")),
        ] {
            assert_eq!(app(pod, "node-a"), want, "{pod}");
        }
        assert_eq!(app("etcd-x", ""), ("etcd-x", ""));
    }

    #[test]
    fn some_pods_run_on_every_node_and_others_where_there_is_room() {
        for (pod, want) in [
            ("web-7dc654f49b-2xqnw", true),
            ("backup-29978672-p5pfs", true),
            ("cache-0", true),
            ("my-tool", true),
            ("kube-proxy-qwdkb", false),
            ("etcd-node-a", false),
        ] {
            assert_eq!(roams(pod, "node-a"), want, "{pod}");
        }
    }

    #[test]
    fn amounts_are_told_in_many_units() {
        assert_eq!(["4", "1500m", "16473216Ki", "110", "2Gi", "", "x"].map(amount), [4.0, 1.5, 16473216.0 * 1024.0, 110.0, 2147483648.0, 0.0, 0.0]);
    }

    #[test]
    fn a_way_says_where_the_kernel_hands_a_call() {
        let (kind, w) = way("s|shop/web:http|10.102.4.124/32|tcp|80|10.244.0.42:8080 10.244.2.7:8080").unwrap();
        assert_eq!((kind, w.name.as_str(), w.ip.as_str(), w.port.as_str(), w.to.len()), ("s", "shop/web", "10.102.4.124", "80", 2));
        assert_eq!(way("s|x|y"), None);
        let k = read("x|shop/pay|10.104.240.96/32|tcp|8000|\nn|shop/web|||30080|\nh||10.0.0.5|tcp|80|10.244.0.7:80\nkubelet|\nrác");
        assert_eq!((k.idle.len(), k.doors.len(), k.joined, k.heard), (1, 2, true, false));
    }

    #[test]
    fn time_is_told_the_way_docker_does() {
        assert_eq!([0, 1, 59, 60, 7200, 86400 * 3].map(since), ["0 seconds", "1 second", "59 seconds", "1 minute", "2 hours", "3 days"]);
    }
}
