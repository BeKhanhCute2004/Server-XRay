//! Files on their way from a server to this computer, or the other way. One at a time each way for a server; the others wait.
//! The page only asks how far they are, so it may be reloaded without a download breaking off.

use crate::conn::Writer;
use crate::work::nonce;
use crate::{caught, explain, fail, Engine, Session};
use anyhow::Result;
use russh::{ChannelMsg, ChannelReadHalf};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncWriteExt, BufWriter};
use tokio::sync::{mpsc, oneshot, watch};
use xray_core::carry::{self, Said, TAIL};
use xray_core::look::bytes;

/// Nothing has moved for this long, so something is stuck.
const STILL: Duration = Duration::from_secs(90);

#[derive(Clone, Copy, PartialEq, Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Step {
    Waits,
    Runs,
    Done,
    Failed,
    Stopped,
}
#[derive(Clone)]
struct State {
    step: Step,
    done: u64,
    size: Option<u64>,
    /// What there is to say about it, now or at the end
    text: String,
    /// Where it is on this computer
    file: Option<PathBuf>,
    since: Instant,
    took: Duration,
}
impl State {
    fn over(&self) -> bool {
        !matches!(self.step, Step::Waits | Step::Runs)
    }
}

pub struct Move {
    pub id: String,
    pub session: String,
    server: String,
    pub down: bool,
    path: String,
    state: watch::Sender<State>,
    stop: watch::Sender<bool>,
    /// Where the page puts the next part of a file for the server, and how much it has put there
    feed: Mutex<(Option<mpsc::Sender<Vec<u8>>>, u64)>,
}
impl Move {
    pub fn told(&self) -> Value {
        let s = self.state.borrow();
        let took = if s.step == Step::Runs { s.since.elapsed() } else { s.took };
        let name = s.file.as_deref().and_then(Path::file_name).map(|n| n.to_string_lossy().into_owned());
        json!({
            "id": self.id, "session": self.session, "server": self.server, "down": self.down, "path": self.path, "step": s.step,
            "done": s.done, "size": s.size, "text": s.text, "file": name, "ms": took.as_millis() as u64,
        })
    }
    pub fn halt(&self) {
        self.stop.send_replace(true);
    }
    async fn halted(&self) {
        let _ = self.stop.subscribe().wait_for(|x| *x).await;
    }
    fn starts(&self) {
        self.state.send_modify(|s| (s.step, s.since) = (Step::Runs, Instant::now()));
    }
    fn moved(&self, done: u64) {
        self.state.send_modify(|s| s.done = done);
    }
    /// The last word about it: whether it went well, and what to say.
    fn ends(&self, r: Result<(String, Option<PathBuf>)>) -> (bool, String) {
        self.feed.lock().unwrap().0 = None;
        self.state.send_modify(|s| {
            s.took = if s.step == Step::Runs { s.since.elapsed() } else { Duration::ZERO };
            match r {
                Ok((text, file)) => (s.step, s.text, s.file) = (Step::Done, text, file),
                Err(e) => {
                    let e = explain(&e);
                    (s.step, s.text) = (if e.code == "cancelled" { Step::Stopped } else { Step::Failed }, e.text)
                }
            }
        });
        let s = self.state.borrow();
        (s.step == Step::Done, s.text.clone())
    }
}

/// A file that is still growing. It carries another name until it is whole, and goes away when that never happens.
struct Part {
    file: Option<BufWriter<tokio::fs::File>>,
    path: PathBuf,
    size: u64,
    kept: bool,
}
fn disk(e: std::io::Error) -> anyhow::Error {
    fail("disk", format!("Không ghi được vào thư mục Downloads trên máy bạn: {e}"))
}
/// "a.txt", then "a (1).txt", then "a (2).txt"
fn free(folder: &Path, name: &str) -> PathBuf {
    let dot = [".tar.gz", ".tar"].iter().find(|e| name.ends_with(**e)).map(|e| name.len() - e.len());
    let (stem, end) = name.split_at(dot.or(name.rfind('.').filter(|i| *i > 0)).unwrap_or(name.len()));
    let taken = |p: &Path| p.symlink_metadata().is_ok();
    (0..)
        .map(|n| folder.join(if n == 0 { name.to_string() } else { format!("{stem} ({n}){end}") }))
        .find(|p| !taken(p) && !taken(&growing(p)))
        .expect("some number is free")
}
fn growing(p: &Path) -> PathBuf {
    let mut name = p.file_name().unwrap_or_default().to_os_string();
    name.push(".part");
    p.with_file_name(name)
}
impl Part {
    async fn new(folder: &Path, path: &str, kind: &str) -> Result<Part> {
        let end = match kind {
            "tgz" => ".tar.gz",
            "tar" => ".tar",
            "zip" => ".zip",
            _ => "",
        };
        tokio::fs::create_dir_all(folder).await.map_err(disk)?;
        let path = free(folder, &format!("{}{end}", carry::local_name(path)));
        let file = tokio::fs::File::options().write(true).create_new(true).open(growing(&path)).await.map_err(disk)?;
        Ok(Part { file: Some(BufWriter::with_capacity(1 << 20, file)), path, size: 0, kept: false })
    }
    async fn write(&mut self, b: &[u8]) -> Result<()> {
        self.size += b.len() as u64;
        self.file.as_mut().expect("still open").write_all(b).await.map_err(disk)
    }
    /// It is whole: gives it its name, and the time it was changed on the server.
    async fn keep(mut self, when: i64) -> Result<PathBuf> {
        let mut f = self.file.take().expect("still open");
        f.flush().await.map_err(disk)?;
        let f = f.into_inner().into_std().await;
        if when > 0 {
            let _ = f.set_modified(std::time::UNIX_EPOCH + Duration::from_secs(when as u64));
        }
        drop(f);
        std::fs::rename(growing(&self.path), &self.path).map_err(disk)?;
        self.kept = true;
        Ok(self.path.clone())
    }
}
impl Drop for Part {
    fn drop(&mut self) {
        self.file = None;
        if !self.kept {
            let _ = std::fs::remove_file(growing(&self.path));
        }
    }
}

/// Where a browser puts what it downloads.
fn folder() -> Result<PathBuf> {
    let set = std::env::var_os("XRAY_DOWNLOADS").map(PathBuf::from).filter(|p| p.is_absolute());
    let usual = || dirs::download_dir().or_else(|| dirs::home_dir().map(|h| h.join("Downloads")));
    set.or_else(usual).ok_or_else(|| fail("disk", "Không tìm thấy thư mục Downloads trên máy bạn."))
}

fn stuck() -> anyhow::Error {
    fail("timeout", format!("Hơn {} giây không có gì chạy qua nên đã dừng.", STILL.as_secs()))
}
/// What the server said on the side, on one line
fn aside(err: &str) -> String {
    let all: Vec<&str> = err.lines().map(str::trim).filter(|l| !l.is_empty() && !l.contains("Exiting with failure status")).collect();
    let more = if all.len() > 3 { format!(" và {} chỗ nữa", all.len() - 3) } else { String::new() };
    let few = all.iter().take(3).map(|l| l.chars().take(200).collect::<String>()).collect::<Vec<_>>().join("; ");
    xray_core::redact::text(&few).0 + &more
}

/// What came from the server
enum Heard {
    Out(Vec<u8>),
    Aside,
    End,
}
/// One piece of it. `err` collects what is said on the side.
async fn hear(read: &mut ChannelReadHalf, err: &mut String) -> Result<Heard> {
    loop {
        match read.wait().await {
            Some(ChannelMsg::Data { data }) => return Ok(Heard::Out(data.to_vec())),
            Some(ChannelMsg::ExtendedData { data, .. }) => {
                if err.len() < 64 * 1024 {
                    err.push_str(&String::from_utf8_lossy(&data));
                }
                return Ok(Heard::Aside);
            }
            Some(ChannelMsg::Failure) => return Err(fail("refused", "Server không cho tài khoản này chạy lệnh.")),
            Some(_) => {}
            None => return Ok(Heard::End),
        }
    }
}

/// Reads one file, or a folder as an archive, into the Downloads folder.
async fn bring(s: &Session, m: &Move, script: &[u8], n: &str, folder: &Path) -> Result<(String, Option<PathBuf>)> {
    let (command, stdin) = s.conn.scripted(script, false);
    let (mut read, w) = s.conn.pipe(&command).await?;
    w.script(&stdin, !s.conn.windows()).await?;
    let (mut raw, mut err, mut out) = (Vec::new(), String::new(), None);
    loop {
        match tokio::time::timeout(STILL, hear(&mut read, &mut err)).await.map_err(|_| stuck())?? {
            Heard::Out(b) => raw.extend_from_slice(&b),
            Heard::Aside => continue,
            Heard::End => break,
        }
        if out.is_none() {
            match carry::said(&raw, n) {
                Some((Said::Body { size, when, kind }, at)) => {
                    raw.drain(..at);
                    out = Some((Part::new(folder, &m.path, &kind).await?, size, when, kind));
                    m.state.send_modify(|x| x.size = size);
                }
                Some((Said::No(t), _)) => return Err(fail("refused", t)),
                _ => continue,
            }
        }
        // The last word of the script comes behind the bytes, so the end is held back until it is clear what it is.
        if let (Some((part, ..)), Some(k)) = (&mut out, raw.len().checked_sub(TAIL)) {
            part.write(&raw[..k]).await?;
            raw.drain(..k);
            m.moved(part.size);
        }
    }
    let Some((mut part, size, when, kind)) = out else {
        let why = aside(&err);
        return Err(if why.is_empty() {
            fail("network", "Mất kết nối giữa chừng.")
        } else {
            fail("refused", format!("Server báo: {why}"))
        });
    };
    let (at, code) = carry::ended(&raw, n).ok_or_else(|| {
        let (got, why) = (bytes(part.size as f64), aside(&err));
        fail("network", format!("Đứt giữa chừng, mới tải được {got}.{}", if why.is_empty() { String::new() } else { format!(" Server báo: {why}") }))
    })?;
    part.write(&raw[..at]).await?;
    m.moved(part.size);
    let (got, why) = (part.size, aside(&err));
    let whole = size.is_none_or(|s| s == got);
    if kind != "file" && got == 0 || kind == "file" && code != 0 && !whole {
        return Err(fail("refused", if why.is_empty() { "Server không đọc được chỗ này.".into() } else { format!("Server báo: {why}") }));
    }
    let text = if !whole {
        format!("File đang được ghi trên server: lúc bắt đầu {}, tải được {}.", bytes(size.unwrap_or(0) as f64), bytes(got as f64))
    } else if code != 0 {
        format!("Có chỗ không đọc được nên bị thiếu: {}.", if why.is_empty() { "server không nói rõ chỗ nào" } else { &why })
    } else {
        String::new()
    };
    let file = part.keep(when).await?;
    Ok((text, Some(file)))
}

/// What the server answers before any byte is sent
enum First {
    Go,
    There { size: u64, when: i64 },
}

/// Hands one file over. The bytes come from the page, through `parts`.
async fn hand(
    s: &Session,
    m: &Move,
    script: &[u8],
    n: &str,
    size: u64,
    mut parts: mpsc::Receiver<Vec<u8>>,
    first: oneshot::Sender<First>,
) -> Result<(String, Option<PathBuf>)> {
    let (command, stdin) = s.conn.scripted(script, false);
    let (mut read, w) = s.conn.pipe(&command).await?;
    w.script(&stdin, false).await?;
    let (last, go) = (Mutex::new(Instant::now()), tokio::sync::Notify::new());
    let mut err = String::new();
    let listen = async {
        let (mut raw, mut first) = (Vec::new(), Some(first));
        loop {
            match hear(&mut read, &mut err).await? {
                Heard::Out(b) => raw.extend_from_slice(&b),
                Heard::Aside => continue,
                Heard::End => return Ok(None),
            }
            *last.lock().unwrap() = Instant::now();
            while let Some((word, at)) = carry::said(&raw, n) {
                raw.drain(..at);
                match word {
                    Said::Ready => {
                        let _ = first.take().map(|f| f.send(First::Go));
                        go.notify_one();
                    }
                    Said::There { size, when } => {
                        let _ = first.take().map(|f| f.send(First::There { size, when }));
                        return Err(fail("cancelled", "Ở đó đã có file cùng tên."));
                    }
                    Said::Kept { size, more } => {
                        // It ends by itself now. Hanging up before would look like a break to the server.
                        let _ = tokio::time::timeout(Duration::from_secs(2), async {
                            while !matches!(hear(&mut read, &mut String::new()).await, Ok(Heard::End) | Err(_)) {}
                        })
                        .await;
                        return Ok(Some((size, more)));
                    }
                    Said::No(t) => return Err(fail("refused", t)),
                    Said::Body { .. } => {}
                }
            }
        }
    };
    let feed = async {
        go.notified().await;
        let mut sent = 0;
        while sent < size {
            let part = parts.recv().await.ok_or_else(|| fail("cancelled", "App ngừng gửi giữa chừng."))?;
            sent += send(&w, &part, |k| {
                *last.lock().unwrap() = Instant::now();
                m.moved(sent + k);
            })
            .await?;
        }
        if !s.conn.windows() {
            w.eof().await?;
        }
        std::future::pending::<Result<Option<(u64, String)>>>().await
    };
    let watch = async {
        while last.lock().unwrap().elapsed() < STILL {
            tokio::time::sleep(Duration::from_secs(3)).await;
        }
        Err(stuck())
    };
    let kept = tokio::select! { r = listen => r?, r = feed => r?, r = watch => r? };
    let Some((size, more)) = kept else {
        let why = aside(&err);
        return Err(if why.is_empty() {
            fail("network", "Mất kết nối giữa chừng.")
        } else {
            fail("refused", format!("Server báo: {why}"))
        });
    };
    m.moved(size);
    let more = more.split_once(' ').map(|(mode, owner)| format!("Quyền {mode}, chủ {owner}.")).unwrap_or_default();
    Ok((more, None))
}
/// Sends one part in pieces the server takes in at once, and tells how far it is.
async fn send(w: &Writer, part: &[u8], mut far: impl FnMut(u64)) -> Result<u64> {
    let mut n = 0;
    for c in part.chunks(32 * 1024) {
        w.send(c.to_vec()).await?;
        n += c.len() as u64;
        far(n);
    }
    Ok(n)
}

#[derive(Deserialize)]
pub struct Wish {
    dir: String,
    name: String,
    size: u64,
    /// It may take the place of a file that is there.
    #[serde(default)]
    over: bool,
}

impl Engine {
    fn adds(&self, s: &Session, down: bool, path: &str, size: Option<u64>) -> Arc<Move> {
        let state = State { step: Step::Waits, done: 0, size, text: String::new(), file: None, since: Instant::now(), took: Duration::ZERO };
        let m = Arc::new(Move {
            id: nonce(),
            session: s.id.clone(),
            server: s.name.clone(),
            down,
            path: path.into(),
            state: watch::Sender::new(state),
            stop: watch::Sender::new(false),
            feed: Default::default(),
        });
        self.moves.lock().unwrap().push(m.clone());
        m
    }
    fn moving(&self, id: &str) -> Result<Arc<Move>> {
        let all = self.moves.lock().unwrap();
        all.iter().find(|m| m.id == id).cloned().ok_or_else(|| fail("gone", "Lượt truyền này không còn nữa."))
    }
    /// Stops what is under way for one server.
    pub(crate) fn halt(&self, session: &str, which: impl Fn(&Move) -> bool) {
        self.moves.lock().unwrap().iter().filter(|m| m.session == session && which(m)).for_each(|m| m.halt());
    }

    pub(crate) fn take(self: &Arc<Self>, s: Arc<Session>, path: String) -> Result<Value> {
        let n = nonce();
        let script = carry::take(&path, &n, s.conn.windows()).map_err(|e| fail("bad_request", format!("Không tải được: {e}.")))?;
        let folder = folder()?;
        let m = self.adds(&s, true, &path, None);
        let (me, id) = (self.clone(), m.id.clone());
        tokio::spawn(async move {
            let work = async {
                let _turn = s.turn[0].lock().await;
                m.starts();
                bring(&s, &m, &script, &n, &folder).await
            };
            let r = tokio::select! { biased; _ = m.halted() => Err(fail("cancelled", "Đã dừng.")), r = caught(work) => r };
            let (ok, text) = m.ends(r);
            let size = bytes(m.state.borrow().done as f64);
            me.journal(&s, &format!("Tải về máy {path}"), "", ok, format!("{size}. {text}").trim());
        });
        Ok(json!({ "id": id }))
    }

    /// Asks the server for room for a file. Its bytes come afterwards, through `send_data`.
    pub(crate) async fn send_open(self: &Arc<Self>, s: Arc<Session>, w: Wish) -> Result<Value> {
        s.changing()?;
        let windows = s.conn.windows();
        let bad = |c: char| c == '/' || c.is_control() || windows && "\\:*?\"<>|".contains(c);
        if w.name.is_empty() || w.name == "." || w.name == ".." || w.name.contains(bad) || w.name.len() > 250 {
            return Err(fail("bad_request", format!("Tên file \"{}\" không dùng được trên server này.", w.name)));
        }
        let (n, path) = (nonce(), format!("{}/{}", w.dir.trim_end_matches('/'), w.name));
        let script = carry::put(&path, w.size, w.over, &n, windows).map_err(|e| fail("bad_request", format!("Không gửi được: {e}.")))?;
        let m = self.adds(&s, false, &path, Some(w.size));
        let (tx, rx) = mpsc::channel(4);
        m.feed.lock().unwrap().0 = Some(tx);
        let (first, answer) = oneshot::channel();
        let (me, mine) = (self.clone(), m.clone());
        tokio::spawn(async move {
            let m = mine;
            let mut line = None;
            let work = async {
                let _turn = s.turn[1].lock().await;
                m.starts();
                line = me.begins(&s, &format!("Tải lên server {path}"), "");
                hand(&s, &m, &script, &n, w.size, rx, first).await
            };
            let r = tokio::select! { biased; _ = m.halted() => Err(fail("cancelled", "Đã dừng.")), r = caught(work) => r };
            let (ok, text) = m.ends(r);
            // Nothing was sent at all, so there is nothing to remember.
            let none = !ok && m.state.borrow().done == 0 && m.state.borrow().step == Step::Stopped;
            let text = format!("{}. {text}", bytes(m.state.borrow().done as f64));
            me.ended(line, (!none).then_some((ok, text.trim())));
        });
        match answer.await {
            Ok(First::Go) => Ok(json!({ "id": m.id })),
            Ok(First::There { size, when }) => {
                self.moves.lock().unwrap().retain(|x| x.id != m.id);
                Ok(json!({ "there": { "size": size, "when": when } }))
            }
            Err(_) => {
                let e = self.sent(&m).await.err();
                // Whoever asked hears why right here.
                self.moves.lock().unwrap().retain(|x| x.id != m.id);
                Err(e.unwrap_or_else(|| fail("bug", "Chưa gửi gì mà đã xong.")))
            }
        }
    }
    /// Waits for the end of it, and says how it went.
    async fn sent(&self, m: &Move) -> Result<Value> {
        let end = m.state.subscribe().wait_for(State::over).await.map(|s| s.clone())?;
        match end.step {
            Step::Done => Ok(m.told()),
            step => Err(fail(if step == Step::Stopped { "cancelled" } else { "refused" }, end.text)),
        }
    }
    /// The next part of it. The last one is answered when the file is in its place.
    pub(crate) async fn send_data(&self, id: &str, at: u64, data: &str) -> Result<Value> {
        let m = self.moving(id)?;
        let size = m.state.borrow().size.unwrap_or(0);
        self.session(&m.session)?.changing().inspect_err(|_| m.halt())?;
        let part = xray_core::look::base64(data);
        let tx = {
            let mut feed = m.feed.lock().unwrap();
            if feed.0.is_some() && feed.1 != at || at + part.len() as u64 > size {
                return Err(fail("bad_request", format!("Phần gửi lên không đúng chỗ: chờ byte thứ {}, nhận từ {at}.", feed.1)));
            }
            feed.1 += part.len() as u64;
            // The last part closes the door behind it.
            if feed.1 == size {
                feed.0.take()
            } else {
                feed.0.clone()
            }
        };
        let whole = at + part.len() as u64 == size;
        let gone = match tx {
            Some(tx) => tx.send(part).await.is_err(),
            None => true,
        };
        if whole || gone {
            return self.sent(&m).await;
        }
        Ok(json!({}))
    }

    /// Everything on its way or lately arrived, and the ports that lead to a server.
    pub(crate) fn flows(&self) -> Value {
        let moves: Vec<Value> = self.moves.lock().unwrap().iter().map(|m| m.told()).collect();
        json!({ "moves": moves, "doors": self.doors() })
    }
    pub(crate) fn move_stop(&self, id: &str) -> Result<()> {
        self.moving(id)?.halt();
        Ok(())
    }
    /// Takes what is over off the list: one, or all of them.
    pub(crate) fn move_clear(&self, id: Option<&str>) {
        self.moves.lock().unwrap().retain(|m| !m.state.borrow().over() || id.is_some_and(|id| id != m.id));
    }
    /// Shows a file that has arrived in its folder.
    pub(crate) fn move_show(&self, id: &str) -> Result<()> {
        let file = self.moving(id)?.state.borrow().file.clone().filter(|f| f.exists());
        crate::door::point(&file.ok_or_else(|| fail("gone", "File này không còn ở chỗ đã tải về."))?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_nobody_uses_yet() {
        let d = std::env::temp_dir().join(format!("xray-{}", nonce()));
        std::fs::create_dir(&d).unwrap();
        let mut got = vec![];
        for name in ["a.txt", "a.txt", "etc.tar.gz", "etc.tar.gz", ".env", ".env", "hosts", "hosts", "b.log"] {
            let p = free(&d, name);
            // One that is still on its way takes its name as well.
            std::fs::write(if name == "hosts" { growing(&p) } else { p.clone() }, "x").unwrap();
            got.push(p.file_name().unwrap().to_str().unwrap().to_string());
        }
        assert_eq!(got, ["a.txt", "a (1).txt", "etc.tar.gz", "etc (1).tar.gz", ".env", ".env (1)", "hosts", "hosts (1)", "b.log"]);
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[tokio::test]
    async fn half_a_file_never_stays() {
        let d = std::env::temp_dir().join(format!("xray-{}", nonce()));
        let list = |d: &Path| std::fs::read_dir(d).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect::<Vec<_>>();
        let mut p = Part::new(&d, "/etc", "tgz").await.unwrap();
        p.write(b"abc").await.unwrap();
        assert_eq!(list(&d), ["etc.tar.gz.part"]);
        drop(p);
        assert!(list(&d).is_empty());
        let mut p = Part::new(&d, "/a/b?.txt", "file").await.unwrap();
        p.write(b"abc").await.unwrap();
        let f = p.keep(1_700_000_000).await.unwrap();
        assert_eq!((list(&d), std::fs::read(&f).unwrap()), (vec!["b_.txt".to_string()], b"abc".to_vec()));
        assert_eq!(f.metadata().unwrap().modified().unwrap(), std::time::UNIX_EPOCH + Duration::from_secs(1_700_000_000));
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn words_on_the_side_stay_short() {
        assert_eq!(aside("tar: a: Permission denied\ntar: Exiting with failure status due to previous errors\n"), "tar: a: Permission denied");
        assert_eq!(aside("a\nb\nc\nd\ne\n"), "a; b; c và 2 chỗ nữa");
    }
}
