//! Ports of a server, or of a machine it can reach, opened on this computer and for this computer alone.

use crate::conn::nobody;
use crate::work::nonce;
use crate::{explain, fail, Engine, Session};
use anyhow::Result;
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering::SeqCst};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::watch;

pub struct Door {
    id: String,
    pub session: String,
    server: String,
    host: String,
    port: u16,
    /// Where it is on this computer: 127.0.0.1 and this port
    local: u16,
    /// How often it was used, and how many are going through right now
    used: AtomicU64,
    open: AtomicUsize,
    /// Why the last one could not go through
    trouble: Mutex<String>,
    stop: watch::Sender<bool>,
}
impl Door {
    fn told(&self) -> Value {
        json!({
            "id": self.id, "session": self.session, "server": self.server, "host": self.host, "port": self.port, "local": self.local,
            "used": self.used.load(SeqCst), "open": self.open.load(SeqCst), "trouble": *self.trouble.lock().unwrap(),
        })
    }
    pub fn shut(&self) {
        self.stop.send_replace(true);
    }
    async fn closed(&self) {
        let _ = self.stop.subscribe().wait_for(|x| *x).await;
    }
    /// One connection, from here through the server to the other end.
    async fn pass(self: Arc<Self>, s: Arc<Session>, mut near: TcpStream) {
        self.used.fetch_add(1, SeqCst);
        match s.conn.reach(&self.host, self.port).await {
            Ok(far) => {
                self.trouble.lock().unwrap().clear();
                let _ = near.set_nodelay(true);
                self.open.fetch_add(1, SeqCst);
                let went = tokio::io::copy_bidirectional_with_sizes(&mut near, &mut far.into_stream(), 65536, 65536).await;
                // OpenSSH on Windows never says that nobody was there. Something was asked and nothing came back: that is how it looks.
                if s.conn.windows() && matches!(went, Ok((1.., 0))) {
                    *self.trouble.lock().unwrap() = explain(&nobody(&self.host, self.port)).text;
                }
                self.open.fetch_sub(1, SeqCst);
            }
            Err(e) => *self.trouble.lock().unwrap() = explain(&e).text,
        }
    }
}

/// Whether a program on this computer answers there already. Windows would let us stand in front of it without a word.
async fn taken(port: u16) -> bool {
    matches!(tokio::time::timeout(Duration::from_millis(250), TcpStream::connect(("127.0.0.1", port))).await, Ok(Ok(_)))
}
async fn listen(port: u16) -> Option<TcpListener> {
    if port > 0 && taken(port).await {
        return None;
    }
    TcpListener::bind(("127.0.0.1", port)).await.ok()
}

#[derive(Deserialize)]
pub struct Wish {
    host: String,
    port: u16,
    /// The port on this computer; left out, one that is easy to remember
    local: Option<u16>,
}

impl Engine {
    pub(crate) async fn door_open(self: &Arc<Self>, s: Arc<Session>, w: Wish) -> Result<Value> {
        let host = w.host.trim().trim_start_matches('[').trim_end_matches(']').to_string();
        if host.is_empty() || host.len() > 253 || !host.chars().all(|c| c.is_ascii_alphanumeric() || ".:-_%".contains(c)) || w.port == 0 {
            return Err(fail("bad_request", "Địa chỉ hoặc port không hợp lệ."));
        }
        if let Some(d) = self.gates.lock().unwrap().iter().find(|d| d.session == s.id && d.host == host && d.port == w.port) {
            return Ok(d.told());
        }
        // Tried once right away: better to hear now that nobody answers there, or that the server does not allow it.
        // What listens on the server for itself alone may do so on either of its two addresses.
        let host = match s.conn.answers(&host, w.port).await {
            Ok(_) => host,
            Err(e) if host == "127.0.0.1" && explain(&e).code == "refused" && s.conn.answers("::1", w.port).await.is_ok() => "::1".into(),
            Err(e) => return Err(e),
        };
        let l = match w.local {
            Some(p) => {
                listen(p).await.ok_or_else(|| fail("busy", format!("Port {p} trên máy bạn đang có chương trình khác dùng, chọn port khác nha.")))?
            }
            None => {
                // 5432 stays 5432, 80 becomes 8080 and 443 becomes 8443. Remote Desktop refuses its own port on this computer.
                let near = match w.port {
                    p @ ..1024 => p + 8000,
                    3389 => 13389,
                    p => p,
                };
                match listen(near).await {
                    Some(l) => l,
                    None => TcpListener::bind(("127.0.0.1", 0)).await?,
                }
            }
        };
        let d = Arc::new(Door {
            id: nonce(),
            session: s.id.clone(),
            server: s.name.clone(),
            local: l.local_addr()?.port(),
            host,
            port: w.port,
            used: 0.into(),
            open: 0.into(),
            trouble: Default::default(),
            stop: watch::Sender::new(false),
        });
        self.gates.lock().unwrap().push(d.clone());
        self.journal(&s, &format!("Mở port {}:{} ở 127.0.0.1:{} trên máy bạn", d.host, d.port, d.local), "", true, "");
        let (me, door) = (self.clone(), d.clone());
        tokio::spawn(async move {
            let mut all = tokio::task::JoinSet::new();
            loop {
                tokio::select! {
                    got = l.accept() => match got {
                        Ok((near, _)) => { all.spawn(door.clone().pass(s.clone(), near)); }
                        Err(_) => tokio::time::sleep(Duration::from_millis(100)).await,
                    },
                    Some(_) = all.join_next() => {}
                    _ = door.closed() => break,
                }
            }
            // What still goes through ends with it.
            drop((l, all));
            me.gates.lock().unwrap().retain(|x| x.id != door.id);
            me.journal(&s, &format!("Đóng port {}:{} trên máy bạn", door.host, door.port), "", true, &format!("{} lượt nối", door.used.load(SeqCst)));
        });
        Ok(d.told())
    }
    pub(crate) fn doors(&self) -> Vec<Value> {
        self.gates.lock().unwrap().iter().map(|d| d.told()).collect()
    }
    fn door(&self, id: &str) -> Result<Arc<Door>> {
        self.gates.lock().unwrap().iter().find(|d| d.id == id).cloned().ok_or_else(|| fail("gone", "Port này đã đóng."))
    }
    pub(crate) fn door_close(&self, id: &str) -> Result<()> {
        self.door(id)?.shut();
        Ok(())
    }
    /// Opens it in the program of this computer that understands what is behind it: the browser, or Remote Desktop.
    pub(crate) fn door_show(&self, id: &str, with: &str) -> Result<()> {
        let at = format!("127.0.0.1:{}", self.door(id)?.local);
        match with {
            "http" | "https" => show(&format!("{with}://{at}/")),
            "rdp" => start(Command::new("mstsc").arg(format!("/v:{at}"))),
            _ => Err(fail("bad_request", "Không biết mở port này bằng gì.")),
        }
    }
}

fn start(c: &mut Command) -> Result<()> {
    let r = c.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn();
    r.map(|_| ()).map_err(|e| fail("disk", format!("Không mở được: {e}")))
}
/// Opens an address in the usual browser.
pub fn show(url: &str) -> Result<()> {
    if cfg!(windows) {
        start(Command::new("rundll32").arg("url.dll,FileProtocolHandler").arg(url))
    } else {
        start(Command::new("xdg-open").arg(url))
    }
}
/// Opens the folder of a file, with the file picked out.
pub(crate) fn point(file: &Path) -> Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Explorer wants the quotes around the name alone, and a name on Windows holds none itself.
        start(Command::new("explorer").raw_arg(format!("/select,\"{}\"", file.display())))
    }
    #[cfg(not(windows))]
    start(Command::new("xdg-open").arg(file.parent().unwrap_or(file)))
}
