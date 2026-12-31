//! What is done with a connection: scan, look closer, and record a whole session.

use crate::conn::Conn;
use crate::{fail, now};
use anyhow::Result;
use serde::Serialize;
use std::collections::{BTreeMap, BinaryHeap, HashMap, HashSet};
use std::sync::{atomic::Ordering::SeqCst, Arc};
use std::time::{Duration, Instant};
use xray_core::look::{self, Ask, Detail};
use xray_core::win;
use xray_core::{GroupStatus, Kind, Snapshot};

pub fn nonce() -> String {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).expect("hệ điều hành không cho số ngẫu nhiên");
    b.iter().map(|x| format!("{x:02x}")).collect()
}

pub fn parse(raw: &str) -> Result<Snapshot> {
    if !raw.contains("@@XRAY host") {
        return Err(fail("refused", "Server không trả về dữ liệu quét. Tài khoản này có thể không được phép chạy lệnh."));
    }
    if let Some(x) = xray_core::other_system(raw) {
        return Err(fail("refused", format!("Server này chạy {x}. Bản này soi được Linux và Windows Server.")));
    }
    Ok(xray_core::parse(raw, now()))
}

/// `wait` is how many seconds one command on the server may take before it is given up.
pub const WAIT: u64 = 2;
pub const PATIENT: u64 = 10;

pub async fn scan_raw(c: &Conn, wait: u64) -> Result<String> {
    let limit = Duration::from_secs(10 + wait * 5);
    let script = |c: &Conn| if c.windows() { win::scan_script(limit.as_secs()) } else { format!("W={wait}\n{}", *xray_core::SCAN_SCRIPT) };
    let whole = |o: &[u8]| String::from_utf8_lossy(&o[o.len().saturating_sub(400)..]).contains("\n@@END done 0");
    let known = c.windows();
    let mut o = c.run(script(c).as_bytes(), limit, false, whole).await;
    // Only now it turned out what kind of machine this is.
    if c.windows() != known {
        o = c.run(script(c).as_bytes(), limit, false, whole).await;
    }
    let o = o?;
    let mut raw = String::from_utf8_lossy(&o.out).into_owned();
    c.admin.store(c.windows() && raw.contains("\nadmin=1\n"), SeqCst);
    if o.cut {
        raw.push_str("\n@@CUT\n");
    } else if !whole(&o.out) {
        raw.push_str(&format!("\n@@SAID {}\n", o.err.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("")));
    }
    Ok(raw)
}

/// Scans, and once more with patience when something did not answer in time. Gives what the server said and what it means.
pub async fn scan(c: &Conn, say: impl Fn(String)) -> Result<(String, Snapshot)> {
    let first = scan_raw(c, WAIT);
    tokio::pin!(first);
    let mut raw = tokio::select! {
        r = &mut first => r?,
        _ = tokio::time::sleep(Duration::from_secs(8)) => {
            say("Server trả lời rất chậm, vẫn đang chờ".into());
            first.await?
        }
    };
    let mut s = parse(&raw)?;
    if s.groups.values().any(|g| *g == GroupStatus::Timeout) {
        say("Server đang chậm, quét lại và chờ lâu hơn".into());
        raw = scan_raw(c, PATIENT).await?;
        s = parse(&raw)?;
    }
    Ok((raw, s))
}

/// What the containers behind the short ids of the control groups are called, in an id of the screen and by people, taken from the last scan.
/// The same behind the addresses they have, as "@10.244.0.12".
pub type Names = HashMap<String, (String, String)>;

pub fn names(s: &Snapshot) -> Names {
    let mut out = Names::new();
    // "web/log-tail" comes after "web", which speaks for the whole pod.
    let mut list: Vec<_> = s.nodes.iter().filter(|n| n.kind == Kind::Container).collect();
    list.sort_by_key(|n| n.label.contains('/'));
    for n in list {
        let (Some(id), Some(name)) = (n.detail.get("id"), n.id.strip_prefix("ctr:")) else { continue };
        let is = (name.to_string(), n.label.clone());
        // Several pods of one kind have the same short name; behind an address it matters which of them it is.
        let whole = (is.0.clone(), n.detail.get("pod").cloned().unwrap_or_else(|| is.1.clone()));
        for ip in n.detail.get("ip").into_iter().flat_map(|x| x.split(", ")) {
            out.entry(format!("@{ip}")).or_insert_with(|| whole.clone());
        }
        out.insert(id.clone(), is);
    }
    out
}

pub async fn look(c: &Conn, ask: &Ask, names: &Names) -> Result<Detail> {
    let n = nonce();
    let ask = &Ask { windows: c.windows(), ..ask.clone() };
    let script = look::plan(ask, &n).map_err(|e| fail("bad_request", e))?;
    let t = Instant::now();
    let mut o = c.run(&script, Duration::from_secs(40), look::heavy(ask), |o| look::whole(o, &n)).await?;
    let took = t.elapsed().as_millis() as u64;
    if o.cut {
        o.out.extend_from_slice(look::cut(&n).as_bytes());
    }
    let mut d = look::read(ask, &n, &o.out, took);
    if !o.cut && !look::whole(&o.out, &n) {
        d.stumbled(&o.err);
    }
    d.name_containers(names);
    Ok(d)
}

#[derive(Serialize)]
pub struct Session {
    pub schema: u32,
    pub target: String,
    pub snapshot: Snapshot,
    pub details: BTreeMap<String, Detail>,
}

/// How many of each kind a recording may hold.
fn cap(kind: &str) -> usize {
    match kind {
        "dir" => 200,
        "file" => 330,
        "pid" => 70,
        "size" => 40,
        "big" | "evt" => 4,
        "peer" => 25,
        "os" | "net" | "cpu" | "mem" | "kube" => 1,
        _ => 60,
    }
}

/// Folders full of files nobody opens during an investigation.
fn dull(path: &str) -> bool {
    if path.as_bytes().get(1) == Some(&b':') {
        let p = path[2..].to_ascii_lowercase();
        let worth = ["/windows/system32/drivers/etc", "/windows/system32/inetsrv/config", "/windows/logs", "/windows/system32/logfiles/w3svc"];
        // What stands right at the top is kept, so that nothing seems to be missing there.
        let deep = [
            "/windows/",
            "/program files",
            "/$recycle.bin",
            "/system volume information",
            "/recovery",
            "/programdata/microsoft",
            "/programdata/package cache",
        ];
        let skip = deep.iter().any(|s| p.starts_with(s)) && p.matches('/').count() > 1 && !worth.iter().any(|w| p.starts_with(w));
        return skip || p.contains("/node_modules/") || p.contains("/.git/") || p.contains("/appdata/");
    }
    let skip = [
        "/sys",
        "/dev",
        "/run",
        "/boot",
        "/snap",
        "/lost+found",
        "/usr/lib",
        "/usr/share",
        "/usr/include",
        "/usr/src",
        "/lib",
        "/bin",
        "/sbin",
        "/usr/bin",
        "/usr/sbin",
        "/var/lib/dpkg",
        "/var/lib/apt",
        "/var/cache",
        "/etc/ssl/certs",
        "/etc/alternatives",
        "/etc/rc",
        "/etc/apparmor.d/",
        "/var/lib/docker/overlay2",
        "/var/lib/docker/rootfs",
    ];
    // Files of a container are read through /proc/PID/root, which is worth keeping at the top level only.
    let inside = path.strip_prefix("/proc/").map(|p| !p.contains("/root") || p.matches('/').count() > 3);
    inside.unwrap_or(false) || skip.iter().any(|s| path.starts_with(s)) || path.contains("/node_modules/") || path.contains("/.git/")
}

fn rank(id: &str, depth: usize) -> i64 {
    let (kind, arg) = id.split_once(':').unwrap_or((id, ""));
    let base = match kind {
        "os" | "net" | "cpu" | "mem" | "kube" => 0,
        "mnt" | "disk" | "nic" | "svc" | "ctr" | "port" => 1,
        "peer" => 3,
        "pid" => 4,
        "size" | "big" => 5,
        _ => 6,
    };
    let near = [":/inetpub", ":/programdata/ssh", ":/users"].iter().any(|p| arg.get(1..).is_some_and(|a| a.to_ascii_lowercase().starts_with(p)))
        || ["/etc/nginx", "/etc/systemd/system", "/data", "/opt", "/srv", "/home", "/var/log", "/var/www", "/root"]
            .iter()
            .any(|p| arg.starts_with(p));
    base * 10 + depth as i64 * 4 - if near { 8 } else { 0 }
}

/// A recording keeps one screenful of a long text: the end of a log, the start of anything else.
fn shorten(d: &mut Detail) {
    const MAX: usize = 48 * 1024;
    for t in d.parts.iter_mut().filter_map(|p| p.text.as_mut()).filter(|t| t.body.len() > MAX) {
        let n = t.body.len();
        t.body = if t.lang == "log" {
            t.body[t.body.floor_char_boundary(n - MAX)..].to_string().split_once('\n').map(|x| x.1.to_string()).unwrap_or_default()
        } else {
            t.body[..t.body.floor_char_boundary(MAX)].rsplit_once('\n').map(|x| x.0.to_string()).unwrap_or_default()
        };
    }
}

/// Scans, then follows links outwards from every part until the limits are reached.
/// `only`: read just the places in `extra`, instead of everything the scan names and what it leads to.
pub async fn record(c: Arc<Conn>, extra: Vec<String>, only: bool, minutes: u64, say: impl Fn(String)) -> Result<Session> {
    let snapshot = scan(&c, &say).await?.1;
    let names = Arc::new(names(&snapshot));
    let mut heap = BinaryHeap::new();
    let mut seen = HashSet::new();
    let mut used: HashMap<String, usize> = HashMap::new();
    let mut add = |heap: &mut BinaryHeap<_>, id: String, depth: usize, always: bool| {
        let kind = id.split(':').next().unwrap_or("").to_string();
        let arg = id.split_once(':').map(|x| x.1).unwrap_or("");
        if !always && matches!(kind.as_str(), "dir" | "file" | "size") && dull(arg) || !seen.insert(id.clone()) {
            return;
        }
        heap.push((std::cmp::Reverse((if always { -100 } else { rank(&id, depth) }, id)), kind, depth));
    };
    for id in extra {
        add(&mut heap, Ask::new(&id).id, 0, true)
    }
    let windows = c.windows();
    let start = if windows {
        ["os", "net", "cpu", "mem", "dir:/", "evt:", "evt:System", "evt:Application"].as_slice()
    } else {
        &["os", "net", "cpu", "mem", "dir:/", "size:/", "big:/"]
    };
    for &id in start.iter().filter(|_| !only) {
        add(&mut heap, id.into(), 0, false)
    }
    if !only && snapshot.nodes.iter().any(|n| n.detail.contains_key("pod")) {
        add(&mut heap, "kube".into(), 0, false)
    }
    for n in snapshot.nodes.iter().filter(|_| !only) {
        match n.kind {
            Kind::Mount => {
                add(&mut heap, n.id.clone(), 0, false);
                for k in ["dir", "size", "big"] {
                    add(&mut heap, format!("{k}:{}{}", n.label, if windows { "/" } else { "" }), 1, false)
                }
            }
            Kind::Volume => {
                if let Some(p) = n.detail.get("path") {
                    add(&mut heap, format!("dir:{p}"), 1, false)
                }
            }
            Kind::Process => {}
            _ => add(&mut heap, n.id.clone(), 0, false),
        }
        for m in &n.members {
            add(&mut heap, format!("pid:{}", m.pid), 1, false)
        }
    }
    for n in snapshot.host.nics.iter().filter(|_| !only) {
        add(&mut heap, format!("nic:{}", n.name), 0, false)
    }
    for d in snapshot.host.disks.iter().filter(|_| !only) {
        add(&mut heap, format!("disk:{}", d.name), 0, false)
    }

    let end = Instant::now() + Duration::from_secs(minutes * 60);
    let mut details = BTreeMap::new();
    let mut jobs = tokio::task::JoinSet::new();
    loop {
        while jobs.len() < 3 && Instant::now() < end {
            let Some((std::cmp::Reverse((_, id)), kind, depth)) = heap.pop() else { break };
            let n = used.entry(kind.clone()).or_default();
            if *n >= cap(&kind) {
                continue;
            }
            *n += 1;
            let (c, names) = (c.clone(), names.clone());
            jobs.spawn(async move { (look(&c, &Ask::new(&id), &names).await, id, depth) });
        }
        let Some(r) = jobs.join_next().await else { break };
        let (r, id, depth) = r?;
        match r {
            // A process that ended between the scan and now is not worth keeping.
            Ok(d) if !d.found && id.starts_with("pid:") => {}
            Ok(mut d) => {
                let links = d
                    .facts
                    .iter()
                    .filter_map(|f| f.link.clone())
                    .chain(d.parts.iter().filter_map(|p| p.table.as_ref()).flat_map(|t| t.rows.iter().filter_map(|r| r.link.clone())));
                for l in links.filter(|_| !only) {
                    if let Some(p) = l.strip_prefix("dir:").filter(|p| p.matches('/').count() < 4) {
                        add(&mut heap, format!("size:{p}"), depth + 1, false)
                    }
                    add(&mut heap, l, depth + 1, false);
                }
                shorten(&mut d);
                // There is no server behind a recording for the buttons to act on.
                d.acts.clear();
                details.insert(id, d);
                if details.len() % 25 == 0 {
                    say(format!("Đã đọc {} chỗ", details.len()))
                }
            }
            Err(e) => say(format!("Bỏ qua {id}: {e:#}")),
        }
    }
    Ok(Session { schema: 3, target: c.name(), snapshot, details })
}
