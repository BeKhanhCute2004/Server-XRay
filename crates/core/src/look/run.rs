use super::*;
use crate::act;
use crate::parse::{container_id, pids, scope, service_name, socket, split_addr, Socket};
use crate::redact;
use serde_json::Value;

pub struct Stat<'a> {
    pub pid: u32,
    pub comm: &'a str,
    pub f: Vec<&'a str>,
}

/// /proc/PID/stat. The name sits in brackets and may itself hold spaces and brackets.
pub fn stat(l: &str) -> Option<Stat<'_>> {
    let (a, b) = (l.find('(')?, l.rfind(')')?);
    Some(Stat { pid: l[..a].trim().parse().ok()?, comm: l.get(a + 1..b)?, f: l[b + 1..].split_whitespace().collect() })
}
impl Stat<'_> {
    /// Field numbers as in `man proc`: 3 is the state, 14 and 15 are CPU time.
    pub fn n(&self, i: usize) -> f64 {
        self.f.get(i - 3).map(|x| num(x)).unwrap_or(0.0)
    }
}

pub fn state_name(s: &str) -> &'static str {
    match s.chars().next().unwrap_or(' ') {
        'R' => "đang chạy",
        'S' => "đang ngủ, chờ việc",
        'D' => "kẹt chờ ổ đĩa hoặc mạng",
        'Z' => "zombie, đã chết mà chưa được dọn",
        'T' | 't' => "bị tạm dừng",
        'I' => "rảnh",
        _ => "không rõ",
    }
}

pub fn port_id(proto: &str, addr: &str, port: &str) -> String {
    format!("port:{proto}:{}:{port}", scope(addr))
}

/// The service or container a cgroup path belongs to.
pub fn home(cgroup: &str) -> Option<(String, String)> {
    if let Some(c) = container_id(cgroup) {
        return Some((format!("container {}", &c[..12]), format!("ctr:{}", &c[..12])));
    }
    service_name(cgroup).map(|s| (s.trim_end_matches(".service").to_string(), format!("svc:{s}")))
}

pub fn pid(s: &Secs, arg: &str, d: &mut Detail) {
    let raw = s.get("stat");
    let Some(st) = raw.lines().next().and_then(stat) else {
        d.found = false;
        return;
    };
    let me: u32 = arg.parse().unwrap_or(0);
    d.title = st.comm.to_string();
    let up = num(raw.lines().nth(1).unwrap_or("").split(' ').next().unwrap_or(""));
    let hz = num(raw.lines().nth(2).unwrap_or("100")).max(1.0);
    let age = (up - st.n(22) / hz).max(0.0);
    let status = |k: &str| s.get("status").lines().find_map(|l| l.strip_prefix(k)?.strip_prefix(':')).unwrap_or("").trim().to_string();

    // One row per process: pid, parent, user, memory, command
    let ps: Vec<(u32, u32, &str, f64, String)> = s
        .ps()
        .filter_map(|l| {
            let (f, rest) = words(l, 4);
            Some((f[0].parse().ok()?, f[1].parse().ok()?, f[2], num(f[3]), redact::args(rest)))
        })
        .collect();
    let mine = ps.iter().find(|p| p.0 == me);
    let args: Vec<String> = s.get("cmdline").split('\0').filter(|a| !a.is_empty()).map(String::from).collect();
    d.fact("Lệnh", mine.map(|m| m.4.clone()).unwrap_or_else(|| redact::args(&args.join(" "))));
    let state = st.f.first().copied().unwrap_or("?");
    d.fact("Trạng thái", state_name(state)).severity = if "DZ".contains(state) { Warn } else { FINE };
    d.some("User", mine.map(|m| m.2).unwrap_or(""));
    if let Some((name, link)) = home(s.get("cgroup")) {
        d.fact("Thuộc về", name).link = Some(link);
    }
    d.fact("Chạy được", span(age));
    let cpu = (st.n(14) + st.n(15)) / hz;
    d.fact(
        "CPU đã dùng",
        format!(
            "{} (trung bình {:.1}% một nhân)",
            if cpu < 10.0 { format!("{cpu:.1} giây") } else { span(cpu) },
            if age > 0.0 { cpu / age * 100.0 } else { 0.0 }
        ),
    );
    let kb = |k: &str| num(status(k).split(' ').next().unwrap_or("")) * 1024.0;
    d.fact("RAM", bytes(kb("VmRSS")));
    let pss = s.good("smaps_rollup").lines().find_map(|l| l.strip_prefix("Pss:")).map(|x| num(x.trim().trim_end_matches(" kB")) * 1024.0);
    if let Some(p) = pss {
        d.fact("RAM thật sự của riêng nó", format!("{} (đã chia đều phần dùng chung)", bytes(p)));
    }
    if kb("VmSwap") > 0.0 {
        d.fact("Đang nằm trong swap", bytes(kb("VmSwap")));
    }
    for (label, sec, kind) in [("Chương trình", "exe", "file"), ("Thư mục làm việc", "cwd", "dir"), ("Gốc hệ thống file", "root", "dir")]
    {
        let v = s.good(sec).trim();
        if v.is_empty() || sec == "root" && v == "/" {
            continue;
        }
        d.fact(label, v).link = Some(format!("{kind}:{}", v.trim_end_matches(" (deleted)")));
        if sec == "exe" && v.ends_with(" (deleted)") {
            d.note(
                Warn,
                "",
                "File chương trình đã bị xóa hoặc thay bằng bản mới, nhưng tiến trình vẫn chạy bản cũ. Cần khởi động lại để dùng bản mới.",
            );
        }
    }
    let io = |k: &str| s.good("io").lines().find_map(|l| l.strip_prefix(k)).map(|x| num(x.trim_start_matches(':')));
    if let (Some(r), Some(w)) = (io("read_bytes"), io("write_bytes")) {
        d.fact("Đọc và ghi đĩa từ lúc chạy", format!("đọc {}, ghi {}", bytes(r), bytes(w)));
    }
    d.some("Điểm OOM", &format!("{} trên 1000, càng cao càng dễ bị kill khi hết RAM", s.line("oom_score")));

    // Family: up to the first process, then direct children
    let mut tree = Vec::new();
    let mut up_id = mine.map(|m| m.1).unwrap_or(0);
    let row = |p: &(u32, u32, &str, f64, String), role: &str| {
        Row::new([p.4.clone(), format!("{} ({role})", p.0), p.2.to_string(), bytes(p.3 * 1024.0)])
            .link(format!("pid:{}", p.0))
            .weight(p.3 * 1024.0)
            .tag(role)
    };
    while let Some(p) = ps.iter().find(|p| p.0 == up_id && up_id != 0) {
        tree.insert(0, row(p, "cha"));
        up_id = p.1;
        if tree.len() > 20 {
            break;
        }
    }
    if let Some(m) = mine {
        tree.push(row(m, "đang xem"));
    }
    let kids: Vec<Row> = ps.iter().filter(|p| p.1 == me).map(|p| row(p, "con")).collect();
    tree.extend(kids);
    d.table("tree", "Cha và con", format!("pstree -aps {me}"), s.st("ps"), &["Lệnh", "PID", "User", "RAM"], tree);

    // Threads
    let mut th: Vec<Row> = s
        .get("threads")
        .lines()
        .filter_map(stat)
        .map(|t| {
            let c = (t.n(14) + t.n(15)) / hz;
            let z = t.f.first().copied().unwrap_or("?");
            Row::new([t.comm.to_string(), t.pid.to_string(), state_name(z).to_string(), format!("{c:.1} giây")])
                .weight(c)
                .sev(if z == "D" { Warn } else { FINE })
                .tag(z)
        })
        .collect();
    th.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    d.table("threads", "Luồng", format!("top -H -p {me}"), GOT, &["Tên", "TID", "Trạng thái", "CPU đã dùng"], th);

    // Sockets of this process, by file descriptor
    let mut socks: HashMap<String, (String, Option<String>)> = HashMap::new();
    let mut net = Vec::new();
    for l in s.get("net").lines() {
        let Some(Socket { proto, state: st, here: local, there: peer, .. }) = socket(l) else { continue };
        let listening = matches!(st, "LISTEN" | "UNCONN");
        let link = if listening {
            split_addr(local).map(|(a, p)| port_id(proto, &a, &p))
        } else {
            split_addr(peer).filter(|(a, _)| !a.starts_with("127.") && a != "::1").map(|(a, _)| format!("peer:{a}"))
        };
        let text = if listening { format!("nghe ở {local}") } else { format!("{local} → {peer}") };
        for p in l.split("pid=").skip(1) {
            let mut x = p.split(',');
            if x.next() == Some(arg) {
                if let Some(fd) = x.next().and_then(|x| x.strip_prefix("fd=")) {
                    socks.insert(fd.trim_end_matches(')').into(), (text.clone(), link.clone()));
                }
            }
        }
        net.push(Row {
            cells: vec![text, proto.into(), sock_state(st).into()],
            link,
            tag: if listening { "listen" } else { "conn" }.into(),
            ..Default::default()
        });
    }
    // Open files
    let mut fds = Vec::new();
    let mut held = 0;
    for l in s.good("fd").split('\0') {
        let Some((n, to)) = l.trim_start_matches('\n').split_once('|') else { continue };
        let row = if let Some((text, link)) = socks.get(n) {
            Row { link: link.clone(), ..Row::new([text.clone(), n.to_string(), "kết nối mạng".to_string()]).tag("net") }
        } else if to.starts_with("socket:") {
            Row::new([to.to_string(), n.to_string(), "socket nội bộ".into()]).tag("sock")
        } else if to.starts_with("pipe:") {
            Row::new([to.to_string(), n.to_string(), "ống dẫn".into()]).tag("pipe")
        } else if to.starts_with("anon_inode:") || to.starts_with("/memfd:") || to.starts_with("/dev/") {
            Row::new([to.to_string(), n.to_string(), "của hệ thống".into()]).tag("dev")
        } else if let Some(x) = to.strip_suffix(" (deleted)") {
            held += 1;
            Row::new([x.to_string(), n.to_string(), "file đã xóa, vẫn giữ chỗ".into()]).tag("deleted").sev(Warn)
        } else {
            Row::new([to.to_string(), n.to_string(), "file".into()]).link(format!("file:{to}")).tag("file")
        };
        fds.push(row);
    }
    fds.sort_by_key(|r| (["deleted", "file", "net", "sock", "pipe", "dev"].iter().position(|t| *t == r.tag), num(&r.cells[1]) as u64));
    let limit =
        s.get("limits").lines().find_map(|l| l.strip_prefix("Max open files")).and_then(|l| l.split_whitespace().next()).map(num).unwrap_or(0.0);
    if s.st("fd") == GOT && limit > 0.0 {
        // Beyond some ten thousand only the count travels.
        let n = num(s.line("fds")).max(fds.len() as f64);
        d.fact("File đang mở", format!("{n} trên giới hạn {limit}"));
        if n > fds.len() as f64 * 1.1 + 10.0 {
            d.note(Info, "fds", format!("Có tới {n} file đang mở, bảng chỉ liệt kê {} cái đầu.", fds.len()));
        }
        if n > limit * 0.8 {
            d.note(Crit, "fds", format!("Đang mở {n} trên {limit} file cho phép. Chạm trần là lỗi 'Too many open files'."));
        }
    }
    if held > 0 {
        d.note(Warn, "fds", format!("Đang giữ {held} file đã bị xóa. Ổ đĩa chưa lấy lại được chỗ đó."));
    }
    d.table("fds", "File đang mở", format!("ls -l /proc/{me}/fd"), s.st("fd"), &["Trỏ tới", "Số", "Loại"], fds);
    d.table(
        "net",
        "Kết nối mạng",
        s.ss(format!("ss -tunap | grep pid={me},")),
        if s.root || !net.is_empty() { s.st("net") } else { Partial },
        &["Địa chỉ", "Giao thức", "Trạng thái"],
        net,
    );

    // Memory, by what it holds
    let roll = |k: &str| {
        s.good("smaps_rollup").lines().find_map(|l| l.strip_prefix(k)).map(|x| num(x.trim().trim_end_matches(" kB")) * 1024.0).unwrap_or(0.0)
    };
    let mem: Vec<Row> = [
        ("Dữ liệu riêng (heap, stack)", kb("RssAnon")),
        ("File và thư viện nạp vào", kb("RssFile")),
        ("Bộ nhớ chia sẻ", kb("RssShmem")),
        ("Đã đẩy ra swap", kb("VmSwap")),
        ("Đỉnh cao nhất từng dùng", kb("VmHWM")),
        ("Không ai khác dùng chung", roll("Private_Dirty:") + roll("Private_Clean:")),
    ]
    .into_iter()
    .filter(|x| x.1 > 0.0)
    .map(|(n, b)| Row::new([n.to_string(), bytes(b)]).weight(b))
    .collect();
    d.table("memory", "Bộ nhớ", format!("cat /proc/{me}/smaps_rollup"), GOT, &["Phần", "Dung lượng"], mem);

    let env: Vec<Row> =
        s.good("environ").split('\0').filter_map(|l| l.trim_start_matches('\n').split_once('=')).map(|(k, v)| secret_row(k, v)).collect();
    d.table(
        "env",
        "Biến môi trường",
        format!("tr '\\0' '\\n' < /proc/{me}/environ"),
        if args.is_empty() { GOT } else { s.st("environ") },
        &["Tên", "Giá trị"],
        env,
    );
    let lim: Vec<Row> = s
        .get("limits")
        .lines()
        .skip(1)
        .filter(|l| l.len() > 47)
        .filter_map(|l| l.split_at_checked(26))
        .map(|(name, l)| {
            let v: Vec<&str> = l.split_whitespace().collect();
            Row::new([
                name.trim().trim_start_matches("Max ").to_string(),
                v.first().unwrap_or(&"").replace("unlimited", "không giới hạn"),
                v.get(1).unwrap_or(&"").replace("unlimited", "không giới hạn"),
            ])
        })
        .collect();
    d.table("limits", "Giới hạn", format!("cat /proc/{me}/limits"), s.st("limits"), &["Tài nguyên", "Đang áp dụng", "Tối đa"], lim);
    let mut old = 0;
    let libs: Vec<Row> = s
        .get("maps")
        .lines()
        // Shared memory shows up here as if it were a removed file.
        .filter(|l| !["/dev/zero", "/SYSV", "/memfd:", "/dev/shm/", "/[aio]", "/anon_hugepage"].iter().any(|x| l.starts_with(x)))
        .map(|l| match l.strip_suffix(" (deleted)") {
            Some(x) => {
                old += (x.contains(".so") || x.contains("/bin/")) as usize;
                Row::new([x.to_string(), "đã bị thay bằng bản khác".into()]).sev(Warn).tag("deleted")
            }
            None => Row::new([l.to_string(), String::new()]).link(format!("file:{l}")),
        })
        .collect();
    if old > 0 {
        d.note(Warn, "libs", format!("{old} thư viện đã được cập nhật trên đĩa nhưng tiến trình vẫn dùng bản cũ. Khởi động lại để dùng bản mới."));
    }
    d.table("libs", "Thư viện và file nạp vào bộ nhớ", format!("cat /proc/{me}/maps"), s.st("maps"), &["File", "Ghi chú"], libs);
    if state == "D" {
        d.note(
            Crit,
            "threads",
            format!(
                "Tiến trình đang kẹt chờ ổ đĩa hoặc mạng{}, kill cũng không dừng ngay được.",
                if s.line("wchan").len() > 1 { format!(" (ở {})", s.line("wchan")) } else { String::new() }
            ),
        );
    }
    // Nothing can be sent to the kernel's own threads, nor to something that is already dead.
    if state != "Z" && !args.is_empty() {
        let mut mine = HashSet::new();
        let mut at = s.me.parse().unwrap_or(0);
        for _ in 0..20 {
            // The list leaves out this very script, so its own line is looked up in the full one.
            let up = s
                .get("ps")
                .lines()
                .filter_map(|l| words(l, 3).0[1..].iter().map(|x| x.parse().ok()).collect::<Option<Vec<u32>>>())
                .find(|x| x[0] == at);
            let Some(x) = up.filter(|x| x[1] > 1) else { break };
            at = x[1];
            mine.insert(at);
        }
        let owner = home(s.get("cgroup")).map(|h| h.0).unwrap_or_default();
        d.acts = act::of_process(&d.id, st.f.get(19).unwrap_or(&""), mine.contains(&me), &owner);
    }
    if state == "Z" {
        d.note(Warn, "tree", "Zombie: tiến trình đã chết, tiến trình cha chưa dọn. Không kill được, phải xử lý tiến trình cha.");
    }
}

pub(super) fn secret_row(k: &str, v: &str) -> Row {
    let (shown, hidden) = redact::pair(k, v);
    Row::new([k.to_string(), shown]).tag(if hidden { "secret" } else { "" })
}

pub fn sock_state(s: &str) -> &'static str {
    match s {
        "ESTAB" => "đang nối",
        "LISTEN" | "UNCONN" => "đang nghe",
        "TIME-WAIT" => "vừa đóng xong",
        "CLOSE-WAIT" => "bên kia đã đóng, chương trình chưa đóng",
        "SYN-SENT" => "đang gọi, chưa ai trả lời",
        "SYN-RECV" => "đang bắt tay",
        "FIN-WAIT-1" | "FIN-WAIT-2" | "LAST-ACK" | "CLOSING" => "đang đóng",
        _ => "khác",
    }
}

/// What `room` in cg.sh tells of a control group: /sys/fs/cgroup/.../memory.current:123
pub(super) struct Group<'a>(pub &'a str);
impl Group<'_> {
    pub fn get(&self, file: &str) -> String {
        self.0.lines().find_map(|l| l.split_once(&format!("/{file}:"))).map(|x| x.1.trim().to_string()).unwrap_or_default()
    }
    pub fn of(&self, file: &str, key: &str) -> f64 {
        self.0.lines().find_map(|l| l.split_once(&format!("/{file}:{key} "))).map(|x| num(x.1)).unwrap_or(0.0)
    }
    /// How many processors it may keep busy: "30000 100000". Without a limit the first is "max" or below zero.
    pub fn cpus(&self) -> f64 {
        let all = self.get("cpu.max");
        let (quota, period) = all.split_once(' ').unwrap_or(("", ""));
        if num(quota) > 0.0 && num(period) > 0.0 {
            num(quota) / num(period)
        } else {
            0.0
        }
    }
}

pub(super) fn procs_table(d: &mut Detail, command: String, st: GroupStatus, user: &str, mut rows: Vec<Row>) {
    rows.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    d.table("procs", "Tiến trình", command, st, &["Lệnh", "PID", user, "RAM", "CPU trung bình"], rows);
}

pub(super) fn log_part(d: &mut Detail, title: &str, command: String, st: GroupStatus, body: &str) {
    let bad = body.lines().filter(|l| fs::level(l) == Crit).count();
    if bad > 0 {
        d.note(Warn, "log", format!("{bad} dòng báo lỗi trong {} dòng log gần nhất.", body.lines().count()));
    }
    d.text("log", title, command, st, "log", body);
}

pub fn svc(s: &Secs, name: &str, d: &mut Detail) {
    let show: HashMap<&str, &str> = s.get("show").lines().filter_map(|l| l.split_once('=')).collect();
    let g = |k: &str| show.get(k).copied().filter(|v| *v != "[not set]" && *v != "infinity").unwrap_or("");
    d.title = name.trim_end_matches(".service").into();
    // An ordinary user on an old or cut-down server may not be allowed to ask systemd anything.
    let asked = s.st("show") == GOT;
    let traces = !s.get("unit").trim().is_empty() || !s.get("procs").trim().is_empty();
    if g("LoadState") == "not-found" || !asked && !traces {
        d.found = false;
        return;
    }
    if !asked {
        d.note(Warn, "", "Thiếu quyền đọc chi tiết: systemd không trả lời user này, nên chỉ có file unit và danh sách tiến trình.");
    }
    d.some("Mô tả", g("Description"));
    let active = match g("ActiveState") {
        "active" => "đang chạy",
        "failed" => "bị lỗi",
        "inactive" => "đang tắt",
        "activating" => "đang khởi động",
        "deactivating" => "đang dừng",
        x => x,
    };
    let failed = g("ActiveState") == "failed";
    if asked {
        d.fact("Trạng thái", format!("{active} ({})", g("SubState"))).severity = if failed { Crit } else { FINE };
    }
    let code = num(g("ExecMainStatus")) as i64;
    let why = match g("Result") {
        "oom-kill" => "bị kernel dừng vì hết RAM".to_string(),
        "timeout" => "quá thời gian cho phép".into(),
        "start-limit-hit" => "khởi động lại quá nhiều lần nên systemd bỏ cuộc".into(),
        "signal" | "core-dump" => format!("chết vì tín hiệu {code}"),
        "exit-code" => format!(
            "chương trình thoát với mã {code}{}",
            if exit_meaning(code).is_empty() { String::new() } else { format!(": {}", exit_meaning(code)) }
        ),
        _ => String::new(),
    };
    if !why.is_empty() {
        d.fact("Lần lỗi gần nhất", why.clone()).severity = Warn;
        if failed {
            d.note(Crit, "log", format!("Service đang hỏng: {why}."));
        }
    }
    if num(g("MainPID")) > 0.0 {
        d.fact("Tiến trình chính", g("MainPID")).link = Some(format!("pid:{}", g("MainPID")));
    }
    let (since, at) =
        if g("ActiveState") == "active" { ("Chạy từ", g("ActiveEnterTimestamp")) } else { ("Dừng từ", g("InactiveEnterTimestamp")) };
    // "Tue 2026-12-29 15:36:12 +07" is in the server's own time.
    let w: Vec<&str> = at.split_whitespace().collect();
    d.moment(since, w.get(1).zip(w.get(2)).and_then(|(day, time)| iso(&format!("{day}T{time}Z"))).map_or(0, |t| t - s.zone));
    let restarts = num(g("NRestarts"));
    if restarts > 0.0 {
        d.fact("Đã tự khởi động lại", format!("{restarts} lần"));
        if restarts >= 3.0 {
            d.note(Warn, "log", format!("systemd đã phải khởi động lại service này {restarts} lần."));
        }
    }
    d.some(
        "Khi bật máy",
        match g("UnitFileState") {
            "enabled" | "enabled-runtime" => "tự chạy",
            "disabled" => "không tự chạy",
            "static" => "do service khác gọi",
            "masked" => "bị khóa, không cho chạy",
            x => x,
        },
    );
    if asked {
        d.fact("User", if g("User").is_empty() { "root" } else { g("User") });
    }
    let big = |k: &str| Some(num(g(k))).filter(|v| *v > 0.0 && *v < 9e18);
    if let Some(m) = big("MemoryCurrent") {
        let max = big("MemoryMax");
        d.fact("RAM", format!("{}{}", bytes(m), max.map(|x| format!(" trên giới hạn {}", bytes(x))).unwrap_or_default()));
        if max.is_some_and(|x| m > x * 0.9) {
            d.note(Warn, "limits", "RAM đã gần chạm giới hạn MemoryMax. Chạm là bị kill.");
        }
    }
    if let Some(m) = big("MemoryPeak") {
        d.fact("RAM cao nhất", bytes(m));
    }
    if let Some(c) = big("CPUUsageNSec") {
        d.fact("CPU đã dùng", span(c / 1e9));
    }
    for (label, key) in [("File unit", "FragmentPath"), ("Phần ghi đè", "DropInPaths"), ("Biến môi trường", "EnvironmentFiles")] {
        for p in g(key).split_whitespace().filter(|p| p.starts_with('/')) {
            d.fact(label, p).link = Some(format!("file:{p}"));
        }
    }
    if g("NeedDaemonReload") == "yes" {
        d.note(Warn, "unit", "File unit đã sửa trên đĩa nhưng systemd chưa nạp lại. Bản đang chạy vẫn theo file cũ.");
    }
    if g("UnitFileState") == "disabled" && g("ActiveState") == "active" {
        d.note(Info, "", "Service đang chạy nhưng không tự bật sau khi khởi động lại máy.");
    }
    let kills = s.get("cg").lines().find_map(|l| l.split_once("memory.events:oom_kill ")).map(|x| num(x.1)).unwrap_or(0.0);
    // systemd starts with a fresh counter after each restart, so its log is asked too.
    let kills = kills.max(s.get("log").lines().filter(|l| l.contains("killed by the OOM killer")).count() as f64);
    if kills > 0.0 || g("Result") == "oom-kill" {
        d.note(
            Crit,
            "limits",
            format!("Đã có tiến trình trong service này bị kill vì hết RAM{}.", if kills > 0.0 { format!(" ({kills} lần)") } else { String::new() }),
        );
    }

    d.acts = act::of_service(&d.id, g);

    let mine: HashSet<u32> = s.get("procs").lines().filter_map(|l| l.trim().parse().ok()).collect();
    let rows = s
        .ps()
        .filter_map(|l| {
            let (f, args) = words(l, 7);
            let p: u32 = f[0].parse().ok()?;
            mine.contains(&p).then(|| {
                Row::new([redact::args(args), p.to_string(), f[2].to_string(), bytes(num(f[5]) * 1024.0), format!("{}%", f[4])])
                    .link(format!("pid:{p}"))
                    .weight(num(f[5]) * 1024.0)
                    .tag(f[3].get(..1).unwrap_or(""))
            })
        })
        .collect();
    procs_table(d, format!("systemctl status {name}"), GOT, "User", rows);

    let ports: Vec<Row> = s
        .get("listen")
        .lines()
        .filter(|l| pids(l).iter().any(|p| mine.contains(p)))
        .filter_map(|l| {
            let Socket { proto, here, .. } = socket(l)?;
            let (a, p) = split_addr(here)?;
            Some(Row::new([format!("{p}/{proto}"), here.to_string()]).link(port_id(proto, &a, &p)).tag(if scope(&a) == "local" {
                "local"
            } else {
                "public"
            }))
        })
        .collect();
    d.table("ports", "Port đang mở", s.ss("ss -tunlp"), if s.root { s.st("listen") } else { Partial }, &["Port", "Địa chỉ"], ports);

    log_part(d, "Log", format!("journalctl -u {name} -n 300"), s.st("log"), s.get("log"));
    d.text("unit", "File unit", format!("systemctl cat {name}"), s.st("unit"), "conf", s.get("unit"));

    let mut deps = Vec::new();
    for (key, what) in [
        ("TriggeredBy", "được gọi bởi"),
        ("Requires", "bắt buộc có"),
        ("Wants", "nên có"),
        ("RequiredBy", "đang cần nó"),
        ("WantedBy", "kéo nó lên"),
        ("After", "chạy sau"),
    ] {
        for u in
            g(key).split_whitespace().filter(|u| !matches!(u.rsplit('.').next(), Some("target" | "slice" | "mount" | "socket")) || key == "WantedBy")
        {
            deps.push(Row { link: u.ends_with(".service").then(|| format!("svc:{u}")), ..Row::new([u.to_string(), what.to_string()]).tag(key) });
        }
    }
    d.table("deps", "Phụ thuộc", format!("systemctl list-dependencies {name}"), GOT, &["Unit", "Quan hệ"], deps);
    let conf = s
        .get("conf")
        .lines()
        .filter_map(|l| l.split_once(' '))
        .map(|(k, p)| Row::new([p.to_string()]).link(format!("{}:{p}", if k == "d" { "dir" } else { "file" })))
        .collect();
    d.table("conf", "File cấu hình và log liên quan", format!("ls -d /etc/{0}* /var/log/{0}*", d.title.clone()), GOT, &["Đường dẫn"], conf);
    let lim = [
        ("RAM tối đa", "MemoryMax"),
        ("Số tiến trình tối đa", "TasksMax"),
        ("Số file mở tối đa", "LimitNOFILE"),
        ("CPU tối đa mỗi giây", "CPUQuotaPerSecUSec"),
        ("Tự khởi động lại", "Restart"),
        ("Chờ trước khi khởi động lại", "RestartUSec"),
        ("Thời gian chờ khởi động", "TimeoutStartUSec"),
    ]
    .into_iter()
    .map(|(l, k)| {
        Row::new([
            l.to_string(),
            match g(k) {
                "" => "không giới hạn".into(),
                v if k == "MemoryMax" => bytes(num(v)),
                v => v.to_string(),
            },
        ])
    })
    .collect();
    d.table("limits", "Giới hạn", format!("systemctl show {name}"), GOT, &["Mục", "Giá trị"], lim);
}

pub fn ctr(s: &Secs, name: &str, d: &mut Detail) {
    let v: Value = serde_json::from_str(s.get("inspect").trim()).unwrap_or(Value::Null);
    let c = &v[0];
    if c.is_null() {
        d.found = !s.get("inspect").to_ascii_lowercase().contains("no such");
        if d.found {
            d.table(
                "procs",
                "Tiến trình",
                format!("docker inspect {name}"),
                if s.st("inspect") == GOT { Failed } else { s.st("inspect") },
                &["Lệnh"],
                vec![],
            );
        }
        return;
    }
    let t = |x: &Value| x.as_str().unwrap_or("").to_string();
    let (st, conf, hc) = (&c["State"], &c["Config"], &c["HostConfig"]);
    d.title = t(&c["Name"]).trim_start_matches('/').into();
    let pid = st["Pid"].as_u64().unwrap_or(0);
    d.fact("Image", t(&conf["Image"]));
    let status = t(&st["Status"]);
    let code = st["ExitCode"].as_i64().unwrap_or(0);
    d.fact(
        "Trạng thái",
        match status.as_str() {
            "running" => "đang chạy".to_string(),
            "restarting" => "đang khởi động lại".into(),
            "exited" => "đã dừng".into(),
            "paused" => "bị tạm dừng".into(),
            "created" => "đã tạo, chưa chạy".into(),
            x => x.into(),
        },
    )
    .severity = if status == "restarting" { Crit } else { FINE };
    if status != "running" {
        let why = exit_meaning(code);
        d.fact("Mã thoát", format!("{code}{}", if why.is_empty() { String::new() } else { format!(": {why}") }));
    }
    d.moment(if status == "running" { "Chạy từ" } else { "Chạy lần cuối" }, iso(&t(&st["StartedAt"])).unwrap_or(0));
    d.moment("Tạo lúc", iso(&t(&c["Created"])).unwrap_or(0));
    if pid > 0 {
        d.fact("Tiến trình chính", pid.to_string()).link = Some(format!("pid:{pid}"));
        d.fact("File bên trong container", "mở để duyệt").link = Some(format!("dir:/proc/{pid}/root"));
    }
    let restarts = c["RestartCount"].as_u64().unwrap_or(0);
    d.fact("Đã khởi động lại", format!("{restarts} lần"));
    d.fact(
        "Khi dừng thì",
        match t(&hc["RestartPolicy"]["Name"]).as_str() {
            "always" => "luôn khởi động lại".to_string(),
            "unless-stopped" => "khởi động lại, trừ khi bị tắt bằng tay".into(),
            "on-failure" => "khởi động lại nếu bị lỗi".into(),
            _ => "để yên".into(),
        },
    );
    let user = t(&conf["User"]);
    d.fact("User bên trong", if user.is_empty() { "root".into() } else { user.clone() });
    let list = |x: &Value| x.as_array().map(|a| a.iter().map(t).collect::<Vec<_>>().join(" ")).unwrap_or_default();
    d.some("Lệnh chạy", &redact::args(&format!("{} {}", list(&conf["Entrypoint"]), list(&conf["Cmd"]))));
    d.some("Thư mục làm việc", &t(&conf["WorkingDir"]));
    let (mem, cpu) = (hc["Memory"].as_f64().unwrap_or(0.0), hc["NanoCpus"].as_f64().unwrap_or(0.0));
    let cg = Group(s.get("cg"));
    let ev = |f: &str, k: &str| cg.of(f, k);
    let now = num(&cg.get("memory.current"));
    d.fact(
        "RAM",
        format!(
            "{}{}",
            if now > 0.0 { format!("{} ", bytes(now)) } else { String::new() },
            if mem > 0.0 { format!("trên giới hạn {}", bytes(mem)) } else { "không đặt giới hạn".into() }
        ),
    );
    d.fact("CPU tối đa", if cpu > 0.0 { format!("{:.1} nhân", cpu / 1e9) } else { "không đặt giới hạn".into() });
    let log = t(&c["LogPath"]);
    if !log.is_empty() {
        d.fact("File log trên server", log.clone()).link = Some(format!("file:{log}"));
    }
    let labels = &conf["Labels"];
    for (l, k) in [("Compose project", "com.docker.compose.project"), ("File compose", "com.docker.compose.project.config_files")] {
        let p = t(&labels[k]);
        if !p.is_empty() {
            d.fact(l, p.clone()).link = p.starts_with('/').then(|| format!("file:{p}"));
        }
    }

    if st["OOMKilled"].as_bool() == Some(true) {
        d.note(
            Crit,
            "limits",
            format!("Container bị kernel dừng vì dùng hết RAM được phép{}.", if mem > 0.0 { format!(" ({})", bytes(mem)) } else { String::new() }),
        );
    }
    if ev("memory.events", "oom_kill") > 0.0 {
        d.note(Crit, "limits", format!("Đã có {} lần tiến trình bên trong bị kill vì hết RAM.", ev("memory.events", "oom_kill")));
    }
    if status == "restarting" || restarts >= 3 {
        d.note(
            if status == "restarting" { Crit } else { Warn },
            "log",
            format!(
                "Container cứ chạy lên rồi chết, đã {restarts} lần{}. Xem log để biết lý do.",
                if status == "running" { String::new() } else { format!(", mã thoát {code}") }
            ),
        );
    }
    let health = t(&st["Health"]["Status"]);
    if !health.is_empty() {
        d.fact(
            "Tự kiểm tra (healthcheck)",
            match health.as_str() {
                "healthy" => "ổn",
                "unhealthy" => "không ổn",
                _ => "đang kiểm tra",
            },
        );
        if health == "unhealthy" {
            let last = st["Health"]["Log"].as_array().and_then(|a| a.last()).map(|x| t(&x["Output"])).unwrap_or_default();
            d.note(Crit, "log", format!("Healthcheck báo lỗi: {}", redact::text(last.trim()).0));
        }
    }
    if now > 0.0 && mem > 0.0 && now > mem * 0.9 {
        d.note(Warn, "limits", "RAM gần chạm giới hạn. Chạm là bị kill.");
    }
    if ev("cpu.stat", "nr_periods") > 100.0 && ev("cpu.stat", "nr_throttled") / ev("cpu.stat", "nr_periods") > 0.1 {
        d.note(
            Warn,
            "limits",
            format!(
                "Bị bóp CPU {:.0}% thời gian vì chạm giới hạn {:.1} nhân.",
                ev("cpu.stat", "nr_throttled") / ev("cpu.stat", "nr_periods") * 100.0,
                cpu / 1e9
            ),
        );
    }
    if hc["Privileged"].as_bool() == Some(true) {
        d.note(Warn, "", "Container chạy với --privileged: gần như có toàn quyền trên máy chủ.");
    }
    if mem == 0.0 && status == "running" {
        d.note(Info, "limits", "Chưa đặt giới hạn RAM: nếu rò bộ nhớ, nó có thể ăn hết RAM của cả máy.");
    }

    let boss = if labels["io.kubernetes.pod.name"].is_string() {
        "Kubernetes"
    } else if labels["com.docker.swarm.service.name"].is_string() {
        "Docker Swarm"
    } else {
        ""
    };
    d.acts = act::of_container(&d.id, s.line("manager"), &status, boss);

    // Processes: ids as the server sees them, so each can be opened
    let rows = s
        .get("top")
        .lines()
        .filter_map(|l| {
            let (f, args) = words(l, 7);
            Some(
                Row::new([redact::args(args), f[0].to_string(), f[2].to_string(), bytes(num(f[5]) * 1024.0), format!("{}%", f[4])])
                    .link(format!("pid:{}", f[0].parse::<u32>().ok()?))
                    .weight(num(f[5]) * 1024.0)
                    .tag(f[3].get(..1).unwrap_or("")),
            )
        })
        .collect();
    procs_table(d, format!("docker top {name}"), s.st("top"), "UID", rows);
    // Docker stamps its lines in UTC. Every other log here is in the server's time, so these are too.
    let log: Vec<String> = s
        .get("logs")
        .lines()
        .map(|l| match iso(l).zip(l.split_once(' ')) {
            Some((at, (_, rest))) => format!("{} {rest}", stamp(at, s.zone)),
            None => l.to_string(),
        })
        .collect();
    log_part(d, "Log", format!("docker logs --tail 300 {name}"), s.st("logs"), &log.join("\n"));

    let mut mounts = Vec::new();
    for m in c["Mounts"].as_array().into_iter().flatten() {
        let src = t(&m["Source"]);
        let rw = m["RW"].as_bool().unwrap_or(true);
        if src.ends_with("/docker.sock") {
            d.note(Warn, "mounts", "Container được gắn docker.sock, tức là điều khiển được Docker và gần như có quyền root trên máy chủ.");
        }
        let kind = if src.ends_with(".sock") || src.rsplit('/').next().is_some_and(|n| n.contains('.')) { "file" } else { "dir" };
        mounts.push(
            Row::new([
                t(&m["Destination"]),
                if t(&m["Name"]).is_empty() { src.clone() } else { t(&m["Name"]) },
                if rw { "đọc và ghi" } else { "chỉ đọc" }.into(),
            ])
            .link(format!("{kind}:{src}"))
            .tag(&t(&m["Type"])),
        );
    }
    d.table("mounts", "Volume và thư mục gắn vào", format!("docker inspect {name}"), GOT, &["Bên trong", "Trên server", "Quyền"], mounts);

    let mut nets = Vec::new();
    for (n, x) in c["NetworkSettings"]["Networks"].as_object().into_iter().flatten() {
        nets.push(Row::new([n.clone(), t(&x["IPAddress"]), format!("gateway {}", t(&x["Gateway"]))]).tag("net"));
    }
    for (inner, binds) in c["NetworkSettings"]["Ports"].as_object().into_iter().flatten() {
        let proto = inner.rsplit('/').next().unwrap_or("tcp");
        let mut seen = std::collections::BTreeSet::new();
        for b in binds.as_array().into_iter().flatten() {
            let (ip, p) = (t(&b["HostIp"]), t(&b["HostPort"]));
            if seen.insert((scope(&ip), p.clone())) {
                nets.push(
                    Row::new([format!("port {inner}"), format!("{ip}:{p}"), "mở ra server".into()]).link(port_id(proto, &ip, &p)).tag("public"),
                );
            }
        }
        if seen.is_empty() {
            nets.push(Row::new([format!("port {inner}"), String::new(), "chỉ trong mạng container".into()]).tag("local"));
        }
    }
    d.some("Kết nối đang mở bên trong", s.line("net"));
    d.table("nets", "Mạng", format!("docker port {name}"), GOT, &["Mạng hoặc port", "Địa chỉ", "Ghi chú"], nets);

    let layers: Vec<Row> = s
        .good("history")
        .lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.splitn(3, '|').collect();
            if f.len() < 3 {
                return None;
            }
            let cmd = f[2].trim_start_matches("/bin/sh -c #(nop) ").trim_end_matches(" # buildkit").replace("RUN /bin/sh -c ", "RUN ");
            Some(
                Row::new([
                    redact::text(cmd.trim()).0.split_whitespace().collect::<Vec<_>>().join(" "),
                    f[1].to_string(),
                    f[0].get(..10).unwrap_or("").into(),
                ])
                .weight(human(f[1])),
            )
        })
        .collect();
    let sum: f64 = layers.iter().map(|r| r.weight).sum();
    if sum > 0.0 {
        d.fact("Image nặng", bytes(sum));
    }
    d.table(
        "layers",
        "Các lớp của image",
        format!("docker history {}", t(&conf["Image"])),
        s.st("history"),
        &["Lệnh tạo ra lớp", "Dung lượng", "Ngày"],
        layers,
    );
    let mut wrote = 0;
    let diff: Vec<Row> = s
        .good("diff")
        .lines()
        .filter_map(|l| l.split_once(' '))
        .map(|(k, p)| {
            wrote += (k == "A" && !p.starts_with("/tmp") && !p.starts_with("/run")) as usize;
            Row {
                link: (pid > 0 && k != "D").then(|| format!("dir:/proc/{pid}/root{}", p.rsplit_once('/').map(|x| x.0).unwrap_or(""))),
                ..Row::new([
                    p.to_string(),
                    match k {
                        "A" => "thêm mới",
                        "D" => "đã xóa",
                        _ => "đã đổi",
                    }
                    .into(),
                ])
                .tag(k)
            }
        })
        .collect();
    if wrote > 0 {
        d.note(Info, "diff", format!("{wrote} mục được thêm trong container, ngoài image và volume. Tạo lại container là mất."));
    }
    d.table("diff", "Đã đổi so với image", format!("docker diff {name}"), s.st("diff"), &["Đường dẫn", "Thay đổi"], diff);
    let env = conf["Env"].as_array().into_iter().flatten().filter_map(|e| e.as_str()?.split_once('=')).map(|(k, v)| secret_row(k, v)).collect();
    d.table("env", "Biến môi trường", format!("docker inspect {name}"), GOT, &["Tên", "Giá trị"], env);
    let val = |x: String, none: &str| if x.is_empty() || x == "max" { none.to_string() } else { x };
    let lim = [
        ("RAM", if mem > 0.0 { bytes(mem) } else { "không giới hạn".into() }),
        ("CPU", if cpu > 0.0 { format!("{:.1} nhân", cpu / 1e9) } else { "không giới hạn".into() }),
        ("Số tiến trình", val(cg.get("pids.max"), "không giới hạn")),
        ("Hệ thống file gốc", if hc["ReadonlyRootfs"].as_bool() == Some(true) { "chỉ đọc".into() } else { "ghi được".into() }),
        ("Quyền thêm (cap-add)", val(list(&hc["CapAdd"]), "không")),
        ("Kiểu mạng", t(&hc["NetworkMode"])),
    ];
    d.table(
        "limits",
        "Giới hạn và quyền",
        format!("docker inspect {name}"),
        GOT,
        &["Mục", "Giá trị"],
        lim.into_iter().map(|(a, b)| Row::new([a.to_string(), b])).collect(),
    );
}

/// Docker prints "44.2MB", in thousands rather than 1024.
fn human(s: &str) -> f64 {
    let n = s.trim_end_matches(|c: char| c.is_ascii_alphabetic());
    num(n)
        * match s[n.len()..].to_ascii_lowercase().as_str() {
            "kb" => 1e3,
            "mb" => 1e6,
            "gb" => 1e9,
            "tb" => 1e12,
            _ => 1.0,
        }
}
