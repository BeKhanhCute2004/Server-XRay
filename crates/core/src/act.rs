//! What the buttons of a place do to it: the exact command, the script around it, and how it went.
//! Apart from [`crate::edit`] this is the only code here that changes a server.

use crate::look::{decode, named, script, Secs};
use serde::Serialize;
use std::collections::HashMap;

/// One thing that can be done to a place. `command` is what runs, letter for letter.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Act {
    pub verb: &'static str,
    pub label: &'static str,
    pub command: String,
    /// Runs first; when it finds a mistake nothing else happens.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub check: String,
    /// 0: comes back by itself. 1: stops something. 2: may lock people out of the server.
    pub danger: u8,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub warn: String,
    /// When a process was started, which tells it from a later one with the same number.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub guard: String,
}

/// How it went.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
pub struct Done {
    pub ok: bool,
    pub text: String,
    /// What the server itself said about it
    pub said: String,
    /// This account may not do that; with sudo it might.
    pub denied: bool,
}

/// The test a program has for its own configuration: its command, when the server can run it, whose units and files it is about.
pub(crate) struct Check {
    pub command: &'static str,
    pub when: &'static str,
    pub units: &'static [&'static str],
    pub files: &'static [&'static str],
}
const fn check(command: &'static str, units: &'static [&'static str], files: &'static [&'static str]) -> Check {
    Check { command, when: "", units, files }
}
pub(crate) const CHECKS: [Check; 11] = [
    check("nginx -t", &["nginx"], &["/etc/nginx/"]),
    // sshd starts itself again and therefore wants its whole path.
    check("/usr/sbin/sshd -t", &["ssh", "sshd"], &["/etc/ssh/sshd_config"]),
    check("apache2ctl configtest", &["apache2"], &["/etc/apache2/"]),
    check("httpd -t", &["httpd"], &["/etc/httpd/"]),
    check("haproxy -c -f /etc/haproxy/haproxy.cfg", &["haproxy"], &["/etc/haproxy/"]),
    check("named-checkconf", &["named", "bind9"], &["/etc/bind/", "/etc/named"]),
    check("caddy validate --config /etc/caddy/Caddyfile", &["caddy"], &["/etc/caddy/"]),
    check("rsyslogd -N1", &["rsyslog"], &["/etc/rsyslog"]),
    check("visudo -c", &[], &["/etc/sudoers"]),
    check("logrotate -d /etc/logrotate.conf", &[], &["/etc/logrotate"]),
    Check { command: "findmnt --verify", when: "findmnt --help 2>&1 | grep -q -e --verify", units: &[], files: &["/etc/fstab"] },
];
impl Check {
    /// A shell condition: can the server run this test?
    pub fn possible(&self) -> String {
        if self.when.is_empty() {
            format!("has {}", self.command.split(' ').next().unwrap_or(""))
        } else {
            self.when.into()
        }
    }
}
fn check_of(unit: &str) -> Option<&'static Check> {
    CHECKS.iter().find(|c| c.units.contains(&unit))
}

/// A word the way a person would type it: in quotes only when the shell needs them.
pub(crate) fn word(s: &str) -> String {
    if !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "._:@%+=,/-".contains(c)) {
        return s.into();
    }
    format!("'{}'", s.replace('\'', "'\\''"))
}

/// The ways to write it: for systemd and for OpenRC, for Docker and for Podman. Empty when it cannot be done.
fn commands(id: &str, verb: &str) -> Vec<String> {
    let (kind, name) = id.split_once(':').unwrap_or((id, ""));
    if !named(kind, name) {
        return vec![];
    }
    let unit = name.trim_end_matches(".service");
    match (kind, verb) {
        ("svc", "daemon-reload") => vec!["systemctl daemon-reload".into()],
        ("svc", "start" | "stop" | "restart" | "reload") => {
            vec![format!("systemctl {verb} {}", word(name)), format!("rc-service {} {verb}", word(unit))]
        }
        ("svc", "enable") => vec![format!("systemctl enable {}", word(name)), format!("rc-update add {} default", word(unit))],
        ("svc", "disable") => vec![format!("systemctl disable {}", word(name)), format!("rc-update del {}", word(unit))],
        ("svc", "reset-failed") => vec![format!("systemctl reset-failed {}", word(name)), format!("rc-service {} zap", word(unit))],
        ("ctr", "start" | "stop" | "restart" | "pause" | "unpause" | "kill") => {
            vec![format!("docker {verb} {name}"), format!("podman {verb} {name}")]
        }
        ("pid", "TERM" | "KILL" | "HUP") if name != "1" => vec![format!("kill -{verb} {name}")],
        _ => vec![],
    }
}

/// What the button says, and the question and the journal after it.
const LABELS: [(&str, &str, &str); 14] = [
    ("svc", "daemon-reload", "Nạp lại file unit"),
    ("svc", "restart", "Khởi động lại"),
    ("svc", "reload", "Nạp lại cấu hình"),
    ("svc", "start", "Chạy"),
    ("svc", "stop", "Dừng"),
    ("svc", "reset-failed", "Xóa dấu lỗi"),
    ("svc", "enable", "Tự chạy khi bật máy"),
    ("svc", "disable", "Đừng tự chạy khi bật máy"),
    ("ctr", "pause", "Tạm đứng hình"),
    ("ctr", "unpause", "Cho chạy tiếp"),
    ("ctr", "kill", "Buộc dừng"),
    ("pid", "TERM", "Dừng"),
    ("pid", "KILL", "Buộc dừng"),
    ("pid", "HUP", "Gửi HUP"),
];
pub fn label(id: &str, verb: &str) -> &'static str {
    let kind = id.split(':').next().unwrap_or("");
    let of = |k: &str| LABELS.iter().find(|l| l.0 == k && l.1 == verb).map(|l| l.2);
    // A container is started, stopped and restarted like a service.
    of(kind).or_else(|| of("svc")).unwrap_or("Thao tác")
}

fn act(id: &str, manager: usize, verb: &'static str, danger: u8) -> Option<Act> {
    Some(Act { verb, label: label(id, verb), danger, command: commands(id, verb).into_iter().nth(manager)?, ..Default::default() })
}

/// What else suffers, and how much it matters.
fn risk(unit: &str) -> (u8, &'static str) {
    let net = [
        "networking",
        "network",
        "NetworkManager",
        "systemd-networkd",
        "dhcpcd",
        "firewalld",
        "ufw",
        "nftables",
        "iptables",
        "tailscaled",
        "cloudflared",
    ];
    match unit {
        "ssh" | "sshd" | "dropbear" => {
            (2, "Mọi người vào server qua service này. Phiên đang mở vẫn sống, nhưng nếu nó không lên lại thì không ai đăng nhập được nữa.")
        }
        u if net.contains(&u) || u.starts_with("wg-quick") || u.starts_with("openvpn") => {
            (2, "Service này giữ đường mạng của server. Đụng vào có thể cắt luôn kết nối SSH của bạn.")
        }
        "dbus" | "dbus-broker" | "systemd-logind" | "polkit" => {
            (2, "Nhiều service khác nói chuyện qua nó. Đụng vào nó khi máy đang chạy thường làm chúng lỗi theo, có khi phải khởi động lại cả máy.")
        }
        "docker" | "containerd" | "podman" => (1, "Các container dừng theo nó, trừ khi Docker đã bật live-restore."),
        _ => (0, ""),
    }
}

/// `g` gives a property the way `systemctl show` names it.
pub(crate) fn of_service<'a>(id: &str, g: impl Fn(&str) -> &'a str) -> Vec<Act> {
    let rc = (g("Init") == "openrc") as usize;
    let unit = id.trim_start_matches("svc:").trim_end_matches(".service");
    let up = matches!(g("ActiveState"), "active" | "activating" | "reloading");
    let may = |k: &str| g(k) != "no";
    let locked = g("LoadState") == "masked" || g("UnitFileState").starts_with("masked");
    let (level, warn) = risk(unit);
    let check = check_of(unit).map(|c| c.command).unwrap_or("");
    let mut v: Vec<Option<Act>> = Vec::new();
    if g("NeedDaemonReload") == "yes" {
        v.push(act(id, rc, "daemon-reload", 0));
    }
    let start = may("CanStart") && g("RefuseManualStart") != "yes" && !locked;
    let stop = may("CanStop") && g("RefuseManualStop") != "yes";
    if up {
        if start && stop {
            v.push(act(id, rc, "restart", level).map(|a| Act { check: check.into(), warn: warn.into(), ..a }));
        }
        if g("CanReload") == "yes" {
            v.push(act(id, rc, "reload", 0).map(|a| Act { check: check.into(), ..a }));
        }
        if stop {
            // Units that cannot live without this one go down with it.
            let with: Vec<&str> =
                ["RequiredBy", "BoundBy", "ConsistsOf"].iter().flat_map(|k| g(k).split_whitespace()).filter(|u| u.ends_with(".service")).collect();
            let more = if with.is_empty() {
                String::new()
            } else {
                format!("{}Dừng theo nó: {}.", if warn.is_empty() { "" } else { " " }, with.join(", "))
            };
            v.push(act(id, rc, "stop", level.max(1)).map(|a| Act { warn: format!("{warn}{more}"), ..a }));
        }
    } else if start {
        v.push(act(id, rc, "start", 0).map(|a| Act { check: check.into(), ..a }));
    }
    if g("ActiveState") == "failed" {
        v.push(act(id, rc, "reset-failed", 0));
    }
    match g("UnitFileState") {
        "enabled" => v.push(act(id, rc, "disable", level.min(1)).map(|a| Act {
            warn: if level == 2 { format!("{warn} Lần khởi động máy sau nó sẽ không tự lên.") } else { String::new() },
            danger: level,
            ..a
        })),
        "disabled" => v.push(act(id, rc, "enable", 0)),
        _ => {}
    }
    v.into_iter().flatten().collect()
}

/// `manager` is "docker" or "podman", `boss` whoever would undo what is done here.
pub(crate) fn of_container(id: &str, manager: &str, status: &str, boss: &str) -> Vec<Act> {
    let n = (manager == "podman") as usize;
    let warn = if boss.is_empty() {
        String::new()
    } else {
        format!("Container này do {boss} trông coi, nên nó có thể tự tạo lại hoặc bật lại.")
    };
    let list: &[(&'static str, u8)] = match status {
        "running" => &[("restart", 0), ("stop", 1), ("pause", 1), ("kill", 1)],
        "paused" => &[("unpause", 0), ("stop", 1)],
        "restarting" => &[("stop", 1)],
        "exited" | "created" | "stopped" | "configured" => &[("start", 0)],
        _ => &[],
    };
    list.iter().filter_map(|&(verb, danger)| act(id, n, verb, danger)).map(|a| Act { warn: warn.clone(), ..a }).collect()
}

/// `began` is field 22 of /proc/PID/stat. `mine`: it carries the connection of whoever is looking.
pub(crate) fn of_process(id: &str, began: &str, mine: bool, owner: &str) -> Vec<Act> {
    let warn = if mine {
        "Tiến trình này đang giữ chính kết nối SSH của bạn. Dừng nó là bạn bị văng ra.".into()
    } else if !owner.is_empty() {
        format!("Tiến trình này thuộc {owner}. Dừng cả {owner} thì gọn hơn, vì nó có thể bị bật lại ngay.")
    } else {
        String::new()
    };
    let level = if mine { 2 } else { 1 };
    ["TERM", "KILL", "HUP"]
        .into_iter()
        .filter_map(|verb| act(id, 0, verb, level))
        .map(|a| Act {
            guard: began.into(),
            warn: if a.verb == "HUP" {
                "Phần lớn service nạp lại cấu hình khi nhận HUP, còn chương trình thường thì dừng luôn.".into()
            } else {
                warn.clone()
            },
            ..a
        })
        .collect()
}

/// The test that has to succeed first.
fn before(id: &str, verb: &str) -> Option<&'static Check> {
    let unit = id.strip_prefix("svc:")?;
    check_of(unit.trim_end_matches(".service")).filter(|_| matches!(verb, "start" | "restart" | "reload"))
}

/// The script for one press of a button. `command` has to be what was shown, and that has to be one this file writes.
pub fn plan(id: &str, verb: &str, command: &str, guard: &str, nonce: &str) -> Result<Vec<u8>, String> {
    let manager = commands(id, verb).iter().position(|c| c == command).ok_or_else(|| format!("không làm được '{verb}' với '{id}'"))?;
    let (kind, name) = id.split_once(':').unwrap_or((id, ""));
    if kind == "pid" && (guard.is_empty() || !guard.bytes().all(|b| b.is_ascii_digit())) {
        return Err("thiếu lúc bắt đầu của tiến trình".into());
    }
    let manager = if kind == "ctr" { ["docker", "podman"][manager].to_string() } else { manager.to_string() };
    let check = before(id, verb)
        .map(|c| format!("  if {}; then b check; $L {} </dev/null 2>&1; C=$?; e check $C; [ $C = 0 ] || return 0; fi\n", c.possible(), c.command))
        .unwrap_or_default();
    // Nothing runs before the last line has arrived: a line cut short could mean something else.
    // What gets started may stay for years, and must not hold on to the third way out, or this visit would wait for it to end.
    let work = format!(
        "main() {{\n  if [ \"$K\" = pid ] && [ -z \"$(now)\" ]; then b gone; e gone 0; return 0; fi\n{check}  b run; {command} </dev/null 2>&1 3>&-; e run $?\n  after\n}}\nmain\n"
    );
    Ok(script(&[("N", nonce), ("K", kind), ("A", name), ("M", &manager), ("G", guard)], &[include_str!("act.sh"), &work]))
}

pub(crate) fn denied(said: &str) -> bool {
    let l = said.to_ascii_lowercase();
    ["authentication required", "access denied", "permission denied", "operation not permitted", "must be root", "superuser", "not permitted"]
        .iter()
        .any(|w| l.contains(w))
}

/// Reads the answer to [`plan`].
pub fn read(id: &str, verb: &str, nonce: &str, out: &[u8]) -> Done {
    let s = Secs::new(&decode(out), nonce);
    let (kind, name) = id.split_once(':').unwrap_or((id, ""));
    let name = name.trim_end_matches(".service");
    let said = |n: &str| crate::redact::text(s.get(n).trim()).0;
    let no = |text: String, said: String| Done { ok: false, denied: denied(&said), text, said };
    if s.code("gone").is_some() {
        return no(format!("PID {name} không còn là tiến trình bạn thấy lúc nãy, nên không gửi gì cả."), String::new());
    }
    if s.code("check").is_some_and(|c| c != 0) {
        return no(format!("Cấu hình của {name} đang sai nên đã dừng lại. Service chưa bị đụng tới."), said("check"));
    }
    let Some(code) = s.code("run") else {
        return no("Mất liên lạc trước khi server báo kết quả. Quét lại để biết nó ra sao.".into(), said("run"));
    };
    if code != 0 {
        let (run, log) = (said("run"), said("log"));
        let text = if denied(&run) {
            "Tài khoản này không được phép làm việc đó.".into()
        } else {
            format!("Không làm được, lệnh báo lỗi {code}.")
        };
        return no(text, [run, log].iter().filter(|x| !x.is_empty()).cloned().collect::<Vec<_>>().join("\n\n"));
    }
    let after = s.get("after").trim();
    let g: HashMap<&str, &str> = after.lines().filter_map(|l| l.split_once('=')).collect();
    let g = |k: &str| g.get(k).copied().unwrap_or("");
    let skipped = before(id, verb).filter(|_| s.code("check").is_none());
    let yes = |text: String| Done {
        ok: true,
        text: match skipped {
            Some(c) => format!("{text} Server không có lệnh {} nên chưa kiểm tra cấu hình trước.", c.command),
            None => text,
        },
        said: said("run"),
        denied: false,
    };
    match (kind, verb) {
        ("svc", "start" | "restart" | "reload") => {
            // OpenRC answers in a sentence, systemd in properties.
            let state = if g("ActiveState").is_empty() {
                if after.contains("started") {
                    "active"
                } else {
                    "failed"
                }
            } else {
                g("ActiveState")
            };
            // Started by hand it begins to count from zero again.
            let again = verb != "reload" && g("NRestarts").parse::<u32>().is_ok_and(|n| n > 0);
            match state {
                _ if again || g("SubState") == "auto-restart" => no(format!("{name} vừa lên đã chết, đang được bật lại liên tục."), said("log")),
                "active" | "reloading" => yes(format!("{name} đang chạy.")),
                "activating" => yes(format!("{name} đang khởi động.")),
                "inactive" if g("Result") == "success" => yes(format!("{name} đã chạy xong, không có lỗi.")),
                _ => no(format!("{name} không chạy lên được."), said("log")),
            }
        }
        ("svc", "stop") if matches!(g("ActiveState"), "active" | "deactivating" | "reloading") => {
            no(format!("{name} vẫn chưa dừng hẳn."), said("log"))
        }
        ("svc", "stop") => yes(format!("{name} đã dừng.")),
        ("svc", "enable") => yes(format!("Từ giờ {name} tự chạy khi bật máy.")),
        ("svc", "disable") => yes(format!("{name} không còn tự chạy khi bật máy. Lúc này nó vẫn như cũ.")),
        ("svc", "daemon-reload") => yes("systemd đã đọc lại các file unit. Khởi động lại service để dùng bản mới.".into()),
        ("svc", _) => yes("Đã xóa dấu lỗi.".into()),
        ("ctr", _) => {
            let (status, exit) = after.split_once(' ').unwrap_or((after, ""));
            let want = match verb {
                "stop" | "kill" => ["exited", "stopped"],
                "pause" => ["paused", "paused"],
                _ => ["running", "running"],
            };
            match status {
                s if want.contains(&s) => yes(format!(
                    "{name} {}.",
                    match verb {
                        "stop" | "kill" => "đã dừng",
                        "pause" => "đang tạm đứng hình",
                        _ => "đang chạy",
                    }
                )),
                s => no(
                    format!(
                        "{name} đang ở trạng thái {s}{}.",
                        if exit.is_empty() || exit == "0" { String::new() } else { format!(", mã thoát {exit}") }
                    ),
                    said("run"),
                ),
            }
        }
        _ if verb == "HUP" => yes(format!("Đã gửi HUP tới PID {name}.")),
        _ if after.is_empty() => yes(format!("PID {name} đã dừng.")),
        _ => no(format!("Đã gửi tín hiệu nhưng PID {name} vẫn còn sau 2 giây. Có thể nó đang dọn dẹp, hoặc cần Buộc dừng."), String::new()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_known_commands_can_be_sent() {
        let ok = |id, verb, command: &str| plan(id, verb, command, "77", "n").is_ok();
        assert!(
            ok("svc:nginx.service", "restart", "systemctl restart nginx.service") && ok("svc:nginx.service", "restart", "rc-service nginx restart")
        );
        assert!(ok("ctr:shop-api", "stop", "podman stop shop-api") && ok("pid:812", "KILL", "kill -KILL 812"));
        assert!(ok(r"svc:getty@tty1\x2d.service", "stop", r"systemctl stop 'getty@tty1\x2d.service'"));
        for (id, verb, command) in [
            ("svc:nginx.service", "restart", "systemctl restart nginx.service; reboot"),
            ("svc:nginx.service", "mask", "systemctl mask nginx.service"),
            ("svc:a;b.service", "stop", "systemctl stop 'a;b.service'"),
            ("svc:--now", "stop", "systemctl stop --now"),
            ("ctr:x y", "stop", "docker stop x y"),
            ("ctr:x", "rm", "docker rm x"),
            ("pid:1", "KILL", "kill -KILL 1"),
            ("pid:-1", "KILL", "kill -KILL -1"),
            ("pid:812", "KILL", "kill -KILL 813"),
            ("file:/etc/passwd", "stop", ""),
        ] {
            assert!(!ok(id, verb, command), "{id} {verb} {command}");
        }
        assert!(plan("pid:812", "KILL", "kill -KILL 812", "", "n").is_err() && plan("pid:812", "KILL", "kill -KILL 812", "$(x)", "n").is_err());
    }

    #[test]
    fn a_service_offers_what_fits_its_state() {
        let of = |id: &str, props: &[(&'static str, &'static str)]| {
            let m: HashMap<_, _> = props.iter().copied().collect();
            of_service(id, |k| m.get(k).copied().unwrap_or(""))
        };
        let verbs = |v: &[Act]| v.iter().map(|a| a.verb).collect::<Vec<_>>().join(" ");
        let up = of(
            "svc:nginx.service",
            &[("ActiveState", "active"), ("CanReload", "yes"), ("UnitFileState", "enabled"), ("RequiredBy", "php.service multi-user.target")],
        );
        assert_eq!(verbs(&up), "restart reload stop disable");
        assert!(up[0].check == "nginx -t" && up[2].warn == "Dừng theo nó: php.service." && up[2].danger == 1);
        assert_eq!(verbs(&of("svc:backup.service", &[("ActiveState", "failed"), ("UnitFileState", "static")])), "start reset-failed");
        assert_eq!(verbs(&of("svc:x.service", &[("ActiveState", "inactive"), ("UnitFileState", "masked")])), "");
        let ssh = of("svc:sshd.service", &[("ActiveState", "active"), ("Init", "openrc"), ("UnitFileState", "enabled")]);
        assert!(
            ssh.iter().all(|a| a.danger == 2 && !a.warn.is_empty())
                && ssh[0].command == "rc-service sshd restart"
                && ssh[2].command == "rc-update del sshd"
        );
        assert_eq!(verbs(&of("svc:auditd.service", &[("ActiveState", "active"), ("RefuseManualStop", "yes"), ("CanReload", "no")])), "");
    }

    #[test]
    fn the_answer_becomes_a_sentence() {
        let say = |id, verb, body: &str| read(id, verb, "n", body.replace('~', "\n@@n ").as_bytes());
        let d = say("svc:web.service", "restart", "~run\n~end run 0\n~after\nActiveState=active\nSubState=running\n~end after 0\n");
        assert!(d.ok && d.text == "web đang chạy.");
        let d = say(
            "svc:web.service",
            "restart",
            "~run\n~end run 0\n~after\nActiveState=activating\nSubState=auto-restart\n~end after 0\n~log\npassword=abc1234 sai\n~end log 0\n",
        );
        assert!(!d.ok && d.text.contains("vừa lên đã chết") && d.said == "password=*** sai", "{d:?}");
        let d = say("svc:nginx.service", "reload", "~check\nnginx: [emerg] unknown directive\n~end check 1\n");
        assert!(!d.ok && d.text.contains("chưa bị đụng tới") && d.said.contains("emerg"));
        let d = say("svc:web.service", "stop", "~run\nFailed to stop web.service: Interactive authentication required.\n~end run 1\n");
        assert!(!d.ok && d.denied);
        let d = say("svc:web.service", "stop", "~run\n");
        assert!(!d.ok && d.text.contains("Mất liên lạc"));
        assert!(say("pid:9", "TERM", "~gone\n~end gone 0\n").text.contains("không còn là tiến trình"));
        assert!(
            say("pid:9", "TERM", "~run\n~end run 0\n~after\n~end after 0\n").ok
                && !say("pid:9", "TERM", "~run\n~end run 0\n~after\nthere\n~end after 0\n").ok
        );
        assert!(
            say("ctr:a", "stop", "~run\na\n~end run 0\n~after\nexited 0\n~end after 0\n").ok
                && !say("ctr:a", "start", "~run\na\n~end run 0\n~after\nexited 1\n~end after 0\n").ok
        );
    }
}
