//! Questions during a login, put to the person at this terminal.

use std::io::{IsTerminal, Write};
use xray_engine::fail;
use xray_engine::login::{Answer, Asker, Question};

pub struct Terminal {
    /// Trust a server that has not been seen before
    pub accept_new: bool,
}

fn hidden(text: String) -> std::io::Result<String> {
    rpassword::prompt_password(text)
}
fn plain(text: &str) -> std::io::Result<String> {
    if !std::io::stdin().is_terminal() {
        return Err(std::io::Error::other("cần gõ câu trả lời nhưng không có terminal"));
    }
    eprint!("{text}");
    std::io::stderr().flush()?;
    let mut s = String::new();
    std::io::stdin().read_line(&mut s)?;
    Ok(s.trim_end_matches(['\n', '\r']).to_string())
}

fn answer(q: Question, accept_new: bool) -> std::io::Result<Vec<String>> {
    let wrong = |again: bool| if again { "Chưa đúng. " } else { "" };
    let yes = |s: String| ["y", "yes", "co", "có"].contains(&s.trim().to_lowercase().as_str());
    Ok(match q {
        Question::HostKey { host, port, algorithm, fingerprint } => {
            if accept_new {
                eprintln!("Đã lưu host key mới của {host}: {fingerprint}");
                return Ok(vec!["save".into()]);
            }
            eprintln!(
                "Chưa biết host key của {host} port {port} ({algorithm}).\n  Dấu vân tay: {fingerprint}\n  Đối chiếu với người quản lý server."
            );
            vec![if yes(plain("Tin và lưu lại? (y/N) ")?) { "save" } else { "no" }.into()]
        }
        Question::OldCrypto { host, what } => {
            eprintln!("{host} chỉ có kiểu mã hóa cũ, không còn an toàn: {what}");
            vec![if yes(plain("Vẫn nối? (y/N) ")?) { "yes" } else { "no" }.into()]
        }
        Question::Passphrase { path, again, .. } => vec![hidden(format!("{}Passphrase của {path} (Enter để bỏ qua khóa này): ", wrong(again)))?],
        Question::Password { host, user, again } => vec![hidden(format!("{}Mật khẩu của {user}@{host} (chỉ giữ trong RAM): ", wrong(again)))?],
        Question::Prompts { title, text, prompts, again, .. } => {
            for l in [wrong(again), &title, &text].into_iter().filter(|l| !l.trim().is_empty()) {
                eprintln!("{l}");
            }
            prompts.iter().map(|p| if p.echo { plain(&p.text) } else { hidden(p.text.clone()) }).collect::<Result<_, _>>()?
        }
        Question::Sudo { host, user, again } => vec![hidden(format!("{}Mật khẩu sudo của {user}@{host} (chỉ giữ trong RAM): ", wrong(again)))?],
    })
}

impl Asker for Terminal {
    fn ask(&self, q: Question) -> Answer {
        let accept_new = self.accept_new;
        Box::pin(async move {
            // Typing blocks, and the connection has to stay alive meanwhile.
            tokio::task::spawn_blocking(move || answer(q, accept_new)).await?.map_err(|e| fail("cancelled", format!("Không hỏi được: {e}")))
        })
    }
}
