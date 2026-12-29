//! Who may act as root: the rules of sudo, read the way sudo reads them.
use super::{Row, Secs};
use crate::redact;
use std::collections::HashMap;

/// Accounts and groups, to put names to what a rule speaks of
#[derive(Default)]
pub struct People<'a> {
    /// uid, gid, name
    users: Vec<(&'a str, &'a str, &'a str)>,
    /// gid, name, members
    groups: Vec<(&'a str, &'a str, Vec<&'a str>)>,
    /// Groups may also come from a directory such as LDAP or AD, which only that directory can list.
    elsewhere: bool,
}

impl<'a> People<'a> {
    pub fn new(s: &'a Secs) -> Self {
        let users = s.get("users").lines().map(|l| l.split(':').collect::<Vec<_>>()).filter(|f| f.len() >= 7).map(|f| (f[2], f[3], f[0]));
        let groups = s.get("groups").lines().map(|l| l.split(':').collect::<Vec<_>>()).filter(|f| f.len() >= 4);
        People {
            users: users.collect(),
            groups: groups.map(|f| (f[2], f[0], f[3].split(',').filter(|u| !u.is_empty()).collect())).collect(),
            elsewhere: s.get("nss").split_whitespace().any(|w| matches!(w, "sss" | "ldap" | "winbind" | "nis" | "nisplus")),
        }
    }

    /// Everybody in a group, also those for whom it is the group they start with. Nothing when this server does not list the group.
    fn of(&self, group: &str) -> Option<Vec<&'a str>> {
        let (gid, _, named) = self.groups.iter().find(|g| g.1 == group)?;
        let mut all = named.clone();
        all.extend(self.users.iter().filter(|u| u.1 == *gid && !named.contains(&u.2)).map(|u| u.2));
        Some(all)
    }
}

/// One rule for one person or group.
#[derive(Debug, PartialEq)]
struct Rule {
    who: String,
    what: String,
    all: bool,
    ask: &'static str,
    file: String,
}

const TAGS: [&str; 16] = [
    "NOPASSWD:",
    "PASSWD:",
    "NOEXEC:",
    "EXEC:",
    "SETENV:",
    "NOSETENV:",
    "FOLLOW:",
    "NOFOLLOW:",
    "INTERCEPT:",
    "NOINTERCEPT:",
    "LOG_INPUT:",
    "NOLOG_INPUT:",
    "LOG_OUTPUT:",
    "NOLOG_OUTPUT:",
    "MAIL:",
    "NOMAIL:",
];

/// Names of lists, as "User_Alias OPS = an, binh : WEB = chi" gives them
type Lists = HashMap<String, Vec<String>>;

/// A list with the names of other lists in it written out
fn spell(items: &[String], lists: &Lists, deep: usize) -> Vec<String> {
    items
        .iter()
        .flat_map(|i| match lists.get(i.as_str()) {
            Some(more) if deep < 5 && more.len() < 200 => spell(more, lists, deep + 1),
            _ => vec![i.clone()],
        })
        .take(200)
        .collect()
}

/// Without the backslashes that keep sudo from seeing a comma or a colon
fn plain(s: &str) -> String {
    let mut c = s.chars();
    std::iter::from_fn(|| c.next().and_then(|x| if x == '\\' { c.next() } else { Some(x) })).collect()
}

/// Cuts at every comma that is not escaped and not inside brackets.
fn commas(s: &str) -> Vec<String> {
    let (mut out, mut now, mut deep, mut escaped) = (vec![], String::new(), 0i32, false);
    for c in s.chars() {
        match c {
            _ if escaped => escaped = false,
            '\\' => escaped = true,
            '(' => deep += 1,
            ')' => deep -= 1,
            ',' if deep <= 0 => {
                out.push(now.trim().to_string());
                now.clear();
                continue;
            }
            _ => {}
        }
        now.push(c);
    }
    out.push(now.trim().to_string());
    out.retain(|x| !x.is_empty());
    out
}

/// What came after "#", unless it is a user's number
fn uncomment(l: &str) -> &str {
    let b = l.as_bytes();
    let at = (0..b.len()).find(|&i| b[i] == b'#' && !b.get(i + 1).is_some_and(u8::is_ascii_digit) && (i == 0 || !b"%\\".contains(&b[i - 1])));
    l[..at.unwrap_or(l.len())].trim()
}

fn rules(raw: &str) -> Vec<Rule> {
    let mut lines: Vec<(&str, String)> = vec![];
    for (file, text) in raw.lines().filter_map(|l| l.split_once(':')) {
        // sudo itself passes over these.
        let name = file.rsplit('/').next().unwrap_or("");
        if file.contains("/sudoers.d/") && (name.contains('.') || name.ends_with('~')) {
            continue;
        }
        match lines.last_mut() {
            Some((f, before)) if *f == file && before.ends_with('\\') => {
                before.pop();
                before.push(' ');
                before.push_str(text.trim());
            }
            _ => lines.push((file, text.trim().to_string())),
        }
    }
    let (mut users, mut runs) = (Lists::new(), Lists::new());
    let (mut root_word, mut never) = (false, false);
    for (_, l) in &lines {
        let l = uncomment(l);
        if let Some(set) = l.strip_prefix("Defaults").filter(|x| x.starts_with(char::is_whitespace)) {
            for o in set.split([',', ' ', '\t']) {
                root_word |= matches!(o, "targetpw" | "rootpw" | "runaspw");
                never |= o == "!authenticate";
            }
        }
        let Some((kind, rest)) = l.split_once(char::is_whitespace) else { continue };
        let lists = match kind {
            "User_Alias" => &mut users,
            "Cmnd_Alias" | "Cmd_Alias" => &mut runs,
            _ => continue,
        };
        // Several can stand on one line, with ":" in between.
        for one in rest.split(" : ") {
            if let Some((name, of)) = one.split_once('=') {
                lists.insert(name.trim().to_string(), commas(of));
            }
        }
    }
    let mut out = vec![];
    for (file, l) in &lines {
        let l = uncomment(l);
        if ["Defaults", "User_Alias", "Cmnd_Alias", "Cmd_Alias", "Host_Alias", "Runas_Alias", "@include"].iter().any(|k| l.starts_with(k)) {
            continue;
        }
        let Some((left, right)) = l.split_once('=') else { continue };
        // "an, binh ALL": people up to the first word that no comma holds on to. A group may have spaces in it, written "\ ".
        let mut who = String::new();
        for w in left.replace("\\ ", "\u{1}").split_whitespace() {
            if !who.is_empty() && !who.ends_with(',') && !w.starts_with(',') {
                break;
            }
            who.push_str(w);
        }
        let (mut may, mut not, mut free, mut all) = (vec![], vec![], false, false);
        let (mut asked, mut unasked) = (0, 0);
        // "(postgres) ALL" makes nobody root.
        let mut other = String::new();
        for item in commas(right) {
            let mut c = item.as_str();
            loop {
                c = c.trim_start();
                if let Some((by, rest)) = c.strip_prefix('(').and_then(|x| x.split_once(')')) {
                    let by = by.split(':').next().unwrap_or("").trim();
                    other = if by.split(',').any(|u| ["ALL", "root", "#0"].contains(&u.trim())) {
                        String::new()
                    } else {
                        format!(" (chạy bằng {by})")
                    };
                    c = rest;
                } else if let Some(t) = TAGS.iter().find(|t| c.starts_with(**t)) {
                    free = match *t {
                        "NOPASSWD:" => true,
                        "PASSWD:" => false,
                        _ => free,
                    };
                    c = &c[t.len()..];
                } else {
                    break;
                }
            }
            for c in spell(&[c.trim().to_string()], &runs, 0) {
                if let Some(x) = c.strip_prefix('!') {
                    not.push(plain(x));
                } else {
                    all |= c == "ALL" && other.is_empty();
                    *(if free { &mut unasked } else { &mut asked }) += 1;
                    may.push(format!("{}{other}", if c == "ALL" { "mọi lệnh".into() } else { plain(&c) }));
                }
            }
        }
        if may.is_empty() {
            continue;
        }
        let mut what = if all { "mọi lệnh".to_string() } else { may.join(", ") };
        if !not.is_empty() {
            what.push_str(&format!(", trừ {}", not.join(", ")));
        }
        let ask = match (never || asked == 0, unasked) {
            (true, _) => "không hỏi",
            (_, 0) if root_word => "của root",
            (_, 0) => "có",
            _ => "tùy lệnh",
        };
        let names: Vec<String> = who.split(',').filter(|x| !x.is_empty()).map(|x| x.replace('\u{1}', " ")).collect();
        for who in spell(&names, &users, 0).into_iter().filter(|w| !w.starts_with('!')) {
            out.push(Rule { who: who.trim_matches('"').to_string(), what: redact::args(&what), all, ask, file: file.to_string() });
        }
    }
    out
}

/// The rules as rows, and everybody they let do anything as root. A row is tagged "on" when it lets somebody in, and "any" when that is everybody.
pub fn sudo<'a>(raw: &str, p: &People<'a>) -> (Vec<Row>, Vec<&'a str>) {
    let mut able: Vec<&str> = vec![];
    let mut rows = vec![];
    for r in rules(raw) {
        let mut link = format!("file:{}", r.file);
        let (name, tag) = match r.who.strip_prefix('%') {
            _ if r.who == "root" || r.who == "#0" => continue,
            _ if r.who == "ALL" => ("mọi tài khoản".to_string(), if r.all { "any" } else { "on" }),
            Some(g) => {
                let g = g.trim_start_matches(':');
                let g = g.strip_prefix('#').and_then(|id| p.groups.iter().find(|x| x.0 == id)).map_or(g, |x| x.1);
                match p.of(g) {
                    Some(m) if m.iter().all(|u| *u == "root") => (format!("nhóm {g} (chưa có ai)"), ""),
                    None if !p.elsewhere => (format!("nhóm {g} (server không có nhóm này)"), ""),
                    None => (format!("nhóm {g} (thành viên nằm ở LDAP hay AD)"), "on"),
                    Some(m) => {
                        let more = if m.len() > 6 { format!(" và {} người nữa", m.len() - 6) } else { String::new() };
                        let few = m[..m.len().min(6)].join(", ");
                        able.extend(m.iter().filter(|_| r.all && r.ask != "của root"));
                        (format!("nhóm {g} ({few}{more})"), "on")
                    }
                }
            }
            None => {
                let u = r.who.strip_prefix('#').and_then(|id| p.users.iter().find(|x| x.0 == id)).map_or(r.who.as_str(), |x| x.2);
                match p.users.iter().find(|x| x.2 == u) {
                    Some(x) => able.extend((r.all && r.ask != "của root").then_some(x.2)),
                    None => link.clear(),
                }
                (u.strip_prefix('+').map_or(u.to_string(), |n| format!("netgroup {n}")), "on")
            }
        };
        // Whoever has to type the password of root gets nothing from the rule.
        let tag = if r.ask == "của root" { "" } else { tag };
        rows.push(Row::new([name, r.what, r.ask.to_string(), r.file]).link(link).tag(tag));
    }
    rows.sort_by_key(|r| r.tag.is_empty());
    able.sort_unstable();
    able.dedup();
    (rows, able)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all(raw: &str) -> Vec<String> {
        rules(raw).into_iter().map(|r| format!("{} | {} | {} | {}", r.who, r.what, r.ask, r.file)).collect()
    }

    #[test]
    fn reads_the_rules_of_sudo() {
        assert_eq!(
            all("/etc/sudoers:Defaults\tenv_reset\n/etc/sudoers:root\tALL=(ALL:ALL) ALL\n/etc/sudoers:%sudo\tALL=(ALL:ALL) ALL # everybody in the group\n/etc/sudoers:@includedir /etc/sudoers.d\n/etc/sudoers.d/90-cloud-init-users:ubuntu ALL=(ALL) NOPASSWD:ALL"),
            ["root | mọi lệnh | có | /etc/sudoers", "%sudo | mọi lệnh | có | /etc/sudoers", "ubuntu | mọi lệnh | không hỏi | /etc/sudoers.d/90-cloud-init-users"]
        );
        // Lists, lines that go on, several people, exceptions, a number, a group with a space.
        assert_eq!(
            all("/a:User_Alias OPS = an, binh : WEB = chi\n/a:Cmnd_Alias NGINX = /usr/bin/systemctl restart nginx, \\\n/a:  /usr/bin/systemctl reload nginx\n/a:OPS, dung ALL = (root) NOPASSWD: NGINX, PASSWD: /usr/bin/apt\n/a:WEB ALL=(ALL) ALL, !/usr/bin/passwd root\n/a:#1001 ALL=NOPASSWD:/usr/bin/id\n/a:%domain\\ admins ALL=(ALL) ALL\n/a:dba ALL=(postgres) NOPASSWD: ALL, /usr/bin/id"),
            [
                "an | /usr/bin/systemctl restart nginx, /usr/bin/systemctl reload nginx, /usr/bin/apt | tùy lệnh | /a",
                "binh | /usr/bin/systemctl restart nginx, /usr/bin/systemctl reload nginx, /usr/bin/apt | tùy lệnh | /a",
                "dung | /usr/bin/systemctl restart nginx, /usr/bin/systemctl reload nginx, /usr/bin/apt | tùy lệnh | /a",
                "chi | mọi lệnh, trừ /usr/bin/passwd root | có | /a",
                "#1001 | /usr/bin/id | không hỏi | /a",
                "%domain admins | mọi lệnh | có | /a",
                "dba | mọi lệnh (chạy bằng postgres), /usr/bin/id (chạy bằng postgres) | không hỏi | /a",
            ]
        );
        // openSUSE lets everybody in who knows the password of root.
        assert_eq!(
            all("/usr/etc/sudoers:Defaults targetpw   # ask for the password of the target user\n/usr/etc/sudoers:ALL   ALL=(ALL) ALL   # WARNING!"),
            ["ALL | mọi lệnh | của root | /usr/etc/sudoers"]
        );
        // Files with a dot in their name are passed over by sudo, and a list that names itself has an end.
        assert_eq!(
            all("/etc/sudoers.d/an.nguyen:an ALL=(ALL) ALL\n/etc/sudoers.d/x~:an ALL=ALL\n/a:User_Alias A = A, A\n/a:A ALL"),
            Vec::<String>::new()
        );
        assert!(all("/a:User_Alias A = A, A\n/a:A ALL=ALL").len() <= 200);
    }
}
