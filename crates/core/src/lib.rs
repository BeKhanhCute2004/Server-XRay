//! Turns the raw output of one read-only scan into a normalised snapshot.

pub mod act;
pub mod carry;
pub mod diff;
pub mod edit;
mod health;
mod kube;
pub mod look;
pub mod model;
mod parse;
pub mod redact;
mod talk;
pub mod win;

pub use model::{GroupStatus, Kind, Severity, Snapshot};
pub use parse::{other_system, parse};

use std::sync::LazyLock;

/// Sources checked out on Windows may hold CRLF, and to a shell on Linux the CR is a part of the last word. None of it may reach a server.
pub(crate) fn unix(s: &str) -> String {
    s.replace('\r', "")
}

/// The exact script sent to the server. Print it with `xray script` to audit it.
pub static SCAN_SCRIPT: LazyLock<String> = LazyLock::new(|| {
    unix(concat!(include_str!("ps.sh"), include_str!("shares.sh"), include_str!("socks.sh"), include_str!("kube.sh"), include_str!("scan.sh")))
});
