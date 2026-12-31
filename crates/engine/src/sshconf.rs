//! Reads ~/.ssh/config the way OpenSSH does, for the settings that matter here, and turns a name
//! typed by a person into the list of machines to pass through.

use crate::fail;
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub fn home() -> Option<PathBuf> {
    // On Windows a HOME left behind by Git or Cygwin may not even be a Windows path.
    let names = if cfg!(windows) { ["USERPROFILE", "HOME"] } else { ["HOME", "USERPROFILE"] };
    names.iter().find_map(|n| std::env::var_os(n).filter(|p| !p.is_empty())).map(PathBuf::from)
}
pub fn local_user() -> String {
    ["USER", "LOGNAME", "USERNAME"].iter().find_map(|k| std::env::var(k).ok().filter(|v| !v.is_empty())).unwrap_or_default()
}

/// What past scans are filed under: the machine and the way to it, whoever logs in.
pub fn target(route: &[Hop]) -> String {
    let at = |h: &Hop| if h.port == 22 { h.host.to_lowercase() } else { format!("{}:{}", h.host.to_lowercase(), h.port) };
    route.iter().rev().map(at).collect::<Vec<_>>().join(" qua ")
}

/// What a person asks for. Everything but the host may be left to ~/.ssh/config.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(default)]
pub struct Spec {
    /// A host name, an address, or a name from ~/.ssh/config
    pub host: String,
    pub user: Option<String>,
    pub port: Option<u16>,
    pub key: Option<PathBuf>,
    /// "user@bastion:22,other", or "none" to go around the config file
    pub jump: Option<String>,
}

const NO_PASSWORD: &str = "Đừng gõ mật khẩu vào địa chỉ. Chỉ cần user@host, server hỏi mật khẩu thì app sẽ hỏi bạn.";
const AN_ADDRESS: &str = "cần địa chỉ dạng user@host hoặc user@host:port";
fn number(p: &str) -> Result<u16> {
    p.parse().ok().filter(|p| *p > 0).ok_or_else(|| fail("bad_request", format!("port không hợp lệ: {p}")))
}

impl Spec {
    /// `[user@]host[:port]`, or the whole ssh command people have in their notes.
    pub fn parse(s: &str) -> Result<Spec> {
        let mut said = words(s);
        let first = said.first().map(|w| w.to_ascii_lowercase()).unwrap_or_default();
        if first == "sshpass" {
            return Err(fail("bad_request", NO_PASSWORD));
        }
        if said.len() > 1 && (first == "ssh" || first == "ssh.exe") {
            said.remove(0);
        }
        match &said[..] {
            [one] => Spec::address(one),
            _ => Spec::command(said),
        }
    }

    /// What was chosen on its own comes before what the command says.
    pub fn with(self, key: Option<PathBuf>, jump: Option<String>) -> Spec {
        Spec { key: key.or(self.key), jump: jump.or(self.jump), ..self }
    }

    /// The arguments of ssh. What only shapes its terminal is skipped, what this app cannot do gets an answer.
    fn command(said: Vec<String>) -> Result<Spec> {
        let (mut to, mut user, mut port, mut key, mut jump) = (None, None, None, None, None);
        let mut said = said.into_iter();
        while let Some(w) = said.next() {
            let Some(flags) = w.strip_prefix('-') else {
                if to.replace(Spec::address(&w)?).is_some() {
                    return Err(fail("bad_request", "Ở đây chỉ nhận địa chỉ, không chạy lệnh kèm theo. Nối vào rồi dùng terminal."));
                }
                continue;
            };
            let Some((i, c)) = flags.char_indices().find(|(_, c)| !"46AaCfGgKkMNnqsTtVvXxYy".contains(*c)) else { continue };
            if !"pilJ".contains(c) {
                return Err(fail("bad_request", format!("Không dùng được -{c} ở đây. Chỉ cần user@host, kèm -p, -i, -l hoặc -J nếu có.")));
            }
            let rest = &flags[i + c.len_utf8()..];
            let value = if rest.is_empty() { said.next() } else { Some(rest.to_string()) };
            let v = value.ok_or_else(|| fail("bad_request", format!("thiếu giá trị sau -{c}")))?.trim_matches('\'').to_string();
            match c {
                'p' => port = Some(number(&v)?),
                'i' => key = Some(v.into()),
                'J' => jump = Some(v),
                _ if v.contains(':') => return Err(fail("bad_request", NO_PASSWORD)),
                _ => user = Some(v),
            }
        }
        let to: Spec = to.ok_or_else(|| fail("bad_request", AN_ADDRESS))?;
        Ok(Spec { user: to.user.or(user), port: to.port.or(port), key, jump, ..to })
    }

    /// `[user@]host[:port]`. A bare IPv6 address has several colons and therefore no port.
    fn address(s: &str) -> Result<Spec> {
        let s = s.strip_prefix("ssh://").unwrap_or(s).trim_end_matches('/');
        let (user, rest) = match s.rsplit_once('@') {
            Some((u, r)) => (Some(u.to_string()).filter(|u| !u.is_empty()), r),
            None => (None, s),
        };
        // user:password@host, as in a web address: this would end up in the list of servers.
        if user.as_ref().is_some_and(|u| u.contains(':')) {
            return Err(fail("bad_request", NO_PASSWORD));
        }
        let (host, port) = if let Some(r) = rest.strip_prefix('[') {
            let (h, tail) = r.split_once(']').ok_or_else(|| fail("bad_request", "thiếu dấu ] ở địa chỉ IPv6"))?;
            (h, tail.strip_prefix(':').map(number).transpose()?)
        } else {
            match rest.split_once(':') {
                Some((h, p)) if !p.contains(':') => (h, Some(number(p)?)),
                _ => (rest, None),
            }
        };
        if host.is_empty() || host.starts_with('-') || s.chars().any(|c| c.is_whitespace() || c.is_control()) {
            return Err(fail("bad_request", AN_ADDRESS));
        }
        Ok(Spec { host: host.into(), user, port, ..Default::default() })
    }
}

#[derive(Clone, Debug, PartialEq)]
enum When {
    Host(Vec<String>),
    Match(Vec<(String, String)>),
    /// A condition this program cannot check, such as `Match exec`
    Never,
}

#[derive(Default, Debug)]
pub struct Config {
    /// Every setting in file order, with all the conditions around it.
    lines: Vec<(Vec<When>, String, String)>,
    /// Concrete names in `Host` lines, for the list on the start page.
    pub names: Vec<String>,
}

/// One machine on the way, with everything needed to log in to it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Hop {
    pub alias: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    pub keys: Vec<PathBuf>,
    pub certs: Vec<PathBuf>,
    /// Only the keys named here, never the rest of the agent
    pub only: bool,
    /// None: the agent of this session. Some(""): no agent
    pub agent: Option<String>,
    pub key_alias: Option<String>,
    pub known_hosts: Vec<PathBuf>,
    pub proxy: Option<String>,
    pub timeout: u64,
    pub compress: bool,
}

/// Splits a value into words; quotes keep spaces.
fn words(s: &str) -> Vec<String> {
    let (mut out, mut cur, mut quoted, mut any) = (Vec::new(), String::new(), false, false);
    for c in s.chars() {
        match c {
            '"' => {
                quoted = !quoted;
                any = true;
            }
            c if c.is_whitespace() && !quoted => {
                if any || !cur.is_empty() {
                    out.push(std::mem::take(&mut cur));
                }
                any = false;
            }
            c => cur.push(c),
        }
    }
    if any || !cur.is_empty() {
        out.push(cur);
    }
    out
}

fn wild(p: &[u8], s: &[u8]) -> bool {
    match (p.first(), s.first()) {
        (None, None) => true,
        (Some(b'*'), _) => wild(&p[1..], s) || !s.is_empty() && wild(p, &s[1..]),
        (Some(b'?'), Some(_)) => wild(&p[1..], &s[1..]),
        (Some(a), Some(b)) if a.eq_ignore_ascii_case(b) => wild(&p[1..], &s[1..]),
        _ => false,
    }
}
/// A list of patterns matches when one of them does and none with "!" does.
fn listed<'a>(patterns: impl Iterator<Item = &'a str>, s: &str) -> bool {
    let mut yes = false;
    for p in patterns {
        match p.strip_prefix('!') {
            Some(p) if wild(p.as_bytes(), s.as_bytes()) => return false,
            None if wild(p.as_bytes(), s.as_bytes()) => yes = true,
            _ => {}
        }
    }
    yes
}

pub fn untilde(p: &str) -> PathBuf {
    match (p.strip_prefix("~/").or_else(|| p.strip_prefix("~\\")), home()) {
        (Some(r), Some(h)) if cfg!(windows) => h.join(r.replace('/', "\\")),
        (Some(r), Some(h)) => h.join(r),
        _ => PathBuf::from(p),
    }
}

/// A file somebody wrote by hand. Notepad may have put a mark in front, PowerShell may have made it UTF-16,
/// and a comment in an old code page must not hide all the rest.
pub fn read_text(path: &Path) -> std::io::Result<String> {
    std::fs::read(path).map(|b| decode(&b))
}
pub fn decode(b: &[u8]) -> String {
    match b {
        [0xff, 0xfe, r @ ..] => String::from_utf16_lossy(&r.as_chunks().0.iter().map(|c| u16::from_le_bytes(*c)).collect::<Vec<_>>()),
        [0xef, 0xbb, 0xbf, r @ ..] | r => String::from_utf8_lossy(r).into_owned(),
    }
}

impl Config {
    /// The person's own file first, then the one for the whole machine: the first value found wins.
    pub fn load() -> Config {
        let mut c = Config::default();
        if let Some(p) = std::env::var_os("XRAY_SSH_CONFIG") {
            c.read(Path::new(&p), &[], 0);
            return c;
        }
        if let Some(h) = home() {
            c.read(&h.join(".ssh/config"), &[], 0);
        }
        #[cfg(windows)]
        let system = PathBuf::from(std::env::var_os("PROGRAMDATA").unwrap_or_default()).join("ssh/ssh_config");
        #[cfg(not(windows))]
        let system = PathBuf::from("/etc/ssh/ssh_config");
        c.read(&system, &[], 0);
        c
    }

    fn read(&mut self, path: &Path, outer: &[When], depth: usize) {
        if let Ok(text) = read_text(path) {
            self.add(&text, path.parent().unwrap_or(Path::new("/")), outer, depth);
        }
    }

    fn add(&mut self, text: &str, dir: &Path, outer: &[When], depth: usize) {
        let mut at = outer.to_vec();
        for l in text.lines() {
            let l = l.trim();
            if l.is_empty() || l.starts_with('#') {
                continue;
            }
            let cut = l.find(|c: char| c.is_whitespace() || c == '=').unwrap_or(l.len());
            let key = l[..cut].to_ascii_lowercase();
            let value = l[cut..].trim_start().trim_start_matches('=').trim();
            match key.as_str() {
                "host" => {
                    let p = words(value);
                    for n in p.iter().filter(|n| !n.contains(['*', '?', '!'])) {
                        if !self.names.contains(n) {
                            self.names.push(n.clone());
                        }
                    }
                    at = outer.to_vec();
                    at.push(When::Host(p));
                }
                "match" => {
                    at = outer.to_vec();
                    at.push(Self::condition(&words(value)));
                }
                "include" if depth < 8 => {
                    for w in words(value) {
                        let p = untilde(&w);
                        let p = if p.is_absolute() { p } else { dir.join(p) };
                        for f in glob(&p) {
                            self.read(&f, &at, depth + 1);
                        }
                    }
                }
                "include" => {}
                // The rest of the line belongs to the command, quotes and all.
                "proxycommand" => self.lines.push((at.clone(), key, value.into())),
                _ => self.lines.push((at.clone(), key, words(value).join(" "))),
            }
        }
    }

    fn condition(w: &[String]) -> When {
        let mut out = Vec::new();
        let mut i = w.iter();
        while let Some(k) = i.next() {
            match k.to_ascii_lowercase().as_str() {
                "all" => {}
                k @ ("host" | "originalhost" | "user" | "localuser") => match i.next() {
                    Some(v) => out.push((k.to_string(), v.clone())),
                    None => return When::Never,
                },
                _ => return When::Never,
            }
        }
        When::Match(out)
    }

    fn values<'a>(&'a self, s: &'a Spec, keys: &'a [&str]) -> impl Iterator<Item = (&'a str, &'a str)> {
        let holds = move |w: &When| match w {
            When::Host(p) => listed(p.iter().map(String::as_str), &s.host),
            When::Match(c) => c.iter().all(|(k, v)| {
                let user = local_user();
                let x = match k.as_str() {
                    "user" => s.user.as_deref().unwrap_or(&user),
                    "localuser" => &user,
                    _ => &s.host,
                };
                listed(v.split(','), x)
            }),
            When::Never => false,
        };
        self.lines.iter().filter(move |(w, k, _)| keys.contains(&k.as_str()) && w.iter().all(holds)).map(|(_, k, v)| (k.as_str(), v.as_str()))
    }

    fn hop(&self, s: &Spec) -> Hop {
        let one = |k: &str| self.values(s, &[k]).next().map(|x| x.1.to_string());
        let yes = |k: &str| one(k).is_some_and(|v| v.eq_ignore_ascii_case("yes"));
        let user = s.user.clone().or_else(|| one("user")).unwrap_or_else(local_user);
        let port = s.port.or_else(|| one("port")?.parse().ok()).unwrap_or(22);
        let host = one("hostname").map(|h| h.replace("%h", &s.host).replace("%%", "%")).unwrap_or_else(|| s.host.clone());
        let fill = |v: &str| {
            let mut out = String::new();
            let mut i = v.chars();
            while let Some(c) = i.next() {
                match (c, if c == '%' { i.next() } else { None }) {
                    ('%', Some('h')) => out.push_str(&host),
                    ('%', Some('n')) => out.push_str(&s.host),
                    ('%', Some('p')) => out.push_str(&port.to_string()),
                    ('%', Some('r')) => out.push_str(&user),
                    ('%', Some('u')) => out.push_str(&local_user()),
                    ('%', Some('d')) => out.push_str(&home().unwrap_or_default().to_string_lossy()),
                    ('%', Some('%')) => out.push('%'),
                    ('%', Some(x)) => out.extend(['%', x]),
                    (c, _) => out.push(c),
                }
            }
            out
        };
        let paths = |k: &str| {
            let mut v: Vec<PathBuf> = self.values(s, &[k]).filter(|x| !x.1.eq_ignore_ascii_case("none")).map(|x| untilde(&fill(x.1))).collect();
            v.dedup();
            v
        };
        let keys = s.key.clone().map(|k| vec![untilde(&k.to_string_lossy())]).unwrap_or_else(|| paths("identityfile"));
        Hop {
            only: s.key.is_some() || yes("identitiesonly"),
            certs: if s.key.is_some() { vec![] } else { paths("certificatefile") },
            agent: match one("identityagent").as_deref() {
                None | Some("SSH_AUTH_SOCK") => None,
                Some(v) if v.eq_ignore_ascii_case("none") => Some(String::new()),
                Some(v) => Some(match v.strip_prefix('$') {
                    Some(k) => std::env::var(k).unwrap_or_default(),
                    None => untilde(&fill(v)).to_string_lossy().into_owned(),
                }),
            },
            key_alias: one("hostkeyalias"),
            known_hosts: one("userknownhostsfile").map(|v| v.split(' ').map(|p| untilde(&fill(p))).collect()).unwrap_or_default(),
            proxy: match self.values(s, &["proxyjump", "proxycommand"]).next() {
                Some(("proxycommand", v)) if !v.eq_ignore_ascii_case("none") && s.jump.is_none() => Some(fill(v)),
                _ => None,
            },
            timeout: one("connecttimeout").and_then(|v| v.parse().ok()).filter(|t| *t > 0).unwrap_or(10).min(120),
            compress: yes("compression"),
            alias: s.host.clone(),
            host,
            port,
            user,
            keys,
        }
    }

    /// Every machine from the first one reached directly to the server itself.
    pub fn route(&self, s: &Spec) -> Result<Vec<Hop>> {
        // A key that somebody names is meant. ssh would pass over a slip in its path and ask for a password instead, which explains nothing.
        if let Some(p) = s.key.as_ref().map(|k| untilde(&k.to_string_lossy())) {
            if let Err(e) = std::fs::read(&p) {
                let why = match e.kind() {
                    std::io::ErrorKind::NotFound => "không có file này".into(),
                    std::io::ErrorKind::PermissionDenied => "không có quyền đọc file này".into(),
                    _ => e.to_string(),
                };
                return Err(fail("key", format!("Không mở được khóa {}: {why}.", p.display())));
            }
        }
        self.walk(s, 0)
    }

    fn walk(&self, s: &Spec, depth: usize) -> Result<Vec<Hop>> {
        if depth > 6 {
            return Err(fail("bad_request", "ProxyJump trong ssh config đi vòng tròn hoặc quá dài"));
        }
        let mut out = Vec::new();
        let set = match self.values(s, &["proxyjump", "proxycommand"]).next() {
            Some(("proxyjump", v)) => Some(v.to_string()),
            _ => None,
        };
        let list = s.jump.clone().or(set).unwrap_or_default();
        let list = list.trim();
        if !list.is_empty() && !list.eq_ignore_ascii_case("none") {
            for (i, j) in list.split(',').enumerate() {
                let mut j = Spec::parse(j).with_context(|| format!("máy trung gian {j}"))?;
                if i == 0 {
                    // The first one may itself need a way in.
                    out.extend(self.walk(&j, depth + 1)?);
                } else {
                    j.jump = Some("none".into());
                    out.push(self.hop(&j));
                }
            }
        }
        out.push(self.hop(s));
        Ok(out)
    }

    /// What ~/.ssh/config makes of a name, to show next to it.
    pub fn summary(&self, name: &str) -> Hop {
        self.hop(&Spec { host: name.into(), ..Default::default() })
    }
}

/// Only the last part of the path may hold * or ?, which is how Include is used in practice.
fn glob(p: &Path) -> Vec<PathBuf> {
    let Some(name) = p.file_name().and_then(|n| n.to_str()) else { return vec![] };
    if !name.contains(['*', '?']) {
        return vec![p.into()];
    }
    let dir = std::fs::read_dir(p.parent().unwrap_or(Path::new("."))).into_iter().flatten().flatten();
    let mut v: Vec<PathBuf> = dir
        .filter(|e| e.file_name().to_str().is_some_and(|n| !n.starts_with('.') && wild(name.as_bytes(), n.as_bytes())))
        .map(|e| e.path())
        .collect();
    v.sort();
    v
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(text: &str) -> Config {
        let mut c = Config::default();
        c.add(text, Path::new("/nowhere"), &[], 0);
        c
    }
    fn spec(s: &str) -> Spec {
        Spec::parse(s).unwrap()
    }

    #[test]
    fn addresses() {
        assert_eq!(spec("an@web1"), Spec { host: "web1".into(), user: Some("an".into()), ..Default::default() });
        assert_eq!((spec("web1:2222").port, spec("[fe80::1]:23").port, spec("fe80::1").port), (Some(2222), Some(23), None));
        assert_eq!(spec("[fe80::1]:23").host, "fe80::1");
        assert_eq!(spec("a@b@host").user.as_deref(), Some("a@b"), "a domain account may hold an @");
        assert!(!Spec::parse("an:Bi-mat@host").unwrap_err().to_string().contains("Bi-mat"));
        for bad in ["", "an@", "an:x@host", "host:0", "host:x", "-oProxyCommand=x", "a b", "[::1"] {
            assert!(Spec::parse(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn a_whole_ssh_command() {
        let full = Spec {
            host: "web1".into(),
            user: Some("an".into()),
            port: Some(2222),
            key: Some("~/khóa của tôi/web".into()),
            jump: Some("b@bastion:22".into()),
        };
        assert_eq!(spec("ssh -p 2222 -i \"~/khóa của tôi/web\" -J b@bastion:22 an@web1"), full);
        assert_eq!(spec("  ssh.exe an@web1 -tAp2222 -Jb@bastion:22 -i \"~/khóa của tôi/web\" "), full);
        assert_eq!(spec("ssh -l an web1"), spec("an@web1"));
        assert_eq!(spec("ssh -vvv ssh://an@web1:22/"), spec("an@web1:22"));
        assert_eq!(spec("an@web1 -p 23").port, Some(23));
        assert_eq!(spec("ssh"), Spec { host: "ssh".into(), ..Default::default() });
        assert_eq!(full.clone().with(Some("k".into()), None), Spec { key: Some("k".into()), ..full.clone() }, "the field beside the address wins");
        for bad in [
            "ssh -p an@web1",
            "ssh -p x an@web1",
            "ssh an@web1 uptime",
            "ssh -L 80:a:80 an@web1",
            "ssh -o ProxyCommand=x an@web1",
            "ssh -p 22",
            "ssh -i",
            "sshpass -p x ssh an@web1",
            "ssh -l an:Bi-mat web1",
        ] {
            let e = Spec::parse(bad).unwrap_err().to_string();
            assert!(!e.contains("Bi-mat"), "{bad}: {e}");
        }
        assert!(Spec::parse("ssh -N -D 1080 an@web1").unwrap_err().to_string().contains("-D"), "says which one");
    }

    /// Pieces of addresses, commands and config files, put together at random.
    #[test]
    fn nothing_typed_or_written_takes_it_down() {
        let bits: Vec<&str> =
            "ssh ;ssh.exe ;-p;-i;-J;-l;-tA;--; ;  ;\t;\n;\r\n;\";';\\;@;:;[;];:22;:99999999999;[::1];%h;%%;%;~;~/;*;?;!;!*;,;=; = ;#;\
            Host ;Match ;host ;exec ;all;HostName ;ProxyJump ;Port ;IdentityFile ;a;ệ;\u{feff}"
                .split(';')
                .collect();
        let mut dice = 0x9e37_79b9_7f4a_7c15_u64;
        let mut roll = |sides: usize| {
            dice ^= dice << 13;
            dice ^= dice >> 7;
            dice ^= dice << 17;
            (dice % sides as u64) as usize
        };
        for _ in 0..30_000 {
            let mut text = |n: usize| (0..=roll(n)).map(|_| bits[roll(bits.len())]).collect::<String>();
            let (typed, written) = (text(8), text(30));
            if let Ok(s) = Spec::parse(&typed) {
                let c = config(&written);
                c.summary(&s.host);
                let _ = c.route(&s.with(None, Some(text(4))));
            }
            decode(written.as_bytes());
        }
    }

    #[test]
    fn first_value_wins_and_patterns_exclude() {
        let c = config(
            "Host web* !web9\n  User deploy\n  Port=2200\n  IdentityFile \"~/my keys/web\"\nHost web1\n  HostName 10.0.0.%h\n  User nobody\nHost *\n  User ops\n  IdentityFile ~/.ssh/all\n",
        );
        let h = c.hop(&spec("web1"));
        assert_eq!((h.user.as_str(), h.port, h.host.as_str()), ("deploy", 2200, "10.0.0.web1"));
        assert_eq!(h.keys, [untilde("~/my keys/web"), untilde("~/.ssh/all")], "every key file is collected");
        assert_eq!(c.hop(&spec("web9")).user, "ops");
        assert_eq!(c.hop(&spec("an@web1:22")).user, "an", "what a person types beats the file");
        assert_eq!(c.hop(&spec("an@web1:22")).port, 22);
        assert_eq!(c.names, ["web1"]);
    }

    #[test]
    fn a_way_through_other_machines() {
        let c = config(
            "Host db\n  HostName 10.9.0.4\n  ProxyJump ops@inner:2022\nHost inner\n  HostName 10.9.0.2\n  ProxyJump gate\nHost gate\n  HostName gate.example.com\n  User jump\nHost odd\n  ProxyCommand nc -X 5 %h %p\n  ProxyJump gate\nHost loop\n  ProxyJump loop\n",
        );
        let way: Vec<String> = c.route(&spec("db")).unwrap().iter().map(|h| format!("{}@{}:{}", h.user, h.host, h.port)).collect();
        assert_eq!(way[..2], ["jump@gate.example.com:22", "ops@10.9.0.2:2022"]);
        assert!(way[2].ends_with("@10.9.0.4:22"));
        assert_eq!(c.route(&Spec { jump: Some("none".into()), ..spec("db") }).unwrap().len(), 1);
        assert_eq!(c.route(&Spec { jump: Some("a,b".into()), ..spec("db") }).unwrap().len(), 3);
        let odd = c.route(&spec("odd")).unwrap();
        assert_eq!((odd.len(), odd[0].proxy.as_deref()), (1, Some("nc -X 5 odd 22")), "the first of the two settings counts");
        assert!(c.route(&spec("loop")).is_err());
        let slip = c.route(&Spec { key: Some("~/.ssh/khong-co-that".into()), ..spec("db") }).unwrap_err().to_string();
        assert!(slip.contains("khong-co-that") && slip.contains("không có file này"), "{slip}");
    }

    #[test]
    fn files_written_on_windows() {
        let p = std::env::temp_dir().join(format!("xray-note-{}", std::process::id()));
        let text = "Host web\r\n  User an\r\n  # máy chính\r\n  Port 2200\r\n";
        let wide: Vec<u8> = [0xff, 0xfe].into_iter().chain(text.encode_utf16().flat_map(u16::to_le_bytes)).collect();
        let old_code_page: Vec<u8> = text.chars().map(|c| if c.is_ascii() { c as u8 } else { 0xe1 }).collect();
        for bytes in [text.as_bytes().to_vec(), [b"\xef\xbb\xbf", text.as_bytes()].concat(), wide, old_code_page] {
            std::fs::write(&p, &bytes).unwrap();
            let mut c = Config::default();
            c.read(&p, &[], 0);
            let h = c.hop(&spec("web"));
            assert_eq!((h.user.as_str(), h.port, c.names.len()), ("an", 2200, 1), "{:?}", &bytes[..4]);
        }
        std::fs::remove_file(&p).unwrap();
    }

    #[test]
    fn match_blocks() {
        let c = config("Match host a,b user root\n  Port 1\nMatch exec \"true\"\n  Port 2\nMatch all\n  Port 3\n");
        assert_eq!((c.hop(&spec("root@a")).port, c.hop(&spec("x@a")).port), (1, 3), "a condition that cannot be checked never holds");
    }

    #[test]
    fn includes_keep_the_condition_around_them() {
        let d = std::env::temp_dir().join(format!("xray-conf-{}", std::process::id()));
        std::fs::create_dir_all(d.join("conf.d")).unwrap();
        std::fs::write(d.join("conf.d/a.conf"), "User inside\nHost extra\n  Port 9\n").unwrap();
        std::fs::write(d.join("config"), "Host web\n  Include conf.d/*.conf\nHost *\n  User outside\n").unwrap();
        let mut c = Config::default();
        c.read(&d.join("config"), &[], 0);
        std::fs::remove_dir_all(&d).unwrap();
        assert_eq!((c.hop(&spec("web")).user, c.hop(&spec("other")).user), ("inside".into(), "outside".into()));
        assert_eq!(c.hop(&spec("extra")).port, 22, "a Host inside an Include only counts when the outer one does");
    }
}
