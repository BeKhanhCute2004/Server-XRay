use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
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

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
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

#[derive(Serialize, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug, Default)]
#[serde(rename_all = "snake_case")]
pub enum Severity {
    #[default]
    Ok,
    Info,
    Warn,
    Crit,
}

#[derive(Serialize, Clone, Debug)]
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

#[derive(Serialize, Clone, Debug)]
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

#[derive(Serialize, Clone, Debug)]
pub struct Nic {
    pub name: String,
    pub addresses: Vec<String>,
    pub rx_bps: f64,
    pub tx_bps: f64,
}

#[derive(Serialize, Clone, Debug)]
pub struct Disk {
    pub name: String,
    pub read_bps: f64,
    pub write_bps: f64,
    pub busy_pct: f64,
    pub mounts: Vec<String>,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Edge {
    pub from: String,
    pub to: String,
    /// "listens", "calls", "connects", "uses", "stored_on"
    pub kind: String,
    /// Open connections behind this link, 0 when it is not a connection.
    pub count: usize,
}

#[derive(Serialize, Clone, Debug, Default)]
pub struct Host {
    pub hostname: String,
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
}

#[derive(Serialize, Clone, Debug)]
pub struct Finding {
    pub severity: Severity,
    pub penalty: u32,
    pub title: String,
    pub node: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Health {
    pub score: u32,
    pub findings: Vec<Finding>,
    /// Groups that could not be read, so the score says nothing about them.
    pub not_assessed: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct Snapshot {
    pub schema: u32,
    pub taken_at: u64,
    pub host: Host,
    pub groups: BTreeMap<String, GroupStatus>,
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
    pub health: Health,
}
