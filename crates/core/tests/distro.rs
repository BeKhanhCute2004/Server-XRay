//! Output recorded from real servers (containers made by tests/e2e/up.sh) whose tools are old, cut down or refused.
use xray_core::{model::*, parse, Snapshot};

fn owner<'a>(s: &'a Snapshot, port: &str) -> &'a str {
    s.edges.iter().find(|e| e.from == port && e.kind == "listens").map_or("", |e| e.to.as_str())
}
fn state<'a>(s: &'a Snapshot, id: &str) -> &'a str {
    s.nodes.iter().find(|n| n.id == id).and_then(|n| n.detail.get("state")).map_or("", |x| x.as_str())
}
fn group(s: &Snapshot, g: &str) -> GroupStatus {
    s.groups[g]
}

/// systemd 219 on cgroup v1: ps cuts the list of groups short, `ss` prints a heading.
#[test]
fn centos_7() {
    let s = parse(include_str!("distro/centos7-root.txt"), 0);
    assert_eq!(s.host.os, "CentOS Linux 7 (Core)");
    assert_eq!(owner(&s, "port:tcp:public:8080"), "svc:shop-api.service");
    assert_eq!(state(&s, "svc:backup.service"), "failed");
    assert!(s.host.boxed && !s.nodes.iter().any(|n| n.kind == Kind::Container), "the server itself is not one of its containers");

    let s = parse(include_str!("distro/centos7-ops.txt"), 0);
    assert_eq!((group(&s, "network"), group(&s, "logs")), (GroupStatus::Partial, GroupStatus::Denied));
    assert_eq!(owner(&s, "port:tcp:public:8080"), "svc:shop-api.service", "its own process is still found");
    assert!(s.marks.files["/etc/passwd"].sum.is_some() && s.marks.files.get("/etc/shadow").is_none_or(|m| m.sum.is_none()));
}

/// `ss` without -H, and systemd that does not answer ordinary users.
#[test]
fn ubuntu_16_04_without_rights() {
    let s = parse(include_str!("distro/ubuntu1604-ops.txt"), 0);
    assert!(s.nodes.iter().any(|n| n.id == "port:tcp:public:22"));
    assert_eq!(group(&s, "services"), GroupStatus::Partial, "names come from the process list alone");
    assert!(s.nodes.iter().any(|n| n.id == "svc:shop-api.service"));
    assert!(!s.reasons["services"].is_empty());
}

/// No ss, no systemd, no journal: the kernel's own tables have to do.
#[test]
fn alpine() {
    let s = parse(include_str!("distro/alpine-root.txt"), 0);
    assert!(owner(&s, "port:tcp:public:8080").starts_with("proc:"));
    assert_eq!((group(&s, "network"), group(&s, "services")), (GroupStatus::Ok, GroupStatus::Missing));
    let s = parse(include_str!("distro/alpine-ops.txt"), 0);
    assert_eq!(group(&s, "network"), GroupStatus::Partial);
    assert!(s.nodes.iter().any(|n| n.id == "port:tcp:public:8080"));

    let s = parse(include_str!("distro/openrc-root.txt"), 0);
    assert_eq!((state(&s, "svc:shop-api.service"), state(&s, "svc:backup.service")), ("running", "failed"));
}

/// A terminal opened beside the scan is not a change on the server; what runs in it is.
#[test]
fn the_visit_itself_is_left_out() {
    let raw = include_str!("distro/centos7-root.txt");
    let me = raw.lines().find_map(|l| l.strip_prefix("sid=")).unwrap();
    let door = raw.lines().map(|l| l.split_whitespace().collect::<Vec<_>>()).find(|f| f.len() > 3 && f[0] == me && f[1] == me).unwrap()[2];
    let more = format!("@@XRAY proc\n90001 90001 {door} root Ss 0.0 4000 1 / -bash\n90001 90002 90001 root S+ 0.0 9000 1 / python3 -m http.server\n90003 90003 7 root Ss 0.0 4000 1 / -zsh\n");
    let s = parse(&raw.replacen("@@XRAY proc\n", &more, 1), 0);
    let has = |id: &str| s.nodes.iter().any(|n| n.id == id);
    assert!(!has("proc:bash") && has("proc:python3") && has("proc:zsh"), "{:?}", s.nodes.iter().map(|n| &n.id).collect::<Vec<_>>());
}

#[test]
fn no_secret_gets_through() {
    for raw in [include_str!("distro/centos7-root.txt"), include_str!("distro/centos7-ops.txt"), include_str!("distro/ubuntu1604-ops.txt")] {
        assert!(raw.contains("Bi-mat"));
        assert!(!serde_json::to_string(&parse(raw, 0)).unwrap().contains("Bi-mat"));
    }
}

/// Two nodes of one cluster, set up by kubeadm. Docker knows nothing of what runs there.
#[test]
fn kubernetes_names_its_containers_by_what_they_do() {
    let s = parse(include_str!("distro/kube-root.txt"), 0);
    let by = |id: &str| s.nodes.iter().find(|n| n.id == id).unwrap_or_else(|| panic!("no {id}"));
    let told = |id: &str| (by(id).label.as_str(), state(&s, id), by(id).severity);
    assert_eq!(group(&s, "containers"), GroupStatus::Ok);
    assert_eq!(told("ctr:kube-system/etcd-xk-node/etcd"), ("etcd", "running", Severity::Ok));
    // The one a pod is named after takes its name, the other says whom it helps, and two copies on one node are told apart.
    assert_eq!(told("ctr:shop/web-6b69889bd8-fwx88/web"), ("web", "running", Severity::Ok));
    assert_eq!(told("ctr:shop/web-6b69889bd8-fwx88/log-tail").0, "web/log-tail");
    assert_eq!(told("ctr:kube-system/coredns-66bc5c9577-2r9bb/coredns").0, "coredns 2r9bb");
    assert_eq!(told("ctr:shop/api-7d68cdf879-7pvth/api"), ("api", "restarting", Severity::Crit));
    assert_eq!(told("ctr:shop/pay-5f9f5998b6-pt2q2/"), ("pay", "waiting", Severity::Warn));
    // The shorter of two names for one image, and no pod for jobs that are done or for the container that only holds a network open.
    assert_eq!(by("ctr:kube-system/kube-proxy-gsntb/kube-proxy").detail["image"], "registry.k8s.io/kube-proxy:v1.34.0");
    assert!(!s.nodes.iter().any(|n| n.id.contains("backup-") || n.id == "ctr:frame" || n.label.contains("pause")));
    let says = |t: &str| {
        s.health
            .findings
            .iter()
            .find(|f| f.title.contains(t))
            .and_then(|f| f.node.as_deref())
            .unwrap_or_else(|| panic!("{t}: {:?}", s.health.findings))
    };
    assert_eq!(
        says("report (shop) khởi động lại liên tục (16 lần), lần cuối bị giết vì vượt giới hạn RAM"),
        "ctr:shop/report-6ffc4cbbb5-p9nmj/report"
    );
    assert_eq!(says("Service không có pod nào sẵn sàng phía sau"), "kube");

    // Nobody listens on a NodePort: the kernel hands it on, on every node to the pods wherever they run.
    assert_eq!(owner(&s, "port:tcp:public:30080"), "ctr:shop/web-6b69889bd8-fwx88/web");
    let call = s.talks.iter().find(|t| t.port == 6379 && t.out).unwrap();
    assert_eq!(
        (call.who.as_str(), call.via.as_str(), &call.to[..]),
        ("ctr:shop/web-6b69889bd8-fwx88/web", "shop/cache", &["10.244.2.6:6379".to_string()][..])
    );

    let s = parse(include_str!("distro/kube-work.txt"), 0);
    let mut of: Vec<&str> = s.edges.iter().filter(|e| e.from == "port:tcp:public:30080" && e.kind == "listens").map(|e| e.to.as_str()).collect();
    of.sort();
    assert_eq!(of, ["ctr:shop/web-6b69889bd8-7dpvc/web", "ctr:shop/web-6b69889bd8-f4qxx/web"]);
}

/// Only root may ask the runtime. The names of the log files are open to everybody.
#[test]
fn kubernetes_without_rights_still_names_its_pods() {
    let s = parse(include_str!("distro/kube-ops.txt"), 0);
    assert_eq!(group(&s, "containers"), GroupStatus::Partial);
    let web = s.nodes.iter().find(|n| n.id == "ctr:shop/web-6b69889bd8-fwx88/web").unwrap();
    assert_eq!((web.label.as_str(), web.detail.get("state"), web.severity), ("web", None, Severity::Ok));
    assert!(!web.members.is_empty() && !s.health.findings.iter().any(|f| f.title.contains("kubelet không chạy")));
}
