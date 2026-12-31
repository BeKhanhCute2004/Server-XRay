//! Logins against an SSH server that lives inside this test, so every awkward one can be made on purpose.

use russh::keys::{Algorithm, PrivateKey, PublicKey};
use russh::server::{Auth, ChannelOpenHandle, Msg, PublicKeyOffer, Response, Session, VerifiedPublicKey};
use russh::{Channel, ChannelId, ChannelOpenFailure, MethodKind, MethodSet, Preferred};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use xray_engine::conn::Conn;
use xray_engine::login::{Answer, Asker, Question};
use xray_engine::sshconf::Hop;
use xray_engine::{explain, fail};

/// A home folder of its own, so the tests neither read nor write the one of whoever runs them.
fn home() -> PathBuf {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        let d = std::env::temp_dir().join(format!("xray-login-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(d.join(".ssh")).unwrap();
        std::env::set_var("HOME", &d);
        std::env::set_var("USERPROFILE", &d);
        std::env::remove_var("SSH_AUTH_SOCK");
        d
    })
    .clone()
}
fn new_key() -> PrivateKey {
    PrivateKey::random(&mut rand::rng(), Algorithm::Ed25519).unwrap()
}
fn key_file(name: &str, passphrase: Option<&str>) -> (PathBuf, PublicKey) {
    let k = new_key();
    let public = k.public_key().clone();
    let k = passphrase.map_or(k.clone(), |p| k.encrypt(&mut rand::rng(), p).unwrap());
    let p = home().join(name);
    std::fs::write(&p, k.to_openssh(Default::default()).unwrap().as_bytes()).unwrap();
    (p, public)
}

#[derive(Clone, Default)]
struct Rules {
    /// What has to succeed, in this order: "key", "password", "code", "pam" (password asked by the server, then a code),
    /// "windows" (a password, by a server that also offers to ask itself but never does)
    steps: Vec<&'static str>,
    keys: Vec<PublicKey>,
    max_sessions: usize,
    /// Hang up when the whole visit takes longer than this
    grace_ms: Option<u64>,
    banner: Option<&'static str>,
}
struct Peer {
    rules: Arc<Rules>,
    log: Arc<Log>,
    done: usize,
    open: Arc<Mutex<HashSet<ChannelId>>>,
}
#[derive(Default)]
struct Log {
    offered: AtomicUsize,
    logins: AtomicUsize,
    most_open: AtomicUsize,
    closed: AtomicUsize,
}

fn methods(step: Option<&&str>) -> MethodSet {
    MethodSet::from(match step {
        Some(&"key") => &[MethodKind::PublicKey][..],
        Some(&"password") => &[MethodKind::Password][..],
        Some(&"windows") => &[MethodKind::PublicKey, MethodKind::Password, MethodKind::KeyboardInteractive][..],
        Some(_) => &[MethodKind::KeyboardInteractive][..],
        None => &[][..],
    })
}
impl Peer {
    fn no(&self) -> Auth {
        Auth::Reject { proceed_with_methods: Some(methods(self.rules.steps.get(self.done))), partial_success: false }
    }
    fn step(&mut self) -> Auth {
        self.done += 1;
        if self.done == self.rules.steps.len() {
            self.log.logins.fetch_add(1, SeqCst);
            return Auth::Accept;
        }
        Auth::Reject { proceed_with_methods: Some(methods(self.rules.steps.get(self.done))), partial_success: true }
    }
    fn is(&self, s: &str) -> bool {
        self.rules.steps.get(self.done).is_some_and(|x| *x == s)
    }
}

impl russh::server::Handler for Peer {
    type Error = russh::Error;
    async fn authentication_banner(&mut self) -> Result<Option<String>, Self::Error> {
        Ok(self.rules.banner.map(String::from))
    }
    async fn auth_none(&mut self, _: &str) -> Result<Auth, Self::Error> {
        Ok(if self.rules.steps.is_empty() { Auth::Accept } else { self.no() })
    }
    async fn auth_publickey_offered(&mut self, _: &str, k: PublicKeyOffer<'_>) -> Result<Auth, Self::Error> {
        self.log.offered.fetch_add(1, SeqCst);
        Ok(if self.is("key") && self.rules.keys.iter().any(|x| x.key_data() == k.public_key.key_data()) { Auth::Accept } else { self.no() })
    }
    async fn auth_publickey(&mut self, _: &str, _: VerifiedPublicKey<'_>) -> Result<Auth, Self::Error> {
        Ok(self.step())
    }
    async fn auth_password(&mut self, _: &str, p: &str) -> Result<Auth, Self::Error> {
        Ok(if (self.is("password") || self.is("windows")) && p == "dung" { self.step() } else { self.no() })
    }
    async fn auth_keyboard_interactive<'a>(&'a mut self, _: &str, _: &str, r: Option<Response<'a>>) -> Result<Auth, Self::Error> {
        let ask = |s: &'static str| Auth::Partial { name: "".into(), instructions: "".into(), prompts: vec![(s.into(), false)].into() };
        if self.is("windows") {
            return Ok(self.no());
        }
        let first = if self.is("pam") { "Password: " } else { "Verification code: " };
        let Some(r) = r else { return Ok(ask(first)) };
        let r: Vec<String> = r.map(|b| String::from_utf8_lossy(&b).into_owned()).collect();
        Ok(match r.first().map(String::as_str) {
            Some("dung") if self.is("pam") => ask("Verification code: "),
            Some("123456") => self.step(),
            _ => self.no(),
        })
    }
    async fn channel_open_session(&mut self, c: Channel<Msg>, reply: ChannelOpenHandle, _: &mut Session) -> Result<(), Self::Error> {
        let fits = {
            let mut o = self.open.lock().unwrap();
            let fits = self.rules.max_sessions == 0 || o.len() < self.rules.max_sessions;
            if fits {
                o.insert(c.id());
                self.log.most_open.fetch_max(o.len(), SeqCst);
            }
            fits
        };
        if fits {
            reply.accept().await
        } else {
            reply.reject(ChannelOpenFailure::ConnectFailed).await
        }
        Ok(())
    }
    async fn channel_close(&mut self, c: ChannelId, _: &mut Session) -> Result<(), Self::Error> {
        self.open.lock().unwrap().remove(&c);
        self.log.closed.fetch_add(1, SeqCst);
        Ok(())
    }
    async fn exec_request(&mut self, c: ChannelId, cmd: &[u8], s: &mut Session) -> Result<(), Self::Error> {
        s.channel_success(c)?;
        if cmd == b"hang" {
            return Ok(());
        }
        // Takes a moment, so that several commands really overlap.
        let (h, cmd, open) = (s.handle(), cmd.to_vec(), self.open.clone());
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(60)).await;
            let _ = h.data(c, cmd).await;
            let _ = h.exit_status_request(c, 0).await;
            let _ = h.eof(c).await;
            open.lock().unwrap().remove(&c);
            let _ = h.close(c).await;
        });
        Ok(())
    }
    async fn channel_open_direct_tcpip(
        &mut self,
        c: Channel<Msg>,
        host: &str,
        port: u32,
        _: &str,
        _: u32,
        reply: ChannelOpenHandle,
        _: &mut Session,
    ) -> Result<(), Self::Error> {
        match tokio::net::TcpStream::connect((host, port as u16)).await {
            Ok(mut t) => {
                reply.accept().await;
                tokio::spawn(async move { tokio::io::copy_bidirectional(&mut c.into_stream(), &mut t).await });
            }
            Err(_) => reply.reject(ChannelOpenFailure::ConnectFailed).await,
        }
        Ok(())
    }
}

struct Server {
    port: u16,
    log: Arc<Log>,
}
async fn server(rules: Rules, key: PrivateKey, preferred: Option<Preferred>) -> Server {
    home();
    serve(listen().await, rules, key, preferred)
}
/// A port that no other server of this run has had. They share one known_hosts, where a second key on the same port is an attack.
async fn listen() -> tokio::net::TcpListener {
    static USED: Mutex<Vec<u16>> = Mutex::new(vec![]);
    loop {
        let l = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (port, mut used) = (l.local_addr().unwrap().port(), USED.lock().unwrap());
        if !used.contains(&port) {
            used.push(port);
            return l;
        }
    }
}
fn serve(l: tokio::net::TcpListener, rules: Rules, key: PrivateKey, preferred: Option<Preferred>) -> Server {
    let (port, log, grace) = (l.local_addr().unwrap().port(), Arc::new(Log::default()), rules.grace_ms);
    let (rules, log2) = (Arc::new(rules), log.clone());
    let config = Arc::new(russh::server::Config {
        keys: vec![key],
        auth_rejection_time: Duration::ZERO,
        max_auth_attempts: 6,
        preferred: preferred.unwrap_or_default(),
        ..Default::default()
    });
    tokio::spawn(async move {
        while let Ok((s, _)) = l.accept().await {
            let peer = Peer { rules: rules.clone(), log: log2.clone(), done: 0, open: Default::default() };
            let config = config.clone();
            tokio::spawn(async move {
                let run = async {
                    // Polled here and not spawned, so that giving up really cuts the line.
                    if let Ok((_, session)) = russh::server::start_stream(config, s, peer).await {
                        let _ = session.await;
                    }
                };
                match grace {
                    Some(ms) => drop(tokio::time::timeout(Duration::from_millis(ms), run).await),
                    None => run.await,
                }
            });
        }
    });
    Server { port, log }
}

fn hop(s: &Server) -> Hop {
    Hop {
        alias: "may".into(),
        host: "127.0.0.1".into(),
        port: s.port,
        user: "an".into(),
        // A Windows machine that is just checking this new program can take seconds for its first connection.
        timeout: 20,
        only: true,
        agent: Some(String::new()),
        ..Default::default()
    }
}

/// Answers from a list and remembers what was asked.
#[derive(Default)]
struct Person {
    asked: Mutex<Vec<Question>>,
    replies: Mutex<Vec<(&'static str, u64)>>,
}
impl Person {
    fn new(replies: &[&'static str]) -> Person {
        Person { replies: Mutex::new(replies.iter().rev().map(|r| (*r, 0)).collect()), ..Default::default() }
    }
    fn kinds(&self) -> Vec<String> {
        let f = |q: &Question| match q {
            Question::Prompts { prompts, .. } => prompts[0].text.trim().to_string(),
            q => serde_json::to_value(q).unwrap()["kind"].as_str().unwrap().to_string(),
        };
        self.asked.lock().unwrap().iter().map(f).collect()
    }
}
impl Asker for Person {
    fn ask(&self, q: Question) -> Answer {
        let host_key = matches!(q, Question::HostKey { .. });
        self.asked.lock().unwrap().push(q);
        let r = if host_key { Some(("save", 0)) } else { self.replies.lock().unwrap().pop() };
        Box::pin(async move {
            let (r, wait) = r.ok_or_else(|| fail("cancelled", "hết câu trả lời"))?;
            tokio::time::sleep(Duration::from_millis(wait)).await;
            Ok(vec![r.to_string()])
        })
    }
}
fn code(r: anyhow::Result<Conn>) -> (&'static str, String) {
    let f = explain(&r.err().expect("should not get in"));
    (f.code, f.text)
}
const S5: Duration = Duration::from_secs(5);

#[tokio::test]
async fn a_new_server_is_asked_about_once_and_a_changed_one_is_refused() {
    let (file, public) = key_file("plain", None);
    let rules = Rules { steps: vec!["key"], keys: vec![public], banner: Some("Chào\n"), ..Default::default() };
    let s = server(rules.clone(), new_key(), None).await;
    let h = Hop { keys: vec![file], ..hop(&s) };
    let p = Person::new(&[]);
    let c = Conn::open(vec![h.clone()], &p).await.unwrap();
    assert_eq!((p.kinds(), c.banner.as_str()), (vec!["host_key".to_string()], "Chào"));
    assert_eq!(c.exec("chay thu", b"", S5).await.unwrap().out, b"chay thu");
    // Known now, also to a new connection
    let p = Person::new(&[]);
    Conn::open(vec![h.clone()], &p).await.unwrap();
    assert!(p.kinds().is_empty());
    // The same address with another key behind it
    let other = server(rules, new_key(), None).await;
    let known = std::fs::read_to_string(home().join(".ssh/known_hosts")).unwrap();
    let line = known.lines().find(|x| x.contains(&format!("]:{} ", s.port))).unwrap().replace(&s.port.to_string(), &other.port.to_string());
    std::fs::write(home().join("other_known"), format!("{line}\n")).unwrap();
    let (c, text) = code(Conn::open(vec![Hop { port: other.port, known_hosts: vec![home().join("other_known")], ..h }], &Person::new(&[])).await);
    assert!(c == "host_key" && text.contains("KHÁC"), "{text}");
}

#[tokio::test]
async fn a_passphrase_is_only_asked_for_when_the_server_wants_that_key() {
    let (wanted, public) = key_file("locked", Some("mo khoa"));
    let (other, _) = key_file("locked2", Some("khong can"));
    let s = server(Rules { steps: vec!["key"], keys: vec![public], ..Default::default() }, new_key(), None).await;
    let p = Person::new(&["sai", "mo khoa"]);
    Conn::open(vec![Hop { keys: vec![other, wanted], ..hop(&s) }], &p).await.unwrap();
    assert_eq!(p.kinds(), ["host_key", "passphrase", "passphrase"]);
    let asked = p.asked.lock().unwrap();
    assert!(matches!(&asked[1], Question::Passphrase { path, again: false, .. } if path.ends_with("locked")));
    assert!(matches!(&asked[2], Question::Passphrase { again: true, .. }));
}

/// Keys made by PuTTY 0.81 for this test only; the passphrase is "Mat-khau-khoa".
#[tokio::test]
async fn keys_of_putty_open_the_door_too() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/keys");
    for (name, questions) in [("putty-3-open", 0), ("putty-3", 1), ("putty-2", 1), ("putty-3-rsa", 1)] {
        let file = dir.join(format!("{name}.ppk"));
        // Windows writes its own line endings.
        let text = std::fs::read_to_string(&file).unwrap().replace('\n', "\r\n");
        let public = russh::keys::decode_secret_key(&text, Some("Mat-khau-khoa")).unwrap().public_key().clone();
        let key = home().join(name);
        std::fs::write(&key, &text).unwrap();
        let s = server(Rules { steps: vec!["key"], keys: vec![public], ..Default::default() }, new_key(), None).await;
        let p = Person::new(&["Mat-khau-khoa"]);
        let other = dir.join(if name == "putty-3" { "putty-2.ppk" } else { "putty-3.ppk" });
        Conn::open(vec![Hop { keys: vec![other, key], ..hop(&s) }], &p).await.unwrap_or_else(|e| panic!("{name}: {e:#}"));
        assert_eq!(p.kinds().len(), 1 + questions, "{name}: {:?}, and never about the key this server does not want", p.kinds());
    }
}

#[tokio::test]
async fn a_key_and_then_a_code() {
    let (file, public) = key_file("two", None);
    let s = server(Rules { steps: vec!["key", "code"], keys: vec![public], ..Default::default() }, new_key(), None).await;
    let h = Hop { keys: vec![file], ..hop(&s) };
    let p = Person::new(&["000000", "123456"]);
    let c = Conn::open(vec![h], &p).await.unwrap();
    assert_eq!(p.kinds(), ["host_key", "Verification code:", "Verification code:"]);
    // A dropped line cannot be picked up without the person, and says so.
    c.close().await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(explain(&c.exec("x", b"", S5).await.unwrap_err()).code, "login");
    let p = Person::new(&["123456"]);
    c.relogin(&p).await.unwrap();
    assert_eq!(p.kinds(), ["Verification code:"]);
    assert_eq!(c.exec("lai", b"", S5).await.unwrap().out, b"lai");
}

#[tokio::test]
async fn a_password_asked_by_the_server_and_then_a_code() {
    let s = server(Rules { steps: vec!["pam"], ..Default::default() }, new_key(), None).await;
    let p = Person::new(&["sai", "dung", "123456"]);
    Conn::open(vec![hop(&s)], &p).await.unwrap();
    assert_eq!(p.kinds(), ["host_key", "Password:", "Password:", "Verification code:"]);
}

#[tokio::test]
async fn a_server_that_offers_to_ask_but_never_does_still_gets_its_password() {
    let (file, _) = key_file("not-for-windows", None);
    let s = server(Rules { steps: vec!["windows"], ..Default::default() }, new_key(), None).await;
    let p = Person::new(&["sai", "dung"]);
    let c = Conn::open(vec![Hop { keys: vec![file], ..hop(&s) }], &p).await.unwrap();
    assert_eq!(p.kinds(), ["host_key", "password", "password"]);
    // Picked up by itself later on, with the password that worked.
    c.close().await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(c.exec("van chay", b"", S5).await.unwrap().out, b"van chay");
    let (c, text) = code(Conn::open(vec![hop(&s)], &Person::new(&["a", "b", "c", "d"])).await);
    assert!(c == "refused" && text.contains("không đúng"), "{text}");
}

#[tokio::test]
async fn a_dropped_line_is_picked_up_by_itself_when_nothing_has_to_be_asked() {
    let s = server(Rules { steps: vec!["password"], ..Default::default() }, new_key(), None).await;
    let p = Person::new(&["dung"]);
    let c = Conn::open(vec![hop(&s)], &p).await.unwrap();
    c.close().await;
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert_eq!(c.exec("van chay", b"", S5).await.unwrap().out, b"van chay");
    assert_eq!((p.kinds(), s.log.logins.load(SeqCst)), (vec!["host_key".to_string(), "password".into()], 2));
}

#[tokio::test]
async fn thinking_too_long_does_not_lose_what_was_typed() {
    let s = server(Rules { steps: vec!["password"], grace_ms: Some(400), ..Default::default() }, new_key(), None).await;
    let p = Person::default();
    p.replies.lock().unwrap().push(("dung", 900));
    let c = Conn::open(vec![hop(&s)], &p).await;
    assert!(c.is_ok(), "{:?}", c.err());
    assert_eq!(p.kinds(), ["host_key", "password"], "not asked again");
}

#[tokio::test]
async fn wrong_answers_end_in_a_clear_message() {
    let (file, _) = key_file("unwanted", None);
    let s = server(Rules { steps: vec!["key"], ..Default::default() }, new_key(), None).await;
    let (c, text) = code(Conn::open(vec![Hop { keys: vec![file], ..hop(&s) }], &Person::new(&[])).await);
    assert!(c == "refused" && text.contains("chỉ nhận khóa SSH"), "{text}");
    let s = server(Rules { steps: vec!["password"], ..Default::default() }, new_key(), None).await;
    let p = Person::new(&["a", "b", "c", "d"]);
    let (c, text) = code(Conn::open(vec![hop(&s)], &p).await);
    assert!(c == "refused" && text.contains("không đúng") && p.kinds().len() == 4, "{text} {:?}", p.kinds());
    let l = listen().await;
    let shut = Server { port: l.local_addr().unwrap().port(), log: Default::default() };
    drop(l);
    assert_eq!(code(Conn::open(vec![hop(&shut)], &Person::new(&[])).await).0, "network");
}

#[tokio::test]
async fn many_keys_do_not_get_a_person_locked_out() {
    let keys: Vec<PathBuf> = (0..9).map(|i| key_file(&format!("many{i}"), None).0).collect();
    let s = server(Rules { steps: vec!["key"], ..Default::default() }, new_key(), None).await;
    code(Conn::open(vec![Hop { keys, ..hop(&s) }], &Person::new(&[])).await);
    assert_eq!(s.log.offered.load(SeqCst), 4);
}

#[tokio::test]
async fn through_another_machine() {
    let gate = server(Rules { steps: vec!["password"], ..Default::default() }, new_key(), None).await;
    let inner = server(Rules { steps: vec!["pam"], ..Default::default() }, new_key(), None).await;
    let p = Person::new(&["dung", "dung", "123456"]);
    let c = Conn::open(vec![hop(&gate), hop(&inner)], &p).await.unwrap();
    assert_eq!(c.exec("ben trong", b"", S5).await.unwrap().out, b"ben trong");
    assert_eq!(p.kinds(), ["host_key", "password", "host_key", "Password:", "Verification code:"]);
    let shut = Server { port: 1, log: Default::default() };
    let (code, text) = code(Conn::open(vec![hop(&gate), hop(&shut)], &Person::new(&["dung"])).await);
    assert!(code == "network" && text.contains("Máy trung gian"), "{text}");
}

#[tokio::test]
async fn a_server_that_allows_few_sessions_still_answers_everything() {
    let s = server(Rules { max_sessions: 2, ..Default::default() }, new_key(), None).await;
    let c = Arc::new(Conn::open(vec![hop(&s)], &Person::new(&[])).await.unwrap());
    let mut jobs = tokio::task::JoinSet::new();
    for i in 0..12 {
        let c = c.clone();
        jobs.spawn(async move { c.exec(&format!("lenh {i}"), b"", S5).await.unwrap().out });
    }
    let mut got: Vec<_> = jobs.join_all().await;
    got.sort();
    got.dedup();
    assert_eq!((got.len(), s.log.most_open.load(SeqCst)), (12, 2));
}

#[tokio::test]
async fn a_command_that_hangs_is_given_up_and_its_channel_closed() {
    let s = server(Rules::default(), new_key(), None).await;
    let c = Conn::open(vec![hop(&s)], &Person::new(&[])).await.unwrap();
    let e = c.exec("hang", b"", Duration::from_millis(300)).await.unwrap_err();
    assert_eq!(explain(&e).code, "timeout");
    assert_eq!(c.exec("tiep", b"", S5).await.unwrap().out, b"tiep");
    assert!(s.log.closed.load(SeqCst) >= 1);
}

#[tokio::test]
async fn old_algorithms_only_after_a_yes() {
    let old = Preferred { kex: vec![russh::kex::DH_G14_SHA1].into(), ..Default::default() };
    let s = server(Rules::default(), new_key(), Some(old)).await;
    let p = Person::new(&["yes"]);
    Conn::open(vec![hop(&s)], &p).await.unwrap();
    assert_eq!(p.kinds(), ["old_crypto", "host_key"]);
    assert_eq!(code(Conn::open(vec![hop(&s)], &Person::new(&["no"])).await).0, "cancelled");
}
