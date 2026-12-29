//! One SSH connection, reused for everything. Nothing is installed or left on the server.

use anyhow::{anyhow, bail, Context, Result};
use russh::client::{self, Handle};
use russh::keys::agent::{client::AgentClient, AgentIdentity};
use russh::keys::{known_hosts, load_secret_key, HashAlg, PrivateKey, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::ChannelMsg;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::sync::Semaphore;

const MAX_OUTPUT: usize = 16 * 1024 * 1024;
/// Reads that may run on the server at the same time. sshd allows 10 by default.
const AT_ONCE: usize = 4;

pub struct Target {
    pub user: String,
    pub host: String,
    pub port: u16,
    pub key: Option<PathBuf>,
    pub password: bool,
    pub accept_new: bool,
    pub sudo: bool,
}

struct Verifier {
    host: String,
    port: u16,
    accept_new: bool,
    refusal: Arc<Mutex<Option<String>>>,
}

impl client::Handler for Verifier {
    type Error = anyhow::Error;
    async fn check_server_key(&mut self, key: &PublicKeyOrCertificate) -> Result<bool> {
        let refuse = |m: String| {
            *self.refusal.lock().unwrap() = Some(m);
            Ok(false)
        };
        let PublicKeyOrCertificate::PublicKey { key, .. } = key else {
            return refuse("server dùng host certificate, bản thử này chưa hỗ trợ".into());
        };
        let fp = key.fingerprint(HashAlg::Sha256);
        match known_hosts::check_known_hosts(&self.host, self.port, key) {
            Ok(true) => Ok(true),
            Ok(false) if self.accept_new => {
                known_hosts::learn_known_hosts(&self.host, self.port, key)?;
                eprintln!("Đã lưu host key mới: {fp}");
                Ok(true)
            }
            Ok(false) => refuse(format!(
                "chưa biết host key của server này.\n  Dấu vân tay: {fp}\n  Đối chiếu với người quản lý server, đúng thì chạy lại với --accept-new"
            )),
            Err(e) => refuse(format!(
                "host key KHÔNG khớp với known_hosts ({e}). Có thể server vừa cài lại, hoặc có người đứng giữa. Dấu vân tay nhận được: {fp}"
            )),
        }
    }
}

/// How the first login worked, kept in memory so a dropped line can be picked up again.
#[derive(Clone)]
enum Login {
    Agent,
    Key(Arc<PrivateKey>),
    Password(String),
}

fn load_key(path: &Path, explicit: bool) -> Result<Option<PrivateKey>> {
    match load_secret_key(path, None) {
        Ok(k) => Ok(Some(k)),
        Err(russh::keys::Error::KeyIsEncrypted) => {
            let pass = rpassword::prompt_password(format!("Passphrase cho {}: ", path.display()))?;
            Ok(Some(load_secret_key(path, Some(&pass)).context("không mở được khóa")?))
        }
        Err(e) if explicit => Err(e).with_context(|| format!("không đọc được khóa {}", path.display())),
        Err(_) => Ok(None),
    }
}

async fn by_agent(s: &mut Handle<Verifier>, user: &str, rsa: Option<HashAlg>) -> bool {
    #[cfg(unix)]
    let agent = AgentClient::connect_env().await.map(|a| a.dynamic());
    #[cfg(windows)]
    let agent = AgentClient::connect_named_pipe(r"\\.\pipe\openssh-ssh-agent").await.map(|a| a.dynamic());
    let Ok(mut agent) = agent else { return false };
    let Ok(ids) = agent.request_identities().await else { return false };
    for id in ids {
        if let AgentIdentity::PublicKey { key, .. } = id {
            let hash = if key.algorithm().is_rsa() { rsa } else { None };
            if matches!(s.authenticate_publickey_with(user, key, hash, &mut agent).await, Ok(r) if r.success()) {
                return true;
            }
        }
    }
    false
}

async fn try_login(s: &mut Handle<Verifier>, user: &str, login: &Login) -> Result<bool> {
    let rsa = s.best_supported_rsa_hash().await?.flatten();
    Ok(match login {
        Login::Agent => by_agent(s, user, rsa).await,
        Login::Key(k) => {
            let hash = if k.algorithm().is_rsa() { rsa } else { None };
            s.authenticate_publickey(user, PrivateKeyWithHashAlg::new(k.clone(), hash)).await?.success()
        }
        Login::Password(p) => {
            if s.authenticate_password(user, p.clone()).await?.success() {
                return Ok(true);
            }
            // Many servers ask through PAM instead: answer every hidden prompt with the password.
            use client::KeyboardInteractiveAuthResponse as K;
            let mut r = s.authenticate_keyboard_interactive_start(user, None).await?;
            for _ in 0..4 {
                match r {
                    K::Success => return Ok(true),
                    K::Failure { .. } => return Ok(false),
                    K::InfoRequest { prompts, .. } => {
                        r = s
                            .authenticate_keyboard_interactive_respond(
                                prompts.iter().map(|q| if q.echo { String::new() } else { p.clone() }).collect(),
                            )
                            .await?;
                    }
                }
            }
            false
        }
    })
}

struct Output {
    out: Vec<u8>,
    err: String,
    code: Option<u32>,
}

async fn exec(h: &Handle<Verifier>, command: &str, stdin: &[u8]) -> Result<Output> {
    let mut ch = h.channel_open_session().await?;
    ch.exec(true, command).await?;
    ch.data(stdin).await?;
    ch.eof().await?;
    let mut o = Output { out: Vec::new(), err: String::new(), code: None };
    while let Some(m) = ch.wait().await {
        match m {
            ChannelMsg::Data { data } => {
                o.out.extend_from_slice(&data);
                if o.out.len() > MAX_OUTPUT {
                    bail!("kết quả vượt quá {} MB, đã dừng", MAX_OUTPUT / 1024 / 1024);
                }
            }
            ChannelMsg::ExtendedData { data, .. } if o.err.len() < 4096 => o.err.push_str(&String::from_utf8_lossy(&data)),
            ChannelMsg::ExitStatus { exit_status } => o.code = Some(exit_status),
            _ => {}
        }
    }
    Ok(o)
}

pub struct Conn {
    target: Target,
    login: Login,
    sudo_password: Option<String>,
    handle: tokio::sync::Mutex<Arc<Handle<Verifier>>>,
    gate: Semaphore,
}

async fn connect(t: &Target) -> Result<Handle<Verifier>> {
    let refusal = Arc::new(Mutex::new(None));
    let v = Verifier { host: t.host.clone(), port: t.port, accept_new: t.accept_new, refusal: refusal.clone() };
    let config = client::Config { keepalive_interval: Some(Duration::from_secs(20)), nodelay: true, ..Default::default() };
    let r = tokio::time::timeout(Duration::from_secs(10), client::connect(Arc::new(config), (t.host.as_str(), t.port), v)).await;
    if let Some(m) = refusal.lock().unwrap().take() {
        bail!(m);
    }
    r.map_err(|_| anyhow!("{}:{} không trả lời trong 10 giây", t.host, t.port))?
        .with_context(|| format!("không kết nối được tới {}:{}", t.host, t.port))
}

impl Conn {
    pub async fn open(target: Target) -> Result<Conn> {
        let mut h = connect(&target).await?;
        let user = target.user.clone();
        let mut login = None;
        if let Some(p) = &target.key {
            let l = Login::Key(Arc::new(load_key(p, true)?.ok_or_else(|| anyhow!("không đọc được khóa"))?));
            if try_login(&mut h, &user, &l).await? {
                login = Some(l)
            }
        } else if !target.password {
            if try_login(&mut h, &user, &Login::Agent).await? {
                login = Some(Login::Agent);
            }
            let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).map(PathBuf::from);
            for name in ["id_ed25519", "id_ecdsa", "id_rsa"] {
                let Some(p) = home.as_ref().map(|h| h.join(".ssh").join(name)).filter(|p| login.is_none() && p.exists()) else { continue };
                let Some(k) = load_key(&p, false)? else { continue };
                let l = Login::Key(Arc::new(k));
                if try_login(&mut h, &user, &l).await? {
                    login = Some(l)
                }
            }
        }
        if login.is_none() && target.password {
            let l = Login::Password(rpassword::prompt_password(format!("Mật khẩu của {user}@{} (chỉ giữ trong RAM): ", target.host))?);
            if try_login(&mut h, &user, &l).await? {
                login = Some(l)
            }
        }
        let login = login.ok_or_else(|| anyhow!("đăng nhập bị từ chối cho user {user}. Thử chỉ rõ khóa bằng -i, hoặc --password để gõ mật khẩu"))?;

        let mut sudo_password = None;
        if target.sudo && user != "root" && exec(&h, "sudo -n true", b"").await?.code != Some(0) {
            let p = rpassword::prompt_password(format!("Mật khẩu sudo của {user} (chỉ giữ trong RAM): "))?;
            let r = exec(&h, "sudo -k -S -p '' true", format!("{p}\n").as_bytes()).await?;
            if r.code != Some(0) {
                bail!("sudo không chấp nhận: {}\nBỏ --sudo để xem với quyền thường", r.err.trim());
            }
            sudo_password = Some(p);
        }
        Ok(Conn { target, login, sudo_password, handle: tokio::sync::Mutex::new(Arc::new(h)), gate: Semaphore::new(AT_ONCE) })
    }

    pub fn name(&self) -> String {
        format!("{}@{}", self.target.user, self.target.host)
    }

    /// The open connection, or a new one when the old one has dropped.
    async fn live(&self) -> Result<Arc<Handle<Verifier>>> {
        let mut h = self.handle.lock().await;
        if h.is_closed() {
            let mut fresh = connect(&self.target).await?;
            if !try_login(&mut fresh, &self.target.user, &self.login).await? {
                bail!("kết nối bị rớt và server không cho đăng nhập lại");
            }
            *h = Arc::new(fresh);
        }
        Ok(h.clone())
    }

    /// Runs one read-only script at the lowest priority. The script travels over stdin.
    pub async fn run(&self, script: &[u8], limit: Duration) -> Result<Vec<u8>> {
        let _turn = self.gate.acquire().await?;
        let sudo = self.target.sudo && self.target.user != "root";
        let (command, stdin) = match &self.sudo_password {
            Some(p) if sudo => ("sudo -k -S -p '' nice -n 19 sh -s", [p.as_bytes(), b"\n", script].concat()),
            _ if sudo => ("sudo -n nice -n 19 sh -s", script.to_vec()),
            _ => ("nice -n 19 sh -s", script.to_vec()),
        };
        let work = async {
            let h = self.live().await?;
            exec(&h, command, &stdin).await
        };
        let o = tokio::time::timeout(limit, work).await.map_err(|_| anyhow!("quá {} giây, đã dừng", limit.as_secs()))??;
        if o.out.is_empty() {
            bail!(
                "server không trả về gì. Tài khoản này có thể không được phép chạy lệnh{}",
                if o.err.is_empty() { String::new() } else { format!(": {}", o.err.trim()) }
            );
        }
        Ok(o.out)
    }

    pub async fn close(&self) {
        let _ = self.handle.lock().await.disconnect(russh::Disconnect::ByApplication, "", "").await;
    }
}
