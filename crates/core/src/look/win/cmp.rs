//! What two Windows machines are compared by, one topic at a time. The first cell of every row names the thing, so that the rows of both
//! machines can stand next to each other. Tags say what may differ without meaning anything: "own" belongs to that one machine, "live"
//! changes from one minute to the next.

use super::host::when;
use super::net::called;
use super::*;
use crate::look::cmp::{HIDDEN, MOST};
use crate::win::{inside, Service};
use std::collections::BTreeMap;

fn facts(d: &mut Detail, id: &str, title: &str, command: &str, st: GroupStatus, rows: Vec<(&str, String, &str)>) {
    let rows = rows.into_iter().filter(|r| !r.1.trim().is_empty()).map(|(k, v, tag)| Row::new([k.to_string(), v]).tag(tag)).collect();
    d.table(id, title, command, st, &["Mục", "Giá trị"], rows);
}

/// "name\tvalue" lines
fn pairs(raw: &str) -> HashMap<&str, &str> {
    raw.lines().filter_map(|l| l.split_once('\t')).collect()
}

/// The number .NET Framework writes into the registry
fn dotnet(release: f64) -> &'static str {
    [
        (533_320.0, "4.8.1"),
        (528_040.0, "4.8"),
        (461_808.0, "4.7.2"),
        (461_308.0, "4.7.1"),
        (460_798.0, "4.7"),
        (394_802.0, "4.6.2"),
        (394_254.0, "4.6.1"),
        (393_295.0, "4.6"),
    ]
    .iter()
    .find(|x| release >= x.0)
    .map_or("", |x| x.1)
}

/// A name without what is different on every machine or in every version: "Update{A3B3...}", "7-Zip 26.06 (x64)" of version 26.06
fn lasting(name: &str, version: &str) -> String {
    let mut out = name.to_string();
    if version.len() > 1 {
        out = out.replace(version, "");
    }
    let odd = |w: &str| {
        let x = w.trim_start_matches(['v', 'V']);
        x.contains('.') && x.split(['.', '-']).all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
    };
    let kept: Vec<&str> = out.split_whitespace().filter(|w| !odd(w)).collect();
    let out = kept.join(" ").replace("()", "");
    let out = out.trim_end_matches([' ', '-', '_', ',']).trim();
    if out.is_empty() {
        name.into()
    } else {
        out.split_whitespace().collect::<Vec<_>>().join(" ")
    }
}
/// The same for tasks and services, which carry numbers of the machine or of a session in their names
fn plain(name: &str) -> (String, bool) {
    let cut = name.find('{').or_else(|| name.find("_S-1-5-")).or_else(|| name.find("-S-1-5-"));
    let cut = cut.or_else(|| {
        name.rfind('_').filter(|i| {
            name[i + 1..].len() >= 4 && name[i + 1..].bytes().all(|b| b.is_ascii_hexdigit()) && name[i + 1..].bytes().any(|b| b.is_ascii_digit())
        })
    });
    match cut {
        Some(i) if i > 0 => (name[..i].trim_end_matches(['-', '_', ' ']).to_string(), true),
        _ => (name.into(), false),
    }
}

pub fn cmp(s: &Secs, topic: &str, d: &mut Detail) {
    let host = s.host();
    d.title = TOPICS.iter().find(|t| t.0 == topic).map_or(topic, |t| t.1).into();
    match topic {
        "os" => os(s, d),
        "hw" => hw(s, d),
        "kernel" => {
            // There is no sysctl here: what is worth comparing lies in the registry.
            d.title = "Cấu hình hệ thống".into();
            kernel(s, d)
        }
        "pkgs" => pkgs(s, d),
        "units" => units(s, d),
        "cron" => cron(s, host, d),
        "users" => users(s, host, d),
        "ssh" => ssh(s, d),
        "net" => net(s, d),
        "fw" => fw(s, d),
        _ => d.found = false,
    }
}

fn os(s: &Secs, d: &mut Detail) {
    let v = pairs(s.get("os"));
    let g = |k: &str| v.get(k).copied().unwrap_or("").trim().to_string();
    let role = match g("role").as_str() {
        "0" | "2" => "đứng riêng (workgroup)",
        "1" | "3" => "máy trong domain",
        "4" | "5" => "domain controller",
        _ => "",
    };
    let plan = match g("power").as_str() {
        "381b4222-f694-41f0-9685-ff5bb260df2e" => "Balanced".to_string(),
        "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c" => "High performance".into(),
        "a1841308-3541-4fab-bc81-f71556f20b4a" => "Power saver".into(),
        x => x.into(),
    };
    let rows = vec![
        ("Bản Windows", g("name"), ""),
        ("Bản dựng", g("build"), ""),
        ("Kiểu cài", if g("type") == "Server Core" { "Server Core".into() } else { "có giao diện (Desktop Experience)".into() }, ""),
        ("Vai trò", role.into(), ""),
        ("Domain hoặc workgroup", g("domain"), ""),
        ("Máy", g("model"), ""),
        ("Múi giờ", g("zone"), ""),
        ("Lấy giờ từ", g("time").replace(",0x8", "").replace(",0x9", ""), ""),
        ("Ngôn ngữ", g("language"), ""),
        (".NET Framework", dotnet(num(&g("net"))).into(), ""),
        ("PowerShell", g("powershell"), ""),
        ("Chế độ điện", plan, ""),
        ("Pagefile", g("page").replace("auto ", "Windows tự chỉnh, "), ""),
        ("Lấy bản cập nhật từ", if g("wsus").is_empty() { "Microsoft".into() } else { g("wsus") }, ""),
    ];
    facts(d, "facts", "Hệ điều hành", "systeminfo", s.st("os"), rows);
    // "nx                      OptOut": the names are the same in every language.
    let boot = s
        .good("boot")
        .lines()
        .filter_map(|l| l.split_once("  "))
        .map(|(k, v)| (k.trim(), v.trim()))
        .filter(|(k, v)| !v.is_empty() && !k.is_empty() && *k != "identifier");
    let boot = boot.map(|(k, v)| Row::new([k, v]).tag(if k == "resumeobject" { "own" } else { "" })).collect();
    d.table("boot", "Tham số khởi động", "bcdedit /enum {current}", s.st("boot"), &["Tham số", "Giá trị"], boot);
    let mut masked = 0;
    let mut env = vec![];
    for (k, v) in s.good("env").lines().filter_map(|l| l.split_once('\t')) {
        let k = k.rsplit('\\').next().unwrap_or(k);
        if k.eq_ignore_ascii_case("path") || k.eq_ignore_ascii_case("psmodulepath") {
            // One folder a row: that is what people look for in there.
            env.extend(v.split(';').filter(|x| !x.is_empty()).map(|x| Row::new([format!("{k}: {}", x.trim_end_matches('\\')), "có".into()])));
        } else {
            let line = redact::line(&format!("{k}={v}"), &mut masked);
            env.push(Row::new([k, line.split_once('=').map_or("", |x| x.1)]).tag(if k.starts_with("PROCESSOR_") || k == "NUMBER_OF_PROCESSORS" {
                "own"
            } else {
                ""
            }));
        }
    }
    d.table("env", "Biến môi trường của máy", "Get-ChildItem env:", s.st("env"), &["Tên", "Giá trị"], env);
}

fn hw(s: &Secs, d: &mut Detail) {
    let chips: Vec<Line> = lines(s.good("chip")).collect();
    let mut machine = lines(s.good("box"));
    let (m, bios) = (machine.next().unwrap_or(Line(vec![])), machine.next().unwrap_or(Line(vec![])));
    let sum = |i: usize| chips.iter().map(|c| c.n(i)).sum::<f64>();
    let rows = vec![
        ("CPU", chips.first().map(|c| c.s(0).trim().to_string()).unwrap_or_default(), ""),
        ("Số socket", chips.len().to_string(), ""),
        ("Số nhân", format!("{} (từ {} nhân thật)", sum(2), sum(1)), ""),
        ("RAM", if m.n(2) > 0.0 { format!("{:.0} GB", m.n(2) / 1073741824.0) } else { String::new() }, ""),
        ("Máy", format!("{} {}", m.s(0), m.s(1)), ""),
        ("BIOS", bios.s(0).into(), ""),
    ];
    facts(d, "facts", "Phần cứng", "systeminfo", s.st("chip"), rows);
    let disks = lines(s.good("disks"))
        .map(|l| Row::new([format!("Ổ {}", l.s(0)), bytes(l.n(1)), l.s(2).into(), l.s(3).into()]).link(format!("disk:disk{}", l.s(0))))
        .collect();
    d.table("disks", "Ổ đĩa", "Get-Disk", s.st("disks"), &["Ổ", "Dung lượng", "Cách nối", "Model"], disks);
    let vols = lines(s.good("vols"))
        .map(|l| {
            let letter = l.s(0).trim_end_matches('\\');
            let hidden = letter.starts_with("\\\\?");
            let name = if hidden { format!("(không có chữ cái) {}", l.s(1)) } else { letter.to_string() };
            Row::new([name.trim().to_string(), l.s(1).into(), l.s(2).into(), bytes(l.n(3)), bytes(l.n(4)), yes(l.yes(5)).into()])
                .link(if hidden { String::new() } else { format!("mnt:{letter}") })
                .tag(if hidden { "own" } else { "" })
        })
        .collect();
    d.table("mounts", "Phân vùng", "Get-Volume", s.st("vols"), &["Phân vùng", "Tên", "Kiểu", "Dung lượng", "Cỡ khối", "Nén"], vols);
    let nics = lines(s.good("nics"))
        .map(|l| {
            Row::new([
                l.s(0).to_string(),
                format!("{} {}", l.s(1), l.s(2)).trim().into(),
                if l.n(3) > 0.0 { format!("{} Gbit/s", l.n(3) / 1e9) } else { String::new() },
                l.s(4).into(),
                l.s(5).into(),
            ])
        })
        .collect();
    d.table("nics", "Card mạng", "Get-NetAdapter", s.st("nics"), &["Card", "Driver", "Tốc độ", "MTU", "Loại"], nics);
}

/// Where a setting in the registry stands, in fewer words, and the part of the screen it goes to
fn setting(path: &str) -> (usize, String) {
    let p = path.trim_start_matches("SYSTEM\\CurrentControlSet\\").trim_start_matches("SOFTWARE\\");
    for (i, from, to) in [
        (0, "Control\\SecurityProviders\\SCHANNEL\\", ""),
        (0, "Microsoft\\.NETFramework\\", ".NET "),
        (0, "WOW6432Node\\Microsoft\\.NETFramework\\", ".NET 32 bit "),
        (1, "Control\\Lsa\\", "Lsa\\"),
        (1, "Microsoft\\Windows\\CurrentVersion\\Policies\\System\\", "Policies\\System\\"),
        (2, "Services\\LanmanServer\\Parameters\\", "SMB server\\"),
        (2, "Services\\LanmanWorkstation\\Parameters\\", "SMB client\\"),
        (2, "Services\\Tcpip\\Parameters\\", "TCP/IP\\"),
        (2, "Services\\HTTP\\Parameters\\", "HTTP.sys\\"),
        (3, "Control\\Terminal Server\\WinStations\\RDP-Tcp\\", "RDP\\"),
        (3, "Control\\Terminal Server\\", "RDP\\"),
        (4, "Control\\FileSystem\\", "File system\\"),
        (4, "Control\\PriorityControl\\", "PriorityControl\\"),
    ] {
        if let Some(rest) = p.strip_prefix(from) {
            return (i, format!("{to}{rest}"));
        }
    }
    (4, p.into())
}

fn kernel(s: &Secs, d: &mut Detail) {
    let mut by: Vec<Vec<Row>> = vec![vec![], vec![], vec![], vec![], vec![]];
    for (k, v) in s.good("keys").lines().filter_map(|l| l.split_once('\t')) {
        let (i, name) = setting(k);
        let last = k.rsplit('\\').next().unwrap_or("");
        // Names, numbers and addresses of this one machine
        let own = [
            "LsaPid",
            "Bounds",
            "Hostname",
            "NV Hostname",
            "Domain",
            "NV Domain",
            "DhcpDomain",
            "DhcpNameServer",
            "Guid",
            "SyncDomainWithMembership",
            "DhcpDomainSearchList",
            "srvcomment",
        ]
        .contains(&last);
        by[i].push(Row::new([name, redact::line(v, &mut 0)]).tag(if own { "own" } else { "" }));
    }
    for (rows, (id, title)) in by.into_iter().zip([
        ("tls", "TLS và mã hóa (SCHANNEL)"),
        ("lsa", "Đăng nhập và bảo mật"),
        ("smb", "SMB, TCP/IP và HTTP"),
        ("rdp", "Remote Desktop"),
        ("fs", "File system và ưu tiên CPU"),
    ]) {
        d.table(id, title, "reg query HKLM\\SYSTEM\\CurrentControlSet\\...", s.st("keys"), &["Thiết lập", "Giá trị"], rows);
    }
    let mods = lines(s.good("mods"))
        .map(|l| Row::new([l.s(0), l.s(2), l.s(1)]).tag(if inside(l.s(1)) || l.s(1).is_empty() { "" } else { "other" }))
        .collect();
    d.table("mods", "Driver đang nạp", "driverquery", s.st("mods"), &["Driver", "Tên", "File"], mods);
}

fn pkgs(s: &Secs, d: &mut Detail) {
    let mut rows: Vec<Row> = lines(s.good("programs")).map(|l| Row::new([lasting(l.s(0), l.s(1)), l.s(1).into(), l.s(2).into()])).collect();
    rows.sort_by_cached_key(|r| (r.cells[0].to_lowercase(), r.cells[1].clone()));
    rows.dedup_by(|a, b| a.cells == b.cells);
    d.table(
        "pkgs",
        "Chương trình đã cài",
        "Get-ItemProperty HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",
        s.st("programs"),
        &["Chương trình", "Bản", "Hãng"],
        rows,
    );
    let mut fixes: Vec<Row> = lines(s.good("fixes")).map(|l| Row::new([l.s(0), l.s(1)])).collect();
    fixes.sort_by(|a, b| a.cells.cmp(&b.cells));
    d.table("fixes", "Bản vá đã cài", "Get-HotFix", s.st("fixes"), &["Bản vá", "Loại"], fixes);
    let roles = s.good("roles").lines().filter(|l| !l.is_empty()).map(|l| Row::new([l])).collect();
    d.table("roles", "Vai trò và tính năng đã bật", "Get-WindowsFeature | ? Installed", s.st("roles"), &["Tên"], roles);
}

fn units(s: &Secs, d: &mut Detail) {
    let (mut mine, mut theirs) = (vec![], vec![]);
    for l in s.good("all").lines() {
        let Some(x) = Service::read(l) else { continue };
        let user = l.split('\t').nth(8).unwrap_or("");
        let (name, copy) = plain(x.name);
        let start = match x.start {
            "Auto" if x.lazy => "tự chạy, trễ hoặc khi có việc",
            "Auto" => "tự chạy",
            "Manual" => "khi cần",
            "Disabled" => "bị khóa",
            y => y,
        };
        // Whether a part of Windows that only runs on call runs right now says nothing about the machine.
        let calls = x.plumbing() && (x.start == "Manual" || x.lazy);
        let now = if calls {
            "tùy lúc"
        } else if x.runs() {
            "đang chạy"
        } else {
            "đang dừng"
        };
        let user = user.to_ascii_lowercase().replace("nt authority\\", "").replace(".\\", "");
        let row = Row::new([name.as_str(), start, now, &user, &redact::args(x.path), x.about]).tag(if copy { "own" } else { "" });
        if x.plumbing() {
            theirs.push(row)
        } else {
            mine.push(row.link(format!("svc:{}", x.name)))
        }
    }
    const HEAD: [&str; 6] = ["Service", "Khi bật máy", "Bây giờ", "Tài khoản", "Chương trình", "Tên đầy đủ"];
    d.table("units", "Service cài thêm và service làm việc cho máy khác", "Get-Service", s.st("all"), &HEAD, mine);
    d.table("own", "Service có sẵn của Windows", "Get-Service", s.st("all"), &HEAD, theirs);
}

fn cron(s: &Secs, host: &str, d: &mut Detail) {
    let (mut mine, mut theirs) = (vec![], vec![]);
    for l in lines(s.good("tasks")) {
        let (name, copy) = plain(l.s(0).trim_start_matches('\\'));
        let own = l.s(0).starts_with("\\Microsoft\\Windows\\");
        let user = person(l.s(7), host);
        let row = Row::new([
            name,
            when(l.s(9)),
            redact::args(l.s(10)),
            if user.starts_with("S-1-5-21-") { "một tài khoản đã xóa".into() } else { user },
            if l.yes(2) { "bật" } else { "tắt" }.into(),
        ])
        .tag(if copy { "own" } else { "" });
        if own {
            theirs.push(row)
        } else {
            mine.push(row)
        }
    }
    const HEAD: [&str; 5] = ["Việc", "Khi nào", "Chạy gì", "Bằng tài khoản", "Đang"];
    for x in [&mut mine, &mut theirs] {
        x.sort_by(|a, b| a.cells.cmp(&b.cells));
    }
    d.table("tasks", "Task Scheduler", "Get-ScheduledTask", s.st("tasks"), &HEAD, mine);
    let start = lines(s.good("start")).map(|l| Row::new([l.s(0).to_string(), redact::args(l.s(1)), l.s(2).into()])).collect();
    d.table("start", "Chạy khi có người đăng nhập", "Get-CimInstance Win32_StartupCommand", s.st("start"), &["Tên", "Chạy gì", "Khai báo ở"], start);
    d.table("own", "Task có sẵn của Windows", "Get-ScheduledTask -TaskPath '\\Microsoft\\Windows\\*'", s.st("tasks"), &HEAD, theirs);
}

fn users(s: &Secs, host: &str, d: &mut Detail) {
    let central = s.good("users").trim() == "domain controller";
    if central {
        d.note(Info, "users", "Đây là domain controller, tài khoản nằm trong Active Directory nên không liệt kê ở đây.");
    }
    let mut rows: Vec<Row> = lines(if central { "" } else { s.good("users") })
        .map(|l| {
            let kind = match l.s(1).rsplit('-').next() {
                Some("500") => "có sẵn (quản trị)",
                Some("501") => "có sẵn (khách)",
                Some("503" | "504") => "có sẵn của Windows",
                _ => "tạo thêm",
            };
            Row::new([
                l.s(0),
                if l.yes(2) { "đang dùng được" } else { "đang khóa" },
                kind,
                if l.t(5) > 0 { "có hạn" } else { "không hết hạn" },
                if l.yes(6) { "bắt buộc" } else { "không bắt buộc" },
                l.s(7),
            ])
        })
        .collect();
    rows.sort_by_cached_key(|r| r.cells[0].to_lowercase());
    d.table(
        "users",
        "Tài khoản trên máy",
        "Get-LocalUser",
        s.st("users"),
        &["User", "Trạng thái", "Loại", "Mật khẩu", "Phải có mật khẩu", "Ghi chú"],
        rows,
    );
    // Every account of this machine carries its number in front of its own. Copies of a virtual machine share it until Sysprep gives out a new one.
    let own = lines(s.good("users")).find_map(|l| l.s(1).strip_suffix("-500").filter(|x| x.starts_with("S-1-5-21-")).map(String::from));
    let own = own.into_iter().map(|x| Row::new(["SID của máy".to_string(), x]).tag("own")).collect();
    d.table("me", "Danh tính của máy", "Get-LocalUser | select SID", s.st("users"), &["Mục", "Giá trị"], own);
    let mut by: BTreeMap<&str, Vec<String>> = BTreeMap::new();
    for l in lines(s.good("groups")) {
        by.entry(l.s(1)).or_default().push(person(l.s(2), host));
    }
    let groups = by
        .into_iter()
        .map(|(g, mut who)| {
            who.sort_by_key(|x| x.to_lowercase());
            Row::new([g.to_string(), who.join(", ")])
        })
        .collect();
    d.table("groups", "Nhóm có người", "Get-LocalGroupMember", s.st("groups"), &["Nhóm", "Thành viên"], groups);
    let keys = lines(s.good("keys"))
        .filter_map(|l| {
            // "256 SHA256:... an@pc (ED25519)"
            let f: Vec<&str> = l.s(1).split(' ').collect();
            let sum = f.iter().find(|x| x.contains(':') && x.len() > 20)?;
            let what = f.get(2..).map(|x| x.join(" ")).unwrap_or_default();
            Some(Row::new([sum.to_string(), what, l.s(0).into()]).link(format!("file:{}", slashes(l.s(0)))))
        })
        .collect();
    d.table("keys", "Khóa SSH được phép vào", "ssh-keygen -lf authorized_keys", s.st("keys"), &["Khóa", "Của ai", "File"], keys);
}

fn ssh(s: &Secs, d: &mut Detail) {
    if !s.has("eff") || s.st("eff") == GroupStatus::Missing {
        d.note(Info, "", "Máy này không có OpenSSH Server của Windows.");
    }
    let mut by: Vec<(String, String)> = vec![];
    for (k, v) in s.good("eff").lines().filter_map(|l| l.split_once(' ')) {
        match by.iter_mut().find(|x| x.0 == k) {
            Some(x) => x.1.push_str(&format!(", {v}")),
            None => by.push((k.into(), v.into())),
        }
    }
    by.sort();
    d.table(
        "sshd",
        "Cấu hình đang có hiệu lực",
        "sshd -T",
        s.st("eff"),
        &["Tùy chọn", "Giá trị"],
        by.into_iter().map(|(k, v)| Row::new([k, v])).collect(),
    );
    d.text("file", "sshd_config", "type C:\\ProgramData\\ssh\\sshd_config", s.st("file"), "conf", s.good("file").trim());
    let host = lines(s.good("host"))
        .map(|l| {
            let kind = l.s(0).rsplit('\\').next().unwrap_or("").trim_start_matches("ssh_host_").trim_end_matches("_key.pub");
            Row::new([format!("Khóa {kind}"), l.s(1).split(' ').nth(1).unwrap_or("").into()]).tag("own")
        })
        .collect();
    d.table("host", "Khóa của chính máy này", "ssh-keygen -lf ssh_host_*_key.pub", s.st("host"), &["Khóa", "Dấu vân tay"], host);
}

fn net(s: &Secs, d: &mut Detail) {
    let cards: Vec<Line> = lines(s.good("addr")).filter(|l| l.s(5) != "Loopback").collect();
    let links = cards.iter().map(|l| Row::new([l.s(0), l.s(2), if l.s(1) == "Up" { "đang nối" } else { "không nối" }])).collect();
    d.table("links", "Card mạng", "Get-NetAdapter", s.st("addr"), &["Card", "MTU", "Trạng thái"], links);
    let addr = cards
        .iter()
        .map(|l| Row::new([l.s(0).to_string(), l.s(3).split(' ').filter(|x| !x.starts_with("fe80")).collect::<Vec<_>>().join(", ")]).tag("own"))
        .collect();
    d.table("addr", "Địa chỉ", "ipconfig /all", s.st("addr"), &["Card", "Địa chỉ"], addr);
    let routes = lines(s.good("routes"))
        .filter(|l| !matches!(l.s(1), "0.0.0.0" | "::"))
        .map(|l| Row::new([if l.s(0) == "0.0.0.0/0" { "mọi nơi khác" } else { l.s(0) }, l.s(1), l.s(3)]))
        .collect();
    d.table("routes", "Đường đi", "route print", s.st("routes"), &["Tới", "Qua", "Card"], routes);
    let v = pairs(s.good("name"));
    let g = |k: &str| v.get(k).copied().unwrap_or("").to_string();
    let mut dns: Vec<&str> = cards.iter().flat_map(|l| l.s(4).split(' ')).filter(|x| !x.is_empty() && !x.starts_with("fec0:")).collect();
    dns.dedup();
    let proxy = s
        .good("proxy")
        .lines()
        .filter(|l| l.contains("Proxy Server") || l.contains("Bypass"))
        .map(|l| l.trim().to_string())
        .collect::<Vec<_>>()
        .join(", ");
    let rows = vec![
        ("Máy chủ DNS", dns.join(", "), ""),
        ("Tên miền của máy", g("domain"), ""),
        ("Tìm thêm trong", g("search"), ""),
        ("Chuyển tiếp gói", if g("forward") == "1" { "bật".into() } else { "tắt".into() }, ""),
        ("Proxy của Windows", if proxy.is_empty() { "không dùng".into() } else { proxy }, ""),
    ];
    facts(d, "dns", "DNS và proxy", "Get-DnsClientServerAddress", s.st("name"), rows);
    let hosts = s.good("hosts").lines().map(|l| l.split('#').next().unwrap_or("").trim()).filter(|l| !l.is_empty());
    let hosts = hosts
        .filter_map(|l| l.split_once(char::is_whitespace))
        .flat_map(|(ip, names)| names.split_whitespace().map(move |n| Row::new([n, ip])))
        .collect();
    d.table("hosts", "Tên khai tay trong file hosts", "type C:\\Windows\\System32\\drivers\\etc\\hosts", s.st("hosts"), &["Tên", "Địa chỉ"], hosts);
}

fn fw(s: &Secs, d: &mut Detail) {
    let place = |bits: u32| {
        let on: Vec<&str> = [(1, "Domain"), (2, "Private"), (4, "Public")].iter().filter(|x| bits & x.0 != 0).map(|x| x.1).collect();
        if on.len() == 3 {
            "mọi mạng".into()
        } else {
            on.join(", ")
        }
    };
    let (mut walls, mut mine, mut theirs) = (vec![], vec![], vec![]);
    for l in lines(s.good("fw")) {
        match l.s(0) {
            "profile" => {
                let pass = |x: &str| if x == "1" { "cho qua" } else { "chặn" };
                walls.push(Row::new([place(l.n(1) as u32).as_str(), if l.yes(2) { "bật" } else { "tắt" }, pass(l.s(3)), pass(l.s(4))]));
            }
            // A rule that is switched off does nothing.
            "rule" if l.yes(12) => {
                let proto = match l.s(4) {
                    "6" => "tcp",
                    "17" => "udp",
                    "1" | "58" => "icmp",
                    "256" => "mọi thứ",
                    x => x,
                };
                let ports = if l.s(1) == "1" { l.s(5) } else { l.s(6) };
                let store = l.s(11).starts_with('@') || l.s(10).starts_with('@');
                let row = Row::new([
                    called(l.s(11)).to_string(),
                    if l.s(1) == "1" { "vào" } else { "ra" }.into(),
                    if l.s(2) == "0" { "chặn" } else { "cho qua" }.into(),
                    if matches!(ports, "" | "*") { proto.to_string() } else { format!("{ports}/{proto}") },
                    if matches!(l.s(7), "" | "*") { "mọi máy".into() } else { l.s(7).into() },
                    l.s(8).to_lowercase(),
                    place(l.n(3) as u32),
                ])
                .tag(if store { "own" } else { "" });
                if l.s(10).is_empty() && !store {
                    mine.push(row)
                } else {
                    theirs.push(row)
                }
            }
            _ => {}
        }
    }
    let head = ["Luật", "Chiều", "Làm gì", "Port", "Từ đâu", "Chương trình", "Loại mạng"];
    for x in [&mut mine, &mut theirs] {
        x.sort_by(|a, b| a.cells.cmp(&b.cells));
        x.dedup_by(|a, b| a.cells == b.cells);
    }
    d.table(
        "walls",
        "Windows Firewall",
        "Get-NetFirewallProfile",
        s.st("fw"),
        &["Loại mạng", "Đang", "Chiều vào nếu không có luật", "Chiều ra nếu không có luật"],
        walls,
    );
    d.table("rules", "Luật tự thêm, đang bật", "Get-NetFirewallRule -Enabled True", s.st("fw"), &head, mine);
    d.table("own", "Luật có sẵn của Windows, đang bật", "Get-NetFirewallRule -Enabled True", s.st("fw"), &head, theirs);
}

pub fn tree(s: &Secs, path: &str, d: &mut Detail) {
    const HEAD: [&str; 5] = ["Đường dẫn", "Kiểu", "Cỡ", "Thuộc tính", "Nội dung"];
    d.title = back(path);
    let command = format!("Get-ChildItem \"{}\" -Recurse | Get-FileHash", back(path));
    if s.st("self") != GOT {
        d.found = s.st("self") != GroupStatus::Missing;
        return d.table("tree", "File và thư mục", command, if d.found { s.st("self") } else { Failed }, &HEAD, vec![]);
    }
    if first(s, "self").s(0) == "file" {
        d.moved = Some(format!("file:{path}"));
    }
    let base = path.trim_end_matches('/');
    let (mut rows, mut shut, mut more, mut unread) = (vec![], 0, 0.0, 0);
    for l in lines(s.get("tree")) {
        let (kind, name) = (l.s(0), slashes(l.s(5)));
        let (word, what) = match kind {
            "shut" => {
                shut += 1;
                continue;
            }
            "more" => {
                more = l.n(1);
                continue;
            }
            "d" => ("thư mục", String::new()),
            "l" => ("liên kết", format!("tới {}", l.s(6))),
            _ => ("file", if l.s(4).is_empty() { HIDDEN.into() } else { l.s(4).chars().take(10).collect() }),
        };
        unread += (what == HIDDEN) as usize;
        rows.push(
            Row::new([name.clone(), word.into(), if kind == "f" { bytes(l.n(1)) } else { String::new() }, files::marks(l.n(3) as u32), what])
                .link(format!("{}:{base}/{name}", if kind == "d" { "dir" } else { "file" }))
                .weight(if kind == "f" { l.n(1) } else { 0.0 })
                .at(l.t(2))
                .tag(kind),
        );
    }
    rows.truncate(MOST);
    if more > 0.0 {
        d.note(Warn, "tree", format!("Ở đây có quá nhiều file, chỉ so {} mục đầu theo tên. Chọn một thư mục hẹp hơn để so cho đủ.", rows.len()));
    }
    if shut > 0 {
        d.note(Warn, "tree", format!("Không được phép đọc {shut} thư mục bên trong."));
    }
    if unread > 0 {
        d.note(Info, "tree", format!("{unread} file chỉ so được cỡ, vì quá lớn, không được phép đọc, hoặc đọc không kịp."));
    }
    let st = if more > 0.0 || shut > 0 { Partial } else { s.st("tree") };
    d.table("tree", "File và thư mục", command, st, &HEAD, rows);
}
