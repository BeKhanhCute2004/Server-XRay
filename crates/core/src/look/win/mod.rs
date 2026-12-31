//! The same closer looks at a Windows Server: asked in PowerShell, and laid out in the same parts and tables as on Linux wherever the two
//! have something in common, so that the screens need not know which one it is.

mod cmp;
mod files;
mod host;
mod net;
mod run;

use super::*;
use crate::redact;
use crate::win::{person, slashes, stands_for, title, OWN};

const HEAD: &str = concat!(include_str!("../../win/head.ps1"), include_str!("look.ps1"));
/// Longer than the engine waits, so this is only for a line that was cut.
const LIMIT: u32 = 45;

fn body(kind: &str, arg: &str) -> Option<&'static str> {
    Some(match kind {
        "dir" => include_str!("dir.ps1"),
        "size" => include_str!("size.ps1"),
        "big" => include_str!("big.ps1"),
        "file" => include_str!("file.ps1"),
        "grep" => include_str!("grep.ps1"),
        "tree" => include_str!("tree.ps1"),
        "mnt" => include_str!("mnt.ps1"),
        "pid" => include_str!("pid.ps1"),
        "svc" if arg == "@windows" => include_str!("own.ps1"),
        "svc" => include_str!("svc.ps1"),
        "port" => include_str!("port.ps1"),
        "nic" => include_str!("nic.ps1"),
        "net" => include_str!("net.ps1"),
        "peer" => include_str!("peer.ps1"),
        "disk" => include_str!("disk.ps1"),
        "cpu" => include_str!("cpu.ps1"),
        "mem" => include_str!("mem.ps1"),
        "os" => include_str!("os.ps1"),
        "evt" => include_str!("evt.ps1"),
        "cmp" => include_str!("cmp.ps1"),
        _ => return None,
    })
}

/// Between single quotes PowerShell expands nothing. It takes the typographic ones for quotes as well.
pub(crate) fn quote(s: &str) -> String {
    let mut out = String::from("'");
    for c in s.chars() {
        if matches!(c, '\'' | '\u{2018}'..='\u{201B}') {
            out.push(c)
        }
        out.push(c)
    }
    out.push('\'');
    out
}

/// "C:/inetpub/logs": a whole path on a drive, without anything Windows does not take for a name
pub(crate) fn path(arg: &str) -> bool {
    let drive = matches!(arg.as_bytes(), [d, b':', b'/', ..] if d.is_ascii_alphabetic());
    drive && arg.len() <= 4096 && !arg[2..].chars().any(|c| c.is_control() || "\\:*?\"<>|".contains(c))
}

/// Whatever people call a service, a card or a log. Quotes keep it from being anything else.
fn name(arg: &str, not: &str) -> bool {
    !arg.is_empty() && arg.len() < 300 && !arg.chars().any(|c| c.is_control() || not.contains(c))
}
/// A name this program is willing to put into a command
pub(crate) fn named(kind: &str, arg: &str) -> bool {
    match kind {
        "svc" => name(arg, "/\\"),
        "pid" => arg.len() < 11 && arg.parse::<u32>().is_ok(),
        _ => false,
    }
}

/// The exact bytes to send, or why this request makes no sense.
pub fn plan(ask: &Ask, nonce: &str) -> Result<Vec<u8>, String> {
    let (kind, arg) = ask.split();
    let script = body(kind, arg).filter(|_| kind != "cmp" || !matches!(arg, "ctrs" | "kube")).ok_or_else(|| match kind {
        "ctr" | "kube" | "cmp" => "trên Windows Server app chưa xem được phần này".to_string(),
        _ => format!("không có loại '{kind}'"),
    })?;
    let mut vars: Vec<(&str, String)> = vec![];
    let mut arg = arg;
    let root = |p: &str| p.len() < 4;
    if kind == "grep" {
        let (path, text) = needle(arg);
        if text.is_empty() || text.len() > 300 || text.contains('\0') {
            return Err("cần có chữ để tìm, tối đa 300 ký tự".into());
        }
        vars.push(("text", text.into()));
        arg = path;
    }
    let ok = match kind {
        "grep" | "tree" if path(arg) && root(arg) => return Err("chỗ này quá rộng, hãy chọn một thư mục cụ thể".into()),
        "dir" => arg == "/" || path(arg),
        "size" | "big" | "file" | "grep" | "tree" => path(arg),
        "mnt" => path(&format!("{arg}/")),
        "pid" | "svc" => named(kind, arg),
        "nic" | "evt" => name(arg, "") || kind == "evt" && arg.is_empty(),
        "disk" => arg.strip_prefix("disk").is_some_and(|n| n.parse::<u16>().is_ok()),
        "cmp" => arg != "tree" && TOPICS.iter().any(|t| t.0 == arg),
        "peer" => arg.parse::<std::net::IpAddr>().is_ok(),
        "port" => {
            let (proto, rest) = arg.split_once(':').unwrap_or(("", ""));
            let (scope, port) = rest.rsplit_once(':').unwrap_or(("", ""));
            let at = match scope {
                "public" | "local" => Some("127.0.0.1".to_string()),
                s => s.parse::<std::net::IpAddr>().ok().map(|i| i.to_string()),
            };
            vars.extend([("proto", proto.into()), ("port", port.into()), ("at", at.clone().unwrap_or_default())]);
            matches!(proto, "tcp" | "udp") && port.parse::<u16>().is_ok() && at.is_some()
        }
        _ => arg.is_empty(),
    };
    if !ok {
        return Err(format!("'{}' không hợp lệ", ask.id));
    }
    if kind == "file" {
        let at = ask.at.clone().unwrap_or_else(|| if fs::is_log(arg) { "end".into() } else { "0".into() });
        if at != "end" && at.parse::<u32>().is_err() {
            return Err("vị trí trong file không hợp lệ".into());
        }
        vars.push(("page", at));
    }
    vars.push(("arg", arg.into()));
    let vars: String = vars.iter().map(|(k, v)| format!("${k} = {}\n", quote(v))).collect();
    // Everything else on the server goes first, and what this one starts takes after it.
    let calm = if heavy(ask) { "$own.PriorityClass = 'BelowNormal'\n" } else { "" };
    Ok(format!("$W = {LIMIT}; $K = '{nonce}'; $E = '{nonce} end'\n{vars}{}{calm}{}\npart done {{}}\n", crate::unix(HEAD), crate::unix(script))
        .into_bytes())
}

pub fn read(ask: &Ask, s: &Secs, d: &mut Detail) {
    let (kind, arg) = ask.split();
    match kind {
        "dir" => files::dir(s, arg, d),
        "size" => files::size(s, arg, d),
        "big" => files::big(s, arg, d),
        "file" => files::file(s, arg, ask.raw, d),
        "grep" => files::grep(s, needle(arg), ask.raw, d),
        "mnt" => files::mnt(s, arg, d),
        "disk" => host::disk(s, arg, d),
        "cpu" => host::cpu(s, d),
        "mem" => host::mem(s, d),
        "os" => host::os(s, d),
        "pid" => run::pid(s, arg, d),
        "svc" if arg == "@windows" => run::own(s, d),
        "svc" => run::svc(s, arg, d),
        "evt" => run::evt(s, arg, d),
        "port" => net::port(s, arg, d),
        "nic" => net::nic(s, arg, d),
        "net" => net::net(s, d),
        "peer" => net::peer(s, arg, d),
        "cmp" => cmp::cmp(s, arg, d),
        "tree" => cmp::tree(s, arg, d),
        _ => d.found = false,
    }
    if !s.root && !matches!(kind, "dir" | "file" | "size" | "big" | "grep" | "tree") {
        d.note(Info, "", "Tài khoản này không thuộc nhóm Administrators nên Windows giấu bớt. Muốn xem đủ thì đăng nhập bằng tài khoản quản trị.");
    }
}

/// One line of an answer, in its fields. A field that is not there reads as empty.
struct Line<'a>(Vec<&'a str>);
impl<'a> Line<'a> {
    fn s(&self, i: usize) -> &'a str {
        self.0.get(i).copied().unwrap_or("")
    }
    fn n(&self, i: usize) -> f64 {
        num(self.s(i))
    }
    fn t(&self, i: usize) -> i64 {
        self.n(i) as i64
    }
    fn yes(&self, i: usize) -> bool {
        matches!(self.s(i), "1" | "True")
    }
}
fn lines(raw: &str) -> impl Iterator<Item = Line<'_>> {
    raw.lines().filter(|l| !l.is_empty()).map(|l| Line(l.split('\t').collect()))
}
/// The one line of a part that has no more than that
fn first<'a>(s: &'a Secs, part: &str) -> Line<'a> {
    lines(s.good(part)).next().unwrap_or(Line(vec![]))
}
fn values(raw: &str) -> HashMap<&str, &str> {
    raw.lines().filter_map(|l| l.split_once('=')).collect()
}
/// The way Windows writes a path
pub(crate) fn back(path: &str) -> String {
    path.replace('/', "\\")
}
fn yes(x: bool) -> &'static str {
    if x {
        "có"
    } else {
        "không"
    }
}

/// Events as lines of a log, the oldest first
fn journal(raw: &str, zone: i64) -> String {
    let mut out: Vec<String> = lines(raw)
        .filter(|l| l.t(0) > 0)
        .map(|l| {
            let level = match l.s(1) {
                "1" => " critical",
                "2" => " error",
                "3" => " warning",
                _ => "",
            };
            format!("{} {}[{}]{level}: {}", stamp(l.t(0), zone), l.s(2).trim_start_matches("Microsoft-Windows-"), l.s(3), l.s(4))
        })
        .collect();
    out.reverse();
    out.join("\n")
}

struct Proc<'a> {
    pid: u32,
    parent: u32,
    born: i64,
    ram: f64,
    private: f64,
    session: &'a str,
    /// Seconds of processor time so far
    cpu: f64,
    read: f64,
    written: f64,
    name: &'a str,
    path: &'a str,
    args: &'a str,
}

/// Every process, whose it is, and which service it belongs to
struct Procs<'a> {
    list: Vec<Proc<'a>>,
    at: HashMap<u32, usize>,
    /// Services by process: name, program, and what it is called on screen
    services: HashMap<u32, Vec<(&'a str, &'a str, &'a str)>>,
    users: HashMap<u32, String>,
    /// The script itself, and the way it came in
    visit: HashSet<u32>,
}
impl<'a> Procs<'a> {
    fn read(s: &'a Secs) -> Self {
        let list: Vec<Proc> = lines(s.good("ps"))
            .filter(|l| l.0.len() > 11)
            .map(|l| Proc {
                pid: l.n(0) as u32,
                parent: l.n(1) as u32,
                born: l.t(2),
                ram: l.n(3),
                private: l.n(4),
                session: l.s(7),
                cpu: l.n(8) / 1000.0,
                read: l.n(9),
                written: l.n(10),
                name: l.s(11),
                path: l.s(12),
                args: l.s(13),
            })
            .collect();
        let at: HashMap<u32, usize> = list.iter().enumerate().map(|(i, p)| (p.pid, i)).collect();
        let mut services: HashMap<u32, Vec<_>> = HashMap::new();
        for l in lines(s.good("sv")) {
            services.entry(l.n(0) as u32).or_default().push((l.s(1), l.s(2), l.s(3)));
        }
        let host = s.get("who").lines().nth(3).unwrap_or("");
        let users = lines(s.good("us")).map(|l| (l.n(0) as u32, person(l.s(1), host))).collect();
        let mut out = Procs { list, at, services, users, visit: HashSet::new() };
        let mut step = s.me.parse().ok();
        while let Some(p) = step.and_then(|p| out.get(p)).filter(|p| !out.services.contains_key(&p.pid) && out.visit.len() < 12).map(|p| p.pid) {
            out.visit.insert(p);
            step = out.up(p);
        }
        out
    }
    fn get(&self, pid: u32) -> Option<&Proc<'a>> {
        self.at.get(&pid).map(|i| &self.list[*i])
    }
    /// Who started it. Windows hands numbers out again, so a parent that is younger is somebody else.
    fn up(&self, pid: u32) -> Option<u32> {
        let p = self.get(pid)?;
        self.get(p.parent).filter(|q| q.pid != pid && q.pid != 0 && q.born <= p.born).map(|q| q.pid)
    }
    /// The service it belongs to: what it is called, and where it can be looked at. Empty for a program somebody started.
    fn home(&self, pid: u32) -> (String, String) {
        let mut step = Some(pid);
        for i in 0..40 {
            let Some(p) = step else { break };
            if let Some(list) = self.services.get(&p) {
                let id = stands_for(list.iter().map(|x| (x.0, x.1)));
                // What Windows starts for somebody else is not a part of Windows.
                if id != OWN || i == 0 || self.get(pid).is_some_and(|p| p.path.is_empty() || crate::win::inside(p.path)) {
                    return (service(&id), id);
                }
                break;
            }
            step = self.up(p);
        }
        if self.get(pid).is_some_and(|p| p.pid == 4 || p.path.is_empty() && p.args.is_empty() || crate::win::inside(p.path) && p.session == "0") {
            return (service(OWN), OWN.into());
        }
        Default::default()
    }
    fn user(&self, pid: u32) -> String {
        self.users.get(&pid).cloned().unwrap_or_default()
    }
    fn args(&self, p: &Proc) -> String {
        redact::args(if p.args.trim().is_empty() { p.name } else { p.args.trim() })
    }
    /// "sqlservr.exe (1234)"
    fn tell(&self, pid: u32) -> String {
        match self.get(pid) {
            Some(p) if pid == 4 => format!("{} (4)", p.name),
            Some(p) => format!("{} ({pid})", p.name),
            None => pid.to_string(),
        }
    }
}
/// What a service is called on screen, from its id
fn service(id: &str) -> String {
    if id == OWN {
        "Nền của Windows".into()
    } else {
        title(id.trim_start_matches("svc:"))
    }
}
