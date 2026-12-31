//! Getting into one machine: the line to it, its identity, then keys, agent, passwords and one-time codes.
//! Whatever has to be asked goes through an `Asker`: a dialog in the app, the terminal for the command line.

use crate::sshconf::{home, Hop};
use crate::{fail, Fail};
use anyhow::{anyhow, Context, Result};
use russh::client::{self, AuthResult, Handle, KeyboardInteractiveAuthResponse as Kbd};
use russh::keys::agent::{client::AgentClient, AgentIdentity};
use russh::keys::ssh_key::{Certificate, PrivateKey, PublicKey};
use russh::keys::{known_hosts, Algorithm, HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::{cipher, kex, mac, MethodKind, Preferred};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::path::{Path, PathBuf};
use std::pin::Pin;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite};
use zeroize::Zeroizing;

/// sshd hangs up after six refused tries, and tools such as fail2ban count them. Leaves room for a password.
const MAX_KEYS: usize = 4;
/// How long a server may take over one step. With a broken systemd-logind, DNS or LDAP it needs 25 seconds and more to let somebody in, and
/// it is just the server that somebody wants to look at. After 80 seconds of silence the line itself gives up.
pub const SLOW: Duration = Duration::from_secs(75);
/// An overloaded server takes the connection at once, and may need long to say who it is.
const GREETING: Duration = Duration::from_secs(45);

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Prompt {
    pub text: String,
    /// False: hide what is typed
    pub echo: bool,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum Question {
    /// Answer "save" to remember the key, "once" to trust it until this window closes.
    HostKey {
        host: String,
        port: u16,
        algorithm: String,
        fingerprint: String,
    },
    /// Answer "yes" to use algorithms that are no longer considered safe.
    OldCrypto {
        host: String,
        what: String,
    },
    /// An empty answer leaves this key aside.
    Passphrase {
        host: String,
        path: String,
        again: bool,
    },
    Password {
        host: String,
        user: String,
        again: bool,
    },
    /// Asked by the server itself, one-time codes for example.
    Prompts {
        host: String,
        user: String,
        title: String,
        text: String,
        prompts: Vec<Prompt>,
        again: bool,
    },
    Sudo {
        host: String,
        user: String,
        again: bool,
    },
}

pub type Answer = Pin<Box<dyn Future<Output = Result<Vec<String>>> + Send>>;
pub trait Asker: Send + Sync {
    /// An error means the person gave up, or nobody is there to answer.
    fn ask(&self, q: Question) -> Answer;
}
/// Used when a dropped line is picked up again: only what is already known may be used.
pub struct Nobody;
impl Asker for Nobody {
    fn ask(&self, _: Question) -> Answer {
        Box::pin(async { Err(fail("login", "Kết nối đã rớt và server đòi đăng nhập lại.")) })
    }
}

/// What was needed to get in. Lives in memory only, and lets a dropped line be picked up again.
#[derive(Default)]
pub struct Memory {
    keys: HashMap<PathBuf, Arc<PrivateKey>>,
    hops: Vec<HopMemory>,
}
#[derive(Default)]
struct HopMemory {
    pinned: Vec<PublicKey>,
    old_crypto: bool,
    password: Option<Zeroizing<String>>,
    /// Keys the server has refused, by fingerprint, so they are not offered twice.
    refused: HashSet<String>,
    /// What the server accepted last time, tried first next time.
    worked: HashSet<String>,
    /// Offers to ask its own questions and then refuses without asking any, as OpenSSH for Windows does.
    mute: bool,
}
impl Memory {
    /// Forgets what the server refused, for a new try by a person.
    pub fn fresh(&mut self) {
        for h in &mut self.hops {
            h.refused.clear();
        }
    }
}

#[derive(Default)]
struct Seen {
    refused: Option<Refusal>,
    banner: String,
    /// The first line of the server, before anything is encrypted: "SSH-2.0-OpenSSH_for_Windows_9.5"
    name: String,
}
#[derive(Clone)]
enum Refusal {
    Unknown(PublicKey),
    Changed(PublicKey),
    Revoked,
    Certificate,
}

pub struct Watch {
    host: String,
    port: u16,
    files: Vec<PathBuf>,
    pinned: Vec<PublicKey>,
    seen: Arc<Mutex<Seen>>,
}

fn known_files(hop: &Hop) -> Vec<PathBuf> {
    let mut v = hop.known_hosts.clone();
    if v.is_empty() {
        v = home().map(|h| vec![h.join(".ssh/known_hosts"), h.join(".ssh/known_hosts2")]).unwrap_or_default();
    }
    #[cfg(windows)]
    v.push(PathBuf::from(std::env::var_os("PROGRAMDATA").unwrap_or_default()).join("ssh/ssh_known_hosts"));
    #[cfg(not(windows))]
    v.push("/etc/ssh/ssh_known_hosts".into());
    v
}
fn known_name(hop: &Hop) -> (String, u16) {
    hop.key_alias.clone().map(|a| (a, 22)).unwrap_or_else(|| (hop.host.to_lowercase(), hop.port))
}
fn known_keys(files: &[PathBuf], host: &str, port: u16) -> Vec<PublicKey> {
    files.iter().flat_map(|f| known_hosts::known_host_keys_path(host, port, f).unwrap_or_default()).map(|x| x.1).collect()
}
/// `@revoked` lines, which the library leaves out.
fn revoked(files: &[PathBuf], key: &PublicKey) -> bool {
    let blob = key.to_openssh().ok().and_then(|s| s.split(' ').nth(1).map(String::from)).unwrap_or_default();
    files
        .iter()
        .filter_map(|f| std::fs::read_to_string(f).ok())
        .any(|t| t.lines().any(|l| l.starts_with("@revoked") && !blob.is_empty() && l.contains(&blob)))
}

impl client::Handler for Watch {
    type Error = anyhow::Error;

    async fn check_server_key(&mut self, key: &PublicKeyOrCertificate) -> Result<bool> {
        let verdict = match key {
            PublicKeyOrCertificate::PublicKey { key, .. } => {
                let known = known_keys(&self.files, &self.host, self.port);
                if revoked(&self.files, key) {
                    Some(Refusal::Revoked)
                } else if known.iter().chain(&self.pinned).any(|k| k.key_data() == key.key_data()) {
                    None
                } else if known.iter().any(|k| k.algorithm() == key.algorithm()) {
                    Some(Refusal::Changed(key.clone()))
                } else {
                    Some(Refusal::Unknown(key.clone()))
                }
            }
            _ => Some(Refusal::Certificate),
        };
        let ok = verdict.is_none();
        self.seen.lock().unwrap().refused = verdict;
        Ok(ok)
    }

    async fn auth_banner(&mut self, banner: &str, _: &mut client::Session) -> Result<()> {
        let mut s = self.seen.lock().unwrap();
        if s.banner.len() < 4000 {
            s.banner.push_str(banner);
        }
        Ok(())
    }
}

/// One open line, with whatever carries it.
pub struct Line {
    pub handle: Handle<Watch>,
    pub banner: String,
    /// What the server calls itself: "SSH-2.0-OpenSSH_9.6p1 Ubuntu-3ubuntu13"
    pub name: String,
    /// The address at the other end, where that is known: only the machine in between can tell what it made of a name.
    pub ip: Option<std::net::IpAddr>,
    /// Something has been opened on it, so the server is done with letting this login in.
    pub worked: AtomicBool,
    /// The program from ProxyCommand; it ends with the line.
    _proxy: Option<tokio::process::Child>,
}

fn algorithms(hop: &Hop, old: bool) -> Preferred {
    let mut p = Preferred::default();
    let files = known_files(hop);
    let (host, port) = known_name(hop);
    let known: Vec<Algorithm> = known_keys(&files, &host, port).iter().map(|k| k.algorithm()).collect();
    let mut keys = p.key.to_vec();
    if old {
        p.kex = p.kex.iter().copied().chain([kex::DH_GEX_SHA1, kex::DH_G14_SHA1, kex::DH_G1_SHA1]).collect();
        p.cipher = p.cipher.iter().copied().chain([cipher::AES_256_CBC, cipher::AES_192_CBC, cipher::AES_128_CBC]).collect();
        p.mac = p.mac.iter().copied().chain([mac::HMAC_SHA1_ETM, mac::HMAC_SHA1]).collect();
        if !keys.contains(&Algorithm::Rsa { hash: None }) {
            keys.push(Algorithm::Rsa { hash: None });
        }
    }
    // Ask for a kind of key that is already known, or a server seen before would look like a new one.
    keys.sort_by_key(|k| !known.iter().any(|x| x == k || x.clone().is_rsa() && k.clone().is_rsa()));
    p.key = keys.into();
    if hop.compress {
        p.compression = p.compression.iter().rev().copied().collect();
    }
    p
}

/// Tries every address of a name, a new one each 300 ms, so one dead address does not hold everything up.
async fn tcp(host: &str, port: u16, limit: Duration) -> Result<tokio::net::TcpStream> {
    let place = format!("{host}:{port}");
    let work = async {
        let mut all: Vec<_> =
            tokio::net::lookup_host((host, port)).await.map_err(|_| fail("network", format!("Không tìm thấy máy nào tên {host}.")))?.collect();
        // First addresses of both families early on.
        all.sort_by_key(|a| a.is_ipv4());
        let six = all.partition_point(|a| a.is_ipv6());
        let (v6, v4) = all.split_at(six);
        let mut order = Vec::new();
        for i in 0..v6.len().max(v4.len()) {
            order.extend(v6.get(i).into_iter().chain(v4.get(i)));
        }
        let mut set = tokio::task::JoinSet::new();
        for (i, a) in order.into_iter().take(8).copied().enumerate() {
            set.spawn(async move {
                tokio::time::sleep(Duration::from_millis(300 * i as u64)).await;
                tokio::net::TcpStream::connect(a).await
            });
        }
        let mut last = None;
        while let Some(r) = set.join_next().await {
            match r {
                Ok(Ok(s)) => return Ok(s),
                Ok(Err(e)) => last = Some(e),
                Err(_) => {}
            }
        }
        let text = match last.as_ref().map(|e| e.kind()) {
            Some(std::io::ErrorKind::ConnectionRefused) => format!(
                "{place} từ chối kết nối: sshd chưa chạy, sai port, hoặc firewall chặn. Nếu là Windows Server thì cần bật OpenSSH Server trước."
            ),
            Some(std::io::ErrorKind::NetworkUnreachable | std::io::ErrorKind::HostUnreachable) => {
                format!("Không có đường mạng tới {place}. Kiểm tra VPN hoặc địa chỉ.")
            }
            _ => format!("Không nối được tới {place}: {}", last.map(|e| e.to_string()).unwrap_or_default()),
        };
        Err(fail("network", text))
    };
    let s = tokio::time::timeout(limit, work)
        .await
        .map_err(|_| fail("network", format!("{place} không trả lời trong {} giây: máy tắt, sai địa chỉ, hoặc firewall chặn.", limit.as_secs())))??;
    let _ = s.set_nodelay(true);
    Ok(s)
}

/// The two ends of a program, as one stream.
struct Pipe(tokio::process::ChildStdout, tokio::process::ChildStdin);
impl AsyncRead for Pipe {
    fn poll_read(mut self: Pin<&mut Self>, cx: &mut std::task::Context<'_>, b: &mut tokio::io::ReadBuf<'_>) -> std::task::Poll<std::io::Result<()>> {
        Pin::new(&mut self.0).poll_read(cx, b)
    }
}
impl AsyncWrite for Pipe {
    fn poll_write(mut self: Pin<&mut Self>, cx: &mut std::task::Context<'_>, b: &[u8]) -> std::task::Poll<std::io::Result<usize>> {
        Pin::new(&mut self.1).poll_write(cx, b)
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut std::task::Context<'_>) -> std::task::Poll<std::io::Result<()>> {
        Pin::new(&mut self.1).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut std::task::Context<'_>) -> std::task::Poll<std::io::Result<()>> {
        Pin::new(&mut self.1).poll_shutdown(cx)
    }
}

/// Listens in on the first line, which nothing else tells about later.
struct Ear<S>(S, Arc<Mutex<Seen>>, bool);
impl<S: AsyncRead + Unpin> AsyncRead for Ear<S> {
    fn poll_read(mut self: Pin<&mut Self>, cx: &mut std::task::Context<'_>, b: &mut tokio::io::ReadBuf<'_>) -> std::task::Poll<std::io::Result<()>> {
        let before = b.filled().len();
        let r = Pin::new(&mut self.0).poll_read(cx, b);
        if !self.2 {
            let mut seen = self.1.lock().unwrap();
            // A server may say other things first; the line that counts starts with SSH-.
            seen.name.push_str(&String::from_utf8_lossy(&b.filled()[before..]));
            let line = seen.name.split_inclusive('\n').find(|l| l.starts_with("SSH-") && l.ends_with('\n')).map(|l| l.trim().to_string());
            let done = line.is_some() || seen.name.len() > 8000;
            if done {
                seen.name = line.unwrap_or_default();
            }
            drop(seen);
            self.2 = done;
        }
        r
    }
}
impl<S: AsyncWrite + Unpin> AsyncWrite for Ear<S> {
    fn poll_write(mut self: Pin<&mut Self>, cx: &mut std::task::Context<'_>, b: &[u8]) -> std::task::Poll<std::io::Result<usize>> {
        Pin::new(&mut self.0).poll_write(cx, b)
    }
    fn poll_flush(mut self: Pin<&mut Self>, cx: &mut std::task::Context<'_>) -> std::task::Poll<std::io::Result<()>> {
        Pin::new(&mut self.0).poll_flush(cx)
    }
    fn poll_shutdown(mut self: Pin<&mut Self>, cx: &mut std::task::Context<'_>) -> std::task::Poll<std::io::Result<()>> {
        Pin::new(&mut self.0).poll_shutdown(cx)
    }
}

async fn shake<S>(config: Arc<client::Config>, stream: S, watch: Watch, place: &str, limit: Duration) -> Result<Handle<Watch>>
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let stream = Ear(stream, watch.seen.clone(), false);
    tokio::time::timeout(limit, client::connect_stream(config, stream, watch)).await.map_err(|_| {
        let s = limit.as_secs();
        fail("network", format!("{place} nhận kết nối nhưng sau {s} giây vẫn chưa bắt tay SSH xong: server quá tải, hoặc đây không phải port SSH."))
    })?
}

async fn dial(hop: &Hop, via: Option<&Line>, m: &HopMemory, seen: &Arc<Mutex<Seen>>) -> Result<Line> {
    let (host, port) = known_name(hop);
    let limit = Duration::from_secs(hop.timeout);
    let watch = Watch { host, port, files: known_files(hop), pinned: m.pinned.clone(), seen: seen.clone() };
    let config = Arc::new(client::Config {
        client_id: russh::SshId::Standard(concat!("SSH-2.0-ServerXray_", env!("CARGO_PKG_VERSION")).into()),
        keepalive_interval: Some(Duration::from_secs(20)),
        nodelay: true,
        preferred: algorithms(hop, m.old_crypto),
        ..Default::default()
    });
    let place = format!("{}:{}", hop.host, hop.port);
    let mut proxy = None;
    let mut ip = hop.host.parse().ok();
    let work = async {
        if let Some(l) = via {
            let open = l.handle.channel_open_direct_tcpip(hop.host.clone(), hop.port.into(), "127.0.0.1", 0);
            // The clock starts when the machine in between answers at all: it can be the one that is slow to let people in.
            let late = async {
                let _ = tokio::time::timeout(SLOW, l.handle.send_ping()).await;
                tokio::time::sleep(limit + Duration::from_secs(5)).await;
            };
            let opened = tokio::select! {
                r = open => r,
                _ = late => return Err(fail("network", format!("Máy trung gian không nối được tới {place}: không có trả lời."))),
            };
            let ch = opened.map_err(|e| {
                fail(
                    "network",
                    match e {
                        russh::Error::ChannelOpenFailure(russh::ChannelOpenFailure::AdministrativelyProhibited) => {
                            format!("Máy trung gian không cho đi tiếp tới {place} (AllowTcpForwarding đang tắt).")
                        }
                        russh::Error::ChannelOpenFailure(_) => format!("Máy trung gian không nối được tới {place}."),
                        e => format!("Máy trung gian không nối được tới {place}: {e}"),
                    },
                )
            })?;
            shake(config, ch.into_stream(), watch, &place, GREETING).await
        } else if let Some(cmd) = &hop.proxy {
            #[cfg(windows)]
            let mut c = {
                let mut c = tokio::process::Command::new("cmd");
                // The line as it stands, quotes and all, and no console window (CREATE_NO_WINDOW).
                c.raw_arg(format!("/D /S /C \"{cmd}\"")).creation_flags(0x0800_0000);
                c
            };
            #[cfg(not(windows))]
            let mut c = {
                let mut c = tokio::process::Command::new("sh");
                // As OpenSSH does: the shell is replaced, so ending the program ends all of it.
                c.arg("-c").arg(format!("exec {cmd}"));
                c
            };
            c.stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null()).kill_on_drop(true);
            let mut child = c.spawn().map_err(|e| fail("network", format!("Không chạy được ProxyCommand: {e}")))?;
            let pipe = Pipe(child.stdout.take().unwrap(), child.stdin.take().unwrap());
            proxy = Some(child);
            shake(config, pipe, watch, &place, limit + GREETING).await
        } else {
            let line = tcp(&hop.host, hop.port, limit).await?;
            ip = line.peer_addr().ok().map(|a| a.ip().to_canonical());
            shake(config, line, watch, &place, GREETING).await
        }
    };
    let r = work.await;
    if let Some(r) = seen.lock().unwrap().refused.clone() {
        return Err(anyhow!(NotTrusted(r)));
    }
    let handle = r.map_err(|e| match e.downcast_ref::<russh::Error>() {
        Some(russh::Error::NoCommonAlgo { .. }) => e,
        _ if e.downcast_ref::<Fail>().is_some() => e,
        _ if hop.proxy.is_some() => fail("network", format!("ProxyCommand không mở được đường tới {place}: {e}")),
        _ => fail("network", format!("{place} đóng kết nối lúc bắt tay SSH: {e}")),
    })?;
    let name = seen.lock().unwrap().name.clone();
    Ok(Line { handle, banner: String::new(), name, ip, worked: false.into(), _proxy: proxy })
}

#[derive(Clone)]
struct NotTrusted(Refusal);
impl std::fmt::Debug for NotTrusted {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "host key không được tin")
    }
}
impl std::fmt::Display for NotTrusted {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "host key không được tin")
    }
}
impl std::error::Error for NotTrusted {}

fn print_of(k: &PublicKey) -> String {
    k.fingerprint(HashAlg::Sha256).to_string()
}

/// Opens every machine on the way, each through the one before it.
pub async fn open(route: &[Hop], m: &mut Memory, ask: &dyn Asker) -> Result<Vec<Line>> {
    let mut lines: Vec<Line> = Vec::new();
    m.hops.resize_with(route.len(), Default::default);
    for (i, hop) in route.iter().enumerate() {
        let mut dropped = 0;
        let line = loop {
            let mut line = greet(hop, lines.last(), &mut m.hops[i], ask).await?;
            let seen = line.1;
            match enter(&mut line.0.handle, hop, &mut m.hops[i], &mut m.keys, ask, dropped > 0).await? {
                Entry::In => {
                    line.0.banner = std::mem::take(&mut seen.lock().unwrap().banner).trim().to_string();
                    break line.0;
                }
                // The server hung up while a person was still typing. What was typed is remembered.
                Entry::Dropped if dropped < 3 => dropped += 1,
                Entry::Dropped => return Err(fail("login", format!("{} liên tục đóng kết nối giữa lúc đăng nhập.", hop.host))),
            }
        };
        lines.push(line);
    }
    Ok(lines)
}

/// Connects and settles who the server is.
async fn greet(hop: &Hop, via: Option<&Line>, m: &mut HopMemory, ask: &dyn Asker) -> Result<(Line, Arc<Mutex<Seen>>)> {
    let host = hop.host.clone();
    for _ in 0..4 {
        let seen = Arc::new(Mutex::new(Seen::default()));
        let e = match dial(hop, via, m, &seen).await {
            Ok(l) => return Ok((l, seen)),
            Err(e) => e,
        };
        if let Some(russh::Error::NoCommonAlgo { theirs, .. }) = e.downcast_ref::<russh::Error>() {
            let what = theirs.join(", ");
            if m.old_crypto {
                return Err(fail("network", format!("{host} chỉ biết các kiểu mã hóa mà bản này không hỗ trợ: {what}")));
            }
            if ask.ask(Question::OldCrypto { host: host.clone(), what }).await?.first().map(String::as_str) != Some("yes") {
                return Err(fail("cancelled", "Đã dừng: server chỉ có kiểu mã hóa cũ."));
            }
            m.old_crypto = true;
            continue;
        }
        let Some(NotTrusted(why)) = e.downcast_ref::<NotTrusted>().cloned() else { return Err(e) };
        match why {
            Refusal::Unknown(k) => {
                let (algorithm, fingerprint) = (k.algorithm().to_string(), print_of(&k));
                let a = ask.ask(Question::HostKey { host: host.clone(), port: hop.port, algorithm, fingerprint }).await?;
                match a.first().map(String::as_str) {
                    Some("save") => {
                        let (name, port) = known_name(hop);
                        let file = known_files(hop).into_iter().next().context("không biết thư mục home ở đâu")?;
                        known_hosts::learn_known_hosts_path(&name, port, &k, &file).with_context(|| format!("không ghi được {}", file.display()))?;
                    }
                    Some("once") => {}
                    _ => return Err(fail("cancelled", "Đã dừng vì host key chưa được tin.")),
                }
                m.pinned.push(k);
            }
            Refusal::Changed(k) => {
                let file = known_files(hop).into_iter().next().unwrap_or_default();
                return Err(fail(
                    "host_key",
                    format!(
                        "Host key của {host} KHÁC với lần trước. Có thể server vừa cài lại, hoặc có người đứng giữa. Khóa nhận được: {}. Hỏi người quản lý server; nếu đúng là đổi thật thì xóa dòng cũ bằng: ssh-keygen -R \"{}\" -f \"{}\"",
                        print_of(&k),
                        if hop.port == 22 { host.clone() } else { format!("[{host}]:{}", hop.port) },
                        file.display()
                    ),
                ));
            }
            Refusal::Revoked => return Err(fail("host_key", format!("Khóa của {host} đã bị đánh dấu @revoked trong known_hosts."))),
            Refusal::Certificate => return Err(fail("host_key", format!("{host} chỉ đưa ra host certificate, bản này chưa kiểm được loại đó."))),
        }
    }
    Err(fail("host_key", format!("{host} đổi host key liên tục giữa các lần kết nối.")))
}

enum Entry {
    In,
    Dropped,
}

#[derive(Clone)]
enum Key {
    Agent(Box<AgentIdentity>),
    File(PathBuf),
    Cert(PathBuf, PathBuf),
}

/// Learns whether the server would take a key, before a person has to type its passphrase.
struct Probe;
#[derive(Debug)]
struct Welcome;
impl From<russh::SendError> for Welcome {
    fn from(_: russh::SendError) -> Self {
        Welcome
    }
}
impl russh::Signer for Probe {
    type Error = Welcome;
    async fn auth_sign(&mut self, _: &AgentIdentity, _: Option<HashAlg>, _: Vec<u8>) -> Result<Vec<u8>, Welcome> {
        Err(Welcome)
    }
}

type Agent = AgentClient<Box<dyn russh::keys::agent::client::AgentStream + Send + Unpin + 'static>>;
async fn agent(hop: &Hop) -> Option<Agent> {
    match hop.agent.as_deref() {
        Some("") => None,
        #[cfg(unix)]
        Some(p) => AgentClient::connect_uds(p).await.ok().map(|a| a.dynamic()),
        #[cfg(unix)]
        None => AgentClient::connect_env().await.ok().map(|a| a.dynamic()),
        #[cfg(windows)]
        p => {
            let mut a = AgentClient::connect_named_pipe(p.unwrap_or(r"\\.\pipe\openssh-ssh-agent")).await.ok().map(|a| a.dynamic());
            let full = match &mut a {
                Some(a) => a.request_identities().await.is_ok_and(|v| !v.is_empty()),
                None => false,
            };
            if full {
                return a;
            }
            // Nothing in there: the keys may be in Pageant, which comes with PuTTY.
            AgentClient::connect_pageant().await.ok().map(|a| a.dynamic()).or(a)
        }
    }
}

const PUTTY: &str = "PuTTY-User-Key-File-";
/// Whether a key file has to be opened with a passphrase.
fn sealed(text: &str) -> bool {
    match russh::keys::decode_secret_key(text, None) {
        Err(russh::keys::Error::KeyIsEncrypted) => true,
        // A PuTTY key says so in its own way.
        Err(_) => text.trim_start().starts_with(PUTTY) && !text.lines().any(|l| l.trim() == "Encryption: none"),
        Ok(_) => false,
    }
}

/// The public half: in the file itself for keys of PuTTY and for others made since 2014, otherwise in the .pub next to it.
fn public_half(p: &Path, text: &str) -> Option<PublicKey> {
    if text.trim_start().starts_with(PUTTY) {
        let mut l = text.lines().skip_while(|l| !l.starts_with("Public-Lines:"));
        let n = l.next()?.split_once(':')?.1.trim().parse().ok()?;
        return russh::keys::parse_public_key_base64(&l.take(n).map(str::trim).collect::<String>()).ok();
    }
    PrivateKey::from_openssh(text).ok().map(|k| k.public_key().clone()).or_else(|| {
        let mut n = p.as_os_str().to_owned();
        n.push(".pub");
        russh::keys::load_public_key(PathBuf::from(n)).ok()
    })
}

async fn timed<T>(f: impl Future<Output = T>) -> Result<T> {
    tokio::time::timeout(SLOW, f).await.map_err(|_| fail("network", format!("Server ngừng trả lời {} giây giữa lúc đăng nhập.", SLOW.as_secs())))
}

struct Doing<'a> {
    s: &'a mut Handle<Watch>,
    hop: &'a Hop,
    m: &'a mut HopMemory,
    keys: &'a mut HashMap<PathBuf, Arc<PrivateKey>>,
    ask: &'a dyn Asker,
    rsa: Option<Option<HashAlg>>,
    /// Why a key could not even be offered, for the message at the end
    notes: Vec<String>,
}

impl Doing<'_> {
    async fn hash(&mut self, k: &PublicKey) -> Result<Option<HashAlg>> {
        if !k.algorithm().is_rsa() {
            return Ok(None);
        }
        if self.rsa.is_none() {
            self.rsa = Some(timed(self.s.best_supported_rsa_hash()).await?.ok().flatten().flatten());
        }
        Ok(self.rsa.unwrap())
    }

    /// A key from a file, opened with its passphrase if the server is interested in it. None: leave it aside.
    async fn open_key(&mut self, p: &Path) -> Result<Option<Arc<PrivateKey>>> {
        if let Some(k) = self.keys.get(p) {
            return Ok(Some(k.clone()));
        }
        let text = match std::fs::read_to_string(p) {
            Ok(t) => Zeroizing::new(t),
            Err(e) => {
                if self.hop.only {
                    self.notes.push(format!("không đọc được khóa {}: {e}", p.display()));
                }
                return Ok(None);
            }
        };
        match russh::keys::decode_secret_key(&text, None) {
            Ok(k) => {
                let k = Arc::new(k);
                self.keys.insert(p.into(), k.clone());
                return Ok(Some(k));
            }
            Err(_) if sealed(&text) => {}
            Err(e) => {
                self.notes.push(format!("{} không phải khóa đọc được: {e}", p.display()));
                return Ok(None);
            }
        }
        if let Some(public) = public_half(p, &text) {
            let hash = self.hash(&public).await?;
            let print = print_of(&public);
            if timed(self.s.authenticate_publickey_with(&self.hop.user, public, hash, &mut Probe)).await?.is_ok() {
                self.m.refused.insert(print);
                return Ok(None);
            }
        }
        for n in 0..3 {
            let q = Question::Passphrase { host: self.hop.host.clone(), path: p.display().to_string(), again: n > 0 };
            let a = Zeroizing::new(self.ask.ask(q).await?.into_iter().next().unwrap_or_default());
            if a.is_empty() {
                break;
            }
            if let Ok(k) = russh::keys::decode_secret_key(&text, Some(&a)) {
                let k = Arc::new(k);
                self.keys.insert(p.into(), k.clone());
                return Ok(Some(k));
            }
        }
        self.notes.push(format!("chưa mở được khóa {}", p.display()));
        Ok(None)
    }

    /// Offers one key. None: it could not be offered at all.
    async fn offer(&mut self, k: &Key) -> Result<Option<(String, AuthResult)>> {
        let user = self.hop.user.clone();
        match k {
            Key::Agent(id) => {
                let print = print_of(&id.public_key());
                let hash = self.hash(&id.public_key()).await?;
                let Some(mut a) = agent(self.hop).await else { return Ok(None) };
                let r = match &**id {
                    AgentIdentity::PublicKey { key, .. } => {
                        // The agent may ask its owner first, on a hardware key for example.
                        tokio::time::timeout(SLOW, self.s.authenticate_publickey_with(user, key.clone(), hash, &mut a)).await
                    }
                    _ => return Ok(None),
                };
                match r {
                    Ok(Ok(r)) => Ok(Some((print, r))),
                    _ => {
                        self.notes.push(format!("ssh-agent không chịu ký bằng khóa {print}"));
                        Ok(None)
                    }
                }
            }
            Key::File(p) => {
                let Some(k) = self.open_key(p).await? else { return Ok(None) };
                let print = print_of(k.public_key());
                if self.m.refused.contains(&print) {
                    return Ok(None);
                }
                let hash = self.hash(k.public_key()).await?;
                Ok(Some((print, timed(self.s.authenticate_publickey(user, PrivateKeyWithHashAlg::new(k, hash))).await??)))
            }
            Key::Cert(p, c) => {
                let Ok(cert) = std::fs::read_to_string(c).map_err(|_| ()).and_then(|t| Certificate::from_openssh(&t).map_err(|_| ())) else {
                    return Ok(None);
                };
                let print = format!("cert {}", c.display());
                if self.m.refused.contains(&print) {
                    return Ok(None);
                }
                let Some(k) = self.open_key(p).await? else { return Ok(None) };
                let hash = self.hash(k.public_key()).await?;
                Ok(Some((print, timed(self.s.authenticate_openssh_cert(user, PrivateKeyWithHashAlg::new(k, hash), cert)).await??)))
            }
        }
    }

    async fn candidates(&mut self) -> Vec<Key> {
        let mut files = self.hop.keys.clone();
        if files.is_empty() && !self.hop.only {
            let dir = home().unwrap_or_default().join(".ssh");
            files = ["id_ed25519", "id_ecdsa", "id_rsa"].iter().map(|n| dir.join(n)).filter(|p| p.exists()).collect();
        }
        let named: HashSet<String> = files
            .iter()
            .filter_map(|p| {
                let text = Zeroizing::new(std::fs::read_to_string(p).unwrap_or_default());
                public_half(p, &text).map(|k| print_of(&k))
            })
            .collect();
        let mut held = match agent(self.hop).await {
            Some(mut a) => a.request_identities().await.unwrap_or_default(),
            None => vec![],
        };
        held.retain(|i| matches!(i, AgentIdentity::PublicKey { .. }));
        let is_named = |i: &AgentIdentity| named.contains(&print_of(&i.public_key()));
        held.sort_by_key(|i| !is_named(i));
        if self.hop.only {
            held.retain(|i| is_named(i));
        }
        let mut out = Vec::new();
        // A signed certificate says more than the bare key, so it goes first.
        for p in &files {
            let mut n = p.as_os_str().to_owned();
            n.push("-cert.pub");
            for c in self.hop.certs.iter().cloned().chain([PathBuf::from(n)]).filter(|c| c.exists()) {
                out.push(Key::Cert(p.clone(), c));
            }
        }
        let in_agent: HashSet<String> = held.iter().map(|i| print_of(&i.public_key())).collect();
        out.extend(held.into_iter().map(|i| Key::Agent(Box::new(i))));
        let mut rest: Vec<(bool, PathBuf)> = files
            .into_iter()
            .filter_map(|p| {
                let text = Zeroizing::new(std::fs::read_to_string(&p).unwrap_or_default());
                let locked = sealed(&text);
                let known = public_half(&p, &text).is_some_and(|k| in_agent.contains(&print_of(&k)));
                (!known).then_some((locked, p))
            })
            .collect();
        // Keys that need no passphrase go before those that do.
        if !self.hop.only {
            rest.sort_by_key(|x| x.0);
        }
        out.extend(rest.into_iter().map(|x| Key::File(x.1)));
        out
    }
}

fn is_password(p: &[russh::client::Prompt]) -> bool {
    let text = p.first().map(|p| p.prompt.to_lowercase()).unwrap_or_default();
    p.len() == 1
        && !p[0].echo
        && (text.contains("password") || text.contains("mật khẩu"))
        && !["new ", "retype", "one-time", "otp", "current"].iter().any(|w| text.contains(w))
}

async fn enter(
    s: &mut Handle<Watch>,
    hop: &Hop,
    m: &mut HopMemory,
    keys: &mut HashMap<PathBuf, Arc<PrivateKey>>,
    ask: &dyn Asker,
    mut again: bool,
) -> Result<Entry> {
    let mut left = match timed(s.authenticate_none(&hop.user)).await?? {
        AuthResult::Success => return Ok(Entry::In),
        AuthResult::Failure { remaining_methods, .. } => remaining_methods,
    };
    let offered: Vec<String> = left.iter().map(String::from).collect();
    let mut d = Doing { s, hop, m, keys, ask, rsa: None, notes: vec![] };
    let mut used: HashSet<String> = HashSet::new();
    let (mut tried, mut wrong) = (0, 0);
    // Every turn either gets one step further or runs out of things to try.
    'step: for _ in 0..8 {
        if d.s.is_closed() {
            return Ok(Entry::Dropped);
        }
        if left.contains(&MethodKind::PublicKey) {
            let mut all = d.candidates().await;
            let worked = d.m.worked.clone();
            all.sort_by_key(|k| match k {
                Key::Agent(i) => !worked.contains(&print_of(&i.public_key())),
                Key::File(p) => !d.keys.get(p).is_some_and(|k| worked.contains(&print_of(k.public_key()))),
                Key::Cert(_, c) => !worked.contains(&format!("cert {}", c.display())),
            });
            for k in all {
                if tried >= MAX_KEYS {
                    break;
                }
                if let Key::Agent(i) = &k {
                    let p = print_of(&i.public_key());
                    if used.contains(&p) || d.m.refused.contains(&p) {
                        continue;
                    }
                }
                let Some((print, r)) = d.offer(&k).await? else {
                    if d.s.is_closed() {
                        return Ok(Entry::Dropped);
                    }
                    continue;
                };
                match r {
                    AuthResult::Success => {
                        d.m.worked.insert(print);
                        return Ok(Entry::In);
                    }
                    AuthResult::Failure { .. } if d.s.is_closed() => return Ok(Entry::Dropped),
                    AuthResult::Failure { remaining_methods, partial_success } => {
                        left = remaining_methods;
                        if partial_success {
                            d.m.worked.insert(print.clone());
                            used.insert(print);
                            continue 'step;
                        }
                        d.m.refused.insert(print);
                        tried += 1;
                    }
                }
            }
        }
        // PAM first: only this way can a server ask for a code after the password.
        if left.contains(&MethodKind::KeyboardInteractive) && !d.m.mute && wrong < 3 {
            let mut r = timed(d.s.authenticate_keyboard_interactive_start(&hop.user, None)).await?;
            let (mut typed, mut asked): (Option<Zeroizing<String>>, bool) = (None, false);
            for _ in 0..10 {
                if d.s.is_closed() {
                    return Ok(Entry::Dropped);
                }
                match r? {
                    Kbd::Success => {
                        if typed.is_some() {
                            d.m.password = typed;
                        }
                        return Ok(Entry::In);
                    }
                    Kbd::Failure { remaining_methods, partial_success } => {
                        left = remaining_methods;
                        if partial_success {
                            continue 'step;
                        }
                        if !asked {
                            d.m.mute = true;
                            continue 'step;
                        }
                        wrong += 1;
                        again = true;
                        d.m.password = None;
                        continue 'step;
                    }
                    Kbd::InfoRequest { name, instructions, prompts } => {
                        asked |= !prompts.is_empty();
                        let answers = if prompts.is_empty() {
                            vec![]
                        } else if let Some(p) = d.m.password.clone().filter(|_| is_password(&prompts) && typed.is_none()) {
                            typed = Some(p.clone());
                            vec![p.to_string()]
                        } else {
                            let q = Question::Prompts {
                                host: hop.host.clone(),
                                user: hop.user.clone(),
                                title: name,
                                text: instructions,
                                prompts: prompts.iter().map(|p| Prompt { text: p.prompt.clone(), echo: p.echo }).collect(),
                                again,
                            };
                            let mut a = ask.ask(q).await?;
                            a.resize(prompts.len(), String::new());
                            if is_password(&prompts) {
                                let p = Zeroizing::new(a[0].clone());
                                // Kept already now, in case the server has hung up in the meantime.
                                d.m.password = Some(p.clone());
                                typed = Some(p);
                            }
                            a
                        };
                        if d.s.is_closed() {
                            return Ok(Entry::Dropped);
                        }
                        r = timed(d.s.authenticate_keyboard_interactive_respond(answers)).await?;
                    }
                }
            }
        }
        if left.contains(&MethodKind::Password) && wrong < 3 {
            let p = match d.m.password.clone() {
                Some(p) => p,
                None => {
                    let a = ask.ask(Question::Password { host: hop.host.clone(), user: hop.user.clone(), again }).await?;
                    Zeroizing::new(a.into_iter().next().unwrap_or_default())
                }
            };
            d.m.password = Some(p.clone());
            if d.s.is_closed() {
                return Ok(Entry::Dropped);
            }
            match timed(d.s.authenticate_password(&hop.user, p.to_string())).await?? {
                AuthResult::Success => return Ok(Entry::In),
                AuthResult::Failure { .. } if d.s.is_closed() => {
                    // Hung up on a wrong password as well, so that one is not tried again by itself.
                    d.m.password = None;
                    return Ok(Entry::Dropped);
                }
                AuthResult::Failure { remaining_methods, partial_success } => {
                    left = remaining_methods;
                    if !partial_success {
                        wrong += 1;
                        again = true;
                        d.m.password = None;
                    }
                    continue 'step;
                }
            }
        }
        break;
    }
    let mut text = format!("{} không cho user {} vào.", hop.host, hop.user);
    if wrong > 0 {
        text += " Mật khẩu hoặc mã không đúng, hoặc user này không được phép đăng nhập qua SSH.";
    } else if !offered.iter().any(|x| x == "password" || x == "keyboard-interactive") {
        text += if tried == 0 {
            " Server chỉ nhận khóa SSH mà máy bạn chưa có khóa nào để đưa ra."
        } else {
            " Server chỉ nhận khóa SSH và không nhận khóa nào đã thử."
        };
    }
    if tried > 0 {
        text += &format!(" Đã thử {tried} khóa.");
    }
    if !d.notes.is_empty() {
        text += &format!(" Ghi chú: {}.", d.notes.join("; "));
    }
    Err(fail("refused", text))
}
