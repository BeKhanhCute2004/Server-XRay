//! Masks values that look like secrets, before anything is stored or shown.
//! This is best effort: it cannot recognise every secret. When in doubt it hides, because one click shows a file as it is.

/// What announces a secret inside a name, once `_`, `-` and `.` are taken out.
const WORDS: [&str; 19] = [
    "password",
    // The same in Vietnamese: MatKhau, mat_khau_db
    "matkhau",
    "passwd",
    "passphrase",
    "pwd",
    "secret",
    "token",
    "apikey",
    "credential",
    "privatekey",
    "presharedkey",
    "accesskey",
    "encryptionkey",
    "signingkey",
    "masterkey",
    "authkey",
    "keydata",
    "requirepass",
    "masterauth",
];
/// Names that end like this are about a secret, or say where it is, but do not hold it.
const ABOUT: [&str; 34] = [
    "name",
    "file",
    "path",
    "dir",
    "type",
    "ttl",
    "length",
    "size",
    "age",
    "policy",
    "url",
    "uri",
    "endpoint",
    "encryption",
    "authentication",
    "expiry",
    "days",
    "algo",
    "algorithm",
    "method",
    "scheme",
    "rounds",
    "tries",
    "timeout",
    "attempts",
    "limit",
    "interval",
    "issuer",
    "header",
    "prompt",
    "plugin",
    "provider",
    "mode",
    "version",
];
/// Names that only sound like a secret: sudoers, a service of Kerberos, systemd, and the "pass" of a proxy.
const OTHER: [&str; 13] = [
    "nopasswd",
    "nopassword",
    "kpasswd",
    "importcredential",
    "loadcredential",
    "loadcredentialencrypted",
    "conditioncredential",
    "assertcredential",
    "bypass",
    "compass",
    "proxypass",
    "cgipass",
    "grpcpass",
];
/// Names whose secret follows without any sign in between.
const EAGER: [&str; 11] = [
    "requirepass",
    "masterauth",
    "insecurepassword",
    "rootpw",
    "olcrootpw",
    "bindpw",
    "rocommunity",
    "rwcommunity",
    "rocommunity6",
    "rwcommunity6",
    "trapcommunity",
];
/// How well-known tokens begin, and how long they are at least.
const TOKENS: [(&str, usize); 31] = [
    ("AKIA", 20),
    ("ASIA", 20),
    ("ghp_", 30),
    ("gho_", 30),
    ("ghu_", 30),
    ("ghs_", 30),
    ("ghr_", 30),
    ("github_pat_", 30),
    ("glpat-", 20),
    ("glrt-", 20),
    ("xoxb-", 20),
    ("xoxp-", 20),
    ("xoxa-", 20),
    ("xapp-", 20),
    ("sk_live_", 20),
    ("sk_test_", 20),
    ("rk_live_", 20),
    ("whsec_", 20),
    ("sk-", 32),
    ("AIza", 35),
    ("ya29.", 30),
    ("npm_", 36),
    ("pypi-", 40),
    ("hf_", 30),
    ("SG.", 40),
    ("dckr_pat_", 20),
    ("hvs.", 20),
    ("shpat_", 30),
    ("dop_v1_", 40),
    ("tskey-", 20),
    ("AGE-SECRET-KEY-", 30),
];
/// Short flags that carry a password, for the programs that use them that way.
const FLAGS: [(&[&str], &[&str], Carries); 7] = [
    (&["mysql", "mysqldump", "mysqladmin", "mysqlimport", "mariadb", "mariadb-dump", "mariadb-admin", "7z", "7za"], &["-p"], Carries::Glued),
    (&["sshpass", "mongo", "mongosh", "mongodump", "mongorestore", "login"], &["-p"], Carries::Either),
    (&["redis-cli"], &["-a"], Carries::Either),
    (&["ldapsearch", "ldapadd", "ldapmodify", "ldapdelete", "ldapwhoami"], &["-w"], Carries::Either),
    (&["zip", "unzip"], &["-P"], Carries::Either),
    (&["snmpwalk", "snmpget", "snmpbulkwalk", "snmpset"], &["-c"], Carries::Either),
    (&["curl", "smbclient"], &["-u", "--user", "-U", "--proxy-user"], Carries::Pair),
];
#[derive(Clone, Copy, PartialEq)]
enum Carries {
    /// Right behind the flag; the flag alone makes the program ask
    Glued,
    /// Right behind the flag, or as the next word
    Either,
    /// The next word is a name, a sign and the password
    Pair,
}
/// Files that hold nothing but secrets: of each line only what says whose they are is shown.
const VAULTS: [&str; 7] = [".pgpass", "sasl_passwd", "passwd.client", "chap-secrets", "pap-secrets", "ipsec.secrets", ".htpasswd"];

type Cuts = Vec<(usize, usize)>;

fn plain(name: &str) -> String {
    name.chars().filter(char::is_ascii_alphanumeric).map(|c| c.to_ascii_lowercase()).collect()
}
fn announces(n: &str) -> bool {
    // PWD is the folder a shell is in.
    if matches!(n, "pwd" | "oldpwd") || n.contains("tokeniz") || ABOUT.iter().chain(&OTHER).any(|w| n.ends_with(w)) {
        return false;
    }
    WORDS.iter().any(|w| n.contains(w)) || n.ends_with("pass") || EAGER.contains(&n)
}
/// API_TOKEN, DB_PASS: whether something with this name holds a secret.
pub(crate) fn sensitive(name: &str) -> bool {
    announces(&plain(name))
}

/// Values that give nothing away, whatever the name in front of them says.
fn harmless(name: &str, v: &str) -> bool {
    const SAID: [&str; 32] = [
        "on",
        "off",
        "yes",
        "no",
        "true",
        "false",
        "none",
        "null",
        "nil",
        "undefined",
        "enabled",
        "disabled",
        "all",
        "ask",
        "prompt",
        "x",
        "md5",
        "sha256",
        "sha512",
        "scram-sha-256",
        "bcrypt",
        "yescrypt",
        "publickey",
        "prohibit-password",
        "without-password",
        "sufficient",
        "required",
        "requisite",
        "optional",
        "include",
        "substack",
        "forced-commands-only",
    ];
    const NSS: [&str; 11] = ["files", "compat", "db", "systemd", "sss", "ldap", "nis", "nisplus", "hesiod", "winbind", "extrausers"];
    let holds = || WORDS.iter().any(|w| name.ends_with(w)) || name.ends_with("pass");
    let variable =
        |x: &str| x.starts_with(|c: char| c.is_ascii_alphabetic() || c == '_') && x.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_');
    !v.chars().any(char::is_alphanumeric)
        || SAID.contains(&v.to_ascii_lowercase().as_str())
        // A number is a limit or a time, unless the name is just the word for a secret.
        || v.len() < 7 && v.bytes().all(|c| c.is_ascii_digit() || c == b'.') && !holds()
        // It comes from somewhere else: $NAME, ${NAME}, $(command), {{ template }}
        || v.strip_prefix("${").and_then(|x| x.strip_suffix('}')).or(v.strip_prefix('$')).is_some_and(variable)
        || ["$(", "{{", "{%", "<%", "%(", "%{", "env:"].iter().any(|p| v.starts_with(p))
        || matches!(v, "{" | "[" | "(" | "{}" | "[]" | "()")
        || v.starts_with('<') && v.ends_with('>')
        || name == "passwd" && v.split_whitespace().all(|w| NSS.contains(&w) || w.starts_with('['))
        || path(v)
}
/// A path to where the secret lives is useful and is not the secret.
fn path(v: &str) -> bool {
    let v = v.strip_prefix("file:").or(v.strip_prefix("unix:")).unwrap_or(v);
    v.len() < 200
        && ["/", "~/", "./", "../", "$"].iter().any(|p| v.starts_with(p))
        && v[1..].contains('/')
        && v.split('/').all(|p| p.len() < 25 || p.contains(['.', '-', '_']))
}
/// Looks made by a machine: long, with letters and digits, and not something with a structure of its own.
fn random(v: &str) -> bool {
    v.len() >= 16
        && v.bytes().all(|c| c.is_ascii_alphanumeric() || b"+/=_-:".contains(&c))
        && v.bytes().any(|c| c.is_ascii_digit())
        && v.bytes().any(|c| c.is_ascii_alphabetic())
        && !v.starts_with('/')
        && !v.contains("//")
}

fn till(b: &[u8], from: usize, stop: impl Fn(u8) -> bool) -> usize {
    (from..b.len()).find(|&i| stop(b[i])).unwrap_or(b.len())
}
fn blank(c: u8) -> bool {
    c.is_ascii_whitespace()
}

/// Nothing stands before the name but the marker of a comment or a list, or a word that says a setting follows.
fn first(before: &str) -> bool {
    let t = before.trim_matches(|c: char| c.is_whitespace() || "#;-*\"'".contains(c));
    t.is_empty() || ["export", "set", "setenv", "SetEnv", "ENV", "ARG", "env", "declare -x", "readonly", "const", "let", "var"].contains(&t)
}

/// What has to be remembered from one line to the next.
#[derive(Default)]
pub struct Veil {
    /// The file holds nothing but secrets
    vault: bool,
    /// A line of one word is the secret itself, as in /run/secrets
    lone: bool,
    /// Lines may come from the middle of a key, as in the result of a search
    torn: bool,
    /// Inside a private key
    key: bool,
    /// This many lines of a PuTTY key are still to come.
    left: usize,
    /// The value is a block below its name, indented further than this
    block: Option<usize>,
    /// A name was given as "name: DB_PASSWORD"; the value may follow.
    named: bool,
    pub hidden: usize,
}

impl Veil {
    /// For the lines of this file. An empty path says nothing about them.
    pub fn of(path: &str) -> Veil {
        let name = path.rsplit('/').next().unwrap_or(path);
        Veil {
            vault: VAULTS.contains(&name) || name.ends_with("htpasswd"),
            lone: path.contains("secrets/")
                || path.contains("~secret/")
                || sensitive(name)
                    && !name.starts_with("passwd")
                    && name.rsplit_once('.').is_none_or(|(_, e)| ["txt", "secret", "token", "key", "pass"].contains(&e)),
            ..Default::default()
        }
    }
    /// For lines that were picked out of this file.
    pub fn torn(path: &str) -> Veil {
        Veil { torn: true, ..Veil::of(path) }
    }

    /// Hides what is secret in the next line, which may end with a line break.
    pub fn line(&mut self, l: &str) -> String {
        let body = l.trim_end_matches(['\r', '\n']);
        let (t, end) = (body.trim(), &l[body.len()..]);
        let indent = body.len() - body.trim_start().len();
        let all = |keep: usize| format!("{}***{end}", &body[..keep]);
        if self.key {
            let Some(at) = body.find("-----END") else { return all(0) };
            self.key = false;
            return if at > indent { format!("***{}{end}", &body[at..]) } else { l.into() };
        }
        if let Some(from) = private_key(body) {
            // The key is below, or on this very line with "\n" in it.
            let to = body[from..].find("-----END").map(|i| from + i);
            self.key = to.is_none() && body[from..].trim().is_empty();
            if self.key || to.is_some() {
                self.hidden += 1;
                return if self.key { l.into() } else { format!("{}***{}{end}", &body[..from], &body[to.unwrap_or(from)..]) };
            }
        }
        if self.left > 0 {
            self.left -= 1;
            return all(0);
        }
        if let Some(n) = t.strip_prefix("Private-Lines:").and_then(|n| n.trim().parse().ok()) {
            self.left = n;
            self.hidden += 1;
            return l.into();
        }
        if let Some(outer) = self.block {
            if t.is_empty() || indent > outer {
                return if t.is_empty() { l.into() } else { all(indent) };
            }
            self.block = None;
        }
        if self.vault && !t.is_empty() && !t.starts_with('#') {
            self.hidden += 1;
            return all(indent + t.find(char::is_whitespace).or(t.rfind(':')).map_or(0, |i| i + 1));
        }
        let word = t.len() > 3 && !t.contains(char::is_whitespace) && t.bytes().any(|c| c.is_ascii_alphanumeric());
        if word && (self.lone || self.torn && t.len() >= 40 && t.bytes().all(|c| c.is_ascii_alphanumeric() || b"+/=".contains(&c))) {
            self.hidden += 1;
            return all(indent);
        }
        let mut cuts = Cuts::new();
        self.names(body, false, &mut cuts);
        if self.block.is_some() {
            self.block = Some(indent);
        }
        shapes(body, &mut cuts);
        let (out, n) = cut(body, cuts);
        self.hidden += n;
        out + end
    }

    /// Values behind a name that announces a secret. `bare`: the quotes are gone, as in the output of `ps`.
    fn names(&mut self, l: &str, bare: bool, cuts: &mut Cuts) {
        let b = l.as_bytes();
        let get = |i: usize| b.get(i).copied().unwrap_or(b'\n');
        let quote = |i: usize| matches!(get(i), b'"' | b'\'');
        let mut named = std::mem::take(&mut self.named);
        let mut i = 0;
        while i < b.len() {
            let in_name = |c: u8| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.');
            if !in_name(b[i]) {
                i += 1;
                continue;
            }
            let start = i;
            i = till(b, i, |c| !in_name(c));
            let (n, before) = (plain(&l[start..i]), &l[..start]);
            let head = n.ends_with("authorization") || n.ends_with("cookie");
            // "mat khau: x" is two words, and only the second one touches the sign.
            let hit = announces(&n) || n == "khau" && plain(before).ends_with("mat");
            // Names that may hold something harmless as well: only what looks like a key is hidden.
            let maybe = n == "auth"
                || n.ends_with("key")
                    && !["public", "pub", "host", "primary", "foreign", "sort", "cache", "gpg"].iter().any(|w| n.contains(w))
                    && n != "key";
            let sql = n == "by" && before.to_ascii_lowercase().contains("identified");
            if !(head || hit || maybe || sql || named && n == "value") {
                continue;
            }

            let quoted = start > 0 && quote(start - 1);
            let gap = till(b, i, |c| !matches!(c, b'"' | b'\'' | b'`' | b']' | b'\\'));
            let mut j = till(b, gap, |c| c != b' ' && c != b'\t');
            let spaced = j > gap;
            let mark = get(j);
            let tag = mark == b'>' && (quoted || before.ends_with('<')) && l[j..].contains("</");
            let sign = match mark {
                b'=' | b':' => true,
                b'>' => tag,
                // define('DB_PASSWORD', 'x') and PASSWORD('x')
                b',' => quoted && before[..start - 1].ends_with('('),
                b'(' => quote(j + 1),
                _ => false,
            };
            let leads = first(before);
            let mut roomy = spaced;
            if sign {
                j += 1;
                j = till(b, j, |c| !(c == b'=' || mark == b'=' && matches!(c, b'>' | b'~')));
                let v = till(b, j, |c| c != b' ' && c != b'\t');
                roomy |= v > j;
                j = v;
            } else {
                let alone = !l[j..].trim_end_matches([';', ',', ' ', '\t']).contains(char::is_whitespace);
                let eager = EAGER.contains(&n.as_str()) && !before.contains('#');
                let go = quote(j) && (sql || head || n.contains("passw") || n.contains("passphrase"))
                    || n == "insecurepassword"
                    || hit && l[start..].starts_with('-') && !l[start..].starts_with("--no-") && get(j) != b'-'
                    || hit && leads && !quoted && (alone && !l[start..i].contains('.') || eager)
                    // machine git.lan login ci password x
                    || hit && ["machine ", "default "].iter().any(|w| l.trim_start().starts_with(w)) && before.contains("login ");
                if n == "auth" && spaced && before.trim_end().ends_with("stats") {
                    let to = till(b, j, blank);
                    if let Some(c) = l[j..to].find(':') {
                        cuts.push((j + c + 1, to));
                    }
                    continue;
                }
                if !(spaced && go) {
                    named |= hit;
                    self.named |= hit;
                    continue;
                }
            }

            let (from, to) = if tag {
                (j, till(b, j, |c| c == b'<'))
            } else if quote(j) || get(j) == b'\\' && quote(j + 1) {
                // "x", 'x', and \"x\" inside another text
                let inner = get(j) == b'\\';
                let from = j + 1 + usize::from(inner);
                let (q, mut k) = (b[from - 1], from);
                while k < b.len() && !(b[k] == q && !inner || inner && b[k] == b'\\' && get(k + 1) == q) {
                    k += if b[k] == b'\\' && !inner { 2 } else { 1 };
                }
                (from, k.min(b.len()))
            } else if head && !bare {
                (j, till(b, j, |c| matches!(c, b'"' | b'\'')))
            } else if head {
                let one = till(b, j, blank);
                let kind = ["basic", "bearer", "digest", "token", "negotiate", "apikey"].contains(&l[j..one].to_ascii_lowercase().as_str());
                (j, if kind { till(b, till(b, one, |c| !blank(c)), blank) } else { one })
            } else if bare {
                let query = matches!(before.as_bytes().last(), Some(b'?' | b'&'));
                (j, till(b, j, |c| blank(c) || query && c == b'&'))
            } else if leads && sign && roomy {
                // The rest of the line, without a comment
                let rest = [" #", "\t#", " ;", "\t;"].iter().filter_map(|c| l[j..].find(c)).min().map_or(&l[j..], |c| &l[j..j + c]);
                (j, j + rest.trim_end_matches([';', ',', ' ', '\t']).len())
            } else if leads && sign {
                let to = till(b, j, blank);
                (j, j + l[j..to].trim_end_matches([';', ',']).len())
            } else if !sign && l[j..].starts_with("--") {
                // rootpw --plaintext x
                (j, b.len())
            } else {
                (j, till(b, j, |c| blank(c) || b",;&\"')}>|\\".contains(&c)))
            };
            let v = &l[from..to];
            if sign && leads && ["|", ">", "|-", ">-", "|+", ">+"].contains(&v) {
                self.block = Some(0);
                continue;
            }
            if !harmless(&n, v) && (hit || head || sql || named && n == "value" || random(v)) {
                cuts.push((from, to));
                i = to.max(i);
            }
        }
    }
}

/// Where the body of a private key would begin, when this line opens one.
fn private_key(l: &str) -> Option<usize> {
    let open = l.find("-----BEGIN ")? + 11;
    let to = open + l[open..].find("-----")?;
    (l[open..to].contains("PRIVATE KEY") || l[open..to].contains("Static key")).then_some(to + 5)
}

/// Secrets that give themselves away without a name.
fn shapes(l: &str, cuts: &mut Cuts) {
    let b = l.as_bytes();
    // scheme://user:secret@host
    for (p, _) in l.match_indices("://") {
        let from = p + 3;
        let to = till(b, from, |c| blank(c) || b"\"'<>`".contains(&c));
        // A raw password may contain '@' or '/', so cut at the last '@' even if that sometimes hides part of a harmless path.
        let Some(at) = l[from..to].rfind('@') else { continue };
        match l[from..from + at].split_once(':') {
            // http://registry:4873/@scope/package
            Some((_, p)) if p.split_once('/').is_some_and(|(p, _)| p.len() < 6 && p.bytes().all(|c| c.is_ascii_digit())) => {}
            // A pattern, or a password that comes from somewhere else
            Some((user, p)) if user.contains(['[', '(', '|']) || harmless("password", p) => {}
            Some((user, _)) => cuts.push((from + user.len() + 1, from + at)),
            None if random(&l[from..from + at]) => cuts.push((from, from + at)),
            None => {}
        }
    }
    // The word for a password with all its accents, in notes people leave for each other
    for word in ["mật khẩu", "Mật khẩu", "Mật Khẩu", "MẬT KHẨU"] {
        for (p, _) in l.match_indices(word) {
            let sign = till(b, p + word.len(), |c| !blank(c));
            if matches!(b.get(sign), Some(b':' | b'=')) {
                let from = till(b, sign + 1, |c| !blank(c) && !matches!(c, b'"' | b'\''));
                let to = till(b, from, |c| blank(c) || b"\"',;".contains(&c));
                if !harmless("password", &l[from..to]) {
                    cuts.push((from, to));
                }
            }
        }
    }
    let run = |from: usize, more: &[u8]| till(b, from, |c| !(c.is_ascii_alphanumeric() || more.contains(&c)));
    for i in 0..b.len() {
        if i > 0 && b[i - 1].is_ascii_alphanumeric() {
            continue;
        }
        match b[i] {
            // $6$salt$hash, $argon2id$v=19$m=65536,t=3,p=4$salt$hash
            b'$' => {
                let id = run(i + 1, b"-");
                let to = run(id, b"./$=,+-");
                if id > i + 1 && id < i + 12 && b.get(id) == Some(&b'$') && to > id + 16 {
                    cuts.push((i, to));
                }
            }
            // {SSHA}base64
            b'{' if l[i..].get(..4).is_some_and(|x| ["{ssh", "{sha", "{cry", "{smd", "{md5"].contains(&x.to_ascii_lowercase().as_str())) => {
                let from = till(b, i, |c| c == b'}') + 1;
                if from < b.len() && run(from, b"+/=$.") >= from + 13 {
                    cuts.push((from, run(from, b"+/=$.")));
                }
            }
            // The hash MySQL and MariaDB keep
            b'*' if run(i + 1, b"") == i + 41 && b[i + 1..i + 41].iter().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_lowercase()) => {
                cuts.push((i, i + 41))
            }
            // The hash of PostgreSQL
            b'm' if l[i..].starts_with("md5") && run(i, b"") == i + 35 && b[i + 3..i + 35].iter().all(|c| c.is_ascii_hexdigit()) => {
                cuts.push((i, i + 35))
            }
            // A key packed once more, as in the files of Kubernetes
            b'L' if l[i..].starts_with("LS0tLS1CRUdJTi") => {
                let to = run(i, b"+/=");
                let head = crate::look::base64(&l[i..to.min(i + 64)]);
                if String::from_utf8_lossy(&head).contains("PRIVATE KEY") {
                    cuts.push((i, to));
                }
            }
            b'e' if l[i..].starts_with("eyJ") => {
                let to = run(i, b"_-.");
                if to > i + 40 && l[i..to].matches('.').count() >= 2 {
                    cuts.push((i, to));
                }
            }
            _ => {
                if let Some((_, least)) = TOKENS.iter().find(|(p, _)| l.is_char_boundary(i) && l[i..].starts_with(p)) {
                    let to = run(i, b"_-.");
                    if to >= i + least && l[i..to].bytes().any(|c| c.is_ascii_digit()) {
                        cuts.push((i, to));
                    }
                }
            }
        }
    }
    // The token of a Telegram bot: 123456789:AA...
    for (i, _) in l.match_indices(":AA") {
        let to = run(i + 1, b"_-");
        if (30..50).contains(&(to - i)) && b[..i].iter().rev().take_while(|c| c.is_ascii_digit()).count() >= 8 {
            cuts.push((i + 1, to));
        }
    }
    for hook in ["hooks.slack.com/services/", "/api/webhooks/"] {
        for (i, _) in l.match_indices(hook) {
            cuts.push((i + hook.len(), till(b, i, |c| blank(c) || b"\"'<>`)".contains(&c))));
        }
    }
    commands(l, cuts);
}

/// Passwords on the command lines inside scripts, logs and the list of processes.
fn commands(l: &str, cuts: &mut Cuts) {
    if !l.contains(" -") && !l.contains("chpasswd") {
        return;
    }
    let at = |w: &str| w.as_ptr() as usize - l.as_ptr() as usize;
    let (mut now, mut next) = (None, None);
    for w in l.split_whitespace() {
        let pair = |v: &str, cuts: &mut Cuts| {
            if let Some(c) = v.find([':', '%']).filter(|&c| c + 1 < v.len()) {
                cuts.push((at(v) + c + 1, at(v) + v.trim_end_matches(['"', '\'']).len()));
            }
        };
        if let Some(how) = next.take() {
            match how {
                Carries::Pair => pair(w, cuts),
                _ if !w.starts_with('-') && !harmless("password", w) => cuts.push((at(w), at(w) + w.len())),
                _ => {}
            }
            continue;
        }
        let bare = w.trim_start_matches(['"', '\'', '(', '`', '$']).trim_end_matches([';', '"', '\'']);
        let prog = bare.rsplit(['/', '=']).next().unwrap_or(bare);
        if let Some(f) = FLAGS.iter().find(|f| f.0.contains(&prog)) {
            now = Some(f);
        } else if ["|", "||", "&&", ";"].contains(&w) || w.ends_with(';') {
            now = None;
        } else if let Some((flag, how)) = now.and_then(|f| f.1.iter().find(|x| w.starts_with(**x)).map(|x| (*x, f.2))) {
            let v = &w[flag.len()..];
            match how {
                _ if v.is_empty() => next = (how != Carries::Glued).then_some(how),
                _ if flag.starts_with("--") => {
                    if let Some(v) = v.strip_prefix('=') {
                        pair(v, cuts);
                    }
                }
                Carries::Pair => pair(v, cuts),
                _ if harmless("password", v) => {}
                _ => cuts.push((at(v), at(v) + v.len())),
            }
        }
    }
    // echo "root:x" | chpasswd, echo x | sudo -S id, echo x | docker login --password-stdin
    for say in ["echo ", "printf "] {
        let Some(from) = l.find(say).map(|i| i + say.len()) else { continue };
        let Some(to) = l[from..].find('|').map(|i| from + i) else { continue };
        if ["chpasswd", "sudo -S", "-stdin"].iter().any(|x| l[to..].contains(x)) {
            cuts.push((from, from + l[from..to].trim_end().len()));
        }
    }
}

fn cut(l: &str, mut cuts: Cuts) -> (String, usize) {
    cuts.sort_unstable();
    let (mut out, mut at, mut n) = (String::with_capacity(l.len()), 0, 0);
    for (from, to) in cuts {
        if from >= at && to > from {
            out.push_str(&l[at..from]);
            out.push_str("***");
            n += 1;
        }
        at = at.max(to);
    }
    out.push_str(&l[at.min(l.len())..]);
    (out, n)
}

/// A command line the way `ps` prints it: words with single spaces, and no quotes.
pub fn args(l: &str) -> String {
    let l = l.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut cuts = Cuts::new();
    Veil::default().names(&l, true, &mut cuts);
    shapes(&l, &mut cuts);
    cut(&l, cuts).0
}

/// One line of a log or a setting; `n` counts what was hidden.
pub fn line(l: &str, n: &mut usize) -> String {
    let mut v = Veil::default();
    let out = v.line(l);
    *n += v.hidden;
    out
}

/// A setting that has already been taken apart, such as a variable of a process. Says whether it was hidden.
pub fn pair(name: &str, v: &str) -> (String, bool) {
    let n = plain(name);
    if !harmless(&n, v) && (announces(&n) || (n == "auth" || n.ends_with("key")) && random(v)) {
        return ("***".into(), true);
    }
    let (v, n) = text(v);
    (v, n > 0)
}

/// Masks secrets inside a file, a log or a setting. Returns the text and how many were hidden.
pub fn text(body: &str) -> (String, usize) {
    file("", body)
}
pub fn file(path: &str, body: &str) -> (String, usize) {
    let mut v = Veil::of(path);
    // A page of a long file can begin in the middle of a key.
    let end = body.find("-----END ").unwrap_or(body.len());
    v.key = body[end..].lines().next().is_some_and(|l| l.contains("PRIVATE KEY")) && !body[..end].contains("-----BEGIN ");
    v.hidden = v.key.into();
    v.lone &= body.lines().filter(|l| !l.trim().is_empty()).count() < 4;
    let out = body.split_inclusive('\n').map(|l| v.line(l)).collect();
    (out, v.hidden)
}

#[cfg(test)]
mod tests {
    use super::{args, file, line, pair, text};

    /// "~" stands for a secret: it has to be gone, and everything else has to be there still.
    fn hides(all: &[&str], how: impl Fn(&str) -> String) {
        for t in all {
            assert_eq!(how(&t.replace('~', "Zq7-hoa.sen!Xy42")), t.replace('~', "***"), "{t}");
        }
    }

    #[test]
    fn settings() {
        hides(
            &[
                "  password: ~",
                "password = ~ # đổi sau",
                "passphrase: ~ và ba chữ nữa".split(" và").next().unwrap(),
                "requirepass ~",
                "# requirepass ~",
                "DB_PASSWORD=\"~\" X=1",
                "export DB_PASS='~'",
                "DB_PASSWORD=~ node app.js",
                "ENV API_TOKEN ~",
                "Environment=API_TOKEN=~",
                "Environment=\"A=1\" \"API_TOKEN=~\"",
                "- MYSQL_ROOT_PASSWORD=~",
                "{\"token\": \"~\", \"id\": 5}",
                "{\\\"password\\\":\\\"~\\\",\\\"id\\\":5}",
                "'password' => '~',",
                "$db['default']['password'] = '~';",
                "define('DB_PASSWORD', '~');",
                "<password>~</password>",
                "<user name=\"tomcat\" password=\"~\" roles=\"admin\"/>",
                "<property name=\"hibernate.connection.password\">~</property>",
                "<add key=\"ApiSecret\" value=\"~\" />",
                "{\"name\": \"DB_PASSWORD\", \"value\": \"~\"}",
                "spring.datasource.password=~",
                "PresharedKey = ~",
                "Server=db;User Id=sa;Password=~;Encrypt=true",
                "url: postgres://shop:~@db/shop",
                "redis://:~@cache:6379/0",
                "GET /x?access_token=~&a=1 HTTP/1.1",
                "Authorization: ~",
                "proxy_set_header Authorization \"~\";",
                "-H 'Cookie: ~' http://web",
                "stats auth admin:~",
                "user joe insecure-password ~ groups g",
                "machine git.lan login ci password ~",
                "rocommunity ~ default",
                "CREATE USER 'x'@'%' IDENTIFIED BY '~';",
                "ALTER ROLE shop WITH PASSWORD '~'",
                "auth_pass ~",
                "rootpw ~",
                "rootpw ~".replace("rootpw", "bindpw").as_str(),
                "0 3 * * * mysqldump -uroot -p~ shop | gzip",
                "sshpass -p ~ ssh web",
                "curl -s -u admin:~ http://web",
                "echo ~ | sudo -S id",
                "RUN echo ~ | chpasswd",
                "ExecStart=/usr/bin/agent --token ~ --port 80",
                "openssl rsa -passin pass:~",
                "mat_khau=~",
                "  MatKhauDb: ~",
                "<add key=\"MatKhau\" value=\"~\" />",
                "mat khau: ~",
                "- mật khẩu: ~ (đổi tháng 3)",
                "Mật khẩu root = \"abc\", MẬT KHẨU = \"~\"",
            ],
            |t| line(t, &mut 0),
        );
        assert_eq!(text("password: hai ba bốn\n").0, "password: ***\n");
        assert_eq!(text("password: |-\n  dong mot\n  dong hai\nuser: shop\n").0, "password: |-\n  ***\n  ***\nuser: shop\n");
        assert_eq!(
            text("- name: DB_PASSWORD\n  value: abc\n- name: MODE\n  value: abc\n").0,
            "- name: DB_PASSWORD\n  value: ***\n- name: MODE\n  value: abc\n"
        );
    }

    #[test]
    fn shapes_without_a_name() {
        for t in [
            "root:$y$j9T$abcdefghijklmnop$xyz.:19000:0:99999:7:::",
            "app $argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHQ$RdescudvJCsgt3ub",
            "olcRootPW: {SSHA}DkMTwBl+a/3DQTxCYEApdUtNXGgdUac3",
            "userPassword: {CRYPT}DkMTwBl+a/3DQTxCYEApdUtNXGgdUac3",
            "[ {SSHA}DkMTwBl+a/3DQTxCYEApdUtNXGgdUac3 ]",
            "*2470C0C06DEE42FD1618BB99005ADCA2EC9D1E19",
            "\"md5a3556571e93b0d20722ba62be61e8c2d\"",
            "url = https://ghp_16C7e42F292c6912E7710c838347Ae178B4a@github.com/a/b",
            "see AKIAIOSFODNN7EXAMPLE",
            "x eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U y",
            "https://api.telegram.org/bot123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw/sendMessage",
            "curl https://hooks.slack.com/services/T000/B000/XXXXXXXXXXXXXXXX",
            "client-key: LS0tLS1CRUdJTiBSU0EgUFJJVkFURSBLRVktLS0tLQpNSUlFcEFJQkFBS0NBUUVB",
            "APP_KEY=base64:mZ1a2b3c4d5e6f7g8h9i0jKLMNOPQRSTUVWXYZabcd=",
            "\"auth\": \"c2hvcDpiaS1tYXQtMTIz\"",
        ] {
            let (o, n) = text(t);
            assert!(n == 1 && o.contains("***") && o.len() < t.len() - 10, "{t} -> {o}");
        }
    }

    #[test]
    fn keys() {
        let (t, n) = text("a\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNz\nabc\n-----END OPENSSH PRIVATE KEY-----\nz\n");
        assert_eq!((t.as_str(), n), ("a\n-----BEGIN OPENSSH PRIVATE KEY-----\n***\n***\n-----END OPENSSH PRIVATE KEY-----\nz\n", 1));
        // On one line, as in the file of a service account; the lines below stay.
        let (t, n) = text("\"k\": \"-----BEGIN PRIVATE KEY-----\\nMIIEv\\n-----END PRIVATE KEY-----\\n\",\n\"id\": 5\n");
        assert_eq!((t.as_str(), n), ("\"k\": \"-----BEGIN PRIVATE KEY-----***-----END PRIVATE KEY-----\\n\",\n\"id\": 5\n", 1));
        assert_eq!(text("MIIEv\nabc\n-----END RSA PRIVATE KEY-----\nz").0, "***\n***\n-----END RSA PRIVATE KEY-----\nz");
        assert_eq!(text("MIIEv\n-----END CERTIFICATE-----\n").1, 0);
        assert_eq!(text("Private-Lines: 2\nAAAA\nBBBB\nPrivate-MAC: 1\n").0, "Private-Lines: 2\n***\n***\nPrivate-MAC: 1\n");
        assert_eq!(super::Veil::torn("/etc/ssl/a.key").line("MIIEpAIBAAKCAQEAvU1Zz0Yb3kq0m1r5b7J8Qw2eXyZ9"), "***");
        assert_eq!(pair("TLS_KEY_PASSWORD", "a b\nc"), ("***".into(), true));
        assert!(pair("TLS_CERT", "-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----").1);
        assert_eq!(pair("LANG", "vi_VN.UTF-8"), ("vi_VN.UTF-8".into(), false));
    }

    #[test]
    fn files_that_are_secret_as_a_whole() {
        for (path, body, out) in [
            ("/root/.pgpass", "db:5432:shop:shop:x1\n", "db:5432:shop:shop:***\n"),
            ("/etc/postfix/sasl_passwd", "# gmail\n[smtp.gmail.com]:587 a@b.vn:x1\n", "# gmail\n[smtp.gmail.com]:587 ***\n"),
            ("/etc/nginx/.htpasswd", "an:rl5FQLzQxUoAg\n", "an:***\n"),
            ("/run/secrets/db_password", "x1y2\n", "***\n"),
            ("/var/lib/rancher/k3s/server/node-token", "K10ab::server:cd\n", "***\n"),
            ("/etc/passwd", "root:x:0:0:root:/root:/bin/bash\n", "root:x:0:0:root:/root:/bin/bash\n"),
            ("/etc/pam.d/common-password", "password required pam_unix.so\n", "password required pam_unix.so\n"),
        ] {
            assert_eq!(file(path, body).0, out, "{path}");
        }
    }

    /// Useful settings and messages that only sound secret.
    #[test]
    fn leaves_the_rest_alone() {
        for t in [
            "PasswordAuthentication no",
            "PermitRootLogin prohibit-password",
            "password_encryption = scram-sha-256",
            "ssl_password_file /etc/nginx/pass.txt;",
            "server_tokens off;",
            "    proxy_pass http://127.0.0.1:3000;",
            "location ~ \\.php$ { fastcgi_pass unix:/run/php/php8.3-fpm.sock; }",
            "ProxyPass / http://127.0.0.1:8080/",
            "%sudo ALL=(ALL:ALL) NOPASSWD: ALL",
            "deploy ALL=(ALL) PASSWD: ALL",
            "passwd:         files systemd",
            "password [success=1 default=ignore] pam_unix.so obscure use_authtok try_first_pass yescrypt",
            "password    requisite     pam_pwquality.so retry=3",
            "Defaults passwd_tries=3, passwd_timeout=10",
            "ImportCredential=tmpfiles.*",
            "password: ${DB_PASSWORD}",
            "password: {{ vault_db_password }}",
            "private_key = $dir/private/cakey.pem # The private key",
            "https://$USER:$PASS@git.lan/a",
            "Name=\"Token Ring\"",
            "kpasswd 464/tcp kpwd",
            "# Set requirepass to protect this server, see login below",
            "PASSWORD='!!'",
            "    if password == \"\": return",
            "password=$(cat /run/secrets/db)",
            "secretName: shop-tls",
            "secrets: {",
            "max_tokens: 4096",
            "password: \"\"",
            "Accepted password for deploy from 10.0.0.1 port 22 ssh2",
            "Failed password for invalid user admin from 10.0.0.1",
            "pam_unix(sshd:auth): authentication failure; logname= uid=0 rhost=10.0.0.1  user=root",
            "sudo: deploy : TTY=pts/0 ; PWD=/home/deploy ; USER=root ; COMMAND=/usr/bin/id",
            "MountVolume.SetUp failed for volume \"x\" : secret \"shop-tls\" not found",
            "Accepted publickey for root from 10.0.0.1 port 1 ssh2: ED25519 SHA256:2Yk3s9dG5rQ8v1w0x7z6",
            "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJx3vV1 an@may",
            "gpgkey=file:///etc/pki/rpm-gpg/RPM-GPG-KEY-CentOS-7",
            "curl http://h:8080/a@b",
            "docker run -p 8080:80 -u 1000:1000 nginx",
            "ssh -p 22 an@web",
            "mysql -u root -p shop",
            "PWD=/home/deploy",
            "thử tiếng Việt: không sao",
        ] {
            assert_eq!(text(t), (t.to_string(), 0));
        }
    }

    #[test]
    fn command_lines() {
        hides(
            &[
                "app --password ~ -v",
                "app --db-password=~",
                "env DB_PASSWORD=~ run",
                "java -Dspring.datasource.password=~ -jar a.jar",
                "/usr/bin/mysql -uroot -p~",
                "redis-cli -a ~ ping",
                "redis-server --requirepass ~ --port 1",
                "curl -H Authorization: Bearer ~ http://x".replace("Bearer ~", "~").as_str(),
                "curl -H X-Api-Key: ~ http://x",
                "curl -u an:~ http://x",
                "docker login -u an -p ~ hub.lan",
                "kubectl create secret generic x --from-literal=password=~",
                "mount -o username=an,password=~ //nas/a /mnt",
            ],
            args,
        );
        for (i, o) in [
            ("w postgres://bob:p@ss/w@db:5432/x", "w postgres://bob:***@db:5432/x"),
            ("curl  -H Authorization: Bearer abc http://x", "curl -H Authorization: *** http://x"),
            ("ssh -p 22 host", "ssh -p 22 host"),
            ("nginx: worker process", "nginx: worker process"),
            ("/usr/bin/dbus-daemon --system --address=systemd: --nofork", "/usr/bin/dbus-daemon --system --address=systemd: --nofork"),
        ] {
            assert_eq!(args(i), o, "{i}");
        }
    }
}
