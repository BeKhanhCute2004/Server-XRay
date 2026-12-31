mod ask;
mod compare;
mod serve;

use anyhow::{anyhow, bail, Context, Result};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;
use xray_core::look::Ask;
use xray_engine::conn::Conn;
use xray_engine::sshconf::{Config, Spec};
use xray_engine::store::{data_dir, Store};
use xray_engine::{work, Engine};

const USAGE: &str = "xray: soi một server Linux hoặc Windows Server qua SSH

  xray open   [SERVER]                      mở giao diện, kết nối ngay nếu có SERVER
  xray scan   SERVER [-o FILE]              quét một lần, in ra JSON
  xray look   SERVER CHỖ                    đọc kỹ một chỗ, in ra JSON
  xray record SERVER -o FILE                ghi lại cả phiên để xem lúc không có mạng
  xray diff   SERVER                        quét rồi so với lần quét đã lưu gần nhất
  xray diff   FILE FILE|SERVER              so hai kết quả quét
  xray script [windows] [CHỖ]               in ra đúng đoạn script sẽ gửi lên server
  xray parse  FILE                          phân tích kết quả thô đã lưu

SERVER là [user@]host[:port], một tên trong ~/.ssh/config, hoặc nguyên lệnh \"ssh -p 2222 user@host\"
CHỖ là một trong: os net cpu mem disk:sda nic:eth0 mnt:/data dir:/etc file:/etc/hosts
  size:/var big:/ grep:/etc:6379 pid:1 svc:nginx.service ctr:TÊN port:tcp:public:443 peer:10.0.0.5
  trên Windows Server: dir:C:/inetpub file:C:/Windows/win.ini mnt:C: svc:W3SVC disk:disk0
  để so hai máy: cmp:os cmp:hw cmp:kernel cmp:pkgs cmp:units cmp:ctrs cmp:kube cmp:cron cmp:users cmp:ssh cmp:net cmp:fw tree:/etc

  -o FILE       ghi kết quả ra file thay vì in ra
  -i KHÓA       dùng khóa SSH này
  -J MÁY        đi qua máy trung gian (user@host:port, nhiều máy cách nhau bằng dấu phẩy)
  -p SỐ         port SSH của server
  --sudo        đọc bằng quyền root qua sudo (server sẽ ghi lại trong log sudo)
  --accept-new  tin host key ở lần kết nối đầu tiên và lưu vào known_hosts
  --raw         không che các giá trị giống mật khẩu
  --json        in kết quả so sánh ra JSON
  --port SỐ     lệnh open dùng port này trên máy bạn
  --no-browser  chỉ in đường dẫn, không tự mở trình duyệt
  --no-store    không lưu gì xuống ổ đĩa
  --also CHỖ    thêm vào phiên ghi (lặp lại được)
  --only        chỉ ghi toàn cảnh và những chỗ nêu bằng --also
  --minutes SỐ  thời gian ghi tối đa, mặc định 5";

#[tokio::main]
async fn main() {
    if let Err(e) = run().await {
        eprintln!("Lỗi: {}", xray_engine::explain(&e).text);
        std::process::exit(1);
    }
}

async fn run() -> Result<()> {
    let mut a = std::env::args().skip(1);
    let cmd = a.next().unwrap_or_default();
    let (mut free, mut also) = (Vec::new(), Vec::new());
    let (mut key, mut jump, mut out, mut at, mut port, mut minutes) = (None, None, None, None, 0, 5);
    let (mut sudo, mut accept_new, mut raw, mut browser, mut only, mut keep, mut json) = (false, false, false, true, false, true, false);
    while let Some(x) = a.next() {
        let mut value = || a.next().ok_or_else(|| anyhow!("{x} cần một giá trị"));
        match x.as_str() {
            "-i" => key = Some(PathBuf::from(value()?)),
            "-J" => jump = Some(value()?),
            "-o" => out = Some(PathBuf::from(value()?)),
            "-p" => at = Some(value()?.parse::<u16>().ok().filter(|p| *p > 0).context("port không hợp lệ")?),
            "--port" => port = value()?.parse().context("port không hợp lệ")?,
            "--minutes" => minutes = value()?.parse().context("số phút không hợp lệ")?,
            "--also" => also.push(value()?),
            "--sudo" => sudo = true,
            "--accept-new" => accept_new = true,
            "--raw" => raw = true,
            "--only" => only = true,
            "--json" => json = true,
            "--no-browser" => browser = false,
            "--no-store" => keep = false,
            "--help" | "-h" => {
                println!("{USAGE}");
                return Ok(());
            }
            _ if x.starts_with('-') => bail!("không hiểu {x}\n\n{USAGE}"),
            _ => free.push(x),
        }
    }
    // The ">" of PowerShell garbles anything that is not English, so there is a way around it.
    let give = |text: String| -> Result<()> {
        match &out {
            Some(p) => std::fs::write(p, text).with_context(|| format!("không ghi được {}", p.display())),
            None => match std::io::stdout().write_all(text.as_bytes()) {
                // "xray … | head" has seen enough
                Err(e) if e.kind() == std::io::ErrorKind::BrokenPipe => Ok(()),
                r => r.context("không in ra được"),
            },
        }
    };
    let mut free = free.into_iter();
    let mut need = || free.next().ok_or_else(|| anyhow!("thiếu tham số\n\n{USAGE}"));
    match cmd.as_str() {
        "script" => {
            let first = free.next();
            let windows = first.as_deref() == Some("windows");
            match if windows { free.next() } else { first } {
                Some(id) => {
                    let s = xray_core::look::plan(&Ask { raw, windows, ..Ask::new(&id) }, "NGẪU_NHIÊN").map_err(|e| anyhow!(e))?;
                    give(String::from_utf8_lossy(&s).into_owned())?
                }
                None if windows => give(xray_core::win::scan_script(40))?,
                None => give(xray_core::SCAN_SCRIPT.clone())?,
            }
        }
        "parse" => give(serde_json::to_string_pretty(&work::parse(&std::fs::read_to_string(need()?)?)?)? + "\n")?,
        "open" => {
            if sudo || accept_new || raw {
                bail!("--sudo, --accept-new và --raw không dùng với open. Trên màn hình kết nối có chỗ chọn sudo, và app sẽ hỏi bạn về vân tay của server.");
            }
            let mut to = free.next();
            if to.is_none() && (key.is_some() || jump.is_some() || at.is_some()) {
                bail!("-i, -J và -p phải đi kèm SERVER");
            }
            // The page gets one line, so the options travel in it, as ssh takes them.
            if let Some(t) = &mut to {
                *t += &key.map(|k| format!(" -i \"{}\"", k.display())).unwrap_or_default();
                *t += &jump.map(|j| format!(" -J {j}")).unwrap_or_default();
                *t += &at.map(|p| format!(" -p {p}")).unwrap_or_default();
                Spec::parse(t)?;
            }
            let store = Store::open(if keep { data_dir() } else { None });
            if let Some(t) = store.trouble.as_ref().filter(|_| keep) {
                eprintln!("Không lưu được lịch sử xuống ổ đĩa ({t}), nên chỉ giữ trong RAM lần này.");
            }
            serve::open(Engine::new(store), to.as_deref(), port, browser).await?;
        }
        "diff" => {
            let (a, b) = (need()?, free.next());
            let file = |x: &str| Path::new(x).is_file();
            let (old, server) = match b {
                Some(b) if file(&a) && file(&b) => {
                    let (a, b) = (compare::read(a.as_ref())?, compare::read(b.as_ref())?);
                    return give(compare::show(&a, &b, json)?);
                }
                Some(b) if file(&a) => (Some(compare::read(a.as_ref())?), b),
                Some(b) if file(&b) => (Some(compare::read(b.as_ref())?), a),
                Some(_) => bail!("so hai server với nhau thì quét từng máy ra file trước: xray scan SERVER -o a.json"),
                None if file(&a) => bail!("cần thêm một file hoặc một server để so với {a}"),
                None => (None, a),
            };
            let ask = ask::Terminal { accept_new };
            let s = Spec::parse(&server)?.with(key, jump);
            let c = Conn::open(Config::load().route(&Spec { port: at.or(s.port), ..s })?, &ask).await?;
            if sudo {
                c.elevate(&ask).await?;
            }
            let new = work::scan(&c, |t| eprintln!("{t}")).await?.1;
            let store = Store::open(if keep { data_dir() } else { None });
            let last = store.scans(&c.target())?.first().map(|e| e.id);
            store.add_scan(&c.target(), c.user(), c.is_root(), &new)?;
            c.close().await;
            match (old, last) {
                (Some(old), _) => give(compare::show(&old, &new, json)?)?,
                (None, Some(id)) => give(compare::show(&store.scan(id)?.2, &new, json)?)?,
                (None, None) => eprintln!("Chưa có lần quét nào của {server} để so. Đã lưu lần này, lần sau chạy lại là so được."),
            }
        }
        "scan" | "look" | "record" => {
            let s = Spec::parse(&need()?)?.with(key, jump);
            let spec = Spec { port: at.or(s.port), ..s };
            let place = if cmd == "look" { Some(need()?) } else { None };
            if cmd == "record" && out.is_none() {
                bail!("record cần -o FILE")
            }
            let ask = ask::Terminal { accept_new };
            let c = Conn::open(Config::load().route(&spec)?, &ask).await?;
            if sudo {
                c.elevate(&ask).await?;
            }
            match cmd.as_str() {
                "scan" => {
                    let t = Instant::now();
                    let (size, text) = if raw {
                        let r = work::scan_raw(&c, work::WAIT).await?;
                        (r.len(), r)
                    } else {
                        let (r, s) = work::scan(&c, |t| eprintln!("{t}")).await?;
                        (r.len(), serde_json::to_string_pretty(&s)? + "\n")
                    };
                    eprintln!("Quét xong trong {} ms, nhận {} KB", t.elapsed().as_millis(), size / 1024);
                    c.close().await;
                    give(text)?;
                }
                "look" => {
                    let d = work::look(&c, &Ask { raw, ..Ask::new(&place.unwrap()) }, &work::Names::new()).await?;
                    c.close().await;
                    give(serde_json::to_string_pretty(&d)? + "\n")?;
                }
                _ => {
                    let c = Arc::new(c);
                    let s = work::record(c.clone(), also, only, minutes, |t| eprintln!("{t}")).await?;
                    c.close().await;
                    give(serde_json::to_string(&s)?)?;
                    eprintln!("Đã ghi {} chỗ vào {}", s.details.len(), out.as_deref().unwrap_or(Path::new("")).display());
                }
            }
        }
        "" | "help" | "--help" | "-h" => println!("{USAGE}"),
        "version" | "--version" | "-V" => println!("xray {}", xray_engine::VERSION),
        _ => bail!("không có lệnh {cmd}\n\n{USAGE}"),
    }
    Ok(())
}
