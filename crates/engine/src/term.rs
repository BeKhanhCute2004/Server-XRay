//! Terminals. What a shell prints is kept in a ring here, and the page asks for whatever comes after the part it has.
//! That one way works in a browser and in the desktop app, and a page that was reloaded finds its terminals again.

use crate::conn::Writer;
use crate::work::nonce;
use crate::{fail, Engine, Session};
use anyhow::Result;
use russh::ChannelMsg;
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::sync::Notify;
use xray_core::look;

/// What is kept of the output: enough to fill a page that was reloaded.
const KEEP: usize = 1024 * 1024;
/// The most one answer carries.
const PART: usize = 256 * 1024;

pub struct Shell {
    id: String,
    title: String,
    /// None once it has been closed
    writer: tokio::sync::Mutex<Option<Writer>>,
    ring: Mutex<Ring>,
    born: Instant,
    stop: Notify,
}

#[derive(Default)]
struct Ring {
    data: VecDeque<u8>,
    /// Bytes received since the start. Its end counts as one more.
    total: u64,
    /// How far the page has read
    read: u64,
    over: Option<String>,
}
impl Ring {
    fn push(&mut self, b: &[u8]) {
        self.data.extend(b);
        self.total += b.len() as u64;
        self.data.drain(..self.data.len().saturating_sub(KEEP));
    }
    /// What comes after `from`, if there is anything.
    fn after(&mut self, from: u64) -> Option<Value> {
        self.read = self.read.max(from.min(self.total));
        let end = self.total + self.over.is_some() as u64;
        if from >= end {
            return None;
        }
        let first = self.total - self.data.len() as u64;
        let at = from.clamp(first, self.total);
        let part: Vec<u8> = self.data.range((at - first) as usize..).take(PART).copied().collect();
        let next = at + part.len() as u64;
        // Its end is told together with the last of its words.
        let over = self.over.as_ref().filter(|_| next == self.total);
        Some(json!({ "at": at, "skipped": at - from.min(at), "next": next + over.is_some() as u64, "data": base64(&part), "over": over }))
    }
}

fn base64(b: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(b.len().div_ceil(3) * 4);
    for c in b.chunks(3) {
        let n = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            out.push(if i <= c.len() { T[(n >> (18 - 6 * i) & 63) as usize] as char } else { '=' });
        }
    }
    out
}

/// The open terminals of one server.
#[derive(Default)]
pub struct Shells {
    list: Mutex<Vec<Arc<Shell>>>,
    news: Notify,
}
impl Shells {
    /// Those that still run
    pub fn count(&self) -> usize {
        self.list.lock().unwrap().iter().filter(|s| s.ring.lock().unwrap().over.is_none()).count()
    }
    fn get(&self, id: &str) -> Result<Arc<Shell>> {
        self.list.lock().unwrap().iter().find(|s| s.id == id).cloned().ok_or_else(|| fail("gone", "Terminal này đã đóng."))
    }
    pub fn close(&self, id: &str) {
        let mut l = self.list.lock().unwrap();
        l.iter().filter(|s| s.id == id).for_each(|s| s.stop.notify_one());
        l.retain(|s| s.id != id);
        self.news.notify_waiters();
    }
    pub fn close_all(&self) {
        let mut l = self.list.lock().unwrap();
        l.drain(..).for_each(|s| s.stop.notify_one());
        self.news.notify_waiters();
    }

    /// Waits until some terminal has something new for a page that already has `have`.
    pub async fn read(&self, have: &HashMap<String, u64>) -> Value {
        let end = tokio::time::Instant::now() + Duration::from_secs(20);
        loop {
            let news = self.news.notified();
            tokio::pin!(news);
            // Counted from here on, so nothing that arrives while looking goes unnoticed.
            news.as_mut().enable();
            let all = self.list.lock().unwrap().clone();
            let got: Vec<Value> = all
                .iter()
                .filter_map(|s| {
                    let mut v = s.ring.lock().unwrap().after(have.get(&s.id).copied().unwrap_or(0))?;
                    v["id"] = json!(s.id);
                    v["title"] = json!(s.title);
                    Some(v)
                })
                .collect();
            let lost = have.keys().any(|id| !all.iter().any(|s| s.id == *id));
            if !got.is_empty() || lost || tokio::time::timeout_at(end, news).await.is_err() {
                return json!({ "all": all.iter().map(|s| &s.id).collect::<Vec<_>>(), "got": got });
            }
        }
    }
}

/// `'` and `\` mean different things to different login shells, so a path travels as numbers.
fn octal(path: &str) -> String {
    path.bytes().map(|b| format!("\\{b:03o}")).collect()
}

/// The login shell of the account, told through its environment alone to mark where each command starts and ends.
/// No file of the account is changed. Shells that cannot be told this way simply give no marks.
fn login(folder: Option<&str>) -> String {
    let cd = folder.map(|f| format!("cd -- \"$(printf \"{}\")\" 2>/dev/null; ", octal(f))).unwrap_or_default();
    let marks = r#"e=$(printf "\033]"); b=$(printf "\007"); PS0="${e}133;C${b}"; PROMPT_COMMAND="printf \"${e}133;D;%s${b}${e}7;file://%s%s${b}${e}133;A${b}\" \"\$?\" \"\$HOSTNAME\" \"\$PWD\""; export PS0 PROMPT_COMMAND"#;
    // One line without a single quote inside, which every login shell passes on unchanged.
    format!(r#"exec sh -c '{cd}s=${{SHELL:-/bin/sh}}; case ${{s##*/}} in bash) {marks};; esac; exec "$s" -l'"#)
}

/// The same for Windows: PowerShell with everything the account has set up, and a prompt that also marks where each command starts and ends.
/// It holds neither `$` nor a double quote, so cmd and PowerShell both hand it on unchanged, whichever of them the server uses.
fn windows(folder: Option<&str>) -> String {
    let cd = folder.map(|f| {
        let plain = f.chars().all(|c| c.is_ascii_alphanumeric() || " ._-:/\\()".contains(c));
        let path = if plain {
            format!("'{f}'")
        } else {
            format!("(-join[char[]]({}))", f.encode_utf16().map(|c| c.to_string()).collect::<Vec<_>>().join(","))
        };
        format!("Set-Location -LiteralPath {path};")
    });
    // Whether the last command went well has to be asked first, before anything here changes it.
    let marks = "function prompt{[string]::Concat([char]27,']133;D;',[int]-not(Get-Variable [?] -ValueOnly),[char]7,[char]27,']7;file:///',\
        (Get-Location).ProviderPath.Replace('\\','/'),[char]7,[char]27,']133;A',[char]7,(xray-prompt))};\
        function PSConsoleHostReadLine{[Microsoft.PowerShell.PSConsoleReadLine]::ReadLine((Get-Variable Host -ValueOnly).Runspace,\
        (Get-Variable ExecutionContext -ValueOnly));[Console]::Write([string]::Concat([char]27,']133;C',[char]7))}";
    format!("powershell -NoLogo -NoExit -Command \"{}Copy-Item function:prompt function:xray-prompt;{marks}\"", cd.unwrap_or_default())
}

pub struct Wish {
    pub cols: u32,
    pub rows: u32,
    pub folder: Option<String>,
    /// Name of a container to go into
    pub inside: Option<String>,
}

impl Engine {
    pub(crate) async fn shell_open(self: &Arc<Self>, s: Arc<Session>, w: Wish) -> Result<String> {
        s.changing()?;
        // The password for sudo is asked for in the terminal itself.
        let sudo = if s.conn.by_sudo() { "sudo " } else { "" };
        const ANY: &str = r#"sh -c "command -v bash >/dev/null && exec bash || exec sh""#;
        let (title, shown, command) = match &w.inside {
            Some(_) if s.conn.windows() => return Err(fail("bad_request", "Trên Windows Server app chưa mở được terminal trong container.")),
            Some(name) if name.contains('/') => {
                let n = nonce();
                let script = look::way_in(name, &n).ok_or_else(|| fail("bad_request", "Tên container không hợp lệ."))?;
                let out = s.conn.run(&script, Duration::from_secs(20), false, |o| look::whole(o, &n)).await?.out;
                let Some((tool, id)) = look::way_in_read(&n, &out) else {
                    return Err(fail(
                        "gone",
                        "Không vào được container này: nó không đang chạy, hoặc tài khoản chưa có quyền root để hỏi bộ chạy container.",
                    ));
                };
                let title =
                    s.names.lock().unwrap().get(&id[..12]).map(|x| x.1.clone()).unwrap_or_else(|| name.rsplit('/').next().unwrap_or(name).into());
                let go = format!("{sudo}{tool} exec -it {}", &id[..13]);
                (title, format!("{go} sh"), format!("exec sh -c 'exec {go} {ANY}'"))
            }
            Some(name) => {
                if !name.starts_with(|c: char| c.is_ascii_alphanumeric()) || !name.chars().all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c)) {
                    return Err(fail("bad_request", "Tên container không hợp lệ."));
                }
                let go = format!("d=docker; command -v docker >/dev/null 2>&1 || d=podman; exec {sudo}$d exec -it {name} {ANY}");
                (name.clone(), format!("{sudo}docker exec -it {name} sh"), format!("exec sh -c '{go}'"))
            }
            None if s.conn.windows() => (s.conn.name(), "ssh".to_string(), windows(w.folder.as_deref())),
            None => (s.conn.name(), "ssh".to_string(), login(w.folder.as_deref())),
        };
        let (mut read, writer) = s.conn.shell(&command, w.cols.clamp(2, 1000), w.rows.clamp(1, 1000)).await?;
        let shell = Arc::new(Shell {
            id: nonce(),
            title: title.clone(),
            writer: tokio::sync::Mutex::new(Some(writer)),
            ring: Default::default(),
            born: Instant::now(),
            stop: Notify::new(),
        });
        s.shells.list.lock().unwrap().push(shell.clone());
        self.journal(&s, &format!("Mở terminal {title}"), &shown, true, "");
        let (me, id) = (self.clone(), shell.id.clone());
        tokio::spawn(async move {
            let mut code = None;
            loop {
                let m = tokio::select! { m = read.wait() => m, _ = shell.stop.notified() => break };
                let behind = match m {
                    Some(ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. }) => {
                        let mut r = shell.ring.lock().unwrap();
                        r.push(&data);
                        r.total - r.read
                    }
                    Some(ChannelMsg::ExitStatus { exit_status }) => {
                        code = Some(exit_status);
                        continue;
                    }
                    Some(_) => continue,
                    None => break,
                };
                s.shells.news.notify_waiters();
                // Nobody can read that fast. The rest of the connection should not have to wait behind it.
                if behind > KEEP as u64 {
                    tokio::time::sleep(Duration::from_millis(2)).await;
                }
            }
            shell.writer.lock().await.take();
            let over = match code {
                Some(0) => "Phiên đã kết thúc.".to_string(),
                Some(c) => format!("Phiên đã kết thúc với mã {c}."),
                None => "Terminal đã đóng.".into(),
            };
            shell.ring.lock().unwrap().over = Some(over);
            s.shells.news.notify_waiters();
            me.journal(&s, &format!("Đóng terminal {title}"), "", true, &format!("mở được {} phút", shell.born.elapsed().as_secs() / 60));
        });
        Ok(id)
    }

    pub(crate) async fn shell_send(&self, s: &Session, id: &str, text: String) -> Result<()> {
        s.changing()?;
        let shell = s.shells.get(id)?;
        let w = shell.writer.lock().await;
        w.as_ref().ok_or_else(|| fail("gone", "Terminal này đã đóng."))?.send(text.into_bytes()).await
    }
    pub(crate) async fn shell_size(&self, s: &Session, id: &str, cols: u32, rows: u32) -> Result<()> {
        let shell = s.shells.get(id)?;
        if let Some(w) = shell.writer.lock().await.as_ref() {
            w.resize(cols.clamp(2, 1000), rows.clamp(1, 1000)).await?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_gets_every_byte_once() {
        assert_eq!([&b""[..], b"a", b"ab", b"abc", b"\xff\xfe\xfd\xfc"].map(base64), ["", "YQ==", "YWI=", "YWJj", "//79/A=="]);
        let mut r = Ring::default();
        assert!(r.after(0).is_none());
        r.push(b"abc");
        let v = r.after(0).unwrap();
        assert_eq!((v["data"].as_str().unwrap(), v["next"].as_u64().unwrap(), v["skipped"].as_u64().unwrap()), ("YWJj", 3, 0));
        assert!(r.after(3).is_none());
        // More than is kept: what was missed is counted, and what is left comes in parts.
        r.push(&vec![b'x'; KEEP + 10]);
        let v = r.after(3).unwrap();
        assert_eq!((v["skipped"].as_u64().unwrap(), v["next"].as_u64().unwrap()), (10, 13 + PART as u64));
        let mut at = v["next"].as_u64().unwrap();
        while let Some(v) = r.after(at) {
            at = v["next"].as_u64().unwrap();
        }
        assert_eq!((at, r.read), (KEEP as u64 + 13, KEEP as u64 + 13));
        // The end is news of its own, told once.
        r.over = Some("xong".into());
        let v = r.after(at).unwrap();
        assert_eq!((v["over"].as_str(), v["data"].as_str(), v["next"].as_u64()), (Some("xong"), Some(""), Some(at + 1)));
        assert!(r.after(at + 1).is_none());
    }

    #[test]
    fn the_command_survives_cmd_and_powershell() {
        for f in [None, Some("C:/inetpub/wwwroot"), Some("D:/dữ liệu/100% $x's"), Some("C:/$Recycle.Bin")] {
            let c = windows(f);
            let inner = c.strip_prefix("powershell -NoLogo -NoExit -Command \"").and_then(|c| c.strip_suffix('"')).unwrap();
            assert!(c.is_ascii() && !inner.contains(['"', '$', '%', '`', '\n', '!', '^']) && !inner.contains("\\\\"), "{inner}");
        }
        assert!(
            windows(Some("C:/a b")).contains("Set-Location -LiteralPath 'C:/a b';")
                && windows(Some("C:/$x")).contains("(-join[char[]](67,58,47,36,120))")
        );
    }

    #[test]
    fn the_command_survives_every_login_shell() {
        for f in [None, Some("/etc/nginx"), Some("/tmp/it's a \\ $(reboot)`x`\"!")] {
            let c = login(f);
            let inner = c.strip_prefix("exec sh -c '").and_then(|c| c.strip_suffix('\'')).unwrap();
            // fish would read \' and \\ inside single quotes, csh would act on ! and a line break.
            assert!(!inner.contains(['\'', '!', '\n']) && !inner.contains("\\\\"), "{inner}");
        }
    }
}
