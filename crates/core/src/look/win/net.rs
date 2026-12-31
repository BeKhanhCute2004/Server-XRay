//! The network: one port, one card, one far machine, and everything together

use super::run::{ends, near, state, web, web_port};
use super::*;
use std::collections::{BTreeMap, BTreeSet};

/// "4" -> "Public"; the sum of all three is every network there is
fn places(bits: u32) -> String {
    let all = [(1, "Domain"), (2, "Private"), (4, "Public")];
    let on: Vec<&str> = all.iter().filter(|x| bits & x.0 != 0).map(|x| x.1).collect();
    if on.len() == 3 {
        "mọi loại mạng".into()
    } else {
        on.join(", ")
    }
}
/// From whom a rule takes calls
fn whom(raw: &str) -> String {
    match raw {
        "" | "*" => "mọi máy".into(),
        "LocalSubnet" => "máy cùng mạng".into(),
        x => x
            .split(',')
            .map(|a| a.trim_end_matches("/255.255.255.255").replace("LocalSubnet", "máy cùng mạng"))
            .take(6)
            .collect::<Vec<_>>()
            .join(", "),
    }
}

/// How the firewall stands for the network the machine is in: on, blocks what no rule allows, blocks everything
#[derive(Clone, Copy, Default)]
struct Wall {
    on: bool,
    closed: bool,
    sealed: bool,
}
/// The networks in use now, and how the firewall stands for all of them
fn wall(raw: &str) -> (u32, Vec<(u32, Wall)>) {
    let mut now = 0;
    let mut all = vec![];
    for l in lines(raw) {
        match l.s(0) {
            "now" => now = l.n(1) as u32,
            "profile" => all.push((l.n(1) as u32, Wall { on: l.yes(2), closed: l.s(3) == "0", sealed: l.yes(l.0.len() - 1) })),
            _ => {}
        }
    }
    (now, all)
}

/// Programs from the store name their rules "@{Microsoft.Windows.Search_1.15.0_neutral?ms-resource://...}".
pub(super) fn called(rule: &str) -> &str {
    rule.strip_prefix("@{").and_then(|x| x.split(['_', '?', '}']).next()).unwrap_or(rule)
}

pub fn port(s: &Secs, arg: &str, d: &mut Detail) {
    let (proto, rest) = arg.split_once(':').unwrap_or(("tcp", arg));
    let (scope, port) = rest.rsplit_once(':').unwrap_or(("public", rest));
    d.title = format!("Port {port}/{proto}");
    let p = Procs::read(s);
    let here = |ip: &str| {
        let is = crate::parse::scope(ip);
        is == scope || scope == "public" && is == "public"
    };
    let mut who: Vec<(u32, &str)> = vec![];
    let mut conns: Vec<Line> = vec![];
    if proto == "tcp" {
        for l in lines(s.good("listen")) {
            if l.s(0) == "2" {
                if here(l.s(1)) {
                    who.push((l.n(5) as u32, l.s(1)));
                }
            } else {
                conns.push(l);
            }
        }
    } else {
        who.extend(lines(s.good("udp")).filter(|l| here(l.s(0))).map(|l| (l.n(2) as u32, l.s(0))));
    }
    let part = if proto == "tcp" { "listen" } else { "udp" };
    if who.is_empty() && s.st(part) == GOT {
        d.found = false;
        return;
    }
    // Web servers let the kernel take the calls, which passes them on by name and path.
    let queues = web(s.good("web"));
    let behind: Vec<_> = queues.iter().filter(|q| proto == "tcp" && q.2.iter().any(|u| web_port(u) == port)).collect();
    let mut pids: Vec<u32> = who.iter().map(|x| x.0).collect();
    pids.sort_unstable();
    pids.dedup();
    let kernel = pids == [4];
    let real: Vec<u32> = if kernel && !behind.is_empty() {
        behind.iter().flat_map(|q| q.1.clone()).collect::<BTreeSet<_>>().into_iter().collect()
    } else {
        pids.clone()
    };
    for pid in &real {
        d.fact("Chương trình đang nghe", p.tell(*pid)).link = Some(format!("pid:{pid}"));
    }
    if kernel && !behind.is_empty() {
        d.fact("Cách nghe", "kernel nhận giùm (HTTP.sys) rồi chuyển vào chương trình, nên netstat ghi là PID 4");
        let mut urls: Vec<Row> = behind
            .iter()
            .flat_map(|q| {
                q.2.iter()
                    .filter(|u| web_port(u) == port)
                    .map(|u| Row::new([u.to_lowercase(), q.0.to_string(), q.1.iter().map(|x| p.tell(*x)).collect::<Vec<_>>().join(", ")]))
            })
            .collect();
        urls.sort_by(|a, b| a.cells.cmp(&b.cells));
        d.table(
            "urls",
            "Địa chỉ web kernel nhận ở port này",
            "netsh http show servicestate",
            s.st("web"),
            &["Địa chỉ", "Hàng chờ", "Chương trình"],
            urls,
        );
    }
    let home = if kernel && behind.is_empty() && matches!(port, "445" | "139") {
        (title("LanmanServer"), "svc:LanmanServer".to_string())
    } else {
        real.first().map(|x| p.home(*x)).unwrap_or_default()
    };
    if !home.0.is_empty() {
        d.fact("Thuộc về", home.0).link = Some(home.1);
    }
    let at: BTreeSet<String> = who.iter().map(|x| ends(x.1, port)).collect();
    d.fact("Địa chỉ", at.into_iter().collect::<Vec<_>>().join(", "));

    // Which rules let somebody in: they have to fit the network, the program and its service.
    let (now, walls) = wall(s.get("fw"));
    let exes: Vec<String> = pids.iter().filter_map(|x| p.get(*x)).map(|x| if x.pid == 4 { "system".into() } else { x.path.to_lowercase() }).collect();
    let services: Vec<String> = pids.iter().filter_map(|x| p.services.get(x)).flatten().map(|x| x.0.to_lowercase()).collect();
    let (mut rules, mut from, mut shut) = (vec![], BTreeSet::new(), false);
    for l in lines(s.good("fw")).filter(|l| l.s(0) == "rule") {
        let (blocks, bits, app, svc) = (l.s(1) == "0", l.n(2) as u32, l.s(5).to_lowercase(), l.s(6).to_lowercase());
        let ours = (app.is_empty() || app == "*" || exes.contains(&app)) && (svc.is_empty() || svc == "*" || services.contains(&svc));
        if !ours {
            continue;
        }
        let active = now == 0 || bits & now != 0;
        if active {
            shut |= blocks && matches!(l.s(4), "" | "*");
            if !blocks {
                from.insert(whom(l.s(4)));
            }
        }
        rules.push(
            Row::new([
                called(l.s(7)).to_string(),
                if blocks { "chặn" } else { "cho vào" }.into(),
                whom(l.s(4)),
                if active { places(bits) } else { format!("{} (máy đang không ở mạng này)", places(bits)) },
            ])
            .tag(if blocks { "drop" } else { "" }),
        );
    }
    rules.sort_by_key(|r| (r.cells[3].contains("không ở"), r.tag != "drop"));
    let guard: Vec<Wall> = walls.iter().filter(|w| now & w.0 != 0).map(|w| w.1).collect();
    if scope != "public" {
        d.fact(
            "Ai vào được",
            if scope == "local" {
                "chỉ chương trình trong máy này".to_string()
            } else {
                format!("máy nào tới được địa chỉ {scope}")
            },
        );
    } else if s.st("fw") == GOT && !guard.is_empty() {
        let text = if guard.iter().any(|w| !w.on) {
            "mọi máy có đường mạng tới server (Windows Firewall đang tắt)".to_string()
        } else if shut || guard.iter().all(|w| w.sealed) || from.is_empty() && guard.iter().all(|w| w.closed) {
            "không ai từ ngoài, Windows Firewall đang chặn".into()
        } else if from.is_empty() || from.contains("mọi máy") {
            "mọi máy có đường mạng tới server, Windows Firewall cho vào".into()
        } else {
            format!("chỉ {}", from.iter().cloned().collect::<Vec<_>>().join(", "))
        };
        d.fact("Ai vào được", text);
        if guard.iter().any(|w| !w.on) {
            d.note(Warn, "fw", "Windows Firewall đang tắt cho loại mạng máy đang dùng, nên port này không được che gì.");
        }
    } else {
        d.fact("Ai vào được", "mọi máy có đường mạng tới server, trừ khi firewall chặn");
    }

    let open = conns.iter().filter(|c| c.s(0) == "5").count();
    if proto == "tcp" {
        d.fact("Đang nối", format!("{open} kết nối"));
    }
    let stuck = conns.iter().filter(|c| c.s(0) == "8").count();
    if stuck > 5 {
        d.note(Warn, "conns", format!("{stuck} kết nối khách đã đóng nhưng chương trình quên đóng (CLOSE_WAIT), để lâu sẽ cạn tài nguyên."));
    }
    let mut by: BTreeMap<&str, (usize, usize)> = BTreeMap::new();
    for c in &conns {
        let e = by.entry(c.s(3).split('%').next().unwrap_or("")).or_default();
        *e = (e.0 + 1, e.1 + (c.s(0) == "5") as usize);
    }
    let mut peers: Vec<Row> = by
        .into_iter()
        .map(|(ip, (n, up))| {
            Row::new([ip.to_string(), n.to_string(), up.to_string()])
                .link(if near(ip) { String::new() } else { format!("peer:{ip}") })
                .weight(n as f64)
        })
        .collect();
    peers.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    let rows = conns
        .iter()
        .take(1000)
        .map(|c| {
            Row::new([ends(c.s(3), c.s(4)), state(c.s(0)).into(), p.tell(c.n(5) as u32)]).at(c.t(6)).link(if near(c.s(3)) {
                String::new()
            } else {
                format!("peer:{}", c.s(3).split('%').next().unwrap_or(""))
            })
        })
        .collect();
    d.table("peers", "Ai đang nối vào", format!("Get-NetTCPConnection -LocalPort {port}"), s.st(part), &["Máy", "Kết nối", "Đang mở"], peers);
    d.table("conns", "Từng kết nối", format!("netstat -ano | findstr :{port}"), s.st(part), &["Từ", "Trạng thái", "Tiến trình"], rows);
    d.table(
        "fw",
        "Luật Windows Firewall cho port này",
        format!("Get-NetFirewallPortFilter | ? LocalPort -eq {port}"),
        s.st("fw"),
        &["Luật", "Làm gì", "Từ đâu", "Loại mạng"],
        rules,
    );
    let t = first(s, "tls");
    if t.0.len() > 4 {
        let short = |x: &str| x.split(", ").find_map(|y| y.strip_prefix("CN=")).unwrap_or(x).to_string();
        d.fact("Chứng chỉ cấp cho", short(t.s(0)));
        d.moment("Chứng chỉ hết hạn", t.t(3));
        let left = t.t(3) - s.now;
        if left < 0 {
            d.note(Crit, "tls", format!("Chứng chỉ đã hết hạn {} trước.", span(-left as f64)));
        } else if left < 30 * 86400 {
            d.note(if left < 14 * 86400 { Crit } else { Warn }, "tls", format!("Chứng chỉ còn {} là hết hạn.", span(left as f64)));
        }
        if matches!(t.s(4), "Ssl3" | "Tls" | "Tls11") {
            d.note(Warn, "tls", format!("Đang dùng {}, bản cũ không còn an toàn.", t.s(4)));
        }
        let text = format!(
            "Cấp cho: {}\nBên cấp: {}\nTừ: {}\nTới: {}\nBản TLS: {}\nDùng cho tên: {}\nDấu vân tay: {}",
            t.s(0),
            t.s(1),
            stamp(t.t(2), s.zone),
            stamp(t.t(3), s.zone),
            t.s(4),
            t.s(5),
            t.s(6)
        );
        d.text("tls", "Chứng chỉ TLS", format!("openssl s_client -connect localhost:{port}"), GOT, "conf", &text);
    }
}

fn routes(s: &Secs, d: &mut Detail) {
    // Ways that lead nowhere but to the card itself say nothing.
    let mut rows: Vec<(f64, Row)> = lines(s.good("routes"))
        .filter(|l| !matches!(l.s(1), "0.0.0.0" | "::"))
        .map(|l| {
            let all = matches!(l.s(0), "0.0.0.0/0" | "::/0");
            (
                l.n(2),
                Row::new([if all { "mọi nơi khác" } else { l.s(0) }, l.s(1), l.s(3), l.s(2)]).link(format!("nic:{}", l.s(3))).tag(if all {
                    "default"
                } else {
                    ""
                }),
            )
        })
        .collect();
    rows.sort_by(|a, b| (a.1.tag != "default").cmp(&(b.1.tag != "default")).then(a.0.total_cmp(&b.0)));
    d.table("routes", "Đường đi", "route print", s.st("routes"), &["Tới", "Qua", "Card", "Ưu tiên"], rows.into_iter().map(|x| x.1).collect());
}
fn neighbours(s: &Secs, d: &mut Detail) {
    let rows = lines(s.good("neigh"))
        .filter(|l| {
            !l.s(1).is_empty()
                && !matches!(l.s(1), "00-00-00-00-00-00" | "FF-FF-FF-FF-FF-FF")
                && !l.s(0).starts_with("224.")
                && !l.s(0).starts_with("239.")
                && !l.s(0).starts_with("ff")
        })
        .map(|l| {
            let (word, sev) = match l.s(2) {
                "0" => ("không trả lời", Warn),
                "5" => ("đang thấy", FINE),
                "6" => ("khai tay", FINE),
                _ => ("lâu chưa hỏi lại", FINE),
            };
            Row::new([l.s(0).to_string(), l.s(1).to_lowercase().replace('-', ":"), word.into()]).link(format!("peer:{}", l.s(0))).sev(sev)
        })
        .collect();
    d.table("neigh", "Máy cùng mạng", "arp -a", s.st("neigh"), &["IP", "MAC", "Trạng thái"], rows);
}

/// Bits per second, as a card states it
fn pace(x: f64) -> String {
    match x {
        x if x <= 0.0 => String::new(),
        x if x >= 1e9 => format!("{} Gbit/s", x / 1e9),
        x => format!("{} Mbit/s", x / 1e6),
    }
}

pub fn nic(s: &Secs, name: &str, d: &mut Detail) {
    d.title = name.into();
    if s.st("one") != GOT {
        d.found = !s.get("one").contains("Không có card");
        return d.table("routes", "Đường đi", "ipconfig /all", s.st("one"), &["Tới", "Qua", "Card", "Ưu tiên"], vec![]);
    }
    let raw = s.good("one");
    let v = values(raw);
    let g = |k: &str| v.get(k).copied().unwrap_or("").trim();
    let all = |k: &str| raw.lines().filter_map(|l| l.split_once('=')).filter(|x| x.0 == k && !x.1.is_empty()).map(|x| x.1).collect::<Vec<_>>();
    d.fact("Trạng thái", if g("state") == "Up" { "đang nối".to_string() } else { format!("không nối ({})", g("state")) }).severity =
        if g("state") == "Up" { FINE } else { Warn };
    d.some("Card", g("about"));
    let own: Vec<&str> = all("addr");
    d.some("Địa chỉ", &own.iter().filter(|a| !a.starts_with("fe80")).copied().collect::<Vec<_>>().join(", "));
    if own.iter().any(|a| a.starts_with("169.254.")) {
        d.note(Warn, "", "Card chỉ có địa chỉ 169.254.x.x, tức là xin DHCP không được.");
    }
    d.some("Cổng ra ngoài", &all("gate").join(", "));
    d.some("Hỏi tên miền ở", &all("dns").iter().filter(|x| !x.starts_with("fec0:")).copied().collect::<Vec<_>>().join(", "));
    d.fact("Lấy địa chỉ bằng", if g("dhcp") == "1" { "DHCP" } else { "khai tay" });
    d.some("MAC", g("mac"));
    d.fact("Tốc độ card", if num(g("speed")) > 0.0 { pace(num(g("speed"))) } else { "không báo".into() });
    if num(g("mtu")) > 0.0 {
        d.fact("MTU", format!("{} byte mỗi gói", g("mtu")));
    }
    let c = first(s, "card");
    if !c.s(0).is_empty() {
        d.fact("Driver", format!("{} {}{}", c.s(0), c.s(1), c.s(2).get(..10).map(|x| format!(", ngày {x}")).unwrap_or_default()));
    }
    if c.n(7) > 0.0 {
        d.fact("VLAN", c.s(7));
    }
    let (a, b) = (first(s, "c1"), first(s, "c2"));
    let dt = (b.n(0) - a.n(0)) / 1e7;
    if b.0.len() > 8 && dt > 0.0 {
        let per = |i: usize| (b.n(i) - a.n(i)).max(0.0) / dt;
        d.fact("Đang nhận", format!("{}/s ({:.0} gói)", bytes(per(1)), per(3)));
        d.fact("Đang gửi", format!("{}/s ({:.0} gói)", bytes(per(2)), per(4)));
        d.fact("Từ lúc bật máy", format!("nhận {}, gửi {}", bytes(b.n(1)), bytes(b.n(2))));
        let (err, drop) = (b.n(5) + b.n(6), b.n(7) + b.n(8));
        d.fact("Gói lỗi, gói bị bỏ", format!("{err} lỗi, {drop} bỏ")).severity = if err > 100.0 { Warn } else { FINE };
        if err > 100.0 {
            d.note(Warn, "", format!("{err} gói bị lỗi. Hay gặp khi dây, cổng switch hoặc driver có vấn đề."));
        }
    }
    let mine: HashSet<&str> = own.iter().map(|a| a.split('/').next().unwrap_or("")).collect();
    let mut by: BTreeMap<&str, (usize, BTreeSet<u32>)> = BTreeMap::new();
    let waits: HashSet<&str> = lines(s.good("listen")).filter(|l| l.s(0) == "2").map(|l| l.s(2)).collect();
    for l in lines(s.good("listen")).filter(|l| l.s(0) == "5" && mine.contains(l.s(1))) {
        let e = by.entry(l.s(3)).or_default();
        e.0 += 1;
        e.1.insert(num(if waits.contains(l.s(2)) { l.s(2) } else { l.s(4) }) as u32);
    }
    let mut peers: Vec<Row> = by
        .into_iter()
        .map(|(ip, (n, ports))| {
            Row::new([ip.to_string(), n.to_string(), ports.iter().take(6).map(u32::to_string).collect::<Vec<_>>().join(", ")])
                .link(format!("peer:{ip}"))
                .weight(n as f64)
        })
        .collect();
    peers.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    d.table("peers", "Máy đang nối qua card này", "netstat -n", s.st("listen"), &["Máy", "Kết nối", "Port"], peers);
    routes(s, d);
    neighbours(s, d);
}

pub fn net(s: &Secs, d: &mut Detail) {
    d.title = "Mạng và firewall".into();
    let cards: Vec<Line> = lines(s.good("addr")).collect();
    let way = lines(s.good("routes")).filter(|l| l.s(0) == "0.0.0.0/0").min_by(|a, b| a.n(2).total_cmp(&b.n(2)));
    match &way {
        Some(w) => d.fact("Cổng ra ngoài", format!("{} qua {}", w.s(1), w.s(3))).link = Some(format!("nic:{}", w.s(3))),
        None if s.st("routes") == GOT => {
            d.note(Warn, "routes", "Server không có đường ra ngoài (default route). Chỉ nói chuyện được với mạng nội bộ.")
        }
        None => {}
    }
    let mut dns: Vec<&str> =
        cards.iter().filter(|c| c.s(1) == "Up").flat_map(|c| c.s(5).split(' ')).filter(|x| !x.is_empty() && !x.starts_with("fec0:")).collect();
    dns.dedup();
    for x in dns.iter().take(4) {
        d.fact("Hỏi tên miền ở", *x).link = (!near(x)).then(|| format!("peer:{x}"));
    }
    if dns.is_empty() && s.st("addr") == GOT {
        d.note(Warn, "addr", "Không card nào khai máy chủ DNS.");
    }
    let n: Vec<Line> = lines(s.good("name")).collect();
    if let Some(x) = n.get(1) {
        d.some("Tên miền nội bộ", [x.s(0), x.s(1), x.s(2)].into_iter().find(|x| !x.is_empty()).unwrap_or(""));
        if x.s(3) == "1" {
            d.fact("Chuyển tiếp gói", "đang bật");
        }
    }
    for l in lines(s.good("place")) {
        let kind = match l.s(2) {
            "0" => "Public (coi như mạng lạ)",
            "1" => "Private (mạng tin được)",
            _ => "Domain",
        };
        d.fact("Loại mạng", format!("{}: {kind}", l.s(1)));
    }
    let (now, walls) = wall(s.good("fw"));
    let off: Vec<String> = walls.iter().filter(|w| !w.1.on).map(|w| places(w.0)).collect();
    if s.st("fw") == GOT {
        let live = walls.iter().filter(|w| now & w.0 != 0).any(|w| !w.1.on);
        let text = if off.is_empty() {
            "Windows Firewall đang bật".to_string()
        } else if off.len() == walls.len() {
            "đang tắt hẳn".into()
        } else {
            format!("đang tắt cho mạng {}", off.join(", "))
        };
        d.fact("Firewall", text).severity = if live { Warn } else { FINE };
        if live {
            d.note(Warn, "ufw", "Windows Firewall đang tắt cho loại mạng máy đang dùng. Mọi port đang mở đều phơi ra mạng.");
        }
        for w in walls.iter().filter(|w| now & w.0 != 0 && w.1.on && !w.1.closed) {
            d.note(Warn, "ufw", format!("Với mạng {}, Windows Firewall cho vào mọi thứ không có luật cấm.", places(w.0)));
        }
    }
    let proxy: Vec<&str> =
        s.good("proxy").lines().map(str::trim).filter(|l| l.contains("Proxy Server") || l.contains(":8") || l.contains("://")).collect();
    d.some("Proxy của Windows", &proxy.first().map(|l| l.split_once(": ").map_or(*l, |x| x.1).trim().to_string()).unwrap_or_default());
    for l in lines(s.good("count")).filter(|l| l.s(0) == "TCPv4" && l.n(1) > 10_000.0) {
        let pct = l.n(2) / l.n(1) * 100.0;
        d.fact("Phải gửi lại", format!("{pct:.2}% số gói TCP từ lúc bật máy")).severity = if pct > 3.0 { Warn } else { FINE };
        if pct > 3.0 {
            d.note(Warn, "", format!("{pct:.1}% gói TCP phải gửi lại. Đường mạng đang rớt gói hoặc nghẽn."));
        }
    }

    let mut count: BTreeMap<&str, usize> = BTreeMap::new();
    for l in lines(s.good("listen")) {
        *count.entry(l.s(0)).or_default() += 1;
    }
    // Every rule that lets somebody in or keeps somebody out, those for programs from the store last
    let mut rules: Vec<(bool, Row)> = lines(s.good("fw"))
        .filter(|l| l.s(0) == "rule" && l.s(1) == "1")
        .map(|l| {
            let proto = match l.s(4) {
                "6" => "tcp",
                "17" => "udp",
                "1" | "58" => "icmp",
                _ => "",
            };
            let what = match (l.s(5), proto) {
                ("" | "*", "") => "mọi port".to_string(),
                ("" | "*", p) => format!("mọi port {p}"),
                (x, p) => format!("{x}/{p}"),
            };
            let app = l.s(8).rsplit('\\').next().unwrap_or("");
            let own = l.s(10).starts_with('@') || l.s(11).starts_with('@') || !l.s(10).is_empty();
            let bits = l.n(3) as u32;
            let idle = now != 0 && bits & now == 0;
            let place = if idle { format!("{} (đang không dùng)", places(bits)) } else { places(bits) };
            let row = Row::new([
                if matches!(app, "" | "*") { what } else { format!("{what} ({app})") },
                if l.s(2) == "0" { "chặn" } else { "cho vào" }.into(),
                whom(l.s(7)),
                format!("{}, {place}", called(l.s(11))),
            ])
            .tag(if l.s(2) == "0" {
                "drop"
            } else if own || idle {
                "own"
            } else {
                ""
            });
            (l.s(11).starts_with('@'), row)
        })
        .collect();
    rules.sort_by_key(|(store, r)| (["drop", "", "own"].iter().position(|t| *t == r.tag), *store));
    d.table(
        "ufw",
        "Luật Windows Firewall đang bật (chiều vào)",
        "Get-NetFirewallRule -Enabled True -Direction Inbound",
        s.st("fw"),
        &["Tới", "Làm gì", "Từ", "Ghi chú"],
        rules.into_iter().map(|x| x.1).collect(),
    );
    let shares = lines(s.good("shares"))
        .map(|l| {
            let folder = slashes(l.s(1));
            Row::new([l.s(0), l.s(1), l.s(3)])
                .link(if super::path(&folder) { format!("dir:{folder}") } else { String::new() })
                .tag(if l.s(0).ends_with('$') { "own" } else { "share" })
        })
        .collect();
    d.table("shares", "Thư mục đang chia sẻ", "net share", s.st("shares"), &["Tên", "Thư mục", "Ghi chú"], shares);
    let addr = cards
        .iter()
        .map(|c| {
            Row::new([
                c.s(0).to_string(),
                c.s(3).split(' ').filter(|x| !x.starts_with("fe80")).collect::<Vec<_>>().join(", "),
                if c.s(1) == "Up" { "đang nối" } else { "không nối" }.into(),
                c.s(6).into(),
            ])
            .link(format!("nic:{}", c.s(0)))
            .tag(if c.s(1) == "Up" { "up" } else { "down" })
        })
        .collect();
    d.table("addr", "Các card và địa chỉ", "ipconfig /all", s.st("addr"), &["Card", "Địa chỉ", "Trạng thái", "Loại"], addr);
    routes(s, d);
    neighbours(s, d);
    let raw = ["", "", "Listen", "SynSent", "SynReceived", "Established", "FinWait1", "FinWait2", "CloseWait", "Closing", "LastAck", "TimeWait"];
    let mut rows: Vec<Row> = count
        .into_iter()
        .map(|(k, n)| Row::new([state(k).to_string(), n.to_string(), raw.get(num(k) as usize).copied().unwrap_or("").into()]).weight(n as f64))
        .collect();
    rows.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    d.table("states", "Kết nối theo trạng thái", "netstat -an", s.st("listen"), &["Trạng thái", "Số lượng", "Tên gốc"], rows);
    let hosts = s.good("hosts").lines().map(|l| l.split('#').next().unwrap_or("").trim()).filter(|l| !l.is_empty());
    let hosts = hosts.map(|l| l.split_once(char::is_whitespace).unwrap_or((l, ""))).map(|(ip, names)| Row::new([ip, names.trim()])).collect();
    d.table("hosts", "Tên khai tay trong file hosts", "type C:\\Windows\\System32\\drivers\\etc\\hosts", s.st("hosts"), &["IP", "Tên"], hosts);
    let cache = lines(s.good("cache"))
        .filter(|l| !l.s(1).is_empty())
        .map(|l| {
            Row::new([l.s(0), l.s(1)]).link(if l.s(1).parse::<std::net::IpAddr>().is_ok_and(|x| !x.is_loopback()) {
                format!("peer:{}", l.s(1))
            } else {
                String::new()
            })
        })
        .collect();
    d.table("cache", "Tên miền vừa hỏi", "ipconfig /displaydns", s.st("cache"), &["Tên", "Trả lời"], cache);
}

pub fn peer(s: &Secs, ip: &str, d: &mut Detail) {
    let names: Vec<&str> = s.good("cache").lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    let name = Some(s.good("name").trim()).filter(|n| !n.is_empty() && *n != ip).or(names.first().copied()).unwrap_or("");
    d.title = if name.is_empty() { ip.into() } else { name.into() };
    d.some("Tên", name);
    if names.len() > 1 {
        d.fact("Cũng được gọi là", names.iter().filter(|n| **n != name).take(6).copied().collect::<Vec<_>>().join(", "));
    }
    d.fact("IP", ip);
    if let Some(w) = lines(s.good("routes"))
        .filter(|l| holds(l.s(0), ip))
        .min_by_key(|l| (std::cmp::Reverse(l.s(0).split('/').nth(1).and_then(|x| x.parse::<u32>().ok()).unwrap_or(0)), l.n(2) as i64))
    {
        d.fact(
            "Đi qua card",
            format!("{}{}", w.s(3), if matches!(w.s(1), "0.0.0.0" | "::") { ", cùng mạng".into() } else { format!(", cổng {}", w.s(1)) }),
        )
        .link = Some(format!("nic:{}", w.s(3)));
    }
    if let Some(n) = lines(s.good("neigh")).next().filter(|n| !n.s(1).is_empty()) {
        d.some("MAC", &n.s(1).to_lowercase().replace('-', ":"));
        if n.s(2) == "0" {
            d.note(Warn, "", "Máy này cùng mạng nhưng không trả lời khi được hỏi địa chỉ MAC: có thể đã tắt.");
        }
    }
    let p = Procs::read(s);
    let queues = web(s.good("web"));
    let all: Vec<Line> = lines(s.good("listen")).collect();
    let waits: HashSet<&str> = all.iter().filter(|l| l.s(0) == "2").map(|l| l.s(2)).collect();
    let conns: Vec<&Line> = all.iter().filter(|l| l.s(0) != "2").collect();
    d.fact("Đang nối", format!("{} kết nối", conns.iter().filter(|c| c.s(0) == "5").count()));
    let calls = conns.iter().filter(|c| c.s(0) == "3").count();
    if calls > 0 {
        d.note(Crit, "conns", format!("Server đang gọi sang máy này {calls} lần mà chưa được trả lời: máy kia tắt, sai port, hoặc firewall chặn."));
    }
    let who = |c: &Line| match (c.n(5) as u32, queues.iter().find(|q| q.2.iter().any(|u| web_port(u) == c.s(2)))) {
        (4, Some(q)) if !q.1.is_empty() => p.tell(q.1[0]),
        (0, _) => String::new(),
        (x, _) => p.tell(x),
    };
    let way =
        |c: &Line| if waits.contains(c.s(2)) { format!("nó gọi vào port {}", c.s(2)) } else { format!("server gọi sang port {}", c.s(4)) };
    let mut by: BTreeMap<(String, String), usize> = BTreeMap::new();
    for c in &conns {
        *by.entry((way(c), who(c))).or_default() += 1;
    }
    let mut uses: Vec<Row> = by.into_iter().map(|((w, x), n)| Row::new([w, n.to_string(), x]).weight(n as f64)).collect();
    uses.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    d.table("uses", "Dùng để làm gì", format!("netstat -ano | findstr {ip}"), s.st("listen"), &["Hướng", "Kết nối", "Chương trình"], uses);
    let rows = conns
        .iter()
        .take(1000)
        .map(|c| {
            let pid = c.n(5) as u32;
            Row::new([way(c), state(c.s(0)).into(), who(c)])
                .at(c.t(6))
                .link(if pid > 0 { format!("pid:{pid}") } else { String::new() })
                .sev(if c.s(0) == "3" { Crit } else { FINE })
        })
        .collect();
    d.table(
        "conns",
        "Từng kết nối",
        format!("Get-NetTCPConnection -RemoteAddress {ip}"),
        s.st("listen"),
        &["Hướng", "Trạng thái", "Tiến trình"],
        rows,
    );
    let host = s.get("who").lines().nth(3).unwrap_or("");
    let (mut good, mut bad) = (0, 0);
    let mut came: Vec<Row> = lines(s.good("came"))
        .map(|l| {
            let ok = l.s(1) == "ok";
            *(if ok { &mut good } else { &mut bad }) += 1;
            let how = match l.s(2) {
                "2" | "11" => "tại máy",
                "3" => "qua mạng (chia sẻ file, WinRM, SQL...)",
                "4" | "5" => "service hoặc lịch chạy",
                "7" => "mở khóa màn hình",
                "8" => "qua mạng, gửi thẳng mật khẩu",
                "10" => "Remote Desktop",
                x => x,
            };
            Row::new([person(l.s(3), host), how.into(), if ok { "vào được" } else { "bị từ chối" }.into()]).at(l.t(0)).sev(if ok {
                FINE
            } else {
                Warn
            })
        })
        .collect();
    let ssh: Vec<Line> = lines(s.good("ssh")).collect();
    for l in &ssh {
        let w: Vec<&str> = l.s(1).split(' ').collect();
        if l.s(1).starts_with("Accepted ") {
            good += 1;
            came.push(Row::new([w.get(3).copied().unwrap_or(""), "SSH", "vào được"]).at(l.t(0)));
        } else if l.s(1).starts_with("Failed ") {
            bad += 1;
            came.push(
                Row::new([
                    l.s(1).split_once(" for ").map_or("", |x| x.1.trim_start_matches("invalid user ")).split(' ').next().unwrap_or(""),
                    "SSH",
                    "bị từ chối",
                ])
                .at(l.t(0))
                .sev(Warn),
            );
        }
    }
    came.sort_by_key(|r| std::cmp::Reverse(r.at));
    if good + bad > 0 {
        d.fact("Đăng nhập từ máy này (30 ngày)", format!("{good} lần vào được, {bad} lần bị từ chối"));
    }
    if bad >= 5 && good == 0 {
        d.note(Warn, "logins", format!("Máy này thử đăng nhập {bad} lần mà không lần nào vào được. Giống đang dò mật khẩu."));
    }
    for l in lines(s.good("smb")) {
        d.fact("Đang vào thư mục chia sẻ", format!("bằng {}, mở {} file, đã {}", l.s(0), l.s(1), span(l.n(2))));
    }
    d.table(
        "logins",
        "Phiên đăng nhập (30 ngày)",
        format!("Get-WinEvent Security | ? Message -match '{ip}'"),
        s.st("came"),
        &["User", "Cách vào", "Kết quả"],
        came,
    );
}

/// Whether an address lies in a network such as "10.1.0.0/20"
fn holds(net: &str, ip: &str) -> bool {
    use std::net::IpAddr::{self, V4, V6};
    let Some((base, bits)) = net.split_once('/').and_then(|(b, n)| Some((b.parse::<IpAddr>().ok()?, n.parse::<u32>().ok()?))) else { return false };
    match (base, ip.parse()) {
        (V4(a), Ok(V4(b))) => bits == 0 || bits <= 32 && (u32::from(a) ^ u32::from(b)) >> (32 - bits) == 0,
        (V6(a), Ok(V6(b))) => bits == 0 || bits <= 128 && (u128::from(a) ^ u128::from(b)) >> (128 - bits) == 0,
        _ => false,
    }
}
