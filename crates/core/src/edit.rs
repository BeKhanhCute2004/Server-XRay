//! Changes the text of one file, so that nothing gets lost on the way: not what someone else wrote in the meantime,
//! not the old text when the disk is full, and not a working program to a typing mistake.

use crate::act::{denied, word, Check, CHECKS};
use crate::look::{decode, encode, script};
use serde::Serialize;

/// Bigger files belong in an editor on the server.
pub const MAX: usize = 1024 * 1024;

/// A file as it was opened. `text` holds every byte of it; see [`crate::look`] for those that are not text.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Open {
    pub path: String,
    pub text: String,
    /// Checksum the way the server writes it. It has to be the same when the new text is written.
    pub sum: String,
    pub mode: String,
    pub owner: String,
    pub writable: bool,
    /// The test that will follow the writing, when there is one.
    pub check: String,
}

/// What became of the new text.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Saved {
    pub ok: bool,
    /// Checksum of what is in the file now
    pub sum: String,
    pub text: String,
    /// What the test said
    pub said: String,
    /// The test failed and the old text is back in place.
    pub back: bool,
    pub checked: bool,
    /// Someone else has changed the file since it was opened.
    pub conflict: bool,
    pub denied: bool,
    /// Where the copy of the old text was put, when one was asked for
    pub copy: String,
    /// The unit that uses this file, and what makes it read the new text
    pub next: Option<(String, &'static str)>,
}

pub struct Want<'a> {
    pub path: &'a str,
    pub sum: &'a str,
    pub text: &'a str,
    /// Keep the new text even when the test finds fault with it.
    pub keep: bool,
    /// Name for a copy of the old text, next to the file. Empty: none.
    pub copy: &'a str,
}

const UNITS: [&str; 6] = [".service", ".timer", ".socket", ".mount", ".path", ".target"];
fn is_unit(path: &str) -> bool {
    path.contains("/systemd/system/") && UNITS.iter().any(|u| path.ends_with(u))
}

/// The command that tests this file and the condition under which the server can run it.
fn test(path: &str, text: &str) -> Option<(String, String)> {
    // Files of a container belong to programs that are not installed here.
    if path.starts_with("/proc/") {
        return None;
    }
    if let Some(c) = CHECKS.iter().find(|c| c.files.iter().any(|f| path.starts_with(f))) {
        return Some((c.command.into(), Check::possible(c)));
    }
    let (name, file) = (path.rsplit('/').next().unwrap_or(""), word(path));
    if is_unit(path) {
        return Some((format!("systemd-analyze verify {file}"), "systemd-analyze --help 2>&1 | grep -qw verify".into()));
    }
    let compose = (name.starts_with("docker-compose") || name.starts_with("compose")) && (name.ends_with(".yml") || name.ends_with(".yaml"));
    if compose {
        return Some((format!("docker compose -f {file} config -q"), "docker compose version >/dev/null 2>&1".into()));
    }
    let first = text.lines().next().filter(|l| l.starts_with("#!"))?;
    let shell = first.split(['/', ' ']).rfind(|w| !w.is_empty() && !w.starts_with('-'))?;
    matches!(shell, "sh" | "bash" | "dash" | "ash" | "ksh").then(|| (format!("{shell} -n {file}"), format!("has {shell}")))
}

/// Is this whole text JSON?
pub(crate) fn fits(text: &str) -> bool {
    serde_json::from_str::<serde::de::IgnoredAny>(text).is_ok()
}
/// JSON is checked here, at no cost to the server: where it stops making sense, when it used to make sense before.
pub(crate) fn json(path: &str, old: &str, new: &str) -> Option<String> {
    let bad = |t: &str| serde_json::from_str::<serde::de::IgnoredAny>(t).err();
    if !path.ends_with(".json") || bad(old).is_some() {
        return None;
    }
    // The reason ends with the place, which is said in front already.
    let why = |e: &serde_json::Error| e.to_string().split(" at line ").next().unwrap_or_default().to_string();
    bad(new).map(|e| format!("JSON sai ở dòng {}, cột {}: {}", e.line(), e.column(), why(&e)))
}

fn fine(path: &str) -> Result<(), String> {
    let far = ["/proc/", "/sys/", "/dev/"].iter().any(|p| path.starts_with(p)) && !(path.starts_with("/proc/") && path.contains("/root/"));
    if !path.starts_with('/') || path.ends_with('/') || path.len() > 4096 || path.contains('\0') || far {
        return Err("đường dẫn này không sửa được ở đây".into());
    }
    Ok(())
}

const OPEN: &str = include_str!("open.sh");
const SAVE: &str = include_str!("save.sh");

/// The script that reads a file for editing.
pub fn open(path: &str, nonce: &str) -> Result<Vec<u8>, String> {
    fine(path)?;
    Ok(script(&[("N", nonce), ("file", path), ("most", &MAX.to_string())], &[OPEN]))
}

/// One section exactly as it came, and the exit code after it.
fn section<'a>(raw: &'a [u8], nonce: &str, name: &str) -> Option<(&'a [u8], i32)> {
    let find = |from: usize, what: &str| raw[from..].windows(what.len()).position(|w| w == what.as_bytes()).map(|i| i + from);
    let (head, tail) = (format!("\n@@{nonce} {name}\n"), format!("\n@@{nonce} end {name} "));
    let from = find(0, &head)? + head.len();
    // An empty section shares its line break with the next mark.
    let to = find(from - 1, &tail)?;
    let code = raw[to + tail.len()..].split(|b| *b == b'\n').next()?;
    Some((&raw[from.min(to)..to], std::str::from_utf8(code).ok()?.trim().parse().ok()?))
}
fn line(raw: &[u8], nonce: &str, name: &str) -> String {
    section(raw, nonce, name).map(|s| decode(s.0).trim().to_string()).unwrap_or_default()
}

/// Reads the answer to [`open`], or says why this file cannot be edited.
pub fn opened(path: &str, nonce: &str, out: &[u8]) -> Result<Open, String> {
    let stat = line(out, nonce, "stat");
    let f: Vec<&str> = stat.split('|').collect();
    if f.len() < 6 {
        return Err(if stat.is_empty() { "server không trả lời".into() } else { stat });
    }
    if !f[0].starts_with("regular") {
        return Err(format!("đây không phải file thường ({})", f[0]));
    }
    if f[1].parse::<usize>().unwrap_or(usize::MAX) > MAX {
        return Err("file lớn hơn 1 MB, hãy sửa bằng terminal".into());
    }
    let (body, code) = section(out, nonce, "body").ok_or("mất liên lạc khi đang đọc file")?;
    if code != 0 {
        return Err("tài khoản này không được đọc file đó".into());
    }
    let text = decode(body);
    if body.contains(&0) || encode(&text) != body {
        return Err("đây là file nhị phân, không sửa bằng chữ được".into());
    }
    let sum = line(out, nonce, "sum");
    if sum.is_empty() || sum != line(out, nonce, "again") {
        return Err("file đang được ghi liên tục, thử lại sau một chút".into());
    }
    let check = test(path, &text).map(|t| t.0).or_else(|| (path.ends_with(".json") && fits(&text)).then(|| "JSON".into()));
    let writable = section(out, nonce, "can").is_some_and(|s| s.1 == 0);
    Ok(Open { path: path.into(), sum, mode: f[2].into(), owner: format!("{}:{}", f[3], f[4]), writable, check: check.unwrap_or_default(), text })
}

/// The script that writes the new text. `old` is the text as it was opened.
pub fn save(w: &Want, old: &str, nonce: &str) -> Result<Vec<u8>, String> {
    fine(w.path)?;
    let size = encode(w.text).len();
    if size > MAX * 2 {
        return Err("nội dung mới lớn hơn 2 MB".into());
    }
    if w.text.contains('\0') {
        return Err("nội dung có ký tự NUL".into());
    }
    if let Some(e) = json(w.path, old, w.text).filter(|_| !w.keep) {
        return Err(e);
    }
    let check = test(w.path, w.text)
        .map(|(command, when)| format!("test_it() {{ if {when}; then b check; $L {command} </dev/null 2>&1; C=$?; e check $C; return $C; fi; }}\n"));
    let units = CHECKS.iter().find(|c| c.files.iter().any(|f| w.path.starts_with(f))).map(|c| c.units.join(" ")).unwrap_or_default();
    Ok(script(
        &[
            ("N", nonce),
            ("file", w.path),
            ("was", w.sum),
            ("text", w.text),
            ("size", &size.to_string()),
            ("copy", w.copy),
            ("keep", if w.keep { "1" } else { "" }),
            ("units", &units),
        ],
        &[check.as_deref().unwrap_or("test_it() { :; }\n"), SAVE],
    ))
}

/// Reads the answer to [`save`].
pub fn saved(w: &Want, nonce: &str, out: &[u8]) -> Saved {
    let has = |n: &str| section(out, nonce, n);
    let said = |n: &str| crate::redact::text(&line(out, nonce, n)).0;
    let mut r = Saved { sum: line(out, nonce, "sum"), ..Default::default() };
    let no = |r: Saved, text: &str| Saved { text: text.into(), ..r };
    if has("changed").is_some() {
        return Saved {
            conflict: true, ..no(r, "File đã bị người khác hoặc chương trình khác sửa sau khi bạn mở. Chưa ghi gì cả.")
        };
    }
    if let Some((e, _)) = has("closed") {
        let e = decode(e);
        return Saved { denied: denied(&e), said: e.trim().into(), ..no(r, "Không đọc lại được file nên chưa ghi gì cả.") };
    }
    if has("odd").is_some() {
        return no(r, "Shell của server không giữ nguyên được nội dung này nên chưa ghi gì cả. Hãy sửa bằng terminal.");
    }
    if let Some((_, code)) = has("copy") {
        if code != 0 {
            let e = said("copy");
            return Saved { denied: denied(&e), said: e, ..no(r, "Không tạo được bản sao nên chưa ghi gì cả.") };
        }
        r.copy = w.copy.into();
    }
    let back = has("back").map(|b| b.1 == 0);
    match has("write") {
        None => return no(r, "Mất liên lạc với server trong lúc ghi. Mở lại file để xem nó đang ra sao."),
        Some((_, 0)) => {}
        Some(_) => {
            let e = said("write");
            let text = if back == Some(true) {
                "Không ghi được, nội dung cũ vẫn nguyên vẹn."
            } else {
                "Ghi bị lỗi giữa chừng và chưa trả lại được nội dung cũ. Nội dung cũ vẫn còn trong app, bấm Hoàn tác để thử lại."
            };
            return Saved { denied: denied(&e), said: e, ..no(r, text) };
        }
    }
    let test = has("check").map(|c| c.1);
    r.checked = test.is_some();
    r.said = said("check");
    let next = line(out, nonce, "next");
    r.next = if is_unit(w.path) {
        w.path.rsplit('/').next().filter(|u| u.ends_with(".service")).map(|u| (format!("svc:{u}"), "daemon-reload"))
    } else {
        Some(next).filter(|n| !n.is_empty()).map(|n| (format!("svc:{n}.service"), "reload"))
    };
    match (test, back) {
        (Some(c), Some(true)) if c != 0 => {
            Saved { back: true, next: None, ..no(r, "Kiểm tra thấy cấu hình sai nên đã trả lại nội dung cũ.") }
        }
        (Some(c), Some(false)) if c != 0 => {
            Saved { next: None, ..no(r, "Cấu hình sai và chưa trả lại được nội dung cũ. Bấm Hoàn tác để thử lại.") }
        }
        (Some(c), None) if c != 0 => Saved { ok: true, text: "Đã ghi theo ý bạn, dù kiểm tra vẫn báo lỗi.".into(), ..r },
        (Some(_), _) => Saved { ok: true, text: "Đã ghi, kiểm tra cấu hình không thấy lỗi.".into(), ..r },
        (None, _) => Saved { ok: true, text: "Đã ghi.".into(), ..r },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_byte_of_a_file_arrives() {
        let answer = |body: &[u8], stat: &str| {
            let mut v = format!("\n@@n stat\n{stat}\n@@n end stat 0\n\n@@n can\n\n@@n end can 0\n\n@@n sum\nabc  -\n\n@@n end sum 0\n\n@@n body\n")
                .into_bytes();
            v.extend_from_slice(body);
            v.extend_from_slice(b"\n@@n end body 0\n\n@@n again\nabc  -\n\n@@n end again 0\n");
            v
        };
        let stat = "regular file|9|644|root|root|1";
        for body in [&b""[..], b"\n", b"State x\n\n", b"a\r\nb", b"caf\xe9 \xff\n", "tiếng Việt\n@@n1 end body 0\n".as_bytes()] {
            let o = opened("/etc/a.conf", "n", &answer(body, stat)).unwrap();
            assert_eq!((encode(&o.text).as_slice(), o.sum.as_str(), o.writable, o.owner.as_str()), (body, "abc  -", true, "root:root"));
        }
        assert!(opened("/etc/a", "n", &answer(b"a\0b", stat)).unwrap_err().contains("nhị phân"));
        assert!(opened("/etc/a", "n", &answer("\u{10fe41}".as_bytes(), stat)).is_err());
        assert!(opened("/etc", "n", &answer(b"", "directory|4096|755|root|root|1")).is_err());
        assert!(opened("/etc/a", "n", b"\n@@n stat\nstat: cannot stat '/etc/a': No such file\n@@n end stat 1\n")
            .unwrap_err()
            .contains("No such file"));
    }

    #[test]
    fn each_kind_of_file_has_its_test() {
        let of = |p, t| test(p, t).map(|t| t.0).unwrap_or_default();
        assert_eq!(of("/etc/nginx/sites-available/shop", ""), "nginx -t");
        assert_eq!(of("/etc/ssh/sshd_config.d/50-x.conf", ""), "/usr/sbin/sshd -t");
        assert_eq!(of("/etc/systemd/system/it's.service", ""), r"systemd-analyze verify '/etc/systemd/system/it'\''s.service'");
        assert_eq!(of("/opt/shop/docker-compose.yml", ""), "docker compose -f /opt/shop/docker-compose.yml config -q");
        assert_eq!(
            (of("/opt/a", "#!/usr/bin/env bash\n"), of("/opt/a", "#!/bin/sh -e\n"), of("/opt/a", "#!/usr/bin/python3\n")),
            ("bash -n /opt/a".into(), "sh -n /opt/a".into(), String::new())
        );
        assert_eq!(of("/proc/812/root/etc/nginx/nginx.conf", ""), "");
        assert!(json("/etc/docker/daemon.json", "{}", "{\n \"a\": 1,\n}").unwrap().starts_with("JSON sai ở dòng 3"));
        assert_eq!((json("/a.json", "{ // x\n}", "{"), json("/a.json", "{}", "[1]"), json("/a.txt", "{}", "{")), (None, None, None));
        for bad in ["/proc/1/mem", "/sys/kernel/x", "/dev/sda", "etc/x", "/etc/"] {
            assert!(open(bad, "n").is_err(), "{bad}");
        }
        assert!(open("/proc/812/root/etc/hosts", "n").is_ok());
    }

    #[test]
    fn what_became_of_it() {
        let w = Want { path: "/etc/nginx/nginx.conf", sum: "a", text: "b", keep: false, copy: "" };
        let say = |body: &str| saved(&w, "n", body.replace('~', "\n@@n ").as_bytes());
        let r = say("~write\n~end write 0\n~check\nsyntax is ok\n~end check 0\n~next\nnginx\n~end next 0\n~sum\nccc  -\n~end sum 0\n");
        assert!(r.ok && r.checked && r.sum == "ccc  -" && r.next == Some(("svc:nginx.service".into(), "reload")), "{r:?}");
        let r = say("~write\n~end write 0\n~check\nunknown directive\n~end check 1\n~back\n~end back 0\n~sum\na\n~end sum 0\n");
        assert!(!r.ok && r.back && r.said == "unknown directive" && r.next.is_none());
        assert!(say("~changed\n~end changed 0\n").conflict);
        let r = say("~write\ndd: failed to open '/etc/x': Permission denied\n~end write 1\n~back\n~end back 0\n");
        assert!(!r.ok && r.denied && r.text.contains("nguyên vẹn"));
        assert!(say("").text.contains("Mất liên lạc"));
    }
}
