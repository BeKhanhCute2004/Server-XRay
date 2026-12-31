use xray_core::{model::*, parse, Snapshot};

const RAW: &str = include_str!("scan.txt");

fn sample() -> Snapshot {
    parse(RAW, 0)
}
fn has(s: &Snapshot, from: &str, to: &str, kind: &str) -> bool {
    s.edges.iter().any(|e| e.from == from && e.to == to && e.kind == kind)
}

#[test]
fn joins_ports_processes_containers_and_disks() {
    let s = sample();
    for (f, t, k) in [
        ("port:tcp:public:443", "svc:nginx.service", "listens"),
        ("port:tcp:public:8080", "ctr:shop-api", "listens"),
        ("svc:nginx.service", "port:tcp:public:8080", "calls"),
        ("svc:shop-worker.service", "port:tcp:local:5432", "calls"),
        ("ctr:shop-api", "vol:api_uploads", "uses"),
        ("vol:api_uploads", "mnt:/var/lib/docker", "stored_on"),
        ("bind:/data/minio", "mnt:/data", "stored_on"),
        ("peer:10.20.0.5", "port:tcp:public:443", "connects"),
        ("svc:shop-worker.service", "peer:10.20.0.40", "connects"),
    ] {
        assert!(has(&s, f, t, k), "{f} -{k}-> {t}");
    }
}

#[test]
fn systemd_that_holds_a_port_for_a_service_is_not_its_owner() {
    let who = |users: &str| {
        let s = parse(&RAW.replace("users:((\"sshd\",pid=640,fd=6))", users), 0);
        s.edges.iter().filter(|e| e.from == "port:tcp:public:22" && e.kind == "listens").map(|e| e.to.clone()).collect::<Vec<_>>().join(",")
    };
    assert_eq!(who("users:((\"sshd\",pid=640,fd=3),(\"systemd\",pid=1,fd=67))"), "svc:ssh.service");
    // Nobody has come in yet, so the service is not running.
    assert!(who("users:((\"systemd\",pid=1,fd=67))").starts_with("proc:"));
}

#[test]
fn secrets_never_reach_the_snapshot() {
    let j = serde_json::to_string(&sample()).unwrap();
    assert!(RAW.contains("S3cret") && RAW.contains("hunter2"));
    assert!(!j.contains("S3cret") && !j.contains("hunter2"));
}

#[test]
fn the_scan_leaves_itself_out() {
    let s = sample();
    assert!(RAW.contains(" sh -s") && RAW.contains(" ps -e "));
    assert!(s.nodes.iter().all(|n| n.members.iter().all(|m| m.name != "sh" && m.name != "ps")));
}

#[test]
fn scores_and_explains() {
    let s = sample();
    let t: Vec<&str> = s.health.findings.iter().map(|f| f.title.as_str()).collect();
    for want in ["/data đã dùng 91%", "backup-nightly", "image-resizer", "Redis", "OOM"] {
        assert!(t.iter().any(|x| x.contains(want)), "{want} missing in {t:?}");
    }
    let lost: u32 = s.health.findings.iter().map(|f| f.penalty).sum();
    assert_eq!(s.health.score, 100u32.saturating_sub(lost));
}

#[test]
fn missing_rights_degrade_one_group_only() {
    let s = sample();
    assert_eq!(s.groups["network"], GroupStatus::Partial);
    assert_eq!(s.groups["logs"], GroupStatus::Partial);
    let (a, rest) = RAW.split_once("@@XRAY ctr\n").unwrap();
    let (_, b) = rest.split_once("@@END ctr 0").unwrap();
    let s = parse(&format!("{a}@@XRAY ctr\npermission denied while trying to connect to the docker API\n@@END ctr 1{b}"), 0);
    assert_eq!(s.groups["containers"], GroupStatus::Denied);
    assert_eq!(s.groups["storage"], GroupStatus::Ok);
    assert!(s.nodes.iter().any(|n| n.kind == Kind::Service));
}

#[test]
fn a_read_only_file_system_is_full_on_purpose_unless_it_was_locked() {
    let with = |ro: &str| parse(&RAW.replace("@@XRAY inode\n", &format!("@@XRAY ro\n{ro}\n@@END ro 0\n\n@@XRAY inode\n")), 0);
    let about =
        |s: &Snapshot| s.health.findings.iter().filter(|f| f.node.as_deref() == Some("mnt:/data")).map(|f| f.title.clone()).collect::<Vec<_>>();
    assert_eq!(about(&with("")), ["Ổ đĩa /data đã dùng 91%"]);
    assert!(about(&with("/data -\n/media/cdrom ro")).is_empty());
    assert!(about(&with("/data ro")).is_empty());
    for x in ["/data rw", "/data !"] {
        assert_eq!(about(&with(x)), ["Ổ đĩa /data đã bị khóa ghi, thường là do lỗi ổ đĩa"]);
    }
}

#[test]
fn a_share_that_gives_no_answer_is_named() {
    let with = |lines: &str| parse(&RAW.replace("@@XRAY inode\n", &format!("@@XRAY share\n{lines}\n@@END share 0\n\n@@XRAY inode\n")), 0);
    let s = with(
        "124 nfs4 nas01:/exports/kho 10.0.0.5 /mnt/kho \n\
         1 fuse.s3fs s3fs - /mnt/may-khac stat: cannot read file system information for '/mnt/may-khac': Transport endpoint is not connected\n\
         0 cifs //nas02/kho\\040chung 10.0.0.6 /mnt/kho\\040chung 4096 500000000 35000000 35000000 10000000 9000000\n\
         0 fuse.sshfs an:matkhau@nas03:/x - /home/an/x 4096 0 0 0 0 0\n\
         1 fuse.sshfs nas04:/x - /home/binh/x stat: cannot read file system information for '/home/binh/x': Permission denied",
    );
    let about = |id: &str| s.health.findings.iter().filter(|f| f.node.as_deref() == Some(id)).map(|f| f.title.as_str()).collect::<Vec<_>>();
    assert_eq!(about("mnt:/mnt/kho"), ["Ổ mạng /mnt/kho không trả lời (máy nas01, 10.0.0.5), chương trình đụng vào sẽ bị treo"]);
    assert_eq!(about("mnt:/mnt/may-khac"), ["Ổ mạng /mnt/may-khac báo lỗi: Transport endpoint is not connected"]);
    assert_eq!(about("mnt:/mnt/kho chung"), ["Ổ mạng /mnt/kho chung đã dùng 93%"]);
    let node = |id: &str| s.nodes.iter().find(|n| n.id == id).unwrap_or_else(|| panic!("no {id}"));
    assert_eq!(
        (node("mnt:/mnt/kho chung").detail["size"].as_str(), node("mnt:/mnt/kho chung").detail["server"].as_str()),
        ("1.9 TB", "nas02, 10.0.0.6")
    );
    assert!(!serde_json::to_string(&s).unwrap().contains("matkhau"));
    // Not known is neither empty nor broken.
    for id in ["mnt:/home/an/x", "mnt:/home/binh/x"] {
        assert!(about(id).is_empty() && node(id).load.is_none() && !node(id).detail.contains_key("size"), "{id}");
    }
    assert_eq!(s.groups["storage"], GroupStatus::Ok);

    let (up, down) =
        ("0 nfs4 nas01:/exports/kho 10.0.0.5 /mnt/kho 4096 500000 350000 350000 100 90", "124 nfs4 nas01:/exports/kho 10.0.0.5 /mnt/kho ");
    let change = |a, b| {
        let d = xray_core::diff::diff(&with(a), &Snapshot { taken_at: 2, ..with(b) });
        d.changes.into_iter().map(|c| (c.title, c.before, c.after, c.severity)).collect::<Vec<_>>()
    };
    assert_eq!(change(up, down), [("Ổ mạng /mnt/kho".into(), "dùng được".into(), "không trả lời".into(), Severity::Crit)]);
    assert_eq!(change(down, up), [("Ổ mạng /mnt/kho".into(), "không trả lời".into(), "dùng được".into(), Severity::Info)]);
    assert!(change(down, down).is_empty());
}

#[test]
fn time_that_ran_out_behind_a_pipe_is_not_taken_for_nothing_there() {
    let s = parse(&RAW.replace("\n@@END conn 0", "\n@@SLOW\n\n@@END conn 0").replace("\n@@END marks 0", "\n@@SLOW\n\n@@END marks 0"), 0);
    assert_eq!(s.groups["connections"], GroupStatus::Timeout);
    assert!(s.nodes.iter().any(|n| n.kind == Kind::Peer), "what had arrived by then is still there");
    assert!(s.marks.files.is_empty(), "half a list would look as if the rest had been deleted");
    assert_eq!(parse(RAW, 0).groups["connections"], GroupStatus::Ok);
}

#[test]
fn a_crowd_is_counted_in_full() {
    let few = parse(RAW, 0);
    let mut many = parse(&RAW.replace("\n@@END conn 0", "\ntotal ESTAB 23456\n\n@@END conn 0"), 1);
    assert_eq!(many.host.connection_count, 23456);
    assert!(many.health.findings.iter().any(|f| f.title.contains("23456") && f.title.contains(&few.host.connection_count.to_string())));
    assert_eq!(few.health.score, many.health.score, "being busy is no fault");
    // Nobody can tell who was in the part that was only counted.
    let x = many.nodes.iter().position(|n| n.kind == Kind::Peer).unwrap();
    let gone = many.nodes.remove(x);
    let said = |a: &Snapshot| {
        xray_core::diff::diff(a, &Snapshot { taken_at: 2, ..few.clone() }).changes.into_iter().find(|c| c.title == gone.label).unwrap().after
    };
    assert!(said(&many).contains("nhóm kết nối nhiều nhất"));
    many.host.connection_count = 9;
    assert!(said(&many).contains("lần trước không thấy"));
}

#[test]
fn survives_cut_input() {
    for i in (0..RAW.len()).step_by(97) {
        parse(&RAW[..i], 0);
        parse(&RAW[i..], 0);
    }
    parse("", 0);
}

#[test]
fn a_scan_that_stops_half_way_says_why() {
    let half = &RAW[..RAW.find("\n@@XRAY svc").unwrap()];
    let s = parse(&format!("{half}\n@@CUT\n"), 0);
    // The services still have their names, from the control groups of what runs.
    assert_eq!((s.groups["processes"], s.groups["services"], s.groups["storage"]), (GroupStatus::Ok, GroupStatus::Partial, GroupStatus::Timeout));
    let s = parse(&format!("{half}\n@@SAID sh: 51: Syntax error: end of file unexpected\n"), 0);
    assert_eq!(s.groups["storage"], GroupStatus::Failed);
    assert!(s.reasons["storage"].contains("Syntax error"), "{:?}", s.reasons);
}

#[test]
fn containers_have_a_network_of_their_own() {
    let api = "1".repeat(12);
    let raw = RAW
        .replace(&format!("{}|0|", "2".repeat(64)), &format!("{}|0 172.18.0.7|", "2".repeat(64)))
        // Without the proxy of Docker nothing out here listens on the port that leads into the container.
        .replace("tcp   LISTEN 0 511 0.0.0.0:8080 0.0.0.0:* \n", "")
        + &format!(
            "\n@@XRAY talk\n2 {api} 01 out 050012AC 0BB8 070012AC\n3 {api} 02 out 050012AC 1538 1E00140A\n4 {api} 01 in 050012AC 1F90 0600140A\n\n@@END talk 0\n"
        );
    let s = parse(&raw, 0);
    for (f, t, k) in [
        ("ctr:shop-api", "ctr:shop-web", "calls"),
        ("ctr:shop-api", "peer:10.20.0.30", "connects"),
        ("port:tcp:public:8080", "ctr:shop-api", "listens"),
        ("peer:10.20.0.6", "port:tcp:public:8080", "connects"),
    ] {
        assert!(has(&s, f, t, k), "{f} -{k}-> {t}");
    }
    let of = |id: &str, k: &str| s.nodes.iter().find(|n| n.id == id).unwrap().detail.get(k).cloned().unwrap_or_default();
    assert_eq!((of("ctr:shop-api", "ip"), of("ctr:shop-web", "ip")), ("172.18.0.5".into(), "172.18.0.7".into()));
    assert_eq!(of("ctr:shop-web", "restarts"), "0");
    assert_eq!(of("peer:10.20.0.30", "unanswered"), "3");
    assert!(s.health.findings.iter().any(|f| f.title == "shop-api gọi 10.20.0.30:5432 mà không ai trả lời" && f.severity == Severity::Warn));
    // The list keeps them all apart: which program, which port, how many.
    let talk = s.talks.iter().find(|t| t.ip == "10.20.0.6" && t.port == 8080).unwrap();
    assert_eq!((talk.out, talk.who.as_str(), talk.open), (false, "port:tcp:public:8080", 4));
}

#[test]
fn a_program_that_takes_no_more_callers_is_found() {
    let line = "tcp   LISTEN 0 511 0.0.0.0:8080 0.0.0.0:* \n";
    assert!(RAW.contains(line));
    let of = |wait: &str| {
        let s = parse(&RAW.replace(line, &line.replace(" 0 511", wait)), 0);
        let p = s.nodes.iter().find(|n| n.id == "port:tcp:public:8080").unwrap().clone();
        (
            p.severity,
            p.detail.get("waiting").cloned().unwrap_or_default(),
            s.health.findings.iter().any(|f| f.title.contains("Port 8080 đã đầy hàng chờ (512 kết nối)")),
        )
    };
    assert_eq!(of(" 0 511"), (Severity::Ok, "".into(), false));
    // Some wait for a moment on every busy server. One more than there is room for means that nobody picks them up.
    assert_eq!(of(" 511 511"), (Severity::Ok, "511".into(), false));
    assert_eq!(of(" 512 511"), (Severity::Crit, "512, đã đầy".into(), true));
}
