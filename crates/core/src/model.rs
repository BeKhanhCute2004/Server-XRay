use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum GroupStatus {
    Ok,
    /// Some rows could be read, but details were hidden from this account.
    Partial,
    Denied,
    Missing,
    Timeout,
    Failed,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum Kind {
    Port,
    Peer,
    Service,
    Container,
    Process,
    Volume,
    Mount,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug, Default)]
#[serde(rename_all = "snake_case")]
pub enum Severity {
    #[default]
    Ok,
    Info,
    Warn,
    Crit,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Node {
    pub id: String,
    pub kind: Kind,
    pub label: String,
    pub severity: Severity,
    pub detail: BTreeMap<String, String>,
    /// How full or busy it is, 0 to 100, when that is known.
    pub load: Option<f64>,
    /// The largest processes inside a service or container.
    pub members: Vec<Member>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Member {
    pub pid: u32,
    pub name: String,
    pub user: String,
    pub state: String,
    /// Percent of one core at this moment.
    pub cpu: f64,
    pub rss_kb: u64,
    pub threads: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Nic {
    pub name: String,
    pub addresses: Vec<String>,
    pub rx_bps: f64,
    pub tx_bps: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Disk {
    pub name: String,
    pub read_bps: f64,
    pub write_bps: f64,
    pub busy_pct: f64,
    pub mounts: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Edge {
    pub from: String,
    pub to: String,
    /// "listens", "calls", "connects", "uses", "stored_on"
    pub kind: String,
    /// Open connections behind this link, 0 when it is not a connection.
    pub count: usize,
}

/// Talks with one far address about one port, as far as this machine can tell. The port is the one that answers:
/// there when this machine called, here when it was called.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Eq)]
pub struct Talk {
    pub ip: String,
    pub port: u16,
    /// This machine called.
    pub out: bool,
    /// The program that called, or what was called here. Empty when this account may not know.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub who: String,
    /// Connections open now, closed within the last minute, and asked for without any answer.
    #[serde(default, skip_serializing_if = "none")]
    pub open: usize,
    #[serde(default, skip_serializing_if = "none")]
    pub past: usize,
    #[serde(default, skip_serializing_if = "none")]
    pub stuck: usize,
    /// The address belongs to no machine: Kubernetes hands every call on to one of the pods of this Service, "shop/cache".
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub via: String,
    /// Where such a call may end up: "10.244.2.3:6379"
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub to: Vec<String>,
}
fn none(n: &usize) -> bool {
    *n == 0
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default)]
pub struct Host {
    /// "windows", or nothing for Linux.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub system: String,
    pub hostname: String,
    /// The Windows domain it belongs to, if any.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub domain: String,
    /// The server's own clock when it answered, and its time zone such as "+0700".
    pub now: i64,
    pub tz: String,
    pub os: String,
    pub kernel: String,
    pub uptime_s: u64,
    pub cores: u32,
    pub load1: f64,
    pub cpu_pct: Option<f64>,
    pub mem_total_kb: u64,
    pub mem_available_kb: u64,
    pub mem_free_kb: u64,
    /// Page cache and buffers: the kernel hands these back when programs need memory.
    pub mem_cache_kb: u64,
    pub core_pct: Vec<f64>,
    pub nics: Vec<Nic>,
    pub disks: Vec<Disk>,
    /// Process count by state letter: R running, S sleeping, D waiting for disk, Z zombie...
    pub states: BTreeMap<String, usize>,
    pub threads: u32,
    pub swap_total_kb: u64,
    pub swap_free_kb: u64,
    pub addresses: Vec<String>,
    pub process_count: usize,
    pub connection_count: usize,
    /// The address this very visit came from, as the server sees it.
    pub visitor: String,
    /// The server is itself a container (Docker, LXC), so hardware numbers may be those of the machine around it.
    pub boxed: bool,
}

/// What a file that decides who may do what looked like, without its contents.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(default)]
pub struct FileMark {
    pub mtime: i64,
    pub size: u64,
    pub mode: String,
    pub owner: String,
    /// CRC of the contents, when this account may read the file.
    pub sum: Option<u32>,
}

/// Fingerprints that make "what changed since yesterday" cheap to answer.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq, Eq)]
#[serde(default)]
pub struct Marks {
    pub files: BTreeMap<String, FileMark>,
    /// People who can log in: name to "uid shell".
    pub users: BTreeMap<String, String>,
    /// Members of the powerful groups, such as sudo and docker.
    pub groups: BTreeMap<String, Vec<String>>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Finding {
    pub severity: Severity,
    pub penalty: u32,
    pub title: String,
    pub node: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Health {
    pub score: u32,
    pub findings: Vec<Finding>,
    /// Groups that could not be read, so the score says nothing about them.
    pub not_assessed: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Snapshot {
    pub schema: u32,
    pub taken_at: u64,
    pub host: Host,
    pub groups: BTreeMap<String, GroupStatus>,
    /// Why a group could not be read, in the server's own words.
    #[serde(default)]
    pub reasons: BTreeMap<String, String>,
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
    /// Every machine this one talks to, also those that `nodes` folds together.
    #[serde(default)]
    pub talks: Vec<Talk>,
    pub health: Health,
    #[serde(default)]
    pub marks: Marks,
}
