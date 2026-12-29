//! `xray diff`: what changed on a server, as text for a terminal or as JSON.

use anyhow::{anyhow, Context, Result};
use std::fmt::Write;
use std::io::Read;
use std::path::Path;
use xray_core::diff::{span, Diff, How};
use xray_core::{Severity, Snapshot};

/// Reads the output of `xray scan`, a file of `xray record`, or one saved from the page.
pub fn read(p: &Path) -> Result<Snapshot> {
    let mut b = std::fs::read(p).with_context(|| format!("không đọc được {}", p.display()))?;
    if b.starts_with(&[0x1f, 0x8b]) {
        let mut v = Vec::new();
        flate2::read::GzDecoder::new(&b[..]).take(512 * 1024 * 1024).read_to_end(&mut v)?;
        b = v;
    }
    let bad = || anyhow!("{} không phải kết quả của xray scan hay xray record", p.display());
    // The ">" of PowerShell writes UTF-16.
    let mut v: serde_json::Value = serde_json::from_str(&xray_engine::sshconf::decode(&b)).map_err(|_| bad())?;
    if v.get("snapshot").is_some() {
        v = v["snapshot"].take();
    }
    serde_json::from_value(v).map_err(|_| bad())
}

/// Seconds east of UTC from "+0700"
fn zone(tz: &str) -> i64 {
    let n = |a, b| tz.get(a..b).and_then(|x| x.parse::<i64>().ok()).unwrap_or(0);
    (n(1, 3) * 3600 + n(3, 5) * 60) * if tz.starts_with('-') { -1 } else { 1 }
}

pub fn show(a: &Snapshot, b: &Snapshot, json: bool) -> Result<String> {
    let d = xray_core::diff::diff(a, b);
    Ok(if json { serde_json::to_string_pretty(&d)? + "\n" } else { text(&d, if a.taken_at <= b.taken_at { b } else { a }) })
}

fn text(d: &Diff, b: &Snapshot) -> String {
    let at = |t: i64| xray_core::look::stamp(t, zone(&b.host.tz))[..16].replace('T', " ");
    let mut o = String::new();
    let _ = writeln!(o, "{}: {} so với {}, cách nhau {}", b.host.hostname, at(d.to as i64), at(d.from as i64), span(d.to - d.from));
    let moved: Vec<String> = d.meters.iter().filter(|m| m.before != m.after).map(|m| format!("{} {} → {}", m.label, m.before, m.after)).collect();
    if !moved.is_empty() {
        let _ = writeln!(o, "{}", moved.join(", "));
    }
    for n in &d.notes {
        let _ = writeln!(o, "Lưu ý: {n}");
    }
    o.push('\n');
    if d.changes.is_empty() {
        o += "Không thấy gì thay đổi.\n";
    }
    for c in &d.changes {
        let mark = match c.severity {
            Severity::Crit => "!!",
            Severity::Warn => " !",
            _ => "  ",
        };
        let sign = match c.how {
            How::Added => '+',
            How::Removed => '-',
            How::Changed => '~',
        };
        let when = c.at.map(|t| format!("  ({})", at(t))).unwrap_or_default();
        let said = [&c.before, &c.after].into_iter().filter(|x| !x.is_empty()).map(String::as_str).collect::<Vec<_>>().join(" → ");
        let _ = writeln!(o, "{mark} {sign} {}{}{said}{when}", c.title, if said.is_empty() { "" } else { ": " });
    }
    o
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_like_a_report() {
        let a = xray_core::parse(include_str!("../../core/tests/scan.txt"), 1_798_540_000);
        let mut b = a.clone();
        b.taken_at += 7200;
        b.host.uptime_s = 300;
        b.host.now = b.taken_at as i64;
        b.host.tz = "+0700".into();
        let t = text(&xray_core::diff::diff(&a, &b), &b);
        assert!(t.starts_with(&format!("{}: 2026-12-29 ", b.host.hostname)) && t.contains("cách nhau 2 giờ"), "{t}");
        assert!(t.contains(" ! ~ Máy đã khởi động lại: chạy được 5 phút  (20"), "{t}");
        assert_eq!((zone("+0700"), zone("-0330"), zone("")), (25200, -12600, 0));
    }
}
