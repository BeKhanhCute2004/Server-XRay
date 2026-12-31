use super::*;
use crate::parse::whole_disk;
use crate::redact;
use std::collections::BTreeMap;

/// NAME="vda1" TYPE="part" ...
fn pairs(l: &str) -> HashMap<&str, &str> {
    l.split("\" ").filter_map(|x| x.trim_end_matches('"').split_once("=\"")).map(|(k, v)| (k.trim(), v)).collect()
}

/// "some avg10=1.50 avg60=..." -> the share of the last 10 seconds lost to waiting
fn pressure(raw: &str) -> Option<f64> {
    raw.lines().find_map(|l| l.strip_prefix("some avg10=")).map(|x| num(x.split(' ').next().unwrap_or("")))
}

/// Whoever is in one of these can become root.
const HIGH: [&str; 7] = ["root", "sudo", "wheel", "admin", "docker", "lxd", "disk"];

const SILENT: &str = "Log của server không ghi lần đăng nhập nào, kể cả lần của app (có thể sshd ghi log ra chỗ khác)";

struct Io<'a> {
    at: f64,
    disk: Vec<f64>,
    procs: HashMap<&'a str, (f64, f64)>,
}

fn io(raw: &str) -> Io<'_> {
    let mut out = Io { at: 0.0, disk: vec![], procs: HashMap::new() };
    for l in raw.lines() {
        if let Some((pid, v)) = l.strip_prefix("/proc/").and_then(|x| x.split_once("/io:")) {
            let e = out.procs.entry(pid).or_default();
            match v.split_once(": ") {
                Some(("read_bytes", n)) => e.0 = num(n),
                Some(("write_bytes", n)) => e.1 = num(n),
                _ => {}
            }
        } else {
            let f: Vec<&str> = l.split_whitespace().collect();
            if f.len() >= 14 {
                out.disk = f[3..].iter().map(|x| num(x)).collect()
            } else if f.len() == 2 {
                out.at = num(f[0])
            }
        }
    }
    out
}

pub fn disk(s: &Secs, name: &str, d: &mut Detail) {
    let (a, b) = (io(s.get("io1")), io(s.get("io2")));
    let blk: Vec<HashMap<&str, &str>> = s.good("blk").lines().map(pairs).filter(|p| !p.is_empty()).collect();
    if blk.is_empty() && b.disk.is_empty() {
        d.found = false;
        return;
    }
    let q: HashMap<&str, &str> = s.get("queue").lines().filter_map(|l| l.split_once('=')).collect();
    let g = |k: &str| q.get(k).copied().unwrap_or("").trim();
    let top = blk.first().cloned().unwrap_or_default();
    let v = |k: &str| top.get(k).copied().unwrap_or("").trim();
    let spin = g("rotational") == "1";
    d.fact(
        "Loại",
        if name.starts_with("nvme") {
            "SSD NVMe"
        } else if name.starts_with("vd") || name.starts_with("xvd") {
            "ổ ảo do máy chủ ảo hóa cấp"
        } else if name.starts_with("dm-") || name.starts_with("md") {
            "ổ ghép (LVM hoặc RAID)"
        } else if spin {
            "HDD quay"
        } else {
            "SSD"
        },
    );
    d.some("Model", v("MODEL"));
    d.some("Số serial", v("SERIAL"));
    d.fact("Dung lượng", bytes(num(v("SIZE"))));
    d.some("Cách nối", v("TRAN"));
    if a.disk.len() >= 11 && b.disk.len() >= 11 {
        let dt = (b.at - a.at).max(0.01);
        let x = |i: usize| (b.disk[i] - a.disk[i]).max(0.0);
        let (r, w) = (x(0), x(4));
        d.fact("Đang đọc", format!("{}/s ({:.0} lệnh)", bytes(x(2) * 512.0 / dt), r / dt));
        d.fact("Đang ghi", format!("{}/s ({:.0} lệnh)", bytes(x(6) * 512.0 / dt), w / dt));
        let busy = (x(9) / dt / 10.0).min(100.0);
        d.fact("Bận", format!("{busy:.0}% thời gian")).severity = if busy > 90.0 {
            Crit
        } else if busy > 70.0 {
            Warn
        } else {
            FINE
        };
        let wait = if r + w > 0.0 { (x(3) + x(7)) / (r + w) } else { 0.0 };
        if r + w > 0.0 {
            d.fact("Mỗi lệnh phải chờ", format!("{wait:.1} ms"));
        }
        d.fact("Đang xếp hàng", format!("{:.1} lệnh trên tối đa {}", x(10) / dt / 1000.0, g("nr_requests")));
        d.fact("Từ lúc bật máy", format!("đọc {}, ghi {}", bytes(b.disk[2] * 512.0), bytes(b.disk[6] * 512.0)));
        if busy > 90.0 {
            d.note(Crit, "io", format!("Ổ bận {busy:.0}% thời gian. Chương trình đang phải chờ ổ đĩa."));
        }
        let slow = if spin { 50.0 } else { 20.0 };
        if wait > slow && r + w > 5.0 {
            d.note(Warn, "io", format!("Mỗi lệnh đọc ghi chờ {wait:.0} ms, chậm hơn bình thường."));
        }
    }
    d.some("Bộ xếp lịch", g("scheduler").split(['[', ']']).nth(1).unwrap_or(""));

    // Partitions, volumes and what is mounted on them
    let df: HashMap<&str, Vec<&str>> = s.get("df").lines().skip(1).map(|l| words(l, 6)).filter(|x| !x.1.is_empty()).map(|(f, m)| (m, f)).collect();
    let mut deep: HashMap<&str, usize> = HashMap::new();
    let mut rows = Vec::new();
    for p in &blk {
        let v = |k: &str| p.get(k).copied().unwrap_or("");
        let level = deep.get(v("PKNAME")).map(|x| x + 1).unwrap_or(0);
        deep.insert(v("NAME"), level);
        let at = v("MOUNTPOINT");
        let used = df.get(at).filter(|_| !at.is_empty());
        // Nothing can be written to it, so it cannot fill up either.
        let still = s.get("ro").lines().any(|l| l == at);
        let full = used.filter(|_| !still).map(|f| num(f[5].trim_end_matches('%'))).unwrap_or(0.0);
        rows.push(
            Row::new([
                format!("{}{}", "  ".repeat(level), v("NAME")),
                match v("TYPE") {
                    "disk" => "ổ",
                    "part" => "phân vùng",
                    "lvm" => "LVM",
                    "crypt" => "mã hóa",
                    t => t,
                }
                .to_string(),
                bytes(num(v("SIZE"))),
                v("FSTYPE").to_string(),
                at.to_string(),
                used.map(|f| format!("{} ({})", bytes(num(f[3]) * 1024.0), f[5])).unwrap_or_default(),
            ])
            .link(if at.starts_with('/') { format!("mnt:{at}") } else { String::new() })
            .weight(num(v("SIZE")))
            .sev(if full >= 90.0 {
                Crit
            } else if full >= 80.0 {
                Warn
            } else {
                FINE
            })
            .tag(v("TYPE")),
        );
    }
    d.table(
        "parts",
        "Phân vùng và nơi gắn",
        format!("lsblk /dev/{name}"),
        s.st("blk"),
        &["Tên", "Loại", "Dung lượng", "Kiểu", "Gắn ở", "Đã dùng"],
        rows,
    );
    for l in s.good("pvs").lines() {
        let f: Vec<&str> = l.trim().split('|').collect();
        if f.len() == 4 && whole_disk(f[0].trim_start_matches("/dev/")) == name {
            let free = num(f[3].trim_end_matches('g'));
            d.fact("Nhóm LVM", format!("{} còn {} chưa chia", f[1], bytes(free * 1073741824.0)));
            if free == 0.0 {
                d.note(Info, "parts", format!("Nhóm LVM {} đã chia hết chỗ. Muốn nới phân vùng thì phải thêm ổ hoặc nới ổ ảo trước.", f[1]));
            }
        }
    }

    let names: HashMap<&str, &str> = s.get("names").lines().filter_map(|l| l.strip_prefix("/proc/")?.split_once("/comm:")).collect();
    let dt = (b.at - a.at).max(0.01);
    let mut now: Vec<Row> = b
        .procs
        .iter()
        .filter_map(|(pid, (r, w))| {
            let (r0, w0) = a.procs.get(pid).copied().unwrap_or((*r, *w));
            let (dr, dw) = ((r - r0).max(0.0) / dt, (w - w0).max(0.0) / dt);
            (r + w > 0.0).then(|| {
                Row::new([
                    names.get(pid).copied().unwrap_or("?").to_string(),
                    pid.to_string(),
                    format!("{}/s", bytes(dr)),
                    format!("{}/s", bytes(dw)),
                    bytes(r + w),
                ])
                .link(format!("pid:{pid}"))
                .weight(dr + dw + (r + w) * 1e-9)
                .tag(if dr + dw > 0.0 { "now" } else { "" })
            })
        })
        .collect();
    now.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    now.truncate(60);
    d.table(
        "io",
        "Ai đang đọc ghi (tính trên mọi ổ)",
        "iotop -o",
        if s.root { GOT } else { Partial },
        &["Tiến trình", "PID", "Đọc", "Ghi", "Từ lúc chạy"],
        now,
    );
    let smart = s.get("smart");
    if s.code("smart") != Some(127) && !name.starts_with("vd") && !name.starts_with("dm-") {
        if smart.contains("FAILED") {
            d.note(Crit, "smart", "Ổ tự báo sắp hỏng (SMART FAILED). Sao lưu và thay ổ sớm.");
        }
        for (key, text) in [
            ("Reallocated_Sector_Ct", "vùng hỏng đã phải thay"),
            ("Current_Pending_Sector", "vùng đọc không ra"),
            ("Offline_Uncorrectable", "vùng hỏng không sửa được"),
        ] {
            let n = smart.lines().find(|l| l.contains(key)).and_then(|l| l.split_whitespace().nth(9)).map(num).unwrap_or(0.0);
            if n > 0.0 {
                d.note(Warn, "smart", format!("Ổ có {n} {text}."));
            }
        }
        d.text("smart", "Sức khỏe ổ (SMART)", format!("smartctl -H -A /dev/{name}"), s.st("smart"), "conf", smart);
    }
    let raid = s.get("raid");
    if raid.contains(" active ") {
        if raid.contains('_') {
            d.note(Crit, "raid", "RAID đang thiếu ổ (degraded). Hỏng thêm một ổ là mất dữ liệu.");
        }
        d.text("raid", "RAID", "cat /proc/mdstat", GOT, "conf", raid);
    }
    let kern = s.get("kernel");
    let bad = kern.lines().filter(|l| l.contains("error") || l.contains("reset")).count();
    if bad > 0 {
        d.note(Crit, "kernel", format!("Kernel ghi nhận {bad} lỗi đọc ghi liên quan tới ổ này."));
    }
    d.text("kernel", "Kernel nói gì về ổ này", format!("journalctl -k | grep {name}"), if s.root { s.st("kernel") } else { Partial }, "log", kern);
}

struct Tick<'a> {
    cpu: Vec<(&'a str, Vec<f64>)>,
    other: HashMap<&'a str, f64>,
    at: f64,
    procs: HashMap<u32, (&'a str, f64, &'a str)>,
}

fn tick(raw: &str) -> Tick<'_> {
    let (sys, procs) = raw.split_once("\n@p\n").unwrap_or((raw, ""));
    let mut t = Tick { cpu: vec![], other: HashMap::new(), at: 0.0, procs: HashMap::new() };
    for l in sys.lines().filter(|l| !l.trim().is_empty()) {
        let f: Vec<&str> = l.split_whitespace().collect();
        if f[0].starts_with("cpu") {
            t.cpu.push((f[0], f[1..].iter().map(|x| num(x)).collect()));
        } else if f[0].starts_with(|c: char| c.is_ascii_digit()) {
            t.at = num(f[0]);
        } else if f.len() == 2 {
            t.other.insert(f[0], num(f[1]));
        }
    }
    t.procs = procs.lines().filter_map(run::stat).map(|s| (s.pid, (s.comm, s.n(14) + s.n(15), s.f.first().copied().unwrap_or("")))).collect();
    t
}

pub fn cpu(s: &Secs, d: &mut Detail) {
    d.title = "CPU".into();
    let info: HashMap<&str, &str> = s.good("lscpu").lines().filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim(), v.trim())).collect();
    let (a, b) = (tick(s.get("a")), tick(s.get("b")));
    let dt = (b.at - a.at).max(0.01);
    let hz = num(s.line("hz")).max(1.0);
    let cores = b.cpu.len().saturating_sub(1).max(1) as f64;
    // A number made out of nothing would look like an answer.
    let counted = b.cpu.len() > 1;
    d.some("Model", info.get("Model name").copied().unwrap_or(""));
    if counted {
        d.fact("Số nhân", format!("{cores}{}", if info.get("Thread(s) per core") == Some(&"2") { " (mỗi nhân thật tính là 2)" } else { "" }));
    }
    d.some("Ảo hóa", info.get("Hypervisor vendor").copied().unwrap_or(""));
    let load: Vec<f64> = s.line("load").split(' ').take(3).map(num).collect();
    // Shares of the time between the two samples: user, system, iowait, irq, steal, idle
    let shares: Vec<(&str, [f64; 6])> = b
        .cpu
        .iter()
        .filter_map(|(name, y)| {
            let x = &a.cpu.iter().find(|c| c.0 == *name)?.1;
            let v: Vec<f64> = (0..8).map(|i| (y.get(i).unwrap_or(&0.0) - x.get(i).unwrap_or(&0.0)).max(0.0)).collect();
            let sum = v.iter().sum::<f64>().max(1.0);
            let p = |n: f64| n / sum * 100.0;
            Some((*name, [p(v[0] + v[1]), p(v[2]), p(v[4]), p(v[5] + v[6]), p(v[7]), p(v[3])]))
        })
        .collect();
    if let Some((_, t)) = shares.first() {
        d.fact("Đang dùng", format!("{:.0}%", 100.0 - t[5] - t[2])).severity = if t[5] < 10.0 { Warn } else { FINE };
        d.fact("Chia ra", format!("chương trình {:.0}%, kernel {:.0}%, ngắt {:.0}%, chờ ổ đĩa {:.0}%", t[0], t[1], t[3], t[2]));
        d.fact("Bị máy chủ ảo hóa lấy mất (steal)", format!("{:.1}%", t[4])).severity = if t[4] > 10.0 { Warn } else { FINE };
        if t[4] > 10.0 {
            d.note(
                Warn,
                "",
                format!("{:.0}% thời gian CPU bị máy chủ ảo hóa lấy cho máy ảo khác. Trong máy này không sửa được, phải báo bên hạ tầng.", t[4]),
            );
        }
        if t[2] > 20.0 {
            d.note(Warn, "blocked", format!("CPU ngồi chờ ổ đĩa {:.0}% thời gian. Nghẽn nằm ở ổ đĩa chứ không phải CPU.", t[2]));
        }
        if t[1] > 40.0 && t[1] > t[0] {
            d.note(
                Info,
                "",
                format!("Kernel dùng {:.0}% CPU, nhiều hơn cả chương trình. Thường do quá nhiều lệnh hệ thống, kết nối hoặc tiến trình ngắn.", t[1]),
            );
        }
    }
    if load.len() == 3 && counted {
        d.fact("Tải 1, 5, 15 phút", format!("{} / {} / {} trên {cores} nhân", load[0], load[1], load[2])).severity = if load[0] > cores * 2.0 {
            Crit
        } else if load[0] > cores {
            Warn
        } else {
            FINE
        };
        if load[0] > cores {
            d.note(
                if load[0] > cores * 2.0 { Crit } else { Warn },
                "procs",
                format!(
                    "Tải {:.1} trên {cores} nhân: trung bình có {:.0} việc phải xếp hàng chờ CPU hoặc ổ đĩa.",
                    load[0],
                    (load[0] - cores).max(1.0)
                ),
            );
        }
    }
    if let Some(p) = pressure(s.get("load")) {
        d.fact("Có việc phải chờ CPU", format!("{p:.0}% thời gian trong 10 giây qua"));
    }
    let o = |t: &Tick, k: &str| t.other.get(k).copied().unwrap_or(0.0);
    if counted {
        d.fact("Chuyển việc", format!("{:.0} lần mỗi giây", (o(&b, "ctxt") - o(&a, "ctxt")) / dt));
        d.fact("Đang chạy, đang kẹt", format!("{} chạy, {} kẹt chờ ổ đĩa", o(&b, "procs_running"), o(&b, "procs_blocked")));
    }

    let rows = shares.iter().skip(1).map(|(n, t)| {
        let busy = 100.0 - t[5] - t[2];
        Row::new([
            format!("Nhân {}", &n[3..]),
            format!("{busy:.0}%"),
            format!("{:.0}%", t[0]),
            format!("{:.0}%", t[1]),
            format!("{:.0}%", t[2]),
            format!("{:.0}%", t[3]),
            format!("{:.0}%", t[4]),
        ])
        .weight(busy)
        .sev(if busy > 90.0 { Warn } else { FINE })
    });
    d.table(
        "cores",
        "Từng nhân",
        "mpstat -P ALL 1 1",
        s.st("b"),
        &["Nhân", "Đang dùng", "Chương trình", "Kernel", "Chờ ổ đĩa", "Ngắt", "Steal"],
        rows.collect(),
    );

    // ps lists who and why; the two samples say how much right now
    let mut procs = Vec::new();
    let mut blocked = Vec::new();
    for l in s.ps() {
        let (f, args) = words(l, 6);
        let Ok(pid) = f[0].parse::<u32>() else { continue };
        let who = run::home(f[5]);
        if let (Some(x), Some(y)) = (a.procs.get(&pid), b.procs.get(&pid)) {
            let pct = (y.1 - x.1).max(0.0) / hz / dt * 100.0;
            if pct > 0.0 {
                procs.push(
                    Row::new([
                        redact::args(args),
                        format!("{pct:.0}%"),
                        pid.to_string(),
                        f[1].to_string(),
                        who.as_ref().map(|w| w.0.clone()).unwrap_or_default(),
                    ])
                    .link(format!("pid:{pid}"))
                    .weight(pct)
                    .tag(y.2),
                );
            }
        }
        // Who waits for a share behind FUSE counts as asleep until somebody tries to end it. A question of ours is told about where the share is.
        if (f[2].starts_with('D') || f[4].starts_with("request_wait")) && !super::fs::ours(args) {
            blocked.push(Row::new([redact::args(args), pid.to_string(), f[1].to_string(), f[4].to_string()]).link(format!("pid:{pid}")).sev(Warn));
        }
    }
    procs.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    if let Some(p) = procs.first().filter(|p| p.weight > 90.0 && cores > 1.0) {
        d.note(Info, "procs", format!("{} đang dùng trọn {:.1} nhân.", p.cells[0].chars().take(60).collect::<String>(), p.weight / 100.0));
    }
    d.table("procs", "Ai đang dùng CPU", "top", s.st("ps"), &["Lệnh", "CPU lúc này", "PID", "User", "Thuộc về"], procs);
    if !blocked.is_empty() {
        d.note(Warn, "blocked", format!("{} tiến trình đang kẹt, chờ ổ đĩa hoặc ổ mạng trả lời.", blocked.len()));
    }
    d.table(
        "blocked",
        "Tiến trình đang kẹt",
        "ps -eo stat,pid,wchan,args | grep -E '^D|request_wait'",
        s.st("ps"),
        &["Lệnh", "PID", "User", "Kẹt ở đâu trong kernel"],
        blocked,
    );

    let mut thr: BTreeMap<&str, [f64; 3]> = BTreeMap::new();
    for l in s.get("throttle").lines() {
        let Some((p, v)) = l.split_once("/cpu.stat:") else { continue };
        let Some((k, n)) = v.split_once(' ') else { continue };
        thr.entry(p).or_default()[match k {
            "nr_periods" => 0,
            "nr_throttled" => 1,
            _ => 2,
        }] = num(n);
    }
    let mut rows: Vec<Row> = thr
        .into_iter()
        .filter(|(_, v)| v[1] > v[0] * 0.001)
        .map(|(p, v)| {
            let (name, link) = run::home(p).unwrap_or((p.rsplit('/').next().unwrap_or("").into(), String::new()));
            let pct = v[1] / v[0].max(1.0) * 100.0;
            Row::new([name, format!("{pct:.1}%"), span(v[2] / 1e6)]).link(link).weight(pct).sev(if pct > 10.0 { Warn } else { FINE })
        })
        .collect();
    rows.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    if let Some(r) = rows.first().filter(|r| r.weight > 10.0) {
        d.note(Warn, "throttle", format!("{} bị bóp CPU {} số lần vì chạm giới hạn được cấp.", r.cells[0], r.cells[1]));
    }
    d.table(
        "throttle",
        "Bị bóp CPU vì giới hạn",
        "cat /sys/fs/cgroup/.../cpu.stat",
        GOT,
        &["Service hoặc container", "Số lần bị bóp", "Tổng thời gian mất"],
        rows,
    );
    d.text("info", "Thông tin CPU", "lscpu", s.st("lscpu"), "conf", s.get("lscpu"));
}

pub fn mem(s: &Secs, d: &mut Detail) {
    d.title = "RAM".into();
    let m: HashMap<&str, f64> =
        s.get("info").lines().filter_map(|l| l.split_once(':')).map(|(k, v)| (k, num(v.trim().trim_end_matches(" kB")) * 1024.0)).collect();
    let g = |k: &str| m.get(k).copied().unwrap_or(0.0);
    let (total, avail) = (g("MemTotal"), g("MemAvailable"));
    if total == 0.0 {
        d.found = false;
        return;
    }
    let free = avail / total * 100.0;
    d.fact("Tổng", bytes(total));
    d.fact("Còn dùng được", format!("{} ({free:.0}%)", bytes(avail))).severity = if free < 5.0 {
        Crit
    } else if free < 10.0 {
        Warn
    } else {
        FINE
    };
    if free < 10.0 {
        d.note(if free < 5.0 { Crit } else { Warn }, "procs", format!("Chỉ còn {} RAM dùng được.", bytes(avail)));
    }
    if g("SwapTotal") > 0.0 {
        d.fact("Swap", format!("{} trên {}", bytes(g("SwapTotal") - g("SwapFree")), bytes(g("SwapTotal"))));
    } else {
        d.fact("Swap", "không có");
    }
    let (a, b) = s.get("vm").split_once("\n@\n").unwrap_or(("", ""));
    let vm = |t: &str, k: &str| t.lines().find_map(|l| l.strip_prefix(k)?.strip_prefix(' ')).map(num).unwrap_or(0.0);
    let up = |t: &str| t.trim_end().lines().last().map(|l| num(l.split(' ').next().unwrap_or(""))).unwrap_or(0.0);
    let dt = (up(b) - up(a)).max(0.01);
    let per = |k: &str| (vm(b, k) - vm(a, k)).max(0.0) / dt;
    let (si, so) = (per("pswpin") * 4096.0, per("pswpout") * 4096.0);
    d.fact("Đang chuyển qua swap", format!("vào {}/s, ra {}/s", bytes(so), bytes(si)));
    if si + so > 1e6 {
        d.note(Warn, "procs", format!("Đang đẩy qua lại với swap {}/s. Máy thiếu RAM thật, mọi thứ sẽ chậm.", bytes(si + so)));
    }
    if let Some(p) = pressure(s.get("psi")) {
        d.fact("Có việc phải chờ RAM", format!("{p:.0}% thời gian trong 10 giây qua")).severity = if p > 10.0 { Warn } else { FINE };
        if p > 10.0 {
            d.note(Warn, "procs", format!("Chương trình phải dừng chờ RAM {p:.0}% thời gian."));
        }
    }

    let kernel = g("SUnreclaim") + g("KernelStack") + g("PageTables") + g("Percpu");
    let cache = (g("Cached") + g("Buffers") + g("SReclaimable") - g("Shmem")).max(0.0);
    let parts = [
        ("Chương trình đang dùng", g("AnonPages"), "used"),
        ("Bộ nhớ chia sẻ, tmpfs", g("Shmem"), "shared"),
        ("Kernel", kernel, "kernel"),
        ("Đệm file, trả lại được khi cần", cache, "cache"),
        ("Trống hẳn", g("MemFree"), "free"),
    ];
    d.table(
        "split",
        "RAM đang ở đâu",
        "free -h; cat /proc/meminfo",
        GOT,
        &["Phần", "Dung lượng", "Tỉ lệ"],
        parts.into_iter().map(|(n, b, t)| Row::new([n.to_string(), bytes(b), format!("{:.0}%", b / total * 100.0)]).weight(b).tag(t)).collect(),
    );

    let swap: HashMap<&str, f64> = s
        .get("swap")
        .lines()
        .filter_map(|l| l.strip_prefix("/proc/")?.split_once("/status:VmSwap:"))
        .map(|(p, v)| (p, num(v.trim().trim_end_matches(" kB")) * 1024.0))
        .collect();
    let pss: HashMap<&str, f64> =
        s.get("pss").lines().filter_map(|l| l.split_once(' ')).filter(|x| !x.1.is_empty()).map(|(p, v)| (p, num(v) * 1024.0)).collect();
    let mut rows = Vec::new();
    let mut by: BTreeMap<(String, String), (f64, usize)> = BTreeMap::new();
    for l in s.ps() {
        let (f, args) = words(l, 4);
        let rss = num(f[2]) * 1024.0;
        if rss == 0.0 {
            continue;
        }
        let sw = swap.get(f[0]).copied().unwrap_or(0.0);
        let who = run::home(f[3]);
        let e = by.entry(who.clone().unwrap_or(("Khác".into(), String::new()))).or_default();
        e.0 += pss.get(f[0]).copied().unwrap_or(rss);
        e.1 += 1;
        rows.push(
            Row::new([
                redact::args(args),
                bytes(rss),
                pss.get(f[0]).map(|p| bytes(*p)).unwrap_or_default(),
                if sw > 0.0 { bytes(sw) } else { String::new() },
                f[0].to_string(),
                f[1].to_string(),
                who.map(|w| w.0).unwrap_or_default(),
            ])
            .link(format!("pid:{}", f[0]))
            .weight(rss),
        );
    }
    rows.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    rows.truncate(200);
    let mut own: Vec<Row> = by.into_iter().map(|((n, l), (b, c))| Row::new([n, bytes(b), c.to_string()]).link(l).weight(b)).collect();
    own.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    d.table("owners", "Service và container nào dùng", "systemd-cgtop -m", s.st("ps"), &["Tên", "RAM", "Tiến trình"], own);
    d.table(
        "procs",
        "Tiến trình nào dùng",
        "ps aux --sort=-rss",
        s.st("ps"),
        &["Lệnh", "RAM", "Phần riêng (PSS)", "Swap", "PID", "User", "Thuộc về"],
        rows,
    );

    let mut kills = Vec::new();
    for l in s.get("oom").lines() {
        let Some(x) = l.split_once("Killed process ") else { continue };
        let (pid, rest) = x.1.split_once(" (").unwrap_or((x.1, ""));
        let name = rest.split(')').next().unwrap_or("");
        let rss = rest.split_once("anon-rss:").map(|x| num(x.1.split("kB").next().unwrap_or("")) * 1024.0).unwrap_or(0.0);
        kills.push(Row {
            at: iso(l),
            ..Row::new([
                format!("{name} ({pid})"),
                bytes(rss),
                if l.contains("Memory cgroup") { "chạm giới hạn riêng của nó" } else { "cả máy hết RAM" }.to_string(),
            ])
            .sev(Crit)
            .weight(rss)
        });
    }
    kills.reverse();
    if !kills.is_empty() {
        d.note(Crit, "oom", format!("{} lần có tiến trình bị kill vì hết RAM trong 7 ngày qua, gần nhất là {}.", kills.len(), kills[0].cells[0]));
    }
    d.table(
        "oom",
        "Bị kill vì hết RAM",
        "journalctl -k | grep 'Killed process'",
        if s.root { s.st("oom") } else { Partial },
        &["Tiến trình", "Lúc đó đang dùng", "Lý do"],
        kills,
    );
    d.table(
        "sys",
        "Thiết lập kernel",
        "sysctl vm",
        GOT,
        &["Tên", "Giá trị"],
        s.get("sys").lines().filter_map(|l| l.split_once('=')).map(|(k, v)| Row::new([format!("vm.{k}"), v.to_string()])).collect(),
    );
    d.text("info", "Toàn bộ số liệu", "cat /proc/meminfo", GOT, "conf", s.get("info"));
}

/// Each time the machine started, as the journal remembers it
fn boots(json: &str) -> Vec<Row> {
    let list: Vec<serde_json::Value> = serde_json::from_str(json.trim()).unwrap_or_default();
    let when = |b: &serde_json::Value, k: &str| b[k].as_i64().map(|us| us / 1_000_000);
    list.iter()
        .rev()
        .take(10)
        .filter_map(|b| {
            let (from, to) = (when(b, "first_entry")?, when(b, "last_entry")?);
            let stay = if b["index"] == 0 { "đang chạy".into() } else { stayed((to - from) as f64) };
            Some(Row { at: Some(from), ..Row::new(["bật máy".to_string(), String::new(), String::new(), stay]) }.tag("boot"))
        })
        .collect()
}

pub fn os(s: &Secs, d: &mut Detail) {
    let rel: HashMap<&str, &str> = s.get("rel").lines().filter_map(|l| l.split_once('=')).map(|(k, v)| (k, v.trim_matches('"').trim())).collect();
    let g = |k: &str| rel.get(k).copied().unwrap_or("");
    d.title = "Hệ điều hành và lịch sử".into();
    d.some("Hệ điều hành", g("PRETTY_NAME"));
    d.some("Kernel", &format!("{} ({})", g("kernel"), g("arch")));
    d.some(
        "Máy",
        &format!("{} {}", g("machine"), if g("virt").is_empty() || g("virt") == "none" { String::new() } else { format!("(ảo hóa {})", g("virt")) }),
    );
    let up = num(g("uptime").split(' ').next().unwrap_or(""));
    d.fact("Đã chạy", span(up));
    d.moment("Bật máy lúc", s.now.saturating_sub(up as i64));
    d.moment("Giờ trên server", s.now);
    let clock: HashMap<&str, &str> = s.good("clock").lines().filter_map(|l| l.split_once('=')).collect();
    if let Some(z) = clock.get("Timezone") {
        d.fact("Múi giờ", *z);
    }
    if let Some(n) = clock.get("NTPSynchronized") {
        d.fact("Đồng bộ giờ", if *n == "yes" { "đang đồng bộ" } else { "không đồng bộ" }).severity = if *n == "yes" { FINE } else { Warn };
        if *n != "yes" {
            d.note(Warn, "", "Đồng hồ server không được đồng bộ. Lệch giờ làm hỏng log, chứng chỉ và đăng nhập hai lớp.");
        }
    }
    if g("reboot") == "1" {
        d.note(Warn, "changed", "Đã cài bản cập nhật cần khởi động lại máy mới có tác dụng.");
    }
    let wait: Vec<&str> = s.get("updates").lines().filter(|l| !l.trim().is_empty()).collect();
    d.some("Cập nhật đang chờ", &wait.join(" "));

    // What changed lately: the first question in most incidents
    let mut log: Vec<Row> = s
        .get("etc")
        .split('\0')
        .filter_map(|l| {
            let f: Vec<&str> = l.trim_start_matches('\n').splitn(4, '|').collect();
            (f.len() == 4 && !f[3].ends_with(".cache")).then(|| {
                Row::new([f[3].to_string(), "file cấu hình".to_string(), f[1].to_string()])
                    .link(format!("file:{}", f[3]))
                    .at(num(f[0]) as i64)
                    .tag("file")
            })
        })
        .collect();
    let shift = s.get("who").lines().nth(1).and_then(|l| l.split(' ').nth(1)).and_then(|z| iso(&format!("1970-01-01T00:00:00{z}"))).unwrap_or(0);
    for l in s.get("pkgs").lines() {
        let f: Vec<&str> = l.split_whitespace().collect();
        if f.len() >= 6 && matches!(f[2], "install" | "upgrade" | "remove") {
            // dpkg writes the server's own local time
            let at = iso(&format!("{}T{}", f[0], f[1])).map(|t| t + shift).unwrap_or(0);
            let what = match f[2] {
                "install" => "cài gói",
                "remove" => "gỡ gói",
                _ => "nâng cấp gói",
            };
            log.push(
                Row::new([
                    format!(
                        "{} {}",
                        f[3].split(':').next().unwrap_or(""),
                        if f[2] == "upgrade" { format!("{} → {}", f[4], f[5]) } else { f[5].replace("<none>", "") }
                    ),
                    what.into(),
                    "root".into(),
                ])
                .at(at)
                .tag("pkg"),
            );
        }
    }
    log.sort_by_key(|r| std::cmp::Reverse(r.at));
    log.truncate(400);
    let day = log.iter().filter(|r| r.tag == "file" && r.at.unwrap_or(0) > s.now - 86400).count();
    if day > 0 {
        d.note(Info, "changed", format!("{day} file trong /etc vừa đổi trong 24 giờ qua."));
    }
    d.table(
        "changed",
        "Vừa thay đổi (14 ngày)",
        "find /etc -mtime -14; cat /var/log/dpkg.log",
        if s.root { s.st("etc") } else { Partial },
        &["Cái gì", "Loại", "Chủ"],
        log,
    );

    let mut last: Vec<Row> = s
        .get("last")
        .lines()
        .filter(|l| !l.trim().is_empty() && !l.starts_with("wtmp"))
        .map(|l| {
            let (f, rest) = words(l, 3);
            if f[0] == "reboot" {
                let (at, stay) = visit(words(rest, 1).1, s.zone);
                return Row { at, ..Row::new(["bật máy".to_string(), String::new(), String::new(), stay]) }.tag("boot");
            }
            let (ip, (at, stay)) = (f[2], visit(rest, s.zone));
            Row { at, ..Row::new([f[0].to_string(), ip.to_string(), f[1].to_string(), stay]) }
                .link(if ip.parse::<std::net::IpAddr>().is_ok() && ip != "0.0.0.0" { format!("peer:{ip}") } else { String::new() })
                .tag("login")
        })
        .collect();
    let now: Vec<&str> = s.get("now").lines().filter(|l| !l.trim().is_empty()).collect();
    if !now.is_empty() {
        d.fact("Đang có người", now.iter().map(|l| l.split_whitespace().next().unwrap_or("")).collect::<Vec<_>>().join(", "));
    }
    // Without wtmp the log of sshd knows, and that is not for everybody to read.
    let journal = s.has("came");
    if journal {
        let seen = came(s.get("came")).into_iter().map(|(at, c)| {
            let link = if c[1].is_empty() { String::new() } else { format!("peer:{}", c[1]) };
            Row { at: Some(at), ..Row::new(c) }.link(link).tag("login")
        });
        last.extend(seen);
        // Somebody else only sees when their own log begins.
        if s.root && last.iter().all(|r| r.tag != "boot") {
            last.extend(boots(s.get("boots")));
        }
        last.sort_by_key(|r| std::cmp::Reverse(r.at));
    }
    let st = match s.st(if journal { "came" } else { "last" }) {
        GOT if journal && s.root && last.iter().all(|r| r.tag != "login") => {
            d.note(Info, "logins", format!("{SILENT}, nên không biết được ai đã vào."));
            Partial
        }
        GOT if journal && !s.root => {
            if last.iter().any(|r| r.tag == "login") {
                Partial
            } else {
                Denied
            }
        }
        x => x,
    };
    let dated = last.iter().any(|r| r.at.is_some());
    d.table(
        "logins",
        "Ai đã đăng nhập",
        if journal { "journalctl -t sshd -t sshd-session -t login" } else { "last -F -w -i" },
        st,
        &["User", "Từ máy", if journal { "Vào bằng" } else { "Terminal" }, if dated { "Ở lại" } else { "Khi nào" }],
        last,
    );
    let mut from: BTreeMap<&str, (usize, std::collections::BTreeSet<&str>, i64)> = BTreeMap::new();
    for l in s.get("failed").lines() {
        // Each refused attempt leaves one of these lines
        let user = ["Invalid user ", "authenticating user ", "Failed password for invalid user ", "Failed password for "]
            .iter()
            .rev()
            .find_map(|k| l.split_once(k))
            .map(|x| x.1.split(' ').next().unwrap_or(""))
            .unwrap_or("");
        let f: Vec<&str> = l.split_whitespace().collect();
        let ip = f.iter().find(|x| x.parse::<std::net::IpAddr>().is_ok()).copied().unwrap_or("");
        if !ip.is_empty() {
            let e = from.entry(ip).or_default();
            e.0 += 1;
            if !user.is_empty() {
                e.1.insert(user);
            }
            e.2 = e.2.max(iso(l).unwrap_or(0));
        }
    }
    let mut bad: Vec<Row> = from
        .into_iter()
        .map(|(ip, (n, u, at))| {
            Row::new([ip.to_string(), n.to_string(), u.into_iter().take(12).collect::<Vec<_>>().join(", ")])
                .link(format!("peer:{ip}"))
                .weight(n as f64)
                .at(at)
                .sev(if n >= 5 { Warn } else { FINE })
        })
        .collect();
    bad.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    if let Some(r) = bad.first().filter(|r| r.weight >= 5.0) {
        d.note(Warn, "failed", format!("{} đã thử đăng nhập SSH không được {} lần trong 24 giờ qua.", r.cells[0], r.cells[1]));
    }
    let silent = s.st("failed") == GOT && s.get("failed").lines().any(|l| l == "silent");
    if silent && s.root {
        d.note(Info, "failed", format!("{SILENT}, nên không biết được có ai dò mật khẩu hay không."));
    }
    d.table(
        "failed",
        "Đăng nhập SSH không được (24 giờ)",
        "journalctl -t sshd -t sshd-session --since -24h",
        if s.root && !silent { s.st("failed") } else { Partial },
        &["Từ máy", "Số lần", "User đã thử"],
        bad,
    );
    let sudo = s
        .get("sudo")
        .lines()
        .rev()
        .filter_map(|l| {
            let (a, cmd) = l.split_once("COMMAND=")?;
            let user = a.split(": ").nth(1)?.split_whitespace().next()?;
            Some(Row {
                at: iso(l),
                ..Row::new([redact::args(cmd), user.to_string(), a.split_once("USER=").and_then(|x| x.1.split(' ').next()).unwrap_or("").to_string()])
            })
        })
        .collect();
    d.table(
        "sudo",
        "Lệnh sudo gần đây (7 ngày)",
        "journalctl -t sudo",
        if s.root { s.st("sudo") } else { Partial },
        &["Lệnh", "Ai gõ", "Chạy bằng quyền"],
        sudo,
    );

    let keys: HashMap<&str, &str> =
        s.get("keys").lines().filter_map(|l| l.split_once(' ')).map(|(n, p)| (p.trim_end_matches("/.ssh/authorized_keys"), n)).collect();
    let (may, able) = rights::sudo(s.get("sudoers"), &rights::People::new(s));
    let mut roots = Vec::new();
    let users = s
        .get("users")
        .lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.split(':').collect();
            if f.len() < 7 {
                return None;
            }
            if f[2] == "0" {
                roots.push(f[0].to_string());
            }
            let shell = !f[6].ends_with("nologin") && !f[6].ends_with("false") && !f[6].ends_with("sync");
            let mut power: Vec<&str> = s
                .get("groups")
                .lines()
                .filter_map(|g| g.split_once(':'))
                .filter(|(g, r)| HIGH.contains(g) && r.rsplit(':').next().unwrap_or("").split(',').any(|u| u == f[0]))
                .map(|x| x.0)
                .collect();
            if able.contains(&f[0]) && !power.contains(&"sudo") {
                power.push("sudo");
            }
            let n = keys.get(f[5]).copied().unwrap_or("0");
            shell.then(|| {
                Row::new([
                    f[0].to_string(),
                    f[2].to_string(),
                    power.join(", "),
                    if n == "0" { String::new() } else { format!("{n} khóa") },
                    f[5].to_string(),
                    f[6].to_string(),
                ])
                .link(if n == "0" { format!("dir:{}", f[5]) } else { format!("file:{}/.ssh/authorized_keys", f[5]) })
                .tag(if f[2] == "0" || !power.is_empty() { "admin" } else { "" })
            })
        })
        .collect();
    if roots.len() > 1 {
        d.note(Crit, "users", format!("Có {} tài khoản mang quyền root (uid 0): {}.", roots.len(), roots.join(", ")));
    }
    d.table("users", "Tài khoản đăng nhập được", "cat /etc/passwd", GOT, &["User", "UID", "Quyền cao", "Khóa SSH", "Thư mục nhà", "Shell"], users);
    if s.has("sudoers") {
        if let Some(r) = may.iter().find(|r| r.tag == "any") {
            d.note(Crit, "sudoers", format!("Tài khoản nào cũng làm được mọi việc bằng quyền root qua sudo, vì {} cho phép.", r.cells[3]));
        }
        let closed = s.get("sudoers").lines().any(|l| l.starts_with('?'));
        let st = match (closed, may.is_empty()) {
            (true, true) => Denied,
            (true, false) => Partial,
            _ => s.st("sudoers"),
        };
        d.table("sudoers", "Ai được dùng sudo", "cat /etc/sudoers /etc/sudoers.d/*", st, &["Ai", "Được chạy gì", "Hỏi mật khẩu", "Khai báo ở"], may);
    }

    let mut jobs: Vec<Row> = s
        .good("timers")
        .lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.split_whitespace().collect();
            let unit = f.last().filter(|x| x.ends_with(".service"))?;
            let next = if f[0] == "-" { "không hẹn".to_string() } else { f[..4.min(f.len())].join(" ") };
            Some(Row::new([unit.trim_end_matches(".service").to_string(), next, "systemd timer".into()]).link(format!("svc:{unit}")).tag("timer"))
        })
        .collect();
    jobs.extend(s.get("cron").lines().filter_map(|l| {
        let (file, line) = l.split_once(':')?;
        let n = if line.trim_start().starts_with('@') { 1 } else { 5 };
        let (when, cmd) = words(line, n);
        Some(Row::new([redact::args(cmd), when.join(" "), file.to_string()]).link(format!("file:{file}")).tag("cron"))
    }));
    d.table("jobs", "Việc chạy theo giờ", "systemctl list-timers; cat /etc/cron.d/*", s.st("cron"), &["Việc", "Khi nào", "Khai báo ở"], jobs);
    let down: Vec<Row> = s
        .good("failedunits")
        .lines()
        .filter_map(|l| {
            let (f, rest) = words(l, 4);
            f[0].contains('.').then(|| {
                Row::new([f[0].to_string(), rest.to_string()])
                    .link(if f[0].ends_with(".service") { format!("svc:{}", f[0]) } else { String::new() })
                    .sev(Crit)
            })
        })
        .collect();
    if !down.is_empty() {
        d.note(
            Crit,
            "units",
            format!(
                "{} unit đang hỏng: {}.",
                down.len(),
                down.iter().take(4).map(|r| r.cells[0].trim_end_matches(".service")).collect::<Vec<_>>().join(", ")
            ),
        );
    }
    d.table("units", "Unit đang hỏng", "systemctl --failed", s.st("failedunits"), &["Unit", "Mô tả"], down);
    d.text("kernel", "Cảnh báo của kernel", "journalctl -k -p warning", if s.root { s.st("kernel") } else { Partial }, "log", s.get("kernel"));
    d.table(
        "mods",
        "Module kernel đang nạp",
        "lsmod",
        GOT,
        &["Module", "Dung lượng", "Đang được dùng"],
        s.get("mods")
            .lines()
            .filter_map(|l| {
                let f: Vec<&str> = l.split(' ').collect();
                (f.len() == 3).then(|| Row::new([f[0].to_string(), bytes(num(f[1])), f[2].to_string()]).weight(num(f[1])))
            })
            .collect(),
    );
}
