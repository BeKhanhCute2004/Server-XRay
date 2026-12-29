//! Masks values that look like secrets, before anything is stored or shown.
//! This is best effort: it cannot recognise every secret.

const WORDS: [&str; 10] = ["password", "passwd", "pwd", "secret", "token", "apikey", "api-key", "api_key", "credential", "private-key"];
/// Short flags that carry a password as the next argument or glued to it,
/// only for the programs that use them that way.
const SHORT: [(&str, &str); 6] = [("mysql", "-p"), ("mysqldump", "-p"), ("mariadb", "-p"), ("redis-cli", "-a"), ("sshpass", "-p"), ("mongosh", "-p")];

pub(crate) fn sensitive(name: &str) -> bool {
    let n = name.to_ascii_lowercase();
    if matches!(n.as_str(), "pwd" | "oldpwd") {
        return false; // the shell's current folder
    }
    WORDS.iter().any(|w| n.contains(w)) || n.trim_start_matches('-') == "pass" || n.ends_with("_pass")
}

/// scheme://user:secret@host -> scheme://user:***@host
fn url(arg: &str) -> String {
    let Some(s) = arg.find("://") else { return arg.into() };
    let rest = &arg[s + 3..];
    // A raw password may contain '@' or '/', so cut at the last '@' even if
    // that sometimes hides part of a harmless path.
    let Some(at) = rest.rfind('@') else { return arg.into() };
    match rest[..at].find(':') {
        Some(c) => format!("{}{}:***{}", &arg[..s + 3], &rest[..c], &rest[at..]),
        None => arg.into(),
    }
}

pub fn args(line: &str) -> String {
    let mut out: Vec<String> = Vec::new();
    let mut hide_next = false;
    let mut auth_header = 0;
    let prog = line.split_whitespace().next().unwrap_or("").rsplit('/').next().unwrap_or("").to_string();
    let short = SHORT.iter().find(|(p, _)| *p == prog).map(|(_, f)| *f);
    for a in line.split_whitespace() {
        if hide_next {
            hide_next = false;
            out.push("***".into());
            continue;
        }
        if auth_header > 0 {
            auth_header -= 1;
            out.push("***".into());
            continue;
        }
        if a.to_ascii_lowercase().contains("authorization:") {
            auth_header = 2;
            out.push(a[..a.find(':').unwrap() + 1].into());
            continue;
        }
        if let Some(f) = short {
            if a == f {
                // mysql treats a bare -p as "ask me"; the others take a value.
                hide_next = !matches!(prog.as_str(), "mysql" | "mysqldump" | "mariadb");
                out.push(a.into());
                continue;
            }
            if a.starts_with(f) && !a.starts_with("--") {
                out.push(format!("{f}***"));
                continue;
            }
        }
        if let Some((k, _)) = a.split_once('=') {
            if sensitive(k) {
                out.push(format!("{k}=***"));
                continue;
            }
        } else if a.starts_with('-') && sensitive(a) {
            hide_next = true;
        }
        out.push(url(a));
    }
    out.join(" ")
}

/// Settings whose name sounds secret but whose value is not.
fn harmless(v: &str) -> bool {
    let l = v.to_ascii_lowercase();
    v.is_empty()
        || v.starts_with("***")
        || matches!(l.as_str(), "on" | "off" | "yes" | "no" | "true" | "false" | "none" | "null" | "md5" | "scram-sha-256" | "sha512" | "yescrypt" | "x" | "prohibit-password" | "sufficient" | "required" | "requisite" | "optional")
        || v.chars().all(|c| c.is_ascii_digit() || c == '.') && v.len() < 5
        // A path to where the secret lives is useful and is not the secret.
        || v.starts_with('/') && v.len() < 200 && v[1..].contains('/')
        || v.starts_with('$') && !v[1..].contains('$')
        || v.starts_with(['<', '[', '{', '(', '%'])
}

fn known_token(t: &str) -> bool {
    let long = |p: &str, n: usize| t.starts_with(p) && t.len() >= n;
    // crypt(3) hashes, cloud keys, GitHub and Slack tokens, JSON web tokens
    t.len() > 20 && t.starts_with('$') && t[1..].find('$').is_some_and(|i| i < 5)
        || long("AKIA", 20)
        || long("ghp_", 30)
        || long("github_pat_", 30)
        || long("xoxb-", 20)
        || long("eyJ", 40) && t.matches('.').count() >= 2
}

/// Masks secrets inside a file, a log or a setting. Returns the text and how many were hidden.
pub fn text(body: &str) -> (String, usize) {
    let mut out = String::with_capacity(body.len());
    let mut n = 0;
    let mut in_key = false;
    for l in body.split_inclusive('\n') {
        if l.contains("-----BEGIN") && l.contains("PRIVATE KEY") {
            in_key = true;
            out.push_str(l);
        } else if in_key {
            if l.contains("-----END") {
                in_key = false;
                n += 1;
                out.push_str("***\n");
                out.push_str(l);
            }
        } else {
            out.push_str(&line(l, &mut n));
        }
    }
    if in_key {
        n += 1;
        out.push_str("***\n");
    }
    (out, n)
}

pub fn line(l: &str, n: &mut usize) -> String {
    let mut cuts: Vec<(usize, usize)> = Vec::new();
    let b = l.as_bytes();
    let name = |c: u8| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.');
    let end_of = |from: usize, stop: &dyn Fn(u8) -> bool| (from..b.len()).find(|&i| stop(b[i])).unwrap_or(b.len());
    let mut i = 0;
    while i < b.len() {
        if !name(b[i]) {
            i += 1;
            continue;
        }
        let start = i;
        i = end_of(i, &|c| !name(c));
        let word = &l[start..i];
        let auth = word.eq_ignore_ascii_case("authorization");
        // requirepass and masterauth are how Redis spells "password"
        let redis = word.eq_ignore_ascii_case("requirepass") || word.eq_ignore_ascii_case("masterauth");
        if !(auth || redis || sensitive(word)) {
            continue;
        }
        let mut j = i;
        while j < b.len() && matches!(b[j], b'"' | b'\'') {
            j += 1;
        }
        let spaced = j < b.len() && matches!(b[j], b' ' | b'\t');
        while j < b.len() && matches!(b[j], b' ' | b'\t') {
            j += 1;
        }
        let sep = j < b.len() && matches!(b[j], b'=' | b':');
        let first = l[..start].trim_matches(|c: char| c.is_whitespace() || "#;".contains(c)).is_empty();
        if sep {
            j += 1;
            while j < b.len() && matches!(b[j], b'>' | b'=' | b' ' | b'\t') {
                j += 1;
            }
        } else if !(spaced && (redis || first && !word.contains('.'))) {
            continue;
        }
        let quoted = j < b.len() && matches!(b[j], b'"' | b'\'');
        let (from, to) = if quoted {
            let q = b[j];
            (j + 1, end_of(j + 1, &|c| c == q || c == b'\n'))
        } else if auth {
            (j, end_of(j, &|c| matches!(c, b'"' | b'\'' | b'\n')))
        } else {
            (j, end_of(j, &|c| c.is_ascii_whitespace() || matches!(c, b',' | b';' | b'&' | b'"' | b'\'' | b')')))
        };
        if to > from && !harmless(&l[from..to]) {
            cuts.push((from, to));
            i = to;
        }
    }
    // scheme://user:secret@host
    for (p, _) in l.match_indices("://") {
        let from = p + 3;
        let to = end_of(from, &|c| c.is_ascii_whitespace() || matches!(c, b'"' | b'\'' | b'<' | b'>' | b'`'));
        if let Some(at) = l[from..to].rfind('@') {
            if let Some(c) = l[from..from + at].find(':') {
                cuts.push((from + c + 1, from + at));
            }
        }
    }
    let mut from = 0;
    for t in l.split(|c: char| c.is_whitespace() || "\"',;=:".contains(c)) {
        if known_token(t) {
            cuts.push((from, from + t.len()));
        }
        from += t.len() + l[from + t.len()..].chars().next().map_or(0, char::len_utf8);
    }
    cuts.sort();
    let (mut out, mut at) = (String::with_capacity(l.len()), 0);
    for (a, z) in cuts {
        if a >= at {
            out.push_str(&l[at..a]);
            out.push_str("***");
            *n += 1;
            at = z;
        }
    }
    out.push_str(&l[at..]);
    out
}

#[cfg(test)]
mod tests {
    use super::{args, text};

    #[test]
    fn masks_inside_files() {
        for (i, o) in [
            ("  password: Mau-khong-that-91\n", "  password: ***\n"),
            ("requirepass foobared", "requirepass ***"),
            ("# requirepass foobared", "# requirepass ***"),
            ("DB_PASSWORD=\"a b c\" X=1", "DB_PASSWORD=\"***\" X=1"),
            ("{\"token\": \"abc\", \"id\": 5}", "{\"token\": \"***\", \"id\": 5}"),
            ("url: postgres://shop:s3cret@db/shop", "url: postgres://shop:***@db/shop"),
            ("GET /x?access_token=abc&a=1 HTTP/1.1", "GET /x?access_token=***&a=1 HTTP/1.1"),
            ("Authorization: Bearer abc.def", "Authorization: ***"),
            ("root:$y$j9T$abcdefghijklmnop$xyz:19000:0:99999:7:::", "root:***:19000:0:99999:7:::"),
            // Useful settings that only sound secret
            ("PasswordAuthentication no", "PasswordAuthentication no"),
            ("password_encryption = scram-sha-256", "password_encryption = scram-sha-256"),
            ("ssl_password_file /etc/nginx/pass.txt;", "ssl_password_file /etc/nginx/pass.txt;"),
            ("server_tokens off;", "server_tokens off;"),
            ("Accepted password for deploy from 10.0.0.1", "Accepted password for deploy from 10.0.0.1"),
            ("PWD=/home/deploy", "PWD=/home/deploy"),
            ("thử tiếng Việt: không sao", "thử tiếng Việt: không sao"),
        ] {
            assert_eq!(text(i).0, o, "{i}");
        }
        let (t, n) = text("a\n-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNz\nabc\n-----END OPENSSH PRIVATE KEY-----\nz\n");
        assert_eq!((t.contains("b3Blb"), n, t.ends_with("z\n")), (false, 1, true));
    }

    #[test]
    fn masks_common_shapes() {
        for (i, o) in [
            ("app --password hunter2 -v", "app --password *** -v"),
            ("app --db-password=hunter2", "app --db-password=***"),
            ("env DB_PASSWORD=x run", "env DB_PASSWORD=*** run"),
            ("w postgres://bob:p@ss/w@db:5432/x", "w postgres://bob:***@db:5432/x"),
            ("curl http://h:8080/a@b", "curl http://h:***@b"),
            ("/usr/bin/mysql -uroot -phunter2", "/usr/bin/mysql -uroot -p***"),
            ("redis-cli -a hunter2 ping", "redis-cli -a *** ping"),
            ("curl -H Authorization: Bearer abc http://x", "curl -H Authorization: *** *** http://x"),
            ("ssh -p 22 host", "ssh -p 22 host"),
        ] {
            assert_eq!(args(i), o, "{i}");
        }
    }
}
