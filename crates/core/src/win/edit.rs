//! Changes the text of one file on a Windows Server, with the same care as [`crate::edit`].
//! The bytes travel as base64, since a console may touch line ends, and what kind of text it is gets worked out here.

use crate::edit::{fits, json, Open, Saved, Want, MAX};
use crate::look::win::{back as shown, path as fine, quote};
use crate::look::{base64, decode, encode, Secs};

/// How a file writes its letters. It stands in front of the checksum, so that the text goes back the way it came.
const KINDS: [(&str, &[u8]); 4] = [("utf8-bom", b"\xEF\xBB\xBF"), ("utf16le", b"\xFF\xFE"), ("utf16be", b"\xFE\xFF"), ("", b"")];

fn text(raw: &[u8]) -> Result<(&'static str, String), String> {
    let (kind, mark) = KINDS.iter().find(|k| raw.starts_with(k.1)).copied().unwrap_or(("", b""));
    let body = &raw[mark.len()..];
    if kind.starts_with("utf16") {
        let (pairs, odd) = body.as_chunks::<2>();
        let units: Vec<u16> = pairs.iter().map(|b| if kind == "utf16le" { u16::from_le_bytes(*b) } else { u16::from_be_bytes(*b) }).collect();
        let t = String::from_utf16(&units).ok().filter(|t| odd.is_empty() && !t.contains('\0'));
        return t.map(|t| (kind, t)).ok_or("đây là file nhị phân, không sửa bằng chữ được".into());
    }
    let t = decode(body);
    if body.contains(&0) || encode(&t) != body {
        return Err("đây là file nhị phân, không sửa bằng chữ được".into());
    }
    Ok((kind, t))
}
fn raw(kind: &str, text: &str) -> Vec<u8> {
    let mut out = KINDS.iter().find(|k| k.0 == kind).map_or(vec![], |k| k.1.to_vec());
    match kind {
        "utf16le" => out.extend(text.encode_utf16().flat_map(u16::to_le_bytes)),
        "utf16be" => out.extend(text.encode_utf16().flat_map(u16::to_be_bytes)),
        _ => out.extend(encode(text)),
    }
    out
}

fn armour(raw: &[u8]) -> String {
    const LETTERS: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(raw.len() / 3 * 4 + 4);
    for part in raw.chunks(3) {
        let n = part.iter().fold(0u32, |n, b| n << 8 | *b as u32) << (8 * (3 - part.len()));
        for i in 0..4 {
            out.push(if i > part.len() { '=' } else { LETTERS[(n >> (18 - 6 * i) & 63) as usize] as char });
        }
    }
    out
}

/// The test for this file: how it is shown, and what PowerShell runs. It throws when it finds a mistake.
fn test(path: &str, text: &str) -> Option<(&'static str, String)> {
    let p = path.to_ascii_lowercase();
    let run = |exe: &str, args: &str| {
        format!("$ErrorActionPreference = 'Continue'; $say = @(& \"$env:windir\\System32\\{exe}\" {args} 2>&1); if ($LASTEXITCODE) {{ foreach ($l in $say) {{ put \"$l\" }}; throw '{}' }}", exe.rsplit('\\').next().unwrap_or(exe))
    };
    let xml = "$null = [xml][IO.File]::ReadAllText($path)";
    if p.ends_with("/ssh/sshd_config") {
        return Some(("sshd -t", run("OpenSSH\\sshd.exe", "-t -f $path")));
    }
    if p.ends_with("/inetsrv/config/applicationhost.config") {
        return Some(("appcmd list config", format!("{xml}; {}", run("inetsrv\\appcmd.exe", "list config /section:system.applicationHost/sites"))));
    }
    if [".ps1", ".psm1", ".psd1"].iter().any(|e| p.ends_with(e)) {
        let body = "$e = $null; $null = [Management.Automation.Language.Parser]::ParseFile($path, [ref]$null, [ref]$e); foreach ($x in $e | Select-Object -First 5) { put \"dòng $($x.Extent.StartLineNumber): $($x.Message)\" }; if ($e) { throw 'PowerShell không đọc được file này' }";
        return Some(("cú pháp PowerShell", body.into()));
    }
    let like = [".config", ".xml", ".xaml", ".csproj", ".nuspec"].iter().any(|e| p.ends_with(e)) && text.trim_start().starts_with('<');
    like.then(|| ("XML", xml.into()))
}

/// The script that reads a file for editing.
pub fn open(path: &str, nonce: &str) -> Result<Vec<u8>, String> {
    if !fine(path) || path.ends_with('/') {
        return Err("đường dẫn này không sửa được ở đây".into());
    }
    Ok(super::changing(nonce, &format!("$arg = {}; $most = {MAX}\n", quote(path)), include_str!("open.ps1")))
}

/// Reads the answer to [`open`], or says why this file cannot be edited.
pub fn opened(path: &str, nonce: &str, out: &[u8]) -> Result<Open, String> {
    let s = Secs::new(&decode(out), nonce);
    let stat: Vec<&str> = s.get("stat").trim_end_matches('\n').split('\t').collect();
    if stat.len() < 4 {
        return Err(match s.code("stat") {
            Some(127) => "không có file này".into(),
            Some(13) => "tài khoản này không được đọc file đó".into(),
            _ => "server không trả lời".into(),
        });
    }
    if stat[0] != "file" {
        return Err("đây là thư mục".into());
    }
    if stat[1].parse::<usize>().unwrap_or(usize::MAX) > MAX {
        return Err("file lớn hơn 1 MB, hãy sửa bằng terminal".into());
    }
    match s.code("body").ok_or("mất liên lạc khi đang đọc file")? {
        0 => {}
        13 => return Err("tài khoản này không được đọc file đó".into()),
        _ => return Err(s.get("body").trim().to_string()),
    }
    let mut body = s.get("body").lines();
    let sum = body.next().unwrap_or("").trim();
    if sum.is_empty() || sum != s.get("again").trim() {
        return Err("file đang được ghi liên tục, thử lại sau một chút".into());
    }
    let (kind, text) = text(&base64(body.next().unwrap_or("")))?;
    let marks: u32 = stat[2].parse().unwrap_or(0);
    let check =
        test(path, &text).map(|t| t.0.to_string()).or_else(|| (path.ends_with(".json") && fits(&text)).then(|| "JSON".into())).unwrap_or_default();
    Ok(Open {
        path: path.into(),
        text,
        sum: format!("{kind}{}{sum}", if kind.is_empty() { "" } else { ":" }),
        mode: if marks & 1 != 0 { "chỉ đọc".into() } else { String::new() },
        owner: super::person(stat[3], ""),
        writable: s.code("can") == Some(0),
        check,
    })
}

/// The script that writes the new text. `old` is the text as it was opened.
pub fn save(w: &Want, old: &str, nonce: &str) -> Result<Vec<u8>, String> {
    if !fine(w.path) || w.path.ends_with('/') || (!w.copy.is_empty() && !fine(w.copy)) {
        return Err("đường dẫn này không sửa được ở đây".into());
    }
    let (kind, sum) = w.sum.split_once(':').unwrap_or(("", w.sum));
    let new = raw(kind, w.text);
    if new.len() > MAX * 2 {
        return Err("nội dung mới lớn hơn 2 MB".into());
    }
    if w.text.contains('\0') {
        return Err("nội dung có ký tự NUL".into());
    }
    if let Some(e) = json(w.path, old, w.text).filter(|_| !w.keep) {
        return Err(e);
    }
    let test = test(w.path, w.text).map_or("$null".into(), |t| format!("{{ {} }}", t.1));
    let vars = format!(
        "$arg = {}; $was = {}; $copy = {}; $keep = ${}\n$new = '{}'\n$test = {test}\n",
        quote(w.path),
        quote(sum),
        quote(w.copy),
        w.keep,
        armour(&new)
    );
    Ok(super::changing(nonce, &vars, include_str!("save.ps1")))
}

/// Reads the answer to [`save`].
pub fn saved(w: &Want, nonce: &str, out: &[u8]) -> Saved {
    let s = Secs::new(&decode(out), nonce);
    let said = |n: &str| crate::redact::text(s.get(n).trim()).0;
    let kind = w.sum.split_once(':').map_or("", |x| x.0);
    let sum = s.get("sum").trim();
    let mut r = Saved { sum: if sum.is_empty() || kind.is_empty() { sum.into() } else { format!("{kind}:{sum}") }, ..Default::default() };
    let no = |r: Saved, text: &str| Saved { text: text.into(), ..r };
    if s.code("changed").is_some() {
        return Saved {
            conflict: true, ..no(r, "File đã bị người khác hoặc chương trình khác sửa sau khi bạn mở. Chưa ghi gì cả.")
        };
    }
    match s.code("closed") {
        Some(0) => {}
        None => return no(r, "Mất liên lạc với server trước khi ghi. Mở lại file để xem nó đang ra sao."),
        Some(c) => return Saved { denied: c == 13, said: said("closed"), ..no(r, "Không đọc lại được file nên chưa ghi gì cả.") },
    }
    if let Some(c) = s.code("copy") {
        if c != 0 {
            return Saved { denied: c == 13, said: said("copy"), ..no(r, "Không tạo được bản sao nên chưa ghi gì cả.") };
        }
        r.copy = shown(w.copy);
    }
    // What counts is what stands in the file now, not whether putting the old text back was needed at all.
    let same = r.sum == w.sum;
    match s.code("write") {
        None => return no(r, "Mất liên lạc với server trong lúc ghi. Mở lại file để xem nó đang ra sao."),
        Some(0) => {}
        Some(c) => {
            let text = if same {
                "Không ghi được, nội dung cũ vẫn nguyên vẹn."
            } else {
                "Ghi bị lỗi giữa chừng và chưa trả lại được nội dung cũ. Nội dung cũ vẫn còn trong app, bấm Hoàn tác để thử lại."
            };
            return Saved { denied: c == 13, said: said("write"), ..no(r, text) };
        }
    }
    r.checked = s.code("check").is_some();
    r.said = said("check");
    let p = w.path.to_ascii_lowercase();
    r.next = p.ends_with("/ssh/sshd_config").then(|| ("svc:sshd".into(), "restart"));
    match (s.code("check"), s.code("back")) {
        (Some(c), Some(_)) if c != 0 && same => {
            Saved { back: true, next: None, ..no(r, "Kiểm tra thấy cấu hình sai nên đã trả lại nội dung cũ.") }
        }
        (Some(c), Some(_)) if c != 0 => {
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
    fn every_kind_of_text_goes_back_the_way_it_came() {
        for bytes in [
            &b"m\xE1\xBB\x99t\r\nhai\r\n"[..],
            b"\xEF\xBB\xBF<a/>\r\n",
            b"\xFF\xFEm\0\xD9\x1Et\0\r\0\n\0",
            b"\xFE\xFF\0m\x1E\xD9\0t",
            // Vietnamese the way it was written before Unicode
            b"m\xF4\xF2t",
            b"",
        ] {
            let (kind, t) = text(bytes).unwrap();
            assert_eq!(raw(kind, &t), bytes, "{kind}");
            assert_eq!(base64(&armour(bytes)), bytes);
        }
        assert_eq!((armour(b"M"), armour(b"Ma"), armour(b"Man")), ("TQ==".into(), "TWE=".into(), "TWFu".into()));
        assert_eq!(text(b"\xFF\xFEm\0\xD9\x1Et\0").unwrap(), ("utf16le", "một".into()));
        assert!(text(b"MZ\x90\0\x03").is_err() && text(b"\xFF\xFEa").is_err());
    }

    #[test]
    fn opens_and_saves() {
        let answer = |body: &str| body.replace("@@", "\n@@n ").into_bytes();
        let p = "C:/ProgramData/ssh/sshd_config";
        let open = |body: &str| opened(p, "n", &answer(body));
        let o = open("@@stat\nfile\t12\t33\tBUILTIN\\Administrators\n@@end stat 0\n@@can\n\n@@end can 0\n@@body\nabc\nbeG7mXQNCmhhaQ0K\n@@end body 0\n@@again\nabc\n@@end again 0\n").unwrap();
        assert_eq!((o.text.as_str(), o.sum.as_str(), o.mode.as_str(), o.owner.as_str()), ("một\r\nhai\r\n", "abc", "chỉ đọc", "Administrators"));
        assert!(o.writable && o.check == "sshd -t");
        assert!(open("@@stat\nfile\t12\t32\tx\n@@end stat 0\n@@body\nabc\nYQ==\n@@end body 0\n@@again\nabd\n@@end again 0\n").is_err());
        assert_eq!(open("@@stat\nx\n@@end stat 127\n").unwrap_err(), "không có file này");
        assert_eq!(open("@@stat\ndir\t1\t16\tx\n@@end stat 0\n").unwrap_err(), "đây là thư mục");

        let w = Want { path: p, sum: "abc", text: "x", keep: false, copy: "C:/ProgramData/ssh/sshd_config.bak-1" };
        let saved = |body: &str| super::saved(&w, "n", &answer(body));
        let r = saved(
            "@@closed\n\n@@end closed 0\n@@copy\n\n@@end copy 0\n@@write\n\n@@end write 0\n@@check\n\n@@end check 0\n@@sum\nxyz\n@@end sum 0\n",
        );
        assert!(r.ok && r.checked && r.sum == "xyz" && r.copy == "C:\\ProgramData\\ssh\\sshd_config.bak-1", "{r:?}");
        assert_eq!(r.next, Some(("svc:sshd".into(), "restart")));
        let r = saved("@@closed\n\n@@end closed 0\n@@write\n\n@@end write 0\n@@check\nline 3: Bad\n@@end check 1\n@@back\n\n@@end back 0\n@@sum\nabc\n@@end sum 0\n");
        assert!(!r.ok && r.back && r.said == "line 3: Bad", "{r:?}");
        // A file marked as read-only: neither the new nor the old text can be written, and nothing has changed.
        let r = saved("@@closed\n\n@@end closed 0\n@@write\ndenied\n@@end write 13\n@@back\ndenied\n@@end back 13\n@@sum\nabc\n@@end sum 0\n");
        assert!(!r.ok && r.denied && r.text.contains("nguyên vẹn"), "{r:?}");
        assert!(saved("@@closed\n\n@@end closed 0\n@@changed\n\n@@end changed 0\n").conflict);
        assert!(
            super::save(&Want { copy: "x", ..w }, "", "n").is_err() && super::open("C:/", "n").is_err() && super::open("/etc/passwd", "n").is_err()
        );
    }
}
