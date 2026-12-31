use super::*;
use crate::kube;
use crate::parse::{pids, scope, socket, split_addr, Socket};
use std::collections::BTreeMap;

const DB_PORTS: [(&str, &str); 8] = [
    ("3306", "MySQL"),
    ("5432", "PostgreSQL"),
    ("6379", "Redis"),
    ("27017", "MongoDB"),
    ("9200", "Elasticsearch"),
    ("11211", "Memcached"),
    ("2375", "Docker API"),
    ("1433", "SQL Server"),
];

struct Conn {
    state: String,
    here: (String, String),
    there: (String, String),
    who: Option<(String, u32)>,
    rtt: f64,
    /// Packets sent again, and bytes received and sent. Not every kernel tells.
    lost: Option<f64>,
    data: Option<(f64, f64)>,
}

fn is_self(a: &str) -> bool {
    a.starts_with("127.") || a == "::1"
}

/// `ss -tanpi`: one line per connection, followed by an indented line of counters.
fn conns(raw: &str) -> Vec<Conn> {
    let mut out: Vec<Conn> = Vec::new();
    for l in raw.lines() {
        if l.starts_with(char::is_whitespace) {
            let Some(c) = out.last_mut() else { continue };
            c.lost.get_or_insert(0.0);
            for t in l.split_whitespace() {
                match t.split_once(':') {
                    Some(("rtt", v)) => c.rtt = num(v.split('/').next().unwrap_or("")),
                    Some(("retrans", v)) => c.lost = Some(num(v.rsplit('/').next().unwrap_or(""))),
                    Some(("bytes_sent" | "bytes_acked", v)) => {
                        let data = c.data.get_or_insert_default();
                        data.1 = data.1.max(num(v));
                    }
                    Some(("bytes_received", v)) => c.data.get_or_insert_default().0 = num(v),
                    // A kernel that counts these counts bytes too, and ss leaves out what is zero.
                    Some(("segs_in" | "segs_out", _)) => _ = c.data.get_or_insert_default(),
                    _ => {}
                }
            }
            continue;
        }
        let Some(x) = socket(l) else { continue };
        let (Some(here), Some(there)) = (split_addr(x.here), split_addr(x.there)) else { continue };
        let who = l.split_once("users:((\"").and_then(|x| Some((x.1.split('"').next()?.to_string(), *pids(l).first()?)));
        out.push(Conn { state: x.state.into(), here, there, who, rtt: 0.0, lost: None, data: None });
    }
    out
}

/// What the server has counted itself, by state.
fn totals(raw: &str) -> BTreeMap<String, usize> {
    raw.lines().filter_map(|l| l.strip_prefix("total ")?.split_once(' ')).filter_map(|(k, n)| Some((k.to_string(), n.parse().ok()?))).collect()
}

/// How many connections there are in each state. When there were too many to send, the server has counted them all, whatever address they use.
fn states(raw: &str, all: &[Conn], live: &[&Conn], d: &mut Detail) -> BTreeMap<String, usize> {
    let mut sum = totals(raw);
    let n = sum.values().fold(0usize, |a, n| a.saturating_add(*n));
    if n > all.len() {
        d.note(
            Info,
            "conns",
            format!("Có tới {n} kết nối. Đã đếm đủ theo trạng thái, còn từng máy và từng kết nối thì chỉ hiện {} cái đầu.", all.len()),
        );
    } else {
        sum.clear();
        for c in live {
            *sum.entry(c.state.clone()).or_default() += 1;
        }
    }
    sum.remove("LISTEN");
    sum
}

fn ms(x: f64) -> String {
    if x <= 0.0 {
        String::new()
    } else if x < 10.0 {
        format!("{x:.1} ms")
    } else {
        format!("{x:.0} ms")
    }
}

/// How many are open right now. Nobody could look, or did not see all of it: then no number is given as if it were the whole truth.
fn open_now(s: &Secs, n: usize) -> String {
    match s.st("conns") {
        GOT => format!("{n} kết nối"),
        _ if n > 0 => format!("ít nhất {n} kết nối"),
        _ => "chưa đọc được".into(),
    }
}

/// Bytes received and sent, packets sent again: together, or nothing where the server does not tell.
fn traffic<'a>(all: impl Iterator<Item = &'a Conn> + Clone) -> [String; 3] {
    let data = all.clone().filter_map(|c| c.data).reduce(|a, b| (a.0 + b.0, a.1 + b.1));
    let lost = all.filter_map(|c| c.lost).reduce(|a, b| a + b);
    [data.map(|x| bytes(x.0)), data.map(|x| bytes(x.1)), lost.map(|x| (x as u64).to_string())].map(Option::unwrap_or_default)
}

fn states_table(s: &Secs, d: &mut Detail, command: &str, count: BTreeMap<String, usize>) {
    let mut rows: Vec<Row> =
        count.into_iter().map(|(k, n)| Row::new([run::sock_state(&k).to_string(), n.to_string(), k.clone()]).weight(n as f64).tag(&k)).collect();
    rows.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    d.table("states", "Kết nối theo trạng thái", s.ss(command), s.st("conns"), &["Trạng thái", "Số lượng", "Tên gốc"], rows);
}

/// Pairs of "Name: a b c" / "Name: 1 2 3" lines, as in /proc/net/snmp.
fn counters(raw: &str) -> HashMap<String, f64> {
    let l: Vec<&str> = raw.lines().filter(|l| l.contains(": ")).collect();
    let mut out = HashMap::new();
    for w in l.windows(2) {
        let ((a, k), (b, v)) = (w[0].split_once(": ").unwrap(), w[1].split_once(": ").unwrap());
        if a == b && k.starts_with(|c: char| c.is_ascii_alphabetic()) {
            for (k, v) in k.split(' ').zip(v.split(' ')) {
                out.insert(format!("{a}.{k}"), num(v));
            }
        }
    }
    out
}

/// Firewall rules that speak about this port, each under the chain it belongs to.
fn rules_for(raw: &str, port: &str) -> Vec<Row> {
    let want = num(port);
    let mut chain = "";
    let mut out = Vec::new();
    for l in raw.lines().map(str::trim) {
        if let Some(c) = l.strip_prefix("chain ") {
            chain = c.trim_end_matches([' ', '{']);
        }
        let l = l.strip_prefix("-A ").inspect(|x| chain = x.split(' ').next().unwrap_or("")).unwrap_or(l);
        let hit = ["dport ", "dports "].iter().filter_map(|k| l.split_once(k)).any(|(_, v)| {
            let v = v.strip_prefix('{').map(|v| v.split('}').next().unwrap_or("")).unwrap_or_else(|| v.split(' ').next().unwrap_or(""));
            v.split(',').map(str::trim).any(|p| match p.split_once(['-', ':']) {
                Some((a, b)) => num(a) <= want && want <= num(b) && num(b) > 0.0,
                None => p == port,
            })
        });
        if hit {
            let has = |w: &[&str]| l.split(' ').any(|x| w.contains(&x));
            let (what, tag) = if has(&["accept", "ACCEPT"]) {
                ("cho qua", "accept")
            } else if has(&["drop", "DROP", "reject", "REJECT"]) {
                ("chặn", "drop")
            } else if has(&["dnat", "DNAT"]) {
                ("chuyển tiếp", "dnat")
            } else {
                ("khác", "")
            };
            out.push(
                Row::new([
                    l.split(" counter ").next().unwrap_or(l).to_string()
                        + l.split_once(" counter ")
                            .map(|x| x.1.splitn(5, ' ').nth(4).unwrap_or(""))
                            .map(|x| format!(" {x}"))
                            .unwrap_or_default()
                            .as_str(),
                    what.into(),
                    chain.into(),
                ])
                .tag(tag),
            );
        }
    }
    out
}

/// Those who get what the kernel hands on. Whoever has the address is found out later, from the last scan.
fn behind(d: &mut Detail, to: &[String], command: &str) {
    let rows = to
        .iter()
        .map(|x| {
            let ip = split_addr(x).map(|a| a.0).unwrap_or_default();
            // Whose it is, the scan knows: see `name_containers`.
            Row::new([x.clone(), String::new()]).link(format!("ctr:@{ip}"))
        })
        .collect();
    d.table("behind", "Ai nhận ở phía sau", command.to_string(), GOT, &["Địa chỉ", "Là ai"], rows);
}

/// A port without any program listening on it, because the kernel hands whatever arrives there on to a container.
fn handed_on(s: &Secs, (proto, port, want): (&str, &str, &str), d: &mut Detail) -> bool {
    let ways: Vec<(&str, kube::Way)> = s.get("ways").lines().filter_map(kube::way).filter(|(_, w)| w.port == port && w.proto == proto).collect();
    let way = ways.iter().find(|(k, _)| matches!(*k, "n" | "h")).or(ways.iter().find(|(k, w)| *k == "x" && w.ip.is_empty()));
    // What kube-proxy wrote is how the port works, not somebody's decision about who may come in.
    let rules: Vec<Row> = rules_for(s.get("fw"), port).into_iter().filter(|r| !r.cells[2].starts_with("KUBE-")).collect();
    let mut to: Vec<String> = match way {
        Some((_, w)) => w.to.clone(),
        // Docker writes "-j DNAT --to-destination 172.17.0.2:80", and nft "dnat to 172.17.0.2:80".
        None => rules
            .iter()
            .filter(|r| r.tag == "dnat" && r.cells[0].contains(proto))
            .filter_map(|r| {
                let after = ["--to-destination ", "dnat to ", "dnat ip to "].iter().find_map(|k| r.cells[0].split_once(k))?.1;
                Some(after.split(' ').next()?.to_string()).filter(|x| split_addr(x).is_some())
            })
            .collect(),
    };
    to.dedup();
    if way.is_none() && to.is_empty() {
        return false;
    }
    match way {
        Some(("h", _)) => {
            d.fact("Của ai", "một pod giữ riêng port này trên node (hostPort)");
        }
        Some((_, w)) => {
            d.fact("Của Service", w.name.clone()).link = Some("kube".into());
            d.fact("Mở ở đâu", "mọi node của cụm, dù pod nằm ở node nào (NodePort)");
        }
        None => {
            d.fact("Của ai", "một container, port được mở bằng luật của kernel");
        }
    }
    d.fact(
        "Ai vào được",
        match want {
            "public" => "mọi máy có đường mạng tới server, trừ khi firewall chặn",
            "local" => "chỉ chương trình trên chính server này",
            _ => "máy đi được tới địa chỉ này",
        },
    );
    if to.is_empty() {
        d.note(Crit, "behind", "Phía sau không có pod nào sẵn sàng, nên ai gọi vào port này cũng bị từ chối.");
    } else {
        d.fact("Phía sau có", format!("{} {}", to.len(), if way.is_some() { "pod" } else { "container" }));
        d.note(Info, "", "Không chương trình nào nghe ở port này: kernel chuyển thẳng gói tin vào container, nên ss và netstat không thấy nó.");
    }
    let tool = if way.is_some() {
        format!("iptables-save -t nat | grep -E 'dport {port}|KUBE-SEP'")
    } else {
        format!("iptables-save -t nat | grep 'dport {port}'")
    };
    behind(d, &to, &tool);

    // The kernel remembers every connection that it hands on: who came, and who got it.
    let mut by: BTreeMap<String, (usize, usize)> = BTreeMap::new();
    let mut open = 0;
    for l in s.get("track").lines().filter(|l| l.split_whitespace().any(|w| w == proto)) {
        let first = |k: &str| l.split_whitespace().find_map(|w| w.strip_prefix(k)).unwrap_or("");
        if first("dport=") != port {
            continue;
        }
        let up = l.contains(" ESTABLISHED ") || proto == "udp";
        let e = by.entry(first("src=").to_string()).or_default();
        *e = (e.0 + 1, e.1 + usize::from(up));
        open += usize::from(up);
    }
    let known = s.root && !s.get("track").is_empty();
    if known {
        d.fact("Đang nối", format!("{open} kết nối"));
    }
    let mut peers: Vec<Row> = by
        .into_iter()
        .map(|(ip, (n, up))| {
            Row::new([ip.clone(), n.to_string(), up.to_string()])
                .link(if is_self(&ip) { String::new() } else { format!("peer:{ip}") })
                .weight(n as f64)
        })
        .collect();
    peers.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    let status = if known || !peers.is_empty() {
        GOT
    } else if s.root {
        GroupStatus::Missing
    } else {
        Denied
    };
    d.table("peers", "Ai đang nối vào", format!("grep dport={port} /proc/net/nf_conntrack"), status, &["Máy", "Kết nối", "Đang mở"], peers);
    d.table("fw", "Luật firewall nhắc tới port này", format!("iptables-save | grep {port}"), s.st("fw"), &["Luật", "Làm gì", "Chuỗi"], rules);
    true
}

pub fn port(s: &Secs, arg: &str, d: &mut Detail) {
    let mut a = arg.splitn(2, ':');
    let proto = a.next().unwrap_or("tcp");
    let (want, port) = a.next().and_then(|x| x.rsplit_once(':')).unwrap_or(("", ""));
    d.title = format!("Port {port}");
    let listen: Vec<(&str, Socket, String)> = s
        .get("listen")
        .lines()
        .filter_map(|l| {
            let x = socket(l).filter(|x| matches!(x.state, "LISTEN" | "UNCONN"))?;
            let ip = split_addr(x.here)?.0;
            Some((l, x, ip))
        })
        .collect();
    let mine: Vec<_> = listen.iter().filter(|x| scope(&x.2) == want).collect();
    let mine = if mine.is_empty() { listen.iter().collect() } else { mine };
    if mine.is_empty() {
        if handed_on(s, (proto, port, want), d) {
            return;
        }
        d.found = s.st("listen") != GOT;
        if d.found {
            d.table("peers", "Ai đang nối vào", s.ss("ss -tnp"), s.st("listen"), &["Máy"], vec![]);
        }
        return;
    }
    let mut seen = Vec::new();
    for (l, ..) in &mine {
        if let Some(name) = l.split_once("users:((\"").and_then(|x| x.1.split('"').next()) {
            if !seen.contains(&name) {
                seen.push(name);
                let mut p = pids(l);
                p.sort();
                if let Some(first) = p.first() {
                    d.fact(
                        "Chương trình đang nghe",
                        format!("{name} ({first}{})", if p.len() > 1 { format!(" và {} tiến trình nữa", p.len() - 1) } else { String::new() }),
                    )
                    .link = Some(format!("pid:{first}"));
                }
            }
        }
        if let Some((name, link)) = l.split_once("cgroup:").and_then(|x| run::home(x.1.split(' ').next()?)) {
            if !d.facts.iter().any(|f| f.link.as_ref() == Some(&link)) {
                d.fact("Thuộc về", name).link = Some(link);
            }
        }
    }
    if seen.is_empty() && !s.root {
        d.fact("Chương trình đang nghe", "không đủ quyền để xem");
    }
    d.fact("Địa chỉ", mine.iter().map(|x| x.1.here).collect::<Vec<_>>().join(", "));
    let public = mine.iter().any(|x| scope(&x.2) == "public");
    d.fact(
        "Ai vào được",
        if public {
            "mọi máy có đường mạng tới server, trừ khi firewall chặn"
        } else if mine.iter().all(|x| is_self(&x.2)) {
            "chỉ chương trình trên chính server này"
        } else {
            "máy đi được tới địa chỉ này"
        },
    );
    if let Some(n) = DB_PORTS.iter().find(|x| x.0 == port && public) {
        d.note(Warn, "fw", format!("{} đang nghe ở mọi địa chỉ. Nên giới hạn về 127.0.0.1 hoặc chặn bằng firewall.", n.1));
    }

    let raw = s.get("conns");
    let all = conns(raw);
    let live: Vec<&Conn> = all.iter().filter(|c| c.state != "LISTEN" && (scope(&c.here.0) == want || want == "public" || public)).collect();
    let states = states(raw, &all, &live, d);
    if proto == "tcp" {
        let (q, max) = mine.iter().fold((0.0f64, 0.0f64), |m, x| (m.0.max(x.1.queue.0), m.1.max(x.1.queue.1)));
        // Only ss knows how long the queue may get.
        let most = if max > 0.0 { format!(", tối đa {max}") } else { String::new() };
        d.fact("Hàng chờ kết nối mới", format!("{q} đang chờ{most}")).severity = if max > 0.0 && q >= max * 0.8 { Crit } else { FINE };
        if max > 0.0 && q >= max * 0.8 {
            d.note(Crit, "", format!("Hàng chờ gần đầy ({q}/{max}): chương trình nhận kết nối không kịp, khách mới sẽ bị rớt."));
        }
        let count = |state: &str| states.get(state).copied().unwrap_or(0);
        d.fact("Đang nối", open_now(s, count("ESTAB")));
        let stuck = count("CLOSE-WAIT");
        if stuck >= 20 {
            d.note(Warn, "conns", format!("{stuck} kết nối ở CLOSE-WAIT: khách đã đóng nhưng chương trình quên đóng, để lâu sẽ hết file mở."));
        }
        let half = count("SYN-RECV");
        if half >= 50 {
            d.note(Warn, "states", format!("{half} kết nối bắt tay dở dang. Có thể đang bị SYN flood hoặc mạng rớt gói chiều về."));
        }
        let k = counters(s.get("limits"));
        let over = k.get("TcpExt.ListenOverflows").copied().unwrap_or(0.0);
        if over > 0.0 {
            d.note(Info, "", format!("Từ lúc bật máy, {over} lần kết nối bị bỏ vì hàng chờ đầy (tính chung mọi port)."));
        }
    }
    let mut by: BTreeMap<&str, Vec<&Conn>> = BTreeMap::new();
    for c in &live {
        by.entry(&c.there.0).or_default().push(c);
    }
    let mut peers: Vec<Row> = by
        .into_iter()
        .map(|(ip, x)| {
            let open = x.iter().filter(|c| c.state == "ESTAB").count();
            let [got, sent, lost] = traffic(x.iter().copied());
            Row::new([ip.to_string(), x.len().to_string(), open.to_string(), ms(x.iter().fold(0.0, |m, c| c.rtt.max(m))), got, sent, lost])
                .link(if is_self(ip) { String::new() } else { format!("peer:{ip}") })
                .weight(x.len() as f64)
                .tag(if is_self(ip) { "self" } else { "peer" })
        })
        .collect();
    peers.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    if proto == "tcp" {
        d.table(
            "peers",
            "Ai đang nối vào",
            s.ss(format!("ss -tn sport = :{port}")),
            s.st("conns"),
            &["Máy", "Kết nối", "Đang mở", "Trễ cao nhất", "Nhận", "Gửi", "Gửi lại"],
            peers,
        );
        states_table(s, d, &format!("ss -tan sport = :{port}"), states);
        d.table(
            "conns",
            "Từng kết nối",
            s.ss(format!("ss -tnpi sport = :{port}")),
            s.st("conns"),
            &["Từ", "Trạng thái", "Trễ", "Nhận", "Gửi", "Gửi lại", "Tiến trình"],
            live.iter().take(1000).map(|c| conn_row(c, true)).collect(),
        );
    }
    let fw = s.st("fw");
    let rules = rules_for(s.get("fw"), port);
    d.table("fw", "Luật firewall nhắc tới port này", format!("nft list ruleset | grep {port}"), fw, &["Luật", "Làm gì", "Chuỗi"], rules);

    let tls = s.get("tls");
    let t = |k: &str| tls.lines().find_map(|l| l.strip_prefix(k)).unwrap_or("").trim();
    if let Some(end) = gmt(t("notAfter=")) {
        let left = (end - s.now) as f64 / 86400.0;
        d.some("Chứng chỉ cấp cho", t("subject=").trim_start_matches("CN = "));
        d.moment("Chứng chỉ hết hạn", end);
        let line = if left < 0.0 {
            format!("Chứng chỉ đã hết hạn {} trước.", span(-left * 86400.0))
        } else {
            format!("Chứng chỉ còn {:.0} ngày là hết hạn.", left.floor())
        };
        if left < 30.0 {
            d.facts.last_mut().unwrap().severity = if left < 7.0 { Crit } else { Warn };
            d.note(if left < 7.0 { Crit } else { Warn }, "tls", line);
        }
        if t("subject=") == t("issuer=") {
            d.note(Info, "tls", "Chứng chỉ tự ký: trình duyệt của khách sẽ báo không an toàn, trừ khi có máy đứng trước.");
        }
        d.text("tls", "Chứng chỉ TLS", format!("openssl s_client -connect localhost:{port} | openssl x509 -noout -text"), GOT, "conf", tls);
    }
}

fn conn_row(c: &Conn, by_peer: bool) -> Row {
    let first = if by_peer {
        format!("{}:{}", c.there.0, c.there.1)
    } else if num(&c.here.1) < num(&c.there.1) {
        format!("gọi vào port {}", c.here.1)
    } else {
        format!("gọi ra port {}", c.there.1)
    };
    let link = match &c.who {
        Some((_, p)) => format!("pid:{p}"),
        None => String::new(),
    };
    let sev = if c.state == "SYN-SENT" || c.lost.is_some_and(|n| n > 20.0) { Warn } else { FINE };
    let [got, sent, lost] = traffic(std::iter::once(c));
    Row::new([
        first,
        run::sock_state(&c.state).to_string(),
        ms(c.rtt),
        got,
        sent,
        lost,
        c.who.as_ref().map(|w| format!("{} ({})", w.0, w.1)).unwrap_or_default(),
    ])
    .link(link)
    .weight(c.data.map_or(0.0, |x| x.0 + x.1))
    .sev(sev)
    .tag(&c.state)
}

struct Rate {
    rx: f64,
    tx: f64,
    rx_pkt: f64,
    tx_pkt: f64,
    total: [f64; 16],
}

/// Two copies of one line of /proc/net/dev, each followed by /proc/uptime.
fn rate(raw: &str) -> Option<Rate> {
    let l: Vec<&str> = raw.lines().filter(|l| !l.is_empty()).collect();
    let row = |l: &str| -> Option<[f64; 16]> {
        let v: Vec<f64> = l.rsplit_once(':')?.1.split_whitespace().map(num).collect();
        v.try_into().ok()
    };
    let (a, b) = (row(l.first()?)?, row(l.get(2)?)?);
    let t = |i: usize| l.get(i).map(|x| num(x.split(' ').next().unwrap_or(""))).unwrap_or(0.0);
    let dt = (t(3) - t(1)).max(0.01);
    Some(Rate { rx: (b[0] - a[0]) / dt, tx: (b[8] - a[8]) / dt, rx_pkt: (b[1] - a[1]) / dt, tx_pkt: (b[9] - a[9]) / dt, total: b })
}

fn neighbours(raw: &str) -> Vec<Row> {
    raw.lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.split_whitespace().collect();
            let mac = f.iter().position(|x| *x == "lladdr").and_then(|i| f.get(i + 1)).copied().unwrap_or("");
            let st = *f.last()?;
            f[0].contains(['.', ':']).then(|| {
                Row::new([
                    f[0].to_string(),
                    mac.to_string(),
                    match st {
                        "REACHABLE" => "vừa trả lời",
                        "STALE" | "DELAY" | "PROBE" => "lâu rồi chưa hỏi lại",
                        "FAILED" | "INCOMPLETE" => "không trả lời",
                        "PERMANENT" => "đặt cố định",
                        x => x,
                    }
                    .to_string(),
                ])
                .link(format!("peer:{}", f[0]))
                .sev(if st == "FAILED" || st == "INCOMPLETE" { Warn } else { FINE })
                .tag(st)
            })
        })
        .collect()
}

pub(super) fn routes(raw: &str, dev: Option<&str>) -> Vec<Row> {
    raw.lines()
        .filter(|l| !l.contains(" table local") && !l.starts_with("multicast") && !l.starts_with("fe80::") && !l.trim().is_empty())
        .map(|l| {
            let f: Vec<&str> = l.split_whitespace().collect();
            let after = |k: &str| f.iter().position(|x| *x == k).and_then(|i| f.get(i + 1)).copied().unwrap_or("");
            let via = after("via");
            Row {
                link: (!via.is_empty()).then(|| format!("peer:{via}")),
                ..Row::new([
                    if f[0] == "default" { "mọi nơi khác".to_string() } else { f[0].to_string() },
                    if via.is_empty() { "trực tiếp".into() } else { via.to_string() },
                    dev.unwrap_or(after("dev")).to_string(),
                    after("table").to_string(),
                ])
                .tag(if f[0] == "default" { "default" } else { "" })
            }
        })
        .collect()
}

pub fn nic(s: &Secs, name: &str, d: &mut Detail) {
    let sys: HashMap<&str, &str> = s.get("sys").lines().filter_map(|l| l.split_once('=')).collect();
    let g = |k: &str| sys.get(k).copied().unwrap_or("");
    if g("mtu").is_empty() {
        d.found = false;
        return;
    }
    let state = g("operstate");
    d.fact(
        "Trạng thái",
        match state {
            "up" => "đang nối",
            "down" => "không có dây hoặc bị tắt",
            "unknown" => "đang dùng",
            x => x,
        },
    )
    .severity = if state == "down" { Warn } else { FINE };
    let ips: Vec<&str> = s.get("addr").lines().filter_map(|l| l.split_whitespace().nth(3)).collect();
    d.some("Địa chỉ", &ips.iter().filter(|a| !a.starts_with("fe80")).copied().collect::<Vec<_>>().join(", "));
    d.some("MAC", g("address"));
    let speed = num(g("speed"));
    if speed > 0.0 {
        d.fact("Tốc độ card", if speed >= 1000.0 { format!("{} Gbit/s", speed / 1000.0) } else { format!("{speed} Mbit/s") });
    } else {
        d.fact("Tốc độ card", "không báo, thường gặp ở card ảo");
    }
    d.fact("MTU", format!("{} byte mỗi gói", g("mtu")));
    d.some("Driver", g("driver"));
    if let Some(r) = rate(s.get("rate")) {
        d.fact("Đang nhận", format!("{}/s ({:.0} gói)", bytes(r.rx), r.rx_pkt));
        d.fact("Đang gửi", format!("{}/s ({:.0} gói)", bytes(r.tx), r.tx_pkt));
        d.fact("Từ lúc bật máy", format!("nhận {}, gửi {}", bytes(r.total[0]), bytes(r.total[8])));
        let (err, drop) = (r.total[2] + r.total[10], r.total[3] + r.total[11]);
        d.fact("Gói lỗi, gói bị bỏ", format!("{err} lỗi, {drop} bỏ")).severity = if err > 0.0 { Warn } else { FINE };
        if err > 0.0 {
            d.note(Warn, "raw", format!("{err} gói bị lỗi. Hay gặp khi dây, cổng switch hoặc driver có vấn đề."));
        }
        if drop > (r.total[1] + r.total[9]) * 0.001 && drop > 100.0 {
            d.note(Warn, "raw", format!("{drop} gói bị bỏ, trên 0,1% tổng số gói."));
        }
        if speed > 0.0 && r.rx.max(r.tx) * 8.0 > speed * 1e6 * 0.8 {
            d.note(Crit, "", "Card mạng đang chạy trên 80% tốc độ tối đa.");
        }
    }
    let flips = num(g("carrier_changes"));
    if flips > 10.0 {
        d.note(Warn, "", format!("Đường nối đã chập chờn {flips} lần từ lúc bật máy."));
    }
    if g("duplex") == "half" {
        d.note(Warn, "", "Card đang chạy half duplex: thường do cấu hình lệch với switch, làm mạng rất chậm.");
    }
    let mine: Vec<&str> = ips.iter().map(|a| a.split('/').next().unwrap_or("")).collect();
    let mut by: BTreeMap<String, (usize, std::collections::BTreeSet<String>)> = BTreeMap::new();
    for x in s.good("conns").lines().filter_map(socket).filter(|x| matches!(x.state, "" | "ESTAB")) {
        if let (Some((a, p)), Some((b, q))) = (split_addr(x.here), split_addr(x.there)) {
            if mine.contains(&a.as_str()) && !mine.contains(&b.as_str()) {
                let e = by.entry(b).or_default();
                e.0 += 1;
                e.1.insert(if num(&p) < num(&q) { format!("vào {p}") } else { format!("ra {q}") });
            }
        }
    }
    let mut rows: Vec<Row> = by
        .into_iter()
        .map(|(ip, (n, p))| {
            Row::new([ip.clone(), n.to_string(), p.into_iter().take(6).collect::<Vec<_>>().join(", ")]).link(format!("peer:{ip}")).weight(n as f64)
        })
        .collect();
    rows.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    // Which of them use this card is only known by its addresses.
    let st = if s.st("addr") == GOT { s.st("conns") } else { s.st("addr") };
    d.table("peers", "Máy đang nối qua card này", s.ss("ss -tn"), st, &["Máy", "Kết nối", "Port"], rows);
    d.table(
        "routes",
        "Đường đi",
        format!("ip route show dev {name}"),
        s.st("route"),
        &["Tới", "Qua", "Card", "Bảng"],
        routes(s.good("route"), Some(name)),
    );
    d.table("neigh", "Máy cùng mạng", format!("ip neigh show dev {name}"), s.st("neigh"), &["IP", "MAC", "Trạng thái"], neighbours(s.good("neigh")));
    d.text("raw", "Bộ đếm của card", format!("ip -s -d link show {name}"), s.st("link"), "conf", s.get("link"));
}

pub fn net(s: &Secs, d: &mut Detail) {
    d.title = "Mạng của server".into();
    let gw = routes(s.good("route"), None);
    for r in gw.iter().filter(|r| r.tag == "default").take(3) {
        d.fact("Cổng ra ngoài", format!("{} qua {}", r.cells[1], r.cells[2])).link = r.link.clone();
    }
    if !gw.iter().any(|r| r.tag == "default") && s.st("route") == GOT {
        d.note(Warn, "routes", "Server không có đường ra ngoài (default route). Chỉ nói chuyện được với mạng nội bộ.");
    }
    let dns: Vec<&str> = s.get("dns").lines().filter_map(|l| l.strip_prefix("nameserver ")).map(str::trim).collect();
    for x in &dns {
        d.fact("Hỏi tên miền ở", *x).link = (!is_self(x) && !x.contains('%')).then(|| format!("peer:{x}"));
    }
    if dns.iter().any(|x| x.starts_with("127.")) {
        let real: Vec<&str> = s
            .good("resolved")
            .lines()
            .filter_map(|l| l.split_once("): ").or(l.split_once("Global: ")))
            .map(|x| x.1.trim())
            .filter(|x| !x.is_empty())
            .collect();
        d.some("Máy DNS thật phía sau", &real.join(", "));
    }
    if dns.is_empty() {
        d.note(Warn, "", "Không có máy chủ DNS nào trong /etc/resolv.conf.");
    }
    d.some("Tên miền nội bộ", s.get("dns").lines().find_map(|l| l.strip_prefix("search ")).unwrap_or(""));
    let ufw = s.good("ufw");
    let fw = if ufw.contains("Status: active") {
        "ufw đang bật"
    } else if s.st("fw") == GroupStatus::Missing {
        "không có nft hay iptables"
    } else if s.st("fw") != GOT {
        "không đủ quyền để xem"
    } else if s.get("fw").contains("policy drop") || s.get("fw").contains(":INPUT DROP") || s.get("fw").contains(" drop") {
        "có luật chặn"
    } else {
        "không thấy luật chặn nào"
    };
    d.fact("Firewall", fw);
    if fw.starts_with("không thấy") {
        d.note(Info, "fw", "Server này không tự chặn kết nối nào, chỉ dựa vào firewall bên ngoài nếu có.");
    }
    let k = counters(s.get("stats"));
    let c = |n: &str| k.get(n).copied().unwrap_or(0.0);
    let pct = c("Tcp.RetransSegs") / c("Tcp.OutSegs").max(1.0) * 100.0;
    d.fact("Phải gửi lại", format!("{pct:.2}% số gói TCP từ lúc bật máy")).severity = if pct > 2.0 { Warn } else { FINE };
    if pct > 2.0 {
        d.note(Warn, "", format!("{pct:.1}% gói TCP phải gửi lại. Đường mạng đang rớt gói hoặc nghẽn."));
    }
    for (key, text) in [("TcpExt.ListenOverflows", "kết nối bị bỏ vì hàng chờ của port đầy"), ("TcpExt.TCPTimeouts", "")] {
        if c(key) > 0.0 && !text.is_empty() {
            d.note(Warn, "", format!("Từ lúc bật máy có {} {text}.", c(key)));
        }
    }
    let ct: Vec<f64> = s.get("ct").lines().filter(|l| !l.is_empty()).map(num).collect();
    if let [n, max] = ct[..] {
        d.fact("Bảng theo dõi kết nối", format!("{n} trên {max}"));
        if n > max * 0.8 {
            d.note(Crit, "", format!("Bảng conntrack đã đầy {:.0}%. Đầy là kết nối mới bị rớt.", n / max * 100.0));
        }
    }
    let sys: Vec<(&str, &str)> = s.get("sys").lines().filter_map(|l| l.split_once('=')).collect();
    if sys.iter().any(|x| x.0 == "ipv4/ip_forward" && x.1 == "1") {
        d.fact("Chuyển tiếp gói", "đang bật (cần cho Docker)");
    }

    if ufw.contains("Status: active") {
        let mut rows = Vec::new();
        for l in ufw.lines().skip_while(|l| !l.starts_with("--")).skip(1).filter(|l| !l.trim().is_empty()) {
            let Some(i) = ["ALLOW", "DENY", "REJECT", "LIMIT"].iter().filter_map(|w| l.find(w)).min() else { continue };
            let (act, rest) = words(&l[i..], if l[i..].contains(" IN ") || l[i..].contains(" OUT ") || l[i..].contains(" FWD ") { 2 } else { 1 });
            let (from, note) = rest.split_once('#').unwrap_or((rest, ""));
            let to = l[..i].trim();
            let (open, allow) = (from.trim().starts_with("Anywhere"), act[0] == "ALLOW");
            let db = DB_PORTS.iter().find(|x| to.split(['/', ' ']).next() == Some(x.0));
            let sev = if open && allow && db.is_some() { Warn } else { FINE };
            if let (Warn, Some(x), false) = (sev, db, to.contains("(v6)")) {
                d.note(
                    Warn,
                    "ufw",
                    format!(
                        "ufw đang cho mọi nơi vào port {} ({}){}.",
                        x.0,
                        x.1,
                        if note.is_empty() { String::new() } else { format!(", ghi chú: \"{}\"", note.trim()) }
                    ),
                );
            }
            rows.push(
                Row::new([
                    to.to_string(),
                    match act[0] {
                        "ALLOW" => "cho qua",
                        "LIMIT" => "cho qua, có giới hạn",
                        _ => "chặn",
                    }
                    .to_string(),
                    from.trim().replace("Anywhere", "mọi nơi"),
                    note.trim().to_string(),
                ])
                .sev(sev)
                .tag(if allow { "accept" } else { "drop" }),
            );
        }
        d.table("ufw", "Luật firewall (ufw)", "ufw status verbose", GOT, &["Tới", "Làm gì", "Từ", "Ghi chú"], rows);
    }
    d.text("fw", "Toàn bộ luật firewall", "nft list ruleset", s.st("fw"), "conf", s.get("fw"));
    d.table("routes", "Đường đi", "ip route", s.st("route"), &["Tới", "Qua", "Card", "Bảng"], gw);
    let addr = s
        .good("addr")
        .lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.split_whitespace().collect();
            (f.len() > 3 && !f[3].starts_with("fe80")).then(|| Row::new([f[1].to_string(), f[3].to_string()]).link(format!("nic:{}", f[1])))
        })
        .collect();
    d.table("addr", "Địa chỉ của server", "ip addr", s.st("addr"), &["Card", "Địa chỉ"], addr);
    let nets = s
        .good("nets")
        .lines()
        .flat_map(|l| {
            let f: Vec<&str> = l.splitn(4, '|').collect();
            if f.len() < 4 || f[1] == "null" {
                return vec![];
            }
            let mut v = vec![Row::new([f[0].to_string(), f[2].trim().to_string(), f[1].to_string()]).tag("net")];
            v.extend(f[3].split_whitespace().filter_map(|x| x.split_once('=')).map(|(n, ip)| {
                Row::new([format!("  {n}"), ip.split('/').next().unwrap_or("").to_string(), "container".into()]).link(format!("ctr:{n}")).tag("ctr")
            }));
            v
        })
        .collect();
    d.table("nets", "Mạng của container", "docker network inspect", s.st("nets"), &["Mạng", "Địa chỉ", "Kiểu"], nets);
    d.table("neigh", "Máy cùng mạng", "ip neigh", s.st("neigh"), &["IP", "MAC", "Trạng thái"], neighbours(s.good("neigh")));
    let hosts = s
        .get("hosts")
        .lines()
        .filter_map(|l| {
            let (f, rest) = words(l, 1);
            (!rest.is_empty())
                .then(|| Row { link: (!is_self(f[0])).then(|| format!("peer:{}", f[0])), ..Row::new([f[0].to_string(), rest.to_string()]) })
        })
        .collect();
    d.table("hosts", "Tên đặt sẵn (/etc/hosts)", "cat /etc/hosts", GOT, &["IP", "Tên"], hosts);
    states_table(s, d, "ss -s", totals(s.get("conns")));
    d.table(
        "sys",
        "Thiết lập kernel",
        "sysctl net",
        GOT,
        &["Tên", "Giá trị"],
        sys.iter().map(|(k, v)| Row::new([format!("net.{}", k.replace('/', ".")), v.replace('\t', " đến ")])).collect(),
    );
}

pub fn peer(s: &Secs, ip: &str, d: &mut Detail) {
    let name = s.line("name").split_whitespace().nth(1).or(s.line("hosts").split_whitespace().nth(1)).unwrap_or("");
    d.title = if name.is_empty() { ip.into() } else { name.into() };
    let ways: Vec<(&str, kube::Way)> = s.get("ways").lines().filter_map(kube::way).filter(|(_, w)| w.ip == ip).collect();
    if let Some((_, w)) = ways.first() {
        // No machine at all, but an address that the kernel of every node knows by heart
        d.title = w.name.clone();
        d.fact("Là gì", "địa chỉ của một Service trong cụm, không phải một máy");
        d.fact("Service", w.name.clone()).link = Some("kube".into());
    }
    d.some("Tên", name);
    d.fact("IP", ip);
    if !ways.is_empty() {
        d.fact("Port", ways.iter().map(|(_, w)| format!("{}/{}", w.port, w.proto)).collect::<Vec<_>>().join(", "));
        let mut to: Vec<String> = ways.iter().flat_map(|(_, w)| w.to.clone()).collect();
        to.sort();
        to.dedup();
        if to.is_empty() {
            d.note(Crit, "behind", "Service này không có pod nào sẵn sàng ở phía sau, nên ai gọi vào cũng bị từ chối.");
        }
        behind(d, &to, &format!("iptables-save -t nat | grep {}", ways[0].1.name));
    }
    let r: Vec<&str> = s.good("route").split_whitespace().collect();
    let after = |k: &str| r.iter().position(|x| *x == k).and_then(|i| r.get(i + 1)).copied().unwrap_or("");
    if ways.is_empty() && !after("dev").is_empty() {
        d.fact(
            "Đi qua card",
            format!("{}{}", after("dev"), if after("via").is_empty() { ", cùng mạng".to_string() } else { format!(", cổng {}", after("via")) }),
        )
        .link = Some(format!("nic:{}", after("dev")));
    }
    if let Some(n) = neighbours(s.get("neigh")).first() {
        d.some("MAC", &n.cells[1]);
        if n.severity == Warn {
            d.note(Warn, "", "Máy này cùng mạng nhưng không trả lời khi được hỏi địa chỉ MAC: có thể đã tắt.");
        }
    }
    let raw = s.get("conns");
    let all = conns(raw);
    let open: Vec<&Conn> = all.iter().filter(|c| c.state == "ESTAB").collect();
    let states = states(raw, &all, &all.iter().collect::<Vec<_>>(), d);
    let count = |state: &str| states.get(state).copied().unwrap_or(0);
    d.fact("Đang nối", open_now(s, count("ESTAB")));
    let rtt: Vec<f64> = open.iter().map(|c| c.rtt).filter(|r| *r > 0.0).collect();
    if !rtt.is_empty() {
        let (min, max) = rtt.iter().fold((f64::MAX, 0.0f64), |m, r| (m.0.min(*r), m.1.max(*r)));
        d.fact("Độ trễ", format!("{} đến {}", ms(min), ms(max)));
    }
    let [got, sent, _] = traffic(open.iter().copied());
    if !got.is_empty() {
        d.fact("Đã trao đổi (kết nối đang mở)", format!("nhận {got}, gửi {sent}"));
    }
    let wait = count("SYN-SENT");
    if wait > 0 {
        d.note(Crit, "conns", format!("Server đang gọi sang máy này {wait} lần mà chưa được trả lời: máy kia tắt, sai port, hoặc firewall chặn."));
    }
    let lost: f64 = all.iter().filter_map(|c| c.lost).sum();
    if lost > 50.0 {
        d.note(Warn, "conns", format!("Đã phải gửi lại {lost} gói cho máy này: đường mạng giữa hai bên có vấn đề."));
    }
    let mut use_: BTreeMap<String, (usize, Option<f64>)> = BTreeMap::new();
    for c in &all {
        let e = use_.entry(conn_row(c, false).cells[0].clone()).or_default();
        e.0 += 1;
        if let Some((got, sent)) = c.data {
            *e.1.get_or_insert(0.0) += got + sent;
        }
    }
    let mut uses: Vec<Row> =
        use_.into_iter().map(|(k, (n, b))| Row::new([k, n.to_string(), b.map(bytes).unwrap_or_default()]).weight(n as f64)).collect();
    uses.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    d.table("uses", "Dùng để làm gì", s.ss(format!("ss -tn dst {ip}")), s.st("conns"), &["Hướng", "Kết nối", "Dữ liệu"], uses);
    d.table(
        "conns",
        "Từng kết nối",
        s.ss(format!("ss -tnpi dst {ip}")),
        s.st("conns"),
        &["Hướng", "Trạng thái", "Trễ", "Nhận", "Gửi", "Gửi lại", "Tiến trình"],
        all.iter().take(1000).map(|c| conn_row(c, false)).collect(),
    );
    let ssh = s.get("ssh");
    let bad = ssh.lines().filter(|l| l.contains("Failed ") || l.contains("Invalid user") || l.contains("authenticating user")).count();
    let good = ssh.lines().filter(|l| l.contains("Accepted ")).count();
    if bad + good > 0 {
        d.fact("SSH từ máy này", format!("{good} lần vào được, {bad} lần bị từ chối"));
    }
    if bad >= 5 && good == 0 {
        d.note(Warn, "ssh", format!("Máy này thử đăng nhập SSH {bad} lần mà không lần nào vào được. Giống đang dò mật khẩu."));
    }
    let log = s.get("logins");
    let seen = came(s.get("came"));
    if !seen.is_empty() {
        let rows = seen.into_iter().map(|(at, [user, _, how, stay])| Row { at: Some(at), ..Row::new([user, how, stay]) }).collect();
        d.table(
            "logins",
            "Phiên đăng nhập",
            format!("journalctl -t sshd -t sshd-session | grep {ip}"),
            s.st("came"),
            &["User", "Vào bằng", "Ở lại"],
            rows,
        );
    }
    if !log.trim().is_empty() {
        let rows: Vec<Row> = log
            .lines()
            .map(|l| {
                let (f, rest) = words(l, 3);
                let (at, stay) = visit(rest, s.zone);
                Row { at, ..Row::new([f[0].to_string(), f[1].to_string(), stay]) }
            })
            .collect();
        let dated = rows.iter().any(|r| r.at.is_some());
        d.table(
            "logins",
            "Phiên đăng nhập",
            format!("last -F -i | grep {ip}"),
            GOT,
            &["User", "Terminal", if dated { "Ở lại" } else { "Khi nào" }],
            rows,
        );
    }
    // Without rights the log is silent, and that must not read as "nobody tried".
    if !s.root || !ssh.trim().is_empty() {
        d.text(
            "ssh",
            "Log SSH",
            format!("journalctl -t sshd -t sshd-session | grep {ip}"),
            if s.root {
                GOT
            } else if ssh.trim().is_empty() {
                Denied
            } else {
                Partial
            },
            "log",
            ssh,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_rules_by_port() {
        let r = "table ip filter {\n chain INPUT {\n  tcp dport 22 counter packets 5 bytes 300 accept\n  tcp dport { 80, 443 } accept\n  tcp dport 8000-9000 drop\n }\n}\n-A IN2 -p tcp -m tcp --dport 443 -j ACCEPT";
        let got = |p: &str| rules_for(r, p).iter().map(|r| r.cells.join("|")).collect::<Vec<_>>();
        assert_eq!(got("22"), ["tcp dport 22 accept|cho qua|INPUT"]);
        assert_eq!(got("443").len(), 2);
        assert_eq!(got("8080"), ["tcp dport 8000-9000 drop|chặn|INPUT"]);
        assert!(got("44").is_empty());
    }

    #[test]
    fn reads_ss_counters() {
        let c = conns(
            "ESTAB 0 0 10.0.0.1:443 10.0.0.5:4100 users:((\"nginx\",pid=5,fd=1))\n\t cubic rtt:3.3/1 retrans:0/7 bytes_sent:10 bytes_acked:9 bytes_received:4\n\
             SYN-SENT 0 1 [::ffff:10.0.0.1]:5 [::ffff:10.0.0.9]:80\n\
             ESTAB 0 0 10.0.0.1:443 10.0.0.5:4101\n\t cubic rtt:3.3/1 cwnd:10\n\
             ESTAB 0 0 10.0.0.1:443 10.0.0.5:4102\n\t cubic rtt:3.3/1 cwnd:10 segs_in:2\n",
        );
        assert_eq!((c[0].rtt, traffic([&c[0]].into_iter())), (3.3, ["4 B", "10 B", "7"].map(String::from)));
        // No counters at all, a kernel that does not count bytes, and one that does while nothing has been said yet
        let shown: Vec<_> = c[1..].iter().map(|c| traffic([c].into_iter()).join("|")).collect();
        assert_eq!(shown, ["||", "||0", "0 B|0 B|0"]);
        assert_eq!((c[1].there.0.as_str(), c[1].who.is_none()), ("10.0.0.9", true));
    }
}
