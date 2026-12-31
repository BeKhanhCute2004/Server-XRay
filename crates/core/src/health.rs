use crate::model::*;
use crate::parse::SILENT;
use std::collections::BTreeMap;

/// Databases and control ports that should rarely face every address.
const SENSITIVE_PORTS: [(&str, &str); 7] = [
    ("3306", "MySQL"),
    ("5432", "PostgreSQL"),
    ("6379", "Redis"),
    ("27017", "MongoDB"),
    ("9200", "Elasticsearch"),
    ("11211", "Memcached"),
    ("2375", "Docker API"),
];

/// Whether nobody wants this port to be open to the world
pub(crate) fn risky(port: &str) -> bool {
    SENSITIVE_PORTS.iter().any(|x| x.0 == port)
}

/// A container that keeps restarting looks healthy for a few seconds each time, so its state alone does not tell.
pub(crate) fn looping(n: &Node) -> bool {
    let d = |k: &str| n.detail.get(k).map(String::as_str).unwrap_or("");
    // Kubernetes waits up to five minutes before it tries again.
    let few = |x: &str| x.strip_suffix(" minutes").and_then(|n| n.parse().ok()).is_some_and(|n: u32| n < 10) || x == "1 minute";
    let fresh = d("status").strip_prefix("Up ").is_some_and(|x| x.contains("second") || x.contains("Less than") || !d("pod").is_empty() && few(x));
    d("state") == "restarting" || d("state") == "running" && fresh && d("restarts").parse::<u32>().is_ok_and(|r| r >= 5)
}

pub fn score(host: &Host, nodes: &mut BTreeMap<String, Node>, groups: &BTreeMap<String, GroupStatus>, log: &str, mut out: Vec<Finding>) -> Health {
    use Severity::*;
    let mut add = |severity, penalty, title: String, node: Option<&str>| out.push(Finding { severity, penalty, title, node: node.map(Into::into) });

    if host.mem_total_kb > 0 {
        let free = host.mem_available_kb as f64 / host.mem_total_kb as f64 * 100.0;
        if free < 5.0 {
            add(Crit, 20, format!("RAM chỉ còn trống {free:.0}%"), None);
        } else if free < 10.0 {
            add(Warn, 10, format!("RAM chỉ còn trống {free:.0}%"), None);
        }
    }
    if host.cores > 0 {
        let r = host.load1 / host.cores as f64;
        if r > 2.0 {
            add(Crit, 15, format!("Tải {:.1} trên {} nhân CPU, quá sức máy", host.load1, host.cores), None);
        } else if r > 1.0 {
            add(Warn, 5, format!("Tải {:.1} trên {} nhân CPU, hơi cao", host.load1, host.cores), None);
        }
    }

    for n in nodes.values() {
        let d = |k: &str| n.detail.get(k).map(String::as_str).unwrap_or("");
        let p = |k: &str| d(k).trim_end_matches('%').parse::<u32>().unwrap_or(0);
        match n.kind {
            Kind::Mount if !d("problem").is_empty() => {
                let from = if d("server").is_empty() { String::new() } else { format!(" (máy {})", d("server")) };
                if d("problem") == SILENT {
                    add(Crit, 25, format!("Ổ mạng {} không trả lời{from}, chương trình đụng vào sẽ bị treo", n.label), Some(&n.id));
                } else {
                    add(Crit, 20, format!("Ổ mạng {} báo lỗi{from}: {}", n.label, d("problem")), Some(&n.id));
                }
            }
            Kind::Mount if d("read_only") == "locked" => {
                add(Crit, 25, format!("Ổ đĩa {} đã bị khóa ghi, thường là do lỗi ổ đĩa", n.label), Some(&n.id));
            }
            // One that is read-only on purpose is an image made to measure: full is how it should be.
            Kind::Mount if d("read_only").is_empty() => {
                let what = if n.detail.contains_key("server") { "Ổ mạng" } else { "Ổ đĩa" };
                match p("used") {
                    x if x >= 90 => add(Crit, 20, format!("{what} {} đã dùng {x}%", n.label), Some(&n.id)),
                    x if x >= 80 => add(Warn, 8, format!("{what} {} đã dùng {x}%", n.label), Some(&n.id)),
                    _ => {}
                }
                if p("inodes_used") >= 90 {
                    add(Crit, 15, format!("{what} {} sắp hết inode ({}%)", n.label, p("inodes_used")), Some(&n.id));
                }
            }
            Kind::Service if d("state") == "failed" => {
                let why = if d("reason").is_empty() { "bị lỗi (failed)".into() } else { format!("không chạy được: {}", d("reason")) };
                add(Crit, 10, format!("Service {} {why}", n.label), Some(&n.id));
            }
            Kind::Container => {
                let r = p("restarts");
                let name = if d("namespace").is_empty() { n.label.clone() } else { format!("{} ({})", n.label, d("namespace")) };
                let why = if d("reason") == "OOMKilled" { ", lần cuối bị giết vì vượt giới hạn RAM" } else { "" };
                if d("state") == "waiting" {
                    add(Warn, 8, format!("Pod {name} được giao cho máy này nhưng chưa chạy được container nào"), Some(&n.id));
                } else if looping(n) {
                    add(Crit, 15, format!("Container {name} khởi động lại liên tục ({r} lần){why}"), Some(&n.id));
                } else if d("status").contains("(unhealthy)") {
                    add(Warn, 8, format!("Container {name} báo unhealthy"), Some(&n.id));
                } else if d("state") == "exited" && !d("status").starts_with("Exited (0)") {
                    add(Warn, 3, format!("Container {name} đã dừng vì lỗi"), Some(&n.id));
                } else if r >= 5 {
                    add(Warn, 5, format!("Container {name} từng khởi động lại {r} lần"), Some(&n.id));
                }
            }
            // "guarded": it listens on every address, but the firewall lets nobody come that far.
            Kind::Port if n.id.starts_with("port:tcp:public:") && d("guarded").is_empty() => {
                let port = n.id.rsplit(':').next().unwrap_or("");
                if let Some((_, name)) = SENSITIVE_PORTS.iter().find(|x| x.0 == port) {
                    let wall = if d("firewall").is_empty() { String::new() } else { format!(", {}", d("firewall")) };
                    add(Warn, 8, format!("{name} (port {port}) mở ra mọi địa chỉ{wall}"), Some(&n.id));
                }
            }
            _ => {}
        }
    }

    let oom = log.lines().filter(|l| l.contains("Out of memory: Killed") || l.contains("oom-kill:")).count();
    if oom > 0 {
        add(Crit, 15, "Có tiến trình bị kill vì hết RAM (OOM) trong 24 giờ qua".into(), None);
    }
    if log.contains("I/O error") {
        add(Crit, 20, "Log có lỗi đọc ghi ổ đĩa (I/O error) trong 24 giờ qua".into(), None);
    }

    out.sort_by(|a, b| b.severity.cmp(&a.severity).then(b.penalty.cmp(&a.penalty)).then(a.title.cmp(&b.title)));
    for f in &out {
        if let Some(n) = f.node.as_ref().and_then(|id| nodes.get_mut(id)) {
            n.severity = n.severity.max(f.severity);
        }
    }
    let lost: u32 = out.iter().map(|f| f.penalty).sum();
    Health {
        score: 100u32.saturating_sub(lost),
        findings: out,
        not_assessed: groups.iter().filter(|(_, s)| **s != GroupStatus::Ok).map(|(k, _)| k.clone()).collect(),
    }
}

#[cfg(test)]
mod tests {
    /// Which ports these are is written down twice: here, and in the script that asks Windows about its firewall.
    #[test]
    fn windows_is_asked_about_the_same_ports() {
        let line = include_str!("win/scan.ps1").lines().find(|l| l.starts_with("$risky = ")).unwrap();
        let said: Vec<&str> = line.split(';').next().unwrap().split('\'').skip(1).step_by(2).collect();
        assert_eq!(said, super::SENSITIVE_PORTS.map(|x| x.0));
    }
}
