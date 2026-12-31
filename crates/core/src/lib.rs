//! Turns the raw output of one read-only scan into a normalised snapshot.

pub mod act;
pub mod diff;
pub mod edit;
mod health;
pub mod look;
pub mod model;
mod parse;
pub mod redact;

pub use model::{GroupStatus, Kind, Severity, Snapshot};
pub use parse::{other_system, parse};

/// The exact script sent to the server. Print it with `xray script` to audit it.
pub const SCAN_SCRIPT: &str = concat!(include_str!("ps.sh"), include_str!("shares.sh"), include_str!("socks.sh"), include_str!("scan.sh"));
/// Line ends of Windows would break every script on a server, so sources checked out with them do not compile.
const _: () = {
    let (b, mut i) = (SCAN_SCRIPT.as_bytes(), 0);
    while i < b.len() {
        assert!(b[i] != b'\r', "the scripts have Windows line ends: check the sources out with the .gitattributes of the repository");
        i += 1;
    }
};
