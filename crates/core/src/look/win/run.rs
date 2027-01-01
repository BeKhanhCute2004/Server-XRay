//! What runs: services, processes, and what they wrote into the Event Log

use super::*;
use crate::look::fs::{family, level};
use crate::win::{inside, why, Service};

/// State of a connection, by Windows' own numbers
pub(super) fn state(n: &str) -> &'static str {
    match n {
        "2" => "đang chờ khách",
        "3" => "đang gọi, chưa ai trả lời",
        "4" => "đang bắt tay",
        "5" => "đang nối",
        "6" | "7" | "10" => "đang đóng",
        "8" => "bên kia đã đóng, bên này chưa",
        "9" => "đang đóng cùng lúc",
        "11" => "vừa đóng xong",
        "100" => "mới giữ chỗ",
        _ => "không rõ",
    }
}
fn scope(ip: &str) -> String {
    crate::parse::scope(ip)
}
pub(super) fn port_id(proto: &str, ip: &str, port: &str) -> String {
    format!("port:{proto}:{}:{port}", scope(ip))
}
pub(super) fn near(ip: &str) -> bool {
    ip.starts_with("127.") || ip == "::1" || ip == "0.0.0.0" || ip == "::"
}
/// "10.0.0.5:443", "[fe80::1]:22"
pub(super) fn ends(ip: &str, port: &str) -> String {
    let ip = ip.split('%').next().unwrap_or(ip);
    if ip.contains(':') {
        format!("[{ip}]:{port}")
    } else {
        format!("{ip}:{port}")
    }
}

/// What the kernel answers on behalf of programs: name of the queue, who takes from it, and for which addresses
pub(super) fn web(raw: &str) -> Vec<(&str, Vec<u32>, Vec<&str>)> {
    let mut out: Vec<(&str, Vec<u32>, Vec<&str>)> = vec![];
    for l in raw.lines().filter(|l| !l.trim().is_empty()) {
        if !l.starts_with(' ') {
            out.push((l.split_once(": ").map_or("", |x| x.1).trim(), vec![], vec![]));
            continue;
        }
        let Some(q) = out.last_mut() else { continue };
        let t = l.trim();
        if t.get(..4).is_some_and(|x| x.eq_ignore_ascii_case("http")) && t.contains("://") {
            q.2.push(t);
        } else if t.ends_with(".exe") || t.ends_with(".EXE") {
            // "ID: 3464, image: C:\Windows\System32\svchost.exe"
            q.1.extend(t.split(',').next().and_then(|x| x.rsplit(' ').next()?.parse::<u32>().ok()));
        }
    }
    out.retain(|q| !q.2.is_empty());
    out
}
/// "HTTP://+:5985/WSMAN/" -> 5985
pub(super) fn web_port(url: &str) -> &str {
    url.split("://").nth(1).and_then(|x| x.split('/').next()).and_then(|x| x.rsplit(':').next()).unwrap_or("")
}

/// Ports a set of processes waits on. Those of the kernel count for whoever asked it to listen.
fn doors(s: &Secs, mine: &HashSet<u32>) -> Vec<Row> {
    let asked: Vec<&str> =
        web(s.good("web")).iter().filter(|q| q.1.iter().any(|p| mine.contains(p))).flat_map(|q| q.2.iter().map(|u| web_port(u))).collect();
    let mut rows = vec![];
    for l in lines(s.good("listen")).filter(|l| l.s(0) == "2") {
        let pid = l.n(5) as u32;
        if mine.contains(&pid) || pid == 4 && asked.contains(&l.s(2)) {
            rows.push(("tcp", l.s(1), l.s(2)));
        }
    }
    rows.extend(lines(s.good("udp")).filter(|l| mine.contains(&(l.n(2) as u32))).map(|l| ("udp", l.s(0), l.s(1))));
    rows.sort_by_key(|r| (r.0, num(r.2) as u32, r.1.contains(':')));
    let mut rows: Vec<Row> = rows
        .into_iter()
        .map(|(proto, ip, port)| {
            Row::new([format!("{port}/{proto}"), ends(ip, port)]).link(port_id(proto, ip, port)).tag(if scope(ip) == "local" {
                "local"
            } else {
                "public"
            })
        })
        .collect();
    rows.dedup_by(|a, b| a.cells == b.cells);
    rows
}

/// "SYSTEM", "NT AUTHORITY\LocalService", ".\svc-web"
fn runs_as(user: &str) -> String {
    match user.to_ascii_lowercase().as_str() {
        "" => String::new(),
        "localsystem" | "nt authority\\system" => "SYSTEM (toàn quyền trên máy)".into(),
        "nt authority\\localservice" => "LocalService (ít quyền)".into(),
        "nt authority\\networkservice" => "NetworkService (ít quyền, ra mạng bằng tên của máy)".into(),
        _ => user.trim_start_matches(".\\").into(),
    }
}
fn starts(mode: &str, late: bool, trigger: bool) -> &'static str {
    match (mode, late, trigger) {
        ("Auto", true, _) => "tự chạy, chậm vài phút",
        ("Auto", _, true) => "tự chạy khi có việc cần tới",
        ("Auto", ..) => "tự chạy",
        ("Manual", _, true) => "Windows tự gọi khi cần",
        ("Manual", ..) => "phải bật tay hoặc service khác gọi",
        ("Disabled", ..) => "bị khóa, không cho chạy",
        _ => "",
    }
}
/// The program in a command line: "\"C:\Program Files\x\x.exe\" -k y" or "C:\Windows\system32\svchost.exe -k netsvcs"
fn program(line: &str) -> String {
    let l = line.trim();
    let p = match l.strip_prefix('"') {
        Some(x) => x.split('"').next().unwrap_or(""),
        None => l.to_ascii_lowercase().find(".exe").map_or(l.split(' ').next().unwrap_or(""), |i| &l[..i + 4]),
    };
    p.trim_start_matches("\\??\\").into()
}
/// Where a file can be looked at, when its path is whole
fn file_link(path: &str) -> String {
    let p = slashes(path);
    if super::path(&p) {
        format!("file:{p}")
    } else {
        String::new()
    }
}

/// What Windows does when the service dies: twenty bytes ahead, then what to do and after how long, for the first time, the second, the third
fn afterwards(raw: &str) -> Option<String> {
    let b: Vec<u8> = raw.split('-').filter_map(|x| u8::from_str_radix(x, 16).ok()).collect();
    let n = |i: usize| b.get(i..i + 4).map_or(0, |x| u32::from_le_bytes([x[0], x[1], x[2], x[3]]));
    let list: Vec<String> = (0..n(12).min(5) as usize)
        .map(|i| {
            let (what, wait) = (n(20 + i * 8), n(24 + i * 8) as f64 / 1000.0);
            let after = if wait > 0.0 { format!(" sau {}", span(wait)) } else { " ngay".into() };
            match what {
                1 => format!("chạy lại{after}"),
                2 => format!("khởi động lại cả máy{after}"),
                3 => format!("chạy một lệnh{after}"),
                _ => "để yên".into(),
            }
        })
        .collect();
    let mut short = list.clone();
    short.dedup();
    match short.len() {
        0 => None,
        1 => Some(short.remove(0)),
        _ => Some(list.iter().enumerate().map(|(i, x)| format!("lần {}: {x}", i + 1)).collect::<Vec<_>>().join(", ")),
    }
}

/// The attribute NAME="value" of a line of XML
fn attr<'a>(l: &'a str, name: &str) -> &'a str {
    l.split_once(&format!(" {name}=\"")).and_then(|x| x.1.split('"').next()).unwrap_or("")
}

fn iis(s: &Secs, d: &mut Detail) {
    let up = |part: &str, tag: &str| -> HashMap<String, String> {
        s.good(part).lines().map(|l| (crate::win::plain(attr(l, tag)), attr(l, "state").to_string())).filter(|x| !x.0.is_empty()).collect()
    };
    let (site_up, pool_up) = (up("nowsite", "SITE.NAME"), up("nowapppool", "APPPOOL.NAME"));
    let mut work: HashMap<String, Vec<&str>> = HashMap::new();
    for l in s.good("nowwp").lines() {
        if !attr(l, "WP.NAME").is_empty() {
            work.entry(crate::win::plain(attr(l, "APPPOOL.NAME"))).or_default().push(attr(l, "WP.NAME"));
        }
    }
    let state = |x: Option<&String>| match x.map(String::as_str) {
        Some("Started") => ("đang chạy", FINE),
        Some("Stopped") => ("đang dừng", Warn),
        Some("Starting") => ("đang khởi động", Info),
        Some("Stopping") => ("đang dừng lại", Info),
        _ => ("", FINE),
    };
    let all: Vec<Line> = lines(s.good("sites")).collect();
    let usual = all.iter().find(|l| l.s(0) == "default").map(|l| l.s(1)).filter(|x| !x.is_empty()).unwrap_or("DefaultAppPool");
    let mut sites = vec![];
    for l in all.iter().filter(|l| l.s(0) == "site") {
        let (word, sev) = state(site_up.get(l.s(1)));
        // "https *:443:shop.local" is what people write as https://shop.local
        let at: Vec<String> = l
            .s(3)
            .split(';')
            .filter(|x| x.starts_with("http") || x.starts_with("ftp"))
            .filter_map(|x| {
                let (proto, rest) = x.split_once(' ')?;
                let (ip_port, host) = rest.rsplit_once(':')?;
                let (ip, port) = ip_port.rsplit_once(':')?;
                Some(format!("{proto}://{}:{port}", if !host.is_empty() { host } else { ip }))
            })
            .collect();
        for a in all.iter().filter(|a| a.s(0) == "app" && a.s(1) == l.s(1)) {
            let top = a.s(2) == "/";
            let pool = if a.s(3).is_empty() { usual } else { a.s(3) };
            let folder = slashes(a.s(4));
            sites.push(
                Row::new([
                    if top { l.s(1).to_string() } else { format!("  {}{}", l.s(1), a.s(2)) },
                    if top { word } else { "" }.into(),
                    if top { at.join(", ") } else { String::new() },
                    pool.into(),
                    a.s(4).into(),
                ])
                .link(if super::path(&folder) { format!("dir:{folder}") } else { String::new() })
                .sev(if top { sev } else { FINE })
                .tag(if top { "site" } else { "app" }),
            );
        }
    }
    let down: Vec<&str> = sites.iter().filter(|r| r.severity == Warn).map(|r| r.cells[0].as_str()).collect();
    if !down.is_empty() {
        d.note(Warn, "sites", format!("Website đang dừng: {}.", down.join(", ")));
    }
    d.table(
        "sites",
        "Website",
        "appcmd list site; appcmd list app",
        s.st("sites"),
        &["Website", "Trạng thái", "Địa chỉ", "App pool", "Thư mục"],
        sites,
    );
    let mut pools = vec![];
    for l in all.iter().filter(|l| l.s(0) == "pool") {
        let (word, sev) = state(pool_up.get(l.s(1)));
        let pids = work.get(l.s(1)).cloned().unwrap_or_default();
        let who = match l.s(3) {
            "" | "ApplicationPoolIdentity" => format!("IIS AppPool\\{}", l.s(1)),
            "SpecificUser" => l.s(4).to_string(),
            x => x.into(),
        };
        let net = match l.s(2) {
            "" if !l.s(2).is_empty() => "",
            "v4.0" => ".NET Framework 4",
            "v2.0" => ".NET Framework 2 và 3.5",
            _ => "không dùng .NET Framework",
        };
        let used = sites_of(&all, l.s(1), usual);
        pools.push(
            Row::new([l.s(1), word, who.as_str(), net, &pids.join(", "), &used])
                .link(pids.first().map(|p| format!("pid:{p}")).unwrap_or_default())
                .sev(if used.is_empty() { FINE } else { sev }),
        );
    }
    let dead: Vec<String> = pools.iter().filter(|r| r.severity == Warn).map(|r| r.cells[0].clone()).collect();
    if !dead.is_empty() {
        d.note(Crit, "pools", format!("App pool đang dừng nên website dùng nó trả lỗi 503: {}.", dead.join(", ")));
    }
    d.table(
        "pools",
        "App pool",
        "appcmd list apppool; appcmd list wp",
        s.st("sites"),
        &["App pool", "Trạng thái", "Chạy bằng tài khoản", ".NET", "PID", "Website dùng nó"],
        pools,
    );
}
fn sites_of(all: &[Line], pool: &str, usual: &str) -> String {
    let mut out: Vec<String> = all
        .iter()
        .filter(|a| a.s(0) == "app" && (a.s(3) == pool || a.s(3).is_empty() && pool == usual))
        .map(|a| if a.s(2) == "/" { a.s(1).to_string() } else { format!("{}{}", a.s(1), a.s(2)) })
        .collect();
    out.dedup();
    out.join(", ")
}

fn sql(s: &Secs, d: &mut Detail) {
    let mut args = vec![];
    let mut v: HashMap<&str, &str> = HashMap::new();
    for (k, x) in s.good("sql").lines().filter_map(|l| l.split_once('=')) {
        if k == "Arg" {
            args.push(x);
        } else {
            v.insert(k, x);
        }
    }
    let g = |k: &str| v.get(k).copied().unwrap_or("").trim();
    d.some("Bản SQL Server", &format!("{} {}", g("Edition"), if g("PatchLevel").is_empty() { g("Version") } else { g("PatchLevel") }));
    let port = if g("Port").is_empty() { g("Dynamic") } else { g("Port") };
    d.some(
        "Port SQL",
        &if port.is_empty() || port == "0" {
            String::new()
        } else {
            format!("{port}{}", if g("Port").is_empty() { " (đổi sau mỗi lần khởi động)" } else { "" })
        },
    );
    d.some(
        "Đăng nhập bằng",
        match g("LoginMode") {
            "1" => "chỉ tài khoản Windows",
            "2" => "tài khoản Windows và tài khoản SQL (sa)",
            _ => "",
        },
    );
    for (label, key) in [("Thư mục dữ liệu", "SQLDataRoot"), ("Thư mục sao lưu", "Backup")] {
        if !g(key).is_empty() {
            d.fact(label, g(key)).link = Some(format!("dir:{}", slashes(g(key)))).filter(|l| super::path(&l[4..]));
        }
    }
    d.some("Collation", g("Collation"));
    let log = s.good("sqllog").replace("\r\n", "\n");
    // It starts in the middle of a line.
    let log = log.trim_start_matches('\n').split_once('\n').map_or("", |x| x.1);
    let bad = log.lines().filter(|l| l.contains("Error: ") || l.contains("Login failed")).count();
    if bad > 0 {
        d.note(Warn, "sqllog", format!("ERRORLOG có {bad} dòng lỗi trong phần gần nhất."));
    }
    d.text("sqllog", "ERRORLOG của SQL Server", args.iter().find_map(|a| a.strip_prefix("-e")).unwrap_or("ERRORLOG"), s.st("sqllog"), "log", log);
}

fn shares(s: &Secs, d: &mut Detail) {
    let mut who: HashMap<&str, Vec<String>> = HashMap::new();
    let mut open = vec![];
    for l in lines(s.good("access")) {
        let can = match l.s(3) {
            "0" => "toàn quyền",
            "1" => "sửa",
            "2" => "đọc",
            _ => "riêng",
        };
        let short = l.s(1).replace("BUILTIN\\", "");
        if l.s(2) == "0" && matches!(l.s(3), "0" | "1") && matches!(short.as_str(), "Everyone" | "NT AUTHORITY\\ANONYMOUS LOGON" | "Guests") {
            open.push(l.s(0));
        }
        who.entry(l.s(0)).or_default().push(if l.s(2) == "1" { format!("{short} bị cấm {can}") } else { format!("{short}: {can}") });
    }
    let mut rows: Vec<Row> = lines(s.good("shares"))
        .map(|l| {
            let folder = slashes(l.s(1));
            let folder = if folder.len() == 3 { folder } else { folder.trim_end_matches('/').into() };
            Row::new([l.s(0).to_string(), l.s(1).into(), who.get(l.s(0)).map(|x| x.join(", ")).unwrap_or_default(), l.s(2).into(), l.s(5).into()])
                .link(if super::path(&folder) { format!("dir:{folder}") } else { String::new() })
                .tag(if l.yes(4) || l.s(0).ends_with('$') { "own" } else { "share" })
        })
        .collect();
    rows.sort_by_key(|r| r.tag == "own");
    if !open.is_empty() {
        d.note(Info, "shares", format!("Phần chia sẻ {} cho Everyone ghi. Quyền thật còn tùy quyền NTFS của thư mục.", open.join(", ")));
    }
    d.table("shares", "Thư mục đang chia sẻ", "Get-SmbShare", s.st("shares"), &["Tên", "Thư mục", "Ai được", "Đang mở", "Ghi chú"], rows);
    let guests = lines(s.good("guests"))
        .map(|l| {
            let ip = l.s(0).trim_matches(['[', ']']);
            Row::new([ip.to_string(), l.s(1).into(), l.s(2).into(), span(l.n(3)), l.s(5).into()]).link(if near(ip) {
                String::new()
            } else {
                format!("peer:{ip}")
            })
        })
        .collect();
    d.table("guests", "Máy đang vào", "Get-SmbSession", s.st("guests"), &["Từ máy", "User", "File đang mở", "Đã nối", "Bản SMB"], guests);
    let opened = lines(s.good("opened")).map(|l| Row::new([l.s(3), l.s(1), l.s(0).trim_matches(['[', ']'])]).link(file_link(l.s(3)))).collect();
    d.table("opened", "File đang được mở từ xa", "Get-SmbOpenFile", s.st("opened"), &["File", "User", "Từ máy"], opened);
    let r = first(s, "rules");
    if s.st("rules") == GOT {
        d.fact("SMB 1", if r.yes(0) { "đang bật" } else { "tắt" }).severity = if r.yes(0) { Warn } else { FINE };
        if r.yes(0) {
            d.note(
                Warn,
                "",
                "SMB 1 đang bật. Đây là giao thức cũ mà WannaCry dùng để lây, nên tắt nếu không còn máy nào từ thời Windows XP cần tới.",
            );
        }
        d.fact("Bắt buộc ký gói tin", yes(r.yes(1)));
        d.fact("Mã hóa", yes(r.yes(2)));
    }
}

/// Everybody who is signed in, as `quser` lists them. The words in the heading depend on the language, their order does not.
fn sessions(raw: &str) -> Vec<Row> {
    raw.lines()
        .skip_while(|l| l.trim().is_empty())
        .skip(1)
        .filter_map(|l| {
            let w: Vec<&str> = l.trim_start_matches([' ', '>']).split_whitespace().collect();
            // Whoever is not connected has no name for the session.
            let id = w.iter().position(|x| x.parse::<u32>().is_ok())?;
            let way = if id > 1 { w[1] } else { "" };
            let state = match w.get(id + 1).copied().unwrap_or("") {
                "Active" => "đang dùng",
                "Disc" => "đã ngắt, phiên vẫn còn",
                other => other,
            };
            let idle = Some(w.get(id + 2).copied().unwrap_or("").trim_start_matches('.')).filter(|x| *x != "none").unwrap_or("");
            Some(
                Row::new([
                    w[0].to_string(),
                    way.into(),
                    w[id].into(),
                    state.into(),
                    idle.into(),
                    w.get(id + 3..).map(|x| x.join(" ")).unwrap_or_default(),
                ])
                .tag(if id > 1 { "now" } else { "" }),
            )
        })
        .collect()
}

fn remote(s: &Secs, d: &mut Detail) {
    let (r, w) = {
        let mut l = lines(s.good("rdp"));
        (l.next().unwrap_or(Line(vec![])), l.next().unwrap_or(Line(vec![])))
    };
    if s.st("rdp") == GOT {
        d.fact("Cho vào bằng Remote Desktop", if r.s(0) == "0" { "có" } else { "không" });
        d.some("Port", w.s(0));
        d.fact("Đòi đăng nhập trước khi mở màn hình (NLA)", yes(w.s(1) == "1")).severity = if w.s(1) == "1" { FINE } else { Warn };
        if r.s(0) == "0" && w.s(1) != "1" {
            d.note(
                Warn,
                "",
                "Remote Desktop không bắt đăng nhập trước (NLA tắt), nên ai tới được port này cũng thấy màn hình đăng nhập và dễ bị khai thác lỗi.",
            );
        }
    }
    d.table(
        "now",
        "Đang có ai trên máy",
        "quser",
        s.st("now"),
        &["User", "Phiên", "Số", "Trạng thái", "Ngồi không", "Vào lúc"],
        sessions(s.good("now")),
    );
    let visits = lines(s.good("visits"))
        .map(|l| {
            let what = match l.s(1) {
                "21" => "vào",
                "23" => "thoát hẳn",
                "24" => "ngắt, phiên vẫn còn",
                _ => "nối lại phiên cũ",
            };
            let ip = if l.s(3) == "LOCAL" { "tại máy" } else { l.s(3) };
            Row::new([person(l.s(2), s.host()), ip.into(), what.into()])
                .at(l.t(0))
                .link(if ip.parse::<std::net::IpAddr>().is_ok_and(|x| !x.is_loopback()) { format!("peer:{ip}") } else { String::new() })
                .tag("login")
        })
        .collect();
    d.table(
        "visits",
        "Ai đã vào bằng Remote Desktop (30 ngày)",
        "Get-WinEvent Microsoft-Windows-TerminalServices-LocalSessionManager/Operational",
        s.st("visits"),
        &["User", "Từ máy", "Việc"],
        visits,
    );
}

fn boxes(s: &Secs, d: &mut Detail) {
    let st = s.st("boxes");
    // Nobody opens the door of a Docker that is down, so the time ran out without anything to show for it.
    if st == GroupStatus::Timeout {
        return d.note(Warn, "", "Docker không trả lời nên không biết trên máy này có container nào.");
    }
    let list: Vec<serde_json::Value> = serde_json::from_str(s.good("boxes").trim()).unwrap_or_default();
    let rows: Vec<Row> = list
        .iter()
        .map(|c| {
            let t = |k: &str| c[k].as_str().unwrap_or("").to_string();
            let name = c["Names"][0].as_str().unwrap_or("").trim_start_matches('/').to_string();
            let ports: Vec<String> = c["Ports"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|p| Some(format!("{} → {}", p["PublicPort"].as_u64()?, p["PrivatePort"].as_u64()?)))
                .collect();
            let sev =
                if t("State") == "restarting" || t("Status").starts_with("Exited") && !t("Status").starts_with("Exited (0)") { Warn } else { FINE };
            Row::new([name, t("Image"), t("Status"), ports.join(", ")]).sev(sev).tag(if t("State") == "running" { "running" } else { "off" })
        })
        .collect();
    if st == GroupStatus::Ok {
        d.fact("Container", format!("{} đang chạy trên {}", rows.iter().filter(|r| r.tag == "running").count(), rows.len()));
    }
    d.table("boxes", "Container", "docker ps -a", st, &["Tên", "Image", "Trạng thái", "Port"], rows);
}

fn guard(s: &Secs, d: &mut Detail) {
    let v = first(s, "guard");
    if s.st("guard") == GOT {
        d.fact("Canh liên tục", yes(v.yes(1))).severity = if v.yes(1) { FINE } else { Warn };
        d.moment("Mẫu virus cập nhật lúc", v.t(2));
        d.moment("Quét nhanh xong lúc", v.t(3));
        d.moment("Quét toàn bộ xong lúc", v.t(4));
        d.fact("Chống bị tắt (tamper protection)", yes(v.yes(6)));
        if !v.yes(1) && v.s(5) != "Passive Mode" {
            d.note(Warn, "", "Phần canh liên tục đang tắt. Nếu không có phần mềm diệt virus khác thì máy không được bảo vệ.");
        }
        if v.t(2) > 0 && s.now - v.t(2) > 7 * 86400 {
            d.note(Warn, "", format!("Mẫu virus đã {} chưa cập nhật.", span((s.now - v.t(2)) as f64)));
        }
    }
    let caught: Vec<Line> = lines(s.good("caught")).collect();
    let found = caught.iter().filter(|l| l.s(3) == "1116").count();
    if found > 0 {
        d.note(Crit, "caught", format!("Defender từng phát hiện mã độc {found} lần."));
    }
    d.text(
        "caught",
        "Defender ghi nhận gì",
        "Get-WinEvent 'Microsoft-Windows-Windows Defender/Operational'",
        s.st("caught"),
        "log",
        &journal(s.good("caught"), s.zone),
    );
}

pub fn svc(s: &Secs, name: &str, d: &mut Detail) {
    d.title = title(name);
    if s.st("show") == GroupStatus::Missing || s.get("show").contains("Không có service") {
        d.found = false;
        return;
    }
    let v = values(s.good("show"));
    let g = |k: &str| v.get(k).copied().unwrap_or("").trim();
    let asked = s.st("show") == GOT;
    let pid = num(g("ProcessId")) as u32;
    if g("DisplayName") != d.title {
        d.some("Tên đầy đủ", g("DisplayName"));
    }
    d.some("Mô tả", g("Description"));
    let (auto, gone) = (g("StartMode") == "Auto", g("Gone") == "1");
    let code = Some(num(g("ExitCode")) as u32).filter(|c| !(gone && auto && matches!(c, 0 | 1077))).unwrap_or(2);
    let failed = why(code, num(g("ServiceSpecificExitCode")) as u32).filter(|_| pid == 0);
    if gone && code != 2 {
        d.note(Warn, "", "File chương trình của service này không còn trên máy, nên nó không chạy lên được nữa.");
    }
    if asked {
        let word = match g("State") {
            "Running" => "đang chạy",
            "Stopped" => "đang dừng",
            "Paused" => "đang tạm ngưng",
            "Start Pending" => "đang khởi động",
            "Stop Pending" => "đang dừng lại",
            x => x,
        };
        d.fact("Trạng thái", if failed.is_some() { "bị lỗi, không chạy" } else { word }).severity = if failed.is_some() { Crit } else { FINE };
    }
    if let Some(w) = &failed {
        d.fact("Lần lỗi gần nhất", w.clone()).severity = Warn;
        d.note(Crit, "log", format!("Service không chạy được: {w}."));
    }
    let p = Procs::read(s);
    if let Some(x) = p.get(pid).filter(|x| x.pid > 0) {
        d.fact("Tiến trình chính", format!("{} ({pid})", x.name)).link = Some(format!("pid:{pid}"));
        d.moment("Chạy từ", x.born);
    }
    d.some("Khi bật máy", starts(g("StartMode"), g("DelayedAutoStart") == "True", g("Trigger") == "1"));
    if asked && auto && pid == 0 && failed.is_none() && g("DelayedAutoStart") != "True" && g("Trigger") != "1" {
        d.note(Warn, "log", "Service đặt tự chạy nhưng đang dừng. Có người dừng nó, hoặc nó tự thoát mà không báo lỗi.");
    }
    d.some("User", &runs_as(g("StartName")));
    if asked && inside(g("PathName")) && p.services.get(&pid).is_some_and(|x| x.len() > 1) {
        let others: Vec<&str> = p.services[&pid].iter().filter(|x| x.0 != name).map(|x| x.2).collect();
        d.fact("Chung tiến trình với", others.iter().take(8).copied().collect::<Vec<_>>().join(", "));
    }
    let exe = program(g("PathName"));
    if !g("PathName").is_empty() {
        let line = redact::args(g("PathName"));
        d.fact("Chương trình", line).link = Some(file_link(&exe)).filter(|l| !l.is_empty());
        // Windows tries "C:\Program.exe" first, which is a way in for whoever may write there.
        if !g("PathName").starts_with('"') && exe.contains(' ') && !inside(&exe) {
            d.note(Info, "", "Đường dẫn chương trình có khoảng trắng mà không để trong ngoặc kép, một lỗ hổng leo quyền hay gặp.");
        }
    }
    if !g("ServiceDll").is_empty() {
        d.fact("Phần chạy thật", g("ServiceDll")).link = Some(file_link(g("ServiceDll"))).filter(|l| !l.is_empty());
    }
    if asked {
        d.fact("Khi nó chết", afterwards(g("FailureActions")).map_or("Windows để yên, không chạy lại".to_string(), |x| format!("Windows {x}")));
    }

    if asked {
        let with: Vec<String> = lines(s.good("ties")).filter(|l| l.s(0) == "for" && l.s(2) == "Running").map(|l| title(l.s(1))).collect();
        d.acts = crate::win::act::of_service(&d.id, g, &with.iter().map(String::as_str).collect::<Vec<_>>());
    }

    // Every process below the main one, unless it is shared with others
    let mut mine: HashSet<u32> = if pid > 0 { [pid].into() } else { HashSet::new() };
    for _ in 0..6 {
        let more: Vec<u32> = p
            .list
            .iter()
            .filter(|x| x.pid > 0 && !mine.contains(&x.pid) && p.up(x.pid).is_some_and(|u| mine.contains(&u)) && p.home(x.pid).1 == d.id)
            .map(|x| x.pid)
            .collect();
        mine.extend(more);
    }
    let mut rows: Vec<Row> = p
        .list
        .iter()
        .filter(|x| mine.contains(&x.pid))
        .map(|x| {
            let age = (s.now - x.born) as f64;
            let share = if x.born > 0 && age > 0.0 { format!("{:.1}%", x.cpu / age * 100.0) } else { String::new() };
            Row::new([p.args(x), x.pid.to_string(), p.user(x.pid), bytes(x.ram), share]).link(format!("pid:{}", x.pid)).weight(x.ram)
        })
        .collect();
    rows.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    if !rows.is_empty() {
        d.fact("RAM", bytes(rows.iter().map(|r| r.weight).sum()));
    }
    match name {
        "W3SVC" | "WAS" => iis(s, d),
        n if n == "MSSQLSERVER" || n.to_ascii_uppercase().starts_with("MSSQL$") => sql(s, d),
        "LanmanServer" => shares(s, d),
        "TermService" => remote(s, d),
        "WinDefend" => guard(s, d),
        "docker" => boxes(s, d),
        "vmms" => {
            let rows: Vec<Row> = lines(s.good("vms"))
                .map(|l| {
                    let (word, on) = match l.s(1) {
                        "2" => ("đang chạy", true),
                        "3" => ("đang tắt", false),
                        "32768" => ("tạm ngưng", false),
                        "32769" | "6" => ("đã lưu trạng thái", false),
                        "32770" | "10" => ("đang khởi động", true),
                        _ => ("đang chuyển trạng thái", false),
                    };
                    let sick = !matches!(l.s(2), "5" | "");
                    Row::new([l.s(0), word, if sick { "có vấn đề" } else { "tốt" }, &if on { span(l.n(3) / 1000.0) } else { String::new() }])
                        .sev(if sick { Warn } else { FINE })
                        .tag(if on { "running" } else { "off" })
                })
                .collect();
            d.fact("Máy ảo", format!("{} đang chạy trên {}", rows.iter().filter(|r| r.tag == "running").count(), rows.len()));
            d.table("vms", "Máy ảo trên máy này", "Get-VM", s.st("vms"), &["Tên", "Trạng thái", "Sức khỏe", "Đã chạy"], rows);
        }
        "DNS" => {
            let rows = lines(s.good("zones"))
                .map(|l| {
                    let kind = match l.s(1) {
                        "1" => "chính",
                        "2" => "phụ, chép từ máy khác",
                        "3" => "stub",
                        "4" => "chuyển tiếp",
                        _ => "gốc",
                    };
                    Row::new([l.s(0), kind, if l.yes(2) { "Active Directory" } else { "file" }, if l.yes(4) { "đang ngưng" } else { "" }])
                        .sev(if l.yes(4) { Warn } else { FINE })
                })
                .collect();
            d.table("zones", "Tên miền máy này trả lời", "Get-DnsServerZone", s.st("zones"), &["Zone", "Loại", "Lưu ở", "Ghi chú"], rows);
        }
        "Spooler" => {
            let rows = lines(s.good("printers")).map(|l| Row::new([l.s(0), l.s(1), l.s(2), yes(l.yes(3))])).collect();
            d.table("printers", "Máy in", "Get-Printer", s.st("printers"), &["Tên", "Driver", "Cổng", "Chia sẻ"], rows);
        }
        "W32Time" => d.text("time", "Đang lấy giờ ở đâu", "w32tm /query /status", s.st("time"), "conf", s.get("time")),
        "sshd" => {
            let rows = s.good("keys").lines().filter(|l| !l.is_empty()).map(|l| Row::new([l]).link(file_link(l)).tag(family(&slashes(l)))).collect();
            d.table("conf", "File cấu hình", "dir C:\\ProgramData\\ssh", s.st("keys"), &["Đường dẫn"], rows);
        }
        _ => {}
    }
    d.table(
        "procs",
        "Tiến trình",
        format!("Get-CimInstance Win32_Service -Filter \"Name='{name}'\""),
        s.st("ps"),
        &["Lệnh", "PID", "User", "RAM", "CPU trung bình"],
        rows,
    );
    // Of a process it shares with others nobody can tell whose port it is.
    d.table(
        "ports",
        "Port đang mở",
        "Get-NetTCPConnection -State Listen",
        if asked { s.st("listen") } else { Partial },
        &["Port", "Địa chỉ"],
        doors(s, &mine),
    );
    let log = if name == "sshd" { s.good("ssh") } else { s.good("log") };
    let bad = lines(log).filter(|l| matches!(l.s(1), "1" | "2")).count();
    if bad > 0 && failed.is_none() {
        d.note(Info, "log", format!("Event Log có {bad} lỗi của service này trong phần gần nhất."));
    }
    d.text("log", "Log", "Get-WinEvent -LogName System,Application", s.st(if name == "sshd" { "ssh" } else { "log" }), "log", &journal(log, s.zone));
    let deps = lines(s.good("ties"))
        .map(|l| {
            let (what, tag) = if l.s(0) == "needs" { ("nó cần có", "Requires") } else { ("đang cần nó", "RequiredBy") };
            Row::new([l.s(3), what, if l.s(2) == "Running" { "đang chạy" } else { "không chạy" }])
                .link(format!("svc:{}", l.s(1)))
                .tag(tag)
                .sev(if l.s(0) == "needs" && l.s(2) != "Running" && pid == 0 { Warn } else { FINE })
        })
        .collect();
    d.table("deps", "Phụ thuộc", format!("sc qc {name}"), s.st("ties"), &["Service", "Quan hệ", "Trạng thái"], deps);
}

/// Everything Windows runs for itself
pub fn own(s: &Secs, d: &mut Detail) {
    d.title = "Nền của Windows".into();
    let all: Vec<Service> = s.good("all").lines().filter_map(Service::read).collect();
    let p = Procs::read(s);
    let ours: Vec<&Service> = all.iter().filter(|x| x.plumbing()).collect();
    d.fact("Service có sẵn của Windows", format!("{} đang chạy trên {}", ours.iter().filter(|x| x.runs()).count(), ours.len()));
    let by: HashMap<u32, Vec<(&str, &str, &str)>> = all.iter().filter(|x| x.runs()).fold(HashMap::new(), |mut m, x| {
        m.entry(x.pid).or_insert_with(Vec::new).push((x.name, x.path, x.about));
        m
    });
    let p = Procs { services: by, ..p };
    let mine: Vec<&Proc> = p.list.iter().filter(|x| x.pid > 0 && !p.visit.contains(&x.pid) && p.home(x.pid).1 == OWN).collect();
    let ram: f64 = mine.iter().map(|x| x.ram).sum();
    d.fact("RAM", format!("{} trong {} tiến trình", bytes(ram), mine.len()));
    let mut down = 0;
    let mut rows: Vec<Row> = ours
        .iter()
        .map(|x| {
            let failed = why(x.code, x.specific).filter(|_| !x.runs() && x.start == "Auto");
            down += failed.is_some() as usize;
            let word = match (&failed, x.runs()) {
                (Some(w), _) => w.clone(),
                (_, true) => "đang chạy".into(),
                _ => "đang dừng".into(),
            };
            Row::new([
                x.about.to_string(),
                word,
                starts(x.start, x.lazy, false).into(),
                if x.runs() { x.pid.to_string() } else { String::new() },
                x.name.into(),
            ])
            .link(format!("svc:{}", x.name))
            .sev(if failed.is_some() { Warn } else { FINE })
            .tag(if x.runs() { "running" } else { "off" })
        })
        .collect();
    rows.sort_by_cached_key(|r| (r.severity == FINE, r.tag != "running", r.cells[0].to_lowercase()));
    if down > 0 {
        d.note(Warn, "services", format!("{down} service của Windows đặt tự chạy nhưng bị lỗi."));
    }
    d.table("services", "Service", "Get-Service", s.st("all"), &["Tên", "Trạng thái", "Khi bật máy", "PID", "Tên ngắn"], rows);
    let mut list: Vec<Row> = mine
        .iter()
        .map(|x| {
            let does = p.services.get(&x.pid).map(|v| v.iter().map(|y| y.2).take(4).collect::<Vec<_>>().join(", ")).unwrap_or_default();
            Row::new([x.name.to_string(), x.pid.to_string(), does, bytes(x.ram), span(x.cpu)]).link(format!("pid:{}", x.pid)).weight(x.ram)
        })
        .collect();
    list.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    d.table("procs", "Tiến trình", "Get-Process", s.st("ps"), &["Chương trình", "PID", "Chạy service nào", "RAM", "CPU đã dùng"], list);
    // Remote calls between Windows machines go through port 135 first, which then names one of these.
    let mut rpc: Vec<Row> = lines(s.good("listen"))
        .filter(|l| l.n(2) >= 49152.0 && p.home(l.n(5) as u32).1 == OWN)
        .map(|l| {
            let pid = l.n(5) as u32;
            let does = p.services.get(&pid).map(|v| v.iter().map(|y| y.2).take(3).collect::<Vec<_>>().join(", ")).unwrap_or_default();
            Row::new([format!("{}/tcp", l.s(2)), p.tell(pid), does]).link(port_id("tcp", l.s(1), l.s(2))).weight(-l.n(2)).tag("own")
        })
        .collect();
    rpc.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    rpc.dedup_by(|a, b| a.cells == b.cells);
    rpc.iter_mut().for_each(|r| r.weight = 0.0);
    d.table(
        "rpc",
        "Port Windows tự mở cho lời gọi giữa các máy (RPC)",
        "netstat -anob",
        s.st("listen"),
        &["Port", "Tiến trình", "Chạy service nào"],
        rpc,
    );
}

pub fn pid(s: &Secs, arg: &str, d: &mut Detail) {
    if s.st("one") == GroupStatus::Missing {
        d.found = false;
        return;
    }
    let p = Procs::read(s);
    let me: u32 = arg.parse().unwrap_or(0);
    let v = values(s.good("one"));
    let g = |k: &str| v.get(k).copied().unwrap_or("").trim();
    let known = p.get(me);
    let label = if g("Name").is_empty() { known.map_or("", |x| x.name) } else { g("Name") };
    d.title = if label.is_empty() { arg.into() } else { label.into() };
    if known.is_none() && g("Name").is_empty() {
        let st = s.st("one");
        return d.table("tree", "Cha và con", "Get-Process", if st == GOT { Failed } else { st }, &["Lệnh", "PID", "User", "RAM"], vec![]);
    }
    let line = if g("CommandLine").is_empty() { known.map(|x| p.args(x)).unwrap_or_default() } else { redact::args(g("CommandLine")) };
    d.fact("Lệnh", line);
    d.some("User", &p.user(me));
    let (home, link) = p.home(me);
    if !home.is_empty() {
        d.fact("Thuộc về", home).link = Some(link);
    }
    if let Some(list) = p.services.get(&me) {
        for x in list.iter().take(12) {
            d.fact("Chạy service", x.2).link = Some(format!("svc:{}", x.0));
        }
    }
    let born = num(g("CreationDate")) as i64;
    let age = (s.now - born) as f64;
    if s.root {
        let serves: Vec<&str> = p.services.get(&me).map(|l| l.iter().map(|x| x.2).collect()).unwrap_or_default();
        d.acts = crate::win::act::of_process(&d.id, label, born, p.visit.contains(&me), &serves);
    }
    if born > 0 {
        d.fact("Chạy được", span(age));
        d.moment("Chạy từ", born);
    }
    let cpu = (num(g("KernelModeTime")) + num(g("UserModeTime"))) / 1e7;
    if s.st("one") == GOT {
        let mean = if born > 0 && age > 0.0 { format!(" (trung bình {:.1}% một nhân)", cpu / age * 100.0) } else { String::new() };
        d.fact("CPU đã dùng", format!("{}{mean}", if cpu < 10.0 { format!("{cpu:.1} giây") } else { span(cpu) }));
        d.fact("RAM", bytes(num(g("WorkingSetSize"))));
        d.fact("RAM của riêng nó", bytes(num(g("WorkingSetPrivate"))));
        d.fact("Đọc và ghi từ lúc chạy", format!("đọc {}, ghi {}", bytes(num(g("ReadTransferCount"))), bytes(num(g("WriteTransferCount")))));
        d.fact("Handle đang mở", g("HandleCount"));
        if num(g("HandleCount")) > 20_000.0 && me != 4 {
            d.note(Warn, "", format!("Đang mở {} handle. Con số cứ tăng mãi là chương trình bị rò rỉ.", g("HandleCount")));
        }
        d.fact(
            "Phiên",
            if g("SessionId") == "0" {
                "0 (chạy nền, không ai thấy cửa sổ)".into()
            } else {
                format!("{} (của người đang đăng nhập)", g("SessionId"))
            },
        );
    }
    if !g("ExecutablePath").is_empty() {
        d.fact("Chương trình", g("ExecutablePath")).link = Some(file_link(g("ExecutablePath"))).filter(|l| !l.is_empty());
    }
    files::maker(s, d);
    let place = g("ExecutablePath").to_ascii_lowercase();
    if ["\\temp\\", "\\appdata\\", "\\downloads\\", "\\public\\", "$recycle.bin"].iter().any(|x| place.contains(x))
        && !matches!(first(s, "sign").s(0), "Valid")
    {
        d.note(Warn, "", "Chương trình chạy từ thư mục tạm hoặc thư mục cá nhân và không có chữ ký số hợp lệ. Mã độc hay nằm ở những chỗ này.");
    }

    // Family: up to the first process, then direct children
    let row = |x: &Proc, role: &str| {
        Row::new([p.args(x), format!("{} ({role})", x.pid), p.user(x.pid), bytes(x.ram)]).link(format!("pid:{}", x.pid)).weight(x.ram).tag(role)
    };
    let mut tree: Vec<Row> = vec![];
    let mut up = p.up(me);
    while let Some(x) = up.and_then(|u| p.get(u)).filter(|_| tree.len() < 20) {
        tree.insert(0, row(x, "cha"));
        up = p.up(x.pid);
    }
    if let Some(x) = known {
        tree.push(row(x, "đang xem"));
    }
    tree.extend(p.list.iter().filter(|x| x.pid != me && x.pid != 0 && p.up(x.pid) == Some(me)).map(|x| row(x, "con")));
    d.table("tree", "Cha và con", "Get-CimInstance Win32_Process", s.st("ps"), &["Lệnh", "PID", "User", "RAM"], tree);
    let mut threads: Vec<Row> =
        lines(s.good("threads"))
            .map(|l| {
                let word = match (l.s(1), l.s(2)) {
                    ("Running", _) => "đang chạy",
                    ("Ready" | "Standby", _) => "chờ tới lượt CPU",
                    ("Wait", "Suspended") => "bị treo",
                    ("Wait", "PageIn") => "chờ ổ đĩa",
                    ("Wait", "ExecutionDelay") => "đang ngủ",
                    ("Wait", _) => "chờ việc",
                    _ => "",
                };
                Row::new([l.s(0).to_string(), word.into(), format!("{:.1} giây", l.n(3) / 1000.0)])
                    .weight(l.n(3) / 1000.0)
                    .tag(if l.s(1) == "Running" { "R" } else { "S" })
            })
            .collect();
    threads.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    d.table("threads", "Luồng", format!("(Get-Process -Id {me}).Threads"), s.st("threads"), &["TID", "Trạng thái", "CPU đã dùng"], threads);
    let mut net: Vec<Row> = lines(s.good("listen"))
        .map(|l| {
            let waits = l.s(0) == "2";
            let far = l.s(3).split('%').next().unwrap_or("");
            let link = if waits {
                port_id("tcp", l.s(1), l.s(2))
            } else if near(far) {
                String::new()
            } else {
                format!("peer:{far}")
            };
            let text =
                if waits { format!("nghe ở {}", ends(l.s(1), l.s(2))) } else { format!("{} → {}", ends(l.s(1), l.s(2)), ends(l.s(3), l.s(4))) };
            Row::new([text, "tcp".into(), state(l.s(0)).into()]).link(link).tag(if waits { "listen" } else { "conn" })
        })
        .collect();
    net.extend(lines(s.good("udp")).map(|l| {
        Row::new([format!("nghe ở {}", ends(l.s(0), l.s(1))), "udp".into(), "đang chờ khách".into()])
            .link(port_id("udp", l.s(0), l.s(1)))
            .tag("listen")
    }));
    net.sort_by_key(|r| r.tag != "listen");
    net.dedup_by(|a, b| a.cells == b.cells);
    d.table("net", "Kết nối mạng", format!("netstat -ano | findstr {me}"), s.st("listen"), &["Địa chỉ", "Giao thức", "Trạng thái"], net);
    let mem = [
        ("Đang nằm trong RAM", num(g("WorkingSetSize"))),
        ("Trong đó của riêng nó", num(g("WorkingSetPrivate"))),
        ("Đã xin Windows (private bytes)", num(g("PrivatePageCount"))),
        ("Đỉnh cao nhất trong RAM", num(g("PeakWorkingSetSize")) * 1024.0),
        ("Đỉnh cao nhất đã xin", num(g("PeakPageFileUsage")) * 1024.0),
    ];
    let mem = mem.into_iter().filter(|x| x.1 > 0.0).map(|(n, b)| Row::new([n.to_string(), bytes(b)]).weight(b)).collect();
    d.table("memory", "Bộ nhớ", format!("Get-Process -Id {me} | select *64"), s.st("one"), &["Phần", "Dung lượng"], mem);
    let mut strange = 0;
    let libs: Vec<Row> = lines(s.good("libs"))
        .map(|l| {
            let windows = inside(l.s(0));
            strange += (!windows && l.s(1).is_empty()) as usize;
            Row::new([l.s(0).to_string(), format!("{} {}", l.s(1), l.s(2)).trim().to_string()])
                .link(file_link(l.s(0)))
                .weight(l.n(3))
                .tag(if windows { "own" } else { "" })
        })
        .collect();
    d.table("libs", "Thư viện đã nạp", format!("(Get-Process -Id {me}).Modules"), s.st("libs"), &["File", "Ghi chú"], libs);
    if strange > 0 && !g("ExecutablePath").is_empty() {
        d.note(Info, "libs", format!("{strange} thư viện ngoài Windows không ghi tên hãng."));
    }
}

/// One log of the Event Log, or without a name the list of them
pub fn evt(s: &Secs, log: &str, d: &mut Detail) {
    d.title = if log.is_empty() { "Event Log".into() } else { log.into() };
    let mut all: Vec<Row> = lines(s.good("logs"))
        .map(|l| {
            Row::new([l.s(0).to_string(), bytes(l.n(1))]).link(format!("evt:{}", l.s(0))).weight(l.n(1)).at(l.t(2)).tag(if l.s(0) == log {
                "đang xem"
            } else {
                ""
            })
        })
        .collect();
    let main = |n: &str| ["System", "Application", "Security", "Setup"].iter().position(|x| *x == n).unwrap_or(9);
    all.sort_by(|a, b| main(&a.cells[0]).cmp(&main(&b.cells[0])).then(b.weight.total_cmp(&a.weight)));
    if log.is_empty() {
        return d.table("logs", "Các log của Windows", "Get-WinEvent -ListLog *", s.st("logs"), &["Log", "Dung lượng"], all);
    }
    if s.st("info") == GroupStatus::Missing {
        d.found = false;
        return;
    }
    let i = first(s, "info");
    if s.st("info") == GOT {
        d.fact("Đang ghi", yes(i.yes(0))).severity = if i.yes(0) { FINE } else { Warn };
        d.fact("Số event", i.s(3));
        d.fact("Dung lượng", format!("{} trên tối đa {}", bytes(i.n(4)), bytes(i.n(1))));
        d.some(
            "Khi đầy",
            match i.s(2) {
                "Circular" => "ghi đè event cũ nhất",
                "AutoBackup" => "cất file cũ rồi ghi file mới",
                "Retain" => "ngừng ghi cho tới khi có người xóa",
                x => x,
            },
        );
    }
    let old = num(s.line("old")) as i64;
    d.moment("Event cũ nhất", old);
    if old > 0 && s.now - old < 3 * 86400 && i.n(4) > i.n(1) * 0.8 {
        d.note(Info, "", format!("Log chỉ giữ được {} gần nhất vì đã đầy. Muốn giữ lâu hơn thì tăng dung lượng tối đa.", span((s.now - old) as f64)));
    }
    let mut by: HashMap<(&str, &str), (usize, i64, &str, &str)> = HashMap::new();
    for l in lines(s.good("bad")) {
        by.entry((l.s(2), l.s(3))).or_insert((0, l.t(0), l.s(4), l.s(1))).0 += 1;
    }
    let mut rows: Vec<Row> = by
        .into_iter()
        .map(|((from, id), (n, at, text, lev))| {
            Row::new([from.trim_start_matches("Microsoft-Windows-").to_string(), id.into(), n.to_string(), redact::line(text, &mut 0)])
                .weight(n as f64)
                .at(at)
                .sev(match lev {
                    "1" => Crit,
                    "2" => Warn,
                    _ => FINE,
                })
        })
        .collect();
    rows.sort_by(|a, b| b.severity.cmp(&a.severity).then(b.weight.total_cmp(&a.weight)));
    d.table(
        "errors",
        "Lỗi, cảnh báo (7 ngày)",
        format!("Get-WinEvent -FilterHashtable @{{ LogName='{log}'; Level=1,2,3 }}"),
        s.st("bad"),
        &["Nguồn", "Mã", "Số lần", "Nội dung"],
        rows,
    );
    let text = journal(s.good("list"), s.zone);
    let bad = text.lines().filter(|l| level(l) == Crit).count();
    if bad > 0 {
        d.note(Info, "list", format!("{bad} lỗi trong 300 event gần nhất."));
    }
    d.text("list", "300 event gần nhất", format!("Get-WinEvent '{log}' -MaxEvents 300"), s.st("list"), "log", &text);
    d.table("logs", "Các log khác", "Get-WinEvent -ListLog *", s.st("logs"), &["Log", "Dung lượng"], all);
}
