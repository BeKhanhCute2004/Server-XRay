//! Two scans of a real Windows Server 2022, one by an administrator and one by an ordinary account, with other names in them and a few troubles added.

use xray_core::diff::diff;
use xray_core::model::*;
use xray_core::parse;

const ADMIN: &str = include_str!("distro/win2022-admin.txt");
const USER: &str = include_str!("distro/win2022-user.txt");

fn node<'a>(s: &'a Snapshot, id: &str) -> &'a Node {
    s.nodes.iter().find(|n| n.id == id).unwrap_or_else(|| panic!("no {id} among {:?}", s.nodes.iter().map(|n| &n.id).collect::<Vec<_>>()))
}
fn d<'a>(s: &'a Snapshot, id: &str, k: &str) -> &'a str {
    node(s, id).detail.get(k).map_or("", String::as_str)
}
fn has(s: &Snapshot, id: &str) -> bool {
    s.nodes.iter().any(|n| n.id == id)
}
fn owner<'a>(s: &'a Snapshot, port: &str) -> &'a str {
    s.edges.iter().find(|e| e.from == port && e.kind == "listens").map_or("", |e| e.to.as_str())
}
fn found<'a>(s: &'a Snapshot, text: &str) -> &'a Finding {
    s.health
        .findings
        .iter()
        .find(|f| f.title.contains(text))
        .unwrap_or_else(|| panic!("nothing says {text}: {:?}", s.health.findings.iter().map(|f| &f.title).collect::<Vec<_>>()))
}

#[test]
fn an_administrator_sees_it_all() {
    let s = parse(ADMIN, 0);
    let h = &s.host;
    assert_eq!(
        (h.system.as_str(), h.os.as_str(), h.hostname.as_str(), h.domain.as_str()),
        ("windows", "Windows Server 2022 Datacenter 21H2", "WEB01", "cty.local")
    );
    assert_eq!((h.kernel.as_str(), h.cores, h.tz.as_str(), h.visitor.as_str()), ("10.0.20348.6019", 4, "+0000", "192.168.1.50"));
    assert!(
        h.mem_total_kb == 16771836 && h.mem_cache_kb == 7437856 && h.swap_total_kb == 2944 * 1024 && h.core_pct.len() == 4 && h.cpu_pct.is_some()
    );
    assert!(
        ["host", "services", "processes", "network", "connections", "storage", "logs"].iter().all(|g| s.groups[*g] == GroupStatus::Ok),
        "{:?}",
        s.groups
    );
    assert!(s.reasons.is_empty(), "{:?}", s.reasons);
    // What does something for others stands by itself under a name people know, the rest of Windows is one block.
    for (id, label) in [
        ("svc:W3SVC", "IIS"),
        ("svc:MSSQL$KETOAN", "SQL Server KETOAN"),
        ("svc:postgresql-x64-14", "PostgreSQL 14"),
        ("svc:TermService", "Remote Desktop"),
        ("svc:LanmanServer", "Chia sẻ file (SMB)"),
    ] {
        assert_eq!((node(&s, id).label.as_str(), d(&s, id, "state")), (label, "running"));
    }
    assert!(!has(&s, "svc:Dnscache") && !has(&s, "svc:RpcSs") && d(&s, "svc:@windows", "services").parse::<u32>().unwrap() > 8);
    // Ports of the web, of file sharing and of remote administration all belong to the kernel; behind them stand these.
    for (port, to) in [
        ("80", "svc:W3SVC"),
        ("5985", "svc:WinRM"),
        ("445", "svc:LanmanServer"),
        ("1433", "svc:MSSQL$KETOAN"),
        ("5432", "svc:postgresql-x64-14"),
        ("3389", "svc:TermService"),
        ("22", "svc:sshd"),
    ] {
        assert_eq!(owner(&s, &format!("port:tcp:public:{port}")), to, "{port}");
    }
    assert!(!has(&s, "port:tcp:public:49664") && d(&s, "svc:@windows", "rpc").contains("49664"));
    assert_eq!((d(&s, "mnt:C:", "used"), d(&s, "mnt:C:", "disk"), d(&s, "mnt:C:", "size")), ("97%", "disk0", "255.4 GB"));
}

#[test]
fn what_is_wrong_is_said_in_plain_words() {
    let s = parse(ADMIN, 0);
    assert_eq!((d(&s, "svc:KeToanSvc", "state"), d(&s, "svc:KeToanSvc", "reason")), ("failed", "chương trình bị ngắt giữa chừng (mã 1067)"));
    assert!(d(&s, "svc:BaoCaoSvc", "reason").contains("sai hay hết hạn mật khẩu"));
    assert!(found(&s, "KeToanSvc").severity == Severity::Crit || found(&s, "KeToanSvc").severity == Severity::Warn);
    assert_eq!(found(&s, "SaoLuuSvc đặt tự chạy nhưng đang dừng").node.as_deref(), Some("svc:SaoLuuSvc"));
    // Turned off on purpose, or started by Windows only when something asks for it
    assert!(!has(&s, "svc:TatHanSvc") && !has(&s, "svc:wuauserv") && !has(&s, "svc:sppsvc"));
    // The log knows it by its long name; it is down, and that has been said once.
    assert_eq!(s.health.findings.iter().filter(|f| f.title.contains("KeToanSvc") || f.title.contains("Phần mềm kế toán")).count(), 1);
    assert_eq!(found(&s, "tắt đột ngột").severity, Severity::Warn);
    assert_eq!(found(&s, "C:").severity, Severity::Crit);
    found(&s, "đang chờ khởi động lại");
    // One was called a moment ago, the other one long enough to say so.
    assert_eq!((d(&s, "peer:192.168.1.77", "unanswered"), has(&s, "peer:192.168.1.78")), ("1", false));
}

/// A service that is back up says nothing of its troubles by itself. The log names it by its long name, in the language of that Windows.
/// A program that gives up and calls again at once is between two calls now and then: the one seen at the end need not be the one seen first.
#[test]
fn a_call_that_waited_a_second_needs_no_second_look() {
    let unanswered = |ms: &str| {
        let s = parse(&ADMIN.replace("51002\t192.168.1.78\t443\t6284", &format!("51002\t192.168.1.78\t443\t6284\t{ms}")), 0);
        has(&s, "peer:192.168.1.78") && d(&s, "peer:192.168.1.78", "unanswered") == "1"
    };
    assert_eq!((unanswered("1700"), unanswered("40"), unanswered("")), (true, false, false));
}

#[test]
fn a_service_that_keeps_dying_is_named() {
    let s = parse(&ADMIN.replace("\tPhần mềm kế toán\n1798", "\tpostgresql-x64-14 - PostgreSQL Server 14\n1798"), 0);
    let f = found(&s, "tự chết 2 lần trong 24 giờ qua");
    assert_eq!((f.severity, f.node.as_deref()), (Severity::Warn, Some("svc:postgresql-x64-14")));
    assert!(f.title.starts_with("Service PostgreSQL") || f.title.starts_with("Service postgresql"), "{}", f.title);
    // One that is not on the list any more still gets its line.
    let s = parse(&ADMIN.replace("\tPhần mềm kế toán\n1798", "\tChương trình cũ\n1798"), 0);
    assert_eq!(found(&s, "Service Chương trình cũ tự chết 2 lần").node, None);
}

/// "Open to every address" is worth a warning only when the firewall lets every address in.
#[test]
fn the_firewall_is_asked_about_databases() {
    let with = |wall: &str| parse(&ADMIN.replacen("\n@@XRAY http\n", &format!("\n@@XRAY wall\n{wall}\n@@END wall 0\n\n@@XRAY http\n"), 1), 0);
    let warned = |s: &Snapshot| s.health.findings.iter().find(|f| f.title.starts_with("PostgreSQL")).map(|f| f.title.clone());
    let (id, on) = ("port:tcp:public:5432", "now\t4\nprofile\t1\t1\t0\t0\nprofile\t2\t1\t0\t0\nprofile\t4\t1\t0\t0\n");
    let rule = |more: &str| format!("{on}rule\tv2.31|Action=Allow|Active=TRUE|Dir=In|Protocol=6|{more}|Name=x|");
    assert_eq!(warned(&parse(ADMIN, 0)).as_deref(), Some("PostgreSQL (port 5432) mở ra mọi địa chỉ"), "nothing is known about the firewall");

    let s = with(on);
    assert_eq!((warned(&s), d(&s, id, "firewall"), node(&s, id).severity), (None, "Windows Firewall chặn từ ngoài vào", Severity::Ok));
    assert!(s.health.score > parse(ADMIN, 0).health.score);
    // Rules for other ports, other programs and other networks change nothing.
    for x in ["LPort=5433", r"App=C:\Windows\System32\other.exe", "Profile=Domain|LPort=5432"] {
        assert_eq!(warned(&with(&rule(x))), None, "{x}");
    }
    for x in ["LPort=5432", r"App=C:\Program Files\PostgreSQL\14\bin\postgres.exe", "LPort2_10=5000-6000"] {
        assert_eq!(warned(&with(&rule(x))).as_deref(), Some("PostgreSQL (port 5432) mở ra mọi địa chỉ, Windows Firewall cho mọi máy vào"), "{x}");
    }
    let s = with(&rule("LPort=5432|RA4=192.168.1.31"));
    assert_eq!((warned(&s), d(&s, id, "firewall")), (None, "Windows Firewall chỉ cho 192.168.1.31 vào"));
    assert_eq!(
        warned(&with(&on.replace("profile\t4\t1", "profile\t4\t0"))).as_deref(),
        Some("PostgreSQL (port 5432) mở ra mọi địa chỉ, Windows Firewall đang tắt")
    );
}

#[test]
fn programs_of_people_are_not_lost_among_those_of_windows() {
    let s = parse(ADMIN, 0);
    assert!(d(&s, "proc:dongbo.exe", "command").contains(r"D:\DongBo\dongbo.exe --server 192.168.1.30"));
    assert!(d(&s, "proc:powershell.exe", "command").contains("chay.ps1"), "a script somebody runs is not a part of Windows");
    assert!(!has(&s, "proc:svchost.exe") && !has(&s, "proc:explorer.exe") && !has(&s, "proc:csrss.exe"));
    // This visit came in through sshd and is nobody's business.
    let sshd: Vec<_> = node(&s, "svc:sshd").members.iter().map(|m| m.name.as_str()).collect();
    assert!(sshd.iter().all(|n| *n == "sshd.exe"), "{sshd:?}");
    let all = serde_json::to_string(&s).unwrap();
    assert!(!all.contains("SieuBiMat123") && all.contains("--password=***"), "secrets on a command line are covered");
}

#[test]
fn an_ordinary_account_sees_less_and_is_told_why() {
    let s = parse(USER, 0);
    assert_eq!(
        (s.groups["services"], s.groups["logs"], s.groups["processes"], s.groups["network"]),
        (GroupStatus::Denied, GroupStatus::Denied, GroupStatus::Partial, GroupStatus::Partial)
    );
    assert!(s.reasons["services"].contains("Administrators"));
    assert_eq!((s.host.os.as_str(), s.host.cpu_pct), ("Windows Server 2022 Datacenter 21H2", None));
    assert!(s.host.mem_total_kb > 0 && has(&s, "mnt:C:") && has(&s, "port:tcp:public:445"));
    // Without the list of services the programs of Windows are known by their names, and stay out of the way all the same.
    assert!(has(&s, "svc:@windows") && !has(&s, "proc:svchost.exe") && !has(&s, "proc:lsass.exe") && !has(&s, "proc:System"));
    assert!(!has(&s, "port:tcp:public:49664") && d(&s, "svc:@windows", "rpc").contains("49664"));
    assert!(has(&s, "proc:postgres.exe") && owner(&s, "port:tcp:public:5432") == "proc:postgres.exe");
}

#[test]
fn changes_on_windows_are_told_like_those_on_linux() {
    let a = parse(ADMIN, 1000);
    let changed = ADMIN
        .replace("g\tAdministrators\tinstaller,", "g\tAdministrators\tinstaller,thuong,")
        .replace("p\t661\t1310263442", "p\t662\t99")
        .replace("\t3009724899\tC:", "\t77\tC:")
        .replace("Guest\tS-1-5-21-1111111111-222222222-333333333-501\t1", "Guest\tS-1-5-21-1111111111-222222222-333333333-501\t0")
        .replace("\nMSMQ\tRunning\tAuto\t0\t0\t3696\t0", "\nMSMQ\tStopped\tAuto\t0\t0\t0\t1067");
    let b = parse(&changed, 2000);
    let v = diff(&a, &b);
    let says = |t: &str, more: &str| {
        assert!(v.changes.iter().any(|c| c.title.contains(t) && format!("{} {}", c.before, c.after).contains(more)), "{t}, {more}: {:#?}", v.changes)
    };
    says("thuong vào nhóm Administrators", "thêm quyền");
    says("Chương trình đã cài", "vừa cài, gỡ");
    says("Khóa SSH vào được mọi tài khoản quản trị", "nội dung đã đổi");
    says("User Guest", "đang dùng được");
    says("Message Queuing", "");
    let same = diff(&a, &parse(ADMIN, 1000)).changes;
    assert!(same.is_empty(), "{same:#?}");
}

#[test]
fn a_scan_that_was_cut_off_says_so() {
    let cut = &ADMIN[..ADMIN.find("@@XRAY vol").unwrap()];
    let s = parse(cut, 0);
    assert_ne!(s.groups["storage"], GroupStatus::Ok);
    assert!(has(&s, "svc:W3SVC"));
}
