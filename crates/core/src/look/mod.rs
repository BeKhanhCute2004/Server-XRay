//! A closer look at one thing: a folder, a file, a process, a container, a port...
//! `plan` writes the read-only script for it, `read` turns the answer into a [`Detail`].

mod cluster;
mod cmp;
mod fs;
mod host;
mod net;
mod pod;
mod rights;
mod run;
pub(crate) mod win;
pub use cmp::TOPICS;
pub(crate) use fs::base64;

use crate::act::Act;
use crate::model::{GroupStatus, Severity};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use GroupStatus::{Denied, Failed, Partial, Timeout};
use Severity::{Crit, Info, Warn};

// Both enums have an `Ok`, so here each one gets its own name.
const GOT: GroupStatus = GroupStatus::Ok;
const FINE: Severity = Severity::Ok;

#[derive(Serialize, Clone, Debug, Default)]
pub struct Detail {
    pub id: String,
    pub kind: String,
    pub title: String,
    pub taken_at: i64,
    pub took_ms: u64,
    /// False when the thing no longer exists, such as a process that has ended.
    pub found: bool,
    /// Asked for as a file, but it is a folder.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub moved: Option<String>,
    pub facts: Vec<Fact>,
    pub notes: Vec<Note>,
    pub parts: Vec<Part>,
    /// What can be done to it. The commands run only when a person asks for one.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub acts: Vec<Act>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Fact {
    pub label: String,
    pub value: String,
    /// Unix time, when the fact is a moment. The screen writes it in the server's time zone.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    #[serde(skip_serializing_if = "is_ok")]
    pub severity: Severity,
}

/// Something worth knowing, in plain words, with the part of the screen that shows it.
#[derive(Serialize, Clone, Debug)]
pub struct Note {
    pub severity: Severity,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub part: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Part {
    pub id: String,
    pub title: String,
    pub status: GroupStatus,
    /// The command a person would type to see the same thing.
    pub command: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub table: Option<Table>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<Text>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Table {
    pub columns: Vec<String>,
    pub rows: Vec<Row>,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Row {
    pub cells: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    /// How big this row is next to the others: bytes, percent or a count.
    #[serde(skip_serializing_if = "is_zero")]
    pub weight: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub at: Option<i64>,
    #[serde(skip_serializing_if = "is_ok")]
    pub severity: Severity,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub tag: String,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Text {
    pub body: String,
    /// "log", "conf" or "hex"
    pub lang: String,
    /// How many values that look like secrets were replaced by ***
    pub masked: usize,
    /// File position in 64 KB pages, when only a window of the file was read.
    pub page: u64,
    pub pages: u64,
}

fn is_ok(s: &Severity) -> bool {
    *s == Severity::Ok
}
fn is_zero(x: &f64) -> bool {
    *x == 0.0
}

/// What to look at. `id` is "kind:argument", for example "file:/etc/hosts".
#[derive(Clone, Debug, Default)]
pub struct Ask {
    pub id: String,
    /// For a file: the 64 KB page to start at, or "end".
    pub at: Option<String>,
    /// Show values that look like secrets.
    pub raw: bool,
    /// The server runs Windows, so it is asked in PowerShell.
    pub windows: bool,
}

impl Ask {
    pub fn new(id: &str) -> Self {
        // "grep:/etc:6379" is easier to type; the screen knows it as "grep:/etc" + newline + "6379".
        let typed = id.strip_prefix("grep:").filter(|a| !a.contains('\n')).and_then(|a| a.split_once(':'));
        Ask { id: typed.map(|(path, text)| format!("grep:{path}\n{text}")).unwrap_or(id.into()), ..Default::default() }
    }
    fn split(&self) -> (&str, &str) {
        self.id.split_once(':').unwrap_or((&self.id, ""))
    }
}

// File names on Linux are bytes, not text. A byte that is not valid UTF-8 travels as one
// character from a private range, so the same name can be sent back unchanged.
const RAW: u32 = 0x10FE00;

pub(crate) fn decode(mut b: &[u8]) -> String {
    let mut out = String::with_capacity(b.len());
    while !b.is_empty() {
        match std::str::from_utf8(b) {
            Ok(s) => {
                out.push_str(s);
                break;
            }
            Err(e) => {
                let ok = e.valid_up_to();
                out.push_str(std::str::from_utf8(&b[..ok]).unwrap());
                out.push(char::from_u32(RAW + b[ok] as u32).unwrap());
                b = &b[ok + 1..];
            }
        }
    }
    out
}

pub(crate) fn encode(s: &str) -> Vec<u8> {
    let mut out = Vec::with_capacity(s.len());
    let mut buf = [0; 4];
    for c in s.chars() {
        match (c as u32).checked_sub(RAW) {
            Some(b) if b < 256 => out.push(b as u8),
            _ => out.extend_from_slice(c.encode_utf8(&mut buf).as_bytes()),
        }
    }
    out
}

/// "/etc\n6379" is a search for 6379 below /etc.
fn needle(arg: &str) -> (&str, &str) {
    arg.rsplit_once('\n').unwrap_or((arg, ""))
}

/// 'it'\''s' : inside single quotes the shell expands nothing.
pub(crate) fn quote(s: &str) -> Vec<u8> {
    let mut out = vec![b'\''];
    for b in encode(s) {
        if b == b'\'' {
            out.extend_from_slice(b"'\\''")
        } else {
            out.push(b)
        }
    }
    out.push(b'\'');
    out
}

/// A name this program is willing to put into a command.
pub(crate) fn named(kind: &str, arg: &str) -> bool {
    let word = |extra: &str| {
        !arg.is_empty() && arg.len() < 300 && !arg.starts_with('-') && arg.chars().all(|c| c.is_ascii_alphanumeric() || extra.contains(c))
    };
    match kind {
        "svc" => word("@._:\\-"),
        // NAMESPACE/POD/CONTAINER, where a pod that has no container yet ends in the second stroke
        "ctr" if arg.contains('/') => {
            let f: Vec<&str> = arg.split('/').collect();
            let ok = |x: &str| x.len() < 254 && !x.starts_with(['-', '.']) && x.chars().all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c));
            f.len() == 3 && f.iter().all(|x| ok(x)) && !f[0].is_empty() && !f[1].is_empty()
        }
        "ctr" => word("_.-"),
        "nic" => word("_.@:-") && !arg.contains(".."),
        "disk" => word("_-!"),
        "pid" => arg.len() < 11 && arg.parse::<u32>().is_ok(),
        _ => false,
    }
}

/// What to send to `sh -s`: values first, each in quotes, then the head every script starts with, then the work.
pub(crate) fn script<S: AsRef<str>>(vars: &[(&str, S)], parts: &[&str]) -> Vec<u8> {
    let mut out = Vec::new();
    for (k, v) in vars {
        out.extend_from_slice(k.as_bytes());
        out.push(b'=');
        out.extend(quote(v.as_ref()));
        out.push(b'\n');
    }
    out.extend_from_slice(crate::unix(HEAD).as_bytes());
    parts.iter().for_each(|p| out.extend_from_slice(crate::unix(p).as_bytes()));
    out
}

const HEAD: &str = concat!(include_str!("../ps.sh"), include_str!("../shares.sh"), include_str!("../socks.sh"), include_str!("head.sh"));

/// Finds out how to get inside the container of a pod, NAMESPACE/POD/CONTAINER.
pub fn way_in(name: &str, nonce: &str) -> Option<Vec<u8>> {
    named("ctr", name).then(|| script(&[("N", nonce), ("A", name)], &[include_str!("../kube.sh"), include_str!("into.sh")]))
}
/// The command that asks the container runtime, and the id of the container that runs there right now. Nothing without the right to ask.
pub fn way_in_read(nonce: &str, out: &[u8]) -> Option<(String, String)> {
    let s = Secs::new(&decode(out), nonce);
    let (tool, id) = (s.line("cri").to_string(), s.line("id").to_string());
    (crate::act::runtimes().any(|r| r == tool) && id.len() > 12 && id.bytes().all(|b| b.is_ascii_hexdigit())).then_some((tool, id))
}

/// These walk through many files, so they give way to everything else that runs on the server. The others are over in a moment and would only
/// starve at the back of the queue, just when a busy server is the reason to look.
pub fn heavy(ask: &Ask) -> bool {
    matches!(ask.split().0, "size" | "big" | "grep" | "tree")
}

/// Whether the script came to its own end. If not, the shell stumbled over something or the line was cut.
pub fn whole(out: &[u8], nonce: &str) -> bool {
    let end = format!("\n@@{nonce} end done 0");
    let tail = &out[out.len().saturating_sub(end.len() + 200)..];
    tail.windows(end.len()).any(|w| w == end.as_bytes())
}

/// What is added to an answer that was still coming when its time was up.
pub fn cut(nonce: &str) -> String {
    format!("\n@@{nonce} cut\n")
}

fn body(kind: &str) -> Option<&'static str> {
    Some(match kind {
        "dir" => include_str!("dir.sh"),
        "size" => include_str!("size.sh"),
        "big" => include_str!("big.sh"),
        "file" => include_str!("file.sh"),
        "grep" => include_str!("grep.sh"),
        "mnt" => include_str!("mnt.sh"),
        "pid" => include_str!("pid.sh"),
        "svc" => include_str!("svc.sh"),
        "ctr" => concat!(include_str!("cg.sh"), include_str!("ctr.sh")),
        "pod" => concat!(include_str!("../kube.sh"), include_str!("cg.sh"), include_str!("pod.sh")),
        "kube" => concat!(include_str!("../kube.sh"), include_str!("cluster.sh")),
        "port" => concat!(include_str!("../kube.sh"), include_str!("port.sh")),
        "nic" => include_str!("nic.sh"),
        "net" => include_str!("net.sh"),
        "peer" => concat!(include_str!("../kube.sh"), include_str!("came.sh"), include_str!("peer.sh")),
        "disk" => include_str!("disk.sh"),
        "cpu" => include_str!("cpu.sh"),
        "mem" => include_str!("mem.sh"),
        "os" => concat!(include_str!("came.sh"), include_str!("os.sh")),
        "cmp" => concat!(include_str!("../kube.sh"), include_str!("cmp.sh")),
        "tree" => include_str!("tree.sh"),
        _ => return None,
    })
}

/// The exact bytes to send to `sh -s`, or why this request makes no sense.
pub fn plan(ask: &Ask, nonce: &str) -> Result<Vec<u8>, String> {
    if ask.windows {
        return win::plan(ask, nonce);
    }
    let (kind, arg) = ask.split();
    // Whatever the container of a pod is asked goes through the runtime of the node, and knows nothing of Docker.
    let script = body(if kind == "ctr" && arg.contains('/') { "pod" } else { kind }).filter(|_| kind != "pod");
    let script = script.ok_or_else(|| format!("không có loại '{kind}'"))?;
    let mut vars: Vec<(&str, String)> = vec![("N", nonce.into())];
    let mut arg = arg;
    // Too wide to go through file by file, or no real files at all
    let far = |path: &str| {
        path.trim_end_matches('/').is_empty()
            || ["/proc", "/sys", "/dev"].iter().any(|p| path == *p || path.starts_with(&format!("{p}/"))) && !path.contains("/root/")
    };
    const WIDE: &str = "chỗ này quá rộng hoặc không phải file thật, hãy chọn một thư mục cụ thể";
    if kind == "tree" && far(arg) {
        return Err(WIDE.into());
    }
    if kind == "grep" {
        let (path, text) = needle(arg);
        if text.is_empty() || text.len() > 300 || text.contains('\0') {
            return Err("cần có chữ để tìm, tối đa 300 ký tự".into());
        }
        if far(path) {
            return Err(WIDE.into());
        }
        vars.push(("S", text.into()));
        arg = path;
    }
    let ok = match kind {
        "dir" | "size" | "big" | "file" | "grep" | "mnt" | "tree" => arg.starts_with('/') && arg.len() <= 4096 && !arg.contains('\0'),
        "pid" | "svc" | "ctr" | "nic" | "disk" => named(kind, arg),
        "cmp" => arg != "tree" && TOPICS.iter().any(|t| t.0 == arg),
        "peer" => arg.parse().map(|ip| vars.push(("HEX", crate::parse::kernel_ip(ip)))).is_ok(),
        "port" => {
            // tcp:public:443, udp:local:53, tcp:10.0.0.5:5432, tcp:fe80::1:22
            let (proto, rest) = arg.split_once(':').unwrap_or(("", ""));
            let (scope, port) = rest.rsplit_once(':').unwrap_or(("", ""));
            let at = match scope {
                "public" | "local" => Some("127.0.0.1".to_string()),
                s => s.parse::<std::net::IpAddr>().ok().map(|i| if i.is_ipv6() { format!("[{i}]") } else { i.to_string() }),
            };
            vars.extend([("K", proto.into()), ("P", port.into()), ("H", at.clone().unwrap_or_default())]);
            matches!(proto, "tcp" | "udp") && port.parse::<u16>().is_ok() && at.is_some()
        }
        _ => arg.is_empty(),
    };
    if !ok {
        return Err(format!("'{}' không hợp lệ", ask.id));
    }
    vars.push(("A", arg.into()));
    if kind == "file" {
        // find -lname takes a pattern, so the special characters of the real name are escaped.
        vars.push(("G", arg.chars().flat_map(|c| if "*?[]\\".contains(c) { vec!['\\', c] } else { vec![c] }).collect()));
        let at = ask.at.clone().unwrap_or_else(|| if fs::is_log(arg) { "end".into() } else { "0".into() });
        if at != "end" && at.parse::<u32>().is_err() {
            return Err("vị trí trong file không hợp lệ".into());
        }
        vars.push(("P", at));
    }
    Ok(self::script(&vars, &[script]))
}

/// Reads the answer to [`plan`]. Missing pieces only make their own part incomplete.
pub fn read(ask: &Ask, nonce: &str, out: &[u8], took_ms: u64) -> Detail {
    let s = Secs { win: ask.windows, ..Secs::new(&decode(out), nonce) };
    let (kind, arg) = ask.split();
    let now = s.now;
    let mut d = Detail { id: ask.id.clone(), kind: kind.into(), title: arg.into(), taken_at: now, took_ms, found: true, ..Default::default() };
    let path = if kind == "grep" { needle(arg).0 } else { arg };
    match kind {
        _ if ask.windows => win::read(ask, &s, &mut d),
        _ if fs::hung(&s, path, &mut d) => {}
        "size" if fs::blocked(&s, "sizes", "Dung lượng từng thư mục", format!("du -xh -d 2 {path}"), &mut d) => {}
        "big" if fs::blocked(&s, "big", "File lớn nhất", format!("find {path} -xdev -type f -size +20M"), &mut d) => {}
        "grep" if fs::blocked(&s, "hits", "Dòng khớp", format!("grep -rniF -e '...' {path}"), &mut d) => {
            d.title = format!("\"{}\"", needle(arg).1)
        }
        "tree" if fs::blocked(&s, "tree", "File và thư mục", format!("find {path} -xdev -type f"), &mut d) => {}
        "dir" => fs::dir(&s, arg, &mut d),
        "size" => fs::size(&s, arg, &mut d),
        "big" => fs::big(&s, arg, &mut d),
        "file" => fs::file(&s, arg, ask.raw, &mut d),
        "grep" => fs::grep(&s, needle(arg), ask.raw, &mut d),
        "mnt" => fs::mnt(&s, arg, &mut d),
        "pid" => run::pid(&s, arg, &mut d),
        "svc" => run::svc(&s, arg, &mut d),
        "ctr" if arg.contains('/') => pod::pod(&s, arg, &mut d),
        "ctr" => run::ctr(&s, arg, &mut d),
        "kube" => cluster::cluster(&s, &mut d),
        "port" => net::port(&s, arg, &mut d),
        "nic" => net::nic(&s, arg, &mut d),
        "net" => net::net(&s, &mut d),
        "peer" => net::peer(&s, arg, &mut d),
        "disk" => host::disk(&s, arg, &mut d),
        "cpu" => host::cpu(&s, &mut d),
        "mem" => host::mem(&s, &mut d),
        "os" => host::os(&s, &mut d),
        "cmp" => cmp::cmp(&s, arg, &mut d),
        "tree" => cmp::tree(&s, arg, &mut d),
        _ => d.found = false,
    }
    // These walk through many files, and say themselves where they stopped.
    if s.late() && !heavy(ask) {
        d.note(
            Severity::Warn,
            "",
            "Server trả lời quá chậm nên có phần chưa đọc hết. Chỗ nào ghi là không có thì chưa chắc đã đúng, hãy bấm Đọc lại.",
        );
    }
    for (id, title) in d.parts.iter().filter(|p| p.status == Failed).map(|p| (p.id.clone(), p.title.clone())).collect::<Vec<_>>() {
        if let Some(said) = s.said(&id).filter(|_| !d.notes.iter().any(|n| n.part.as_deref() == Some(&*id))) {
            d.note(Severity::Info, &id, format!("Không đọc được {}. Server báo: {said}", title.to_lowercase()));
        }
    }
    d.notes.sort_by_key(|n| std::cmp::Reverse(n.severity));
    d
}

/// The framed sections of one answer.
pub(crate) struct Secs {
    map: HashMap<String, (String, Option<i32>)>,
    pub root: bool,
    pub now: i64,
    /// Seconds east of UTC.
    pub zone: i64,
    /// Session id of the script itself.
    me: String,
    /// Sections where the system log left out what this account may not see.
    short: Vec<String>,
    /// Its time was up before the end, so what is missing was not reached.
    cut: bool,
    /// A Windows Server answered. It says in numbers what went wrong, and 13 is "not allowed".
    win: bool,
}

impl Secs {
    /// What the machine is called. Windows says so, because it puts that name in front of its own accounts.
    pub fn host(&self) -> &str {
        self.get("who").lines().nth(3).unwrap_or("")
    }

    pub fn new(raw: &str, nonce: &str) -> Self {
        let mark = format!("\n@@{nonce} ");
        let slow = format!("\n@@{nonce} slow\n");
        let mut map: HashMap<String, (String, Option<i32>)> = HashMap::new();
        let mut open: Option<(String, usize)> = None;
        let (mut at, mut cut) = (0, false);
        while let Some(i) = raw[at..].find(&mark).map(|i| i + at) {
            let from = i + mark.len();
            let to = raw[from..].find('\n').map(|x| x + from).unwrap_or(raw.len());
            let words: Vec<&str> = raw[from..to].trim_end().split(' ').collect();
            if words == ["cut"] {
                cut = true;
                if let Some((n, start)) = open.take() {
                    map.insert(n, (raw[start.min(i)..i].replace(&slow, ""), Some(124)));
                }
            } else if let ["end", name, code] = words[..] {
                if let Some((n, start)) = open.take() {
                    if n == name {
                        let body = &raw[start.min(i)..i];
                        // Something ran out of time behind a pipe, where the exit code does not show it.
                        let late = |c| if c == 0 && body.contains(&slow) { 124 } else { c };
                        map.insert(n, (body.replace(&slow, ""), code.parse().ok().map(late)));
                    }
                }
            } else if words != ["slow"] {
                open = Some((words[0].into(), (to + 1).min(raw.len())));
            }
            at = to;
        }
        // Cut off half way: keep what arrived, without an exit code.
        if let Some((n, start)) = open {
            map.insert(n, (raw[start..].replace(&slow, ""), None));
        }
        // ss prints a heading that only newer versions can leave out.
        for (body, _) in map.values_mut() {
            let first = body.trim_start_matches('\n').lines().next().unwrap_or("");
            if ["Netid ", "State ", "Recv-Q "].iter().any(|h| first.starts_with(h)) {
                *body = body.trim_start_matches('\n').split_once('\n').map(|x| x.1.to_string()).unwrap_or_default();
            }
        }
        // Where ss is missing one section holds the kernel's own tables, and each view finds its lines in there by their state.
        if let Some((body, code)) = map.get("sock").and_then(|x| Some((crate::parse::from_kernel(&x.0)?, x.1))) {
            for n in ["listen", "conns", "net"] {
                map.insert(n.into(), (body.clone(), code));
            }
        }
        // The log says so in a hint above its lines. That is about rights, not something the server logged.
        let mut short = Vec::new();
        for (n, (body, _)) in map.iter_mut().filter(|x| x.1 .0.contains("not seeing messages from other users")) {
            short.push(n.clone());
            *body = body
                .lines()
                .filter(|l| !["Hint: You are currently", "      Users in ", "      Pass -q to", "-- No entries --"].iter().any(|h| l.starts_with(h)))
                .collect::<Vec<_>>()
                .join("\n");
        }
        let mut s = Secs { map, root: false, now: 0, zone: 0, me: String::new(), short, cut, win: false };
        s.root = s.get("who").lines().next() == Some("0");
        s.me = s.get("who").lines().nth(2).unwrap_or("").trim().into();
        s.zone = s
            .get("who")
            .lines()
            .nth(1)
            .and_then(|l| l.split(' ').nth(1)?.trim().parse::<i64>().ok())
            .filter(|z| (-2400..=2400).contains(z))
            .map(|z| (z / 100 * 60 + z % 100) * 60)
            .unwrap_or(0);
        s.now = s.get("who").lines().nth(1).and_then(|l| l.split(' ').next()?.parse().ok()).filter(|t| (0..=END_OF_TIME).contains(t)).unwrap_or(0);
        s
    }
    pub fn get(&self, n: &str) -> &str {
        self.map.get(n).map(|x| x.0.as_str()).unwrap_or("")
    }
    pub fn has(&self, n: &str) -> bool {
        self.map.contains_key(n)
    }
    /// Where the sockets were read: from the command given, or without ss from the kernel's own tables.
    fn ss(&self, command: impl Into<String>) -> String {
        if self.has("sock") {
            "cat /proc/net/tcp".into()
        } else {
            command.into()
        }
    }
    pub fn line(&self, n: &str) -> &str {
        self.get(n).lines().next().unwrap_or("").trim()
    }
    /// What the server said about a part that failed, when it is clear which words belong to it.
    fn said(&self, part: &str) -> Option<String> {
        let words = |n: &str| Some(self.line(n)).filter(|t| !t.is_empty() && self.st(n) == Failed);
        let one = words(part).or_else(|| {
            let mut all = self.map.keys().filter_map(|n| words(n));
            all.next().filter(|_| all.next().is_none())
        })?;
        Some(crate::redact::text(&one[..one.floor_char_boundary(300)]).0)
    }
    pub fn code(&self, n: &str) -> Option<i32> {
        self.map.get(n).and_then(|x| x.1)
    }
    /// Whether anything ran out of time.
    fn late(&self) -> bool {
        self.cut || self.map.values().any(|x| matches!(x.1, Some(124 | 137 | 143)))
    }
    pub fn st(&self, n: &str) -> GroupStatus {
        let Some((body, code)) = self.map.get(n) else { return if self.cut { Timeout } else { Failed } };
        if self.short.iter().any(|x| x == n) {
            return if body.trim().is_empty() { GroupStatus::Denied } else { GroupStatus::Partial };
        }
        let head = body.get(..body.floor_char_boundary(600)).unwrap_or("").to_ascii_lowercase();
        let denied = [
            "permission denied",
            "operation not permitted",
            "access denied",
            "must be root",
            "you need to be root",
            "insufficient permissions",
            "are you root",
        ]
        .iter()
        .any(|x| head.contains(x));
        match code {
            Some(0) if head.contains("insufficient permissions") => GroupStatus::Denied,
            Some(0) => GroupStatus::Ok,
            Some(127) => GroupStatus::Missing,
            Some(124 | 137 | 143) => GroupStatus::Timeout,
            Some(13) if self.win => GroupStatus::Denied,
            _ if head.contains("not been booted with systemd") => GroupStatus::Missing,
            _ if denied || !self.root && (head.contains("connect to bus") || head.contains("d-bus connection")) => GroupStatus::Denied,
            _ => GroupStatus::Failed,
        }
    }
    /// The process list, without the processes this very script started.
    pub fn ps(&self) -> impl Iterator<Item = &str> {
        self.get("ps").lines().filter_map(|l| l.trim_start().split_once(' ')).filter(|(sid, _)| self.me.is_empty() || *sid != self.me).map(|x| x.1)
    }
    /// The body, but only when the command worked, so error messages are never read as data. What it said before its time was up is no error.
    pub fn good(&self, n: &str) -> &str {
        if matches!(self.st(n), GroupStatus::Ok | Timeout) {
            self.get(n)
        } else {
            ""
        }
    }
}

impl Detail {
    /// The script did not come to its end: says so, in the server's own words where it gave any.
    pub fn stumbled(&mut self, said: &str) {
        let said = said.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("");
        let (said, _) = crate::redact::text(&said[..said.floor_char_boundary(300)]);
        let why = if said.is_empty() { "Server không nói lý do.".to_string() } else { format!("Server báo: {said}") };
        self.note(Crit, "", format!("Lệnh đọc bị dừng giữa chừng dù đã thử lại, nên phần nào ghi Không đọc được là vì vậy. {why}"));
        self.notes.sort_by_key(|n| std::cmp::Reverse(n.severity));
    }
    /// Control groups name a container by its id. Puts the name people know in its place.
    pub fn name_containers(&mut self, names: &HashMap<String, (String, String)>) {
        let fix = |l: &mut Option<String>, text: &mut String| {
            let Some(id) = l.as_deref().and_then(|l| l.strip_prefix("ctr:")).map(String::from) else { return };
            if let Some((n, name)) = names.get(&id) {
                *text = text.replace(&format!("container {id}"), name);
                *l = Some(format!("ctr:{n}"));
            }
        };
        for f in &mut self.facts {
            fix(&mut f.link, &mut f.value)
        }
        for n in &mut self.notes {
            for (id, (_, name)) in names {
                n.text = n.text.replace(&format!("container {id}"), name)
            }
        }
        for r in self.parts.iter_mut().filter_map(|p| p.table.as_mut()).flat_map(|t| &mut t.rows) {
            let mut link = r.link.take();
            // "@10.244.0.12" is whoever has this address. Without a container of this server there it is another machine.
            if let Some(ip) = link.as_deref().and_then(|l| l.strip_prefix("ctr:@")).map(String::from) {
                if let (Some((_, name)), Some(c)) = (names.get(&format!("@{ip}")), r.cells.get_mut(1)) {
                    *c = name.clone();
                } else {
                    link = Some(format!("peer:{ip}"));
                    if let Some(c) = r.cells.get_mut(1).filter(|_| names.keys().any(|k| k.starts_with('@'))) {
                        *c = "ở máy khác".into();
                    }
                }
            }
            for c in &mut r.cells {
                for (id, (_, name)) in names {
                    if c.contains(id.as_str()) {
                        *c = c.replace(&format!("container {id}"), name)
                    }
                }
            }
            fix(&mut link, &mut String::new());
            r.link = link;
        }
    }
    fn fact(&mut self, label: &str, value: impl Into<String>) -> &mut Fact {
        self.facts.push(Fact { label: label.into(), value: value.into(), ..Default::default() });
        self.facts.last_mut().unwrap()
    }
    /// Adds the fact only when there is something to say.
    fn some(&mut self, label: &str, value: &str) {
        let v = value.trim();
        if !v.is_empty() && v != "-" && v != "?" {
            self.fact(label, v);
        }
    }
    fn moment(&mut self, label: &str, at: i64) {
        if at > 0 {
            self.fact(label, "").at = Some(at);
        }
    }
    fn note(&mut self, severity: Severity, part: &str, text: impl Into<String>) {
        self.notes.push(Note { severity, text: text.into(), part: Some(part.to_string()).filter(|p| !p.is_empty()) });
    }
    fn table(&mut self, id: &str, title: &str, command: impl Into<String>, status: GroupStatus, columns: &[&str], rows: Vec<Row>) {
        self.parts.push(Part {
            id: id.into(),
            title: title.into(),
            status,
            command: command.into(),
            table: Some(Table { columns: columns.iter().map(|c| c.to_string()).collect(), rows }),
            text: None,
        });
    }
    fn text(&mut self, id: &str, title: &str, command: impl Into<String>, status: GroupStatus, lang: &str, body: &str) {
        let (body, masked) = crate::redact::text(body.trim_end());
        self.parts.push(Part {
            id: id.into(),
            title: title.into(),
            status,
            command: command.into(),
            table: None,
            text: Some(Text { body, lang: lang.into(), masked, ..Default::default() }),
        });
    }
}

impl Row {
    fn new<S: Into<String>>(cells: impl IntoIterator<Item = S>) -> Self {
        Row { cells: cells.into_iter().map(Into::into).collect(), ..Default::default() }
    }
    fn link(mut self, l: impl Into<String>) -> Self {
        self.link = Some(l.into()).filter(|l: &String| !l.is_empty());
        self
    }
    fn weight(mut self, w: f64) -> Self {
        self.weight = w;
        self
    }
    fn sev(mut self, s: Severity) -> Self {
        self.severity = s;
        self
    }
    fn tag(mut self, t: &str) -> Self {
        self.tag = t.into();
        self
    }
    fn at(mut self, t: i64) -> Self {
        self.at = Some(t).filter(|t| *t > 0);
        self
    }
}

pub(crate) fn bytes(b: f64) -> String {
    let units = ["B", "KB", "MB", "GB", "TB", "PB"];
    let (mut v, mut i) = (b, 0);
    while v >= 1024.0 && i < 5 {
        v /= 1024.0;
        i += 1;
    }
    if i == 0 || v >= 100.0 {
        format!("{v:.0} {}", units[i])
    } else {
        format!("{v:.1} {}", units[i])
    }
}

pub(crate) fn span(secs: f64) -> String {
    let s = secs.max(0.0) as u64;
    match s {
        0..=59 => format!("{s} giây"),
        60..=3599 => format!("{} phút", s / 60),
        3600..=86399 => format!("{} giờ {} phút", s / 3600, s % 3600 / 60),
        _ => format!("{} ngày {} giờ", s / 86400, s % 86400 / 3600),
    }
}

fn num(s: &str) -> f64 {
    s.trim().parse().ok().filter(|x: &f64| x.is_finite()).unwrap_or(0.0)
}

/// The last second of the year 9999. A clock beyond that is a broken line, not a time.
const END_OF_TIME: i64 = 253_402_300_799;

/// Days from 1970 to a date (Howard Hinnant's method).
fn days(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468
}

/// "2026-12-29T08:36:57+07:00", or +0700, at the start of a log line.
pub(crate) fn iso(l: &str) -> Option<i64> {
    let n = |a: usize, b: usize| l.get(a..b)?.parse::<i64>().ok();
    if l.as_bytes().get(10) != Some(&b'T') {
        return None;
    }
    let t = days(n(0, 4)?, n(5, 7)?, n(8, 10)?) * 86400 + n(11, 13)? * 3600 + n(14, 16)? * 60 + n(17, 19)?;
    // A fraction of a second may stand before the zone.
    let z = 19 + l.get(19..)?.bytes().take_while(|b| *b == b'.' || b.is_ascii_digit()).count();
    let sign = match l.as_bytes().get(z)? {
        b'+' => 1,
        b'-' => -1,
        _ => return Some(t),
    };
    let mm = if l.as_bytes().get(z + 3) == Some(&b':') { n(z + 4, z + 6)? } else { n(z + 3, z + 5)? };
    Some(t - sign * (n(z + 1, z + 3)? * 3600 + mm * 60))
}

/// The same moment written the way the system log writes it, `zone` seconds east of UTC.
pub fn stamp(at: i64, zone: i64) -> String {
    let (z, s) = ((at + zone).div_euclid(86400) + 719468, (at + zone).rem_euclid(86400));
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, m) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    let off = zone.abs();
    format!(
        "{:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}{}{:02}:{:02}",
        yoe + era * 400 + (m <= 2) as i64,
        s / 3600,
        s % 3600 / 60,
        s % 60,
        if zone < 0 { '-' } else { '+' },
        off / 3600,
        off % 3600 / 60
    )
}

/// "Jan  7 08:28:35 2027 GMT", as certificates write it.
pub(crate) fn gmt(s: &str) -> Option<i64> {
    let f: Vec<&str> = s.split_whitespace().collect();
    let m =
        ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"].iter().position(|m| Some(m) == f.first())? as i64 + 1;
    let t: Vec<i64> = f.get(2)?.split(':').filter_map(|x| x.parse().ok()).filter(|x| (0..=60).contains(x)).collect();
    let (year, day) = (f.get(3)?.parse().ok().filter(|y| (0..=9999).contains(y))?, f.get(1)?.parse().ok().filter(|d| (1..=31).contains(d))?);
    Some(days(year, m, day) * 86400 + t.first()? * 3600 + t.get(1)? * 60 + t.get(2)?)
}

/// The end of a line of `last`: "Tue Dec 29 16:00:12 2026 - Tue Dec 29 16:05:40 2026  (00:05)".
/// Gives the moment and how long it lasted. Old versions print no year, so their words stay as they are.
fn visit(when: &str, zone: i64) -> (Option<i64>, String) {
    let (f, rest) = words(when, 5);
    let Some(at) = gmt(&f[1..].join(" ")).filter(|_| f[4].len() == 4) else { return (None, when.trim().into()) };
    let stay = rest.rsplit_once('(').and_then(|(_, x)| x.trim_end().strip_suffix(')')).and_then(|x| {
        let (d, hm) = x.split_once('+').unwrap_or(("0", x));
        let (h, m) = hm.split_once(':')?;
        Some(d.parse::<f64>().ok()? * 1440.0 + h.parse::<f64>().ok()? * 60.0 + m.parse::<f64>().ok()?)
    });
    let stay = stay.map(|m| stayed(m * 60.0)).unwrap_or_default();
    let text = match rest {
        r if r.contains("still logged in") => "đang ở trong máy".into(),
        r if r.contains("still running") => "đang chạy".into(),
        r if r.contains("no logout") => "không rõ ra lúc nào".into(),
        r if r.contains("- crash") => format!("{stay}, rồi máy tắt đột ngột"),
        r if r.contains("- down") => format!("{stay}, tới lúc tắt máy"),
        _ => stay,
    };
    (Some(at - zone), text)
}

fn stayed(secs: f64) -> String {
    if secs < 60.0 {
        "chưa tới 1 phút".into()
    } else {
        span(secs)
    }
}

/// The visits that came.sh found in the journal, "in out user address how": when, then who, from where, how they got in, and for how long.
fn came(raw: &str) -> Vec<(i64, [String; 4])> {
    raw.lines()
        .filter_map(|l| {
            let [at, out, user, from, how] = l.split(' ').collect::<Vec<_>>()[..] else { return None };
            let at: i64 = at.parse().ok()?;
            let how = match how {
                "publickey" => "khóa SSH",
                "password" => "mật khẩu",
                "keyboard-interactive/pam" => "mật khẩu hoặc mã",
                "none" => "không cần mật khẩu",
                "console" => "ngồi tại máy",
                x => x.split('-').next().unwrap_or(x),
            };
            let stay = match out {
                "now" => "đang ở trong máy".into(),
                t => t.parse::<i64>().map_or("không rõ ra lúc nào".into(), |t| stayed(t.saturating_sub(at) as f64)),
            };
            Some((at, [user.into(), if from == "-" { String::new() } else { from.into() }, how.into(), stay]))
        })
        .collect()
}

/// Splits off the first `n` words and leaves the rest of the line whole.
fn words(line: &str, n: usize) -> (Vec<&str>, &str) {
    let mut rest = line.trim_start();
    let mut out = Vec::with_capacity(n);
    for _ in 0..n {
        let (a, b) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
        out.push(a);
        rest = b.trim_start();
    }
    (out, rest)
}

/// Why a program ended, from its exit code.
pub(crate) fn exit_meaning(code: i64) -> &'static str {
    match code {
        0 => "kết thúc bình thường",
        1 => "chương trình tự báo lỗi",
        2 => "sai tham số hoặc cú pháp",
        28 => "hết chỗ trên ổ đĩa",
        126 => "không có quyền chạy file này",
        127 => "không tìm thấy lệnh",
        130 => "bị dừng bằng Ctrl+C",
        134 => "chương trình tự hủy (abort)",
        137 => "bị kill -9, thường do hết RAM",
        139 => "lỗi bộ nhớ (segfault)",
        143 => "được yêu cầu dừng (SIGTERM)",
        200 => "không vào được thư mục làm việc",
        203 => "không chạy được file trong ExecStart",
        217 => "user khai báo không tồn tại",
        _ => "",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn odd_file_names_survive_the_round_trip() {
        for name in [&b"/tmp/\xff\xfe bad"[..], "/tmp/tiếng Việt".as_bytes(), b"/tmp/new\nline", b"/tmp/$(reboot)`x`\"\\"] {
            assert_eq!(encode(&decode(name)), name);
        }
        assert_eq!(quote("it's $HOME"), b"'it'\\''s $HOME'");
    }

    #[test]
    fn reads_logins() {
        let at = iso("2026-12-29T16:00:12+07:00");
        assert_eq!(visit("Tue Dec 29 16:00:12 2026 - Tue Dec 29 16:05:40 2026  (00:05)", 25200), (at, "5 phút".into()));
        assert_eq!(visit("Tue Dec 29 16:00:12 2026 - Thu Dec 31 18:00:12 2026 (2+02:00)", 25200), (at, "2 ngày 2 giờ".into()));
        assert_eq!(visit("Tue Dec 29 16:00:12 2026   still logged in", 25200), (at, "đang ở trong máy".into()));
        assert_eq!(
            visit("Tue Dec 29 16:00:12 2026 - crash                     (00:00)", 25200),
            (at, "chưa tới 1 phút, rồi máy tắt đột ngột".into())
        );
        assert_eq!(visit("Tue Dec 29 16:00 - 16:05  (00:05)", 25200), (None, "Tue Dec 29 16:00 - 16:05  (00:05)".into()));
    }

    #[test]
    fn reads_logins_from_the_journal() {
        let raw = "1798574172 1798574173 root 10.77.0.1 publickey\n1798570000 now an fd00::5 keyboard-interactive/pam\n1798560000 - ops 10.0.0.9 none\n1798550000 1798557260 root - console\nrác\n";
        let got = came(raw).into_iter().map(|(at, c)| format!("{at} {}", c.join("|"))).collect::<Vec<_>>();
        assert_eq!(
            got,
            [
                "1798574172 root|10.77.0.1|khóa SSH|chưa tới 1 phút",
                "1798570000 an|fd00::5|mật khẩu hoặc mã|đang ở trong máy",
                "1798560000 ops|10.0.0.9|không cần mật khẩu|không rõ ra lúc nào",
                "1798550000 root||ngồi tại máy|2 giờ 1 phút",
            ]
        );
    }

    #[test]
    fn reads_times() {
        assert_eq!(iso("1970-01-02T07:00:01+07:00 host sshd"), Some(86401));
        assert_eq!(iso("2026-12-29T08:36:57+0000 x"), Some(1798533417));
        assert_eq!(iso("2026-12-29T08:36:57.123456789Z x"), Some(1798533417));
        assert_eq!(iso("2026-12-29T15:36:57.5+07:00 x"), Some(1798533417));
        assert_eq!(iso("Dec 29 08:36:57 host"), None);
        assert_eq!((stamp(1798533417, 7 * 3600), stamp(0, -12600)), ("2026-12-29T15:36:57+07:00".into(), "1969-12-31T20:30:00-03:30".into()));
        assert_eq!(gmt("Jan  7 08:28:35 2027 GMT"), Some(1799310515));
    }

    #[test]
    fn refuses_nonsense() {
        for id in [
            "file:etc/hosts",
            "file:",
            "pid:1;reboot",
            "pid:-1",
            "ctr:--help",
            "svc:-x",
            "nic:../../x",
            "disk:../sda",
            "peer:1.2.3.4 or 1",
            "port:tcp:public:99999",
            "port:sctp:public:1",
            "port:tcp:$(x):1",
            "rm:/",
            "cpu:1",
        ] {
            assert!(plan(&Ask::new(id), "n").is_err(), "{id}");
        }
        for id in [
            "file:/etc/hosts",
            "pid:1",
            "ctr:shop-api",
            "svc:user@1000.service",
            "nic:eth0.10@bond0",
            "peer:fe80::1",
            "port:tcp:public:443",
            "port:tcp:fe80::1:22",
            "cpu",
            "net",
        ] {
            assert!(plan(&Ask::new(id), "n").is_ok(), "{id}");
        }
    }

    #[test]
    fn a_file_cannot_fake_a_section() {
        let raw = "\n@@k who\n0\n1000 +0000\n\n@@end who 0\n\n@@other end who 0\nstill inside\n\n@@k end who 0\n\n@@k b\ncut";
        let s = Secs::new(raw, "k");
        assert!(s.root && s.get("who").contains("still inside"));
        assert_eq!((s.get("b"), s.code("b")), ("cut", None));
    }

    #[test]
    fn a_command_behind_a_pipe_can_say_that_its_time_was_up() {
        let raw = "\n@@k who\n0\n1000 +0000\n\n@@k end who 0\n\n@@k a\none\n\n@@k slow\ntwo\n\n@@k end a 0\n\n@@k slow\n\n@@k b\nx\n@@other slow\n\n@@k end b 0\n\n@@k c\n\n@@k slow\n\n@@k end c 1\n";
        let s = Secs::new(raw, "k");
        assert_eq!((s.get("a").trim_end(), s.st("a"), s.good("a").is_empty()), ("one\ntwo", GroupStatus::Timeout, false));
        assert_eq!((s.st("b"), s.code("c")), (GroupStatus::Ok, Some(1)), "only the section it happened in, and a failure stays a failure");
        assert!(s.late() && !Secs::new("\n@@k b\nx\n\n@@k end b 0\n", "k").late());
    }
}
