mod serve;
mod ssh;
mod work;

use anyhow::{anyhow, bail, Context, Result};
use ssh::{Conn, Target};
use std::path::PathBuf;
use std::sync::Arc;
use xray_core::look::Ask;

const USAGE: &str = "xray: soi một server Linux qua SSH, chỉ đọc

  xray open   [user@]host[:port]            mở giao diện 3D, bấm tới đâu đọc tới đó
  xray scan   [user@]host[:port]            quét một lần, in ra JSON
  xray look   [user@]host[:port] CHỖ        đọc kỹ một chỗ, in ra JSON
  xray record [user@]host[:port] -o FILE    ghi lại cả phiên để xem lúc không có mạng
  xray script [CHỖ]                         in ra đúng đoạn script sẽ gửi lên server
  xray parse  FILE                          phân tích kết quả thô đã lưu

CHỖ là một trong: os net cpu mem disk:sda nic:eth0 mnt:/data dir:/etc file:/etc/hosts
  size:/var big:/ grep:/etc:6379 pid:1 svc:nginx.service ctr:TÊN port:tcp:public:443 peer:10.0.0.5

  -i KHÓA       dùng khóa SSH này
  --password    hỏi mật khẩu SSH, chỉ giữ trong RAM
  --sudo        đọc bằng quyền root qua sudo (server sẽ ghi lại trong log sudo)
  --accept-new  tin host key ở lần kết nối đầu tiên và lưu vào known_hosts
  --raw         không che các giá trị giống mật khẩu
  --port SỐ     port trên máy này cho lệnh open
  --no-browser  chỉ in đường dẫn, không tự mở trình duyệt
  --also CHỖ    thêm vào phiên ghi (lặp lại được)
  --only        chỉ ghi toàn cảnh và những chỗ nêu bằng --also
  --minutes SỐ  thời gian ghi tối đa, mặc định 5";

fn target(dest: String, user: Option<String>) -> Result<(String, String, u16)> {
    let (user, rest) = match dest.rsplit_once('@') {
        Some((u, r)) => (u.to_string(), r.to_string()),
        None => (user.context("cần user@host")?, dest),
    };
    // Only host:port; a bare IPv6 address has several colons.
    let (host, port) = match rest.split_once(':') {
        Some((h, p)) if !p.contains(':') => (h.to_string(), p.parse().context("port không hợp lệ")?),
        _ => (rest, 22),
    };
    if host.is_empty() || user.is_empty() {
        bail!("cần user@host")
    }
    Ok((user, host, port))
}

#[tokio::main]
async fn main() -> Result<()> {
    let mut a = std::env::args().skip(1);
    let cmd = a.next().unwrap_or_default();
    let (mut free, mut also) = (Vec::new(), Vec::new());
    let (mut key, mut out, mut port, mut minutes) = (None, None, 0, 5);
    let (mut password, mut sudo, mut accept_new, mut raw, mut browser, mut only) = (false, false, false, false, true, false);
    while let Some(x) = a.next() {
        let mut value = || a.next().ok_or_else(|| anyhow!("{x} cần một giá trị"));
        match x.as_str() {
            "-i" => key = Some(PathBuf::from(value()?)),
            "-o" => out = Some(PathBuf::from(value()?)),
            "--port" => port = value()?.parse().context("port không hợp lệ")?,
            "--minutes" => minutes = value()?.parse().context("số phút không hợp lệ")?,
            "--also" => also.push(value()?),
            "--password" => password = true,
            "--sudo" => sudo = true,
            "--accept-new" => accept_new = true,
            "--raw" => raw = true,
            "--only" => only = true,
            "--no-browser" => browser = false,
            _ if x.starts_with('-') => bail!("không hiểu {x}\n\n{USAGE}"),
            _ => free.push(x),
        }
    }
    let mut free = free.into_iter();
    match cmd.as_str() {
        "script" => match free.next() {
            Some(id) => {
                print!("{}", String::from_utf8_lossy(&xray_core::look::plan(&Ask { raw, ..Ask::new(&id) }, "NGẪU_NHIÊN").map_err(|e| anyhow!(e))?))
            }
            None => print!("{}", xray_core::SCAN_SCRIPT),
        },
        "parse" => {
            println!("{}", serde_json::to_string_pretty(&work::parse(&std::fs::read_to_string(free.next().ok_or_else(|| anyhow!(USAGE))?)?)?)?)
        }
        "open" | "scan" | "look" | "record" => {
            let me = std::env::var("USER").or_else(|_| std::env::var("USERNAME")).ok();
            let (user, host, ssh_port) = target(free.next().ok_or_else(|| anyhow!(USAGE))?, me)?;
            let place = if cmd == "look" { Some(free.next().ok_or_else(|| anyhow!(USAGE))?) } else { None };
            if cmd == "record" && out.is_none() {
                bail!("record cần -o FILE")
            }
            let c = Conn::open(Target { user, host, port: ssh_port, key, password, accept_new, sudo }).await?;
            match cmd.as_str() {
                "open" => return serve::open(c, port, browser).await,
                "scan" => {
                    let r = work::scan_raw(&c, work::WAIT).await?;
                    if raw {
                        print!("{r}")
                    } else {
                        println!("{}", serde_json::to_string_pretty(&work::parse(&r)?)?)
                    }
                    c.close().await;
                }
                "look" => {
                    let d = work::look(&c, &Ask { raw, ..Ask::new(&place.unwrap()) }, &work::Names::new()).await?;
                    println!("{}", serde_json::to_string_pretty(&d)?);
                    c.close().await;
                }
                _ => {
                    let c = Arc::new(c);
                    let s = work::record(c.clone(), also, only, minutes).await?;
                    c.close().await;
                    let p = out.unwrap();
                    std::fs::write(&p, serde_json::to_vec(&s)?)?;
                    eprintln!("Đã ghi {} chỗ vào {}", s.details.len(), p.display());
                }
            }
        }
        _ => println!("{USAGE}"),
    }
    Ok(())
}
