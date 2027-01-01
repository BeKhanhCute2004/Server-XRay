//! Each file in `win/` is the raw answer of a real Windows Server 2022 to one request, shortened, with other names in it and a few troubles added.
use xray_core::look::{plan, read, Ask, Detail, Row};
use xray_core::GroupStatus::{Denied, Failed, Partial};
use xray_core::Severity::{Crit, Info, Warn};

macro_rules! answer {
    ($file:literal, $id:expr) => {
        read(&Ask { windows: true, ..Ask::new($id) }, "xyz", include_bytes!(concat!("win/", $file, ".txt")), 5)
    };
}
fn rows<'a>(d: &'a Detail, part: &str) -> &'a [Row] {
    d.parts
        .iter()
        .find(|p| p.id == part)
        .and_then(|p| p.table.as_ref())
        .map(|t| t.rows.as_slice())
        .unwrap_or_else(|| panic!("{} has no table {part}", d.id))
}
/// The row that begins with these words
fn row<'a>(d: &'a Detail, part: &str, first: &str) -> &'a Row {
    rows(d, part).iter().find(|r| r.cells[0].starts_with(first)).unwrap_or_else(|| panic!("{part} of {} says nothing of {first}", d.id))
}
fn body<'a>(d: &'a Detail, part: &str) -> &'a str {
    &d.parts.iter().find(|p| p.id == part).and_then(|p| p.text.as_ref()).unwrap_or_else(|| panic!("{} has no text {part}", d.id)).body
}
fn fact<'a>(d: &'a Detail, label: &str) -> &'a str {
    d.facts.iter().find(|f| f.label == label).map(|f| f.value.as_str()).unwrap_or_else(|| panic!("{} has no fact {label}: {:?}", d.id, d.facts))
}
fn link<'a>(d: &'a Detail, label: &str) -> &'a str {
    d.facts.iter().find(|f| f.label == label).and_then(|f| f.link.as_deref()).unwrap_or("")
}
fn says(d: &Detail, severity: xray_core::Severity, text: &str) {
    assert!(d.notes.iter().any(|n| n.severity == severity && n.text.contains(text)), "{} does not say {text}: {:?}", d.id, d.notes);
}
/// Everything that was read, in one piece
fn all(d: &Detail) -> String {
    serde_json::to_string(d).unwrap()
}

#[test]
fn a_web_server_shows_its_sites_and_why_one_is_down() {
    let d = answer!("iis", "svc:W3SVC");
    assert_eq!((d.title.as_str(), fact(&d, "Trạng thái"), link(&d, "Tiến trình chính")), ("IIS", "đang chạy", "pid:3344"));
    let shop = row(&d, "sites", "KeToan");
    assert_eq!(
        (shop.cells[1].as_str(), shop.cells[2].as_str(), shop.link.as_deref()),
        ("đang dừng", "https://ketoan.cty.local:443", Some("dir:D:/KeToan/web"))
    );
    assert_eq!(row(&d, "sites", "  KeToan/api").tag, "app");
    let pool = row(&d, "pools", "KeToanPool");
    assert_eq!((pool.cells[1].as_str(), pool.cells[2].as_str(), pool.cells[5].as_str()), ("đang dừng", r"CTY\ketoan", "KeToan, KeToan/api"));
    says(&d, Crit, "App pool đang dừng nên website dùng nó trả lỗi 503: KeToanPool");
    says(&d, Warn, "Website đang dừng: KeToan");
    // The kernel holds port 80 for it, and the queue of its pool tells whose it is.
    assert_eq!(rows(&d, "ports")[0].link.as_deref(), Some("port:tcp:public:80"));
    assert!(body(&d, "log").contains("WAS[5059] error: Application pool KeToanPool has been disabled"));
    assert_eq!(row(&d, "deps", "Windows Process Activation").link.as_deref(), Some("svc:WAS"));
    let verbs: Vec<&str> = d.acts.iter().map(|a| a.verb).collect();
    assert_eq!(verbs, ["restart", "stop", "disable"]);
    assert!(d.acts[0].command.starts_with("Restart-Service W3SVC") && d.acts[0].check.contains("appcmd"));
}

#[test]
fn a_service_that_died_says_why() {
    let d = answer!("failed", "svc:KeToanSvc");
    assert_eq!((fact(&d, "Trạng thái"), fact(&d, "Lần lỗi gần nhất")), ("bị lỗi, không chạy", "chương trình bị ngắt giữa chừng (mã 1067)"));
    says(&d, Crit, "Service không chạy được: chương trình bị ngắt giữa chừng (mã 1067)");
    // What it leans on is down as well, and what the program itself said stands in the same log.
    assert_eq!((row(&d, "deps", "SQL Server").severity, row(&d, "deps", "SQL Server").cells[2].as_str()), (Warn, "không chạy"));
    assert!(body(&d, "log").contains(".NET Runtime[1026]"));
    assert!(!all(&d).contains("SieuBiMat123") && fact(&d, "Chương trình").contains("--password=***"));
    assert_eq!(link(&d, "Chương trình"), "file:D:/KeToan/svc.exe");
    assert_eq!(d.acts.iter().map(|a| a.verb).collect::<Vec<_>>(), ["start", "disable"]);
}

#[test]
fn a_docker_that_does_not_answer_is_not_an_empty_one() {
    let docker = |boxes: &str| {
        // The web server of another test, under another name
        let t = include_str!("win/iis.txt").replace("Name=W3SVC\n", "Name=docker\n");
        read(&Ask { windows: true, ..Ask::new("svc:docker") }, "xyz", format!("{t}\n@@xyz boxes\n{boxes}\n").as_bytes(), 5)
    };
    let has = |d: &Detail| (d.parts.iter().any(|p| p.id == "boxes"), d.facts.iter().any(|f| f.label == "Container"));
    let d = docker("Docker không trả lời\n\n@@xyz end boxes 127");
    assert_eq!((has(&d), d.notes.iter().any(|n| n.text.contains("quá chậm"))), ((false, false), false));
    says(&d, Warn, "Docker không trả lời nên không biết");
    let d = docker("Access to the path is denied.\n\n@@xyz end boxes 13");
    assert_eq!((has(&d), status(&d, "boxes")), ((true, false), Denied));
    let d = docker(
        "[{\"Names\":[\"/hop-thu\"],\"Image\":\"nanoserver\",\"State\":\"running\",\"Status\":\"Up 2 hours\",\"Ports\":[]}]\n\n@@xyz end boxes 0",
    );
    assert_eq!((rows(&d, "boxes")[0].cells[0].as_str(), fact(&d, "Container")), ("hop-thu", "1 đang chạy trên 1"));
}

/// Windows keeps no number for a service whose program is gone, so the script looks for the file itself.
#[test]
fn a_service_without_its_program_says_so() {
    let was = include_str!("win/failed.txt");
    let with = |code: &str, start: &str| {
        let s = was.replacen("\nExitCode=1067\n", &format!("\nExitCode={code}\nGone=1\n"), 1).replacen(
            "\nStartMode=Auto\n",
            &format!("\nStartMode={start}\n"),
            1,
        );
        assert_ne!(s, was);
        read(&Ask { windows: true, ..Ask::new("svc:KeToanSvc") }, "xyz", s.as_bytes(), 5)
    };
    says(&with("0", "Auto"), Crit, "không tìm thấy file chương trình (mã 2)");
    // Nobody waits for one that is only started by hand.
    let d = with("0", "Manual");
    says(&d, Warn, "File chương trình của service này không còn trên máy");
    assert!(d.notes.iter().all(|n| n.severity != Crit));
}

/// "Không đọc được" alone helps nobody.
#[test]
fn a_part_that_failed_says_why() {
    let raw = |code: i32, said: &str| {
        let part = |name: &str, body: &str, code: i32| format!("\n@@xyz {name}\n{body}\n@@xyz end {name} {code}\n");
        let s = part("who", "0\n1798730000 +0700\n77\nWEB01", 0)
            + &part("self", "file\t32\t1620461211\t1797217765\t1797217765\t65536\t", 0)
            + &part("acl", "", 0)
            + &part("body", said, code)
            + &part("done", "", 0);
        read(&Ask { windows: true, ..Ask::new("file:C:/Windows/System32/config/SAM") }, "xyz", s.as_bytes(), 5)
    };
    let d = raw(32, "The process cannot access the file because it is being used by another process.");
    says(&d, Info, "Một chương trình đang khóa file này");
    assert_eq!((status(&d, "body"), d.notes.iter().filter(|n| n.part.as_deref() == Some("body")).count()), (Failed, 1));
    says(&raw(1, "Có gì đó password=abc12345 không ổn"), Info, "Không đọc được nội dung. Server báo: Có gì đó password=*** không ổn");
}

#[test]
fn an_account_without_rights_is_told_which_ones_it_lacks() {
    let d = answer!("user", "svc:sshd");
    says(&d, Info, "không thuộc nhóm Administrators");
    assert_eq!((status(&d, "log"), status(&d, "ports")), (Denied, Partial));
    assert!(d.acts.is_empty(), "nothing it could press");
    // The files beside it can be read all the same.
    assert_eq!(row(&d, "conf", r"C:\ProgramData\ssh\sshd_config").link.as_deref(), Some("file:C:/ProgramData/ssh/sshd_config"));
}
fn status(d: &Detail, part: &str) -> xray_core::GroupStatus {
    d.parts.iter().find(|p| p.id == part).unwrap_or_else(|| panic!("no {part}")).status
}

#[test]
fn a_port_of_the_kernel_leads_to_the_program_behind_it() {
    let d = answer!("port80", "port:tcp:public:80");
    assert_eq!((link(&d, "Chương trình đang nghe"), link(&d, "Thuộc về")), ("pid:3344", "svc:W3SVC"));
    assert!(fact(&d, "Cách nghe").contains("HTTP.sys"));
    assert_eq!((rows(&d, "peers")[0].cells.join(" "), rows(&d, "conns").len()), ("192.168.1.60 3 3".into(), 4));
    assert!(fact(&d, "Ai vào được").starts_with("mọi máy có đường mạng tới server"));
    assert_eq!(row(&d, "fw", "World Wide Web Services").cells[1], "cho vào");
    assert!(!all(&d).contains("ms-resource"), "rules of programs from the store have readable names");
    let d = answer!("port3389", "port:tcp:public:3389");
    assert_eq!((link(&d, "Thuộc về"), fact(&d, "Chứng chỉ cấp cho")), ("svc:TermService", "WEB01"));
}

#[test]
fn a_process_shows_whose_child_it_is() {
    let d = answer!("pid", "pid:3556");
    assert_eq!((d.title.as_str(), fact(&d, "User"), link(&d, "Thuộc về")), ("powershell.exe", "quantri", "svc:sshd"));
    let line: Vec<&str> = rows(&d, "tree").iter().map(|r| r.cells[0].as_str()).collect();
    assert!(line[0].starts_with("wininit.exe") && line[1].starts_with("services.exe") && line[2].contains("sshd.exe"), "{line:?}");
    assert_eq!(rows(&d, "net")[1].link.as_deref(), Some("peer:192.168.1.30"));
    assert_eq!(fact(&d, "Chữ ký số"), "hợp lệ, của Microsoft Windows");
    assert_eq!(rows(&d, "threads").len(), 12);
    let end = &d.acts[0];
    assert_eq!(
        (end.command.as_str(), end.guard.as_str()),
        ("Stop-Process -Id 3556 -Force", "1798735076"),
        "only this very process, not another one with the same number later"
    );
}

#[test]
fn the_history_of_the_machine_in_plain_words() {
    let d = answer!("os", "os");
    assert_eq!((fact(&d, "Hệ điều hành"), fact(&d, "Bản dựng")), ("Windows Server 2022 Datacenter 21H2", "10.0.20348.6019"));
    says(&d, Crit, "2 service đáng lẽ phải chạy mà không chạy: Phần mềm kế toán, Sao lưu đêm");
    says(&d, Crit, "Nó đang dùng cho 0.0.0.0:443");
    says(&d, Warn, "chờ khởi động lại để cài xong bản cập nhật");
    says(&d, Warn, "Máy tắt đột ngột 1 lần");
    says(&d, Warn, "203.0.113.9 đã thử đăng nhập không được 41 lần");
    says(&d, Warn, "1 việc theo lịch chạy lần cuối bị lỗi: SaoLuuDem");
    // One that waits for something to happen is not down.
    assert!(!all(&d).contains("RemoteRegistry"));
    let job = row(&d, "jobs", "SaoLuuDem");
    assert_eq!(job.cells[1..].join(" | "), r"hằng ngày lúc 03:00 | D:\SaoLuu\chay.bat --password=*** | mã 1 (lệnh báo lỗi) | CTY\saoluu");
    assert_eq!(row(&d, "jobs", "DongBo").cells[1], "chỉ khi có ai gọi");
    let came = row(&d, "logins", "quantri");
    assert_eq!((came.cells[1].as_str(), came.cells[2].as_str(), came.link.as_deref()), ("127.0.0.1", "SSH, bằng khóa", None));
    assert_eq!((row(&d, "users", "Guest").tag.as_str(), row(&d, "users", "quantri").tag.as_str()), ("off", "admin"));
    assert_eq!(rows(&d, "sudoers").len(), 3);
    assert_eq!(rows(&d, "certs")[0].cells[4], "0.0.0.0:443");
    assert_eq!(row(&d, "errors", "Service Control Manager").link.as_deref(), Some("evt:System"));
    // Read by value, so it does not matter which language Windows speaks. The first password of a new account is left out.
    let news: Vec<String> = rows(&d, "changed").iter().filter(|r| matches!(r.tag.as_str(), "user" | "svc")).map(|r| r.cells.join(" | ")).collect();
    assert_eq!(
        news,
        [
            "quantri vào Administrators | thêm vào nhóm | an",
            "quantri | tạo tài khoản | an",
            r"WPD File System driver: \SystemRoot\system32\DRIVERS\WUDFRd.sys | driver mới | ",
            r"KslD: system32\drivers\wd\KslD.sys | driver mới | ",
            r#"KeToanSvc: "D:\KeToan\svc.exe" --service --password=*** | service mới | "#,
            "tài khoản đã xóa (số 1005) khỏi Administrators | bỏ khỏi nhóm | an",
            "ketoan | đặt lại mật khẩu | an",
        ]
    );
}

#[test]
fn remote_desktop_tells_who_came_and_from_where() {
    let d = answer!("rdp", "svc:TermService");
    let came: Vec<String> = rows(&d, "visits").iter().map(|r| format!("{} {:?}", r.cells.join(" | "), r.link.as_deref())).collect();
    assert_eq!(
        came,
        [
            r#"an | 192.168.1.60 | vào Some("peer:192.168.1.60")"#,
            r#"CTY\ketoan | 192.168.1.61 | ngắt, phiên vẫn còn Some("peer:192.168.1.61")"#,
            r"CTY\ketoan |  | thoát hẳn None",
            "an | tại máy | vào None",
        ]
    );
    assert_eq!(row(&d, "now", "an").cells[3], "đang dùng");
}

#[test]
fn memory_adds_up_and_remembers_when_it_ran_out() {
    let d = answer!("mem", "mem");
    assert_eq!((fact(&d, "Tổng"), fact(&d, "Còn dùng được"), fact(&d, "Pagefile")), ("16.0 GB", "12.4 GB (78%)", "231 MB trên 2.9 GB"));
    let whole: f64 = rows(&d, "split").iter().map(|r| r.weight).sum();
    assert!((whole / (16771836.0 * 1024.0) - 1.0).abs() < 0.01, "{whole}");
    assert_eq!(row(&d, "owners", "Nền của Windows").link.as_deref(), Some("svc:@windows"));
    says(&d, Crit, "Windows từng báo gần cạn bộ nhớ trong 30 ngày qua, lúc đó dùng nhiều nhất là sqlservr.exe (2152)");
    assert_eq!(rows(&d, "oom")[0].cells[1], "4.0 GB");
}

#[test]
fn processors_are_measured_between_two_looks() {
    let d = answer!("cpu", "cpu");
    assert_eq!((fact(&d, "Số nhân"), fact(&d, "Chế độ điện"), rows(&d, "cores").len()), ("4 (từ 2 nhân thật)", "High performance", 4));
    assert_eq!((fact(&d, "Đang dùng"), fact(&d, "Ảo hóa")), ("11%", "máy ảo (Microsoft Corporation Virtual Machine)"));
    assert!(rows(&d, "long")[0].link.as_deref() == Some("pid:4") && !all(&d).contains("System Idle Process"));
}

#[test]
fn a_drive_tells_its_own_errors_apart_from_those_of_others() {
    let d = answer!("disk", "disk:disk0");
    assert_eq!((fact(&d, "Dung lượng"), fact(&d, "Mỗi lệnh phải chờ"), fact(&d, "Windows đánh giá")), ("256 GB", "2.2 ms", "tốt"));
    says(&d, Crit, "Windows ghi nhận 1 lỗi đọc ghi ổ đĩa");
    assert!(body(&d, "kernel").contains("bad block") && !body(&d, "kernel").contains("Harddisk1"));
    assert_eq!(rows(&d, "parts").iter().find(|r| r.cells[4] == "C:").unwrap().link.as_deref(), Some("mnt:C:"));
    // A dump that could not be prepared is no fault of the drive.
    assert_eq!(d.notes.iter().filter(|n| n.severity == Crit).count(), 1);
}

#[test]
fn a_full_partition_says_what_windows_keeps_there() {
    let d = answer!("mnt", "mnt:C:");
    assert_eq!((fact(&d, "Đã dùng"), link(&d, "Nằm trên ổ")), ("246 GB trên 255 GB (97%)", "disk:disk0"));
    says(&d, Crit, "Ổ C: chỉ còn 9.0 GB trống");
    let eats: Vec<&str> = rows(&d, "eats").iter().filter_map(|r| r.link.as_deref()).collect();
    assert_eq!(eats[..2], ["file:C:/pagefile.sys", "dir:C:/Windows/System32/LogFiles"]);
}

#[test]
fn the_network_and_its_walls() {
    let d = answer!("net", "net");
    assert_eq!((fact(&d, "Cổng ra ngoài"), link(&d, "Cổng ra ngoài")), ("192.168.1.1 qua Ethernet 3", "nic:Ethernet 3"));
    assert_eq!((fact(&d, "Firewall"), fact(&d, "Loại mạng")), ("Windows Firewall đang bật", "Ethernet 3: Public (coi như mạng lạ)"));
    assert!(row(&d, "ufw", "53/udp").cells[1] == "cho vào" && !all(&d).contains("ms-resource"));
    assert_eq!(row(&d, "shares", "C$").tag, "own");
    let d = answer!("nic", "nic:Ethernet 3");
    assert_eq!((fact(&d, "MAC"), fact(&d, "Lấy địa chỉ bằng"), fact(&d, "Tốc độ card")), ("00:15:5d:01:02:03", "DHCP", "200 Gbit/s"));
    assert_eq!(row(&d, "peers", "192.168.1.60").cells[2], "50001, 50002");
}

#[test]
fn the_same_event_many_times_is_one_line() {
    let d = answer!("evt", "evt:System");
    assert_eq!((fact(&d, "Số event"), fact(&d, "Khi đầy")), ("980", "ghi đè event cũ nhất"));
    let dcom = row(&d, "errors", "DistributedCOM");
    assert_eq!((dcom.cells[1].as_str(), dcom.cells[2].as_str()), ("10016", "2"));
    assert!(body(&d, "list").contains("Service Control Manager[7036]") && rows(&d, "logs")[0].link.as_deref() == Some("evt:Application"));
}

#[test]
fn folders_files_and_words_in_them() {
    let d = answer!("dir", "dir:C:/inetpub/wwwroot");
    assert_eq!((d.title.as_str(), link(&d, "Nằm trên")), (r"C:\inetpub\wwwroot", "mnt:C:"));
    assert_eq!(row(&d, "entries", "aspnet_client").link.as_deref(), Some("dir:C:/inetpub/wwwroot/aspnet_client"));
    assert_eq!(rows(&d, "acl")[0].cells.join(" | "), "IIS_IUSRS | đọc, chạy | đặt riêng ở đây");
    let d = answer!("drives", "dir:/");
    assert_eq!(rows(&d, "entries").iter().map(|r| r.link.as_deref().unwrap()).collect::<Vec<_>>(), ["dir:C:/", "dir:D:/"]);
    let d = answer!("file", "file:C:/Windows/System32/drivers/etc/hosts");
    assert!(body(&d, "body").starts_with("# Copyright (c) 1993-2009 Microsoft Corp.") && fact(&d, "Chủ") == "SYSTEM");
    let d = answer!("grep", "grep:C:/lab/some\nerror");
    assert_eq!((rows(&d, "hits").len(), rows(&d, "hits")[1].link.as_deref()), (2, Some("file:C:/lab/some/sâu/unicode.log")));
    assert_eq!((fact(&d, "Khớp"), fact(&d, "Đã đọc")), ("2 dòng trong 2 file", "3 file"));
    assert!(!answer!("user-dir", "dir:C:/khongco").found);
    let d = answer!("size", "size:C:/Windows/Logs");
    assert_eq!((rows(&d, "sizes")[0].tag.as_str(), row(&d, "sizes", "CBS").link.as_deref()), ("all", Some("dir:C:/Windows/Logs/CBS")));
}

#[test]
fn every_topic_of_a_comparison_can_be_read() {
    let has = |d: &Detail, part: &str, first: &str, rest: &str| {
        let r = row(d, part, first);
        assert!(r.cells[1..].join(" | ").contains(rest), "{}: {:?}", d.id, r.cells);
    };
    has(&answer!("cmp-os", "cmp:os"), "facts", "Bản Windows", "Windows Server 2022 Datacenter 21H2");
    let d = answer!("cmp-os", "cmp:os");
    has(&d, "boot", "nx", "OptOut");
    has(&d, "env", r"Path: C:\Program Files\MongoDB\Server\7.0\bin", "có");
    let d = answer!("cmp-kernel", "cmp:kernel");
    has(&d, "tls", r"Protocols\TLS 1.0\Server\Enabled", "0");
    has(&d, "rdp", r"RDP\fDenyTSConnections", "0");
    let d = answer!("cmp-users", "cmp:users");
    has(&d, "groups", "Administrators", "an, installer, quantri");
    has(&d, "keys", "SHA256:AbCd", "an@WEB01");
    // The same person has another number on every machine, so only the machine itself is told by one.
    let me = row(&d, "me", "SID của máy");
    assert_eq!((me.cells[1].as_str(), me.tag.as_str()), ("S-1-5-21-1111111111-222222222-333333333", "own"));
    assert_eq!(all(&d).matches("S-1-5-21").count(), 1);
    let d = answer!("cmp-ssh", "cmp:ssh");
    has(&d, "sshd", "port", "22");
    assert_eq!(row(&d, "host", "Khóa ed25519").tag, "own");
    let d = answer!("cmp-net", "cmp:net");
    has(&d, "dns", "Máy chủ DNS", "192.168.1.2");
    has(&d, "hosts", "WEB01.cty.local", "192.168.1.20");
    has(&answer!("cmp-hw", "cmp:hw"), "mounts", "C:", "NTFS");
    has(&answer!("cmp-cron", "cmp:cron"), "tasks", "DongBo", r"D:\DongBo\dongbo");
    let d = answer!("cmp-pkgs", "cmp:pkgs");
    has(&d, "pkgs", "Git", "2.56.1.2");
    has(&d, "fixes", "KB5143584", "Security Update");
    has(&answer!("cmp-fw", "cmp:fw"), "walls", "Public", "bật | chặn | cho qua");
    has(&answer!("cmp-units", "cmp:units"), "units", "Apache", "bị khóa");
    let d = answer!("tree", "tree:C:/ProgramData/ssh");
    assert_eq!(row(&d, "tree", "keys/thuong").link.as_deref(), Some("file:C:/ProgramData/ssh/keys/thuong"));
    assert_eq!(
        row(&d, "tree", "keys/thuong").cells[4],
        row(&d, "tree", "administrators_authorized_keys").cells[4],
        "the same text gives the same sum"
    );
}

const IDS: [&str; 24] = [
    "dir:C:/a",
    "dir:/",
    "size:C:/a",
    "big:C:/a",
    "file:C:/a",
    "grep:C:/a\nb",
    "mnt:C:",
    "pid:1",
    "svc:a",
    "svc:W3SVC",
    "svc:MSSQL$A",
    "svc:@windows",
    "port:tcp:public:1",
    "port:udp:local:1",
    "nic:a",
    "net",
    "peer:10.0.0.1",
    "disk:disk0",
    "cpu",
    "mem",
    "os",
    "evt:System",
    "evt:",
    "tree:C:/a",
];
fn scripts() -> Vec<(String, String)> {
    let text = |id: &str| String::from_utf8(plan(&Ask { windows: true, ..Ask::new(id) }, "xyz").unwrap_or_else(|e| panic!("{id}: {e}"))).unwrap();
    let mut out: Vec<(String, String)> = IDS.iter().map(|id| (id.to_string(), text(id))).collect();
    out.extend(
        ["os", "hw", "kernel", "pkgs", "units", "cron", "net", "fw", "users", "ssh"].iter().map(|t| (format!("cmp:{t}"), text(&format!("cmp:{t}")))),
    );
    out.push(("scan".into(), xray_core::win::scan_script(30)));
    out.push(("take".into(), String::from_utf8(xray_core::carry::take("C:/a", "xyz", true).unwrap()).unwrap()));
    out
}

/// What a line of PowerShell would change on the server, if anything.
fn harm(l: &str) -> Option<String> {
    const FINE: [&str; 13] = [
        "Select-Object",
        "Where-Object",
        "ForEach-Object",
        "Sort-Object",
        "Group-Object",
        "New-Object",
        "Split-Path",
        "Test-Path",
        "Start-Sleep",
        "Microsoft-Windows",
        "Kernel-General",
        "Kernel-Power",
        "Exhaustion-Detector",
    ];
    let verb = |w: &str| {
        w.split_once('-').is_some_and(|(a, b)| {
            a.len() > 1 && [a, b].iter().all(|x| x.starts_with(|c: char| c.is_ascii_uppercase()) && x[1..].contains(|c: char| c.is_ascii_lowercase()))
        })
    };
    let words = l.split(|c: char| !(c.is_ascii_alphanumeric() || c == '-' || c == '_'));
    if let Some(w) = words.filter(|w| verb(w)).find(|w| {
        !w.starts_with("Get-")
            && !FINE.iter().any(|f| w.starts_with(f))
            && *w != "Resource-Exhaustion-Detector"
            && *w != "TerminalServices-LocalSessionManager"
    }) {
        // Loads a part of .NET that is there already.
        if !l.contains("Add-Type -AssemblyName ") {
            return Some(w.into());
        }
    }
    const CALLS: [&str; 24] = [
        ".Delete",
        ".Create(",
        "CreateSubKey",
        "CreateText",
        "CreateDirectory",
        "SetValue",
        "SetAccess",
        "SetLast",
        "SetAttributes",
        "WriteAll",
        "AppendAll",
        "OpenWrite",
        "StreamWriter ([IO",
        "MoveTo",
        "CopyTo(",
        "::Copy(",
        "::Move(",
        ".Save(",
        "InvokeMethod",
        "ExecuteNonQuery",
        "RegisterTask",
        "/add",
        "/delete",
        "iex",
    ];
    if let Some(c) = CALLS.into_iter().find(|c| l.contains(c)) {
        return Some(c.into());
    }
    // Programs of Windows that can do more than tell
    for (program, only) in [
        ("netsh", &["netsh http show ", "'netsh.exe', 'http show ", "netsh winhttp show "][..]),
        ("bcdedit", &["bcdedit /enum "]),
        ("w32tm", &["w32tm /query "]),
        ("net localgroup", &["net localgroup $"]),
        ("appcmd.exe", &["appcmd.exe\" list "]),
        ("sshd.exe\"", &["sshd.exe\" -T"]),
        ("ssh-keygen", &["ssh-keygen -lf "]),
        ("robocopy.exe", &["C:\\x-ray-only-lists /L "]),
    ] {
        if l.contains(program) && !only.iter().any(|o| l.contains(o)) {
            return Some(program.into());
        }
    }
    let l = l.replace("<>", "").replace("2>$null", "").replace("->", "").replace("=>", "");
    l.match_indices('>').any(|(i, _)| l[i + 1..].trim_start_matches(['>', ' ']).starts_with(['$', '\'', '"', 'C', '&'])).then(|| ">".into())
}

#[test]
fn windows_scripts_only_read() {
    for bad in [
        "Stop-Service x",
        "Set-ItemProperty -Path x",
        "Remove-Item x",
        "$k.SetValue('a', 1)",
        "[IO.File]::WriteAllText($p, 'x')",
        "Get-Process > $file",
        "netsh advfirewall set allprofiles state off",
        "New-Object Diagnostics.ProcessStartInfo 'netsh.exe', 'http delete urlacl url=http://+:80/'",
        "net localgroup $g x /add",
        "robocopy.exe a b /MIR",
        "Restart-Computer",
    ] {
        assert!(harm(bad).is_some(), "the check itself misses: {bad}");
    }
    for (id, s) in scripts() {
        for l in s.lines().filter(|l| !l.trim_start().starts_with('#')) {
            assert_eq!(harm(l), None, "{id}: {l}");
        }
        // Nothing that programs guarding a server take for an attack, and no line end that would break the count of lines
        assert!(!s.contains('\r') && s.ends_with('\n'), "{id}");
        for bad in ["FromBase64", "EncodedCommand", "ExecutionPolicy", "DownloadString", "VirtualAlloc", "Reflection"] {
            assert!(!s.contains(bad), "{id}: {bad}");
        }
    }
}

/// The names of places come from the server or from a person, and stand between quotes in what is sent.
#[test]
fn no_name_of_a_place_becomes_a_command() {
    for id in [
        "dir:C:/a'; Stop-Computer; '",
        "file:C:/a\u{2019}; Stop-Computer; \u{2018}",
        "grep:C:/a\n'; Stop-Computer; '",
        "svc:a$(Stop-Computer)",
        "tree:C:/a\u{201b}b",
    ] {
        let Ok(s) = plan(&Ask { windows: true, ..Ask::new(id) }, "xyz") else { continue };
        let s = String::from_utf8(s).unwrap();
        let line = s.lines().find(|l| l.contains("$arg =") || l.contains("$text =")).unwrap();
        // Every quote inside is written twice, so taken in pairs none is left that could end the text early.
        let (_, value) = line.split_once(" = '").unwrap();
        let quote = |c: char| matches!(c, '\'' | '\u{2018}'..='\u{201b}');
        let mut inside = value.trim_end().strip_suffix('\'').unwrap_or_else(|| panic!("{id}: {line}")).chars();
        while let Some(c) = inside.next() {
            assert!(!quote(c) || inside.next().is_some_and(quote), "{id}: {line}");
        }
    }
    for id in ["dir:C:a", "svc:a/b", "mnt:/data", "file:relative", "cmp:ctrs", "disk:sda", "pid:x", "port:tcp:public:x", "size:C:/a\n"] {
        assert!(plan(&Ask { windows: true, ..Ask::new(id) }, "xyz").is_err(), "{id}");
    }
}
