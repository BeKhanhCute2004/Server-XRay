//! Carries whole files from a server and to it. The bytes travel as they are, over the login that is there already:
//! no other program is needed on the server, and nothing stays there when it breaks off half way.

use crate::look::{decode, script, win as on_windows};
use crate::win;

/// What the server says before, between and after the bytes.
#[derive(Debug, Clone, PartialEq)]
pub enum Said {
    /// From here on come the bytes. `size` is unknown for what is made on the way, such as an archive.
    Body {
        size: Option<u64>,
        when: i64,
        kind: String,
    },
    /// Send them now.
    Ready,
    /// Something else is there already.
    There {
        size: u64,
        when: i64,
    },
    /// It is in its place: how many bytes, and under Linux its rights and its owner.
    Kept {
        size: u64,
        more: String,
    },
    No(String),
}

/// Folders nobody means when asking for everything in them
fn vast(path: &str) -> bool {
    path.len() < 2 || ["/proc", "/sys", "/dev"].iter().any(|p| path.trim_end_matches('/') == *p) || path.ends_with(":/")
}
fn fine(path: &str, windows: bool) -> Result<(), String> {
    let ok = if windows { on_windows::path(path) } else { path.starts_with('/') && path.len() <= 4096 && !path.contains('\0') };
    if !ok {
        return Err("đường dẫn này không hợp lệ".into());
    }
    Ok(())
}

/// The script that hands over a file, or a folder as an archive.
pub fn take(path: &str, nonce: &str, windows: bool) -> Result<Vec<u8>, String> {
    fine(path, windows)?;
    if vast(path) {
        return Err("chỗ này quá rộng, hãy chọn một thư mục cụ thể".into());
    }
    if windows {
        return Ok(win::moving(nonce, &[("arg", path)], include_str!("win/take.ps1")));
    }
    Ok(script(&[("N", nonce), ("file", path)], &[include_str!("take.sh")]))
}

/// The script that takes in `size` bytes and puts them at `path`. `over`: also when a file is there already.
pub fn put(path: &str, size: u64, over: bool, nonce: &str, windows: bool) -> Result<Vec<u8>, String> {
    fine(path, windows)?;
    let far =
        !windows && ["/proc/", "/sys/", "/dev/"].iter().any(|p| path.starts_with(p)) && !(path.starts_with("/proc/") && path.contains("/root/"));
    if path.ends_with('/') || far {
        return Err("không đưa file vào chỗ này được".into());
    }
    let (size, over) = (size.to_string(), if over { "1" } else { "" });
    if windows {
        return Ok(win::moving(nonce, &[("arg", path), ("size", &size), ("over", over)], include_str!("win/put.ps1")));
    }
    Ok(script(&[("N", nonce), ("file", path), ("size", &size), ("over", over)], &[include_str!("put.sh")]))
}

fn say(size: u64) -> String {
    crate::look::bytes(size as f64)
}

/// The next thing the server has said, and where in `raw` it ends. None while there is nothing yet.
pub fn said(raw: &[u8], nonce: &str) -> Option<(Said, usize)> {
    let mark = format!("\n@@{nonce} ");
    let mut from = 0;
    while let Some(i) = raw[from..].windows(mark.len()).position(|w| w == mark.as_bytes()) {
        let start = from + i + mark.len();
        let end = start + raw[start..].iter().position(|b| *b == b'\n')?;
        let line = decode(&raw[start..end]);
        let (word, rest) = line.trim_end().split_once(' ').unwrap_or((line.trim_end(), ""));
        let part = |n: usize| rest.split(' ').nth(n).unwrap_or_default();
        let number = |n: usize| part(n).parse::<u64>().unwrap_or(0);
        let when = |n: usize| part(n).parse::<i64>().unwrap_or(0);
        let no = |t: &str| Some(Said::No(if rest.is_empty() { format!("{t}.") } else { format!("{t}: {}.", rest.trim_end_matches('.')) }));
        let what = match word {
            "body" => Some(Said::Body { size: part(0).parse().ok(), when: when(1), kind: part(2).into() }),
            "ready" => Some(Said::Ready),
            "there" => Some(Said::There { size: number(0), when: when(1) }),
            "kept" => Some(Said::Kept { size: number(0), more: rest.split_once(' ').map_or("", |x| x.1).into() }),
            "denied" if rest.is_empty() || rest.contains("denied") => Some(Said::No("Tài khoản này không có quyền ở đó.".into())),
            "denied" => no("Server không cho ghi vào chỗ đó"),
            "unread" => no("Server không cho đọc chỗ đó"),
            "gone" => Some(Said::No("Không thấy chỗ đó trên server.".into())),
            "folder" => Some(Said::No("Ở đó đang có một thư mục cùng tên.".into())),
            "fixed" => Some(Said::No("File ở đó có dấu Read-only nên không ghi đè được. Bỏ dấu bằng lệnh attrib -R rồi thử lại.".into())),
            "odd" => Some(Said::No("Đây không phải file thường nên không tải được.".into())),
            "full" => Some(Said::No(format!("Ổ đĩa trên server không đủ chỗ, chỉ còn {}.", say(number(0))))),
            "short" => {
                let why = rest.split_once(' ').map_or("", |x| x.1).trim();
                Some(Said::No(format!(
                    "Server chỉ ghi được {}{}. File cũ, nếu có, vẫn nguyên.",
                    say(number(0)),
                    if why.is_empty() { String::new() } else { format!(": {why}") }
                )))
            }
            "broken" => no("Ghi dở dang thì hỏng"),
            "hung" => Some(Said::No("Ổ mạng chứa chỗ này không trả lời.".into())),
            _ => None,
        };
        if let Some(w) = what {
            return Some((w, end + 1));
        }
        from = end;
    }
    None
}

/// The last word of a script, with how it ended. It stands behind the bytes, so they are only known to be complete when it is there.
pub fn ended(tail: &[u8], nonce: &str) -> Option<(usize, i32)> {
    let (a, b) = (format!("\n@@{nonce} done\n"), format!("\n@@{nonce} end done "));
    let at = tail.windows(a.len()).rposition(|w| w == a.as_bytes())?;
    let rest = decode(&tail[at + a.len()..]);
    let code = rest.split_once(b.as_str()).map(|x| x.1).or_else(|| rest.strip_prefix(&b[1..]))?;
    Some((at, code.lines().next()?.trim().parse().ok()?))
}
/// No last word is longer than this.
pub const TAIL: usize = 160;

/// A name this computer, which runs Windows, can give to a file.
pub fn local_name(path: &str) -> String {
    let base = path.trim_end_matches('/').rsplit('/').next().unwrap_or_default();
    let mut name: String = base
        .chars()
        .map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) || ('\u{10FE00}'..='\u{10FEFF}').contains(&c) { '_' } else { c })
        .collect();
    name.truncate(name.char_indices().nth(150).map_or(name.len(), |x| x.0));
    let name = name.trim_end_matches(['.', ' ']);
    let stem = name.split('.').next().unwrap_or_default().to_ascii_uppercase();
    let taken = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")) && stem.ends_with(|c: char| c.is_ascii_digit());
    if name.is_empty() {
        "file".into()
    } else if taken {
        format!("_{name}")
    } else {
        name.into()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_the_server_says_comes_out_between_the_bytes() {
        let raw = b"\n@@n1 who\n0\n1 +0700\n4\n\n@@n1 end who 0\n\n@@n1 body 5 1790000000 file\nab\n@@";
        let (s, at) = said(raw, "n1").unwrap();
        assert_eq!(s, Said::Body { size: Some(5), when: 1790000000, kind: "file".into() });
        assert_eq!(&raw[at..], b"ab\n@@");
        assert_eq!(said(&raw[..60], "n1"), None);
        assert_eq!(said(b"\n@@n1 body - 0 tgz\n", "n1").unwrap().0, Said::Body { size: None, when: 0, kind: "tgz".into() });
        assert_eq!(said(b"\n@@n1 there 12 34\n", "n1").unwrap().0, Said::There { size: 12, when: 34 });
        assert_eq!(said(b"\n@@n1 kept 7 640 root:shadow\n", "n1").unwrap().0, Said::Kept { size: 7, more: "640 root:shadow".into() });
        let no = |line: &str| match said(format!("\n@@n1 {line}\n").as_bytes(), "n1").unwrap().0 {
            Said::No(t) => t,
            x => panic!("{x:?}"),
        };
        assert_eq!(no("denied Permission denied"), "Tài khoản này không có quyền ở đó.");
        assert_eq!(no("denied Read-only file system"), "Server không cho ghi vào chỗ đó: Read-only file system.");
        assert_eq!(no("unread It is being used by another process."), "Server không cho đọc chỗ đó: It is being used by another process.");
        assert!(no("full 1048576").contains("chỉ còn 1.0 MB") && no("short 0 No space left on device").contains("No space left"));
        // Words of another request, or words that are not ours, mean nothing.
        assert_eq!(said(b"\n@@n2 ready\n\n@@n1 who\n", "n1"), None);
    }

    #[test]
    fn the_end_is_only_an_end_with_its_last_word() {
        let raw = b"PK....\n@@n1 done\n\n@@n1 end done 0\n";
        assert_eq!(ended(raw, "n1"), Some((6, 0)));
        assert_eq!(ended(b"x\n@@n1 done\n\n@@n1 end done 2\n", "n1"), Some((1, 2)));
        assert!(ended(&raw[..20], "n1").is_none() && ended(b"x\n@@n1 done\n", "n1").is_none() && ended(raw, "n2").is_none());
    }

    #[test]
    fn names_fit_windows() {
        for (path, want) in [
            ("/var/log/syslog", "syslog"),
            ("/a/b:c?.txt", "b_c_.txt"),
            ("/a/con.log", "_con.log"),
            ("/a/COM1", "_COM1"),
            ("/a/community", "community"),
            ("/a/ghi chú. ", "ghi chú"),
            ("/a/...", "file"),
            ("/etc/", "etc"),
        ] {
            assert_eq!(local_name(path), want, "{path}");
        }
    }

    #[test]
    fn only_sensible_places() {
        for bad in ["/", "relative", "/proc", "/sys/", "/a\0b"] {
            assert!(take(bad, "n", false).is_err(), "{bad}");
        }
        for bad in ["C:/", "/etc", "C:\\a", "C:/a\nb", "//server/share"] {
            assert!(take(bad, "n", true).is_err(), "{bad}");
        }
        assert!(take("/proc/cpuinfo", "n", false).is_ok() && take("C:/a b", "n", true).is_ok());
        assert!(
            put("/etc/", 1, false, "n", false).is_err()
                && put("/proc/1/x", 1, false, "n", false).is_err()
                && put("/proc/1/root/x", 1, false, "n", false).is_ok()
        );
        let s = String::from_utf8(put("/srv/a'b", 9, true, "n", false).unwrap()).unwrap();
        assert!(s.contains("file='/srv/a'\\''b'") && s.contains("size='9'") && s.contains("over='1'"), "{}", &s[..200]);
    }
}
