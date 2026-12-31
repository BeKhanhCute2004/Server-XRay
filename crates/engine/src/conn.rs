//! One login, shared by everything that talks to the server. Nothing is installed or left there.

use crate::login::{self, Asker, Line, Memory, Nobody, Question};
use crate::sshconf::Hop;
use crate::{fail, Fail};
use anyhow::{Context, Result};
use russh::client::Msg;
use russh::{Channel, ChannelMsg, ChannelReadHalf, ChannelWriteHalf, Pty, Sig};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use xray_core::win;
use zeroize::Zeroizing;

const MAX_OUTPUT: usize = 16 * 1024 * 1024;
/// Things open on the server at the same time, the terminal included. sshd allows ten unless told otherwise.
const LANES: usize = 4;

enum Sudo {
    /// NOPASSWD in sudoers
    Free,
    Password(Zeroizing<String>),
}

pub struct Conn {
    pub route: Vec<Hop>,
    pub banner: String,
    pub ip: Option<std::net::IpAddr>,
    windows: AtomicBool,
    /// On Windows: the account is an administrator, which the first scan tells.
    pub admin: AtomicBool,
    memory: tokio::sync::Mutex<Memory>,
    lines: tokio::sync::Mutex<Arc<Vec<Line>>>,
    gate: Arc<Semaphore>,
    /// Shrinks when the server turns out to allow fewer.
    lanes: AtomicUsize,
    /// Held for long by terminals
    held: Arc<AtomicUsize>,
    sudo: Mutex<Option<Sudo>>,
    /// What sudo alone takes. Half a minute where systemd-logind does not answer, and that comes on top of the time any work needs.
    lag: Mutex<Duration>,
    used: Mutex<Instant>,
}

#[derive(Default, Debug)]
pub struct Output {
    pub out: Vec<u8>,
    pub err: String,
    pub code: Option<u32>,
    pub took: Duration,
    /// Its time was up before the end. What had arrived by then is in `out`.
    pub cut: bool,
}

/// Closes the channel when the work is dropped half way, so the server ends the command too.
pub struct Writer {
    half: Option<ChannelWriteHalf<Msg>>,
    held: Option<Arc<AtomicUsize>>,
    lane: Option<OwnedSemaphorePermit>,
}
impl Writer {
    fn half(&self) -> &ChannelWriteHalf<Msg> {
        self.half.as_ref().unwrap()
    }
    /// Hands over a script, and says with `end` that nothing comes behind it.
    pub async fn script(&self, script: &[u8], end: bool) -> Result<()> {
        for part in script.chunks(32 * 1024) {
            self.send(part.to_vec()).await?;
        }
        if end {
            self.eof().await?;
        }
        Ok(())
    }
    pub async fn eof(&self) -> Result<()> {
        Ok(self.half().eof().await?)
    }
    pub async fn send(&self, data: Vec<u8>) -> Result<()> {
        Ok(self.half().data_bytes(data).await?)
    }
    pub async fn resize(&self, cols: u32, rows: u32) -> Result<()> {
        Ok(self.half().window_change(cols, rows, 0, 0).await?)
    }
}
impl Drop for Writer {
    fn drop(&mut self) {
        if let Some(h) = &self.held {
            h.fetch_sub(1, SeqCst);
        }
        if let (Some(h), lane, Ok(rt)) = (self.half.take(), self.lane.take(), tokio::runtime::Handle::try_current()) {
            rt.spawn(async move {
                let _ = h.signal(Sig::TERM).await;
                let _ = h.close().await;
                // Only now may the next one open, or the server would still count this one.
                drop(lane);
            });
        }
    }
}

fn lost() -> anyhow::Error {
    fail("network", "Mất kết nối giữa chừng.")
}

/// The words of dash, busybox and bash for "no more processes"
fn no_room(err: &str) -> bool {
    ["annot fork", "an't fork", "fork: "].iter().any(|x| err.contains(x))
}
fn crowded() -> anyhow::Error {
    fail(
        "refused",
        "Server không mở thêm được tiến trình nào (Cannot fork). Thường là tài khoản này đã chạm giới hạn ulimit -u, hoặc cả server đã hết RAM hay hết PID. Thử vào bằng root.",
    )
}

fn place(host: &str, port: u16) -> String {
    if host.contains(':') {
        format!("[{host}]:{port}")
    } else {
        format!("{host}:{port}")
    }
}
/// Nothing listens there.
pub fn nobody(host: &str, port: u16) -> anyhow::Error {
    fail("refused", format!("Server không nối được tới {}: ở đó không có gì trả lời.", place(host, port)))
}

impl Conn {
    pub async fn open(route: Vec<Hop>, ask: &dyn Asker) -> Result<Conn> {
        let mut memory = Memory::default();
        let lines = login::open(&route, &mut memory, ask).await?;
        Ok(Conn {
            banner: lines.last().map(|l| l.banner.clone()).unwrap_or_default(),
            ip: lines.last().and_then(|l| l.ip),
            windows: lines.last().is_some_and(|l| win::greets(&l.name)).into(),
            admin: false.into(),
            route,
            memory: tokio::sync::Mutex::new(memory),
            lines: tokio::sync::Mutex::new(Arc::new(lines)),
            gate: Arc::new(Semaphore::new(LANES)),
            lanes: AtomicUsize::new(LANES),
            held: Default::default(),
            sudo: Mutex::new(None),
            lag: Default::default(),
            used: Mutex::new(Instant::now()),
        })
    }

    pub fn target(&self) -> String {
        crate::sshconf::target(&self.route)
    }
    pub fn server(&self) -> &Hop {
        self.route.last().expect("a route ends at the server")
    }
    pub fn user(&self) -> &str {
        &self.server().user
    }
    pub fn name(&self) -> String {
        let h = self.server();
        format!("{}@{}{}", h.user, h.alias, if h.port == 22 { String::new() } else { format!(":{}", h.port) })
    }
    /// A Windows Server, which is asked in PowerShell.
    pub fn windows(&self) -> bool {
        self.windows.load(SeqCst)
    }
    /// Root is reached through sudo, not by logging in as root.
    pub fn by_sudo(&self) -> bool {
        self.sudo.lock().unwrap().is_some()
    }
    pub fn is_root(&self) -> bool {
        self.user() == "root" && !self.windows() || self.by_sudo() || self.admin.load(SeqCst)
    }

    /// Replaces a dead line. Several callers may notice at once; only the first one dials.
    async fn reopen(&self, dead: &Arc<Vec<Line>>, ask: &dyn Asker) -> Result<Arc<Vec<Line>>> {
        let mut now = self.lines.lock().await;
        if Arc::ptr_eq(&now, dead) {
            let mut m = self.memory.lock().await;
            *now = Arc::new(login::open(&self.route, &mut m, ask).await?);
            *self.used.lock().unwrap() = Instant::now();
        }
        Ok(now.clone())
    }

    /// Logs in again with a person at hand, after the server asked for something only they know.
    pub async fn relogin(&self, ask: &dyn Asker) -> Result<()> {
        self.memory.lock().await.fresh();
        let now = self.lines.lock().await.clone();
        self.reopen(&now, ask).await.map(|_| ())
    }

    async fn live(&self) -> Result<Arc<Vec<Line>>> {
        let now = self.lines.lock().await.clone();
        let last = now.last().context("no line")?;
        // A laptop that slept, or a VPN that changed, leaves a line that looks open but leads nowhere.
        let idle = last.worked.load(SeqCst) && self.used.lock().unwrap().elapsed() > Duration::from_secs(15);
        if last.handle.is_closed() || idle && tokio::time::timeout(Duration::from_secs(4), last.handle.send_ping()).await.is_err() {
            return self.reopen(&now, &Nobody).await;
        }
        *self.used.lock().unwrap() = Instant::now();
        Ok(now)
    }

    async fn channel(&self, wait: Duration) -> Result<(Channel<Msg>, OwnedSemaphorePermit)> {
        let taken = || fail("busy", "Server chỉ cho rất ít phiên cùng lúc (MaxSessions) và terminal đang giữ hết. Đóng terminal rồi thử lại.");
        let mut dialled = 0;
        for _ in 0..LANES + 2 {
            if self.held.load(SeqCst) >= self.lanes.load(SeqCst) {
                return Err(taken());
            }
            let lane = tokio::time::timeout(wait, self.gate.clone().acquire_owned())
                .await
                .map_err(|_| fail("busy", "Server đang bận trả lời các câu hỏi trước, thử lại sau một chút."))??;
            let line = self.live().await?;
            let last = line.last().unwrap();
            // Right after the login the server may still be busy letting it in. Another login would have to wait just as long.
            let fresh = !last.worked.load(SeqCst);
            let opened = tokio::time::timeout(if fresh { login::SLOW } else { Duration::from_secs(10) }, last.handle.channel_open_session()).await;
            if matches!(opened, Ok(Ok(_) | Err(russh::Error::ChannelOpenFailure(_)))) {
                last.worked.store(true, SeqCst);
            }
            match opened {
                Ok(Ok(ch)) => return Ok((ch, lane)),
                Ok(Err(russh::Error::ChannelOpenFailure(_))) => {
                    // The server allows fewer sessions than hoped for: carry on with one lane less.
                    if self.lanes.try_update(SeqCst, SeqCst, |n| (n > 1).then(|| n - 1)).is_ok() {
                        lane.forget();
                    } else {
                        tokio::time::sleep(Duration::from_millis(300)).await;
                    }
                }
                Err(_) if fresh => {
                    let s = login::SLOW.as_secs();
                    return Err(fail(
                        "network",
                        format!(
                            "Server cho đăng nhập nhưng sau {s} giây vẫn chưa mở phiên. Thường là systemd-logind, DNS hoặc LDAP trên đó trục trặc."
                        ),
                    ));
                }
                _ if dialled < 2 => {
                    dialled += 1;
                    self.reopen(&line, &Nobody).await?;
                }
                _ => break,
            }
        }
        Err(fail("refused", "Server cho đăng nhập nhưng không cho mở phiên chạy lệnh."))
    }

    /// Runs one command and collects what it says. Never tried twice: the command may change something.
    pub async fn exec(&self, command: &str, stdin: &[u8], limit: Duration) -> Result<Output> {
        let (ch, lane) = self.channel(limit).await?;
        let o = self.collect(ch, lane, command, stdin, limit).await?;
        if o.cut {
            return Err(fail("timeout", format!("Server chưa trả lời xong sau {} giây nên đã dừng.", limit.as_secs())));
        }
        Ok(o)
    }

    async fn collect(&self, ch: Channel<Msg>, lane: OwnedSemaphorePermit, command: &str, stdin: &[u8], limit: Duration) -> Result<Output> {
        let (mut read, write) = ch.split();
        let w = Writer { half: Some(write), held: None, lane: Some(lane) };
        let (mut o, start) = (Output::default(), Instant::now());
        let work = async {
            w.half().exec(true, command).await?;
            // Both ways at once: a command may start to answer before it has read everything.
            let feed = async {
                for part in stdin.chunks(32 * 1024) {
                    if w.half().data_bytes(part.to_vec()).await.is_err() {
                        break;
                    }
                }
                // OpenSSH for Windows gets stuck over the end of the input, so there the script says itself where it ends.
                if !self.windows() {
                    let _ = w.half().eof().await;
                }
                std::future::pending::<()>().await
            };
            let drain = async {
                loop {
                    let next = read.wait();
                    // What the command has started may keep the channel open long after the command itself has ended.
                    let m = if o.code.is_some() { tokio::time::timeout(Duration::from_millis(1500), next).await.unwrap_or(None) } else { next.await };
                    let Some(m) = m else { break };
                    match m {
                        ChannelMsg::Data { data } => {
                            o.out.extend_from_slice(&data);
                            if o.out.len() > MAX_OUTPUT {
                                return Err(fail("too_big", format!("Kết quả vượt quá {} MB nên đã dừng.", MAX_OUTPUT / 1024 / 1024)));
                            }
                        }
                        ChannelMsg::ExtendedData { data, .. } if o.err.len() < 4096 => o.err.push_str(&String::from_utf8_lossy(&data)),
                        ChannelMsg::ExitStatus { exit_status } => o.code = Some(exit_status),
                        ChannelMsg::ExitSignal { .. } => o.code = o.code.or(Some(255)),
                        ChannelMsg::Failure => return Err(fail("refused", "Server không cho tài khoản này chạy lệnh.")),
                        _ => {}
                    }
                }
                Ok(())
            };
            tokio::select! { r = drain => r, _ = feed => Ok(()) }
        };
        match tokio::time::timeout(limit, work).await {
            Ok(r) => r?,
            // bash keeps trying for a quarter of a minute before it says so.
            Err(_) if no_room(&o.err) => return Err(crowded()),
            Err(_) => o.cut = true,
        }
        o.took = start.elapsed();
        *self.used.lock().unwrap() = Instant::now();
        Ok(o)
    }

    /// `command` as root when this session has been given sudo, with what has to be typed before its own input.
    pub fn as_root(&self, command: &str, stdin: &[u8]) -> (String, Zeroizing<Vec<u8>>) {
        match &*self.sudo.lock().unwrap() {
            // -k: neither uses nor leaves a remembered login on the server.
            Some(Sudo::Password(p)) => (format!("sudo -k -S -p '' {command}"), Zeroizing::new([p.as_bytes(), b"\n", stdin].concat())),
            Some(Sudo::Free) => (format!("sudo -n {command}"), Zeroizing::new(stdin.to_vec())),
            None => (command.to_string(), Zeroizing::new(stdin.to_vec())),
        }
    }

    /// What has to be run on the server for a script, and what it reads.
    pub fn scripted(&self, script: &[u8], heavy: bool) -> (String, Zeroizing<Vec<u8>>) {
        if self.windows() {
            return (win::boot(script), Zeroizing::new(script.to_vec()));
        }
        self.as_root(if heavy { "nice -n 19 sh -s" } else { "sh -s" }, script)
    }

    /// Runs one read-only script, which travels over stdin. `heavy`: it walks through many files, so everything else on the server goes first.
    /// `whole` says whether an answer came to its end. One that did not is asked for once more, since reading twice does no harm.
    pub async fn run(&self, script: &[u8], limit: Duration, heavy: bool, whole: impl Fn(&[u8]) -> bool) -> Result<Output> {
        let (command, stdin) = self.scripted(script, heavy);
        let limit = limit + *self.lag.lock().unwrap() * 2;
        let once = async || {
            let (ch, lane) = self.channel(limit).await?;
            self.collect(ch, lane, &command, &stdin, limit).await
        };
        let mut o = once().await;
        let again = match &o {
            Err(e) => e.downcast_ref::<Fail>().is_none(),
            Ok(o) => !o.cut && !whole(&o.out) && !no_room(&o.err),
        };
        if again {
            let second = once().await;
            // The better one of the two
            let size = |o: &Result<Output>| o.as_ref().map_or(0, |o| o.out.len());
            if matches!(&second, Ok(s) if whole(&s.out)) || size(&second) >= size(&o) {
                o = second;
            }
        }
        let o = o.map_err(|e| if e.downcast_ref::<Fail>().is_some() { e } else { lost() })?;
        if o.code != Some(0) && no_room(&o.err) {
            return Err(crowded());
        }
        // Another SSH server on Windows does not always say in its first line where it runs.
        if o.out.is_empty() && !self.windows() && win::stranger(&o.err) {
            self.windows.store(true, SeqCst);
            return Err(fail("windows", "Đây là máy Windows."));
        }
        if o.out.is_empty() && o.cut {
            return Err(fail("timeout", format!("Server chưa trả lời gì sau {} giây nên đã dừng.", limit.as_secs())));
        }
        if o.out.is_empty() {
            let why = o.err.trim();
            return Err(fail(
                "refused",
                format!(
                    "Server không trả về gì. Tài khoản này có thể không được phép chạy lệnh{}",
                    if why.is_empty() { ".".into() } else { format!(": {why}") }
                ),
            ));
        }
        Ok(o)
    }

    /// Lets this session read and act as root through sudo.
    pub async fn elevate(&self, ask: &dyn Asker) -> Result<()> {
        if self.is_root() {
            return Ok(());
        }
        let none = || Err(fail("refused", "Windows không có sudo. Muốn thấy đủ thì đăng nhập bằng tài khoản trong nhóm Administrators."));
        if self.windows() {
            return none();
        }
        let limit = login::SLOW;
        let r = self.exec("sudo -n true", b"", limit).await?;
        if win::stranger(&r.err) {
            self.windows.store(true, SeqCst);
            return none();
        }
        if r.code == Some(0) {
            *self.lag.lock().unwrap() = r.took;
            *self.sudo.lock().unwrap() = Some(Sudo::Free);
            return Ok(());
        }
        if r.code == Some(127) || r.err.contains("not found") {
            return Err(fail("refused", "Server này không có lệnh sudo."));
        }
        let user = self.user().to_string();
        // The last one is how the sudo of Ubuntu 26.04 says it, before it asks for any password.
        let barred = |e: &str| ["sudoers", "not allowed", "may not run", "afraid I can't"].iter().any(|w| e.contains(w));
        let no = || fail("refused", format!("User {user} không được dùng sudo trên server này."));
        if barred(&r.err) {
            return Err(no());
        }
        for n in 0..3 {
            let q = Question::Sudo { host: self.server().host.clone(), user: user.clone(), again: n > 0 };
            let p = Zeroizing::new(ask.ask(q).await?.into_iter().next().unwrap_or_default());
            if p.is_empty() {
                return Err(fail("cancelled", "Đã bỏ qua sudo."));
            }
            let r = self.exec("sudo -k -S -p '' true", format!("{}\n", *p).as_bytes(), limit).await?;
            if r.code == Some(0) {
                *self.lag.lock().unwrap() = r.took;
                *self.sudo.lock().unwrap() = Some(Sudo::Password(p));
                return Ok(());
            }
            let e = r.err.trim();
            if barred(e) {
                return Err(no());
            }
            if e.contains("tty") {
                return Err(fail(
                    "refused",
                    "Server bắt sudo phải chạy từ terminal (requiretty). Đăng nhập thẳng bằng user có quyền, hoặc xem với quyền thường.",
                ));
            }
        }
        Err(fail("refused", "Mật khẩu sudo không đúng."))
    }
    pub fn drop_root(&self) {
        *self.sudo.lock().unwrap() = None;
        *self.lag.lock().unwrap() = Duration::ZERO;
    }

    /// A command that stays for long: a terminal, or a file on its way. It keeps one lane until it is over, and one is always left to scan with.
    async fn stay(&self, command: &str, size: Option<(u32, u32)>) -> Result<(ChannelReadHalf, Writer)> {
        let (held, lanes) = (self.held.load(SeqCst), self.lanes.load(SeqCst));
        if held > 0 && held + 1 >= lanes {
            return Err(fail(
                "busy",
                format!("Đang mở {held} terminal hay lượt truyền file, mở thêm nữa thì không còn chỗ để quét. Đóng bớt một cái rồi thử lại."),
            ));
        }
        let (ch, lane) = self.channel(Duration::from_secs(20)).await?;
        if let Some((cols, rows)) = size {
            ch.request_pty(true, "xterm-256color", cols, rows, 0, 0, &[(Pty::IUTF8, 1)]).await?;
        }
        ch.exec(true, command).await?;
        let (read, write) = ch.split();
        self.held.fetch_add(1, SeqCst);
        Ok((read, Writer { half: Some(write), held: Some(self.held.clone()), lane: Some(lane) }))
    }
    pub async fn shell(&self, command: &str, cols: u32, rows: u32) -> Result<(ChannelReadHalf, Writer)> {
        self.stay(command, Some((cols, rows))).await
    }
    pub async fn pipe(&self, command: &str) -> Result<(ChannelReadHalf, Writer)> {
        self.stay(command, None).await
    }

    /// Whether anything answers there. OpenSSH on Windows says yes before it knows, and hangs up right after when nobody was there.
    pub async fn answers(&self, host: &str, port: u16) -> Result<()> {
        let mut ch = self.reach(host, port).await?;
        let hangs_up = async {
            loop {
                match ch.wait().await {
                    None | Some(ChannelMsg::Eof | ChannelMsg::Close) => return true,
                    Some(ChannelMsg::Data { .. }) => return false,
                    _ => {}
                }
            }
        };
        // Whoever waits for us to speak first says nothing, so silence is a good sign.
        if self.windows() && tokio::time::timeout(Duration::from_millis(400), hangs_up).await == Ok(true) {
            return Err(nobody(host, port));
        }
        Ok(())
    }
    /// A connection the server makes for this computer, to a port of its own or to another machine.
    pub async fn reach(&self, host: &str, port: u16) -> Result<Channel<Msg>> {
        let mut again = true;
        loop {
            let line = self.live().await?;
            let open = line.last().unwrap().handle.channel_open_direct_tcpip(host, port.into(), "127.0.0.1", 0);
            match tokio::time::timeout(Duration::from_secs(10), open).await {
                Ok(Ok(ch)) => {
                    *self.used.lock().unwrap() = Instant::now();
                    return Ok(ch);
                }
                Ok(Err(russh::Error::ChannelOpenFailure(russh::ChannelOpenFailure::AdministrativelyProhibited))) => {
                    return Err(fail(
                        "refused",
                        "SSH trên server này không cho chuyển tiếp port. Xem AllowTcpForwarding, DisableForwarding và PermitOpen trong sshd_config.",
                    ))
                }
                Ok(Err(russh::Error::ChannelOpenFailure(_))) => {
                    return Err(nobody(host, port));
                }
                Err(_) => {
                    return Err(fail("timeout", format!("Server gọi {} mà 10 giây không ai trả lời. Thường là tường lửa chặn.", place(host, port))))
                }
                Ok(Err(_)) if again => {
                    again = false;
                    self.reopen(&line, &Nobody).await?;
                }
                Ok(Err(_)) => return Err(lost()),
            }
        }
    }

    pub async fn close(&self) {
        let lines = self.lines.lock().await.clone();
        for l in lines.iter().rev() {
            let _ = l.handle.disconnect(russh::Disconnect::ByApplication, "", "").await;
        }
    }
}
