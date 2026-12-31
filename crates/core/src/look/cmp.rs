//! What two servers are set side by side for, one topic at a time. Each topic gives tables whose first cell names the thing, so that the screen
//! can put the lines of two servers next to each other. The tag of a row says what a difference means there: "own" is different on every machine
//! by nature, "live" moves by itself, "auto" is worked out by the kernel from the size of the machine, "sys" belongs to the system.
use super::fs::{items, unlisted};
use super::net::routes;
use super::rights::{sudo, People};
use super::run::secret_row;
use super::{bytes, num, span, words, Detail, Row, Secs, FINE, GOT};
use crate::model::GroupStatus::{self, Denied, Failed, Partial};
use crate::model::Severity::{Crit, Info, Warn};
use crate::parse::{scope, unescape};
use crate::{kube, redact};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};

/// Stands for what could not be read. Next to it nothing counts as a difference.
pub(super) const HIDDEN: &str = "?";

/// Name, title
pub const TOPICS: [(&str, &str); 13] = [
    ("os", "Hệ điều hành"),
    ("hw", "Phần cứng và ổ đĩa"),
    ("kernel", "Tham số kernel"),
    ("pkgs", "Phần mềm đã cài"),
    ("units", "Service"),
    ("ctrs", "Container"),
    ("kube", "Kubernetes"),
    ("cron", "Lịch chạy"),
    ("users", "Người dùng và quyền"),
    ("ssh", "Cách đăng nhập SSH"),
    ("net", "Mạng và DNS"),
    ("fw", "Tường lửa"),
    ("tree", "File và thư mục"),
];

pub fn cmp(s: &Secs, topic: &str, d: &mut Detail) {
    d.title = TOPICS.iter().find(|t| t.0 == topic).map_or(topic, |t| t.1).into();
    match topic {
        "os" => os(s, d),
        "hw" => hw(s, d),
        "kernel" => kernel(s, d),
        "pkgs" => pkgs(s, d),
        "units" => units(s, d),
        "ctrs" => ctrs(s, d),
        "kube" => kube(s, d),
        "cron" => cron(s, d),
        "users" => users(s, d),
        "ssh" => ssh(s, d),
        "net" => net(s, d),
        "fw" => fw(s, d),
        _ => d.found = false,
    }
}

/// "NAME=value" lines
fn values(raw: &str) -> HashMap<&str, &str> {
    raw.lines().filter_map(|l| l.split_once('=')).map(|(k, v)| (k, v.trim().trim_matches('"'))).collect()
}

/// "/etc/x.conf:the line": the file and what stands in it
fn said(raw: &str) -> impl Iterator<Item = (&str, &str)> {
    raw.lines().filter_map(|l| l.split_once(':')).map(|(f, l)| (f, l.trim()))
}

/// The same name more than once: its values stand next to each other, in the order they were given.
fn gather(list: impl IntoIterator<Item = (String, String)>) -> Vec<(String, String)> {
    let mut out: Vec<(String, String)> = vec![];
    for (k, v) in list {
        match out.iter_mut().find(|x| x.0 == k) {
            Some(x) => x.1.push_str(&format!(", {v}")),
            None => out.push((k, v)),
        }
    }
    out
}

/// A table of names and values. What nobody could find out is left out.
fn facts(d: &mut Detail, id: &str, title: &str, command: &str, st: GroupStatus, rows: Vec<(&str, String, &str)>) {
    let rows = rows.into_iter().filter(|r| !r.1.trim().is_empty()).map(|(k, v, tag)| Row::new([k.to_string(), v]).tag(tag)).collect();
    d.table(id, title, command, st, &["Mục", "Giá trị"], rows);
}

/// "size|checksum|path" of single files, whose content is told apart by the checksum
fn sums(raw: &str) -> Vec<Row> {
    let mut rows: Vec<Row> = raw
        .lines()
        .filter_map(|l| {
            let [size, sum, path] = l.splitn(3, '|').collect::<Vec<_>>()[..] else { return None };
            // Without the right to read it, only its size is known.
            let sum = if sum.is_empty() { HIDDEN.into() } else { brief(sum) };
            Some(Row::new([path.to_string(), bytes(num(size)), sum]).link(format!("file:{path}")).weight(num(size)))
        })
        .collect();
    rows.sort_by(|a, b| a.cells[0].cmp(&b.cells[0]));
    rows
}

/// Enough of a checksum to tell two contents apart
fn brief(sum: &str) -> String {
    sum.trim_start_matches("sha256:").chars().take(10).collect()
}

fn os(s: &Secs, d: &mut Detail) {
    let (rel, clock) = (values(s.get("rel")), values(s.good("clock")));
    let g = |k: &str| rel.get(k).copied().unwrap_or("").to_string();
    let mut peers: Vec<&str> = said(s.get("peers"))
        .flat_map(|(_, l)| match l.split_once('=') {
            Some((k, v)) if k.trim_end().ends_with("NTP") => v.split_whitespace().collect::<Vec<_>>(),
            _ => l.split_whitespace().skip(1).take(1).collect(),
        })
        .collect();
    peers.sort_unstable();
    peers.dedup();
    let by: Vec<&str> = s.get("sync").lines().filter_map(|l| l.split_whitespace().next()).map(|u| u.trim_end_matches(".service")).collect();
    let by = if by.is_empty() { String::new() } else { format!(", bằng {}", by.join(", ")) };
    let synced = match clock.get("NTPSynchronized").copied() {
        Some("yes") => format!("đang đồng bộ{by}"),
        Some("no") => format!("không đồng bộ{by}"),
        _ => by.trim_start_matches(", bằng ").to_string(),
    };
    let zone = g("zone");
    let zone = zone.split_once("zoneinfo/").map_or(zone.as_str(), |x| x.1);
    let rows = vec![
        ("Bản hệ điều hành", g("PRETTY_NAME"), ""),
        ("Kernel", g("kernel"), ""),
        ("Kiến trúc", g("arch"), ""),
        ("Trình khởi động", if g("systemd").is_empty() { g("init") } else { g("systemd") }, ""),
        ("Ảo hóa", if g("virt") == "none" { "không, máy thật".into() } else { g("virt") }, ""),
        ("Múi giờ", format!("{zone} ({})", g("offset")), ""),
        ("Đồng bộ giờ", synced, ""),
        ("Máy chủ giờ", peers.join(", "), ""),
        (
            "SELinux",
            match g("selinux").as_str() {
                "1" => "đang chặn (enforcing)",
                "0" => "chỉ ghi lại (permissive)",
                _ => "không dùng",
            }
            .into(),
            "",
        ),
        ("AppArmor", if g("apparmor") == "Y" { "bật" } else { "không dùng" }.into(), ""),
        ("cgroup", if g("cgroup") == "cgroup2fs" { "v2" } else { "v1" }.into(), ""),
        ("Chờ khởi động lại", if g("reboot") == "1" { "có, bản cập nhật chưa có tác dụng" } else { "không" }.into(), ""),
        ("Tên máy", g("host"), "own"),
        ("machine-id", g("machine"), "own"),
        ("Đã chạy", span(num(g("uptime").split(' ').next().unwrap_or(""))), "live"),
    ];
    facts(d, "sys", "Thông tin chung", "cat /etc/os-release; uname -r; timedatectl", GOT, rows);
    let boot = gather(s.line("boot").split_whitespace().map(|w| w.split_once('=').map_or((w.into(), "có".into()), |(k, v)| (k.into(), v.into()))));
    let boot = boot.into_iter().map(|(k, v)| {
        // Which disk it starts from is a number of its own on every machine.
        let own =
            ["BOOT_IMAGE", "root", "resume", "resume_offset", "initrd", "ostree", "rd.lvm.lv", "rd.luks.uuid", "cryptdevice"].contains(&k.as_str());
        let row = secret_row(&k, &v);
        if own {
            row.tag("own")
        } else {
            row
        }
    });
    d.table("boot", "Tham số khởi động kernel", "cat /proc/cmdline", s.st("boot"), &["Tham số", "Giá trị"], boot.collect());
    let env = said(s.get("env")).filter_map(|(f, l)| {
        let (k, v) = l.trim_start_matches("export ").split_once('=')?;
        Some(secret_row(k.trim(), v.trim().trim_matches(['"', '\''])).link(format!("file:{f}")))
    });
    // The language stands in two files on Debian. Said twice alike, it is one thing.
    let mut once: Vec<Row> = vec![];
    env.for_each(|r| {
        if !once.iter().any(|x| x.cells == r.cells) {
            once.push(r)
        }
    });
    d.table("env", "Biến môi trường chung", "cat /etc/environment /etc/default/locale", GOT, &["Tên", "Giá trị"], once);
}

fn hw(s: &Secs, d: &mut Detail) {
    let cpu: HashMap<&str, &str> = s.get("cpu").lines().filter_map(|l| l.split_once(':')).map(|(k, v)| (k.trim(), v.trim())).collect();
    let ram: HashMap<&str, &str> = s.get("ram").lines().filter_map(|l| l.split_once([' ', ':'])).map(|(k, v)| (k, v.trim())).collect();
    let dmi = values(s.get("dmi"));
    let g = |k: &str| dmi.iter().find(|x| x.0.ends_with(k)).map_or("", |x| x.1).trim().to_string();
    let n = |k: &str| num(ram.get(k).copied().unwrap_or("").split(' ').next().unwrap_or(""));
    let gb = |k: &str| if n(k) > 0.0 { format!("{:.1} GB", n(k) / 1048576.0) } else { "không có".into() };
    let count = |k: &str| if n(k) > 0.0 { format!("{}", n(k)) } else { String::new() };
    let huge = n("HugePages_Total");
    let rows = vec![
        ("CPU", cpu.get("model name").or(cpu.get("CPU part")).map(|x| x.split_whitespace().collect::<Vec<_>>().join(" ")).unwrap_or_default(), ""),
        ("Số nhân CPU", count("cpus"), ""),
        ("Số CPU rời (socket)", count("sockets"), ""),
        ("Vùng nhớ NUMA", count("nodes"), ""),
        ("RAM", gb("MemTotal"), ""),
        ("Swap", gb("SwapTotal"), ""),
        ("Huge page giữ sẵn", if huge > 0.0 { format!("{huge} trang {}", bytes(n("Hugepagesize") * 1024.0)) } else { String::new() }, ""),
        ("Máy", format!("{} {}", g("sys_vendor"), g("product_name")).trim().to_string() + &g("base/model"), ""),
        ("Bản BIOS", g("bios_version"), ""),
        ("Khởi động kiểu", if s.get("ram").lines().any(|l| l == "efi") { "UEFI" } else { "BIOS" }.into(), ""),
    ];
    facts(d, "main", "Máy", "lscpu; free -h", GOT, rows);
    let speed = |x: &str| match num(x) {
        v if v >= 1000.0 => format!("{} Gbit/s", v / 1000.0),
        v if v > 0.0 => format!("{v} Mbit/s"),
        _ => String::new(),
    };
    let list = |n: &str| s.get(n).lines().map(|l| l.split('|').map(str::trim).collect::<Vec<_>>()).collect::<Vec<_>>();
    let disks = list("disks").into_iter().filter(|f| f.len() >= 5).map(|f| {
        let order = f[3].split_once('[').and_then(|x| x.1.split_once(']')).map_or(f[3], |x| x.0);
        Row::new([f[0].into(), bytes(num(f[1]) * 512.0), if f[2] == "1" { "đĩa quay" } else { "SSD" }.into(), f[4].to_string(), order.to_string()])
            .link(format!("disk:{}", f[0]))
    });
    d.table("disks", "Ổ đĩa", "lsblk -d -o NAME,SIZE,ROTA,MODEL,SCHED", GOT, &["Ổ", "Dung lượng", "Kiểu", "Model", "Bộ xếp hàng"], disks.collect());
    let sizes: HashMap<&str, f64> = s
        .get("df")
        .lines()
        .filter_map(|l| {
            let (f, at) = words(l, 6);
            Some((at.trim(), num(f.get(2)?) * 1024.0)).filter(|x| x.1 > 0.0)
        })
        .collect();
    let mut mounts: Vec<Row> = s
        .get("mounts")
        .lines()
        .filter_map(|l| {
            let f: Vec<&str> = l.split(' ').collect();
            let (dev, at, kind) = (*f.first()?, unescape(f.get(1)?), *f.get(2)?);
            let net = matches!(kind, "nfs" | "nfs4" | "cifs" | "smb3" | "ceph" | "glusterfs") || kind.starts_with("fuse.");
            let inner = [
                "/var/lib/docker/",
                "/var/lib/containers/",
                "/var/lib/containerd/",
                "/var/lib/kubelet/",
                "/run/",
                "/snap/",
                "/etc/",
                "/proc",
                "/sys",
                "/dev",
            ];
            let ours =
                at == "/" || (dev.starts_with("/dev/") || net || kind == "zfs") && kind != "squashfs" && !inner.iter().any(|p| at.starts_with(p));
            if !ours {
                return None;
            }
            // Sizes and places of one machine say nothing about how it is set up.
            let own =
                ["size=", "nr_inodes=", "stripe=", "addr=", "clientaddr=", "lowerdir=", "upperdir=", "workdir=", "fsid=", "uuid=", "index=", "xino="];
            let mut opts: Vec<&str> = f.get(3)?.split(',').filter(|o| *o != "seclabel" && !own.iter().any(|p| o.starts_with(p))).collect();
            opts.sort_unstable();
            let size = sizes.get(at.as_str()).copied().unwrap_or(0.0);
            let link = format!("mnt:{at}");
            Some(
                Row::new([at, kind.into(), if size > 0.0 { bytes(size) } else { String::new() }, redact::text(&opts.join(",")).0])
                    .link(link)
                    .weight(size),
            )
        })
        .collect();
    mounts.sort_by(|a, b| a.cells[0].cmp(&b.cells[0]));
    mounts.dedup_by(|a, b| a.cells[0] == b.cells[0]);
    d.table("mounts", "Phân vùng", "findmnt; df -h", GOT, &["Gắn ở", "Kiểu", "Dung lượng", "Tùy chọn"], mounts);
    let nics = list("nics")
        .into_iter()
        .filter(|f| f.len() >= 4)
        .map(|f| Row::new([f[0].into(), f[1].to_string(), speed(f[2]), f[3].to_string()]).link(format!("nic:{}", f[0])));
    d.table("nics", "Card mạng", "ethtool -i; ip link", GOT, &["Card", "Driver", "Tốc độ", "MTU"], nics.collect());
    let mut flags: Vec<&str> = cpu.get("flags").or(cpu.get("Features")).map(|x| x.split_whitespace().collect()).unwrap_or_default();
    flags.sort_unstable();
    d.table("flags", "Tính năng của CPU", "grep flags /proc/cpuinfo", GOT, &["Tính năng"], flags.into_iter().map(|f| Row::new([f])).collect());
}

/// Counters, names, random numbers and keys: nothing that anybody sets, or nothing for others to see.
fn moves(k: &str) -> bool {
    const NAMES: [&str; 25] = [
        "fs.aio-nr",
        "fs.dentry-state",
        "fs.file-nr",
        "fs.inode-nr",
        "fs.inode-state",
        "kernel.arch",
        "kernel.bootloader_type",
        "kernel.bootloader_version",
        "kernel.cad_pid",
        "kernel.domainname",
        "kernel.hostname",
        "kernel.hung_task_detect_count",
        "kernel.hung_task_warnings",
        "kernel.max_lock_depth",
        "kernel.ns_last_pid",
        "kernel.osrelease",
        "kernel.ostype",
        "kernel.perf_event_max_sample_rate",
        "kernel.pty.nr",
        "kernel.tainted",
        "kernel.version",
        "net.ipv4.tcp_fastopen_key",
        "net.netfilter.nf_conntrack_count",
        "vm.stat_refresh",
        "kernel.sched_autogroup_enabled_boot",
    ];
    NAMES.contains(&k)
        || k.ends_with(".stable_secret")
        || ["kernel.random.", "fs.quota.", "fs.binfmt_misc.", "kernel.sched_domain.", "dev.cdrom.", "dev.hpet.", "sunrpc.", "dev.raid.", "fs.nfs."]
            .iter()
            .any(|p| k.starts_with(p))
}

/// The kernel sets these from the memory or the CPUs it finds, unless somebody says otherwise.
fn sized(k: &str) -> bool {
    const NAMES: [&str; 25] = [
        "fs.epoll.max_user_watches",
        "fs.fanotify.max_user_marks",
        "fs.file-max",
        "fs.inotify.max_user_watches",
        "fs.pipe-user-pages-soft",
        "kernel.pid_max",
        "kernel.sched_cfs_bandwidth_slice_us",
        "kernel.threads-max",
        "kernel.watchdog_cpumask",
        "net.ipv4.tcp_max_orphans",
        "net.ipv4.tcp_max_syn_backlog",
        "net.ipv4.tcp_max_tw_buckets",
        "net.ipv4.tcp_mem",
        "net.ipv4.tcp_rmem",
        "net.ipv4.tcp_wmem",
        "net.ipv4.udp_mem",
        "net.netfilter.nf_conntrack_buckets",
        "net.netfilter.nf_conntrack_expect_max",
        "net.netfilter.nf_conntrack_max",
        "net.nf_conntrack_max",
        "vm.admin_reserve_kbytes",
        "vm.lowmem_reserve_ratio",
        "vm.min_free_kbytes",
        "vm.user_reserve_kbytes",
        "kernel.sched_min_granularity_ns",
    ];
    NAMES.contains(&k) || k.starts_with("user.max_") || k.starts_with("kernel.sched_") || k.starts_with("net.mptcp.")
}

/// "net.ipv4.conf.eth0.rp_filter" -> ("net.ipv4.conf.", "eth0", "rp_filter")
fn per_card(k: &str) -> Option<(&str, &str, &str)> {
    let head = ["net.ipv4.conf.", "net.ipv6.conf.", "net.ipv4.neigh.", "net.ipv6.neigh.", "net.mpls.conf."].into_iter().find(|p| k.starts_with(p))?;
    let (card, name) = k[head.len()..].rsplit_once('.')?;
    Some((head, card, name))
}

fn kernel(s: &Secs, d: &mut Detail) {
    let all: Vec<(&str, String)> = s
        .get("sysctl")
        .lines()
        .filter_map(|l| l.split_once(" ="))
        .map(|(k, v)| (k.trim(), v.split_whitespace().collect::<Vec<_>>().join(" ")))
        .collect();
    let by: HashMap<&str, &str> = all.iter().map(|(k, v)| (*k, v.as_str())).collect();
    let made = ["veth", "br-", "docker", "cali", "cni", "flannel", "virbr", "vnet", "tun", "lxc", "cilium", "kube", "nodelocaldns", "podman", "lo"];
    let mut rows: Vec<Row> = all
        .iter()
        .filter(|(k, v)| {
            !moves(k)
                && match per_card(k) {
                    // What a card has like all others is said once, at "default". Cards that Docker makes come and go.
                    Some((head, card, name)) if card != "all" && card != "default" => {
                        !made.iter().any(|p| card.starts_with(p)) && by.get(format!("{head}default.{name}").as_str()).is_some_and(|x| x != v)
                    }
                    _ => true,
                }
        })
        .map(|(k, v)| Row::new([k.to_string(), v.clone()]).tag(if sized(k) { "auto" } else { "" }))
        .collect();
    rows.sort_by(|a, b| a.cells[0].cmp(&b.cells[0]));
    let st = if s.st("sysctl") == GOT && !s.root { Partial } else { s.st("sysctl") };
    d.table("sysctl", "Tham số kernel", "sysctl -a", st, &["Tham số", "Giá trị"], rows);
    let limits = said(s.get("limits")).filter_map(|(f, l)| {
        let w: Vec<&str> = l.split('#').next()?.split_whitespace().collect();
        (w.len() == 4).then(|| Row::new([w[..3].join(" "), w[3].into(), f.to_string()]).link(format!("file:{f}")))
    });
    d.table("limits", "Giới hạn cho user", "cat /etc/security/limits.conf", GOT, &["Ai, giới hạn gì", "Mức", "Khai báo ở"], limits.collect());
    let mm = s.get("mm").lines().filter_map(|l| l.split_once('=')).map(|(k, v)| {
        let v = v.split_once('[').and_then(|x| x.1.split_once(']')).map_or(v.trim(), |x| x.0);
        let k = match k.rsplit('/').next().unwrap_or(k) {
            "enabled" => "Trang nhớ lớn tự động (THP)",
            "defrag" => "Dọn chỗ cho trang nhớ lớn (THP defrag)",
            "run" => "Gộp trang nhớ giống nhau (KSM)",
            "current_clocksource" => "Nguồn đồng hồ của kernel",
            "scaling_governor" => "Cách chạy tốc độ CPU",
            "control" => "Siêu phân luồng (SMT)",
            _ => k,
        };
        Row::new([k, v])
    });
    d.table(
        "mm",
        "Bộ nhớ, CPU và mức mặc định của systemd",
        "cat /sys/kernel/mm/transparent_hugepage/enabled; systemctl show",
        GOT,
        &["Mục", "Giá trị"],
        mm.collect(),
    );
    let mut mods: Vec<&str> = s.get("mods").lines().map(str::trim).filter(|l| !l.is_empty()).collect();
    mods.sort_unstable();
    d.table("mods", "Module kernel đang nạp", "lsmod", GOT, &["Module"], mods.into_iter().map(|m| Row::new([m])).collect());
}

fn pkgs(s: &Secs, d: &mut Detail) {
    let all: Vec<[&str; 4]> = s.get("pkgs").lines().filter_map(|l| l.splitn(4, '|').map(str::trim).collect::<Vec<_>>().try_into().ok()).collect();
    let mut arch: HashMap<&str, usize> = HashMap::new();
    for a in all.iter().filter(|p| !matches!(p[2], "" | "all" | "noarch")) {
        *arch.entry(a[2]).or_default() += 1;
    }
    let native = arch.into_iter().max_by_key(|a| a.1).map_or("", |a| a.0);
    let mut rows: Vec<Row> = all
        .iter()
        .filter(|p| !p[0].ends_with('n') && !p[0].ends_with('c') && p[1] != "gpg-pubkey")
        .map(|p| {
            let name = if matches!(p[2], "" | "all" | "noarch") || p[2] == native { p[1].to_string() } else { format!("{}:{}", p[1], p[2]) };
            let note = if p[0].starts_with('h') { "giữ nguyên bản (hold)" } else { "" };
            let note = if p[0].ends_with('i') { note } else { "cài dở dang" };
            Row::new([name, p[3].to_string(), note.into()]).sev(if note == "cài dở dang" { Warn } else { FINE })
        })
        .collect();
    rows.sort_by(|a, b| a.cells[0].cmp(&b.cells[0]));
    d.table(
        "pkgs",
        "Gói cài đặt",
        "dpkg -l  hoặc  rpm -qa",
        if rows.is_empty() && s.st("pkgs") == GOT { Failed } else { s.st("pkgs") },
        &["Gói", "Bản", "Ghi chú"],
        rows,
    );
    let mut hand: Vec<Row> = sums(s.get("hand"));
    hand.extend(s.get("opt").lines().filter(|l| l.starts_with('/')).map(|l| Row::new([l, "thư mục", ""]).link(format!("dir:{l}"))));
    hand.extend(
        s.get("pip")
            .lines()
            .filter_map(|l| l.trim_end_matches(".dist-info").rsplit_once('-'))
            .map(|(n, v)| Row::new([format!("Python: {}", n.replace('_', "-")), v.into(), String::new()])),
    );
    hand.extend(s.get("npm").lines().filter_map(|l| {
        let (path, v) = l.split_once(' ')?;
        let name = path.split_once("node_modules/")?.1.trim_end_matches("/package.json");
        Some(Row::new([format!("Node: {name}"), v.split('"').nth(3)?.to_string(), String::new()]).link(format!("file:{path}")))
    }));
    d.table("hand", "Cài tay, ngoài gói", "ls -l /usr/local/bin /opt; pip list; npm ls -g", GOT, &["Cái gì", "Bản hoặc cỡ", "Nội dung"], hand);
    let snaps = s.get("snaps").lines().skip(1).filter_map(|l| {
        let f: Vec<&str> = l.split_whitespace().collect();
        (f.len() >= 4).then(|| Row::new([f[0], f[1], f[3]]))
    });
    d.table("snaps", "Snap", "snap list", GOT, &["Snap", "Bản", "Kênh"], snaps.collect());
    d.table(
        "repos",
        "Nguồn cài đặt",
        "cat /etc/apt/sources.list.d/*  hoặc  /etc/yum.repos.d/*",
        GOT,
        &["Nguồn", "Gồm", "Khai báo ở"],
        repos(s.get("repos")),
    );
}

/// Where packages come from, in the three ways it can be written down: one row for each address and release.
fn repos(raw: &str) -> Vec<Row> {
    let mut rows: Vec<Row> = vec![];
    let mut add = |name: String, what: String, file: &str| {
        rows.push(Row::new([redact::text(&name).0, redact::text(&what).0, file.to_string()]).link(format!("file:{file}")));
    };
    // Without the user and password that some addresses carry
    let bare = |u: &str| {
        let u = u.split_once("://").map_or(u, |x| x.1).trim_end_matches('/');
        let (host, path) = u.split_once('/').map_or((u, String::new()), |x| (x.0, format!("/{}", x.1)));
        format!("{}{path}", host.rsplit('@').next().unwrap_or(host))
    };
    // Name and value of the entry that is being read, and the file it is in.
    let mut open: (String, Vec<(String, String)>) = Default::default();
    let close = |e: &mut (String, Vec<(String, String)>), add: &mut dyn FnMut(String, String, &str)| {
        let (file, list) = std::mem::take(e);
        let g = |k: &str| list.iter().find(|x| x.0.eq_ignore_ascii_case(k)).map_or("", |x| x.1.as_str());
        if file.ends_with(".repo") {
            let from = [g("baseurl"), g("mirrorlist"), g("metalink")].into_iter().find(|x| !x.is_empty()).unwrap_or("");
            if !g("id").is_empty() {
                add(g("id").into(), format!("{from}{}", if g("enabled") == "0" { " (tắt)" } else { "" }), &file);
            }
        } else {
            for u in g("URIs").split_whitespace() {
                for suite in g("Suites").split_whitespace() {
                    let off = if g("Enabled").eq_ignore_ascii_case("no") { " (tắt)" } else { "" };
                    let src =
                        if g("Types").contains("deb-src") && !g("Types").split_whitespace().any(|t| t == "deb") { " (mã nguồn)" } else { "" };
                    add(format!("{} {suite}", bare(u)), format!("{}{src}{off}", g("Components")), &file);
                }
            }
        }
    };
    for (file, l) in raw.lines().filter_map(|l| l.split_once(':')) {
        if file != open.0 && !open.1.is_empty() {
            close(&mut open, &mut add);
        }
        open.0 = file.to_string();
        let t = l.trim();
        if file.ends_with(".list") {
            let t = t.split_once('[').and_then(|(a, b)| Some(format!("{a}{}", b.split_once(']')?.1))).unwrap_or(t.into());
            let w: Vec<&str> = t.split_whitespace().collect();
            if w.len() >= 3 {
                add(format!("{} {}{}", bare(w[1]), w[2], if w[0] == "deb-src" { " (mã nguồn)" } else { "" }), w[3..].join(" "), file);
            }
        } else if file.ends_with(".repo") {
            if let Some(id) = t.strip_prefix('[').and_then(|x| x.strip_suffix(']')) {
                close(&mut open, &mut add);
                open = (file.to_string(), vec![("id".into(), id.into())]);
            } else if let Some((k, v)) = t.split_once('=') {
                open.1.push((k.trim().into(), v.trim().into()));
            }
        } else if file.ends_with(".sources") {
            // A line that goes on starts with a space. An entry has each name once, so the same name again begins the next one.
            if l.starts_with([' ', '\t']) {
                if let Some(x) = open.1.last_mut() {
                    x.1.push_str(&format!(" {t}"));
                }
            } else if let Some((k, v)) = t.split_once(':') {
                if open.1.iter().any(|x| x.0.eq_ignore_ascii_case(k)) {
                    close(&mut open, &mut add);
                    open.0 = file.to_string();
                }
                open.1.push((k.trim().into(), v.trim().into()));
            }
        } else {
            add(bare(t), String::new(), file);
        }
    }
    close(&mut open, &mut add);
    rows.sort_by(|a, b| a.cells[0].cmp(&b.cells[0]));
    rows
}

fn units(s: &Secs, d: &mut Detail) {
    // Units made for somebody who is logged in, or for one start, are not part of how a server is set up.
    let passing = |u: &str| {
        let numbered = |p: &str| u.strip_prefix(p).is_some_and(|x| x.starts_with(|c: char| c.is_ascii_digit()));
        numbered("user@")
            || numbered("user-runtime-dir@")
            || u.starts_with("run-")
            || u.starts_with("systemd-fsck@")
            || u.starts_with("snap.") && u.contains('-') && u.len() > 80
    };
    let on = |x: &str| {
        match x {
            "enabled" | "enabled-runtime" => "có",
            "disabled" => "không",
            "masked" | "masked-runtime" => "bị khóa (masked)",
            "static" => "khi có unit khác cần",
            "indirect" => "theo unit khác",
            "alias" => "là tên khác của một unit",
            "generated" => "hệ thống tự sinh ra",
            "transient" => "chỉ tới lần tắt máy",
            "" => "",
            x => x,
        }
        .to_string()
    };
    let mut all: BTreeMap<&str, (String, String, bool)> = BTreeMap::new();
    let (st, command);
    if s.has("rc") {
        let (table, live) = s.get("rc").split_once("\n--\n").unwrap_or((s.get("rc"), ""));
        for (name, levels) in table.lines().filter_map(|l| l.split_once('|')) {
            all.entry(name.trim()).or_default().0 = if levels.trim().is_empty() {
                "không".into()
            } else {
                format!("có ({})", levels.split_whitespace().collect::<Vec<_>>().join(", "))
            };
        }
        for (name, state) in live.lines().filter_map(|l| l.trim().strip_suffix(']')?.rsplit_once('[')) {
            let state = state.trim();
            let e = all.entry(name.trim()).or_default();
            (e.1, e.2) = (
                if state.starts_with("started") {
                    "đang chạy".into()
                } else if state == "crashed" {
                    "hỏng".into()
                } else {
                    "không chạy".into()
                },
                state == "crashed",
            );
        }
        (st, command) = (s.st("rc"), "rc-update show; rc-status -a");
    } else {
        for l in s.good("files").lines() {
            let f: Vec<&str> = l.split_whitespace().collect();
            if f.len() >= 2 && f[0].contains('.') {
                all.insert(f[0], (on(f[1]), String::new(), false));
            }
        }
        for l in s.good("live").lines() {
            let f: Vec<&str> = l.trim_start_matches(['●', '*', ' ']).split_whitespace().collect();
            // A unit that others only speak of is not there.
            if f.len() < 4 || !f[0].contains('.') || f[1] == "not-found" && !all.contains_key(f[0]) {
                continue;
            }
            let state = match (f[2], f[3]) {
                ("failed", _) => "hỏng",
                ("active", "exited") => "chạy xong",
                ("active", "listening" | "waiting") => "đang chờ",
                ("active", _) => "đang chạy",
                ("activating", "auto-restart" | "auto-restart-queued") => "cứ chạy lên rồi chết",
                ("activating", _) => "đang khởi động",
                _ => "không chạy",
            };
            let e = all.entry(f[0]).or_default();
            (e.1, e.2) = (state.into(), matches!(state, "hỏng" | "cứ chạy lên rồi chết"));
        }
        (st, command) = (if all.is_empty() { s.st("files") } else { GOT }, "systemctl list-unit-files; systemctl list-units --all");
    }
    let rows = all.into_iter().filter(|(u, _)| !passing(u)).map(|(u, (on, state, bad))| {
        let state = if state.is_empty() { "không chạy".into() } else { state };
        let unit = if u.contains('.') { u.to_string() } else { format!("{u}.service") };
        // Hundreds of units only wait for others to call them, and which of them there are depends on the release alone.
        let idle = state == "không chạy" && !on.is_empty() && !on.starts_with("có") && !on.starts_with("không") && !on.starts_with("bị khóa");
        Row::new([u.to_string(), on, state])
            .tag(if idle { "idle" } else { "" })
            .link(if unit.ends_with(".service") { format!("svc:{unit}") } else { String::new() })
            .sev(if bad { Crit } else { FINE })
    });
    d.table("units", "Service, socket và timer", command, st, &["Unit", "Tự chạy khi bật máy", "Bây giờ"], rows.collect());
    d.table("over", "File unit viết riêng", "find /etc/systemd/system -type f", GOT, &["File", "Cỡ", "Nội dung"], sums(s.get("over")));
}

fn ctrs(s: &Secs, d: &mut Detail) {
    let t = |x: &Value| x.as_str().unwrap_or("").to_string();
    let tool = s.line("manager");
    let mut st = if s.st("inspect") == GOT || s.get("inspect").trim_start().starts_with('{') { GOT } else { s.st("inspect") };
    if s.get("inspect").contains("Cannot connect to the Docker daemon") {
        st = Failed;
    }
    let mut all: Vec<Value> = s.get("inspect").lines().filter_map(|l| serde_json::from_str(l).ok()).collect();
    // The empty container that holds the network of a Kubernetes pod says nothing about it.
    all.retain(|c| !t(&c["name"]).trim_start_matches('/').starts_with("k8s_POD_"));
    all.sort_by_key(|c| t(&c["name"]));
    let (mut rows, mut conf) = (vec![], vec![]);
    for c in &all {
        let (name, cf, hc) = (t(&c["name"]).trim_start_matches('/').to_string(), &c["conf"], &c["host"]);
        let list = |x: &Value| x.as_array().map(|a| a.iter().map(t).collect::<Vec<_>>()).unwrap_or_default();
        let state = match t(&c["state"]).as_str() {
            "running" => "đang chạy".to_string(),
            "restarting" => "cứ chạy lên rồi chết".into(),
            "exited" => "đã dừng".into(),
            "paused" => "bị tạm dừng".into(),
            "created" => "đã tạo, chưa chạy".into(),
            x => x.into(),
        };
        let bad = state.starts_with("cứ");
        rows.push(Row::new([name.clone(), t(&cf["Image"]), state]).link(format!("ctr:{name}")).sev(if bad { Crit } else { FINE }));
        let mut add = |what: &str, v: String, tag: &str| {
            if !v.is_empty() {
                conf.push(Row::new([format!("{name}: {what}"), v]).link(format!("ctr:{name}")).tag(tag));
            }
        };
        add("bản image", brief(&t(&c["image"])), "");
        add("lệnh chạy", redact::args(&[list(&cf["Entrypoint"]), list(&cf["Cmd"])].concat().join(" ")), "");
        add("user", t(&cf["User"]), "");
        add("khi dừng thì", t(&hc["RestartPolicy"]["Name"]).replace("no", ""), "");
        let (mem, cpu) = (hc["Memory"].as_f64().unwrap_or(0.0), hc["NanoCpus"].as_f64().unwrap_or(0.0));
        add("RAM tối đa", if mem > 0.0 { bytes(mem) } else { String::new() }, "");
        add("CPU tối đa", if cpu > 0.0 { format!("{:.1} nhân", cpu / 1e9) } else { String::new() }, "");
        add("kiểu mạng", t(&hc["NetworkMode"]), "");
        let mut nets: Vec<String> = c["nets"].as_object().map(|n| n.keys().cloned().collect()).unwrap_or_default();
        nets.sort();
        add("nối vào mạng", nets.join(", "), "");
        add("quyền thêm", list(&hc["CapAdd"]).join(", "), "");
        add("toàn quyền (privileged)", if hc["Privileged"].as_bool() == Some(true) { "có".into() } else { String::new() }, "");
        for (inner, binds) in hc["PortBindings"].as_object().into_iter().flatten() {
            let mut to: Vec<String> = binds
                .as_array()
                .into_iter()
                .flatten()
                .map(|b| format!("{} port {}", if scope(&t(&b["HostIp"])) == "local" { "chỉ máy này," } else { "mọi nơi," }, t(&b["HostPort"])))
                .collect();
            to.sort();
            to.dedup();
            add(&format!("port {inner}"), to.join("; "), "");
        }
        let mut binds = list(&hc["Binds"]);
        binds.sort_by(|a, b| a.split(':').nth(1).cmp(&b.split(':').nth(1)));
        for b in binds {
            let mut p = b.splitn(3, ':');
            let (from, to, how) = (p.next().unwrap_or(""), p.next().unwrap_or(""), p.next().unwrap_or("rw"));
            add(&format!("gắn {to}"), format!("{from}{}", if how.split(',').any(|o| o == "ro") { " (chỉ đọc)" } else { "" }), "");
        }
        let mut env = list(&cf["Env"]);
        env.sort();
        for (k, v) in env.iter().filter_map(|e| e.split_once('=')).filter(|e| e.0 != "HOSTNAME") {
            let (shown, hidden) = redact::pair(k, v);
            add(&format!("biến {k}"), shown, if hidden { "secret" } else { "" });
        }
    }
    d.table("ctrs", "Container", format!("{tool} ps -a"), st, &["Container", "Image", "Trạng thái"], rows);
    d.table("setup", "Cấu hình từng container", format!("{tool} inspect"), st, &["Mục", "Giá trị"], conf);
    let cells = |n: &str| s.get(n).lines().map(|l| l.split('|').map(str::to_string).collect::<Vec<_>>()).filter(|f| f.len() > 1).collect::<Vec<_>>();
    let mut images: Vec<Row> = cells("images")
        .into_iter()
        .filter(|f| f.len() > 2 && !f[0].starts_with("<none>"))
        .map(|f| Row::new([f[0].clone(), brief(&f[1]), f[2].clone()]))
        .collect();
    images.sort_by(|a, b| a.cells[0].cmp(&b.cells[0]));
    d.table("images", "Image đang có", format!("{tool} image ls"), st, &["Image", "Bản", "Cỡ"], images);
    // A volume without a name of its own has 64 letters nobody else has.
    let named = |f: &Vec<String>| !(f[0].len() == 64 && f[0].bytes().all(|b| b.is_ascii_hexdigit()));
    let mut rest: Vec<Row> = cells("nets").into_iter().map(|f| Row::new([format!("Mạng {}", f[0]), f[1].clone()])).collect();
    rest.extend(cells("vols").into_iter().filter(named).map(|f| Row::new([format!("Volume {}", f[0]), f[1].clone()])));
    if !s.line("version").is_empty() {
        rest.insert(0, Row::new([format!("Bản {tool}"), s.line("version").to_string()]));
    }
    d.table("rest", "Mạng, volume và bản Docker", format!("{tool} network ls; {tool} volume ls; {tool} version"), st, &["Mục", "Giá trị"], rest);
}

/// Enough of YAML for the settings of a kubelet: "a:\n  b: 1\n  c:\n  - x" says ("a.b", "1") and ("a.c", "x").
fn flat(yaml: &str) -> Vec<(String, String)> {
    let mut on: Vec<(usize, &str)> = vec![];
    let mut out: Vec<(String, String)> = vec![];
    for l in yaml.lines().map(str::trim_end) {
        let mut x = l.trim_start();
        let mut depth = l.len() - x.len();
        if x.is_empty() || x.starts_with(['#', '%']) || x == "---" {
            continue;
        }
        // The entries of a list may stand as far left as its name does.
        if let Some(rest) = x.strip_prefix("- ") {
            on.retain(|p| p.0 <= depth);
            (x, depth) = (rest.trim_start(), depth + 2);
        }
        on.retain(|p| p.0 < depth);
        let name = |last: &str| on.iter().map(|p| p.1).chain([last]).filter(|p| !p.is_empty()).collect::<Vec<_>>().join(".");
        let clean = |v: &str| v.trim().trim_matches(['"', '\'']).to_string();
        match x.split_once(": ").or_else(|| x.strip_suffix(':').map(|k| (k, ""))) {
            Some((k, "")) => on.push((depth, k)),
            Some((k, v)) => out.push((name(k), clean(v))),
            None => out.push((name(""), clean(x))),
        }
    }
    gather(out)
}

/// A node of a Kubernetes cluster. Which pods the scheduler has put on it is chance, so only what every node has must be alike.
fn kube(s: &Secs, d: &mut Detail) {
    let here = !s.line("here").is_empty();
    let st = |x: GroupStatus| if here { x } else { GroupStatus::Missing };
    let cri: HashMap<&str, &str> = s.get("cri").lines().filter_map(|l| l.split_once(':')).map(|(k, v)| (k, v.trim())).collect();
    let tool = if s.line("cri").is_empty() { "crictl" } else { s.line("cri") };
    let mut node = s.good("node").lines();
    let mut json = || serde_json::from_str::<Value>(node.next().unwrap_or("")).unwrap_or_default();
    let (labels, taints, closed) = (json(), json(), json());
    let range = node.next().unwrap_or("").to_string();
    let room: Value = serde_json::from_str(node.next().unwrap_or("")).unwrap_or_default();
    let t = |x: &Value| x.as_str().map(String::from).unwrap_or_else(|| if x.is_null() { String::new() } else { x.to_string() });
    let knows = labels.is_object();
    let files = sums(s.get("files"));
    let args: Vec<&str> = s.get("args").lines().collect();
    let master = files.iter().any(|r| r.cells[0].ends_with("/kube-apiserver.yaml"))
        || labels.as_object().is_some_and(|l| l.contains_key("node-role.kubernetes.io/control-plane"))
        || args.first().is_some_and(|a| a.contains("k3s") || a.contains("rke2")) && args.contains(&"server");
    let memory = kube::amount(&t(&room["memory"]));
    let mut nets: Vec<&str> = s.get("cni").lines().filter_map(|l| l.rsplit('"').nth(1)).collect();
    nets.dedup();
    let rows = vec![
        ("Bản kubelet", s.line("version").trim_start_matches("Kubernetes ").to_string(), ""),
        ("Bản kubeadm", s.line("kubeadm").to_string(), ""),
        ("Chạy container bằng", [cri.get("RuntimeName"), cri.get("RuntimeVersion")].into_iter().flatten().copied().collect::<Vec<_>>().join(" "), ""),
        (
            "Vai trò",
            if !here {
                ""
            } else if master {
                "control plane"
            } else {
                "worker"
            }
            .into(),
            "",
        ),
        ("Mạng của pod (CNI)", nets.join(", "), ""),
        (
            "Nhận pod mới",
            if !knows {
                ""
            } else if closed == Value::Bool(true) {
                "không, đang bị cordon"
            } else {
                "có"
            }
            .into(),
            "",
        ),
        ("Số pod tối đa", t(&room["pods"]), ""),
        ("CPU chia cho pod", t(&room["cpu"]), "auto"),
        ("RAM chia cho pod", if memory > 0.0 { bytes(memory) } else { String::new() }, "auto"),
        ("Dải địa chỉ của pod", range, "own"),
    ];
    facts(d, "sys", "Thông tin chung", "kubelet --version; crictl version", st(GOT), rows);

    // What only one machine can be called, wherever it is set
    let own =
        |k: &str| ["node-ip", "node-external-ip", "hostname-override", "node-name", "provider-id", "providerID"].contains(&k.trim_start_matches('-'));
    let (path, conf) = s.get("conf").split_once('\n').unwrap_or(("", ""));
    let conf = if s.st("conf") == GOT { flat(conf) } else { vec![] };
    let mut set: Vec<(String, String)> = conf.into_iter().filter(|x| !["kind", "apiVersion"].contains(&x.0.as_str())).collect();
    let from = set.len();
    let mut rest = args.iter().skip(1).peekable();
    let mut flags = vec![];
    while let Some(a) = rest.next().filter(|a| !a.is_empty()) {
        if !a.starts_with('-') {
            continue;
        }
        let (k, v) = match a.split_once('=') {
            Some((k, v)) => (k, v.to_string()),
            None => (*a, rest.next_if(|n| !n.starts_with('-') && !n.is_empty()).map_or("có".into(), |v| v.to_string())),
        };
        flags.push((k.to_string(), v));
    }
    set.extend(gather(flags));
    let rows = set.iter().enumerate().map(|(i, (k, v))| {
        let r = secret_row(k, v);
        let r = if i < from { r.link(format!("file:{path}")) } else { r };
        if own(k) {
            r.tag("own")
        } else {
            r
        }
    });
    // k3s needs no file of its own, so that there is none says nothing. But whoever may not look inside the folder sees none either.
    let how = if path.is_empty() && !s.root {
        Partial
    } else if path.is_empty() || s.st("conf") == GOT {
        GOT
    } else {
        s.st("conf")
    };
    d.table(
        "kubelet",
        "Cấu hình kubelet",
        format!("cat {}", if path.is_empty() { "/var/lib/kubelet/config.yaml" } else { path }),
        st(how),
        &["Mục", "Giá trị"],
        rows.collect(),
    );

    let mut rows: Vec<Row> = labels
        .as_object()
        .into_iter()
        .flatten()
        .map(|(k, v)| {
            let mine = ["/hostname", "/instance-id", "/internal-ip", "/node-name"].iter().any(|e| k.ends_with(e));
            Row::new([k.clone(), if t(v).is_empty() { "có".into() } else { t(v) }]).tag(if mine { "own" } else { "" })
        })
        .collect();
    let taint = |x: &Value| {
        (format!("Taint {}", t(&x["key"])), [t(&x["value"]), t(&x["effect"])].into_iter().filter(|v| !v.is_empty()).collect::<Vec<_>>().join(", "))
    };
    rows.extend(gather(taints.as_array().into_iter().flatten().map(taint)).into_iter().map(|(k, v)| Row::new([k, v])));
    let asked = !s.line("keys").is_empty();
    let how = if knows {
        GOT
    } else if asked {
        s.st("node")
    } else if s.root {
        GroupStatus::Missing
    } else {
        Denied
    };
    if here && asked && !knows {
        d.note(Warn, "node", format!("API của cụm không trả lời node này: {}", redact::args(s.get("node").lines().last().unwrap_or(""))));
    }
    d.table("node", "Nhãn và taint của node", "kubectl get node -o json", st(how), &["Nhãn", "Giá trị"], rows);

    let closed: Vec<&str> = s.get("shut").lines().filter(|l| !l.is_empty()).collect();
    if !closed.is_empty() {
        d.note(Info, "files", format!("Không được xem bên trong {}.", closed.join(", ")));
    }
    let how = if closed.is_empty() { GOT } else { Partial };
    d.table("files", "File cấu hình của node", "sha256sum /etc/kubernetes/manifests/* /etc/cni/net.d/*", st(how), &["File", "Cỡ", "Nội dung"], files);

    let k = kube::read(s.get("pods"));
    let list = |kind: &'static str| s.get("pods").lines().filter_map(move |l| l.strip_prefix(kind)?.split_once('|')).collect::<Vec<_>>();
    let builds = list("img|");
    let sizes: HashMap<&str, &str> = list("size|").into_iter().collect();
    let owners: HashMap<(&str, &str), &str> = s
        .good("owners")
        .lines()
        .filter_map(|l| if let [ns, pod, kind] = l.split('|').collect::<Vec<_>>()[..] { Some(((ns, pod), kind)) } else { None })
        .filter(|x| !x.1.is_empty())
        .collect();
    let mut told = std::collections::HashSet::new();
    let shown: Vec<&kube::Boxed> = k.boxes.iter().filter(|b| !b.done(s.now)).filter(|b| told.insert((&b.ns, &b.pod, &b.name))).collect();
    let name = s.line("name");
    let names = kube::names(&shown, name);
    let roams = |ns: &str, pod: &str| owners.get(&(ns, pod)).map_or_else(|| kube::roams(pod, name), |kind| !matches!(*kind, "DaemonSet" | "Node"));
    let tag = |ns: &str, pod: &str| if roams(ns, pod) { "idle" } else { "" };
    let mut rows: Vec<Row> = shown
        .iter()
        .map(|b| {
            let what = &names[&(b.ns.clone(), b.pod.clone(), b.name.clone())].0;
            let (state, bad) = match b.told(s.now).0 {
                "running" => ("đang chạy", false),
                "restarting" => ("cứ chạy lên rồi chết", true),
                "exited" => ("đã dừng", false),
                "created" => ("đã tạo, chưa chạy", false),
                _ => (HIDDEN, false),
            };
            let build = b
                .image
                .contains(':')
                .then(|| builds.iter().find(|x| x.1.trim_start_matches("docker.io/").trim_start_matches("library/") == b.image))
                .flatten();
            let image = if b.image.is_empty() {
                HIDDEN.into()
            } else if build.is_some() {
                b.image.clone()
            } else {
                brief(&b.image)
            };
            Row::new([
                format!("{}/{what}", b.ns),
                image,
                if k.heard { build.map_or(String::new(), |x| brief(x.0)) } else { HIDDEN.into() },
                state.into(),
            ])
            .link(format!("ctr:{}/{}/{}", b.ns, b.pod, b.name))
            .sev(if bad { Crit } else { FINE })
            .tag(tag(&b.ns, &b.pod))
        })
        .collect();
    rows.extend(k.empty.iter().map(|(ns, pod, _)| {
        Row::new([format!("{ns}/{}", kube::app(pod, name).0), HIDDEN.into(), HIDDEN.into(), "chưa chạy được container nào".into()])
            .tag(tag(ns, pod))
            .sev(Warn)
    }));
    rows.sort_by(|a, b| a.cells.cmp(&b.cells));
    let how = if k.heard {
        GOT
    } else if s.root {
        GroupStatus::Missing
    } else {
        Partial
    };
    d.table("load", "Pod đang chạy trên node", format!("{tool} ps -a"), st(how), &["Pod", "Image", "Bản image", "Trạng thái"], rows);
    let mut rows: Vec<Row> = builds
        .iter()
        .filter(|x| !x.1.contains("<none>"))
        .map(|(id, name)| Row::new([name.to_string(), brief(id), sizes.get(id).copied().unwrap_or("").to_string()]).tag("idle"))
        .collect();
    rows.sort_by(|a, b| a.cells[0].cmp(&b.cells[0]));
    d.table(
        "images",
        "Image đã tải về",
        format!("{tool} images"),
        st(if k.heard {
            GOT
        } else if s.root {
            GroupStatus::Missing
        } else {
            Denied
        }),
        &["Image", "Bản", "Cỡ"],
        rows,
    );
}

fn cron(s: &Secs, d: &mut Detail) {
    let jobs = s.get("cron").lines().filter_map(|l| {
        let (file, line) = l.split_once(':')?;
        let spool = file.contains("/var/spool/cron");
        let n = if line.trim_start().starts_with('@') { 1 } else { 5 };
        let (when, rest) = words(line, n);
        let (user, cmd) = if spool { (file.rsplit('/').next()?, rest) } else { rest.split_once(char::is_whitespace)? };
        Some(Row::new([redact::args(cmd.trim()), when.join(" "), user.into(), file.into()]).link(format!("file:{file}")))
    });
    let mut rows: Vec<Row> = jobs.collect();
    rows.extend(s.get("daily").lines().filter_map(|l| l.split_once(' ')).filter(|x| !x.1.ends_with("/.placeholder")).map(|(when, f)| {
        let when = match when {
            "hourly" => "mỗi giờ",
            "daily" => "mỗi ngày",
            "weekly" => "mỗi tuần",
            _ => "mỗi tháng",
        };
        Row::new([f.to_string(), when.into(), "root".into(), f.rsplit_once('/').map_or("", |x| x.0).into()]).link(format!("file:{f}"))
    }));
    rows.sort_by(|a, b| a.cells.cmp(&b.cells));
    // Without root only one's own list can be read.
    d.table(
        "cron",
        "Cron",
        "crontab -l; cat /etc/crontab /etc/cron.d/*",
        if s.root { GOT } else { Partial },
        &["Lệnh", "Lịch", "User", "Khai báo ở"],
        rows,
    );
    let mut timers: Vec<Row> = vec![];
    for one in s.good("timers").split("\n\n") {
        let (mut id, mut when, mut on, mut live) = ("", vec![], "", "");
        for (k, v) in one.lines().filter_map(|l| l.split_once('=')) {
            match k {
                "Id" => id = v,
                "UnitFileState" => on = v,
                "ActiveState" => live = v,
                "TimersCalendar" | "TimersMonotonic" => {
                    when.extend(v.trim_matches(['{', '}', ' ']).split(" ; ").next().and_then(|x| x.split_once('=')).map(|(k, v)| match k {
                        "OnCalendar" => v.to_string(),
                        "OnBootUSec" => format!("{v} sau khi bật máy"),
                        "OnStartupUSec" => format!("{v} sau khi systemd chạy"),
                        "OnUnitActiveUSec" => format!("cách lần chạy trước {v}"),
                        "OnUnitInactiveUSec" => format!("{v} sau khi chạy xong"),
                        "OnActiveUSec" => format!("{v} sau khi bật timer"),
                        k => format!("{k} {v}"),
                    }))
                }
                _ => {}
            }
        }
        if id.ends_with(".timer") {
            when.sort();
            let on = if live == "active" {
                "đang chờ tới giờ"
            } else if on == "disabled" {
                "tắt"
            } else {
                "không chạy"
            };
            timers.push(Row::new([id.to_string(), when.join("; "), on.into()]).link(format!("svc:{}.service", id.trim_end_matches(".timer"))));
        }
    }
    timers.sort_by(|a, b| a.cells[0].cmp(&b.cells[0]));
    d.table("timers", "systemd timer", "systemctl list-timers --all", s.st("timers"), &["Timer", "Lịch", "Bây giờ"], timers);
}

fn users(s: &Secs, d: &mut Detail) {
    let groups: Vec<Vec<&str>> = s.get("groups").lines().map(|l| l.split(':').collect::<Vec<_>>()).filter(|f| f.len() >= 4).collect();
    let words: HashMap<&str, &str> = s.get("shadow").lines().filter_map(|l| l.split_once(':')).collect();
    let system = |id: &str| if (1..1000).contains(&(num(id) as i64)) || num(id) > 65000.0 { "sys" } else { "" };
    let rows = s.get("users").lines().filter_map(|l| {
        let f: Vec<&str> = l.split(':').collect();
        let group = groups.iter().find(|g| Some(&g[2]) == f.get(3)).map_or(*f.get(3)?, |g| g[0]);
        let word = match words.get(f[0]).copied() {
            Some("set") => "có mật khẩu",
            Some("locked") => "khóa, không vào bằng mật khẩu",
            Some("empty") => "để trống",
            _ => HIDDEN,
        };
        (f.len() >= 7).then(|| {
            Row::new([f[0], f[2], group, f[6], f[5], word]).link(format!("dir:{}", f[5])).tag(system(f[2])).sev(if word == "để trống" {
                Crit
            } else {
                FINE
            })
        })
    });
    d.table("users", "Tài khoản", "cat /etc/passwd", GOT, &["User", "UID", "Nhóm chính", "Shell", "Thư mục nhà", "Mật khẩu"], rows.collect());
    let list = groups.iter().map(|g| {
        let mut m: Vec<&str> = g[3].split(',').filter(|m| !m.is_empty()).collect();
        m.sort_unstable();
        Row::new([g[0].to_string(), g[2].to_string(), m.join(", ")]).tag(system(g[2]))
    });
    d.table("groups", "Nhóm", "cat /etc/group", GOT, &["Nhóm", "GID", "Thành viên"], list.collect());
    let may = sudo(s.get("sudoers"), &People::new(s)).0;
    let st = match (s.get("sudoers").lines().any(|l| l.starts_with('?')), may.is_empty()) {
        (true, true) => Denied,
        (true, false) => Partial,
        _ => GOT,
    };
    d.table("sudo", "Ai được dùng sudo", "cat /etc/sudoers /etc/sudoers.d/*", st, &["Ai", "Được chạy gì", "Hỏi mật khẩu", "Khai báo ở"], may);
    // "/home/an/.ssh/authorized_keys 256 SHA256:... an@laptop (ED25519)"
    let keys = s.get("keys").lines().filter_map(|l| {
        let (f, rest) = self::words(l, 3);
        let (note, kind) = rest.rsplit_once(" (").map_or((rest, ""), |x| (x.0, x.1.trim_end_matches(')')));
        let home = f[0].strip_suffix("/.ssh/authorized_keys")?;
        let user = s
            .get("users")
            .lines()
            .map(|l| l.split(':').collect::<Vec<_>>())
            .find(|u| u.get(5) == Some(&home))
            .map_or(home.rsplit('/').next()?, |u| u[0]);
        Some(
            Row::new([format!("{user}: {}", f[2]), format!("{kind} {}", f[1]), if note == "no comment" { String::new() } else { note.into() }])
                .link(format!("file:{}", f[0])),
        )
    });
    d.table(
        "keys",
        "Khóa SSH được vào",
        "ssh-keygen -lf ~/.ssh/authorized_keys",
        if s.root { GOT } else { Partial },
        &["User và khóa", "Loại", "Ghi chú trong khóa"],
        keys.collect(),
    );
}

fn ssh(s: &Secs, d: &mut Detail) {
    let full = s.st("eff") == GOT && s.get("eff").lines().filter(|l| l.contains(' ')).count() > 20;
    let mut rows: Vec<Row> = if full {
        gather(s.get("eff").lines().filter_map(|l| l.trim().split_once(' ')).map(|(k, v)| (k.to_string(), v.trim().to_string())))
            .into_iter()
            .map(|(k, v)| Row::new([k, v]))
            .collect()
    } else {
        // The first word on a setting counts, and what stands below "Match" only counts for some.
        let (mut when, mut out): (String, Vec<Row>) = Default::default();
        let mut at = "";
        for (f, l) in said(s.get("conf")) {
            if f != at {
                (at, when) = (f, String::new());
            }
            let Some((k, v)) = l.split_once([' ', '\t', '=']) else { continue };
            if k.eq_ignore_ascii_case("match") {
                when = format!("Match {}: ", v.trim());
                continue;
            }
            let k = format!("{when}{}", k.to_ascii_lowercase());
            let many =
                ["acceptenv", "hostkey", "port", "listenaddress", "include", "subsystem", "allowusers", "allowgroups", "denyusers", "denygroups"]
                    .iter()
                    .any(|m| k.ends_with(m));
            match out.iter_mut().find(|r| r.cells[0] == k) {
                Some(r) if many => r.cells[1].push_str(&format!(", {}", v.trim())),
                Some(_) => {}
                None => out.push(Row::new([k, v.trim().to_string()]).link(format!("file:{f}"))),
            }
        }
        out
    };
    rows.sort_by(|a, b| a.cells[0].cmp(&b.cells[0]));
    if !full && !rows.is_empty() {
        d.note(Info, "sshd", "Chỉ đọc được phần ghi trong file cấu hình, chưa thấy các giá trị mặc định. Có quyền root thì so được đủ.");
    }
    // Nothing at all: the files are closed to this user, or there is no OpenSSH here to have any.
    let st = match (full, rows.is_empty()) {
        (true, _) => GOT,
        (_, false) => Partial,
        _ if !s.get("shut").trim().is_empty() => GroupStatus::Denied,
        _ if s.st("eff") == GroupStatus::Missing => {
            d.note(Info, "sshd", "Không thấy OpenSSH ở chỗ quen thuộc (lệnh sshd, file /etc/ssh/sshd_config). Máy này có thể dùng Dropbear, hoặc một bản sshd để ở chỗ khác.");
            GroupStatus::Missing
        }
        _ => Some(s.st("eff")).filter(|x| *x != GOT).unwrap_or(Failed),
    };
    d.table(
        "sshd",
        "Cấu hình sshd",
        if full { "sshd -T" } else { "cat /etc/ssh/sshd_config /etc/ssh/sshd_config.d/*" },
        st,
        &["Mục", "Giá trị"],
        rows,
    );
    let host = s.get("host").lines().filter_map(|l| {
        let (f, rest) = words(l, 2);
        Some(Row::new([format!("Khóa {}", rest.rsplit_once('(')?.1.trim_end_matches(')')), f[1].to_string()]).tag("own"))
    });
    d.table("host", "Khóa của chính máy này", "ssh-keygen -lf /etc/ssh/ssh_host_*_key.pub", GOT, &["Khóa", "Dấu vân tay"], host.collect());
}

fn net(s: &Secs, d: &mut Detail) {
    let made = |n: &str| ["veth", "br-", "cali", "cni", "flannel", "vnet", "lxc", "tap"].iter().any(|p| n.starts_with(p)) || n == "lo";
    let mut rows: Vec<Row> = vec![];
    for l in s.good("link").lines() {
        let f: Vec<&str> = l.split_whitespace().collect();
        let name = f.get(1).copied().unwrap_or("").trim_end_matches(':').split('@').next().unwrap_or("");
        let after = |k: &str| f.iter().position(|x| *x == k).and_then(|i| f.get(i + 1)).copied().unwrap_or("");
        if name.is_empty() || made(name) {
            continue;
        }
        let state = match after("state") {
            "UP" => "đang nối",
            "DOWN" => "không nối",
            _ => "đang dùng",
        };
        rows.push(Row::new([name.to_string(), after("mtu").to_string(), state.into()]).link(format!("nic:{name}")));
    }
    d.table("links", "Card mạng", "ip link", s.st("link"), &["Card", "MTU", "Trạng thái"], rows);
    let addr = gather(s.good("addr").lines().filter_map(|l| {
        let f: Vec<&str> = l.split_whitespace().collect();
        (f.len() > 3 && !made(f[1]) && !f[3].starts_with("fe80")).then(|| (f[1].to_string(), f[3].to_string()))
    }));
    d.table("addr", "Địa chỉ", "ip addr", s.st("addr"), &["Card", "Địa chỉ"], addr.into_iter().map(|(k, v)| Row::new([k, v]).tag("own")).collect());
    let way = routes(s.good("route"), None).into_iter().filter(|r| !made(&r.cells[2]));
    d.table(
        "routes",
        "Đường đi",
        "ip route",
        s.st("route"),
        &["Tới đâu", "Qua", "Card", "Bảng"],
        way.map(|mut r| {
            r.tag.clear();
            r
        })
        .collect(),
    );
    let mut dns: Vec<(String, String)> = s
        .get("dns")
        .lines()
        .filter_map(|l| {
            let (k, v) = l.trim().split_once([' ', '\t', ':'])?;
            let k = match k {
                "nameserver" => "Hỏi tên miền ở",
                "search" | "domain" => "Tên miền nội bộ",
                "options" => "Tùy chọn",
                "hosts" => "Tìm tên theo thứ tự",
                _ => return None,
            };
            Some((k.to_string(), v.split_whitespace().collect::<Vec<_>>().join(" ")))
        })
        .collect();
    dns.extend(
        s.good("resolved")
            .lines()
            .filter_map(|l| l.split_once("): ").or(l.split_once("Global: ")))
            .filter(|x| !x.1.trim().is_empty())
            .map(|x| ("Máy DNS thật phía sau".to_string(), x.1.trim().to_string())),
    );
    d.table(
        "dns",
        "Tên miền (DNS)",
        "cat /etc/resolv.conf; resolvectl dns",
        GOT,
        &["Mục", "Giá trị"],
        gather(dns).into_iter().map(|(k, v)| Row::new([k, v])).collect(),
    );
    let me = s.line("name");
    let mut hosts: Vec<Row> = said(s.get("hosts"))
        .flat_map(|(_, l)| {
            let mut w = l.split('#').next().unwrap_or("").split_whitespace();
            let ip = w.next().unwrap_or("").to_string();
            w.map(move |n| (n.to_string(), ip.clone())).collect::<Vec<_>>()
        })
        .filter(|(n, _)| !n.starts_with("ip6-") && !n.starts_with("localhost"))
        .map(|(n, ip)| {
            let own = n == me || n.split('.').next() == me.split('.').next();
            Row::new([n, ip]).link("file:/etc/hosts").tag(if own { "own" } else { "" })
        })
        .collect();
    hosts.sort_by(|a, b| a.cells.cmp(&b.cells));
    d.table("hosts", "Tên ghi tay trong /etc/hosts", "cat /etc/hosts", GOT, &["Tên", "Địa chỉ"], hosts);
    d.table(
        "conf",
        "File cấu hình mạng",
        "ls /etc/netplan /etc/network",
        if s.root { GOT } else { Partial },
        &["File", "Cỡ", "Nội dung"],
        sums(s.get("conf")),
    );
}

fn fw(s: &Secs, d: &mut Detail) {
    let mut out = String::new();
    for l in s.good("fw").lines() {
        // How often a rule was met is not a part of the rule.
        if l.starts_with('#') {
            continue;
        }
        let mut w: Vec<&str> = vec![];
        let mut f = l.split(' ').peekable();
        while let Some(x) = f.next() {
            w.push(x);
            if x == "counter" && f.peek() == Some(&"packets") {
                f.nth(3);
            }
        }
        let l = w.join(" ");
        out.push_str(l.split_once(" [").filter(|x| l.starts_with(':') && x.1.ends_with(']')).map_or(l.as_str(), |x| x.0));
        out.push('\n');
    }
    d.text("fw", "Luật tường lửa", "nft list ruleset  hoặc  iptables-save", s.st("fw"), "conf", out.trim());
    if s.st("ufw") != GroupStatus::Missing {
        d.text("ufw", "ufw", "ufw status verbose", s.st("ufw"), "conf", s.good("ufw").trim());
    }
}

/// More than anybody would look through. Both servers stop at the same number of names, in the order of the alphabet.
pub(super) const MOST: usize = 12_000;

/// Every file below a folder, told apart by its checksum
pub fn tree(s: &Secs, path: &str, d: &mut Detail) {
    d.title = path.into();
    const HEAD: [&str; 6] = ["Đường dẫn", "Kiểu", "Cỡ", "Quyền", "Chủ", "Nội dung"];
    let command = format!("find {path} -type f -exec sha256sum {{}} +");
    if s.st("self") != GOT || s.st("tree") == Denied {
        d.found = !s.get("self").contains("No such file");
        if s.get("self").contains("Not a directory") {
            d.moved = Some(format!("file:{path}"));
        }
        let st = if s.st("self") == GOT { s.st("tree") } else { s.st("self") };
        return d.table("tree", "File và thư mục", command, if d.found { st } else { Failed }, &HEAD, vec![]);
    }
    let sums: HashMap<String, &str> = s
        .get("sums")
        .lines()
        .filter_map(|l| {
            // A name with a line break or a backslash in it is written with "\\" in front.
            let (odd, l) = l.strip_prefix('\\').map_or((false, l), |x| (true, x));
            let (sum, name) = l.split_once("  ")?;
            let name = name.strip_prefix("./").unwrap_or(name);
            Some((if odd { name.replace("\\n", "\n").replace("\\\\", "\\") } else { name.into() }, sum))
        })
        .collect();
    let mut list = items(s.get("tree"));
    let all = list.len();
    list.sort_by(|a, b| a.name.cmp(b.name));
    let cut = all > MOST || s.get("tree").len() > 3_990_000;
    list.truncate(MOST);
    let mut unread = 0;
    let base = path.trim_end_matches('/');
    let rows: Vec<Row> = list
        .iter()
        .map(|i| {
            let name = i.name.strip_prefix("./").unwrap_or(i.name);
            let (kind, what) = match i.kind {
                "d" => ("thư mục", String::new()),
                "l" => ("liên kết", format!("tới {}", i.to)),
                "f" => ("file", sums.get(name).map_or(HIDDEN.to_string(), |x| brief(x))),
                _ => ("loại khác", String::new()),
            };
            unread += (what == HIDDEN) as usize;
            Row::new([
                name.to_string(),
                kind.into(),
                if i.kind == "f" { bytes(i.size) } else { String::new() },
                i.mode.to_string(),
                i.owner.clone(),
                what,
            ])
            .link(format!("{}:{base}/{name}", if i.kind == "d" { "dir" } else { "file" }))
            .weight(if i.kind == "f" { i.size } else { 0.0 })
            .at(i.mtime)
            .tag(i.kind)
        })
        .collect();
    if cut {
        d.note(Warn, "tree", format!("Ở đây có quá nhiều file, chỉ so {} mục đầu theo tên. Chọn một thư mục hẹp hơn để so cho đủ.", rows.len()));
    }
    let shut = unlisted(s.get("tree")).len();
    if shut > 0 {
        d.note(Warn, "tree", format!("Không được phép đọc {shut} thư mục bên trong."));
    }
    if unread > 0 {
        d.note(Info, "tree", format!("{unread} file chỉ so được cỡ, vì quá lớn, không được phép đọc, hoặc đọc không kịp."));
    }
    d.table("tree", "File và thư mục", command, if cut || shut > 0 { Partial } else { s.st("tree") }, &HEAD, rows);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn settings_of_a_kubelet_are_named_by_their_way_down() {
        let got = flat("---\n# của mình\nkind: X\nauth:\n  anonymous:\n    enabled: false\ndns:\n- 10.96.0.10\n- 10.96.0.11\nhard:\n  nodefs.available: \"0%\"\nmirrors:\n  - host: a.b:5000\n    tls: true\nend: unix:///run/x.sock\n");
        let got: Vec<String> = got.into_iter().map(|(k, v)| format!("{k}={v}")).collect();
        assert_eq!(
            got,
            [
                "kind=X",
                "auth.anonymous.enabled=false",
                "dns=10.96.0.10, 10.96.0.11",
                "hard.nodefs.available=0%",
                "mirrors.host=a.b:5000",
                "mirrors.tls=true",
                "end=unix:///run/x.sock"
            ]
        );
    }
}
