//! One container of a Kubernetes pod, as its node knows it: from the container runtime, the kernel, the log files and the kubelet's own log.
use super::run::{log_part, port_id, procs_table, secret_row, Group};
use super::*;
use crate::{act, kube, redact};
use serde_json::Value;

/// What the words mean that Kubernetes has for a pod that is not well. The second says how bad it is.
pub(super) fn reason(word: &str) -> (&'static str, Severity) {
    match word {
        "CrashLoopBackOff" => ("cứ chạy lên rồi chết, Kubernetes giãn dần thời gian giữa hai lần thử", Crit),
        "ImagePullBackOff" | "ErrImagePull" | "ImageInspectError" | "RegistryUnavailable" => ("không tải được image", Crit),
        "ErrImageNeverPull" => ("node không có sẵn image, mà pod cấm tải (imagePullPolicy: Never)", Crit),
        "InvalidImageName" => ("tên image viết sai", Crit),
        "CreateContainerConfigError" => ("thiếu ConfigMap, Secret hoặc khóa mà pod cần", Crit),
        "CreateContainerError" | "RunContainerError" | "StartError" | "ContainerCannotRun" => ("không khởi động được container", Crit),
        "CreatePodSandboxError" | "NetworkNotReady" => ("không dựng được mạng cho pod", Crit),
        "KillPodSandboxError" | "KillContainerError" => ("không dọn được pod cũ", Warn),
        "OOMKilled" => ("vượt giới hạn RAM nên bị kernel dừng", Crit),
        "Evicted" => ("bị đuổi khỏi node vì node thiếu tài nguyên", Warn),
        "Error" => ("chương trình dừng vì lỗi", Crit),
        "DeadlineExceeded" => ("chạy quá thời gian cho phép", Warn),
        "Pending" => ("chưa được giao cho node nào", Warn),
        "ContainerCreating" | "PodInitializing" => ("đang được dựng lên", Info),
        "Terminating" => ("đang bị xóa", Info),
        "Unknown" | "NodeLost" => ("node của nó mất liên lạc", Crit),
        "ContainerStatusUnknown" => ("không còn biết container đã kết thúc thế nào", Warn),
        "NotReady" => ("chưa sẵn sàng nhận việc", Warn),
        "Completed" | "Succeeded" => ("đã làm xong việc", FINE),
        "Running" => ("đang chạy", FINE),
        _ => ("", Info),
    }
}

/// Why something could not be fetched or reached, from the long English sentence that ends in the reason.
fn why(said: &str) -> &'static str {
    let l = said.to_ascii_lowercase();
    let has = |w: &[&str]| w.iter().any(|w| l.contains(w));
    if has(&["no such host", "server misbehaving", "temporary failure in name resolution"]) {
        "không phân giải được tên miền"
    } else if has(&["unauthorized", "authorization failed", "access denied", "403 forbidden", "denied: ", "authentication required"]) {
        "bên kia đòi đăng nhập hoặc không cho phép"
    } else if has(&["x509", "certificate"]) {
        "chứng chỉ không được tin"
    } else if has(&["toomanyrequests", "too many requests", "429"]) {
        "bị chặn vì hỏi quá nhiều lần"
    } else if has(&["no space left"]) {
        "node hết chỗ trống"
    } else if has(&["connection refused"]) {
        "kết nối bị từ chối"
    } else if has(&["timeout", "timed out", "deadline exceeded"]) {
        "chờ mãi không thấy trả lời"
    } else if has(&["no route to host", "network is unreachable"]) {
        "không có đường mạng tới đó"
    } else if has(&["executable file not found", "no such file or directory"]) {
        "không có file hoặc lệnh đó"
    } else if has(&["permission denied"]) {
        "không đủ quyền"
    } else if has(&["not found", "manifest unknown", "404"]) {
        "không có thứ này"
    } else {
        ""
    }
}

/// One line of klog: E1231 12:48:20.123456 2354 pod_workers.go:1324] "Error syncing pod, skipping" err="..." pod="shop/pay-1"
pub(super) struct Klog {
    said: String,
    with: HashMap<String, String>,
}

/// A text in quotes, the way Go writes one, and what comes after it.
fn unquote(s: &str) -> Option<(String, &str)> {
    let mut out = String::new();
    let mut it = s.strip_prefix('"')?.char_indices();
    while let Some((i, c)) = it.next() {
        match c {
            '"' => return Some((out, &s[i + 2..])),
            '\\' => match it.next()?.1 {
                'n' => out.push('\n'),
                't' => out.push('\t'),
                x => out.push(x),
            },
            c => out.push(c),
        }
    }
    None
}

impl Klog {
    pub fn new(line: &str) -> Option<Klog> {
        // The clock and the name of the program stand first, then the place in the program that ends in "] ".
        let mut rest = line.split_once("] ").filter(|(a, _)| a.contains(".go:")).map(|x| x.1).or_else(|| line.split_once("]: ").map(|x| x.1))?.trim();
        let mut with = HashMap::new();
        let Some((said, r)) = unquote(rest) else { return Some(Klog { said: rest.into(), with }) };
        rest = r;
        while let Some((k, v)) = rest.trim_start().split_once('=').filter(|(k, _)| !k.is_empty() && !k.contains(' ')) {
            let (v, r) = unquote(v).unwrap_or_else(|| v.split_once(' ').map(|(a, b)| (a.into(), b)).unwrap_or((v.into(), "")));
            with.insert(k.to_string(), v);
            rest = r;
        }
        Some(Klog { said, with })
    }
    pub fn get(&self, k: &str) -> &str {
        self.with.get(k).map(String::as_str).unwrap_or("")
    }
}

/// Between two words of a sentence.
fn between<'a>(s: &'a str, from: &str, to: &str) -> &'a str {
    s.split_once(from).and_then(|x| x.1.split_once(to)).map(|x| x.0).unwrap_or("")
}

/// A name in quotes after a word, as in: secret "db" not found
fn after<'a>(s: &'a str, word: &str) -> Option<&'a str> {
    Some(between(s, &format!("{word} \""), "\"")).filter(|x| !x.is_empty())
}

/// Puts what went wrong while a container was made into plain words. `word` is what Kubernetes calls it, `said` its long message.
pub(super) fn explain(word: &str, said: &str) -> String {
    let (plain, _) = reason(word);
    let tail = |w: &str| if w.is_empty() { String::new() } else { format!(": {w}") };
    match word {
        "ImagePullBackOff" | "ErrImagePull" => {
            let image = after(said, "image").or_else(|| after(said, "reference")).unwrap_or("");
            let image = image.trim_start_matches("docker.io/library/").trim_start_matches("docker.io/");
            format!("Không tải được image {image}{}", tail(why(said))).replace("  ", " ")
        }
        "CrashLoopBackOff" => {
            let wait = between(said, "back-off ", " restarting");
            format!("Cứ chạy lên rồi chết{}", if wait.is_empty() { String::new() } else { format!(", lần tới phải chờ {}", waits(wait)) })
        }
        "CreateContainerConfigError" => {
            if let Some(key) = said.strip_prefix("couldn't find key ") {
                let (key, of) = key.split_once(" in ").unwrap_or((key, ""));
                return format!("{} không có khóa {key} mà pod cần", of.replace('"', "").trim_end_matches('.'));
            }
            for (k, name) in [("configmap", "ConfigMap"), ("secret", "Secret")] {
                if let Some(x) = after(said, k) {
                    return format!("Không có {name} tên {x} trong namespace này");
                }
            }
            format!("Cấu hình của pod chưa đủ: {said}")
        }
        "CreateContainerError" | "RunContainerError" | "StartError" => match after(said, "exec:") {
            Some(x) => format!("Không chạy được lệnh {x} trong image{}", tail(why(said))),
            None => format!("Không khởi động được container{}", tail(why(said))),
        },
        "CreatePodSandboxError" => {
            let net = between(said, "plugin type=\"", "\"");
            if net.is_empty() {
                format!("Không dựng được khung cho pod{}", tail(why(said)))
            } else {
                format!("Không dựng được mạng cho pod, bộ lo mạng (CNI) là {net}{}", tail(why(said)))
            }
        }
        _ if !plain.is_empty() => {
            let mut c = plain.chars();
            c.next().map(|x| x.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
        }
        _ => String::new(),
    }
}

/// "2m40s" is 2 phút 40 giây.
fn waits(s: &str) -> String {
    let mut out = Vec::new();
    let mut n = String::new();
    for c in s.chars() {
        match c {
            '0'..='9' => n.push(c),
            _ => {
                let unit = match c {
                    'h' => "giờ",
                    'm' => "phút",
                    's' => "giây",
                    _ => return s.into(),
                };
                if n != "0" {
                    out.push(format!("{n} {unit}"));
                }
                n.clear();
            }
        }
    }
    if out.is_empty() {
        s.into()
    } else {
        out.join(" ")
    }
}

/// The start of a long message, on one line
fn head(s: &str) -> String {
    let s: String = s.split_whitespace().collect::<Vec<_>>().join(" ");
    let cut = s.floor_char_boundary(240);
    format!("{}{}", &s[..cut], if cut < s.len() { "…" } else { "" })
}

/// A health check that went wrong, and what Kubernetes makes of it
pub(super) fn probe(kind: &str, out: &str) -> String {
    let (name, then) = match kind {
        "Liveness" => ("Liveness", "Nhiều lần liền là kubelet tự khởi động lại nó"),
        "Startup" => ("Startup", "Quá số lần cho phép là kubelet tự khởi động lại nó"),
        _ => ("Readiness", "Trong lúc đó Service không đưa ai tới pod này"),
    };
    let said = match why(out) {
        _ if out.contains("statuscode: ") => format!("trả về mã {}", out.split("statuscode: ").nth(1).unwrap_or("").trim()),
        "" => head(out),
        w => w.into(),
    };
    format!("Kiểm tra {name} không đạt: {said}. {then}")
}

/// What one line of the kubelet's log means for `ctr`. Nothing for lines that say the same as another one, or that concern a neighbour.
pub(super) fn told(line: &str, ctr: &str) -> Option<(Severity, String)> {
    let k = Klog::new(line)?;
    let err = k.get("err").to_string();
    let of = k.get("containerName");
    if !of.is_empty() && of != ctr && !ctr.is_empty() {
        return None;
    }
    if k.said.contains("Error syncing pod") {
        // failed to "StartContainer" for "pay" with ImagePullBackOff: "Back-off pulling image \"...\""
        for one in err.split("failed to \"").skip(1) {
            let who = between(one, "for \"", "\"");
            let (word, said) = one.split_once("\" with ").and_then(|x| x.1.split_once(": ")).unwrap_or(("", ""));
            if one.starts_with("StartContainer") && who != ctr && !ctr.is_empty() {
                continue;
            }
            let text = explain(word, unquote(said).map(|x| x.0).as_deref().unwrap_or(said));
            if !text.is_empty() {
                return Some((reason(word).1, text));
            }
        }
        if let Some(what) = err.split_once("unmounted volumes=[").map(|x| x.1) {
            return Some((Crit, format!("Chưa gắn được volume {}, nên pod chưa chạy được", what.split(']').next().unwrap_or(""))));
        }
        return if err.contains("StartContainer") { None } else { Some((Warn, head(&err))) };
    }
    if k.said == "Probe failed" {
        return Some((Warn, probe(k.get("probeType"), k.get("output"))));
    }
    if let Some(m) = Some(k.get("containerMessage")).filter(|m| !m.is_empty()) {
        let text = if m.contains("failed liveness probe") {
            "Kiểm tra Liveness hỏng nhiều lần liền nên kubelet khởi động lại container".into()
        } else if m.contains("failed startup probe") {
            "Kiểm tra Startup hỏng quá số lần cho phép nên kubelet khởi động lại container".into()
        } else {
            head(m)
        };
        return Some((Crit, text));
    }
    if let Some(v) = k.said.split_once("SetUp failed for volume \"").or_else(|| err.split_once("SetUp failed for volume \"")).map(|x| x.1) {
        let name = v.split('"').next().unwrap_or("");
        let said = v.rsplit_once(") : ").map(|x| x.1).unwrap_or(v);
        for (w, n) in [("configmap", "ConfigMap"), ("secret", "Secret")] {
            if let Some(x) = after(said, w) {
                return Some((Crit, format!("Không gắn được volume {name}: không có {n} tên {x}")));
            }
        }
        return Some((Crit, format!("Không gắn được volume {name}: {}", head(said))));
    }
    if k.said.contains("evicted successfully") || k.said.contains("evicting pod") {
        return Some((Crit, "Pod bị đuổi khỏi node vì node thiếu tài nguyên".into()));
    }
    if k.said.starts_with("Killing container with a grace period") {
        return Some((Info, "kubelet yêu cầu container dừng lại".into()));
    }
    // Said again in other words by the line about the pod as a whole
    let twice =
        ["Failed to pull image", "PullImage from image service failed", "Unhandled Error", "StartContainer in sandbox", "CreateContainer in sandbox"];
    let small = [
        "VerifyControllerAttachedVolume",
        "UnmountVolume",
        "MountVolume.SetUp succeeded",
        "Volume detached",
        "RemoveContainer",
        "SyncLoop",
        "No sandbox for pod",
    ];
    let loud = line.split_once("]: ").is_some_and(|x| x.1.starts_with(['E', 'F']));
    if !loud || twice.iter().chain(&small).any(|t| k.said.contains(t)) || err.contains("NotFound") || err.contains("not found") {
        return None;
    }
    Some((Warn, head(&if err.is_empty() { k.said.clone() } else { format!("{}: {err}", k.said) })))
}

/// How a node ranks its pods when it runs out of memory, from the name of the control group.
fn rank(group: &str) -> &'static str {
    if group.contains("besteffort") {
        "BestEffort, bị dừng trước tiên khi node hết RAM"
    } else if group.contains("burstable") {
        "Burstable, bị dừng khi dùng quá phần đã hứa mà node hết RAM"
    } else {
        "Guaranteed, bị dừng sau cùng khi node hết RAM"
    }
}

/// Which kind of thing keeps this pod alive, from the labels it puts on its pods.
fn made_by(labels: &Value, notes: &Value, app: &str) -> (&'static str, String) {
    let has = |k: &str| labels[k].is_string();
    let of = |k: &str| labels[k].as_str().map(String::from);
    if notes["kubernetes.io/config.source"] == "file" {
        ("pod tĩnh", app.into())
    } else if let Some(j) = of("batch.kubernetes.io/job-name").or_else(|| of("job-name")) {
        ("Job", j)
    } else if has("pod-template-hash") {
        ("Deployment", app.into())
    } else if has("statefulset.kubernetes.io/pod-name") {
        ("StatefulSet", app.rsplit_once('-').map_or(app, |x| x.0).into())
    } else if has("controller-revision-hash") {
        ("DaemonSet", app.into())
    } else {
        ("", String::new())
    }
}

/// /var/lib/kubelet/pods/UID/volumes/kubernetes.io~configmap/conf: what kind of volume, and its name in the pod
fn volume(path: &str) -> Option<(&'static str, String)> {
    let (_, rest) = path.split_once("/volumes/").filter(|x| x.0.contains("/pods/"))?;
    let mut f = rest.split('/');
    let (kind, name) = (f.next()?.rsplit('~').next()?, f.next().unwrap_or(""));
    Some((
        match kind {
            "configmap" => "ConfigMap",
            "secret" => "Secret",
            "empty-dir" => "emptyDir, mất khi pod bị xóa",
            "projected" if name.starts_with("kube-api-access") => "chìa khóa để gọi API của cụm",
            "projected" => "gộp từ nhiều nguồn",
            "downward-api" => "thông tin của chính pod",
            "local-volume" => "ổ của riêng node này (PVC)",
            "nfs" => "NFS (PVC)",
            _ => "ổ của cụm (PVC)",
        },
        // Its ending is made up for each pod.
        if name.starts_with("kube-api-access-") { "kube-api-access".into() } else { name.into() },
    ))
}

pub fn pod(s: &Secs, name: &str, d: &mut Detail) {
    let mut f = name.splitn(3, '/');
    let (ns, pod, ctr) = (f.next().unwrap_or(""), f.next().unwrap_or(""), f.next().unwrap_or(""));
    let k = kube::read(&["all", "ended", "ways"].map(|x| s.get(x)).join("\n"));
    let parse = |n: &str| match serde_json::from_str(s.get(n).trim()).unwrap_or(Value::Null) {
        Value::Array(mut a) if !a.is_empty() => a.swap_remove(0),
        v => v,
    };
    let (c, frame) = (parse("inspect"), parse("pod"));
    let t = |x: &Value| x.as_str().unwrap_or("").to_string();
    let cri = s.line("cri").to_string();
    let cri = if cri.is_empty() { "crictl".to_string() } else { cri };
    let id = s.line("id").to_string();
    let short = id.get(..13).unwrap_or(&id);
    let me = k.boxes.iter().find(|b| b.name == ctr && !ctr.is_empty());
    let mates: std::collections::BTreeSet<&str> = k.boxes.iter().map(|b| b.name.as_str()).collect();
    d.title = if ctr.is_empty() || mates.len() < 2 { pod.into() } else { format!("{pod} / {ctr}") };
    // The runtime has answered and knows neither the pod nor anything it ran.
    if k.heard || s.has("inspect") || id.is_empty() {
        d.found = me.is_some() || ctr.is_empty() && !frame.is_null() || !id.is_empty();
    }
    let asked = !s.line("cri").is_empty();
    if !d.found {
        // Without the right to ask, nothing found is no proof.
        d.found = !asked;
        if d.found {
            d.note(Warn, "", "Chỉ root mới hỏi được bộ chạy container của node (containerd, CRI-O). Bật sudo rồi đọc lại để xem container này.");
        }
        return;
    }
    let app = kube::app(pod, "").0;
    let (st, spec, conf) = (&c["status"], &c["info"]["runtimeSpec"], &c["info"]["config"]);
    let pid = c["info"]["pid"].as_u64().filter(|p| *p > 0).or_else(|| s.get("mine").lines().filter_map(|l| l.trim().parse().ok()).min()).unwrap_or(0);
    let state = me.map(|b| b.state).unwrap_or(if ctr.is_empty() {
        "waiting"
    } else if pid > 0 {
        "running"
    } else {
        ""
    });
    let (held, tries) = me.map(|b| (b.held, b.attempt)).unwrap_or_default();
    let code = me.and_then(|b| b.code);
    // A restart by hand or a job that is over is no loop.
    let loops = state == "exited" && held && (code != Some(0) || tries >= 3);

    d.fact(
        "Trạng thái",
        match state {
            "running" => "đang chạy",
            "exited" if loops => "đã chết, đang chờ kubelet chạy lại",
            "exited" if code == Some(0) => "đã làm xong việc",
            "exited" => "đã dừng",
            "created" => "đã tạo, chưa chạy",
            "waiting" => "chưa có container nào",
            _ => "không rõ",
        },
    )
    .severity = if loops || state == "waiting" { Crit } else { FINE };
    d.fact("Namespace", ns);
    d.fact("Pod", pod);
    let image = [&conf["image"]["user_specified_image"], &st["image"]["userSpecifiedImage"], &st["image"]["image"]].map(t);
    let image = image.into_iter().find(|x| !x.is_empty()).or_else(|| me.map(|b| b.image.clone())).unwrap_or_default();
    d.some("Image", &image);
    let labels = &frame["status"]["labels"];
    let (kind, owner) = made_by(labels, &frame["status"]["annotations"], app);
    if !kind.is_empty() {
        let f = d.fact("Được tạo bởi", format!("{kind} {owner}"));
        if kind == "pod tĩnh" {
            f.value = format!("file trên chính node này ({owner})");
            f.link = Some("dir:/etc/kubernetes/manifests".into());
        }
    }
    if let (Some(code), false) = (code, state == "running") {
        let why = if t(&st["reason"]) == "OOMKilled" { "bị kernel dừng vì vượt giới hạn RAM" } else { exit_meaning(code as i64) };
        d.fact("Mã thoát", format!("{code}{}", if why.is_empty() { String::new() } else { format!(": {why}") }));
    }
    let when = |x: &Value| iso(&t(x)).unwrap_or(0);
    d.moment(if state == "running" { "Chạy từ" } else { "Chạy lần cuối" }, when(&st["startedAt"]));
    if state == "exited" {
        d.moment("Dừng lúc", when(&st["finishedAt"]));
    }
    d.moment("Pod có mặt ở đây từ", when(&frame["status"]["createdAt"]));
    if me.is_some() {
        d.fact("Đã khởi động lại", format!("{tries} lần"));
    }
    if pid > 0 {
        d.fact("Tiến trình chính", pid.to_string()).link = Some(format!("pid:{pid}"));
        d.fact("File bên trong container", "mở để duyệt").link = Some(format!("dir:/proc/{pid}/root"));
    }
    let shares = t(&frame["status"]["linux"]["namespaces"]["options"]["network"]) == "NODE";
    let ip = t(&frame["status"]["network"]["ip"]);
    d.some("IP của pod", if shares { "dùng chung mạng với node (hostNetwork)" } else { &ip });
    let mut front: Vec<&kube::Way> =
        k.services.values().filter(|w| w.to.iter().any(|x| crate::parse::split_addr(x).is_some_and(|a| a.0 == ip))).collect();
    front.sort_by(|a, b| (&a.name, &a.port).cmp(&(&b.name, &b.port)));
    let mut names: Vec<&str> = front.iter().map(|w| w.name.as_str()).collect();
    names.dedup();
    d.some("Service phía trước", &names.join(", "));
    let process = &spec["process"];
    let uid = process["user"]["uid"].as_u64();
    if let Some(u) = uid {
        d.fact("User bên trong", if u == 0 { "root".to_string() } else { format!("uid {u}") });
    }
    let list = |x: &Value| x.as_array().map(|a| a.iter().map(t).collect::<Vec<_>>().join(" ")).unwrap_or_default();
    d.some("Lệnh chạy", &redact::args(&list(&process["args"]).split_whitespace().collect::<Vec<_>>().join(" ")));
    d.some("Thư mục làm việc", &t(&process["cwd"]));

    let cg = Group(s.get("cg"));
    let res = &spec["linux"]["resources"];
    let mem = res["memory"]["limit"].as_f64().filter(|x| *x > 0.0).unwrap_or_else(|| num(&cg.get("memory.max")));
    let (quota, period) = (res["cpu"]["quota"].as_f64().unwrap_or(0.0), res["cpu"]["period"].as_f64().unwrap_or(0.0));
    let cpu = if quota > 0.0 && period > 0.0 { quota / period } else { cg.cpus() };
    let now = num(&cg.get("memory.current"));
    let knows = !c.is_null() || now > 0.0;
    if knows {
        d.fact(
            "RAM",
            format!(
                "{}{}",
                if now > 0.0 { format!("{} ", bytes(now)) } else { String::new() },
                if mem > 0.0 { format!("trên giới hạn {}", bytes(mem)) } else { "không đặt giới hạn".into() }
            ),
        );
        d.fact("CPU tối đa", if cpu > 0.0 { cores(cpu) } else { "không đặt giới hạn".into() });
    }
    // Two of these shares are what a container gets that was promised nothing.
    let promised = res["cpu"]["shares"].as_f64().filter(|x| *x > 2.0).map(|x| x / 1024.0);
    let group = t(&spec["linux"]["cgroupsPath"]);
    if group.contains("kubepods") {
        d.fact("Hạng của pod (QoS)", rank(&group));
    }
    let log = t(&st["logPath"]);
    if !log.is_empty() {
        d.fact("File log trên server", log.clone()).link = Some(format!("file:{log}"));
    }

    if t(&st["reason"]) == "OOMKilled" {
        d.note(
            Crit,
            "limits",
            format!(
                "Lần chạy cuối bị kernel dừng vì dùng hết RAM được phép{}.",
                if mem > 0.0 { format!(" ({})", bytes(mem)) } else { String::new() }
            ),
        );
    }
    let killed = cg.of("memory.events", "oom_kill");
    if killed > 0.0 {
        d.note(Crit, "limits", format!("Đã có {killed} lần tiến trình bên trong bị kill vì hết RAM."));
    }
    if loops || tries >= 3 {
        let last = code.filter(|_| state != "running").map(|c| format!(", mã thoát {c}")).unwrap_or_default();
        let prev = if s.has("prev") { "Log của lần chạy trước nằm ở phần ngay dưới log." } else { "Xem log để biết lý do." };
        d.note(
            if loops { Crit } else { Warn },
            if s.has("prev") { "prev" } else { "log" },
            format!("Container cứ chạy lên rồi chết, đã {tries} lần{last}. {prev}"),
        );
    }
    if now > 0.0 && mem > 0.0 && now > mem * 0.9 {
        d.note(Warn, "limits", "RAM gần chạm giới hạn. Chạm là bị kill.");
    }
    let (all, held_back) = (cg.of("cpu.stat", "nr_periods"), cg.of("cpu.stat", "nr_throttled"));
    if all > 100.0 && held_back / all > 0.1 {
        d.note(Warn, "limits", format!("Bị bóp CPU {:.0}% thời gian vì chạm giới hạn {}.", held_back / all * 100.0, cores(cpu)));
    }
    let free = conf["linux"]["security_context"]["privileged"] == true || c["info"]["privileged"] == true;
    // Those that run the cluster have to, and nobody can change it.
    if free && ns != "kube-system" {
        d.note(Warn, "limits", "Container chạy với quyền privileged: gần như có toàn quyền trên node.");
    }
    if knows && mem == 0.0 && state == "running" && ns != "kube-system" {
        d.note(Info, "limits", "Chưa đặt giới hạn RAM: nếu rò bộ nhớ, nó có thể ăn hết RAM của cả node.");
    }

    // What the kubelet says again and again counts once.
    let mut heard: Vec<(Severity, String, i64, usize)> = Vec::new();
    for l in s.get("kubelet").lines() {
        let Some((sev, text)) = told(l, ctr) else { continue };
        // The time to wait grows with each round, and only the last one counts.
        let same = |a: &str| a == text || ["Cứ chạy lên rồi chết"].iter().any(|h| a.starts_with(h) && text.starts_with(h));
        let at = iso(l).unwrap_or(0);
        match heard.iter_mut().find(|h| same(&h.1)) {
            Some(h) => (h.1, h.2, h.3) = (text, at, h.3 + 1),
            None => heard.push((sev, text, at, 1)),
        }
    }
    heard.sort_by_key(|h| std::cmp::Reverse(h.2));
    if state != "running" {
        // Why there is nothing running is the first thing to know. That it keeps dying is said above, and what came before its last start is over.
        let last = me.map(|b| b.created).unwrap_or(0);
        if let Some((sev, text, ..)) = heard.iter().find(|h| h.0 >= Warn && h.2 >= last && !h.1.starts_with("Cứ chạy lên rồi chết")) {
            d.note(*sev, "kubelet", format!("{text}."));
        } else if state == "waiting" && heard.is_empty() {
            d.note(Warn, "kubelet", "Pod đã được giao cho node này nhưng chưa chạy được container nào.");
        }
    } else if let Some((_, text, ..)) = heard.iter().find(|h| h.1.starts_with("Kiểm tra ") && s.now - h.2 < 600) {
        d.note(Warn, "kubelet", format!("{text}."));
    }
    if !asked {
        d.note(
            Info,
            "",
            "Chỉ root mới hỏi được bộ chạy container của node. Bật sudo rồi đọc lại để thấy đủ log, biến môi trường, volume và giới hạn.",
        );
    }

    if state == "running" && asked {
        d.acts = act::of_pod(&d.id, &cri, &id, kind);
    }

    // Processes: ids as the server sees them, so each can be opened
    let mine: HashSet<&str> = s.get("mine").lines().map(str::trim).collect();
    if state == "running" || !mine.is_empty() {
        let rows = s
            .ps()
            .filter_map(|l| {
                let (f, args) = words(l, 7);
                mine.contains(f[0]).then(|| {
                    Row::new([redact::args(args), f[0].to_string(), f[2].to_string(), bytes(num(f[5]) * 1024.0), format!("{}%", f[4])])
                        .link(format!("pid:{}", f[0]))
                        .weight(num(f[5]) * 1024.0)
                        .tag(f[3].get(..1).unwrap_or(""))
                })
            })
            .collect();
        procs_table(d, format!("grep -l {short} /proc/[0-9]*/cgroup"), s.st("ps"), "User", rows);
    }
    if !ctr.is_empty() {
        let lines = |n: &str, skip: usize| s.get(n).lines().skip(skip).map(|l| line(l, s.zone)).collect::<Vec<_>>().join("\n");
        log_part(d, "Log", format!("{cri} logs --tail 300 {short}"), s.st("logs"), &lines("logs", 0));
        if s.has("prev") {
            let file = s.line("prev").to_string();
            d.text("prev", "Log của lần chạy trước", format!("tail -n 100 {file}"), s.st("prev"), "log", &lines("prev", 1));
        }
    }
    let rows: Vec<Row> = heard.into_iter().map(|(sev, text, at, n)| Row::new([text, format!("{n} lần")]).at(at).sev(sev).weight(n as f64)).collect();
    if s.st("kubelet") != GroupStatus::Missing {
        d.table(
            "kubelet",
            "Kubelet nói gì về pod này",
            format!("journalctl -u kubelet | grep {pod}"),
            s.st("kubelet"),
            &["Chuyện gì", "Số lần, 6 giờ qua"],
            rows,
        );
    }
    let mut seen = HashSet::new();
    let rows: Vec<Row> = k
        .boxes
        .iter()
        .filter(|b| seen.insert(b.name.as_str()))
        .map(|b| {
            let how = match b.state {
                "running" => "đang chạy".to_string(),
                "exited" if b.code == Some(0) => "đã làm xong việc".into(),
                "exited" => format!("đã chết, mã thoát {}", b.code.unwrap_or(0)),
                _ => "chưa chạy".into(),
            };
            let bad = b.state == "exited" && b.code != Some(0);
            Row::new([b.name.clone(), how, format!("{} lần", b.attempt)])
                .link(if b.name == ctr { String::new() } else { format!("ctr:{ns}/{pod}/{}", b.name) })
                .sev(if bad { Crit } else { FINE })
                .tag(if b.name == ctr { "đang xem" } else { "" })
        })
        .collect();
    if rows.len() > 1 {
        d.table(
            "mates",
            "Các container trong pod",
            format!("{cri} ps -a --pod {}", t(&frame["status"]["id"]).get(..13).unwrap_or(pod)),
            GOT,
            &["Tên", "Trạng thái", "Khởi động lại"],
            rows,
        );
    }

    let mut mounts = Vec::new();
    for m in st["mounts"].as_array().into_iter().flatten() {
        let (src, to) = (t(&m["hostPath"]), t(&m["containerPath"]));
        let own = src.contains("/pods/") && (src.ends_with("/etc-hosts") || src.contains("/containers/"));
        if own || src.contains("/sandboxes/") || src.contains("/overlay-containers/") {
            continue; // /etc/hosts, /etc/resolv.conf and the like, made for every pod
        }
        if src.ends_with("/docker.sock") || src.ends_with("/containerd.sock") || src.ends_with("/crio.sock") {
            d.note(
                Warn,
                "mounts",
                "Container được gắn socket của bộ chạy container, tức là điều khiển được mọi container và gần như có quyền root trên node.",
            );
        }
        let (what, tag) = match volume(&src) {
            Some((kind, name)) => (format!("{name} ({kind})"), "volume"),
            // A disk that is a folder of this node, as the simple providers hand them out
            None if src.contains("/pvc-") => (format!("{src} (PVC nằm trên ổ của node này)"), "volume"),
            None => (format!("{src} (thư mục của node)"), "host"),
        };
        let kind =
            if src.ends_with(".sock") || src.rsplit('/').next().is_some_and(|n| n.contains('.') && !n.starts_with("..")) { "file" } else { "dir" };
        mounts.push(Row::new([to, what, if m["readonly"] == true { "chỉ đọc" } else { "đọc và ghi" }.into()]).link(format!("{kind}:{src}")).tag(tag));
    }
    if !c.is_null() {
        d.table("mounts", "Volume và thư mục gắn vào", format!("{cri} inspect {short}"), s.st("inspect"), &["Bên trong", "Từ đâu", "Quyền"], mounts);
    }

    let mut nets = Vec::new();
    if !ip.is_empty() {
        nets.push(Row::new(["pod".to_string(), ip.clone(), if shares { "chung với node" } else { "trong mạng của cụm" }.into()]).tag("net"));
    }
    let ports: Value = serde_json::from_str(&t(&st["annotations"]["io.kubernetes.container.ports"])).unwrap_or(Value::Null);
    for p in ports.as_array().into_iter().flatten() {
        let name = t(&p["name"]);
        let at = format!("port {}/{}", p["containerPort"].as_u64().unwrap_or(0), t(&p["protocol"]).to_lowercase());
        nets.push(
            Row::new([at, String::new(), if name.is_empty() { "khai báo trong pod".into() } else { format!("khai báo trong pod, tên {name}") }])
                .tag("local"),
        );
    }
    let share = |w: &kube::Way| if w.to.len() > 1 { format!(", chia cho {} pod", w.to.len()) } else { String::new() };
    for w in &front {
        nets.push(Row::new([w.name.clone(), format!("{}:{}", w.ip, w.port), format!("Service{}", share(w))]).tag("service"));
    }
    for w in k.doors.iter().filter(|w| w.to.iter().any(|x| crate::parse::split_addr(x).is_some_and(|a| a.0 == ip))) {
        let what =
            if w.name.is_empty() { "hostPort, mở ra ngoài trên node này".into() } else { format!("NodePort của {}{}", w.name, share(w)) };
        let at = if w.ip.is_empty() { "0.0.0.0" } else { &w.ip };
        nets.push(
            Row::new([format!("port {}/{}", w.port, w.proto), format!("{at}:{}", w.port), what]).link(port_id(&w.proto, at, &w.port)).tag("public"),
        );
    }
    d.some("Kết nối đang mở bên trong", s.line("net"));
    if !nets.is_empty() {
        d.table("nets", "Mạng", "iptables-save -t nat | grep KUBE", GOT, &["Mạng hoặc port", "Địa chỉ", "Ghi chú"], nets);
    }

    if !c.is_null() {
        let mut env: Vec<(String, String)> = match conf["envs"].as_array() {
            Some(a) => a.iter().map(|e| (t(&e["key"]), t(&e["value"]))).collect(),
            None => process["env"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|e| e.as_str()?.split_once('='))
                .map(|(k, v)| (k.into(), v.into()))
                .collect(),
        };
        // Kubernetes tells every container the addresses of all Services around it. Those go last.
        let around: Vec<String> = env.iter().filter_map(|e| e.0.strip_suffix("_SERVICE_HOST").map(String::from)).collect();
        let theirs =
            |k: &str| around.iter().any(|p| k.strip_prefix(p.as_str()).is_some_and(|x| x.starts_with("_SERVICE_") || x.starts_with("_PORT")));
        let mut last: Vec<_> = Vec::new();
        env.retain(|e| {
            if theirs(&e.0) {
                last.push(e.clone());
                false
            } else {
                true
            }
        });
        last.sort();
        env.extend(last);
        let rows = env.iter().map(|(k, v)| if theirs(k) { secret_row(k, v).tag("auto") } else { secret_row(k, v) }).collect();
        d.table("env", "Biến môi trường", format!("{cri} inspect {short}"), GOT, &["Tên", "Giá trị"], rows);
    }
    if knows {
        let none = "không giới hạn";
        let caps: Vec<String> =
            process["capabilities"]["bounding"].as_array().into_iter().flatten().map(t).filter(|c| !USUAL.contains(&c.as_str())).collect();
        let more = if free {
            "toàn quyền (privileged)".to_string()
        } else if caps.is_empty() {
            "không".into()
        } else {
            caps.iter().map(|c| c.trim_start_matches("CAP_")).collect::<Vec<_>>().join(" ")
        };
        let most = cg.get("pids.max");
        let mut rows = vec![
            ("RAM", if mem > 0.0 { bytes(mem) } else { none.into() }),
            ("CPU", if cpu > 0.0 { cores(cpu) } else { none.into() }),
            ("Số tiến trình", if most.is_empty() || most == "max" { none.into() } else { most }),
        ];
        if !c.is_null() {
            rows.extend([
                ("CPU được hứa (request)", promised.map(cores).unwrap_or_else(|| "không".into())),
                ("Hệ thống file gốc", if spec["root"]["readonly"] == true { "chỉ đọc".into() } else { "ghi được".into() }),
                ("Quyền thêm (capabilities)", more),
            ]);
        }
        d.table(
            "limits",
            "Giới hạn và quyền",
            format!("{cri} inspect {short}"),
            GOT,
            &["Mục", "Giá trị"],
            rows.into_iter().map(|(a, b)| Row::new([a.to_string(), b])).collect(),
        );
    }
    let rows: Vec<Row> = labels
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(k, _)| !k.starts_with("io.kubernetes."))
        .map(|(k, v)| Row::new([k.clone(), redact::pair(k, &t(v)).0]))
        .collect();
    if !rows.is_empty() {
        d.table(
            "labels",
            "Nhãn (labels)",
            format!("{cri} inspectp {}", t(&frame["status"]["id"]).get(..13).unwrap_or("")),
            GOT,
            &["Nhãn", "Giá trị"],
            rows,
        );
    }
}

/// What every container may do that nobody has given or taken anything
const USUAL: [&str; 14] = [
    "CAP_CHOWN",
    "CAP_DAC_OVERRIDE",
    "CAP_FSETID",
    "CAP_FOWNER",
    "CAP_MKNOD",
    "CAP_NET_RAW",
    "CAP_SETGID",
    "CAP_SETUID",
    "CAP_SETFCAP",
    "CAP_SETPCAP",
    "CAP_NET_BIND_SERVICE",
    "CAP_SYS_CHROOT",
    "CAP_KILL",
    "CAP_AUDIT_WRITE",
];

fn cores(n: f64) -> String {
    let s = format!("{n:.2}");
    format!("{} nhân", s.trim_end_matches('0').trim_end_matches('.').replace('.', ","))
}

/// "2026-12-31T12:32:57.123456789Z stdout F text" is a line of a log file on the node: its time in the server's zone, then the text.
fn line(l: &str, zone: i64) -> String {
    let Some((at, rest)) = iso(l).zip(l.split_once(' ').map(|x| x.1)) else { return l.into() };
    let text = ["stdout F ", "stderr F ", "stdout P ", "stderr P "].iter().find_map(|h| rest.strip_prefix(h)).unwrap_or(match rest {
        "stdout F" | "stderr F" => "",
        r => r,
    });
    format!("{} {text}", stamp(at, zone))
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEAD: &str = "2026-12-31T12:48:20+00:00 node kubelet[2354]: E1231 12:48:20.1 2354 ";

    #[test]
    fn the_kubelet_is_put_into_plain_words() {
        for (line, ctr, want) in [
            (
                r#"pod_workers.go:1324] "Error syncing pod, skipping" err="failed to \"StartContainer\" for \"pay\" with ImagePullBackOff: \"Back-off pulling image \\\"registry.example.com/shop/pay:3.1\\\": ErrImagePull: failed to resolve reference: dial tcp: lookup registry.example.com on 10.0.0.1:53: no such host\"" pod="shop/pay-1" podUID="e1""#,
                "pay",
                "Không tải được image registry.example.com/shop/pay:3.1: không phân giải được tên miền",
            ),
            (
                r#"pod_workers.go:1324] "Error syncing pod, skipping" err="failed to \"StartContainer\" for \"api\" with CrashLoopBackOff: \"back-off 2m40s restarting failed container=api pod=api-1_shop(db)\"" pod="shop/api-1""#,
                "api",
                "Cứ chạy lên rồi chết, lần tới phải chờ 2 phút 40 giây",
            ),
            (
                r#"pod_workers.go:1324] "Error syncing pod, skipping" err="failed to \"StartContainer\" for \"web\" with CreateContainerConfigError: \"secret \\\"db\\\" not found\"" pod="shop/web-1""#,
                "web",
                "Không có Secret tên db trong namespace này",
            ),
            (
                r#"pod_workers.go:1324] "Error syncing pod, skipping" err="failed to \"StartContainer\" for \"web\" with CreateContainerConfigError: \"couldn't find key url in Secret shop/db\"" pod="shop/web-1""#,
                "web",
                "Secret shop/db không có khóa url mà pod cần",
            ),
            (
                r#"nestedpendingoperations.go:348] Operation for "{volumeName:kubernetes.io/configmap/9 podName:9 nodeName:}" failed. No retries permitted until 2026-12-31 12:50:22 +0000 UTC m=+1.2 (durationBeforeRetry 2m2s). Error: MountVolume.SetUp failed for volume "conf" (UniqueName: "kubernetes.io/configmap/9-conf") pod "web-1" (UID: "9") : configmap "web" not found"#,
                "web",
                "Không gắn được volume conf: không có ConfigMap tên web",
            ),
            (
                r#"prober.go:107] "Probe failed" probeType="Readiness" pod="shop/web-1" podUID="9" containerName="web" probeResult="failure" output="HTTP probe failed with statuscode: 503""#,
                "web",
                "Kiểm tra Readiness không đạt: trả về mã 503. Trong lúc đó Service không đưa ai tới pod này",
            ),
            (
                r#"pod_workers.go:1324] "Error syncing pod, skipping" err="failed to \"CreatePodSandbox\" for \"web-1_shop(9)\" with CreatePodSandboxError: \"Failed to create sandbox for pod \\\"web-1\\\": rpc error: code = Unknown desc = failed to setup network for sandbox \\\"aa\\\": plugin type=\\\"calico\\\" failed (add): connection refused\"" pod="shop/web-1""#,
                "",
                "Không dựng được mạng cho pod, bộ lo mạng (CNI) là calico: kết nối bị từ chối",
            ),
        ] {
            assert_eq!(told(&format!("{HEAD}{line}"), ctr).map(|x| x.1).as_deref(), Some(want));
        }
        // A neighbour's trouble, and what another line already says
        for (line, ctr) in [
            (r#"prober.go:107] "Probe failed" probeType="Liveness" pod="shop/web-1" containerName="other" output="x""#, "web"),
            (r#"kuberuntime_image.go:43] "Failed to pull image" err="no" image="x""#, "web"),
            (r#"pod_workers.go:1324] "Error syncing pod, skipping" err="failed to \"StartContainer\" for \"api\" with ErrImagePull: \"x\"""#, "web"),
        ] {
            assert_eq!(told(&format!("{HEAD}{line}"), ctr), None);
        }
    }

    #[test]
    fn broken_lines_are_not_a_problem() {
        for l in [
            "",
            "]",
            "] ",
            "x.go:1] \"",
            "x.go:1] \"a",
            "x.go:1] \"a\\",
            "x.go:1] \"a\" err=\"",
            "x.go:1] \"a\" =\"\" b",
            "a.go: ] \"é\" ü=é é=\"\\é",
        ] {
            told(l, "web");
            told(&format!("{HEAD}{l}"), "");
        }
        assert_eq!((waits("1h0m5s"), waits("x"), waits("")), ("1 giờ 5 phút".replace("5 phút", "5 giây"), "x".into(), String::new()));
        assert_eq!(line("2026-12-31T12:32:57.12Z stdout F hello", 7 * 3600), "2026-12-31T19:32:57+07:00 hello");
        assert_eq!(line("2026-12-31T12:32:57.12Z stderr F", 0), "2026-12-31T12:32:57+00:00 ");
        assert_eq!([0.02, 0.3, 1.0, 12.5].map(cores), ["0,02 nhân", "0,3 nhân", "1 nhân", "12,5 nhân"]);
    }

    #[test]
    fn volumes_are_told_apart_by_their_path() {
        let at = |x: &str| volume(&format!("/var/lib/kubelet/pods/e18b/volumes/{x}"));
        assert_eq!(at("kubernetes.io~configmap/conf"), Some(("ConfigMap", "conf".into())));
        assert_eq!(at("kubernetes.io~csi/pvc-1/mount"), Some(("ổ của cụm (PVC)", "pvc-1".into())));
        assert_eq!(at("kubernetes.io~projected/kube-api-access-9mrl7"), Some(("chìa khóa để gọi API của cụm", "kube-api-access".into())));
        assert_eq!(volume("/data/volumes/x"), None);
    }
}
