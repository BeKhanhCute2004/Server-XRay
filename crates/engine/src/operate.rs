//! Everything that changes a server passes one gate and leaves a line in the journal.
//! The gate is closed when a server is opened, and closes by itself when nothing has gone through it for a while.

use crate::work::nonce;
use crate::{explain, fail, now, Engine, Session};
use anyhow::Result;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use xray_core::act::{self, Done};
use xray_core::edit::{self, Open, Saved, Want};
use xray_core::win;

/// A window somebody forgot must not stay armed.
const QUIET: Duration = Duration::from_secs(30 * 60);
/// `systemctl stop` alone may wait a minute and a half for a service that will not end.
const LONG: Duration = Duration::from_secs(150);

#[derive(Default)]
pub struct Gate(Mutex<Option<Instant>>);
impl Gate {
    /// `busy`: a terminal is open, and whoever sits in front of it may well be reading for an hour.
    pub fn open(&self, busy: bool) -> bool {
        let mut at = self.0.lock().unwrap();
        if !busy && at.is_some_and(|t| t.elapsed() > QUIET) {
            *at = None;
        }
        at.is_some()
    }
    pub fn set(&self, on: bool) {
        *self.0.lock().unwrap() = on.then(Instant::now);
    }
}

/// A file somebody is editing. Only here, in memory: it may well hold secrets.
#[derive(Clone)]
pub struct Held {
    text: String,
    sum: String,
}
#[derive(Default)]
pub struct Files {
    /// As it was opened
    open: Mutex<HashMap<String, Held>>,
    /// What was in it before the last change, with the checksum it has now
    past: Mutex<HashMap<String, Held>>,
}

/// The work never reached the server, so it can safely be asked for again.
fn unsent(e: &anyhow::Error) -> bool {
    matches!(explain(e).code, "login" | "busy")
}

/// How many lines came and went.
fn weigh(old: &str, new: &str) -> (usize, usize) {
    let mut n: HashMap<&str, i64> = HashMap::new();
    new.lines().for_each(|l| *n.entry(l).or_default() += 1);
    old.lines().for_each(|l| *n.entry(l).or_default() -= 1);
    (n.values().filter(|v| **v > 0).sum::<i64>() as usize, n.values().filter(|v| **v < 0).sum::<i64>().unsigned_abs() as usize)
}

impl Session {
    pub fn operating(&self) -> bool {
        self.gate.open(self.shells.count() > 0)
    }
    /// Every change asks here first.
    pub fn changing(&self) -> Result<()> {
        if !self.operating() {
            return Err(fail("read_only", "Đang ở chế độ Chỉ xem nên không có gì trên server bị đổi. Bật Thao tác rồi làm lại."));
        }
        self.gate.set(true);
        Ok(())
    }
    /// What has to be typed before anything can be changed on a server that matters.
    pub fn word(&self) -> String {
        let last = self.last.lock().unwrap();
        last.as_ref().map(|l| l.snap.host.hostname.clone()).filter(|h| !h.is_empty()).unwrap_or_else(|| self.conn.server().alias.clone())
    }
    /// The way it stands in the server's own log.
    fn shown(&self, command: &str) -> String {
        format!("{}{command}", if self.conn.by_sudo() { "sudo " } else { "" })
    }
    /// Runs a script that changes something: once, and never at a lower priority than what it may start.
    async fn change(&self, script: &[u8]) -> Result<Vec<u8>> {
        let (command, stdin) = self.conn.scripted(script, false);
        let o = self.conn.exec(&command, &stdin, LONG).await?;
        if o.out.is_empty() && !o.err.trim().is_empty() {
            return Err(fail("refused", format!("Server không chạy lệnh này: {}", o.err.trim())));
        }
        Ok(o.out)
    }
}

impl Engine {
    // Work that is done is done, even when this computer has no room left to write it down: hence no errors here.
    pub(crate) fn journal(&self, s: &Session, what: &str, command: &str, ok: bool, result: &str) {
        let _ = self.store.note(&s.target, s.conn.user(), what, command, ok, result);
    }
    /// A line for work that is about to start, so that it is there even when this computer dies half way.
    pub(crate) fn begins(&self, s: &Session, what: &str, command: &str) -> Option<i64> {
        self.store.note(&s.target, s.conn.user(), what, command, false, "Chưa biết kết quả: app đã đóng trước khi server trả lời.").ok()
    }
    pub(crate) fn ended(&self, line: Option<i64>, end: Option<(bool, &str)>) {
        let _ = line.map(|id| self.store.noted(id, end));
    }

    pub(crate) fn operate(&self, s: &Session, on: bool, name: Option<&str>) -> Result<()> {
        if on == s.operating() {
            return Ok(());
        }
        if on && s.production && name.map(str::trim) != Some(&s.word()) {
            return Err(fail("need_name", format!("Đây là server production. Gõ đúng tên {} để bật Thao tác.", s.word())));
        }
        if !on {
            s.shells.close_all();
            self.halt(&s.id, |m| !m.down);
        }
        s.gate.set(on);
        self.journal(s, if on { "Bật chế độ Thao tác" } else { "Về chế độ Chỉ xem" }, "", true, "");
        Ok(())
    }

    /// Presses one button of a place.
    pub(crate) async fn act(&self, s: &Session, id: &str, verb: &str, command: &str, guard: &str) -> Result<Done> {
        s.changing()?;
        let n = nonce();
        let windows = s.conn.windows();
        let script = if windows { win::act::plan(id, verb, command, guard, &n) } else { act::plan(id, verb, command, guard, &n) };
        let script = script.map_err(|e| fail("bad_request", e))?;
        let name = id.split_once(':').map_or(id, |x| x.1).trim_end_matches(".service");
        let label = if windows { win::act::label(id, verb) } else { act::label(id, verb) };
        let line = self.begins(s, &format!("{label} {name}"), &s.shown(command));
        let done = match s.change(&script).await {
            Ok(out) if windows => win::act::read(id, verb, &n, &out),
            Ok(out) => act::read(id, verb, &n, &out),
            Err(e) if unsent(&e) => {
                self.ended(line, None);
                return Err(e);
            }
            Err(e) => Done { text: explain(&e).text, ..Default::default() },
        };
        let result = format!("{}\n{}", done.text, if done.ok { "" } else { &done.said });
        self.ended(line, Some((done.ok, result.trim())));
        Ok(done)
    }

    pub(crate) async fn file_open(&self, s: &Session, path: &str) -> Result<Open> {
        let n = nonce();
        let windows = s.conn.windows();
        let script = if windows { win::edit::open(path, &n) } else { edit::open(path, &n) }.map_err(|e| fail("bad_request", e))?;
        let out = s.conn.run(&script, Duration::from_secs(40), false, |o| xray_core::look::whole(o, &n)).await?.out;
        let o = if windows { win::edit::opened(path, &n, &out) } else { edit::opened(path, &n, &out) };
        let o = o.map_err(|e| fail("refused", format!("Chưa mở được file này: {e}.")))?;
        s.files.open.lock().unwrap().insert(path.into(), Held { text: o.text.clone(), sum: o.sum.clone() });
        Ok(o)
    }

    /// `copy`: leave a copy of the old contents next to the file.
    pub(crate) async fn file_save(&self, s: &Session, path: &str, sum: &str, text: &str, keep: bool, copy: bool) -> Result<Saved> {
        s.changing()?;
        let old = s.files.open.lock().unwrap().get(path).filter(|h| h.sum == sum).cloned();
        let old = old.ok_or_else(|| fail("gone", "Bản đang sửa không còn khớp với bản đã mở. Mở lại file rồi sửa tiếp."))?;
        let zone = s.last.lock().unwrap().as_ref().and_then(|l| l.snap.host.tz.parse::<i64>().ok()).unwrap_or(0);
        let day: String =
            xray_core::look::stamp(now() as i64, (zone / 100 * 60 + zone % 100) * 60).chars().filter(char::is_ascii_digit).take(14).collect();
        let copy = if copy { format!("{path}.bak-{day}") } else { String::new() };
        let (more, less) = weigh(&old.text, text);
        let w = Want { path, sum, text, keep, copy: &copy };
        let r = self.write(s, "Sửa file", &old.text, &w, &format!("thêm {more} dòng, bớt {less} dòng")).await?;
        // Also when it went wrong half way: then the old contents are needed more than ever.
        if !r.sum.is_empty() && r.sum != sum {
            let is = Held { text: if r.ok { text.into() } else { String::new() }, sum: r.sum.clone() };
            s.files.open.lock().unwrap().insert(path.into(), is);
            s.files.past.lock().unwrap().insert(path.into(), Held { sum: r.sum.clone(), ..old });
        }
        Ok(r)
    }

    /// Puts back what was there before the last change, unless somebody has been there since.
    pub(crate) async fn file_undo(&self, s: &Session, path: &str) -> Result<Saved> {
        s.changing()?;
        let past = s.files.past.lock().unwrap().get(path).cloned();
        let past = past.ok_or_else(|| fail("missing", "Không còn giữ nội dung cũ của file này."))?;
        let w = Want { path, sum: &past.sum, text: &past.text, keep: true, copy: "" };
        let mut r = self.write(s, "Hoàn tác sửa file", "", &w, "").await?;
        if r.ok {
            r.text = "Đã trả lại nội dung như trước khi sửa.".into();
            s.files.past.lock().unwrap().remove(path);
            s.files.open.lock().unwrap().insert(path.into(), Held { sum: r.sum.clone(), ..past });
        } else if !r.sum.is_empty() {
            s.files.past.lock().unwrap().insert(path.into(), Held { sum: r.sum.clone(), ..past });
        }
        Ok(r)
    }

    async fn write(&self, s: &Session, what: &str, old: &str, w: &Want<'_>, size: &str) -> Result<Saved> {
        let n = nonce();
        let windows = s.conn.windows();
        let script = match if windows { win::edit::save(w, old, &n) } else { edit::save(w, old, &n) } {
            Ok(x) => x,
            Err(e) => return Ok(Saved { text: format!("{}.", e.trim_end_matches('.')), sum: w.sum.into(), checked: true, ..Default::default() }),
        };
        let line = self.begins(s, what, w.path);
        let r = match s.change(&script).await {
            Ok(out) if windows => win::edit::saved(w, &n, &out),
            Ok(out) => edit::saved(w, &n, &out),
            Err(e) if unsent(&e) => {
                self.ended(line, None);
                return Err(e);
            }
            Err(e) => Saved { text: explain(&e).text, ..Default::default() },
        };
        let copy = if r.copy.is_empty() { String::new() } else { format!("bản cũ ở {}", r.copy) };
        let result: Vec<&str> = [size, &r.text, if r.ok { "" } else { &r.said }, &copy].into_iter().filter(|x| !x.is_empty()).collect();
        self.ended(line, Some((r.ok, &result.join("\n"))));
        Ok(r)
    }
}

/// Lets work go on to its end, also when the page that asked for it is closed meanwhile.
pub(crate) async fn finish<T: Send + 'static>(work: impl std::future::Future<Output = Result<T>> + Send + 'static) -> Result<T> {
    tokio::spawn(crate::caught(work)).await?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_lines() {
        assert_eq!(weigh("a\nb\nb\nc", "a\nb\nd\ne"), (2, 2));
        assert_eq!(weigh("", "x\n"), (1, 0));
    }
    #[test]
    fn the_gate_closes_by_itself() {
        let g = Gate::default();
        assert!(!g.open(false));
        g.set(true);
        assert!(g.open(false));
        if let Some(past) = Instant::now().checked_sub(QUIET + Duration::from_secs(1)) {
            *g.0.lock().unwrap() = Some(past);
            assert!(g.open(true) && !g.open(false) && !g.open(true));
        }
    }
}
