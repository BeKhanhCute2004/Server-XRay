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
pub const SCAN_SCRIPT: &str = concat!(include_str!("ps.sh"), include_str!("scan.sh"));
