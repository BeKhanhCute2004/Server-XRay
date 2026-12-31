//! The machine itself: Windows and what happened to it, processors, memory, drives

use super::*;
use crate::win::why;
use std::collections::BTreeMap;

/// Names of the machines a hypervisor makes up
pub(super) fn made_up(text: &str) -> bool {
    let t = text.to_ascii_lowercase();
    ["virtual", "vmware", "qemu", "kvm", "xen", "hvm", "google", "amazon", "bochs"].iter().any(|x| t.contains(x))
}

pub fn disk(s: &Secs, arg: &str, d: &mut Detail) {
    let no = arg.trim_start_matches("disk");
    d.title = format!("Ổ đĩa {no}");
    if s.st("disk") == GroupStatus::Missing {
        d.found = false;
        return;
    }
    let me = first(s, "disk");
    let h = first(s, "health");
    let model = if me.s(0).is_empty() { h.s(0) } else { me.s(0) };
    let spins = h.s(1) == "3";
    d.some(
        "Loại",
        match (h.s(1), h.s(2)) {
            _ if made_up(model) => "ổ ảo do máy chủ ảo hóa cấp",
            (_, "16") => "ổ ghép (Storage Spaces)",
            (_, "8") => "ổ ghép (RAID)",
            (_, "17") => "SSD NVMe",
            ("4", _) => "SSD",
            ("3", _) => "HDD quay",
            _ => "",
        },
    );
    d.some("Model", model);
    d.some("Số serial", me.s(1));
    d.some("Dung lượng", &if me.n(2) > 0.0 { bytes(me.n(2)) } else { String::new() });
    let bus = match h.s(2) {
        "1" => "SCSI",
        "3" => "ATA",
        "6" => "Fibre Channel",
        "7" => "USB",
        "8" => "RAID",
        "9" => "iSCSI",
        "10" => "SAS",
        "11" => "SATA",
        "14" | "15" => "ảo",
        "17" => "NVMe",
        _ => me.s(3),
    };
    d.some("Cách nối", bus);
    let (a, b) = (first(s, "d1"), first(s, "d2"));
    let ticks = b.n(11) - a.n(11);
    if a.0.len() > 12 && ticks > 0.0 {
        let (dt, x) = (ticks / 1e7, |i: usize| (b.n(i) - a.n(i)).max(0.0));
        d.fact("Đang đọc", format!("{}/s ({:.0} lệnh)", bytes(x(1) / dt), x(3) / dt));
        d.fact("Đang ghi", format!("{}/s ({:.0} lệnh)", bytes(x(2) / dt), x(4) / dt));
        let busy = ((1.0 - x(5) / ticks) * 100.0).clamp(0.0, 100.0);
        d.fact("Bận", format!("{busy:.0}% thời gian")).severity = if busy > 90.0 {
            Crit
        } else if busy > 70.0 {
            Warn
        } else {
            FINE
        };
        let orders = x(7) + x(9);
        if orders > 0.0 {
            let wait = (x(6) + x(8)) / b.n(12).max(1.0) / orders * 1000.0;
            d.fact("Mỗi lệnh phải chờ", format!("{wait:.1} ms"));
            if wait > if spins { 50.0 } else { 20.0 } && orders / dt > 5.0 {
                d.note(Warn, "io", format!("Mỗi lệnh đọc ghi chờ {wait:.0} ms, chậm hơn bình thường."));
            }
        }
        d.fact("Đang xếp hàng", format!("{} lệnh", b.n(10)));
        d.fact("Từ lúc bật máy", format!("đọc {}, ghi {}", bytes(b.n(1)), bytes(b.n(2))));
        if busy > 90.0 {
            d.note(Crit, "io", format!("Ổ bận {busy:.0}% thời gian. Chương trình đang phải chờ ổ đĩa."));
        }
    }
    let health = match h.s(3) {
        "0" => "tốt",
        "1" => "có cảnh báo",
        "2" => "hỏng",
        _ => "",
    };
    d.some("Windows đánh giá", health);
    if matches!(h.s(3), "1" | "2") || h.s(4).split(',').any(|x| x == "5") {
        d.note(Crit, "", "Windows báo ổ này sắp hỏng hoặc đã có lỗi. Sao lưu và thay ổ sớm.");
    }
    let w = first(s, "wear");
    if w.n(0) > 0.0 {
        d.fact("Nhiệt độ", format!("{}°C", w.n(0))).severity = if w.n(0) > 60.0 { Warn } else { FINE };
    }
    if !w.s(1).is_empty() && !spins && !made_up(model) {
        d.fact("Đã mòn", format!("{}%", w.n(1))).severity = if w.n(1) > 80.0 { Warn } else { FINE };
    }
    if w.n(2) > 0.0 {
        d.fact("Đã chạy", format!("{:.0} giờ", w.n(2)));
    }
    if w.n(4) + w.n(6) > 0.0 {
        d.note(Crit, "", format!("Ổ có {} lần đọc và {} lần ghi hỏng không sửa được.", w.n(4), w.n(6)));
    }

    let letters: HashMap<&str, &str> = s.good("letters").lines().filter_map(|l| l.split_once('\t')).collect();
    let volumes: Vec<Line> = lines(s.good("vols")).collect();
    let mut rows =
        vec![Row::new([format!("Ổ {no}"), "ổ".into(), bytes(me.n(2)), String::new(), String::new(), String::new()]).weight(me.n(2)).tag("disk")];
    let mut taken = 0.0;
    for p in lines(s.good("parts")) {
        let letter = letters.get(p.s(0)).copied().unwrap_or("");
        let vol = volumes.iter().find(|v| !letter.is_empty() && v.s(0).trim_end_matches('\\') == letter);
        taken += p.n(2);
        let kind = match p.s(1) {
            x if x.ends_with("System") => "phân vùng khởi động (EFI)",
            x if x.ends_with("Basic Data") || x.contains("Installable File System") => "phân vùng",
            x if x.contains("Logical Disk") => "phân vùng động (LDM)",
            _ => "phân vùng dành cho Windows",
        };
        let (all, free) = vol.map(|v| (v.n(3), v.n(4))).unwrap_or_default();
        let full = if all > 0.0 { (all - free) / all * 100.0 } else { 0.0 };
        rows.push(
            Row::new([
                format!(
                    "  Phân vùng {}{}",
                    p.s(0).rsplit('#').next().unwrap_or(""),
                    vol.map(|v| v.s(1)).filter(|x| !x.is_empty()).map(|x| format!(" ({x})")).unwrap_or_default()
                ),
                kind.into(),
                bytes(p.n(2)),
                vol.map(|v| v.s(2)).unwrap_or("").into(),
                letter.into(),
                if all > 0.0 { format!("{} ({full:.0}%)", bytes(all - free)) } else { String::new() },
            ])
            .link(if letter.is_empty() { String::new() } else { format!("mnt:{letter}") })
            .weight(p.n(2))
            .tag("part")
            .sev(if full >= 90.0 {
                Crit
            } else if full >= 80.0 {
                Warn
            } else {
                FINE
            }),
        );
    }
    if me.n(2) - taken > 1e9 && s.st("parts") == GOT {
        d.note(Info, "parts", format!("Còn {} trên ổ chưa chia cho phân vùng nào.", bytes(me.n(2) - taken)));
    }
    d.table(
        "parts",
        "Phân vùng và nơi gắn",
        format!("Get-Partition -DiskNumber {no}"),
        s.st("parts"),
        &["Tên", "Loại", "Dung lượng", "Kiểu", "Gắn ở", "Đã dùng"],
        rows,
    );

    let p = Procs::read(s);
    let gap = (num(s.line("gap")) / 1000.0).max(0.01);
    let mut now: Vec<Row> = lines(s.good("io"))
        .filter_map(|l| {
            let was = p.get(l.n(0) as u32).filter(|x| x.pid > 0 && !p.visit.contains(&x.pid))?;
            let (r, w) = ((l.n(1) - was.read).max(0.0) / gap, (l.n(2) - was.written).max(0.0) / gap);
            let all = l.n(1) + l.n(2);
            (all > 0.0).then(|| {
                Row::new([was.name.to_string(), was.pid.to_string(), format!("{}/s", bytes(r)), format!("{}/s", bytes(w)), bytes(all)])
                    .link(format!("pid:{}", was.pid))
                    .weight(r + w + all * 1e-9)
                    .tag(if r + w > 0.0 { "now" } else { "" })
            })
        })
        .collect();
    now.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    now.truncate(60);
    d.table(
        "io",
        "Ai đang đọc ghi (mọi ổ và cả mạng)",
        "Get-Process | sort IO",
        s.st("io"),
        &["Tiến trình", "PID", "Đọc", "Ghi", "Từ lúc chạy"],
        now,
    );

    // Events name the drive as \Device\Harddisk1\DR1, or not at all.
    let of_it = |l: &&str| !l.contains("Harddisk") || l.contains(&format!("Harddisk{no}\\")) || l.contains(&format!("Harddisk{no} "));
    let events: String = s.good("kernel").lines().filter(of_it).collect::<Vec<_>>().join("\n");
    let of = |source: &str, id: &str| lines(&events).filter(|l| l.s(2) == source && id.split(' ').any(|x| x == l.s(3))).count();
    let bad = of("disk", "7 11 15 51 52 154") + of("Ntfs", "55 98 137 140") + of("Microsoft-Windows-Ntfs", "55 98 137 140");
    if bad > 0 {
        d.note(Crit, "kernel", format!("Windows ghi nhận {bad} lỗi đọc ghi ổ đĩa trong 30 ngày qua."));
    }
    let slow = of("disk", "153") + ["storahci", "stornvme", "storport", "iaStorA", "vhdmp"].iter().map(|x| of(x, "129")).sum::<usize>();
    if slow > 0 {
        d.note(Warn, "kernel", format!("Có {slow} lần ổ đĩa trả lời quá chậm nên Windows phải gửi lại lệnh, trong 30 ngày qua."));
    }
    if of("volmgr", "46 49 161") > 0 {
        d.note(Info, "kernel", "Windows chưa ghi được file dump khi gặp màn xanh, thường vì pagefile quá nhỏ hoặc nằm ở ổ khác.");
    }
    d.text(
        "kernel",
        "System log nói gì về ổ đĩa (30 ngày)",
        "Get-WinEvent System | ? ProviderName -match 'disk|ntfs|volmgr'",
        s.st("kernel"),
        "log",
        &journal(&events, s.zone),
    );
}

pub fn cpu(s: &Secs, d: &mut Detail) {
    d.title = "CPU".into();
    let chips: Vec<Line> = lines(s.good("chip")).collect();
    if let Some(c) = chips.first() {
        d.fact("Model", if chips.len() > 1 { format!("{} x {}", chips.len(), c.s(0).trim()) } else { c.s(0).trim().into() });
        let (real, all) = (chips.iter().map(|c| c.n(1)).sum::<f64>(), chips.iter().map(|c| c.n(2)).sum::<f64>());
        d.fact("Số nhân", if real < all { format!("{all} (từ {real} nhân thật)") } else { all.to_string() });
        d.fact("Tốc độ", if c.n(4) < c.n(3) * 0.9 { format!("{} MHz trên tối đa {}", c.n(4), c.n(3)) } else { format!("{} MHz", c.n(3)) });
    }
    let box_ = first(s, "box");
    let unreal = made_up(&format!("{} {}", box_.s(0), box_.s(1)));
    if s.st("box") == GOT {
        d.fact(
            "Ảo hóa",
            if unreal { format!("máy ảo ({} {})", box_.s(0), box_.s(1)) } else { format!("không, máy thật ({} {})", box_.s(0), box_.s(1)) },
        );
    }
    // Shares of the time between two looks: busy, programs, Windows itself, interrupts
    let before: HashMap<&str, Line> = lines(s.good("a1")).map(|l| (l.s(0), l)).collect();
    let mut shares: Vec<(&str, [f64; 4])> = lines(s.good("a2"))
        .filter_map(|b| {
            let a = before.get(b.s(0))?;
            let all = b.n(5) - a.n(5);
            let x = |i: usize| ((b.n(i) - a.n(i)) / all * 100.0).clamp(0.0, 100.0);
            let (busy, inside, wires) = (100.0 - x(1), x(2), x(3) + x(4));
            (all > 0.0).then(|| (b.s(0), [busy, (busy - inside).max(0.0), (inside - wires).max(0.0), wires]))
        })
        .collect();
    shares.sort_by_key(|x| x.0.parse::<u32>().unwrap_or(u32::MAX));
    let cores = shares.iter().filter(|x| x.0 != "_Total").count().max(1) as f64;
    if let Some((_, t)) = shares.iter().find(|x| x.0 == "_Total") {
        d.fact("Đang dùng", format!("{:.0}%", t[0])).severity = if t[0] > 90.0 { Warn } else { FINE };
        d.fact("Chia ra", format!("chương trình {:.0}%, kernel {:.0}%, ngắt {:.0}%", t[1], t[2], t[3]));
        if t[3] > 20.0 {
            d.note(Warn, "", format!("Ngắt phần cứng chiếm {:.0}% CPU. Thường do driver card mạng hay ổ đĩa.", t[3]));
        }
        if t[2] > 40.0 && t[2] > t[1] {
            d.note(Info, "", format!("Kernel dùng {:.0}% CPU, nhiều hơn cả chương trình.", t[2]));
        }
    }
    let (q1, q2) = (first(s, "q1"), first(s, "q2"));
    if s.st("q2") == GOT {
        let line = q2.n(0);
        d.fact("Đang xếp hàng chờ CPU", format!("{line} luồng")).severity = if line > cores * 2.0 { Warn } else { FINE };
        if line > cores * 2.0 {
            d.note(Warn, "procs", format!("{line} luồng đang xếp hàng chờ {cores} nhân. Máy thiếu CPU."));
        }
        let dt = (q2.n(4) - q1.n(4)) / q2.n(5).max(1.0);
        if dt > 0.0 {
            d.fact("Chuyển việc", format!("{:.0} lần mỗi giây", (q2.n(1) - q1.n(1)).max(0.0) / dt));
        }
        d.fact("Đang có", format!("{} tiến trình, {} luồng", q2.n(2), q2.n(3)));
    }
    let plan = match s.line("power") {
        "381b4222-f694-41f0-9685-ff5bb260df2e" => "Balanced",
        "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c" => "High performance",
        "a1841308-3541-4fab-bc81-f71556f20b4a" => "Power saver",
        "e9a42b02-d5df-448d-aa00-03f14749eb61" => "Ultimate performance",
        "" => "",
        _ => "tự đặt",
    };
    d.some("Chế độ điện", plan);
    if plan == "Power saver" || plan == "Balanced" && !unreal && s.st("box") == GOT {
        d.note(Info, "", format!("Chế độ điện đang là {plan}, CPU không chạy hết tốc độ. Server thường để High performance."));
    }
    let rows = shares.iter().filter(|x| x.0 != "_Total").map(|(n, t)| {
        Row::new([format!("Nhân {n}"), format!("{:.0}%", t[0]), format!("{:.0}%", t[1]), format!("{:.0}%", t[2]), format!("{:.0}%", t[3])])
            .weight(t[0])
            .sev(if t[0] > 90.0 { Warn } else { FINE })
    });
    d.table(
        "cores",
        "Từng nhân",
        "Get-Counter '\\Processor(*)\\% Processor Time'",
        s.st("a2"),
        &["Nhân", "Đang dùng", "Chương trình", "Kernel", "Ngắt"],
        rows.collect(),
    );

    let p = Procs::read(s);
    let sums = |part: &str| -> (f64, HashMap<u32, f64>) {
        let mut now = 0.0;
        let mut all = HashMap::new();
        for l in lines(s.good(part)) {
            match l.s(0) {
                "now" => now = l.n(1),
                pid => {
                    all.insert(num(pid) as u32, l.n(1));
                }
            }
        }
        (now, all)
    };
    let ((t1, one), (t2, two)) = (sums("b1"), sums("b2"));
    let mut rows: Vec<Row> = p
        .list
        .iter()
        .filter(|x| x.pid != 0 && !p.visit.contains(&x.pid) && t2 > t1)
        .filter_map(|x| {
            let pct = (two.get(&x.pid)? - one.get(&x.pid)?).max(0.0) / (t2 - t1) * 100.0;
            (pct > 0.0).then(|| {
                Row::new([p.args(x), format!("{pct:.0}%"), x.pid.to_string(), p.user(x.pid), p.home(x.pid).0])
                    .link(format!("pid:{}", x.pid))
                    .weight(pct)
            })
        })
        .collect();
    rows.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    // WMI is busy because this look asks it.
    if let Some(r) = rows.iter().find(|r| !r.cells[0].contains("WmiPrvSE")).filter(|r| r.weight > 90.0 && cores > 1.0) {
        let text = format!("{} đang dùng trọn {:.1} nhân.", r.cells[0].chars().take(60).collect::<String>(), r.weight / 100.0);
        d.note(Info, "procs", text);
    }
    d.table("procs", "Ai đang dùng CPU", "Get-Process | sort CPU -Descending", s.st("b2"), &["Lệnh", "CPU lúc này", "PID", "User", "Thuộc về"], rows);
    let mut long: Vec<Row> = p
        .list
        .iter()
        .filter(|x| x.pid != 0 && x.cpu >= 1.0 && !p.visit.contains(&x.pid))
        .map(|x| {
            Row::new([p.args(x), span(x.cpu), x.pid.to_string(), p.user(x.pid), p.home(x.pid).0])
                .link(format!("pid:{}", x.pid))
                .weight(x.cpu)
                .at(x.born)
        })
        .collect();
    long.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    long.truncate(40);
    d.table(
        "long",
        "Dùng CPU nhiều nhất từ lúc chạy",
        "Get-Process | sort CPU -Descending",
        s.st("ps"),
        &["Lệnh", "CPU đã dùng", "PID", "User", "Thuộc về"],
        long,
    );
    let mut text = String::new();
    for (i, c) in chips.iter().enumerate() {
        text += &format!("Socket {i}{}\n  Tên: {}\n  Nhân thật: {}\n  Nhân Windows thấy: {}\n  Tốc độ tối đa: {} MHz\n  Đang chạy: {} MHz\n  Bộ nhớ đệm L3: {} KB\n", if matches!(c.s(5), "" | "None") { String::new() } else { format!(": {}", c.s(5)) }, c.s(0).trim(), c.s(1), c.s(2), c.s(3), c.s(4), c.s(6));
    }
    d.text("info", "Thông tin CPU", "Get-CimInstance Win32_Processor", s.st("chip"), "conf", &text);
}

pub fn mem(s: &Secs, d: &mut Detail) {
    d.title = "RAM".into();
    let o = first(s, "os");
    let (total, avail) = (o.n(0) * 1024.0, o.n(1) * 1024.0);
    if total == 0.0 {
        let st = s.st("os");
        return d.table(
            "split",
            "RAM đang ở đâu",
            "Get-Counter '\\Memory\\*'",
            if st == GOT { Failed } else { st },
            &["Phần", "Dung lượng", "Tỉ lệ"],
            vec![],
        );
    }
    let free = avail / total * 100.0;
    let bad = |x: f64| {
        if x < 5.0 {
            Crit
        } else if x < 10.0 {
            Warn
        } else {
            FINE
        }
    };
    d.fact("Tổng", bytes(total));
    d.fact("Còn dùng được", format!("{} ({free:.0}%)", bytes(avail))).severity = bad(free);
    if free < 10.0 {
        d.note(bad(free), "procs", format!("Chỉ còn {} RAM dùng được.", bytes(avail)));
    }
    let (mut size, mut used, mut own) = (0.0, 0.0, false);
    for l in lines(s.good("page")) {
        match l.s(0) {
            "auto" => own = l.yes(1),
            _ => (size, used) = (size + l.n(1) * 1048576.0, used + l.n(2) * 1048576.0),
        }
    }
    d.fact("Pagefile", if size > 0.0 { format!("{} trên {}", bytes(used), bytes(size)) } else { "không có".into() });
    let (a, b) = (first(s, "m1"), first(s, "m2"));
    let left = 100.0 - b.n(3) / b.n(4).max(1.0) * 100.0;
    if b.n(4) > 0.0 {
        d.fact("Đã hứa cấp (commit)", format!("{} trên {}", bytes(b.n(3)), bytes(b.n(4)))).severity = bad(left);
        if left < 10.0 {
            d.note(
                bad(left),
                "procs",
                format!(
                    "Bộ nhớ đã hứa cấp gần chạm trần ({:.0}%). Chạm trần thì chương trình xin thêm sẽ bị từ chối và lỗi, dù RAM có thể vẫn còn.",
                    100.0 - left
                ),
            );
        }
    }
    let dt = (b.n(11) - a.n(11)) / b.n(12).max(1.0);
    if dt > 0.0 {
        let per = |i: usize| (b.n(i) - a.n(i)).max(0.0) / dt * 4096.0;
        d.fact("Đang chuyển qua ổ đĩa", format!("vào {}/s, ra {}/s", bytes(per(10)), bytes(per(9))));
        if per(10) > 1e6 {
            d.note(Warn, "procs", format!("Windows đang đẩy {}/s từ RAM ra ổ đĩa. Máy thiếu RAM thật, mọi thứ sẽ chậm.", bytes(per(10))));
        }
    }
    let p = Procs::read(s);
    let alone: HashMap<u32, f64> = lines(s.good("own")).map(|l| (l.n(0) as u32, l.n(1))).collect();
    if b.0.len() > 8 {
        let programs: f64 = alone.values().sum();
        let kernel = b.n(5) + b.n(6) + b.n(7) + b.n(8);
        let cache = b.n(1) + b.n(2);
        let shared = (total - programs - kernel - cache - b.n(0)).max(0.0);
        let parts = [
            ("Chương trình đang dùng", programs, "used"),
            ("Dùng chung giữa các chương trình", shared, "shared"),
            ("Kernel và driver", kernel, "kernel"),
            ("Đệm file, trả lại được khi cần", cache, "cache"),
            ("Trống hẳn", b.n(0), "free"),
        ];
        let rows =
            parts.into_iter().map(|(n, b, t)| Row::new([n.to_string(), bytes(b), format!("{:.0}%", b / total * 100.0)]).weight(b).tag(t)).collect();
        d.table(
            "split",
            "RAM đang ở đâu",
            "Get-Counter '\\Memory\\*'",
            if s.st("own") == GOT { GOT } else { Partial },
            &["Phần", "Dung lượng", "Tỉ lệ"],
            rows,
        );
    }
    let mut rows = Vec::new();
    let mut by: BTreeMap<(String, String), (f64, usize)> = BTreeMap::new();
    for x in p.list.iter().filter(|x| x.pid != 0 && x.ram > 0.0 && !p.visit.contains(&x.pid)) {
        let home = p.home(x.pid);
        let mine = alone.get(&x.pid).copied();
        let e = by.entry(if home.1.is_empty() { (x.name.to_string(), String::new()) } else { home.clone() }).or_default();
        *e = (e.0 + mine.unwrap_or(x.ram), e.1 + 1);
        rows.push(
            Row::new([p.args(x), bytes(x.ram), mine.map(bytes).unwrap_or_default(), bytes(x.private), x.pid.to_string(), p.user(x.pid), home.0])
                .link(format!("pid:{}", x.pid))
                .weight(x.ram),
        );
    }
    rows.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    rows.truncate(200);
    let mut own_rows: Vec<Row> = by.into_iter().map(|((n, l), (b, c))| Row::new([n, bytes(b), c.to_string()]).link(l).weight(b)).collect();
    own_rows.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    d.table("owners", "Service và chương trình nào dùng", "Get-Process | group Name", s.st("ps"), &["Tên", "RAM", "Tiến trình"], own_rows);
    d.table(
        "procs",
        "Tiến trình nào dùng",
        "Get-Process | sort WS -Descending",
        s.st("ps"),
        &["Lệnh", "RAM", "Phần riêng", "Đã xin", "PID", "User", "Thuộc về"],
        rows,
    );

    let mut out = Vec::new();
    for l in lines(s.good("out")) {
        // "...: sqlservr.exe (2152) consumed 4300595200 bytes, w3wp.exe (4312) consumed ..." in whatever language Windows speaks
        let words: Vec<&str> = l.s(4).split_whitespace().collect();
        for (i, w) in words.iter().enumerate().filter(|x| x.1.to_ascii_lowercase().ends_with(".exe")) {
            let pid = words.get(i + 1).map(|x| x.trim_matches(['(', ')'])).unwrap_or("");
            let held = words[i + 1..].iter().skip(1).take(4).map(|x| num(&x.replace([',', '.'], ""))).find(|n| *n > 1e6).unwrap_or(0.0);
            if pid.parse::<u32>().is_ok() {
                out.push(Row::new([format!("{w} ({pid})"), bytes(held), "Windows báo gần cạn bộ nhớ".to_string()]).at(l.t(0)).weight(held).sev(Crit));
            }
        }
    }
    if let Some(r) = out.first() {
        d.note(Crit, "oom", format!("Windows từng báo gần cạn bộ nhớ trong 30 ngày qua, lúc đó dùng nhiều nhất là {}.", r.cells[0]));
    }
    d.table(
        "oom",
        "Windows từng báo cạn bộ nhớ",
        "Get-WinEvent System | ? Id -eq 2004",
        s.st("out"),
        &["Tiến trình", "Lúc đó đang dùng", "Lý do"],
        out,
    );
    let chips = lines(s.good("chips"))
        .map(|l| {
            Row::new([
                l.s(0).to_string(),
                bytes(l.n(1)),
                if l.n(2) > 0.0 { format!("{} MHz", l.n(2)) } else { String::new() },
                format!("{} {}", l.s(3), if l.s(4) == "None" { "" } else { l.s(4) }).trim().to_string(),
            ])
            .weight(l.n(1))
        })
        .collect();
    d.table("chips", "Thanh RAM", "Get-CimInstance Win32_PhysicalMemory", s.st("chips"), &["Khe", "Dung lượng", "Tốc độ", "Hãng"], chips);
    let mut sys = vec![Row::new(["Cỡ pagefile".to_string(), if own { "Windows tự chỉnh".into() } else { "đặt tay".to_string() }])];
    sys.extend(lines(s.good("page")).filter(|l| l.s(0) != "auto").map(|l| {
        Row::new([
            l.s(0).to_string(),
            format!("{} đang dùng, cao nhất {}, trên {}", bytes(l.n(2) * 1048576.0), bytes(l.n(3) * 1048576.0), bytes(l.n(1) * 1048576.0)),
        ])
    }));
    d.table("sys", "Pagefile", "Get-CimInstance Win32_PageFileUsage", s.st("page"), &["Tên", "Giá trị"], sys);
}

/// "2,2026-01-05T03:00:00,PT1H,0,1,True": when a task starts
pub(super) fn when(raw: &str) -> String {
    let every = |x: &str| {
        // ISO 8601: PT15M, PT1H30M, P1D
        let mut out = String::new();
        let (mut n, mut time) = (String::new(), false);
        for c in x.chars() {
            match c {
                '0'..='9' => n.push(c),
                'T' => time = true,
                'P' => {}
                _ => {
                    let unit = match (c, time) {
                        ('D', _) => "ngày",
                        ('H', _) => "giờ",
                        ('M', true) => "phút",
                        ('M', _) => "tháng",
                        ('S', _) => "giây",
                        _ => "",
                    };
                    out += &format!(" {} {unit}", std::mem::take(&mut n));
                }
            }
        }
        out.trim().to_string()
    };
    let one = |t: &str| {
        let f: Vec<&str> = t.split(',').collect();
        let g = |i: usize| f.get(i).copied().unwrap_or("");
        let at = g(1).get(11..16).unwrap_or("");
        let rep = if g(2).is_empty() { String::new() } else { format!(", cứ {} một lần", every(g(2))) };
        let off = if g(5) == "False" { " (đang tắt)" } else { "" };
        let base = match g(0) {
            "0" => "khi có event trong Event Log".to_string(),
            "1" => format!("một lần, {} lúc {at}", g(1).get(..10).unwrap_or("")),
            "2" if num(g(4)) > 1.0 => format!("{} ngày một lần lúc {at}", g(4)),
            "2" => format!("hằng ngày lúc {at}"),
            "3" => {
                let days = num(g(3)) as u32;
                let names = ["Chủ nhật", "thứ Hai", "thứ Ba", "thứ Tư", "thứ Năm", "thứ Sáu", "thứ Bảy"];
                let on: Vec<&str> = names.iter().enumerate().filter(|(i, _)| days >> i & 1 == 1).map(|x| *x.1).collect();
                format!("{} lúc {at}", if on.len() == 7 { "hằng ngày".into() } else { on.join(", ") })
            }
            "4" | "5" => format!("hằng tháng lúc {at}"),
            "6" => "khi máy rảnh".into(),
            "7" => "ngay khi được tạo".into(),
            "8" => "khi bật máy".into(),
            "9" => "khi có người đăng nhập".into(),
            "11" => "khi có người vào hoặc ra khỏi phiên".into(),
            _ => "theo điều kiện riêng".into(),
        };
        format!("{base}{rep}{off}")
    };
    if raw.is_empty() {
        return "chỉ khi có ai gọi".into();
    }
    raw.split(';').filter(|x| !x.is_empty()).map(one).collect::<Vec<_>>().join("; ")
}

/// How a task ended, from the number Windows keeps. None: well, or not yet.
pub(super) fn ended(code: i64) -> Option<String> {
    Some(match code as u32 {
        // Not run yet, waiting, running, disabled, no more runs, ended by somebody, queued
        0 | 0x41300..=0x41308 | 0x41325 => return None,
        1 => "mã 1 (lệnh báo lỗi)".into(),
        2 => "không tìm thấy file (mã 2)".into(),
        5 => "bị từ chối quyền (mã 5)".into(),
        0x8007_0002 => "không tìm thấy file (0x80070002)".into(),
        0x8007_0005 => "bị từ chối quyền (0x80070005)".into(),
        0x8007_052E => "sai tên hoặc mật khẩu (0x8007052E)".into(),
        0xC000_013A => "bị ngắt giữa chừng (0xC000013A)".into(),
        x if x > 0xFFFF => format!("mã 0x{x:08X}"),
        x => format!("mã {x}"),
    })
}

/// "20260105", as installers write it
fn day(x: &str) -> i64 {
    match (x.len(), x.bytes().all(|b| b.is_ascii_digit())) {
        (8, true) => iso(&format!("{}-{}-{}T00:00:00", &x[..4], &x[4..6], &x[6..])).unwrap_or(0),
        _ => 0,
    }
}

/// One thing said by a drawer of events: "A service was installed in the system. Service Name: X Service File Name: Y ..."
fn between<'a>(text: &'a str, from: &str, to: &str) -> &'a str {
    text.split_once(from).map(|x| x.1.split_once(to).map_or(x.1, |y| y.0)).unwrap_or("").trim()
}

pub fn os(s: &Secs, d: &mut Detail) {
    d.title = "Hệ điều hành và lịch sử".into();
    let o = values(s.get("os"));
    let g = |k: &str| o.get(k).copied().unwrap_or("").trim();
    let build: u32 = g("build").split('.').nth(2).and_then(|x| x.parse().ok()).unwrap_or(0);
    // Windows 11 still calls itself 10 there.
    let name = if build >= 22000 { g("name").replacen("Windows 10", "Windows 11", 1) } else { g("name").into() };
    d.some("Hệ điều hành", &format!("{name} {}{}", g("release"), if g("type") == "Server Core" { " (Server Core, không có màn hình)" } else { "" }));
    d.some("Bản dựng", g("build"));
    let unreal = made_up(&format!("{} {}", g("maker"), g("model")));
    d.some("Máy", &format!("{} {}{}", g("maker"), g("model"), if unreal { " (máy ảo)" } else { "" }));
    d.some("Số serial", if unreal { "" } else { g("serial") });
    let role = match g("role") {
        "4" | "5" => "domain controller của",
        "1" | "3" => "thuộc domain",
        _ => "workgroup",
    };
    d.some("Mạng Windows", &if g("domain").is_empty() { String::new() } else { format!("{role} {}", g("domain")) });
    let boot = num(g("boot")) as i64;
    if boot > 0 {
        d.fact("Đã chạy", span((s.now - boot) as f64));
        d.moment("Bật máy lúc", boot);
    }
    d.moment("Giờ trên server", s.now);
    d.some("Múi giờ", g("zone"));
    d.moment("Cài Windows lúc", num(g("installed")) as i64);
    // The words are in the language of the server, the order of the lines is always the same.
    let clock: Vec<&str> = s.get("time").lines().map(|l| l.split_once(": ").map_or("", |x| x.1).trim()).collect();
    if s.st("time") == GOT && clock.len() > 7 {
        let lost = clock[0].starts_with('3') || clock[7].starts_with("Local CMOS") || clock[7].starts_with("Free-running");
        d.fact("Đồng bộ giờ", if lost { "không đồng bộ".into() } else { format!("với {}", clock[7].split(',').next().unwrap_or("")) }).severity =
            if lost { Warn } else { FINE };
        if lost && !unreal {
            d.note(Warn, "", "Đồng hồ server không được đồng bộ. Lệch giờ làm hỏng log, chứng chỉ và đăng nhập vào domain.");
        }
    }
    let waits: Vec<&str> = lines(s.get("waits"))
        .filter(|l| l.s(0) != "file")
        .map(|l| if l.s(0) == "update" { "bản cập nhật Windows" } else { "thành phần của Windows" })
        .collect();
    let files = lines(s.get("waits")).filter(|l| l.s(0) == "file").count();
    if !waits.is_empty() {
        d.note(Warn, "changed", format!("Windows đang chờ khởi động lại để cài xong {}.", waits.join(" và ")));
    } else if files > 0 {
        d.note(Info, "changed", format!("Có {files} file chờ lần khởi động tới mới được thay."));
    }

    // What changed lately: the first question in most incidents
    let mut log: Vec<Row> = lines(s.good("files"))
        .map(|l| {
            Row::new([l.s(1).to_string(), "file cấu hình".into(), String::new()]).link(format!("file:{}", slashes(l.s(1)))).at(l.t(0)).tag("file")
        })
        .collect();
    let since = s.now - 60 * 86400;
    let mut fixes: Vec<Row> = lines(s.good("fixes")).map(|l| Row::new([l.s(1), l.s(2), l.s(3)]).at(l.t(0))).collect();
    fixes.sort_by_key(|r| std::cmp::Reverse(r.at));
    log.extend(
        fixes
            .iter()
            .filter(|r| r.at.is_some_and(|t| t > since))
            .map(|r| Row { at: r.at, ..Row::new([r.cells[0].clone(), format!("bản vá ({})", r.cells[1]), person(&r.cells[2], "")]) }.tag("pkg")),
    );
    let mut programs: Vec<Row> = lines(s.good("programs"))
        .map(|l| {
            Row::new([l.s(1).to_string(), l.s(2).into(), l.s(3).into(), if l.n(4) > 0.0 { bytes(l.n(4) * 1024.0) } else { String::new() }])
                .at(day(l.s(0)))
        })
        .collect();
    programs.sort_by_cached_key(|r| r.cells[0].to_lowercase());
    log.extend(
        programs
            .iter()
            .filter(|r| r.at.is_some_and(|t| t > since))
            .map(|r| Row { at: r.at, ..Row::new([format!("{} {}", r.cells[0], r.cells[1]), "cài chương trình".into(), String::new()]) }.tag("pkg")),
    );
    for l in lines(s.good("news")) {
        let (name, path) = (between(l.s(4), "Service Name:", "Service File Name:"), between(l.s(4), "Service File Name:", "Service Type:"));
        if !name.is_empty() {
            log.push(Row::new([format!("{name}: {}", redact::args(path)), "service mới".into(), String::new()]).at(l.t(0)).tag("svc"));
        }
    }
    for l in lines(s.good("people")) {
        let what = match l.s(3) {
            "4720" => "tạo tài khoản",
            "4726" => "xóa tài khoản",
            "4732" => "thêm vào nhóm",
            "4733" => "bỏ khỏi nhóm",
            _ => "đặt lại mật khẩu",
        };
        let t = l.s(4);
        let by = between(t, "Account Name:", "Account Domain:");
        let rest = t.split_once("Logon ID:").map_or("", |x| x.1);
        let who = between(rest, "Account Name:", "Account Domain:");
        let group = between(rest, "Group Name:", "Group Domain:");
        let whom = if who.is_empty() || who == "-" { between(rest, "Security ID:", "Account Name:") } else { who };
        log.push(
            Row::new([
                format!("{whom} {}", if group.is_empty() { String::new() } else { format!("vào {group}") }).trim().to_string(),
                what.into(),
                by.into(),
            ])
            .at(l.t(0))
            .tag("user"),
        );
    }
    log.sort_by_key(|r| std::cmp::Reverse(r.at));
    log.truncate(400);
    let fresh = log.iter().filter(|r| r.at.unwrap_or(0) > s.now - 86400).count();
    if fresh > 0 {
        d.note(Info, "changed", format!("{fresh} thứ vừa thay đổi trong 24 giờ qua."));
    }
    d.table(
        "changed",
        "Vừa thay đổi",
        "Get-HotFix; Get-WinEvent System | ? Id -eq 7045",
        if s.root { GOT } else { Partial },
        &["Cái gì", "Loại", "Ai làm"],
        log,
    );
    if let Some(t) = fixes.first().and_then(|r| r.at).filter(|t| s.now - t > 70 * 86400) {
        d.note(
            Warn,
            "fixes",
            format!(
                "Đã {} không cài bản vá nào của Windows.",
                span((s.now - t) as f64).split(" ngày").next().map(|n| format!("{n} ngày")).unwrap_or_default()
            ),
        );
    }

    // Who came: over SSH, at the machine, over Remote Desktop. And when it was started.
    let mut came: Vec<Row> = Vec::new();
    let mut left: HashMap<&str, i64> = HashMap::new();
    let mut failed: BTreeMap<String, (f64, std::collections::BTreeSet<String>, i64)> = BTreeMap::new();
    let link = |ip: &str| if ip.parse::<std::net::IpAddr>().is_ok_and(|i| !i.is_loopback()) { format!("peer:{ip}") } else { String::new() };
    for l in lines(s.good("ssh")) {
        let (at, pid, text) = (l.t(0), l.s(1), l.s(2));
        let w: Vec<&str> = text.split(' ').collect();
        let ip = w.iter().position(|x| *x == "from").and_then(|i| w.get(i + 1)).copied().unwrap_or("");
        if text.starts_with("Accepted ") {
            let user = w.get(3).copied().unwrap_or("");
            let how = if w[1] == "publickey" { "SSH, bằng khóa" } else { "SSH, bằng mật khẩu" };
            let stay = left.get(pid).filter(|t| **t >= at).map(|t| span((t - at) as f64)).unwrap_or_default();
            came.push(Row::new([user, ip, how, &stay]).at(at).link(link(ip)).tag("login"));
        } else if text.starts_with("Failed ") || text.starts_with("Invalid user ") {
            if at > s.now - 86400 && text.starts_with("Failed ") {
                let user = text.split_once(" for ").map_or("", |x| x.1.trim_start_matches("invalid user ")).split(' ').next().unwrap_or("");
                let e = failed.entry(ip.into()).or_default();
                (e.0, e.2) = (e.0 + 1.0, e.2.max(at));
                e.1.insert(user.into());
            }
        } else {
            left.entry(pid).or_insert(at);
        }
    }
    let host = s.get("who").lines().nth(3).unwrap_or("");
    for l in lines(s.good("came")) {
        let how = match l.s(1) {
            "10" => "Remote Desktop",
            "11" => "tại máy (mật khẩu nhớ sẵn)",
            _ => "tại máy",
        };
        let ip = l.s(3).trim_start_matches('-');
        came.push(Row::new([person(l.s(2), host), ip.into(), how.into(), String::new()]).at(l.t(0)).link(link(ip)).tag("login"));
    }
    for l in lines(s.good("boots")) {
        let f: Vec<&str> = l.s(2).split('|').collect();
        let g = |i: usize| f.get(i).copied().unwrap_or("").trim();
        let (what, sev) = match l.s(1) {
            "12" => ("bật máy".to_string(), FINE),
            // Who did it, with what, and why
            "1074" => (
                format!(
                    "{} yêu cầu {}",
                    person(g(6), host),
                    if g(4).contains("power") || g(4).contains("shut") { "tắt máy" } else { "khởi động lại" }
                ),
                FINE,
            ),
            "41" | "6008" => ("máy tắt đột ngột".into(), Crit),
            _ => ("Windows chết màn xanh".into(), Crit),
        };
        let why = if l.s(1) == "1074" { g(2).to_string() } else { String::new() };
        came.push(Row::new([what, String::new(), why, String::new()]).at(l.t(0)).sev(sev).tag("boot"));
    }
    came.sort_by_key(|r| std::cmp::Reverse(r.at));
    came.dedup_by(|a, b| {
        a.tag == "boot" && a.severity == Crit && b.severity == Crit && a.cells == b.cells && (a.at.unwrap_or(0) - b.at.unwrap_or(0)).abs() < 600
    });
    let blue = came.iter().filter(|r| r.severity == Crit && r.at.unwrap_or(0) > s.now - 30 * 86400).count();
    if blue > 0 {
        d.note(Warn, "logins", format!("Máy tắt đột ngột {blue} lần trong 30 ngày qua (mất điện, treo hoặc màn xanh)."));
    }
    let now: Vec<&str> = s.good("now").lines().skip(1).filter_map(|l| l.trim_start_matches([' ', '>']).split_whitespace().next()).collect();
    if !now.is_empty() {
        d.fact("Đang có người", now.join(", "));
    }
    came.truncate(300);
    d.table(
        "logins",
        "Ai đã đăng nhập, máy bật tắt lúc nào",
        "Get-WinEvent Security | ? Id -eq 4624",
        s.st("came"),
        &["User", "Từ máy", "Vào bằng", "Ở lại"],
        came,
    );

    for l in lines(s.good("failed")) {
        let ip = if l.s(1) == "-" || l.s(1).is_empty() { "tại chính máy này" } else { l.s(1) };
        let e = failed.entry(ip.into()).or_default();
        // Windows writes down a refused password over SSH as well.
        e.0 = e.0.max(l.n(0));
        e.1.insert(l.s(2).into());
    }
    let mut bad: Vec<Row> = failed
        .into_iter()
        .map(|(ip, (n, u, at))| {
            let users: Vec<String> = u.into_iter().filter(|x| !x.is_empty() && x != "-").take(12).collect();
            Row::new([ip.clone(), n.to_string(), users.join(", ")]).link(link(&ip)).weight(n).at(at).sev(if n >= 5.0 { Warn } else { FINE })
        })
        .collect();
    bad.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    if let Some(r) = bad.first().filter(|r| r.weight >= 5.0) {
        d.note(Warn, "failed", format!("{} đã thử đăng nhập không được {} lần trong 24 giờ qua.", r.cells[0], r.cells[1]));
    }
    d.table(
        "failed",
        "Đăng nhập không được (24 giờ)",
        "Get-WinEvent Security | ? Id -eq 4625",
        s.st("failed"),
        &["Từ máy", "Số lần", "User đã thử"],
        bad,
    );

    // Accounts, and who can do more than others
    let mut power: HashMap<String, Vec<&str>> = HashMap::new();
    let mut may = Vec::new();
    for l in lines(s.good("groups")) {
        let can = match l.s(0) {
            "S-1-5-32-544" => "toàn quyền trên máy này",
            "S-1-5-32-555" => "vào bằng Remote Desktop",
            "S-1-5-32-580" => "điều khiển từ xa bằng WinRM",
            "S-1-5-32-551" => "đọc và ghi đè mọi file, để sao lưu",
            _ => "quản lý máy ảo Hyper-V",
        };
        let who = person(l.s(2), host);
        power.entry(who.to_lowercase()).or_default().push(l.s(1));
        may.push(Row::new([who, can.into(), l.s(1).into()]).tag(if l.s(0) == "S-1-5-32-544" { "admin" } else { "" }));
    }
    let server = s.good("users").trim() == "domain controller";
    let mut users: Vec<Row> = lines(if server { "" } else { s.good("users") })
        .map(|l| {
            let in_ = power.get(&l.s(0).to_lowercase()).map(|x| x.join(", ")).unwrap_or_default();
            let (on, high) = (l.yes(2), in_.contains("Admin") || l.s(1).ends_with("-500"));
            let expiry = if l.t(5) > 0 { format!("hết hạn {}", &stamp(l.t(5), s.zone)[..10]) } else { "không hết hạn".into() };
            let pass = if !l.yes(6) && on { "không bắt buộc có mật khẩu".to_string() } else { expiry };
            Row::new([l.s(0).to_string(), if on { "đang dùng được" } else { "đang khóa" }.into(), in_, pass, l.s(7).into()])
                .at(l.t(3))
                .tag(if !on {
                    "off"
                } else if high {
                    "admin"
                } else {
                    ""
                })
                .sev(if !l.yes(6) && on { Warn } else { FINE })
        })
        .collect();
    users.sort_by_key(|r| (r.tag == "off", r.tag != "admin"));
    if server {
        d.note(Info, "users", "Đây là domain controller, tài khoản nằm trong Active Directory nên không liệt kê ở đây.");
    }
    d.table(
        "users",
        "Tài khoản trên máy này",
        "Get-LocalUser",
        s.st("users"),
        &["User", "Trạng thái", "Nhóm quyền cao", "Mật khẩu", "Ghi chú"],
        users,
    );
    d.table("sudoers", "Ai có quyền cao", "net localgroup Administrators", s.st("groups"), &["Ai", "Được làm gì", "Nhóm"], may);

    let mut jobs: Vec<Row> = lines(s.good("tasks"))
        .map(|l| {
            let bad = ended(l.n(4) as i64).filter(|_| l.t(3) > 0);
            let how = match (l.yes(2), &bad) {
                (false, _) => "đang tắt".to_string(),
                (_, Some(x)) => x.clone(),
                _ if l.t(3) > 0 => "lần cuối chạy tốt".into(),
                _ => "chưa chạy lần nào".into(),
            };
            Row::new([l.s(0).trim_start_matches('\\').to_string(), when(l.s(9)), redact::args(l.s(10)), how, person(l.s(7), host)])
                .at(l.t(3))
                .tag("timer")
                .sev(if bad.is_some() && l.yes(2) { Warn } else { FINE })
        })
        .collect();
    let broken: Vec<&str> = jobs.iter().filter(|r| r.severity == Warn).map(|r| r.cells[0].rsplit('\\').next().unwrap_or("")).collect();
    if !broken.is_empty() {
        d.note(
            Warn,
            "jobs",
            format!("{} việc theo lịch chạy lần cuối bị lỗi: {}.", broken.len(), broken.iter().take(4).copied().collect::<Vec<_>>().join(", ")),
        );
    }
    jobs.extend(
        lines(s.good("start"))
            .map(|l| Row::new([l.s(0).to_string(), "khi có người đăng nhập".into(), redact::args(l.s(1)), String::new(), l.s(2).into()]).tag("cron")),
    );
    d.table(
        "jobs",
        "Việc chạy theo giờ và lúc khởi động",
        "Get-ScheduledTask",
        s.st("tasks"),
        &["Việc", "Khi nào", "Chạy gì", "Kết quả", "Bằng tài khoản"],
        jobs,
    );

    let mut down = Vec::new();
    for l in lines(s.good("units")) {
        let (lazy, code) = (l.yes(3) || l.yes(4), why(l.n(6) as u32, l.n(7) as u32));
        if lazy && code.is_none() {
            continue;
        }
        let text = code.clone().unwrap_or_else(|| "đặt tự chạy nhưng đang dừng".into());
        down.push(Row::new([l.s(0), l.s(10), text.as_str()]).link(format!("svc:{}", l.s(0))).sev(if code.is_some() { Crit } else { Warn }));
    }
    down.sort_by_key(|r| std::cmp::Reverse(r.severity));
    if !down.is_empty() {
        let names: Vec<&str> = down.iter().take(4).map(|r| r.cells[1].as_str()).collect();
        d.note(down[0].severity, "units", format!("{} service đáng lẽ phải chạy mà không chạy: {}.", down.len(), names.join(", ")));
    }
    d.table(
        "units",
        "Service không chạy được",
        "Get-Service | ? { $_.StartType -eq 'Automatic' -and $_.Status -ne 'Running' }",
        s.st("units"),
        &["Service", "Tên đầy đủ", "Lý do"],
        down,
    );

    // The same error a hundred times is one thing to know.
    /// Log, source and number, with how often, the latest time, the words and how bad
    type Same<'a> = BTreeMap<(&'a str, &'a str, &'a str), (usize, i64, &'a str, &'a str)>;
    let mut all = Same::new();
    for (log, part) in [("System", "logSystem"), ("Application", "logApplication")] {
        for l in lines(s.good(part)) {
            let e = all.entry((log, l.s(2), l.s(3))).or_insert((0, l.t(0), l.s(4), l.s(1)));
            e.0 += 1;
        }
    }
    let mut errors: Vec<Row> = all
        .into_iter()
        .map(|((log, from, id), (n, at, text, level))| {
            Row::new([from.trim_start_matches("Microsoft-Windows-").to_string(), id.into(), n.to_string(), redact::line(text, &mut 0)])
                .link(format!("evt:{log}"))
                .weight(n as f64)
                .at(at)
                .sev(if level == "1" { Crit } else { Warn })
        })
        .collect();
    errors.sort_by_key(|r| (std::cmp::Reverse(r.severity), std::cmp::Reverse(r.at)));
    d.table(
        "errors",
        "Lỗi trong Event Log (24 giờ)",
        "Get-WinEvent -FilterHashtable @{ LogName='System','Application'; Level=1,2 }",
        s.st("logSystem"),
        &["Nguồn", "Mã", "Số lần", "Nội dung"],
        errors,
    );

    // One that stands behind a port is needed, the others may be left over from long ago.
    let bound: Vec<Line> = lines(s.good("bound")).collect();
    let mut certs: Vec<Row> = lines(s.good("certs"))
        .map(|l| {
            let days = (l.t(0) - s.now) / 86400;
            let who = |x: &str| x.split(", ").find_map(|p| p.strip_prefix("CN=")).unwrap_or(x).to_string();
            let names: Vec<&str> = l.s(6).split_whitespace().collect();
            let ports: Vec<&str> = bound.iter().filter(|b| b.s(1).eq_ignore_ascii_case(l.s(4))).map(|b| b.s(0)).collect();
            Row::new([
                who(l.s(1)),
                who(l.s(2)),
                if l.yes(3) { "có" } else { "không" }.into(),
                names.iter().take(6).copied().collect::<Vec<_>>().join(", "),
                ports.join(", "),
            ])
            .at(l.t(0))
            .sev(match days {
                d if d < 14 && !ports.is_empty() => Crit,
                d if (-60..30).contains(&d) => Warn,
                _ => FINE,
            })
        })
        .collect();
    certs.sort_by_key(|r| (std::cmp::Reverse(r.severity), r.at));
    for r in certs.iter().filter(|r| r.severity > FINE).take(3) {
        let left = r.at.unwrap_or(0) - s.now;
        let text = if left < 0 {
            format!("đã hết hạn {} trước", span(-left as f64))
        } else {
            format!("còn {} là hết hạn", span(left as f64))
        };
        let used = if r.cells[4].is_empty() {
            "Không thấy port nào của HTTP.sys dùng nó, nhưng chương trình khác vẫn có thể đang dùng".into()
        } else {
            format!("Nó đang dùng cho {}", r.cells[4])
        };
        d.note(r.severity, "certs", format!("Chứng chỉ {} {text}. {used}.", r.cells[0]));
    }
    d.table(
        "certs",
        "Chứng chỉ của máy, theo ngày hết hạn",
        "Get-ChildItem Cert:\\LocalMachine\\My",
        s.st("certs"),
        &["Cấp cho", "Bên cấp", "Có khóa riêng", "Dùng cho tên", "Đang dùng ở"],
        certs,
    );
    let v = first(s, "guard");
    if s.st("guard") == GOT {
        let on = v.yes(1);
        let age = if v.t(2) > 0 { format!(", mẫu virus cập nhật {} trước", span((s.now - v.t(2)) as f64)) } else { String::new() };
        d.fact("Microsoft Defender", if on { format!("đang canh{age}") } else { "không canh".into() }).severity = if on { FINE } else { Warn };
        if !on && v.s(3) != "Passive Mode" {
            d.note(Warn, "", "Microsoft Defender đang tắt phần canh liên tục. Nếu không có phần mềm diệt virus khác thì máy không được bảo vệ.");
        }
    }
    d.table(
        "programs",
        "Chương trình đã cài",
        "Get-ItemProperty HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*",
        s.st("programs"),
        &["Tên", "Bản", "Hãng", "Dung lượng"],
        programs,
    );
    d.table("fixes", "Bản vá đã cài", "Get-HotFix", s.st("fixes"), &["Mã", "Loại", "Ai cài"], fixes);
    d.table(
        "roles",
        "Vai trò và tính năng đã bật",
        "Get-WindowsFeature | ? Installed",
        s.st("roles"),
        &["Tên"],
        s.good("roles").lines().filter(|l| !l.is_empty()).map(|l| Row::new([l])).collect(),
    );
}
