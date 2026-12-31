//! Everything behind the screen: connections, scans, history. The web page of `xray open` and the
//! desktop app both talk to it through one function, `Engine::call`.

mod carry;
pub mod conn;
pub mod door;
pub mod login;
mod operate;
pub mod sshconf;
pub mod store;
mod term;
pub mod work;

use anyhow::Result;
use conn::Conn;
use login::{Answer, Asker, Question};
use operate::finish;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sshconf::{Config, Spec};
use std::cell::Cell;
use std::collections::HashMap;
use std::future::Future;
use std::panic::{catch_unwind, set_hook, take_hook, AssertUnwindSafe};
use std::sync::{Arc, Mutex, Once};
use std::task::Poll;
use std::time::Duration;
use store::{Profile, Store};
use tokio::sync::mpsc;
use xray_core::{look::Ask, Snapshot};

pub const VERSION: &str = env!("CARGO_PKG_VERSION");

/// An error a person can act on. `code` tells the page what to offer next.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Fail {
    pub code: &'static str,
    pub text: String,
}
impl std::fmt::Display for Fail {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(&self.text)
    }
}
impl std::error::Error for Fail {}
pub fn fail(code: &'static str, text: impl Into<String>) -> anyhow::Error {
    anyhow::Error::new(Fail { code, text: text.into() })
}
/// What to show for any error, also one that nobody foresaw.
pub fn explain(e: &anyhow::Error) -> Fail {
    e.chain().find_map(|e| e.downcast_ref::<Fail>()).cloned().unwrap_or_else(|| Fail { code: "error", text: format!("{e:#}") })
}

/// Work that always comes to an end somebody hears about. A fault of the app itself comes back as an error that names its place in the code;
/// without this, whoever asked would wait for ever.
pub(crate) async fn caught<T>(work: impl Future<Output = Result<T>>) -> Result<T> {
    thread_local! { static PLACE: Cell<String> = const { Cell::new(String::new()) } }
    static LISTEN: Once = Once::new();
    LISTEN.call_once(|| {
        let before = take_hook();
        set_hook(Box::new(move |p| {
            PLACE.set(p.location().map(|l| format!("{}:{}", l.file().rsplit(['/', '\\']).next().unwrap_or(""), l.line())).unwrap_or_default());
            before(p);
        }));
    });
    let mut work = std::pin::pin!(work);
    std::future::poll_fn(|cx| {
        catch_unwind(AssertUnwindSafe(|| work.as_mut().poll(cx))).unwrap_or_else(|p| {
            let what = p.downcast_ref::<String>().map(String::as_str).or(p.downcast_ref::<&str>().copied()).unwrap_or("không rõ");
            Poll::Ready(Err(fail(
                "bug",
                format!("App vấp lỗi ở bên trong, server không sao ({}: {what}). Các phần khác vẫn dùng tiếp được.", PLACE.take()),
            )))
        })
    })
    .await
}

pub fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// The newest scan of a session.
struct Last {
    /// None when it could not be saved
    id: Option<i64>,
    snap: Arc<Snapshot>,
    auto: bool,
}

/// One server a person is working on.
pub struct Session {
    pub id: String,
    pub conn: Conn,
    /// What past scans are filed under
    pub target: String,
    pub name: String,
    /// The saved server it was opened from
    pub profile: Option<i64>,
    pub production: bool,
    /// While it is closed this engine refuses everything that could change the server.
    gate: operate::Gate,
    files: operate::Files,
    shells: term::Shells,
    names: Mutex<work::Names>,
    last: Mutex<Option<Last>>,
    /// One scan at a time, however many ask for one.
    scanning: tokio::sync::Mutex<()>,
    /// One file at a time on its way from this server, and one to it.
    turn: [tokio::sync::Mutex<()>; 2],
}

impl Session {
    fn info(&self) -> Value {
        json!({
            "id": self.id, "name": self.name, "profile": self.profile, "address": self.conn.name(), "ip": self.conn.ip, "target": self.target, "user": self.conn.user(),
            "root": self.conn.is_root(), "windows": self.conn.windows(), "production": self.production, "operate": self.operating(), "word": self.word(), "shells": self.shells.count(), "banner": self.conn.banner,
            "via": self.conn.route.iter().rev().skip(1).rev().map(|h| h.alias.clone()).collect::<Vec<_>>(),
        })
    }
}

/// A conversation that is waiting for a person.
struct Talk {
    answers: mpsc::UnboundedSender<Vec<String>>,
    steps: tokio::sync::Mutex<mpsc::UnboundedReceiver<Step>>,
}
enum Step {
    Ask(Question),
    Done(Result<Value>),
}
struct Remote {
    steps: mpsc::UnboundedSender<Step>,
    answers: Arc<tokio::sync::Mutex<mpsc::UnboundedReceiver<Vec<String>>>>,
}
impl Asker for Remote {
    fn ask(&self, q: Question) -> Answer {
        let sent = self.steps.send(Step::Ask(q)).is_ok();
        let answers = self.answers.clone();
        Box::pin(async move {
            let gone = || fail("cancelled", "Đã hủy.");
            if !sent {
                return Err(gone());
            }
            // Nobody comes back after a quarter of an hour, and the server has long hung up.
            let wait = async { answers.lock().await.recv().await };
            tokio::time::timeout(Duration::from_secs(900), wait).await.ok().flatten().ok_or_else(gone)
        })
    }
}

pub struct Engine {
    pub store: Store,
    talks: Mutex<HashMap<String, Arc<Talk>>>,
    sessions: Mutex<HashMap<String, Arc<Session>>>,
    moves: Mutex<Vec<Arc<carry::Move>>>,
    gates: Mutex<Vec<Arc<door::Door>>>,
}

fn args<T: DeserializeOwned>(v: Value) -> Result<T> {
    serde_json::from_value(v).map_err(|e| fail("bad_request", format!("yêu cầu không hợp lệ: {e}")))
}

#[derive(Deserialize)]
struct One {
    session: String,
}
#[derive(Deserialize)]
struct Path {
    session: String,
    path: String,
}
#[derive(Deserialize)]
struct Named {
    id: String,
}
#[derive(Deserialize)]
#[serde(default, deny_unknown_fields)]
#[derive(Default)]
struct Connect {
    /// "user@host:port" as typed, instead of the fields below
    to: Option<String>,
    profile: Option<i64>,
    #[serde(flatten)]
    spec: Spec,
    sudo: bool,
    production: bool,
}

impl Engine {
    pub fn new(store: Store) -> Arc<Engine> {
        Arc::new(Engine { store, talks: Default::default(), sessions: Default::default(), moves: Default::default(), gates: Default::default() })
    }

    pub fn session(&self, id: &str) -> Result<Arc<Session>> {
        self.sessions.lock().unwrap().get(id).cloned().ok_or_else(|| fail("gone", "Phiên này đã đóng. Kết nối lại nha."))
    }

    /// The one door to everything. Arguments and results are JSON.
    pub async fn call(self: &Arc<Self>, method: &str, v: Value) -> Result<Value> {
        caught(self.answer(method, v)).await
    }
    async fn answer(self: &Arc<Self>, method: &str, v: Value) -> Result<Value> {
        #[derive(Deserialize)]
        struct Id {
            id: i64,
        }
        Ok(match method {
            "hello" => self.hello()?,
            "profile_save" => {
                // "to" is an address as typed, in place of host, user and port.
                let to = v.get("to").and_then(Value::as_str).map(str::to_string);
                let mut p: Profile = args(v)?;
                if let Some(to) = to {
                    p.spec = Spec::parse(&to)?.with(p.spec.key, p.spec.jump);
                }
                p.name = p.name.trim().into();
                p.spec.host = p.spec.host.trim().into();
                // Checks the address as well.
                Config::load().route(&p.spec)?;
                Spec::parse(&if p.spec.host.contains(':') { format!("[{}]", p.spec.host) } else { p.spec.host.clone() })?;
                if p.name.is_empty() {
                    p.name = p.spec.host.clone();
                }
                json!({ "id": self.store.save_profile(&p)? })
            }
            "profile_delete" => {
                self.store.delete_profile(args::<Id>(v)?.id)?;
                json!({})
            }
            "connect" => self.connect(args(v)?).await?,
            "answer" => {
                #[derive(Deserialize)]
                struct A {
                    ticket: String,
                    values: Vec<String>,
                }
                let a: A = args(v)?;
                let talk = self.talks.lock().unwrap().get(&a.ticket).cloned().ok_or_else(|| fail("gone", "Lần đăng nhập này đã hết hạn."))?;
                let _ = talk.answers.send(a.values);
                self.step(&a.ticket, talk).await?
            }
            "cancel" => {
                #[derive(Deserialize)]
                struct A {
                    ticket: String,
                }
                self.talks.lock().unwrap().remove(&args::<A>(v)?.ticket);
                json!({})
            }
            "relogin" => {
                let s = self.session(&args::<One>(v)?.session)?;
                self.talk(move |ask| async move {
                    s.conn.relogin(&ask).await?;
                    Ok(json!({ "session": s.info() }))
                })
                .await?
            }
            "elevate" => {
                let s = self.session(&args::<One>(v)?.session)?;
                self.talk(move |ask| async move {
                    s.conn.elevate(&ask).await?;
                    Ok(json!({ "session": s.info() }))
                })
                .await?
            }
            "lower" => {
                let s = self.session(&args::<One>(v)?.session)?;
                s.conn.drop_root();
                json!({ "session": s.info() })
            }
            "disconnect" => {
                let s = self.sessions.lock().unwrap().remove(&args::<One>(v)?.session);
                if let Some(s) = s {
                    self.leave(&s);
                    s.conn.close().await;
                }
                json!({})
            }
            "scan" => {
                #[derive(Deserialize)]
                struct A {
                    session: String,
                    #[serde(default)]
                    patient: bool,
                    /// Nobody asked for this one: it follows something that was done.
                    #[serde(default)]
                    auto: bool,
                }
                let a: A = args(v)?;
                self.scan(&*self.session(&a.session)?, a.patient, a.auto).await?
            }
            "look" => {
                #[derive(Deserialize)]
                struct A {
                    session: String,
                    id: String,
                    at: Option<String>,
                    #[serde(default)]
                    raw: bool,
                }
                let a: A = args(v)?;
                let s = self.session(&a.session)?;
                let names = s.names.lock().unwrap().clone();
                serde_json::to_value(work::look(&s.conn, &Ask { at: a.at, raw: a.raw, ..Ask::new(&a.id) }, &names).await?)?
            }
            "targets" => json!(self
                .store
                .targets()?
                .into_iter()
                .map(|(target, count, last)| json!({ "target": target, "count": count, "last": last }))
                .collect::<Vec<_>>()),
            "history" => {
                #[derive(Deserialize)]
                struct A {
                    target: String,
                }
                json!(self.store.scans(&args::<A>(v)?.target)?)
            }
            "snapshot" => {
                let (entry, target, snapshot) = self.store.scan(args::<Id>(v)?.id)?;
                json!({ "entry": entry, "target": target, "snapshot": snapshot })
            }
            "diff" => {
                /// A scan in the history, or one that was opened from a file.
                #[derive(Deserialize)]
                #[serde(untagged)]
                enum Side {
                    Kept(i64),
                    Given(Box<Snapshot>),
                }
                #[derive(Deserialize)]
                struct A {
                    a: Side,
                    b: Side,
                }
                let a: A = args(v)?;
                let load = |s: Side| match s {
                    Side::Kept(id) => self.store.scan(id).map(|x| x.2),
                    Side::Given(s) => Ok(*s),
                };
                serde_json::to_value(xray_core::diff::diff(&load(a.a)?, &load(a.b)?))?
            }
            "snapshot_label" => {
                #[derive(Deserialize)]
                struct A {
                    id: i64,
                    label: Option<String>,
                    pinned: Option<bool>,
                }
                let a: A = args(v)?;
                self.store.label_scan(a.id, a.label.as_deref().map(str::trim), a.pinned)?;
                json!({})
            }
            "snapshot_delete" => {
                self.store.delete_scan(args::<Id>(v)?.id)?;
                json!({})
            }
            "forget" => {
                #[derive(Deserialize)]
                struct A {
                    target: String,
                }
                self.store.forget(&args::<A>(v)?.target)?;
                json!({})
            }
            "operate" => {
                #[derive(Deserialize)]
                struct A {
                    session: String,
                    on: bool,
                    name: Option<String>,
                }
                let a: A = args(v)?;
                let s = self.session(&a.session)?;
                self.operate(&s, a.on, a.name.as_deref())?;
                json!({ "session": s.info() })
            }
            "act" => {
                #[derive(Deserialize)]
                struct A {
                    session: String,
                    id: String,
                    verb: String,
                    command: String,
                    #[serde(default)]
                    guard: String,
                }
                let a: A = args(v)?;
                let (me, s) = (self.clone(), self.session(&a.session)?);
                json!(finish(async move { me.act(&s, &a.id, &a.verb, &a.command, &a.guard).await }).await?)
            }
            "file_open" => {
                let a: Path = args(v)?;
                json!(self.file_open(&*self.session(&a.session)?, &a.path).await?)
            }
            "file_save" => {
                #[derive(Deserialize)]
                struct A {
                    session: String,
                    path: String,
                    sum: String,
                    text: String,
                    #[serde(default)]
                    keep: bool,
                    #[serde(default)]
                    copy: bool,
                }
                let a: A = args(v)?;
                let (me, s) = (self.clone(), self.session(&a.session)?);
                json!(finish(async move { me.file_save(&s, &a.path, &a.sum, &a.text, a.keep, a.copy).await }).await?)
            }
            "file_undo" => {
                let a: Path = args(v)?;
                let (me, s) = (self.clone(), self.session(&a.session)?);
                json!(finish(async move { me.file_undo(&s, &a.path).await }).await?)
            }
            "shell_open" => {
                #[derive(Deserialize)]
                struct A {
                    session: String,
                    cols: u32,
                    rows: u32,
                    folder: Option<String>,
                    inside: Option<String>,
                }
                let a: A = args(v)?;
                let (me, s) = (self.clone(), self.session(&a.session)?);
                let w = term::Wish { cols: a.cols, rows: a.rows, folder: a.folder, inside: a.inside };
                json!({ "id": finish(async move { me.shell_open(s, w).await }).await? })
            }
            "shell_read" => {
                #[derive(Deserialize)]
                struct A {
                    session: String,
                    have: HashMap<String, u64>,
                }
                let a: A = args(v)?;
                self.session(&a.session)?.shells.read(&a.have).await
            }
            "shell_send" => {
                #[derive(Deserialize)]
                struct A {
                    session: String,
                    id: String,
                    text: String,
                }
                let a: A = args(v)?;
                self.shell_send(&*self.session(&a.session)?, &a.id, a.text).await?;
                json!({})
            }
            "shell_size" => {
                #[derive(Deserialize)]
                struct A {
                    session: String,
                    id: String,
                    cols: u32,
                    rows: u32,
                }
                let a: A = args(v)?;
                self.shell_size(&*self.session(&a.session)?, &a.id, a.cols, a.rows).await?;
                json!({})
            }
            "shell_close" => {
                #[derive(Deserialize)]
                struct A {
                    session: String,
                    id: String,
                }
                let a: A = args(v)?;
                self.session(&a.session)?.shells.close(&a.id);
                json!({})
            }
            "take" => {
                let a: Path = args(v)?;
                self.take(self.session(&a.session)?, a.path)?
            }
            "send_open" => {
                let (me, s) = (self.clone(), self.session(&args::<One>(v.clone())?.session)?);
                let w = args(v)?;
                finish(async move { me.send_open(s, w).await }).await?
            }
            "send_data" => {
                #[derive(Deserialize)]
                struct A {
                    id: String,
                    at: u64,
                    data: String,
                }
                let a: A = args(v)?;
                self.send_data(&a.id, a.at, &a.data).await?
            }
            "flows" => self.flows(),
            "move_stop" => {
                self.move_stop(&args::<Named>(v)?.id)?;
                json!({})
            }
            "move_show" => {
                self.move_show(&args::<Named>(v)?.id)?;
                json!({})
            }
            "move_clear" => {
                #[derive(Deserialize)]
                struct A {
                    id: Option<String>,
                }
                self.move_clear(args::<A>(v)?.id.as_deref());
                self.flows()
            }
            "door_open" => {
                let s = self.session(&args::<One>(v.clone())?.session)?;
                self.door_open(s, args(v)?).await?
            }
            "door_close" => {
                self.door_close(&args::<Named>(v)?.id)?;
                json!({})
            }
            "door_show" => {
                #[derive(Deserialize)]
                struct A {
                    id: String,
                    with: String,
                }
                let a: A = args(v)?;
                self.door_show(&a.id, &a.with)?;
                json!({})
            }
            "journal" => {
                #[derive(Deserialize)]
                struct A {
                    target: Option<String>,
                }
                json!(self.store.actions(args::<A>(v)?.target.as_deref())?)
            }
            _ => return Err(fail("bad_request", format!("không có lệnh {method}"))),
        })
    }

    fn hello(&self) -> Result<Value> {
        let conf = Config::load();
        // Tells the page which past scans belong to which line of its list.
        let target = |s: &Spec| conf.route(s).ok().map(|r| sshconf::target(&r));
        let hosts: Vec<Value> = conf
            .names
            .iter()
            .take(500)
            .map(|n| {
                let h = conf.summary(n);
                json!({ "name": n, "host": h.host, "user": h.user, "port": h.port, "target": target(&Spec { host: n.clone(), ..Default::default() }) })
            })
            .collect();
        let mut profiles = json!(self.store.profiles()?);
        for (v, p) in profiles.as_array_mut().into_iter().flatten().zip(self.store.profiles()?) {
            v["target"] = json!(target(&p.spec));
        }
        Ok(json!({
            "version": VERSION,
            "user": sshconf::local_user(),
            "profiles": profiles,
            "hosts": hosts,
            "sessions": self.sessions.lock().unwrap().values().map(|s| s.info()).collect::<Vec<_>>(),
            "store": self.store.path,
            "store_trouble": self.store.trouble,
        }))
    }

    async fn connect(self: &Arc<Self>, mut c: Connect) -> Result<Value> {
        if let Some(to) = &c.to {
            c.spec = Spec::parse(to)?.with(c.spec.key, c.spec.jump);
        }
        let mut name = None;
        if let Some(id) = c.profile {
            let p = self.store.profile(id)?;
            name = Some(p.name);
            c = Connect { spec: p.spec, sudo: p.sudo, production: p.production, ..c };
        }
        let route = Config::load().route(&c.spec)?;
        let me = self.clone();
        self.talk(move |ask| async move {
            let conn = Conn::open(route, &ask).await?;
            // Without sudo the visit goes on, with less to see. Windows has none, and an administrator sees everything there.
            let sudo = if c.sudo && !conn.windows() { conn.elevate(&ask).await.err().map(|e| explain(&e).text) } else { None };
            let s = Arc::new(Session {
                id: work::nonce(),
                name: name.unwrap_or_else(|| conn.server().alias.clone()),
                profile: c.profile,
                target: conn.target(),
                conn,
                production: c.production,
                gate: Default::default(),
                files: Default::default(),
                shells: Default::default(),
                names: Default::default(),
                last: Default::default(),
                scanning: Default::default(),
                turn: Default::default(),
            });
            if let Some(id) = c.profile {
                let _ = me.store.touch_profile(id);
            }
            let info = s.info();
            me.sessions.lock().unwrap().insert(s.id.clone(), s);
            Ok(json!({ "session": info, "sudo_trouble": sudo }))
        })
        .await
    }

    /// Runs work that may have questions, up to its first question or its end.
    async fn talk<F, W>(self: &Arc<Self>, work: F) -> Result<Value>
    where
        F: FnOnce(Remote) -> W,
        W: Future<Output = Result<Value>> + Send + 'static,
    {
        let (steps, got) = mpsc::unbounded_channel();
        let (answers, asked) = mpsc::unbounded_channel();
        let ask = Remote { steps: steps.clone(), answers: Arc::new(tokio::sync::Mutex::new(asked)) };
        let job = caught(work(ask));
        tokio::spawn(async move {
            // Nobody listens any more once the person has cancelled.
            tokio::select! {
                r = job => { let _ = steps.send(Step::Done(r)); }
                _ = steps.closed() => {}
            }
        });
        let ticket = work::nonce();
        let talk = Arc::new(Talk { answers, steps: tokio::sync::Mutex::new(got) });
        self.talks.lock().unwrap().insert(ticket.clone(), talk.clone());
        self.step(&ticket, talk).await
    }

    async fn step(&self, ticket: &str, talk: Arc<Talk>) -> Result<Value> {
        let next = talk.steps.lock().await.recv().await;
        if let Some(Step::Ask(q)) = next {
            return Ok(json!({ "ticket": ticket, "ask": q }));
        }
        self.talks.lock().unwrap().remove(ticket);
        match next {
            Some(Step::Done(r)) => r,
            _ => Err(fail("cancelled", "Đã hủy.")),
        }
    }

    async fn scan(&self, s: &Session, patient: bool, auto: bool) -> Result<Value> {
        let _one = s.scanning.lock().await;
        let raw = work::scan_raw(&s.conn, if patient { work::PATIENT } else { work::WAIT }).await?;
        let snap = Arc::new(work::parse(&raw)?);
        *s.names.lock().unwrap() = work::names(&snap);
        // With no room left on this computer the server can still be looked at, there is just no history of it.
        let kept = self.store.add_scan(&s.target, s.conn.user(), s.conn.is_root(), &snap);
        let id = kept.as_ref().ok().copied();
        let last = s.last.lock().unwrap().replace(Last { id, snap: snap.clone(), auto });
        // Scans that follow every command would soon push the older history out, so one that shows nothing new takes
        // the place of the one before it.
        let same = last.filter(|l| id.is_some() && auto && l.auto && xray_core::diff::diff(&l.snap, &snap).changes.is_empty()).and_then(|l| l.id);
        let replaced = same.filter(|old| self.store.drop_plain(*old).unwrap_or(false));
        let trouble = kept.err().map(|e| format!("Đã quét xong nhưng không lưu được vào lịch sử trên máy bạn: {e:#}"));
        // The state of the session comes along: rights and the gate may have changed since it was last asked for.
        Ok(json!({ "id": id, "target": s.target, "snapshot": *snap, "replaced": replaced, "trouble": trouble, "session": s.info() }))
    }

    /// Ends everything that hangs on one connection.
    fn leave(&self, s: &Session) {
        s.shells.close_all();
        self.halt(&s.id, |_| true);
        self.gates.lock().unwrap().iter().filter(|d| d.session == s.id).for_each(|d| d.shut());
    }
    /// Closes every connection properly, at the end of the program.
    pub async fn close(&self) {
        let mut all = tokio::task::JoinSet::new();
        let open: Vec<_> = self.sessions.lock().unwrap().drain().map(|x| x.1).collect();
        for s in open {
            self.leave(&s);
            all.spawn(async move { tokio::time::timeout(Duration::from_secs(2), s.conn.close()).await });
        }
        all.join_all().await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn a_fault_inside_comes_back_as_an_error() {
        let work = |n: usize| async move {
            tokio::task::yield_now().await;
            anyhow::Ok([1, 2][n])
        };
        assert_eq!(caught(work(1)).await.unwrap(), 2);
        for e in [caught(work(7)).await, finish(work(8)).await] {
            let f = explain(&e.unwrap_err());
            assert!(f.code == "bug" && f.text.contains("(lib.rs:") && f.text.contains("index out of bounds"), "{f:?}");
        }
    }
}
