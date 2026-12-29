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

#[test]
fn no_secret_gets_through() {
    for raw in [include_str!("distro/centos7-root.txt"), include_str!("distro/centos7-ops.txt"), include_str!("distro/ubuntu1604-ops.txt")] {
        assert!(raw.contains("Bi-mat"));
        assert!(!serde_json::to_string(&parse(raw, 0)).unwrap().contains("Bi-mat"));
    }
}
