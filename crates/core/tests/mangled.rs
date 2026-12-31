//! Answers spoiled on purpose. A server may be broken, cut off or lying: reading what it says may go wrong, but never takes the app down.
//! `ROUNDS=20000 cargo test --release -p xray-core --test mangled` looks for longer, and `ANSWERS=folder` adds raw answers from there.
use std::panic::{catch_unwind, AssertUnwindSafe};
use xray_core::look::{read, Ask};
use xray_core::{diff::diff, parse};

/// The same throws of the dice on every run
struct Dice(u64);
impl Dice {
    fn roll(&mut self, sides: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % sides.max(1) as u64) as usize
    }
}

/// What could stand in the place of a number or a name
const ODD: [&str; 40] = [
    "",
    "-",
    "--",
    "0",
    "1",
    "-1",
    "00",
    "0x",
    "99999999999999999999999",
    "-9223372036854775808",
    "18446744073709551615",
    "1e999",
    "NaN",
    "inf",
    "é",
    "漢字",
    "\u{fffd}",
    "\0",
    "\t",
    "\r",
    "[",
    "]",
    "[::]:",
    "*:*",
    ":",
    "%",
    "100%",
    "@",
    "@@",
    "|",
    "|||",
    "\"",
    "'",
    "()",
    "{",
    "[]",
    "null",
    "=",
    "/",
    "..",
];

fn spoil(raw: &[u8], d: &mut Dice) -> Vec<u8> {
    let mut lines: Vec<Vec<u8>> = raw.split(|b| *b == b'\n').map(<[u8]>::to_vec).collect();
    for _ in 0..=d.roll(12) {
        let (i, j) = (d.roll(lines.len()), d.roll(lines.len()));
        match d.roll(9) {
            0 if lines.len() > 1 => {
                lines.remove(i);
            }
            1 => lines.insert(i, lines[j].clone()),
            2 => {
                let n = d.roll(lines[i].len() + 1);
                lines[i].truncate(n);
            }
            3 => {
                let n = d.roll(lines[i].len() + 1);
                lines[i].insert(n, d.roll(256) as u8);
            }
            4 => lines.swap(i, j),
            5 if d.roll(20) == 0 => lines.truncate(i + 1),
            _ => {
                // One word of the line becomes another
                let l = String::from_utf8_lossy(&lines[i]).into_owned();
                let mark = [' ', ' ', ' ', '|', '=', ':', ',', '"', '/', '\t'][d.roll(10)];
                let mut words: Vec<&str> = l.split(mark).collect();
                let n = d.roll(words.len());
                words[n] = ODD[d.roll(ODD.len())];
                lines[i] = words.join(&mark.to_string()).into_bytes();
            }
        }
    }
    lines.join(&b'\n')
}

struct Answer {
    /// "" is a scan.
    id: String,
    windows: bool,
    raw: Vec<u8>,
}

fn answers() -> Vec<Answer> {
    let here = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/");
    let of = |id: &str, f: &str| Answer { id: id.into(), windows: f.contains("win"), raw: std::fs::read(format!("{here}{f}")).unwrap() };
    let mut all = vec![of("", "scan.txt"), of("", "distro/win2022-admin.txt"), of("", "distro/win2022-user.txt")];
    for f in
        ["alpine-ops", "alpine-root", "centos7-ops", "centos7-root", "kube-ops", "kube-root", "kube-work", "openrc-root", "share", "ubuntu1604-ops"]
    {
        all.push(of("", &format!("distro/{f}.txt")));
    }
    for (id, f) in [
        ("cpu", "cpu"),
        ("ctr:shop-api", "ctr"),
        ("file:/etc/shadow", "denied"),
        ("dir:/etc/nginx", "dir"),
        ("file:/etc/shop/worker.env", "env"),
        ("svc:backup-nightly.service", "failed"),
        ("grep:/etc/nginx:proxy", "grep"),
        ("mnt:/srv/kho", "hung"),
        ("dir:/srv", "above"),
        ("log:/var/log/nginx/shop.error.log", "log"),
        ("mnt:/data", "mnt"),
        ("net", "net"),
        ("peer:10.20.0.99", "peer"),
        ("pid:503", "pid"),
        ("port:tcp:public:443", "port"),
        ("kube", "kube"),
        ("kube", "kubework"),
        ("ctr:shop/api-7d68cdf879-7pvth/api", "pod"),
        ("port:tcp:public:30080", "nodeport"),
        ("peer:10.102.36.87", "clusterip"),
        ("cmp:kube", "cmpkube"),
    ] {
        all.push(of(id, &format!("look/{f}.txt")));
    }
    for (id, f) in [
        ("svc:W3SVC", "iis"),
        ("svc:KeToanSvc", "failed"),
        ("svc:sshd", "sshd"),
        ("svc:sshd", "user"),
        ("port:tcp:public:80", "port80"),
        ("port:tcp:public:3389", "port3389"),
        ("pid:3556", "pid"),
        ("os", "os"),
        ("mem", "mem"),
        ("cpu", "cpu"),
        ("disk:disk0", "disk"),
        ("mnt:C:", "mnt"),
        ("net", "net"),
        ("nic:Ethernet 3", "nic"),
        ("evt:System", "evt"),
        ("dir:C:/inetpub/wwwroot", "dir"),
        ("dir:/", "drives"),
        ("file:C:/Windows/System32/drivers/etc/hosts", "file"),
        ("grep:C:/lab/some\nerror", "grep"),
        ("size:C:/Windows/Logs", "size"),
        ("tree:C:/ProgramData/ssh", "tree"),
    ] {
        all.push(of(id, &format!("win/{f}.txt")));
    }
    for topic in ["os", "kernel", "users", "ssh", "net", "hw", "cron", "pkgs", "fw", "units"] {
        all.push(of(&format!("cmp:{topic}"), &format!("win/cmp-{topic}.txt")));
    }
    if let Some(more) = std::env::var_os("ANSWERS") {
        // Files are named after the place, with "+" for "/"; what stands before the first "=" is left out.
        for f in std::fs::read_dir(more).unwrap() {
            let f = f.unwrap();
            let name = f.file_name().into_string().unwrap().replace('+', "/");
            let id: String = name.split_once('=').unwrap().1.into();
            all.push(Answer { windows: id.contains(":C:"), id, raw: std::fs::read(f.path()).unwrap() });
        }
    }
    all
}

#[test]
fn no_answer_takes_the_app_down() {
    let rounds: usize = std::env::var("ROUNDS").ok().and_then(|r| r.parse().ok()).unwrap_or(150);
    let all = answers();
    let bad: Vec<String> = std::thread::scope(|s| {
        let parts: Vec<_> = (0..4)
            .map(|part| {
                let all = &all;
                s.spawn(move || {
                    let mut bad = vec![];
                    for (n, Answer { id, windows, raw }) in all.iter().enumerate().filter(|x| x.0 % 4 == part) {
                        let mut d = Dice(0x9e37_79b9_7f4a_7c15 ^ (n as u64 + 1));
                        let sound = parse(&String::from_utf8_lossy(raw), 0);
                        for round in 0..rounds {
                            let x = spoil(raw, &mut d);
                            let ok = catch_unwind(AssertUnwindSafe(|| {
                                if id.is_empty() {
                                    let s = parse(&String::from_utf8_lossy(&x), 7200);
                                    // Something that is not a number would be saved as nothing, and the scan could not be opened again.
                                    let s = serde_json::from_str(&serde_json::to_string(&s).unwrap()).expect("a scan that can be opened again");
                                    serde_json::to_string(&(diff(&sound, &s), diff(&s, &sound))).unwrap();
                                } else {
                                    let d = serde_json::to_string(&read(&Ask { windows: *windows, ..Ask::new(id) }, "xyz", &x, 5)).unwrap();
                                    assert!(!d.contains("\"weight\":null"), "{id}: a weight that is no number");
                                }
                            }));
                            if ok.is_err() {
                                bad.push(format!("{} {id}, round {round}", n));
                            }
                        }
                    }
                    bad
                })
            })
            .collect();
        parts.into_iter().flat_map(|p| p.join().unwrap()).collect()
    });
    assert!(bad.is_empty(), "{} answers broke the reader: {:?}", bad.len(), &bad[..bad.len().min(20)]);
}
