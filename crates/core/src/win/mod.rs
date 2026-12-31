//! Windows Server: the same questions, asked in PowerShell.

pub mod act;
pub mod edit;
mod scan;
pub(crate) mod wall;

pub(crate) use scan::{inside, parse, person, slashes, stands_for, title, why, Service, OWN, PROGRAMS};

use std::sync::LazyLock;

/// What is run on the server. The script itself travels over stdin, as text, so nothing has to be written there and nothing is hidden from
/// whoever watches over that machine. It holds no `$`, so cmd, PowerShell and bash all hand it on unchanged, whichever of them the server uses.
/// It says how many lines to read, since what follows on the same line may be a file on its way to the server.
/// -10 is the name Windows itself has for the standard input. The reader .NET keeps for it must not be used: OpenSSH hands over a pipe made for
/// waiting in another way, so whoever asks at a moment when nothing has come yet waits for ever, even when everything arrives a moment later.
pub fn boot(script: &[u8]) -> String {
    let lines = script.iter().filter(|b| **b == b'\n').count().max(1);
    let utf8 = "New-Object Text.UTF8Encoding 0";
    let stdin = "New-Object IO.FileStream (New-Object Microsoft.Win32.SafeHandles.SafeFileHandle ([IntPtr](-10)),0),1,1";
    format!("powershell -NoProfile -NonInteractive -Command \"[Console]::OutputEncoding={utf8};[Console]::SetIn((New-Object IO.StreamReader ({stdin}),({utf8}),0,65536));iex((1..{lines}|foreach{{[Console]::In.ReadLine()}})-join[char]10)\"")
}

/// How a server introduces itself before the login: "SSH-2.0-OpenSSH_for_Windows_9.5"
pub fn greets(id: &str) -> bool {
    id.contains("for_Windows") || id.contains("WinSSHD")
}
/// What cmd and PowerShell say to a command only a Unix has.
pub fn stranger(err: &str) -> bool {
    err.contains("is not recognized as")
}

/// What XML writes in place of the letters it uses itself
pub(crate) fn plain(x: &str) -> String {
    x.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&apos;", "'").replace("&amp;", "&")
}

/// The scan, which ends itself after `limit` seconds: Windows lets a command run on when the line is cut.
pub fn scan_script(limit: u64) -> String {
    static BODY: LazyLock<String> = LazyLock::new(|| crate::unix(concat!(include_str!("head.ps1"), include_str!("scan.ps1"))));
    format!("$W = {limit}; $K = 'XRAY'; $E = 'END'\n{}", *BODY)
}

/// A script that changes something: what every script starts with, and then `body`, which finds `vars` set.
fn changing(nonce: &str, vars: &str, body: &str) -> Vec<u8> {
    let head = concat!(include_str!("head.ps1"), include_str!("../look/win/look.ps1"));
    crate::unix(&format!("$W = 140; $K = '{nonce}'; $E = '{nonce} end'\n{vars}{head}{body}part done {{}}\n")).into_bytes()
}

/// A script that carries bytes from here or to here. It says itself when it is done, and keeps its own time.
pub(crate) fn moving(nonce: &str, vars: &[(&str, &str)], body: &str) -> Vec<u8> {
    let vars: String = vars.iter().map(|(k, v)| format!("${k} = {}\n", crate::look::win::quote(v))).collect();
    let head = concat!(include_str!("head.ps1"), include_str!("carry.ps1"));
    crate::unix(&format!("$W = 60; $K = '{nonce}'; $E = '{nonce} end'\n{vars}{head}{body}")).into_bytes()
}
