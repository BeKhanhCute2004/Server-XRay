//! The buttons of a Windows Server: the same as [`crate::act`], in PowerShell.

use super::{title, why};
use crate::act::{Act, Done};
use crate::look::{decode, Secs};
use std::collections::HashMap;

/// A word the way a person would type it: in quotes only when PowerShell needs them.
pub(crate) fn word(s: &str) -> String {
    if s.starts_with(|c: char| c.is_ascii_alphabetic()) && s.chars().all(|c| c.is_ascii_alphanumeric() || "._-:\\".contains(c)) {
        return s.into();
    }
    crate::look::win::quote(s)
}

fn command(id: &str, verb: &str) -> Option<String> {
    let (kind, name) = id.split_once(':')?;
    // PowerShell would take these for a pattern that fits several names.
    if !crate::look::win::named(kind, name) || name.starts_with('@') || name.contains(['*', '?', '[', ']', '`']) {
        return None;
    }
    let w = word(name);
    Some(match (kind, verb) {
        ("svc", "start") => format!("Start-Service {w}"),
        // -Force: also when other services lean on this one. They stop with it, and a restart brings them back.
        ("svc", "stop") => format!("Stop-Service {w} -Force"),
        ("svc", "restart") => format!("Restart-Service {w} -Force"),
        ("svc", "enable") => format!("Set-Service {w} -StartupType Automatic"),
        ("svc", "disable" | "unlock") => format!("Set-Service {w} -StartupType Manual"),
        ("pid", "KILL") if !matches!(name, "0" | "4") => format!("Stop-Process -Id {name} -Force"),
        _ => return None,
    })
}

pub fn label(id: &str, verb: &str) -> &'static str {
    match verb {
        "unlock" => "Cho phép chạy lại",
        _ => crate::act::label(id, verb),
    }
}

fn act(id: &str, verb: &'static str, danger: u8, warn: &str) -> Option<Act> {
    Some(Act { verb, label: label(id, verb), danger, command: command(id, verb)?, warn: warn.into(), ..Default::default() })
}

/// What else suffers, and how much it matters.
fn risk(name: &str) -> (u8, &'static str) {
    let n = name.to_ascii_lowercase();
    match n.as_str() {
        "sshd" => (2, "Bạn đang vào server qua service này. Phiên đang mở vẫn sống, nhưng nếu nó không lên lại thì không ai vào bằng SSH được nữa."),
        "termservice" | "umrdpservice" | "sessionenv" => {
            (2, "Ai đang dùng Remote Desktop sẽ bị ngắt, và nếu nó không lên lại thì không ai vào bằng Remote Desktop được nữa.")
        }
        "dhcp" | "dnscache" | "nlasvc" | "netprofm" | "nsi" | "lanmanworkstation" | "iphlpsvc" | "wcmsvc" | "hns" => {
            (2, "Service này giữ đường mạng của server. Đụng vào có thể cắt luôn kết nối SSH của bạn.")
        }
        "ntds" | "kdc" | "dns" | "netlogon" | "adws" | "dfsr" => {
            (2, "Service này lo việc của domain. Dừng nó thì các máy khác có thể không đăng nhập hoặc không tìm ra tên miền được.")
        }
        "lanmanserver" => (1, "Mọi thư mục đang chia sẻ sẽ bị ngắt, file đang mở từ xa có thể mất phần chưa lưu."),
        "w3svc" | "was" | "http" => (1, "Mọi website trên IIS dừng theo nó."),
        "docker" | "containerd" => (1, "Các container dừng theo nó."),
        "vmms" => (1, "Máy ảo đang chạy vẫn chạy, nhưng lúc này không bật, tắt hay chuyển chúng được."),
        "clussvc" => (2, "Node này rời khỏi cluster, các dịch vụ trên nó phải chuyển sang node khác."),
        _ if n == "mssqlserver"
            || n.starts_with("mssql$")
            || n.starts_with("postgresql")
            || n.starts_with("mysql")
            || n.starts_with("oracleservice") =>
        {
            (1, "Chương trình nào dùng database này sẽ báo lỗi cho tới khi nó chạy lại.")
        }
        _ => (0, ""),
    }
}

/// `g` gives a property the way WMI names it, `with` are the running services that lean on this one.
pub(crate) fn of_service<'a>(id: &str, g: impl Fn(&str) -> &'a str, with: &[&str]) -> Vec<Act> {
    let name = id.trim_start_matches("svc:");
    // What guards this machine is not switched off by one press of a button.
    if ["windefend", "wdnissvc", "sense", "mpssvc", "bfe", "webthreatdefsvc", "wscsvc", "eventlog"].contains(&name.to_ascii_lowercase().as_str()) {
        return vec![];
    }
    let (level, warn) = risk(name);
    let more = if with.is_empty() { String::new() } else { format!("Dừng theo nó: {}.", with.join(", ")) };
    let join = |a: &str, b: &str| [a, b].iter().filter(|x| !x.is_empty()).copied().collect::<Vec<_>>().join(" ");
    let mut v = vec![];
    match g("State") {
        "Running" | "Paused" if g("AcceptStop") == "True" => {
            v.push(act(
                id,
                "restart",
                level,
                &join(warn, &if with.is_empty() { String::new() } else { format!("Khởi động lại theo nó: {}.", with.join(", ")) }),
            ));
            v.push(act(id, "stop", level.max(1), &join(warn, &more)));
        }
        "Stopped" if g("StartMode") != "Disabled" => v.push(act(id, "start", 0, "")),
        _ => {}
    }
    match g("StartMode") {
        "Auto" => {
            v.push(act(id, "disable", level, &if level == 2 { format!("{warn} Lần khởi động máy sau nó sẽ không tự lên.") } else { String::new() }))
        }
        "Manual" => v.push(act(id, "enable", 0, "")),
        "Disabled" => {
            v.push(act(id, "unlock", 0, "Service này đang bị khóa. Mở khóa xong nó vẫn đứng yên, cho tới khi có người hoặc service khác bật."));
            v.push(act(id, "enable", 0, ""));
        }
        _ => {}
    }
    v.into_iter().flatten().map(|a| Act { check: test(name, a.verb).map(|t| t.0.into()).unwrap_or_default(), ..a }).collect()
}

/// Windows itself stops with a blue screen, or starts anew, when one of these ends.
const VITAL: [&str; 12] =
    ["idle", "system", "registry", "secure system", "memory compression", "smss", "csrss", "wininit", "winlogon", "services", "lsass", "lsaiso"];

/// `born`: when it began. `mine`: it carries the connection of whoever is looking. `serves`: the services that live in it.
pub(crate) fn of_process(id: &str, name: &str, born: i64, mine: bool, serves: &[&str]) -> Vec<Act> {
    let n = name.to_ascii_lowercase();
    let n = n.trim_end_matches(".exe");
    if born <= 0 || VITAL.contains(&n) || n == "svchost" {
        return vec![];
    }
    let warn = if mine {
        "Tiến trình này đang giữ chính kết nối SSH của bạn. Dừng nó là bạn bị văng ra.".into()
    } else if !serves.is_empty() {
        format!("Đây là chương trình của service {}. Dừng service thì nó có dịp lưu lại việc đang làm, còn cách này thì không.", serves.join(", "))
    } else {
        "Nó bị tắt ngang nên không kịp lưu việc đang làm dở.".into()
    };
    act(id, "KILL", if mine { 2 } else { 1 }, &warn).map(|a| Act { guard: born.to_string(), ..a }).into_iter().collect()
}

/// The test that has to succeed first: how it is shown, and how PowerShell runs it.
fn test(name: &str, verb: &str) -> Option<(&'static str, &'static str)> {
    if !matches!(verb, "start" | "restart") {
        return None;
    }
    match name.to_ascii_lowercase().as_str() {
        "sshd" => Some(("sshd -t", "\"$env:windir\\System32\\OpenSSH\\sshd.exe\", '-t'")),
        "w3svc" | "was" => {
            Some(("appcmd list config", "\"$env:windir\\System32\\inetsrv\\appcmd.exe\", 'list', 'config', '/section:system.applicationHost/sites'"))
        }
        _ => None,
    }
}

/// The script for one press of a button. `shown` has to be what was shown, and that has to be what this file writes.
pub fn plan(id: &str, verb: &str, shown: &str, guard: &str, nonce: &str) -> Result<Vec<u8>, String> {
    let command = command(id, verb).filter(|c| c == shown).ok_or_else(|| format!("không làm được '{verb}' với '{id}'"))?;
    let (kind, name) = id.split_once(':').unwrap_or((id, ""));
    if kind == "pid" && (guard.is_empty() || !guard.bytes().all(|b| b.is_ascii_digit())) {
        return Err("thiếu lúc bắt đầu của tiến trình".into());
    }
    let q = crate::look::win::quote;
    let vars = format!(
        "$kind = {}; $arg = {}; $verb = {}; $guard = {}\n$test = {}\n$do = {{ {command} }}\n",
        q(kind),
        q(name),
        q(verb),
        q(guard),
        test(name, verb).filter(|_| kind == "svc").map_or("$null", |t| t.1)
    );
    Ok(super::changing(nonce, &vars, include_str!("act.ps1")))
}

/// Reads the answer to [`plan`].
pub fn read(id: &str, verb: &str, nonce: &str, out: &[u8]) -> Done {
    let s = Secs::new(&decode(out), nonce);
    let (kind, name) = id.split_once(':').unwrap_or((id, ""));
    let shown = if kind == "svc" { title(name) } else { name.to_string() };
    let said = |n: &str| crate::redact::text(s.get(n).trim()).0;
    // Events as they are read by people: the text only, oldest first
    let log =
        || s.get("log").lines().rev().filter_map(|l| l.split('\t').nth(4)).map(|l| crate::redact::line(l, &mut 0)).collect::<Vec<_>>().join("\n");
    let no = |text: String, said: String| Done { ok: false, denied: s.code("run") == Some(13), text, said };
    if s.code("gone").is_some() {
        return no(format!("PID {name} không còn là tiến trình bạn thấy lúc nãy, nên không đụng gì cả."), String::new());
    }
    if s.code("never").is_some() {
        return no("Đây là tiến trình sống còn của Windows. Dừng nó là cả máy dừng theo, nên app không làm.".into(), String::new());
    }
    if s.code("check").is_some_and(|c| c != 0) {
        return no(format!("Cấu hình của {shown} đang sai nên đã dừng lại. Service chưa bị đụng tới."), said("check"));
    }
    let Some(code) = s.code("run") else {
        return no("Chờ hơn 2 phút mà Windows chưa làm xong, hoặc mất liên lạc giữa chừng. Quét lại để biết nó ra sao.".into(), said("run"));
    };
    let g: HashMap<&str, &str> = s.get("after").lines().filter_map(|l| l.split_once('=')).collect();
    let g = |k: &str| g.get(k).copied().unwrap_or("").trim();
    let n = |k: &str| g(k).parse::<u32>().unwrap_or(0);
    if code != 0 {
        let text = match code {
            13 => "Tài khoản này không được phép làm việc đó. Cần tài khoản trong nhóm Administrators.".to_string(),
            _ => "Không làm được, Windows báo lỗi.".into(),
        };
        return no(text, [said("run"), log()].iter().filter(|x| !x.is_empty()).cloned().collect::<Vec<_>>().join("\n\n"));
    }
    let yes = |text: String| Done { ok: true, text, said: said("run"), denied: false };
    match (kind, verb) {
        ("svc", "start" | "restart") => match g("State") {
            "Running" => yes(format!("{shown} đang chạy.")),
            "StartPending" | "ContinuePending" => yes(format!("{shown} đang khởi động.")),
            _ => match why(n("ExitCode"), n("ServiceSpecificExitCode")) {
                Some(w) => no(format!("{shown} vừa lên đã dừng: {w}."), log()),
                None => yes(format!("{shown} đã chạy xong rồi tự dừng, không báo lỗi. Có service chỉ chạy khi có việc.")),
            },
        },
        ("svc", "stop") if g("State") == "Stopped" => yes(format!("{shown} đã dừng.")),
        ("svc", "stop") => no(format!("{shown} vẫn chưa dừng hẳn."), log()),
        ("svc", "enable") if g("Start") == "2" => yes(format!("Từ giờ {shown} tự chạy khi bật máy.")),
        ("svc", "disable") if g("Start") == "3" => yes(format!("{shown} không còn tự chạy khi bật máy. Lúc này nó vẫn như cũ.")),
        ("svc", "unlock") if g("Start") == "3" => yes(format!("{shown} đã được mở khóa, giờ bấm Chạy được.")),
        ("svc", _) => no("Windows nhận lệnh nhưng cách khởi động vẫn như cũ. Có thể group policy của domain đang giữ nó.".into(), String::new()),
        _ if s.get("after").trim().is_empty() => yes(format!("PID {name} đã dừng.")),
        _ => no(format!("Đã ra lệnh dừng nhưng PID {name} vẫn còn sau 2 giây. Có thể nó đang chờ ổ đĩa hoặc mạng trả lời."), String::new()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_commands_can_be_sent() {
        let ok = |id: &str, verb: &str, shown: &str| plan(id, verb, shown, "1798735076", "n").is_ok();
        assert!(
            ok("svc:W3SVC", "restart", "Restart-Service W3SVC -Force") && ok("svc:Spooler", "disable", "Set-Service Spooler -StartupType Manual")
        );
        assert!(ok("svc:MSSQL$KETOAN", "stop", "Stop-Service 'MSSQL$KETOAN' -Force") && ok("pid:812", "KILL", "Stop-Process -Id 812 -Force"));
        assert!(ok("svc:a'b", "stop", "Stop-Service 'a''b' -Force"));
        for (id, verb, shown) in [
            ("svc:W3SVC", "restart", "Restart-Service W3SVC -Force; Restart-Computer"),
            ("svc:W3SVC", "remove", "Remove-Service W3SVC"),
            ("svc:*", "stop", "Stop-Service * -Force"),
            ("svc:a'b", "stop", "Stop-Service 'a'b' -Force"),
            ("svc:@windows", "stop", "Stop-Service '@windows' -Force"),
            ("pid:4", "KILL", "Stop-Process -Id 4 -Force"),
            ("pid:0", "KILL", "Stop-Process -Id 0 -Force"),
            ("pid:812", "TERM", "Stop-Process -Id 812"),
            ("file:C:/x", "stop", ""),
        ] {
            assert!(!ok(id, verb, shown), "{id} {verb}");
        }
        assert!(plan("pid:812", "KILL", "Stop-Process -Id 812 -Force", "", "n").is_err());
    }

    #[test]
    fn what_windows_cannot_live_without_has_no_button() {
        assert!(of_process("pid:880", "lsass.exe", 9, false, &[]).is_empty() && of_process("pid:1000", "svchost.exe", 9, false, &["RPC"]).is_empty());
        assert_eq!(of_process("pid:900", "w3wp.exe", 77, false, &[])[0].guard, "77");
        let g = |k: &str| match k {
            "State" => "Running",
            "AcceptStop" => "True",
            "StartMode" => "Auto",
            _ => "",
        };
        assert!(of_service("svc:WinDefend", g, &[]).is_empty());
        let v = of_service("svc:sshd", g, &["X"]);
        assert_eq!(
            v.iter().map(|a| (a.verb, a.danger, a.check.as_str())).collect::<Vec<_>>(),
            [("restart", 2, "sshd -t"), ("stop", 2, ""), ("disable", 2, "")]
        );
        assert!(v[1].warn.contains("Dừng theo nó: X."));
    }

    #[test]
    fn says_how_it_went() {
        let answer = |body: &str| body.replace("@@", "\n@@n ").into_bytes();
        let r = read(
            "svc:Spooler",
            "start",
            "n",
            &answer("@@run\n\n@@end run 0\n@@after\nState=Running\nStart=2\n@@end after 0\n@@log\n\n@@end log 0\n"),
        );
        assert!(r.ok && r.text == "Spooler đang chạy.", "{r:?}");
        let r = read(
            "svc:hong",
            "start",
            "n",
            &answer("@@run\nThe system cannot find the file specified\n@@end run 127\n@@after\nState=Stopped\n@@end after 0\n@@log\n1\t2\tService Control Manager\t7000\tThe hong service failed to start\n@@end log 0\n"),
        );
        assert!(!r.ok && !r.denied && r.said == "The system cannot find the file specified\n\nThe hong service failed to start", "{r:?}");
        let r = read("svc:Spooler", "stop", "n", &answer("@@run\nAccess is denied\n@@end run 13\n@@after\n\n@@end after 13\n"));
        assert!(!r.ok && r.denied, "{r:?}");
        assert!(!read("svc:Spooler", "stop", "n", &answer("@@run\n")).ok);
        assert!(!read("pid:812", "KILL", "n", &answer("@@gone\n\n@@end gone 0\n")).ok);
    }
}
