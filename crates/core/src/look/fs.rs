use super::*;
use crate::parse::{share_host, share_source, unescape, whole_disk};
use crate::redact::Veil;

pub(super) const MAX_ROWS: usize = 3000;
pub(super) const PAGE: u64 = 65536;

pub fn is_log(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or("");
    let plain = !["gz", "xz", "bz2", "zst", "journal"].iter().any(|e| name.ends_with(e));
    plain && (path.contains("/log/") || path.contains("/logs/") || name.ends_with(".log") || name.contains(".log."))
}

fn join(dir: &str, name: &str) -> String {
    format!("{}/{name}", dir.trim_end_matches('/'))
}

/// A rough family for colour and shape, from the name alone.
pub(super) fn family(path: &str) -> &'static str {
    let name = path.rsplit('/').next().unwrap_or("").to_ascii_lowercase();
    let ext = name.rsplit_once('.').map(|x| x.1).unwrap_or("");
    let is = |l: &[&str]| l.contains(&ext);
    if is_log(path)
        || name.contains(".log")
        || is(&["journal", "evtx", "etl"])
        || ["syslog", "wtmp", "btmp", "lastlog", "dmesg"].iter().any(|n| name.starts_with(n))
    {
        "log"
    } else if name.starts_with("id_") && !name.ends_with(".pub")
        || is(&["pem", "key", "crt", "cer", "p12", "pfx", "jks", "gpg"])
        || name == "shadow"
        || name == "authorized_keys"
    {
        "key"
    } else if is(&[
        "gz", "tgz", "tar", "zip", "xz", "bz2", "zst", "7z", "rar", "dump", "bak", "deb", "rpm", "iso", "qcow2", "img", "msi", "cab", "vhd", "vhdx",
    ]) {
        "archive"
    } else if is(&["db", "sqlite", "sqlite3", "mdb", "ibd", "frm", "rdb", "aof", "myd", "wal", "mdf", "ldf", "ndf", "edb"]) {
        "db"
    } else if is(&["jpg", "jpeg", "png", "gif", "webp", "svg", "mp4", "mov", "mkv", "webm", "mp3", "pdf", "ico", "woff2"]) {
        "media"
    } else if is(&[
        "sh", "py", "js", "ts", "go", "rs", "java", "php", "rb", "pl", "c", "h", "sql", "html", "css", "jar", "ps1", "psm1", "psd1", "bat", "cmd",
        "vbs", "exe", "dll", "sys", "asp", "aspx", "cs",
    ]) {
        "code"
    } else if path.starts_with("/etc/")
        || is(&[
            "conf", "cnf", "cfg", "ini", "yaml", "yml", "json", "toml", "xml", "env", "service", "timer", "socket", "rules", "list", "config", "reg",
            "inf", "rdp",
        ])
    {
        "conf"
    } else {
        "file"
    }
}

/// "4755" -> "rwsr-xr-x"
fn rwx(mode: &str) -> String {
    let m = u32::from_str_radix(mode, 8).unwrap_or(0);
    let mut s: Vec<char> = "rwxrwxrwx".chars().enumerate().map(|(i, c)| if m >> (8 - i) & 1 == 1 { c } else { '-' }).collect();
    for (bit, i, c) in [(0o4000, 2, 's'), (0o2000, 5, 's'), (0o1000, 8, 't')] {
        if m & bit != 0 {
            s[i] = if s[i] == 'x' { c } else { c.to_ascii_uppercase() };
        }
    }
    s.into_iter().collect()
}

/// The mount that holds `path`: (mount point, options, type, source)
fn mount_of(info: &str, path: &str) -> Option<(String, String, String, String)> {
    info.lines()
        .filter_map(|l| {
            let (a, b) = l.split_once(" - ")?;
            let a: Vec<&str> = a.split(' ').collect();
            let b: Vec<&str> = b.split(' ').collect();
            Some((
                unescape(a.get(4)?),
                a.get(5)?.to_string(),
                b.first()?.to_string(),
                share_source(b.get(1)?),
                b.get(2).copied().unwrap_or("").to_string(),
            ))
        })
        .filter(|(m, ..)| m == "/" || path == m || path.starts_with(&format!("{m}/")))
        // Later lines cover earlier ones at the same place.
        .fold(None, |best: Option<(String, String, String, String)>, (m, o, t, s, sup)| match &best {
            Some(b) if b.0.len() > m.len() => best,
            // A disk that hit errors turns read-only in the second list only, on newer kernels in a word of its own.
            _ => {
                let more = sup.split(',').find(|x| matches!(*x, "ro" | "emergency_ro" | "shutdown")).filter(|x| *x != "ro" || !o.starts_with("ro"));
                Some((m, more.map_or(o.clone(), |x| format!("{x},{o}")), t, s))
            }
        })
}

/// Whether the kernel stopped all writing because of an error
fn locked(options: &str) -> bool {
    options.split(',').any(|o| matches!(o, "emergency_ro" | "shutdown"))
}

pub(super) struct Item<'a> {
    pub kind: &'a str,
    pub target: &'a str,
    pub mode: &'a str,
    pub owner: String,
    pub size: f64,
    pub mtime: i64,
    pub name: &'a str,
    pub to: &'a str,
}

/// What could not even be listed: "find: '/mnt/data': Stale file handle" -> ("data", "Stale file handle")
pub(super) fn unlisted(raw: &str) -> Vec<(&str, &str)> {
    let named = |l| -> Option<(&str, &str)> {
        let l: &str = l;
        let (place, why) = l.strip_prefix("find: ").or(l.strip_prefix("stat: "))?.rsplit_once(": ")?;
        let place = place.trim_start_matches("can't stat ").trim_start_matches("cannot stat ").trim_start_matches("cannot statx ");
        Some((place.trim_matches(['\'', '"', '`']).rsplit('/').next()?, why))
    };
    raw.split(['\0', '\n']).filter_map(named).filter(|(n, _)| !n.is_empty()).collect()
}

pub(super) fn items(raw: &str) -> Vec<Item<'_>> {
    fn item<'a>(f: &[&'a str], name: &'a str, to: &'a str) -> Option<Item<'a>> {
        let kind = match f[0] {
            "directory" => "d",
            "symbolic link" => "l",
            k if k.contains("file") => "f",
            k => k.get(..1)?,
        };
        Some(Item { kind, target: f[1], mode: f[2], owner: format!("{}:{}", f[3], f[4]), size: num(f[5]), mtime: num(f[6]) as i64, name, to })
    }
    let raw = raw.trim_start_matches('\n');
    if raw.contains('\0') {
        let cells: Vec<&str> = raw.split('\0').collect();
        cells
            .as_chunks::<2>()
            .0
            .iter()
            .filter_map(|[line, to]| {
                // An error of find ends up in front of the next name.
                let mut line = *line;
                while let Some((_, rest)) = line.split_once('\n').filter(|_| line.starts_with("find: ")) {
                    line = rest;
                }
                let f: Vec<&str> = line.splitn(9, '|').collect();
                if f.len() == 9 {
                    item(&f, f[8], to)
                } else {
                    None
                }
            })
            .collect()
    } else {
        raw.lines()
            .filter_map(|l| {
                let f: Vec<&str> = l.splitn(9, '|').collect();
                if f.len() == 9 {
                    item(&f, f[8].trim_start_matches("./"), "")
                } else {
                    None
                }
            })
            .collect()
    }
}

/// A share over the network that gives no answer
struct Dead {
    kind: String,
    source: String,
    host: String,
    place: String,
}

/// "type source address place", as head.sh lists them
fn dead(list: &str) -> Vec<Dead> {
    list.lines()
        .filter_map(|l| match l.splitn(4, ' ').collect::<Vec<_>>()[..] {
            [kind, source, addr, place] => {
                let source = share_source(source);
                Some(Dead { kind: kind.into(), host: share_host(kind, &source, addr), source, place: place.into() })
            }
            _ => None,
        })
        .collect()
}

/// The path of a file inside a container starts with /proc/PID/root, which says nothing to a person.
fn seen(place: &str) -> &str {
    place.strip_prefix("/proc/").and_then(|r| r.split_once("/root/")).map_or(place, |(pid, _)| &place["/proc//root".len() + pid.len()..])
}

/// A question of this app that is still waiting for a share
pub fn ours(args: &str) -> bool {
    args.contains("stat -f -c xray ")
}

/// Whether nothing was read because the path lies on a share that gives no answer: whoever goes there waits for ever.
pub fn hung(s: &Secs, path: &str, d: &mut Detail) -> bool {
    if !s.has("hung") {
        return false;
    }
    d.title = path.into();
    let end = "Chương trình nào đụng vào cũng bị treo, kể cả ls và df, nên app dừng lại ở đây.";
    let why = s.line("why").rsplit(": ").next().unwrap_or("");
    match dead(s.get("hung")).into_iter().max_by_key(|x| x.place.len()) {
        Some(x) => {
            let place = seen(&x.place);
            let who = if x.host.is_empty() { String::new() } else { format!(" (máy {})", x.host) };
            d.note(
                Crit,
                "",
                if why.is_empty() {
                    format!("Ổ mạng {place} không trả lời{who}. {end}")
                } else {
                    format!("Ổ mạng {place} báo lỗi{who}: {why}.")
                },
            );
            if place == x.place {
                let plain = |c: char| c.is_alphanumeric() || "/._-+@:".contains(c);
                let arg = if place.chars().all(plain) { place.to_string() } else { decode(&quote(place)) };
                let first = "Kiểm tra máy đó còn chạy không và đường mạng tới nó.";
                let then = if why.is_empty() {
                    format!("Nếu nó không quay lại, umount -f -l {arg} gỡ ổ này ra, chương trình đang kẹt sẽ nhận lỗi rồi chạy tiếp.")
                } else {
                    format!("Thường phải gỡ ra rồi gắn lại: umount -l {arg}, sau đó mount như cũ.")
                };
                d.note(Info, "", format!("{first} {then}"));
                d.fact("Gắn ở", place).link = Some(format!("mnt:{place}"));
            } else {
                d.fact("Gắn trong container ở", place);
            }
            d.fact("Thiết bị", x.source);
            d.fact("Kiểu", x.kind);
        }
        None if why.is_empty() => d.note(Crit, "", format!("Đường dẫn này dẫn tới một ổ mạng không trả lời. {end}")),
        None => d.note(Crit, "", format!("Đường dẫn này dẫn tới một ổ báo lỗi: {why}.")),
    }
    if !why.is_empty() {
        d.text("why", "Server trả lời", format!("stat -f {path}"), GOT, "conf", s.get("why"));
        return true;
    }
    let rows: Vec<Row> = s
        .ps()
        .filter_map(|l| {
            let mut rest = l;
            let f: Vec<&str> = (0..5)
                .map_while(|i| {
                    rest = rest.trim_start();
                    let (a, b) = if i == 4 { (rest, "") } else { rest.split_once(' ')? };
                    rest = b;
                    Some(a)
                })
                .collect();
            (f.len() == 5).then(|| Row::new([f[4], f[0], f[2], f[3]]).link(format!("pid:{}", f[0])).sev(Warn))
        })
        .collect();
    let ours = rows.iter().filter(|r| ours(&r.cells[0])).count();
    if ours > 0 {
        d.note(Info, "stuck", format!("{ours} tiến trình stat -f -c xray là câu app đã hỏi ổ này. Kernel không cho dừng nó, nó tự hết khi ổ trả lời hoặc được gỡ ra, và app không hỏi thêm lần nào nữa."));
    }
    d.table("stuck", "Tiến trình đang kẹt", "ps -eo pid,stat,user,wchan,args", GOT, &["Lệnh", "PID", "User", "Chờ trong kernel"], rows);
    true
}

/// Whether nothing was measured because such a share lies somewhere below: these walks look at everything they pass.
pub fn blocked(s: &Secs, part: &str, title: &str, command: String, d: &mut Detail) -> bool {
    let list = dead(s.get("dead"));
    if list.is_empty() {
        return false;
    }
    let names = list.iter().take(3).map(|x| seen(&x.place)).collect::<Vec<_>>().join(", ");
    d.note(
        Crit,
        part,
        format!("Bên trong có ổ mạng không trả lời: {names}. Đi qua hết mọi file thì sẽ kẹt ở đó, nên app không làm. Hãy chọn một thư mục con khác."),
    );
    d.table(part, title, command, Timeout, &["Tên"], vec![]);
    true
}

pub fn dir(s: &Secs, path: &str, d: &mut Detail) {
    d.title = path.into();
    let me: Vec<&str> = s.line("self").split('|').collect();
    if s.st("self") != GOT || me.len() < 8 {
        d.found = !s.get("self").contains("No such file");
        if s.get("self").contains("Not a directory") {
            d.moved = Some(format!("file:{path}"));
            return;
        }
        d.table(
            "entries",
            "Bên trong",
            format!("ls -la {path}"),
            if d.found { s.st("self") } else { Failed },
            &["Tên", "Dung lượng", "Quyền", "Chủ"],
            vec![],
        );
        return;
    }
    // Inside a container, links that start with "/" lead elsewhere in the container.
    let boxed = path.starts_with("/proc/") && path.contains("/root");
    let mounts: Vec<String> = s.get("mounts").lines().filter_map(|l| l.split(' ').nth(4)).map(|m| m.replace("\\040", " ")).collect();
    let mut list = items(s.get("list"));
    let total = list.len();
    list.sort_by(|a, b| (a.kind != "d").cmp(&(b.kind != "d")).then(a.name.cmp(b.name)));
    let (mut dirs, mut files, mut broken, mut open, mut newest) = (0, 0, 0, vec![], (0, ""));
    let mut rows = Vec::new();
    for i in &list {
        let full = join(path, i.name);
        let mode = u32::from_str_radix(i.mode, 8).unwrap_or(0);
        let (tag, link) = match (i.kind, i.target) {
            ("d", _) if mounts.contains(&full) => ("mount", format!("dir:{full}")),
            ("d", _) => ("dir", format!("dir:{full}")),
            ("l", "d") => ("link", format!("dir:{full}")),
            // Not followed: busybox does not say where a link leads, and next to a share that gives no answer nobody asks.
            // Asked for as a file, a folder says so itself.
            ("l", "f" | "?" | "-") => ("link", format!("file:{full}")),
            ("l", _) => ("broken", format!("file:{full}")),
            ("f", _) => (family(&full), format!("file:{full}")),
            ("s", _) => ("sock", format!("file:{full}")),
            ("p", _) => ("pipe", format!("file:{full}")),
            _ => ("dev", format!("file:{full}")),
        };
        dirs += (i.kind == "d") as usize;
        files += (i.kind == "f") as usize;
        let mut sev = FINE;
        if tag == "broken" && i.target == "N" && !(boxed && i.to.starts_with('/')) {
            broken += 1;
            sev = Warn;
        }
        if i.kind != "l" && tag != "sock" && tag != "dev" && mode & 0o002 != 0 && mode & 0o1000 == 0 {
            open.push(i.name);
            sev = Warn;
        }
        if i.kind == "f" && i.mtime > newest.0 {
            newest = (i.mtime, i.name);
        }
        let shown = if i.kind == "d" { String::new() } else { bytes(i.size) };
        let name = if i.to.is_empty() { i.name.to_string() } else { format!("{} → {}", i.name, i.to) };
        rows.push(
            Row::new([name, shown, rwx(i.mode), i.owner.clone()])
                .link(link)
                .weight(if i.kind == "d" { 0.0 } else { i.size })
                .at(i.mtime)
                .sev(sev)
                .tag(tag),
        );
    }
    let cut = rows.len() > MAX_ROWS || s.get("list").len() > 1_990_000;
    rows.truncate(MAX_ROWS);
    let base = path.trim_end_matches('/');
    for (name, why) in unlisted(s.get("list")) {
        // Gone between two steps of the listing: nothing to say about it.
        if !why.contains("No such file") {
            d.note(if why.contains("denied") { Info } else { Crit }, "entries", format!("Không đọc được {name}: {why}."));
            rows.insert(0, Row::new([name, "", "", ""]).link(format!("dir:{}", join(path, name))).sev(Crit).tag("broken"));
        }
    }
    for x in dead(s.get("dead")) {
        let Some(name) = x.place.strip_prefix(base).and_then(|r| r.strip_prefix('/')).filter(|r| !r.is_empty() && !r.contains('/')) else { continue };
        d.note(Crit, "entries", format!("Ổ mạng {} không trả lời, nên ở đây chỉ có tên của nó.", seen(&x.place)));
        rows.insert(0, Row::new([name, "", "", ""]).link(format!("mnt:{}", x.place)).sev(Crit).tag("mount"));
    }
    d.fact(
        "Số mục",
        format!("{dirs} thư mục, {files} file{}", if total > dirs + files { format!(", {} loại khác", total - dirs - files) } else { String::new() }),
    );
    d.fact("Quyền", format!("{} ({})", rwx(me[1]), me[1]));
    d.fact("Chủ", format!("{}:{}", me[3], me[4]));
    d.moment("Thêm bớt lần cuối", num(me[5]) as i64);
    if let Some((m, opt, t, src)) = mount_of(s.get("mounts"), path).filter(|_| !boxed) {
        d.fact("Nằm trên", format!("{src} ({t})")).link =
            src.strip_prefix("/dev/").filter(|x| !x.contains('/')).map(|x| format!("disk:{}", whole_disk(x)));
        d.fact("Gắn ở", m).link = Some(format!("mnt:{m}"));
        if locked(&opt) {
            d.note(Crit, "", "Kernel gặp lỗi ổ đĩa nên đã khóa ghi phân vùng này, không ghi được gì vào đây.");
        } else if opt.split(',').any(|o| o == "ro") {
            d.note(Warn, "", "Phân vùng này đang ở chế độ chỉ đọc, không ghi được gì vào đây.");
        }
    }
    let f: Vec<&str> = s.line("fs").split_whitespace().collect();
    if f.len() >= 7 {
        d.fact("Phân vùng còn trống", format!("{} trên {}", bytes(num(f[4]) * 1024.0), bytes(num(f[2]) * 1024.0)));
    }
    if cut {
        d.note(Info, "entries", format!("Thư mục quá nhiều mục, chỉ hiện {MAX_ROWS} mục đầu."));
    }
    if !open.is_empty() {
        d.note(
            Warn,
            "entries",
            format!(
                "Ai cũng ghi được vào {}{}.",
                open[..open.len().min(3)].join(", "),
                if open.len() > 3 { format!(" và {} mục khác", open.len() - 3) } else { String::new() }
            ),
        );
    }
    if broken > 0 {
        d.note(Info, "entries", format!("{broken} liên kết trỏ tới chỗ không còn tồn tại."));
    }
    if newest.0 > s.now - 86400 && newest.0 <= s.now + 60 {
        d.note(Info, "entries", format!("{} vừa sửa cách đây {}.", newest.1, span(s.now.saturating_sub(newest.0) as f64)));
    }
    let st = if s.st("list") == GOT && s.get("list").contains("Permission denied") { Partial } else { s.st("list") };
    d.table("entries", "Bên trong", format!("ls -la {path}"), st, &["Tên", "Dung lượng", "Quyền", "Chủ"], rows);
}

/// "<body>\nrc 0\n" -> (body, exit code)
fn with_code(raw: &str) -> (&str, i32) {
    match raw.rfind("\nrc ") {
        Some(i) => (&raw[..i], raw[i + 4..].trim().parse().unwrap_or(0)),
        None => (raw, 0),
    }
}

pub fn size(s: &Secs, path: &str, d: &mut Detail) {
    let (body, code) = with_code(s.get("du"));
    let sep = if body.contains('\0') { '\0' } else { '\n' };
    let base = path.trim_end_matches('/');
    let mut rows: Vec<Row> = body
        .split(sep)
        .filter_map(|l| l.trim_start_matches('\n').split_once('\t'))
        .map(|(kb, p)| (num(kb) * 1024.0, p.strip_prefix(base).unwrap_or(p).trim_start_matches('/').to_string()))
        .map(|(b, name)| match name.as_str() {
            "" => Row::new(["tất cả".to_string(), bytes(b)]).weight(b).tag("all"),
            _ => Row::new([name.clone(), bytes(b)]).link(format!("dir:{}", join(path, &name))).weight(b).tag("dir"),
        })
        .collect();
    rows.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    rows.truncate(MAX_ROWS);
    let st = match code {
        0 => GOT,
        124 | 137 | 143 => Timeout,
        _ => Partial,
    };
    d.table("sizes", "Dung lượng từng thư mục", format!("du -xh -d 2 {path}"), st, &["Thư mục", "Dung lượng"], rows);
}

pub fn big(s: &Secs, path: &str, d: &mut Detail) {
    let (body, code) = with_code(s.get("big"));
    let mut rows: Vec<Row> = body
        .split('\0')
        .filter_map(|l| {
            let f: Vec<&str> = l.trim_start_matches('\n').splitn(4, '|').collect();
            (f.len() == 4).then(|| {
                Row::new([f[3].to_string(), bytes(num(f[0])), f[2].to_string()])
                    .link(format!("file:{}", f[3]))
                    .weight(num(f[0]))
                    .at(num(f[1]) as i64)
                    .tag(family(f[3]))
            })
        })
        .collect();
    let n = rows.len();
    rows.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    rows.truncate(100);
    if n > 0 {
        d.fact("File trên 20 MB", n.to_string());
    }
    let st = if s.st("big") != GOT {
        s.st("big")
    } else {
        match code {
            0 => GOT,
            124 | 137 | 143 => Timeout,
            _ => Partial,
        }
    };
    d.table("big", "File lớn nhất", format!("find {path} -xdev -type f -size +20M"), st, &["File", "Dung lượng", "Chủ"], rows);
}

pub(crate) fn base64(s: &str) -> Vec<u8> {
    let (mut out, mut acc, mut bits) = (Vec::with_capacity(s.len() * 3 / 4), 0u32, 0);
    for c in s.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => continue,
        };
        acc = acc << 6 | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    out
}

pub(super) fn hex_view(b: &[u8]) -> String {
    b.chunks(16)
        .take(256)
        .enumerate()
        .map(|(i, c)| {
            let h: Vec<String> = c.iter().map(|x| format!("{x:02x}")).collect();
            let t: String = c.iter().map(|&x| if (32..127).contains(&x) { x as char } else { '·' }).collect();
            format!("{:08x}  {:<47}  {t}\n", i * 16, h.join(" "))
        })
        .collect()
}

pub fn file(s: &Secs, path: &str, raw: bool, d: &mut Detail) {
    let f: Vec<&str> = s.line("stat").split('|').collect();
    if s.st("stat") != GOT || f.len() < 16 {
        d.found = !s.get("stat").contains("No such file");
        if d.found {
            d.text("body", "Nội dung", format!("less {path}"), s.st("stat"), "conf", "");
        }
        return;
    }
    let linked = f[0] == "symbolic link";
    // For a link, everything below is about the file it leads to.
    let t: Vec<&str> = if linked { s.line("target").split('|').collect() } else { f.clone() };
    if linked {
        let real = s.line("real");
        if t.len() < 16 {
            d.fact("Liên kết tới", real).severity = Warn;
            d.note(Warn, "", "Liên kết này trỏ tới một chỗ không còn tồn tại.");
            return;
        }
        let kind = if t[0] == "directory" { "dir" } else { "file" };
        if real == "/dev/null" && path.contains("/systemd/") {
            d.note(Info, "", "Trỏ tới /dev/null: unit này đã bị khóa hẳn (systemctl mask) nên không chạy được.");
        }
        d.fact("Liên kết tới", real).link = Some(format!("{kind}:{real}"));
    }
    if t[0] == "directory" {
        d.moved = Some(format!("dir:{path}"));
        return;
    }
    let what = s.good("what").trim();
    let mode = u32::from_str_radix(t[1], 8).unwrap_or(0);
    let size = num(t[7]);
    // `file` calls many logs "CSV" and answers in its own words when it may not read.
    let what = if is_log(path) { what.trim_start_matches("CSV ") } else { what };
    d.some(
        "Loại",
        if what.ends_with("no read permission") {
            "không có quyền đọc nên chưa rõ"
        } else if what.is_empty() {
            t[0]
        } else {
            what
        },
    );
    d.fact("Dung lượng", if size < 1024.0 { format!("{size:.0} byte") } else { format!("{} ({size:.0} byte)", bytes(size)) });
    let disk = num(t[8]) * num(t[9]);
    if size > 1e6 && disk < size * 0.5 {
        d.fact("Chiếm trên đĩa", format!("{} (file rỗng một phần)", bytes(disk)));
    }
    d.fact("Quyền", format!("{} ({})", rwx(t[1]), t[1]));
    d.fact("Chủ", format!("{} ({})", t[3], t[4]));
    d.fact("Nhóm", format!("{} ({})", t[5], t[6]));
    d.moment("Sửa nội dung", num(t[13]) as i64);
    d.moment("Đổi quyền, tên, chủ", num(t[14]) as i64);
    d.moment("Đọc gần nhất", num(t[12]) as i64);
    d.moment("Tạo lúc", num(t[15]) as i64);
    if num(t[10]) > 1.0 && t[0] != "directory" {
        d.fact("Số tên cùng trỏ tới", t[10]);
    }

    // Package, and whether this file still matches what the package shipped
    let pkg = s.get("pkg");
    let first = pkg.lines().next().unwrap_or("").trim();
    let owner = first.split(": ").next().unwrap_or("").trim();
    if !owner.is_empty() && !owner.contains("not owned") && !owner.contains("no path") {
        let ver = pkg.lines().find_map(|l| l.strip_prefix("version ")).unwrap_or("");
        d.fact("Thuộc gói", format!("{owner} {ver}").trim().to_string());
        let now = pkg.lines().find_map(|l| l.strip_prefix("md5 ")).and_then(|l| l.split_whitespace().next());
        let orig = pkg.lines().filter(|l| l.starts_with(' ')).find_map(|l| l.split_whitespace().nth(1));
        let changed = match (now, orig) {
            (Some(a), Some(b)) => Some(a != b),
            _ => pkg.lines().skip(1).find(|l| l.len() > 9 && l.contains(path)).map(|l| l[..9].contains('5')),
        };
        match changed {
            Some(true) => {
                d.fact("So với bản gốc của gói", "đã bị sửa");
                d.note(Info, "", "File cấu hình này đã khác bản gốc đi kèm gói cài đặt.");
            }
            Some(false) => {
                d.fact("So với bản gốc của gói", "giống hệt");
            }
            None => {}
        }
    }
    let users: Vec<(&str, &str)> = s.get("users").lines().filter_map(|l| l.split_once(' ')).collect();
    for (pid, name) in users.iter().take(6) {
        d.fact("Đang được mở bởi", format!("{name} ({pid})")).link = Some(format!("pid:{pid}"));
    }
    let attr = s.good("attr").split(' ').next().unwrap_or("");
    if attr.contains('i') {
        d.note(Info, "", "File bị khóa bằng chattr +i: kể cả root cũng không sửa hay xóa được cho tới khi gỡ khóa.");
    } else if attr.contains('a') {
        d.note(Info, "", "File chỉ cho ghi nối thêm (chattr +a).");
    }
    d.some("Năng lực đặc biệt", s.good("cap").trim().strip_prefix(path).unwrap_or(""));
    let acl: Vec<&str> = s.good("acl").lines().filter(|l| l.split(':').nth(1).is_some_and(|x| !x.is_empty())).collect();
    d.some("Quyền riêng (ACL)", &acl.join(", "));
    d.some("SHA-256", s.get("sha").split_whitespace().next().unwrap_or(""));
    if mode & 0o002 != 0 && t[0].starts_with("regular") {
        d.note(Warn, "", "Tài khoản nào trên server cũng sửa được file này.");
    }
    if mode & 0o4000 != 0 {
        d.note(Info, "", format!("File có cờ setuid: ai chạy nó cũng chạy bằng quyền của {}.", t[3]));
    }
    if d.taken_at > 0 && num(t[13]) as i64 > d.taken_at - 86400 {
        d.note(Info, "", format!("Vừa được sửa cách đây {}.", span((d.taken_at - num(t[13]) as i64) as f64)));
    }

    // Contents
    let raw_body = s.get("body");
    let mut part =
        Part { id: "body".into(), title: "Nội dung".into(), status: s.st("body"), command: format!("less {path}"), table: None, text: None };
    match s.code("body") {
        Some(3) => d.note(Info, "body", "File đặc biệt của kernel: đọc nó sẽ lấy mất dữ liệu của chương trình khác, nên bỏ qua."),
        Some(4) => {
            if t[0] != "directory" {
                d.note(
                    Info,
                    "body",
                    format!(
                        "Đây là {}, không có nội dung để đọc.",
                        match t[0] {
                            "socket" => "một socket",
                            "fifo" => "một ống dẫn (pipe)",
                            _ => "một thiết bị",
                        }
                    ),
                );
            }
            return;
        }
        Some(0) | None => {
            let (mut hex, mut unpacked, mut page, mut data) = (false, false, 0, String::new());
            for l in raw_body.lines() {
                match l {
                    "hex" => hex = true,
                    "unpacked" => unpacked = true,
                    l if l.starts_with("page ") => page = l[5..].parse().unwrap_or(0),
                    l => data.push_str(l),
                }
            }
            let b = if hex { data.split_whitespace().filter_map(|x| u8::from_str_radix(x, 16).ok()).collect() } else { base64(&data) };
            let binary = b[..b.len().min(8000)].contains(&0);
            let (body, masked) = if binary {
                (hex_view(&b), 0)
            } else {
                let mut b = &b[..];
                // A window into the middle of a file: start and end on whole lines.
                if page > 0 {
                    b = b.iter().position(|&c| c == b'\n').map(|i| &b[i + 1..]).unwrap_or(b);
                }
                let text = decode(b);
                if text.contains("PRIVATE KEY-----") && mode & 0o077 != 0 {
                    d.note(Crit, "body", "Đây là khóa bí mật, nhưng tài khoản khác cũng đọc được. Nên để quyền 600.");
                }
                if raw {
                    (text, 0)
                } else {
                    crate::redact::file(path, &text)
                }
            };
            if unpacked {
                d.note(Info, "body", "File nén, nội dung dưới đây đã được giải nén (tối đa 256 KB đầu).");
            }
            let lang = if binary {
                "hex"
            } else if is_log(path) || path.contains(".log") {
                "log"
            } else {
                "conf"
            };
            if lang == "log" {
                let bad = body.lines().filter(|l| level(l) == Crit).count();
                if bad > 0 {
                    d.note(Warn, "body", format!("{bad} dòng báo lỗi trong phần đang xem."));
                }
            }
            let pages = if unpacked { 0 } else { (size as u64).div_ceil(PAGE) };
            part.text = Some(Text { body, lang: lang.into(), masked, page, pages });
        }
        _ => {}
    }
    d.parts.push(part);
}

/// Lines that contain a text: a table for a folder, the lines with their surroundings for one file.
pub fn grep(s: &Secs, (path, text): (&str, &str), raw: bool, d: &mut Detail) {
    d.title = format!("\"{text}\"");
    let got = s.get("hits");
    let mut masked = 0;
    let cmd = |f: &str| format!("grep {f} -e '{}' {path}", text.replace('\'', "'\\''"));
    let (mut rows, mut done) = (vec![], None);
    let top = format!("{}/", path.trim_end_matches('/'));
    // A folder answers with its own path in front of every line; one file does not.
    let folder = got.lines().any(|l| l.contains(&top)) || got.contains(" rc ");
    if folder {
        for l in got.lines() {
            if let Some(c) = l.rsplit_once(" rc ").filter(|_| !l.starts_with('/')) {
                done = c.1.trim().parse::<i32>().ok();
                continue;
            }
            // "<folder>/<name>:<line>:<text>", where the name may hold a colon as well.
            let Some(at) = l.find(&top).map(|i| &l[i + top.len()..]) else { continue };
            let at = at.trim_start_matches('/');
            let cut = at.match_indices(':').find_map(|(i, _)| {
                let (n, rest) = at[i + 1..].split_once(':')?;
                (!n.is_empty() && n.bytes().all(|b| b.is_ascii_digit())).then_some((&at[..i], n, rest))
            });
            if let Some((name, n, line)) = cut {
                let mut veil = Veil::torn(name);
                let shown = if raw { line.trim().to_string() } else { veil.line(line.trim()) };
                masked += veil.hidden;
                rows.push(Row::new([name.to_string(), n.to_string(), shown]).link(format!("file:{top}{name}")).tag(family(name)));
            }
        }
        rows.truncate(1000);
        let files = rows.iter().map(|r| r.cells[0].clone()).collect::<std::collections::HashSet<_>>().len();
        d.fact("Khớp", if rows.is_empty() { "không có dòng nào".into() } else { format!("{} dòng trong {files} file", rows.len()) });
    } else {
        let n = got
            .lines()
            .filter(|l| l.split_once(|c: char| !c.is_ascii_digit()).is_some_and(|(a, _)| !a.is_empty() && l[a.len()..].starts_with(':')))
            .count();
        d.fact("Khớp", if n == 0 { "không có dòng nào".into() } else { format!("{n} dòng") });
    }
    d.fact("Tìm trong", path).link = Some(format!("{}:{path}", if folder { "dir" } else { "file" }));
    d.fact("Cách tìm", "đúng nguyên chữ, không phân biệt hoa thường");
    let st = match (s.st("hits"), done) {
        (GOT, Some(124 | 137 | 143)) => Timeout,
        (GOT, Some(2)) => Partial,
        (st, _) => st,
    };
    if !folder {
        d.found = !got.contains("No such file") || s.st("hits") == GOT;
        let mut veil = Veil::torn(path);
        let mut hide = |l: &str| {
            // "12:text" and "13-text" around it; "--" between two places
            let at = l.find(|c: char| !c.is_ascii_digit()).filter(|&i| i > 0 && matches!(l.as_bytes()[i], b':' | b'-')).map_or(0, |i| i + 1);
            if raw || l == "--" {
                masked += std::mem::replace(&mut veil, Veil::torn(path)).hidden;
                return format!("{l}\n");
            }
            format!("{}{}\n", &l[..at], veil.line(&l[at..]))
        };
        let body: String = got.trim_start_matches('\n').lines().map(&mut hide).collect();
        masked += veil.hidden;
        let text = Text { body, lang: "grep".into(), masked, ..Default::default() };
        d.parts.push(Part { id: "hits".into(), title: "Dòng khớp".into(), status: st, command: cmd("-niF -C 2"), table: None, text: Some(text) });
        return;
    }
    if done.is_none() {
        d.note(Info, "hits", "Quá nhiều dòng khớp, chỉ hiện 1000 dòng đầu. Tìm chữ dài hơn hoặc thư mục hẹp hơn.");
    }
    if st == Timeout {
        d.note(Info, "hits", "Đã dừng sau 15 giây để khỏi nặng server, nên có thể còn sót. Chọn thư mục hẹp hơn để tìm hết.");
    }
    d.table("hits", "Dòng khớp", cmd("-rniF"), st, &["File", "Dòng", "Nội dung"], rows);
}

/// How bad a log line sounds.
pub fn level(l: &str) -> Severity {
    let low = l.to_ascii_lowercase();
    // Many programs say themselves how bad it is: "level":"info", level=warn, and Kubernetes with the first letter, as in E1231 12:48:20.
    let own = ["\"level\":", "\"severity\":", "level=", "lvl="].iter().find_map(|k| low.split_once(k)).map(|x| x.1.trim_start_matches([' ', '"']));
    let klog =
        l.split(' ').find(|w| w.len() == 5 && w.starts_with(['I', 'W', 'E', 'F']) && w[1..].bytes().all(|b| b.is_ascii_digit())).map(|w| &w[..1]);
    match own.and_then(|w| w.get(..3)).or(klog) {
        Some("inf" | "deb" | "tra" | "not" | "I") => return FINE,
        Some("war" | "W") => return Warn,
        Some("err" | "fat" | "pan" | "cri" | "eme" | "ale" | "dpa" | "E" | "F") => return Crit,
        _ => {}
    }
    let word = |w: &str| {
        low.match_indices(w).any(|(i, _)| {
            let edge = |c: Option<char>| c.is_none_or(|c| !c.is_ascii_alphanumeric() && c != '_');
            edge(low[..i].chars().next_back()) && edge(low[i + w.len()..].chars().next())
        })
    };
    if ["error", "err", "fatal", "crit", "critical", "panic", "failed", "traceback", "emerg", "segfault"].iter().any(|w| word(w))
        // ModuleNotFoundError, NullPointerException
        || l.split(|c: char| !c.is_ascii_alphanumeric()).any(|w| w.len() > 5 && (w.ends_with("Error") || w.ends_with("Exception")))
    {
        Crit
    } else if ["warn", "warning", "deprecated", "timeout"].iter().any(|w| word(w)) {
        Warn
    } else {
        FINE
    }
}

/// "25.01GB" as docker and podman write it, a thousand to the step
fn decimal(s: &str) -> f64 {
    let at = s.find(|c: char| c.is_ascii_alphabetic()).unwrap_or(s.len());
    let step = ["b", "kb", "mb", "gb", "tb"].iter().position(|u| s[at..].eq_ignore_ascii_case(u)).unwrap_or(0);
    num(&s[..at]) * 1000f64.powi(step as i32)
}

/// What "docker system df" says, and how much of it are images and build cache that nothing uses
fn engine_space(raw: &str) -> (Vec<Row>, f64) {
    let mut spare = 0.0;
    let rows = raw
        .lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.split("  ").map(str::trim).filter(|x| !x.is_empty()).collect();
            let [kind, all, live, size, back] = f[..] else { return None };
            let name = match kind {
                "Images" => "Image",
                "Containers" => "Container, phần ghi thêm",
                "Local Volumes" => "Volume",
                "Build Cache" => "Cache lúc build",
                _ => return None,
            };
            let (size, back) = (decimal(size), decimal(back.split(' ').next().unwrap_or("")));
            if matches!(kind, "Images" | "Build Cache") {
                spare += back;
            }
            Some(
                Row::new([name.to_string(), bytes(size), if back > 0.0 { bytes(back) } else { String::new() }, format!("{all}, đang dùng {live}")])
                    .weight(size),
            )
        })
        .collect();
    (rows, spare)
}

pub fn mnt(s: &Secs, path: &str, d: &mut Detail) {
    let f: Vec<&str> = s.get("df").lines().nth(1).unwrap_or("").split_whitespace().collect();
    if f.len() < 7 {
        d.found = false;
        return;
    }
    let (size, used, avail) = (num(f[2]) * 1024.0, num(f[3]) * 1024.0, num(f[4]) * 1024.0);
    d.fact("Đã dùng", format!("{} trên {} ({})", bytes(used), bytes(size), f[5]));
    d.fact("Còn trống", bytes(avail));
    let kept = size - used - avail;
    if kept > size * 0.005 {
        d.fact("Để dành cho root", format!("{} (user thường không dùng được phần này)", bytes(kept)));
    }
    let on = mount_of(s.get("mounts"), path);
    // An image that can only be read is made to measure: full is how it should be.
    let still = on.as_ref().is_some_and(|m| m.1.split(',').any(|o| o == "ro"));
    let i: Vec<&str> = s.get("inode").lines().nth(1).unwrap_or("").split_whitespace().collect();
    if i.len() >= 5 && num(i[1]) > 0.0 {
        d.fact("Số file (inode)", format!("{} trên {} ({})", i[2], i[1], i[4]));
        if num(i[4].trim_end_matches('%')) >= 90.0 && !still {
            d.note(Crit, "", format!("Inode đã dùng {}: còn dung lượng nhưng sắp không tạo được file mới.", i[4]));
        }
    }
    if let Some((_, opt, t, src)) = on {
        let dev = src.strip_prefix("/dev/").filter(|x| !x.contains('/')).map(|x| format!("disk:{}", whole_disk(x)));
        // LVM, RAID and encryption sit between a partition and the drive.
        let under: Vec<&str> = s.get("under").lines().filter(|x| !x.is_empty() && !src.ends_with(&format!("/{x}"))).collect();
        d.fact("Thiết bị", src).link = dev;
        for x in under {
            d.fact("Nằm trên ổ", format!("/dev/{x}")).link = Some(format!("disk:{}", whole_disk(x)));
        }
        d.fact("Kiểu", t);
        if locked(&opt) {
            d.note(Crit, "", "Kernel gặp lỗi ổ đĩa nên đã khóa ghi phân vùng này. Log của kernel nói rõ lỗi gì; thường phải umount rồi chạy fsck.");
        } else if still {
            d.note(Warn, "", "Phân vùng đang ở chế độ chỉ đọc. Nếu không cố ý, thường là kernel gặp lỗi ổ đĩa rồi tự khóa ghi.");
        }
        d.fact("Tùy chọn gắn", opt);
    }
    // Space held by files that were removed while a program still has them open
    type Held<'a> = (f64, &'a str, Vec<(&'a str, &'a str)>);
    let mut files: HashMap<&str, Held> = HashMap::new();
    for l in s.get("deleted").lines() {
        // size | inode | pid | program | name. Several programs may hold the same file.
        let f: Vec<&str> = l.splitn(5, '|').collect();
        if f.len() == 5 && num(f[0]) > 0.0 {
            let e = files.entry(f[1]).or_insert((num(f[0]), f[4].trim_end_matches(" (deleted)"), vec![]));
            if !e.2.contains(&(f[3], f[2])) {
                e.2.push((f[3], f[2]))
            }
        }
    }
    let sum: f64 = files.values().map(|f| f.0).sum();
    let mut held: Vec<Row> = files
        .into_values()
        .map(|(size, name, by)| {
            let who = by.iter().take(3).map(|(n, p)| format!("{n} ({p})")).collect::<Vec<_>>().join(", ");
            let more = if by.len() > 3 { format!(" và {} tiến trình nữa", by.len() - 3) } else { String::new() };
            Row::new([name.to_string(), bytes(size), who + &more]).weight(size).link(format!("pid:{}", by[0].1))
        })
        .collect();
    held.sort_by(|a, b| b.weight.total_cmp(&a.weight));
    if sum > 100e6 {
        d.note(
            Warn,
            "deleted",
            format!("{} đang bị giữ bởi file đã xóa. Chỗ này chỉ được trả lại khi chương trình đóng file hoặc khởi động lại.", bytes(sum)),
        );
    }
    let st = if s.root { GOT } else { Partial };
    d.table("deleted", "File đã xóa mà chưa nhả chỗ", "lsof +L1", st, &["File", "Đang giữ", "Tiến trình"], held);
    if path == "/" || path.starts_with("/var") {
        d.some(
            "Log của systemd",
            s.line("journal").trim_start_matches("Archived and active journals take up ").trim_end_matches(" in the file system."),
        );
        if s.st("ctr") != GroupStatus::Missing {
            let (rows, spare) = engine_space(s.get("ctr"));
            if spare > 1e9 && s.st("ctr") == GOT {
                let tool = if s.get("ctr").starts_with("@podman") { "podman" } else { "docker" };
                let cache = if tool == "docker" { " và docker builder prune" } else { "" };
                d.note(
                    Info,
                    "docker",
                    format!("{} là image và cache mà không container nào dùng. {tool} image prune -a{cache} trả lại chỗ này. Volume thì đừng dọn khi chưa xem bên trong.", bytes(spare)),
                );
            }
            d.table("docker", "Docker đang chiếm", "docker system df", s.st("ctr"), &["Loại", "Dung lượng", "Lấy lại được", "Số lượng"], rows);
        }
    }
    let load = used / (used + avail).max(1.0) * 100.0;
    if load >= 90.0 && !still {
        d.note(Crit, "", format!("Chỉ còn {} trống.", bytes(avail)));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modes_and_base64() {
        assert_eq!(rwx("4755"), "rwsr-xr-x");
        assert_eq!(rwx("1777"), "rwxrwxrwt");
        assert_eq!(rwx("640"), "rw-r-----");
        assert_eq!(base64("aGkK\nAP8="), b"hi\n\0\xff");
        assert_eq!(level("sshd: error: x"), Crit);
        assert_eq!(level("mirrored terrors"), FINE);
        for (l, want) in [
            (r#"{"level":"info","msg":"client-cert-auth","error":""}"#, FINE),
            (r#"{"level": "WARN","msg":"apply took too long"}"#, Warn),
            (r#"time="2026-12-31T12:00:00Z" level=error msg="x""#, Crit),
            (r#"2026-12-31T12:48:20+00:00 I1231 12:48:20.1 1 log.go:1] "Failed to do it, trying again""#, FINE),
            (r#"2026-12-31T12:48:20+00:00 E1231 12:48:20.1 1 log.go:1] "Unhandled""#, Crit),
            ("E1 failed", Crit),
            ("level=", FINE),
        ] {
            assert_eq!(level(l), want, "{l}");
        }
    }

    #[test]
    fn deepest_mount_wins() {
        let m = "1 0 8:1 / / rw,relatime shared:1 - ext4 /dev/vda1 rw,errors=remount-ro\n2 1 8:2 / /data rw - ext4 /dev/vdb ro";
        assert_eq!(mount_of(m, "/data/x").unwrap().1, "ro,rw");
        assert_eq!(mount_of(m, "/database").unwrap().0, "/");
    }
}
