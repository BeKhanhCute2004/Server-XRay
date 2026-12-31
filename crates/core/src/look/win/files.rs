//! Folders, files, and what fills a drive

use super::*;
use crate::look::fs::{family, hex_view, is_log, level, MAX_ROWS, PAGE};
use crate::redact::Veil;

/// A link, or a folder in which another drive is mounted
const LINK: u32 = 0x400;

/// What Windows remembers about a file besides its content, as far as it matters
pub(super) fn marks(a: u32) -> String {
    let all = [(0x2, "ẩn"), (0x4, "hệ thống"), (0x1, "chỉ đọc"), (0x800, "nén"), (0x4000, "mã hóa"), (0x1000, "không ở trên máy này")];
    all.iter().filter(|m| a & m.0 != 0).map(|m| m.1).collect::<Vec<_>>().join(", ")
}

/// What somebody may do, from the bits Windows keeps
fn may(bits: i64) -> String {
    let r = bits as u32;
    if r & 0x1000_0000 != 0 || r & 0x1F_01FF == 0x1F_01FF {
        return "toàn quyền".into();
    }
    if r & 0x3_01BF == 0x3_01BF {
        return "đọc, chạy, sửa, xóa".into();
    }
    let all = [
        (0x8000_0001, "đọc"),
        (0x2000_0020, "chạy"),
        (0x4000_0002, "ghi"),
        (0x4, "ghi nối"),
        (0x1_0040, "xóa"),
        (0x4_0000, "đổi quyền"),
        (0x8_0000, "giành quyền sở hữu"),
    ];
    let list: Vec<&str> = all.iter().filter(|m| r & m.0 != 0).map(|m| m.1).collect();
    if list.is_empty() {
        "chỉ xem được thuộc tính".into()
    } else {
        list.join(", ")
    }
}

/// Groups anybody with an account belongs to
const ANYBODY: [&str; 4] = ["S-1-1-0", "S-1-5-11", "S-1-5-32-545", "S-1-5-7"];

/// Who owns it and who may do what. Tells the ones that can change it although they are nobody in particular.
fn rights(s: &Secs, path: &str, d: &mut Detail) -> Vec<String> {
    let host = s.host();
    let short = |who: &str| person(who, host).replace("BUILTIN\\", "");
    let (mut rows, mut open) = (vec![], vec![]);
    for l in lines(s.good("acl")) {
        if l.s(0) == "owner" {
            d.some("Chủ", &short(l.s(1)));
            continue;
        }
        let allows = l.s(0) == "Allow";
        let (can, inherited, only_below) = (may(l.n(2) as i64), l.yes(3), l.n(5) as u32 & 2 != 0);
        let bits = l.n(2) as i64 as u32;
        if allows && !only_below && ANYBODY.contains(&l.s(6)) && (bits & 0x1000_0000 != 0 || bits & 0x4000_0000 != 0 || bits & 0x2 != 0) {
            open.push(short(l.s(1)));
        }
        let below = if only_below { " (chỉ cho những gì bên trong)" } else { "" };
        rows.push(
            Row::new([
                short(l.s(1)),
                if allows { format!("{can}{below}") } else { format!("bị cấm: {can}{below}") },
                if inherited { "theo thư mục chứa nó" } else { "đặt riêng ở đây" }.into(),
            ])
            .tag(if allows { "" } else { "drop" })
            .sev(if allows { FINE } else { Info }),
        );
    }
    rows.dedup_by(|a, b| a.cells == b.cells);
    d.table("acl", "Ai được làm gì", format!("icacls \"{}\"", back(path)), s.st("acl"), &["Ai", "Được", "Từ đâu"], rows);
    open.dedup();
    open
}

/// Nothing is there, it is not a folder, or it is not for this account to see. True when there is nothing more to say.
fn shut(s: &Secs, path: &str, d: &mut Detail) -> bool {
    match s.st("self") {
        GOT => return false,
        GroupStatus::Missing => d.found = false,
        st => d.table("entries", "Bên trong", format!("dir /a \"{}\"", back(path)), st, &HEAD, vec![]),
    }
    true
}
const HEAD: [&str; 3] = ["Tên", "Dung lượng", "Thuộc tính"];

fn drives(s: &Secs, d: &mut Detail) {
    d.title = "Các ổ đĩa".into();
    let rows: Vec<Row> = lines(s.good("drives"))
        .map(|l| {
            let (all, free) = (l.n(2), l.n(3));
            let letter = l.s(0).trim_end_matches('\\');
            let kind = match l.s(4) {
                "Fixed" => "ổ trong máy",
                "Removable" => "ổ rời",
                "Network" => "ổ mạng",
                "CDRom" => "ổ đĩa quang",
                x => x,
            };
            let full = if all > 0.0 { (all - free) / all * 100.0 } else { 0.0 };
            let name = if l.s(5).is_empty() { letter.to_string() } else { format!("{letter} {}", l.s(5)) };
            let size = if all > 0.0 { format!("{} trên {}", bytes(all - free), bytes(all)) } else { String::new() };
            Row::new([name, size, format!("{kind} {}", l.s(1)).trim().to_string()])
                .link(format!("dir:{letter}/"))
                .weight(all - free)
                .tag("mount")
                .sev(if full >= 90.0 && l.s(4) == "Fixed" { Crit } else { FINE })
        })
        .collect();
    for r in rows.iter().filter(|r| !r.cells[1].is_empty()) {
        let letter = r.cells[0].split(' ').next().unwrap_or("");
        let f = d.fact(&format!("Ổ {letter}"), r.cells[1].clone());
        (f.severity, f.link) = (r.severity, r.cells[2].starts_with("ổ trong máy").then(|| format!("mnt:{letter}")));
    }
    d.table("entries", "Các ổ đĩa", "Get-PSDrive -PSProvider FileSystem", s.st("drives"), &HEAD, rows);
}

pub fn dir(s: &Secs, path: &str, d: &mut Detail) {
    if path == "/" {
        return drives(s, d);
    }
    d.title = back(path);
    if shut(s, path, d) {
        return;
    }
    let me = first(s, "self");
    if me.s(0) == "file" {
        d.moved = Some(format!("file:{path}"));
        return;
    }
    let base = path.trim_end_matches('/');
    let (mut dirs, mut files, mut newest, mut total) = (0, 0, (0, ""), 0);
    let mut rows = Vec::new();
    for l in lines(s.get("list")) {
        if l.s(0) == "total" {
            total = l.n(1) as usize;
        }
        if !matches!(l.s(0), "d" | "f") || l.0.len() < 5 {
            continue;
        }
        let (folder, marked, name, to) = (l.s(0) == "d", l.n(3) as u32, l.s(4), l.s(5));
        let full = format!("{base}/{name}");
        // Files that were compressed or moved to the cloud carry the same mark as a link, but lead nowhere.
        let linked = marked & LINK != 0 && !to.is_empty();
        let tag = match (folder, linked) {
            (true, true) if to.contains("Volume{") => "mount",
            (_, true) => "link",
            (true, _) => "dir",
            _ => family(&full),
        };
        dirs += folder as usize;
        files += !folder as usize;
        if !folder && l.t(2) > newest.0 {
            newest = (l.t(2), name);
        }
        rows.push(
            Row::new([
                if linked { format!("{name} → {to}") } else { name.into() },
                if folder { String::new() } else { bytes(l.n(1)) },
                marks(marked),
            ])
            .link(format!("{}:{full}", if folder { "dir" } else { "file" }))
            .weight(if folder { 0.0 } else { l.n(1) })
            .at(l.t(2))
            .tag(tag),
        );
    }
    rows.sort_by_cached_key(|r| (!r.link.as_deref().unwrap_or("").starts_with("dir:"), r.cells[0].to_lowercase()));
    let all = total.max(rows.len());
    rows.truncate(MAX_ROWS);
    d.fact("Số mục", if total > 0 { format!("{total}") } else { format!("{dirs} thư mục, {files} file") });
    let open = rights(s, path, d);
    d.some("Thuộc tính", &marks(me.n(1) as u32));
    d.some("Liên kết tới", me.s(4));
    d.moment("Thêm bớt lần cuối", me.t(3));
    d.moment("Tạo lúc", me.t(2));
    let v = first(s, "fs");
    if v.n(2) > 0.0 {
        let letter = v.s(0).trim_end_matches('\\');
        d.fact("Nằm trên", format!("{letter} ({})", v.s(1))).link = Some(format!("mnt:{letter}"));
        d.fact("Ổ còn trống", format!("{} trên {}", bytes(v.n(3)), bytes(v.n(2))));
    }
    if all > rows.len() {
        d.note(Info, "entries", format!("Thư mục có {all} mục, chỉ hiện {} mục đầu.", rows.len()));
    }
    if !open.is_empty() {
        d.note(Info, "acl", format!("{} tạo và sửa được file ở đây, tức là tài khoản nào trên server cũng làm được.", open.join(", ")));
    }
    if newest.0 > s.now - 86400 && newest.0 <= s.now + 60 {
        d.note(Info, "entries", format!("{} vừa sửa cách đây {}.", newest.1, span((s.now - newest.0) as f64)));
    }
    let acl = d.parts.pop();
    d.table("entries", "Bên trong", format!("dir /a \"{}\"", back(path)), s.st("list"), &HEAD, rows);
    d.parts.extend(acl);
}

pub fn size(s: &Secs, path: &str, d: &mut Detail) {
    d.title = back(path);
    let (raw, base) = (s.get("sizes"), path.trim_end_matches('/'));
    d.found = s.st("sizes") != GroupStatus::Missing;
    let mut rows: Vec<Row> = lines(raw)
        .filter_map(|l| match l.s(0) {
            "." => Some(Row::new(["tất cả".to_string(), bytes(l.n(1))]).weight(l.n(1)).tag("all")),
            "in" => Some(Row::new([l.s(2).to_string(), bytes(l.n(1))]).link(format!("dir:{base}/{}", slashes(l.s(2)))).weight(l.n(1)).tag("dir")),
            _ => None,
        })
        .collect();
    rows.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    rows.truncate(MAX_ROWS);
    let st = if raw.lines().any(|l| l == "cut") { Timeout } else { s.st("sizes") };
    let command = format!("robocopy \"{}\" C:\\khong-co /L /S /XJ /BYTES /NFL /NDL", back(path));
    d.table("sizes", "Dung lượng từng thư mục", command, st, &["Thư mục", "Dung lượng"], rows);
}

pub fn big(s: &Secs, path: &str, d: &mut Detail) {
    d.title = back(path);
    let raw = s.get("big");
    d.found = s.st("big") != GroupStatus::Missing;
    let host = s.host();
    let rows: Vec<Row> = lines(raw)
        .filter(|l| l.s(0) == "f")
        .map(|l| {
            let p = slashes(l.s(4));
            Row::new([l.s(4).to_string(), bytes(l.n(1)), person(l.s(3), host).replace("BUILTIN\\", "")])
                .link(format!("file:{p}"))
                .weight(l.n(1))
                .at(l.t(2))
                .tag(family(&p))
        })
        .collect();
    if let Some(n) = lines(raw).find(|l| l.s(0) == "n").map(|l| l.n(1)).filter(|n| *n > 0.0) {
        d.fact("File trên 20 MB", n.to_string());
    }
    let st = if raw.lines().any(|l| l == "cut") { Timeout } else { s.st("big") };
    let command = format!("robocopy \"{}\" C:\\khong-co /L /S /XJ /MIN:20971520 /FP", back(path));
    d.table("big", "File lớn nhất", command, st, &["File", "Dung lượng", "Chủ"], rows);
}

/// Letters of the old code page for Western Europe, where they differ from Unicode
const OLD: &str = "€\u{81}‚ƒ„…†‡ˆ‰Š‹Œ\u{8d}Ž\u{8f}\u{90}‘’“”•–—˜™š›œ\u{9d}žŸ";

/// Text the way Windows programs write it, and how it is written. None for anything else.
pub(super) fn letters(b: &[u8]) -> Option<(String, &'static str)> {
    let wide = |b: &[u8]| String::from_utf16_lossy(&b.as_chunks::<2>().0.iter().map(|x| u16::from_le_bytes(*x)).collect::<Vec<_>>());
    if let Some(b) = b.strip_prefix(&[0xFF, 0xFE]) {
        return Some((wide(b), "chữ, UTF-16"));
    }
    if let Some(b) = b.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        return Some((decode(b), "chữ, UTF-8 có BOM"));
    }
    let head = &b[..b.len().min(8000)];
    if head.contains(&0) {
        // A page from the middle of a file in UTF-16 has no mark in front, but every other byte of plain text is zero.
        let zeros = |at: usize| head.iter().skip(at).step_by(2).filter(|x| **x == 0).count();
        return (head.len() > 7 && zeros(1) * 10 > head.len() * 3 && zeros(0) * 50 < head.len()).then(|| (wide(b), "chữ, UTF-16"));
    }
    match std::str::from_utf8(b) {
        Ok(t) => return Some((t.into(), if t.is_ascii() { "chữ" } else { "chữ, UTF-8" })),
        // A page may end in the middle of a letter, and begin in one.
        Err(_) => {
            let from = b.iter().take(3).take_while(|x| **x & 0xC0 == 0x80).count();
            match std::str::from_utf8(&b[from..]) {
                Ok(t) => return Some((t.into(), "chữ, UTF-8")),
                Err(e) if e.error_len().is_none() => {
                    return Some((String::from_utf8_lossy(&b[from..from + e.valid_up_to()]).into_owned(), "chữ, UTF-8"))
                }
                _ => {}
            }
        }
    }
    let old: Vec<char> = OLD.chars().collect();
    Some((b.iter().map(|&x| if (0x80..0xA0).contains(&x) { old[x as usize - 0x80] } else { x as char }).collect(), "chữ, bảng mã cũ (ANSI)"))
}

/// Who made a program, and whether Windows trusts the signature on it
pub(super) fn maker(s: &Secs, d: &mut Detail) {
    let v = first(s, "version");
    d.some("Là gì", v.s(0));
    d.some("Của hãng", v.s(1));
    d.some("Bản", v.s(3));
    if !s.has("sign") {
        return;
    }
    let g = first(s, "sign");
    let by = g.s(1).split(',').next().unwrap_or("").trim_start_matches("CN=").trim_matches('"').to_string();
    match g.s(0) {
        "" => {}
        "Valid" => d.some("Chữ ký số", &format!("hợp lệ, của {by}")),
        "NotSigned" => {
            d.fact("Chữ ký số", "không có");
        }
        "HashMismatch" => {
            d.fact("Chữ ký số", "sai: file đã bị sửa sau khi ký").severity = Crit;
            d.note(Crit, "", format!("File này đã bị sửa sau khi {by} ký. Có thể là bản bị cài thêm mã độc."));
        }
        x => d.fact("Chữ ký số", format!("có, nhưng Windows chưa tin ({x})")).severity = Warn,
    }
}

pub fn file(s: &Secs, path: &str, raw: bool, d: &mut Detail) {
    d.title = back(path);
    match s.st("self") {
        GOT => {}
        GroupStatus::Missing => return d.found = false,
        st => return d.text("body", "Nội dung", format!("type \"{}\"", back(path)), st, "conf", ""),
    }
    let me = first(s, "self");
    if me.s(0) == "dir" {
        d.moved = Some(format!("dir:{path}"));
        return;
    }
    let size = me.n(5);
    let mut part = Part {
        id: "body".into(),
        title: "Nội dung".into(),
        status: s.st("body"),
        command: format!("type \"{}\"", back(path)),
        table: None,
        text: None,
    };
    let mut kind = "nhị phân";
    if s.code("body") == Some(32) {
        d.note(
            Info,
            "body",
            "Một chương trình đang khóa file này nên Windows không cho ai khác đọc. Hay gặp với file dữ liệu của database và của chính Windows.",
        );
    }
    if s.st("body") == GOT {
        let mut l = s.get("body").trim_start_matches('\n').lines();
        let head = Line(l.next().unwrap_or("").split('\t').collect());
        let b = base64(l.next().unwrap_or(""));
        let page = head.n(1) as u64;
        let (body, lang, masked) = match letters(&b) {
            None => (hex_view(&b), "hex", 0),
            Some((text, how)) => {
                kind = how;
                // A page from the middle of a file starts with its first whole line.
                let text = if page > 0 { text.split_once('\n').map_or(text.clone(), |x| x.1.into()) } else { text };
                if text.contains("PRIVATE KEY-----") {
                    d.note(Warn, "body", "Đây là khóa bí mật. Xem bảng \"Ai được làm gì\" để chắc là chỉ đúng người đọc được.");
                }
                let (body, masked) = if raw { (text, 0) } else { redact::file(path, &text) };
                (body, if is_log(path) { "log" } else { "conf" }, masked)
            }
        };
        if lang == "log" {
            let bad = body.lines().filter(|l| level(l) == Crit).count();
            if bad > 0 {
                d.note(Warn, "body", format!("{bad} dòng báo lỗi trong phần đang xem."));
            }
        }
        part.text = Some(Text { body: body.replace("\r\n", "\n"), lang: lang.into(), masked, page, pages: (size as u64).div_ceil(PAGE) });
    }
    if let Some(to) = Some(me.s(6)).filter(|x| !x.is_empty()) {
        d.fact("Liên kết tới", to).link = Some(format!("file:{}", slashes(to))).filter(|x| super::path(&x[5..]));
    }
    d.fact("Loại", kind);
    maker(s, d);
    d.fact("Dung lượng", if size < 1024.0 { format!("{size:.0} byte") } else { format!("{} ({size:.0} byte)", bytes(size)) });
    d.some("Thuộc tính", &marks(me.n(1) as u32));
    let open = rights(s, path, d);
    d.moment("Sửa nội dung", me.t(3));
    d.moment("Tạo lúc", me.t(2));
    d.moment("Đọc gần nhất", me.t(4));
    d.some("SHA-256", s.good("sum").trim());
    for l in lines(s.good("held")).take(6) {
        d.fact("Đang chạy thành", format!("{} ({})", l.s(1), l.s(0))).link = Some(format!("pid:{}", l.s(0)));
    }
    let from = values(s.get("zone"));
    if from.get("ZoneId").is_some_and(|z| *z >= "3") {
        let url = from.get("HostUrl").map(|u| format!(" ({})", u.split('?').next().unwrap_or(u))).unwrap_or_default();
        d.note(Info, "", format!("File này được tải từ internet về{url}."));
    }
    if !open.is_empty() {
        d.note(Warn, "acl", format!("{} sửa được file này, tức là tài khoản nào trên server cũng sửa được.", open.join(", ")));
    }
    if me.t(3) > s.now - 86400 && me.t(3) <= s.now {
        d.note(Info, "", format!("Vừa được sửa cách đây {}.", span((s.now - me.t(3)) as f64)));
    }
    d.parts.insert(0, part);
}

pub fn grep(s: &Secs, (path, text): (&str, &str), raw: bool, d: &mut Detail) {
    d.title = format!("\"{text}\"");
    d.found = s.st("self") != GroupStatus::Missing;
    let folder = first(s, "self").s(0) != "file";
    let top = format!("{}\\", back(path).trim_end_matches('\\'));
    let command =
        format!("findstr {}/i /n /l /c:\"{text}\" \"{}\"", if folder { "/s " } else { "" }, if folder { format!("{top}*") } else { back(path) });
    d.fact("Tìm trong", back(path)).link = Some(format!("{}:{path}", if folder { "dir" } else { "file" }));
    d.fact("Cách tìm", "đúng nguyên chữ, không phân biệt hoa thường");
    let (mut hits, mut read, mut shut, mut late) = (vec![], 0.0, 0.0, false);
    for l in lines(s.get("hits")) {
        match l.s(0) {
            "read" => read = l.n(1),
            "shut" => shut = l.n(1),
            "cut" => late = true,
            _ if l.0.len() > 2 => hits.push(l),
            _ => {}
        }
    }
    let mut masked = 0;
    let mut hide = |name: &str, line: &str| {
        let mut veil = Veil::torn(name);
        let shown = if raw { line.trim().to_string() } else { veil.line(line.trim()) };
        masked += veil.hidden;
        shown
    };
    if folder {
        let rows: Vec<Row> = hits
            .iter()
            .map(|l| {
                let (name, full) = (l.s(0).get(top.len()..).unwrap_or(l.s(0)), slashes(l.s(0)));
                Row::new([name.to_string(), l.s(1).into(), hide(name, l.s(2))]).tag(family(&full)).link(format!("file:{full}"))
            })
            .collect();
        let files = hits.iter().map(|l| l.s(0)).collect::<HashSet<_>>().len();
        d.fact("Khớp", if rows.is_empty() { "không có dòng nào".into() } else { format!("{} dòng trong {files} file", rows.len()) });
        d.table("hits", "Dòng khớp", command, s.st("hits"), &["File", "Dòng", "Nội dung"], rows);
    } else {
        let body: Vec<String> = hits.iter().map(|l| format!("{}:{}", l.s(1), hide(path, l.s(2)))).collect();
        d.fact("Khớp", if body.is_empty() { "không có dòng nào".into() } else { format!("{} dòng", body.len()) });
        let text = Text { body: body.join("\n"), lang: "grep".into(), masked, ..Default::default() };
        d.parts.push(Part { id: "hits".into(), title: "Dòng khớp".into(), status: s.st("hits"), command, table: None, text: Some(text) });
    }
    if folder && read > 0.0 {
        d.fact("Đã đọc", format!("{read} file"));
    }
    if hits.len() >= 1000 {
        d.note(Info, "hits", "Quá nhiều dòng khớp, chỉ hiện 1000 dòng đầu. Tìm chữ dài hơn hoặc thư mục hẹp hơn.");
    } else if late || s.st("hits") == Timeout {
        d.note(Info, "hits", "Tìm chưa hết đã phải dừng để khỏi nặng server, nên có thể còn sót. Chọn thư mục hẹp hơn để tìm hết.");
    }
    if shut > 0.0 {
        d.note(Info, "hits", format!("Có {shut} file hoặc thư mục không được phép đọc, nên chưa tìm trong đó."));
    }
}

/// What takes room without anybody having put it there
fn known(path: &str) -> &'static str {
    let p = path.to_ascii_lowercase();
    let ends = |x: &str| p.ends_with(x);
    if ends("pagefile.sys") || ends("swapfile.sys") {
        "bộ nhớ ảo của Windows"
    } else if ends("hiberfil.sys") {
        "chỗ dành cho ngủ đông"
    } else if ends("memory.dmp") || ends("minidump") {
        "ảnh bộ nhớ lúc Windows chết màn xanh"
    } else if ends("$recycle.bin") {
        "thùng rác của mọi tài khoản"
    } else if ends("windows.old") {
        "bản Windows trước khi nâng cấp"
    } else if ends("softwaredistribution\\download") {
        "bản cập nhật đã tải về"
    } else if ends("temp") {
        "file tạm của các service"
    } else if ends("winevt\\logs") {
        "Event Log"
    } else if ends("inetpub\\logs") || ends("logfiles") {
        "log của IIS và các service"
    } else if ends("\\wer") {
        "báo cáo lỗi của chương trình"
    } else {
        "log của Windows"
    }
}

pub fn mnt(s: &Secs, place: &str, d: &mut Detail) {
    let shown = back(place);
    d.title = format!("Phân vùng {shown}");
    if s.st("vol") != GOT {
        d.found = s.st("vol") != GroupStatus::Missing;
        return d.table("eats", "Windows dùng chỗ vào việc gì", "Get-Volume", s.st("vol"), &["Cái gì", "Dung lượng", "Số file"], vec![]);
    }
    let v = first(s, "vol");
    let (all, free) = (v.n(0), v.n(1));
    let pct = if all > 0.0 { ((all - free) / all * 100.0).ceil().min(100.0) } else { 0.0 };
    d.fact("Đã dùng", format!("{} trên {} ({pct:.0}%)", bytes(all - free), bytes(all))).severity = if pct >= 90.0 {
        Crit
    } else if pct >= 80.0 {
        Warn
    } else {
        FINE
    };
    d.fact("Còn trống", bytes(free));
    d.some("Kiểu", v.s(2));
    d.some("Tên ổ", v.s(3));
    if v.n(4) > 0.0 {
        d.fact("Cỡ mỗi khối", bytes(v.n(4)));
    }
    let on: Vec<String> = s.good("disks").lines().filter_map(|l| l.split(['#', ',']).nth(1)).map(String::from).collect();
    for l in lines(s.good("models")).filter(|l| on.iter().any(|x| x == l.s(0))) {
        d.fact("Nằm trên ổ", format!("ổ {} ({}, {})", l.s(0), l.s(1), bytes(l.n(2)))).link = Some(format!("disk:disk{}", l.s(0)));
    }
    let uses: Vec<&str> = [(5, "ổ cài Windows"), (6, "ổ khởi động"), (7, "có pagefile")].iter().filter(|x| v.yes(x.0)).map(|x| x.1).collect();
    d.some("Vai trò", &uses.join(", "));
    if v.yes(9) {
        d.fact("Nén", "có");
    }
    if pct >= 90.0 {
        d.note(Crit, "eats", format!("Ổ {shown} chỉ còn {} trống. Hết chỗ thì Windows và các chương trình trên đó sẽ lỗi.", bytes(free)));
    }
    if v.yes(8) {
        d.note(Crit, "", "Windows đánh dấu ổ này có lỗi (dirty bit). Lần khởi động tới sẽ chạy chkdsk, có thể rất lâu.");
    }
    let mut rows: Vec<Row> = lines(s.get("eats"))
        .filter(|l| l.n(1) > 0.0)
        .map(|l| {
            let p = slashes(l.s(3));
            Row::new([format!("{} ({})", l.s(3), known(l.s(3))), bytes(l.n(1)), l.s(2).to_string()])
                .link(format!("{}:{p}", if l.s(0) == "d" { "dir" } else { "file" }))
                .weight(l.n(1))
                .tag(l.s(0))
        })
        .collect();
    let (mut room, mut copies) = (None, vec![]);
    for l in lines(s.good("shadows")) {
        match l.s(0) {
            "room" => room = Some((l.n(2), l.n(3))),
            _ => copies.push(l.t(1)),
        }
    }
    if let Some((held, most)) = room.filter(|x| x.0 > 0.0) {
        // Without a limit Windows writes the largest number there is.
        let most = if most > all { "không giới hạn".to_string() } else { format!("tối đa {}", bytes(most)) };
        d.fact("Shadow copy", format!("{} bản, chiếm {}, {most}", copies.len(), bytes(held)));
        rows.push(Row::new(["Shadow copy (bản chụp cũ của cả ổ)".to_string(), bytes(held), copies.len().to_string()]).weight(held).tag("shadow"));
    }
    if let Some(at) = copies.iter().min() {
        d.moment("Shadow copy cũ nhất", *at);
    }
    rows.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    d.table("eats", "Windows dùng chỗ vào việc gì", "vssadmin list shadowstorage", s.st("eats"), &["Cái gì", "Dung lượng", "Số file"], rows);
}
