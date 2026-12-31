//! Each file in `look/` is the raw answer of the sample VM (see `samples/vm`) to one request.
//! The VM has faults on purpose, and these tests check that the reader sees them.
use xray_core::look::{plan, read, Ask, Detail, Row};
use xray_core::{GroupStatus, Severity::Crit};

macro_rules! answer {
    ($file:literal, $id:expr) => {
        read(&Ask::new($id), "xyz", include_bytes!(concat!("look/", $file, ".txt")), 5)
    };
}
fn rows<'a>(d: &'a Detail, part: &str) -> &'a [Row] {
    d.parts
        .iter()
        .find(|p| p.id == part)
        .and_then(|p| p.table.as_ref())
        .map(|t| t.rows.as_slice())
        .unwrap_or_else(|| panic!("{} has no table {part}", d.id))
}
fn body<'a>(d: &'a Detail, part: &str) -> &'a str {
    &d.parts.iter().find(|p| p.id == part).and_then(|p| p.text.as_ref()).unwrap_or_else(|| panic!("{} has no text {part}", d.id)).body
}
fn fact<'a>(d: &'a Detail, label: &str) -> &'a str {
    d.facts.iter().find(|f| f.label == label).map(|f| f.value.as_str()).unwrap_or_else(|| panic!("{} has no fact {label}: {:?}", d.id, d.facts))
}
fn link<'a>(d: &'a Detail, label: &str) -> Option<&'a str> {
    d.facts.iter().find(|f| f.label == label).and_then(|f| f.link.as_deref())
}
fn says(d: &Detail, text: &str) -> bool {
    d.notes.iter().any(|n| n.text.contains(text))
}

#[test]
fn a_folder_leads_to_its_files() {
    let d = answer!("dir", "dir:/etc/nginx");
    let all = rows(&d, "entries");
    assert_eq!(all.len(), 17);
    let conf = all.iter().find(|r| r.cells[0] == "nginx.conf").unwrap();
    assert_eq!((conf.link.as_deref(), conf.tag.as_str()), (Some("file:/etc/nginx/nginx.conf"), "conf"));
    assert!(conf.weight > 100.0 && conf.at.is_some());
    assert_eq!(all.iter().find(|r| r.cells[0] == "conf.d").unwrap().link.as_deref(), Some("dir:/etc/nginx/conf.d"));
    assert_eq!((link(&d, "Nằm trên"), link(&d, "Gắn ở")), (Some("disk:vda"), Some("mnt:/")));
}

#[test]
fn a_file_shows_its_text_but_not_its_secrets() {
    let d = answer!("env", "file:/etc/shop/worker.env");
    assert!(body(&d, "body").contains("LOG_LEVEL=info") && body(&d, "body").contains("SMTP_PASSWORD=***"));
    assert_eq!(d.parts[0].text.as_ref().unwrap().masked, 2);
    assert_eq!((fact(&d, "Quyền"), fact(&d, "Dung lượng")), ("rw-r----- (640)", "106 byte"));
    // Only when asked in so many words
    let open = read(&Ask { raw: true, ..Ask::new("file:/etc/shop/worker.env") }, "xyz", include_bytes!("look/env.txt"), 5);
    assert!(!body(&open, "body").contains("***"));
}

#[test]
fn a_file_that_may_not_be_read_still_has_metadata() {
    let d = answer!("denied", "file:/etc/shadow");
    assert!(d.found);
    assert_eq!(d.parts.iter().find(|p| p.id == "body").unwrap().status, GroupStatus::Denied);
    assert_eq!(fact(&d, "Quyền"), "rw-r----- (640)");
}

#[test]
fn a_log_opens_at_its_end_and_says_who_writes_it() {
    let d = answer!("log", "file:/var/log/nginx/shop.error.log");
    let t = d.parts[0].text.as_ref().unwrap();
    assert_eq!((t.lang.as_str(), t.page, t.pages), ("log", 2, 4));
    assert!(t.body.trim_end().ends_with(r#"host: "shop.example""#));
    assert!(d.facts.iter().any(|f| f.label == "Đang được mở bởi" && f.link.as_deref() == Some("pid:503")));
}

#[test]
fn words_are_found_across_files() {
    let d = answer!("grep", "grep:/etc:6379");
    assert_eq!(d.id, "grep:/etc\n6379");
    let hit = rows(&d, "hits").iter().find(|r| r.cells[2] == "port 6379").unwrap();
    assert_eq!((hit.link.as_deref(), hit.cells[1].as_str()), (Some("file:/etc/redis/redis.conf"), "139"));
}

#[test]
fn a_failed_service_says_why() {
    let d = answer!("failed", "svc:backup-nightly.service");
    assert!(d.notes[0].severity == Crit && d.notes[0].text.contains("hết chỗ trên ổ đĩa"), "{:?}", d.notes);
    assert!(body(&d, "log").contains("can khoang 48 GB") && body(&d, "unit").contains("ExecStart=/usr/local/bin/backup-nightly"));
    assert_eq!(link(&d, "File unit"), Some("file:/etc/systemd/system/backup-nightly.service"));
    // Tue 2026-12-29 15:36:12 +07
    assert_eq!(d.facts.iter().find(|f| f.label == "Dừng từ").unwrap().at, Some(1798533372));
}

#[test]
fn a_log_this_account_may_not_see_is_not_an_empty_log() {
    let hint = "Hint: You are currently not seeing messages from other users and the system.\n      Users in groups 'adm', 'systemd-journal' can see all messages.\n      Pass -q to turn off this notice.\n";
    let log = |body: &str| {
        let raw = format!("\n@@xyz who\n1001\n1798536873 +0700\n7\n\n@@xyz end who 0\n\n@@xyz show\nId=a.service\nLoadState=loaded\nActiveState=active\n\n@@xyz end show 0\n\n@@xyz log\n{hint}{body}\n\n@@xyz end log 0\n");
        let d = read(&Ask::new("svc:a.service"), "xyz", raw.as_bytes(), 5);
        let p = d.parts.into_iter().find(|p| p.id == "log").unwrap();
        (p.status, p.text.unwrap().body)
    };
    assert_eq!(log("-- No entries --"), (GroupStatus::Denied, String::new()));
    assert_eq!(log("2026-12-29T15:33:45+07:00 h a[1]: hello"), (GroupStatus::Partial, "2026-12-29T15:33:45+07:00 h a[1]: hello".into()));
}

#[test]
fn a_full_partition_finds_the_removed_file() {
    let d = answer!("mnt", "mnt:/data");
    assert!(d.notes[0].severity == Crit && says(&d, "3.1 GB đang bị giữ bởi file đã xóa"), "{:?}", d.notes);
    let held = rows(&d, "deleted");
    // Five processes share one open file: it takes up its space once.
    assert_eq!((held.len(), held[0].cells[0].as_str()), (1, "/data/logs/worker-trace.log"));
    assert_eq!(link(&d, "Nằm trên ổ"), Some("disk:vdb"));
}

#[test]
fn a_partition_that_can_only_be_read_is_never_too_full() {
    let d = read(&Ask::new("mnt:/data"), "xyz", include_str!("look/mnt.txt").replace(" /data rw,", " /data ro,").as_bytes(), 5);
    assert!(says(&d, "chế độ chỉ đọc") && d.notes.iter().all(|n| n.severity != Crit), "{:?}", d.notes);
}

#[test]
fn whoever_may_use_sudo_is_named() {
    let look = |sudoers: &str| {
        let users = "root:x:0:0:root:/root:/bin/bash\nan:x:1000:1000::/home/an:/bin/bash\nbinh:x:1001:1001::/home/binh:/bin/bash\nchi:x:1002:27::/home/chi:/bin/sh\nwww:x:33:33::/var/www:/usr/sbin/nologin";
        let raw = format!("\n@@xyz who\n1000\n1798536873 +0700\n7\n\n@@xyz end who 0\n\n@@xyz users\n{users}\n\n@@xyz end users 0\n\n@@xyz groups\nroot:x:0:\nsudo:x:27:\nadmin:x:115:\ndocker:x:998:binh\nan:x:1000:\n\n@@xyz end groups 0\n\n@@xyz sudoers\n{sudoers}\n\n@@xyz end sudoers 0\n");
        read(&Ask::new("os"), "xyz", raw.as_bytes(), 5)
    };
    let table = |d: &Detail, id: &str| rows(d, id).iter().map(|r| format!("{} [{}]", r.cells.join("|"), r.tag)).collect::<Vec<_>>();
    let d = look("/etc/sudoers:root ALL=(ALL:ALL) ALL\n/etc/sudoers:%admin ALL=(ALL) ALL\n/etc/sudoers:%quantri ALL=(ALL) ALL\n/etc/sudoers:%sudo ALL=(ALL:ALL) ALL\n/etc/sudoers.d/an:an ALL=(ALL) NOPASSWD: ALL\n/etc/sudoers.d/web:binh ALL=(root) /usr/bin/systemctl restart nginx");
    assert_eq!(
        table(&d, "sudoers"),
        [
            "nhóm sudo (chi)|mọi lệnh|có|/etc/sudoers [on]",
            "an|mọi lệnh|không hỏi|/etc/sudoers.d/an [on]",
            "binh|/usr/bin/systemctl restart nginx|có|/etc/sudoers.d/web [on]",
            "nhóm admin (chưa có ai)|mọi lệnh|có|/etc/sudoers []",
            "nhóm quantri (server không có nhóm này)|mọi lệnh|có|/etc/sudoers []",
        ]
    );
    let users: Vec<String> = rows(&d, "users").iter().map(|r| format!("{} {}", r.cells[0], r.cells[2])).collect();
    assert_eq!(users, ["root ", "an sudo", "binh docker", "chi sudo"]);
    let part = |d: &Detail| d.parts.iter().find(|p| p.id == "sudoers").map(|p| p.status);
    assert_eq!(
        (part(&d), part(&look("?/etc/sudoers")), part(&look("?/etc/sudoers\n/etc/sudoers.d/a:an ALL=ALL"))),
        (Some(GroupStatus::Ok), Some(GroupStatus::Denied), Some(GroupStatus::Partial))
    );
    // Everybody is root here, but on openSUSE only whoever knows root's password is.
    assert!(says(&look("/etc/sudoers.d/x:ALL ALL=(ALL) NOPASSWD: ALL"), "Tài khoản nào cũng làm được mọi việc bằng quyền root"));
    let suse = look("/usr/etc/sudoers:Defaults targetpw\n/usr/etc/sudoers:ALL ALL=(ALL) ALL\n/etc/sudoers.d/an:an ALL=(ALL) ALL");
    assert!(suse.notes.iter().all(|n| n.severity != Crit));
    assert_eq!(table(&suse, "sudoers"), ["mọi tài khoản|mọi lệnh|của root|/usr/etc/sudoers []", "an|mọi lệnh|của root|/etc/sudoers.d/an []"]);
    let ldap =
        look("/etc/sudoers:%domain\\ admins ALL=(ALL) ALL\n\n@@xyz end sudoers 0\n\n@@xyz nss\ngroup: files sss\n\n@@xyz end nss 0\n\n@@xyz x");
    assert_eq!(table(&ldap, "sudoers"), ["nhóm domain admins (thành viên nằm ở LDAP hay AD)|mọi lệnh|có|/etc/sudoers [on]"]);
}

#[test]
fn docker_says_how_much_space_it_takes() {
    let look = |ctr: &str| {
        let raw = include_str!("look/mnt.txt").replace(" /data\n", " /\n").replace(" /data ", " / ") + &format!("\n@@xyz ctr\n{ctr}\n");
        read(&Ask::new("mnt:/"), "xyz", raw.as_bytes(), 5)
    };
    let d = look("@docker\nTYPE            TOTAL     ACTIVE    SIZE      RECLAIMABLE\nImages          34        19        25.01GB   11.65GB (46%)\nContainers      19        19        281.7MB   0B (0%)\nLocal Volumes   47        1         5.761kB   5.761kB (100%)\nBuild Cache     14        0         30.82MB   20.48kB\n@@xyz end ctr 0");
    let got: Vec<String> = rows(&d, "docker").iter().map(|r| r.cells.join("|")).collect();
    assert_eq!(
        got,
        [
            "Image|23.3 GB|10.8 GB|34, đang dùng 19",
            "Container, phần ghi thêm|269 MB||19, đang dùng 19",
            "Volume|5.6 KB|5.6 KB|47, đang dùng 1",
            "Cache lúc build|29.4 MB|20.0 KB|14, đang dùng 0"
        ]
    );
    assert!(says(&d, "10.8 GB là image và cache mà không container nào dùng. docker image prune -a và docker builder prune"), "{:?}", d.notes);
    let part = |d: &Detail| d.parts.iter().find(|p| p.id == "docker").map(|p| p.status);
    assert_eq!(part(&look("@docker\npermission denied while trying to connect to the docker API\n@@xyz end ctr 1")), Some(GroupStatus::Denied));
    assert_eq!(part(&look("@podman\n@@xyz end ctr 127")), None);
}

#[test]
fn a_port_knows_its_program_callers_and_firewall_rules() {
    let d = answer!("port", "port:tcp:public:443");
    assert_eq!((link(&d, "Chương trình đang nghe"), link(&d, "Thuộc về")), (Some("pid:503"), Some("svc:nginx.service")));
    assert_eq!((rows(&d, "peers")[0].cells[0].as_str(), rows(&d, "peers")[0].weight), ("10.20.0.5", 9.0));
    assert!(rows(&d, "fw").iter().any(|r| r.cells[0] == "tcp dport 443 accept"));
}

#[test]
fn guessing_passwords_stands_out() {
    let d = answer!("peer", "peer:10.20.0.99");
    assert!(says(&d, "Giống đang dò mật khẩu"), "{:?}", d.notes);
    assert_eq!(link(&d, "Đi qua card"), Some("nic:eth0"));
}

#[test]
fn a_process_has_family_files_and_sockets() {
    let d = answer!("pid", "pid:503");
    assert_eq!(rows(&d, "tree").iter().map(|r| r.tag.as_str()).collect::<Vec<_>>(), ["cha", "đang xem", "con", "con", "con", "con"]);
    assert!(rows(&d, "fds").iter().any(|r| r.link.as_deref() == Some("file:/var/log/nginx/shop.error.log")));
    assert!(rows(&d, "net").iter().any(|r| r.link.as_deref() == Some("port:tcp:public:443")));
    assert!(rows(&d, "libs").iter().all(|r| r.tag != "deleted"), "shared memory is not a removed library");
}

#[test]
fn a_container_opens_like_a_small_machine() {
    let d = answer!("ctr", "ctr:shop-api");
    assert!(rows(&d, "procs").len() >= 3);
    assert!(d.facts.iter().any(|f| f.link.as_deref().is_some_and(|l| l.starts_with("dir:/proc/") && l.ends_with("/root"))), "{:?}", d.facts);
    assert!(rows(&d, "mounts").iter().any(|r| r.link.as_deref().is_some_and(|l| l.starts_with("dir:/var/lib/docker/volumes/api_uploads"))));
    // Docker writes UTC; the reader sees the server's own time, like in every other log.
    assert!(body(&d, "log").lines().next().unwrap().contains("+07:00 "), "{:?}", body(&d, "log").lines().next());
    let all = serde_json::to_string(&d).unwrap();
    assert!(all.contains("***") || !all.to_lowercase().contains("password"), "environment values must be masked");
}

#[test]
fn the_tool_is_not_on_its_own_cpu_list() {
    let d = answer!("cpu", "cpu");
    let raw = include_str!("look/cpu.txt");
    let me = raw.split("@@xyz who\n").nth(1).unwrap().lines().nth(2).unwrap();
    assert!(raw.lines().any(|l| l.split_whitespace().next() == Some(me) && l.contains(" ps -e ")));
    assert!(rows(&d, "procs").iter().all(|r| !r.cells[0].starts_with("ps -e") && !r.cells[0].starts_with("timeout ")));
    assert!(rows(&d, "procs")[0].cells[0].contains("worker.py") && rows(&d, "cores").len() == 4);
}

#[test]
fn the_network_view_reads_routes_and_neighbours() {
    let d = answer!("net", "net");
    assert_eq!(link(&d, "Cổng ra ngoài"), Some("peer:10.20.0.1"));
    assert!(rows(&d, "routes").len() == 4 && rows(&d, "neigh").iter().any(|r| r.cells[0] == "10.20.0.99"));
}

#[test]
fn an_answer_cut_anywhere_never_panics() {
    let raw = include_bytes!("look/failed.txt");
    for cut in (0..raw.len()).step_by(997) {
        read(&Ask::new("svc:backup-nightly.service"), "xyz", &raw[..cut], 5);
    }
    for id in [
        "dir:/x",
        "file:/x",
        "pid:1",
        "ctr:a",
        "ctr:a/b/c",
        "port:tcp:public:1",
        "net",
        "cpu",
        "mem",
        "os",
        "disk:sda",
        "nic:eth0",
        "peer:10.0.0.1",
        "mnt:/",
        "size:/x",
        "big:/x",
        "grep:/x\ny",
    ] {
        read(&Ask::new(id), "xyz", b"", 5);
        read(&Ask::new(id), "xyz", b"\n@@xyz who\n", 5);
    }
}

#[test]
fn file_contents_cannot_pretend_to_be_a_section() {
    let mut raw = include_bytes!("look/env.txt").to_vec();
    raw.extend_from_slice(b"\n@@other stat\nregular file|777|-rwxrwxrwx|evil\n\n@@other end stat 0\n");
    assert_eq!(fact(&read(&Ask::new("file:/etc/shop/worker.env"), "xyz", &raw, 5), "Quyền"), "rw-r----- (640)");
}

/// Alpine and small images have no ss. What gets clicked there is answered from the kernel's own tables.
#[test]
fn every_view_finds_its_sockets_without_ss() {
    let sock = "@tcp\ntcp 0A 00000000:00000002 00000000:1F90 00000000:0000 users:((\"api\",pid=63,fd=3))\n\
        tcp 01 00000000:00000000 16004D0A:1F90 01004D0A:8922 users:((\"api\",pid=63,fd=4))\n\
        tcp 06 00000000:00000000 16004D0A:1F90 01004D0A:8923 \n@udp\ntotal 0A 1\ntotal 01 1\ntotal 06 1";
    let look = |id: &str| {
        let more = [("sock", sock), ("sys", "mtu=1500\noperstate=up"), ("addr", "2: eth0    inet 10.77.0.22/24 scope global eth0")];
        read(&Ask::new(id), "xyz", &made(&more), 5)
    };
    let d = look("port:tcp:public:8080");
    let shown = ["Chương trình đang nghe", "Địa chỉ", "Đang nối", "Hàng chờ kết nối mới"].map(|x| fact(&d, x));
    assert_eq!(shown, ["api (63)", "0.0.0.0:8080", "1 kết nối", "2 đang chờ"]);
    // Two connections, one of them open. How fast they are and how much went through is not in those tables.
    assert_eq!(rows(&d, "peers")[0].cells, ["10.77.0.1", "2", "1", "", "", "", ""]);
    let d = look("peer:10.77.0.1");
    assert_eq!(fact(&d, "Đang nối"), "1 kết nối");
    assert!(!d.facts.iter().any(|f| f.label.starts_with("Đã trao đổi")));
    assert_eq!(rows(&look("nic:eth0"), "peers")[0].cells, ["10.77.0.1", "1", "vào 8080"]);
    assert_eq!(rows(&look("net"), "states").len(), 3);
    // Neither ss nor those tables: that is not the same as nobody being connected.
    let d = read(&Ask::new("peer:10.77.0.1"), "xyz", &made(&[]), 5);
    assert_eq!(fact(&d, "Đang nối"), "chưa đọc được");
}

const DEAD: &str = "nfs4 nas01:/exports/kho 10.0.0.5 /mnt/kho";
/// An answer of a few sections
fn made(sections: &[(&str, &str)]) -> Vec<u8> {
    let all = [("who", "0\n1000 +0000\n9")].iter().chain(sections).map(|(n, body)| format!("\n@@xyz {n}\n{body}\n\n@@xyz end {n} 0\n"));
    all.collect::<String>().into_bytes()
}

#[test]
fn nobody_goes_where_a_share_gives_no_answer() {
    let ps = "9 77 D root nfs_wait_bit_killable stat -f -c xray -- /mnt/kho\n1 501 D an rpc_wait_bit_killable tar cf /tmp/a.tar /mnt/kho\n1 502 D root rpc_wait_bit_killable stat -f -c xray -- /mnt/kho";
    let raw = made(&[("hung", DEAD), ("why", ""), ("ps", ps)]);
    for id in ["mnt:/mnt/kho", "dir:/mnt/kho/anh", "file:/mnt/kho/a.txt", "size:/mnt/kho", "big:/mnt/kho", "grep:/mnt/kho\nx"] {
        let d = read(&Ask::new(id), "xyz", &raw, 5);
        assert!(d.found && d.notes[0].severity == Crit, "{id}");
        assert!(says(&d, "Ổ mạng /mnt/kho không trả lời (máy nas01, 10.0.0.5)") && says(&d, "umount -f -l /mnt/kho "), "{id}: {:?}", d.notes);
        assert_eq!((fact(&d, "Thiết bị"), link(&d, "Gắn ở")), ("nas01:/exports/kho", Some("mnt:/mnt/kho")));
        // Who is stuck there, without what this very visit asked. A question of an earlier one is named as such.
        assert_eq!(rows(&d, "stuck").iter().map(|r| r.link.as_deref().unwrap()).collect::<Vec<_>>(), ["pid:501", "pid:502"], "{id}");
        assert!(says(&d, "1 tiến trình stat -f -c xray là câu app đã hỏi"), "{:?}", d.notes);
    }
    // It does answer, but with an error
    let why = "stat: cannot read file system information for '/mnt/kho': Stale file handle";
    let d = read(&Ask::new("dir:/mnt/kho"), "xyz", &made(&[("hung", DEAD), ("why", why), ("ps", "")]), 5);
    assert!(says(&d, "báo lỗi (máy nas01, 10.0.0.5): Stale file handle.") && !says(&d, "bị treo"), "{:?}", d.notes);
    assert_eq!(body(&d, "why").trim(), why);
    // Inside a container, where its path on the server says nothing to a person
    let boxed = made(&[("hung", "fuse.sshfs an@nas:/a\\040b - /proc/42/root/srv/ảnh"), ("why", ""), ("ps", "")]);
    let d = read(&Ask::new("dir:/proc/42/root/srv/ảnh"), "xyz", &boxed, 5);
    assert!(says(&d, "Ổ mạng /srv/ảnh không trả lời (máy nas)") && !says(&d, "umount"), "{:?}", d.notes);
    assert_eq!((fact(&d, "Thiết bị"), link(&d, "Gắn trong container ở")), ("an@nas:/a b", None));
}

#[test]
fn a_dead_share_further_down_is_named_and_not_walked_into() {
    for (id, part) in [("size:/mnt", "sizes"), ("big:/mnt", "big"), ("grep:/mnt\nx", "hits")] {
        let d = read(&Ask::new(id), "xyz", &made(&[("dead", DEAD)]), 5);
        assert!(says(&d, "Bên trong có ổ mạng không trả lời: /mnt/kho."), "{id}: {:?}", d.notes);
        assert_eq!(d.parts.iter().find(|p| p.id == part).unwrap().status, GroupStatus::Timeout, "{id}");
    }
    // The folder right above still lists everything else, and says what it could not look at.
    let raw = include_str!("look/dir.txt").replace(
        "\n@@xyz list\n",
        &format!(
            "\n@@xyz dead\n{DEAD}\n\n@@xyz end dead 0\n\n@@xyz list\nfind: './cu': Stale file handle\nfind: './mat': No such file or directory\n"
        ),
    );
    let d = read(&Ask::new("dir:/mnt"), "xyz", raw.as_bytes(), 5);
    let all = rows(&d, "entries");
    assert_eq!((all[0].cells[0].as_str(), all[0].link.as_deref(), all[0].severity), ("kho", Some("mnt:/mnt/kho"), Crit));
    assert_eq!((all[1].cells[0].as_str(), all[1].link.as_deref(), all.len()), ("cu", Some("dir:/mnt/cu"), 17 + 2));
    assert!(
        says(&d, "Ổ mạng /mnt/kho không trả lời, nên ở đây chỉ có tên của nó.") && says(&d, "Không đọc được cu: Stale file handle."),
        "{:?}",
        d.notes
    );
    // Elsewhere nothing changes.
    let d = read(&Ask::new("dir:/etc/nginx"), "xyz", raw.as_bytes(), 5);
    assert!(!says(&d, "Ổ mạng"), "{:?}", d.notes);
}

#[test]
fn a_link_nobody_followed_is_not_called_broken() {
    let list = "symbolic link|-|777|root|root|12|900|1|mtab\nsymbolic link|?|777|root|root|12|900|1|kho";
    let d = read(&Ask::new("dir:/etc"), "xyz", &made(&[("self", "directory|755|drwxr-xr-x|root|root|900|2|1"), ("list", list)]), 5);
    assert_eq!(rows(&d, "entries").iter().map(|r| r.tag.as_str()).collect::<Vec<_>>(), ["link", "link"]);
}

/// The recorded answer with more lines at the end of one section.
fn with(raw: &str, section: &str, more: &str) -> Vec<u8> {
    let end = format!("\n@@xyz end {section} 0");
    assert_eq!(raw.matches(&end).count(), 1);
    raw.replace(&end, &format!("\n{more}\n{end}")).into_bytes()
}

#[test]
fn a_crowd_is_counted_by_the_server() {
    let few = answer!("port", "port:tcp:public:443");
    let sums = "total ESTAB 30000\ntotal SYN-RECV 900\ntotal LISTEN 1";
    let d = read(&Ask::new("port:tcp:public:443"), "xyz", &with(include_str!("look/port.txt"), "conns", sums), 5);
    assert_eq!(fact(&d, "Đang nối"), "30000 kết nối");
    assert!(says(&d, "Có tới 30901 kết nối") && says(&d, "900 kết nối bắt tay dở dang"), "{:?}", d.notes);
    assert_eq!(rows(&d, "states")[0].cells[1], "30000");
    assert_eq!(rows(&d, "peers").len(), rows(&few, "peers").len());
    // Everything has arrived: counted here, where it is known which address each of them uses.
    let d = read(&Ask::new("port:tcp:public:443"), "xyz", &with(include_str!("look/port.txt"), "conns", "total ESTAB 2"), 5);
    assert_eq!((fact(&d, "Đang nối"), d.notes.len()), (fact(&few, "Đang nối"), few.notes.len()));

    let d = read(&Ask::new("peer:10.20.0.99"), "xyz", &with(include_str!("look/peer.txt"), "conns", "total SYN-SENT 7000"), 5);
    assert!(says(&d, "đang gọi sang máy này 7000 lần"), "{:?}", d.notes);

    let raw = include_str!("look/pid.txt").replace("\n@@xyz threads\n", "\n@@xyz fds\n1000\n\n@@xyz end fds 0\n\n@@xyz threads\n");
    let d = read(&Ask::new("pid:503"), "xyz", raw.as_bytes(), 5);
    assert!(says(&d, "Chạm trần") && says(&d, "Có tới 1000 file đang mở"), "{:?} {:?}", d.notes, d.facts);
}

/// What a line of shell would change on the server, if anything.
fn harm(l: &str) -> Option<&'static str> {
    const WORDS: [&str; 15] =
        ["rm", "mv", "cp", "tee", "kill", "chmod", "chown", "touch", "mkdir", "mktemp", "ln", "truncate", "reboot", "mount", "umount"];
    const PHRASES: [&str; 7] = ["systemctl restart", "systemctl stop", "docker rm", "docker stop", "docker exec", " -delete", "sed -i"];
    const BEFORE: [&str; 8] = ["$T", "$L", "$ASK", "$LIM", "do", "then", "else", "!"];
    let first = |c: &str| c.split_whitespace().find(|w| !BEFORE.contains(w) && w.parse::<u32>().is_err()).unwrap_or("").to_string();
    if let Some(w) = WORDS.into_iter().find(|w| l.split(['|', ';', '&', '(', ')', '`', '{']).any(|c| first(c) == *w)) {
        return Some(w);
    }
    if let Some(p) = PHRASES.into_iter().find(|p| l.contains(p)) {
        return Some(p);
    }
    // Output goes nowhere but back over SSH, or to /dev/null.
    l.match_indices('>')
        .any(|(i, _)| {
            let to = l[i + 1..].trim_start_matches(['>', ' ']);
            let quoted = l[..i].matches('\'').count() % 2 == 1 || l[..i].matches('"').count() % 2 == 1;
            !quoted && !to.starts_with("/dev/null") && !to.starts_with('&')
        })
        .then_some(">")
}

#[test]
fn scripts_only_read() {
    for bad in [
        "$T rm -f /a",
        "$ASK umount /a",
        "$LIM 3 touch /a",
        "echo x > /etc/a",
        "has a && kill 1",
        "if a; then mv b c; fi",
        "echo 1 >>/a",
        "x=$(mktemp)",
    ] {
        assert!(harm(bad).is_some(), "the check itself misses: {bad}");
    }
    let ids = [
        "dir:/a",
        "size:/a",
        "big:/a",
        "file:/a",
        "grep:/a\nb",
        "mnt:/a",
        "pid:1",
        "svc:a",
        "ctr:a",
        "port:tcp:public:1",
        "nic:a",
        "net",
        "peer:10.0.0.1",
        "disk:sda",
        "cpu",
        "mem",
        "os",
        "kube",
        "cmp:os",
        "tree:/a",
    ];
    let looks = ids.map(|id| (id, String::from_utf8(plan(&Ask::new(id), "xyz").unwrap()).unwrap()));
    // Handing a file over reads as well, a whole folder included.
    let take = String::from_utf8(xray_core::carry::take("/a", "xyz", false).unwrap()).unwrap();
    for (id, s) in looks.iter().map(|(a, b)| (*a, b.as_str())).chain([("scan", xray_core::SCAN_SCRIPT.as_str()), ("take", take.as_str())]) {
        for l in s.lines().filter(|l| !l.trim_start().starts_with('#')) {
            assert_eq!(harm(l), None, "{id}: {l}");
        }
    }
}

fn status(d: &Detail, part: &str) -> GroupStatus {
    d.parts.iter().find(|p| p.id == part).unwrap_or_else(|| panic!("no {part}")).status
}

/// Sources checked out on Windows had CRLF in some of the scripts, and a server answered half of a question or nothing at all.
#[test]
fn no_script_carries_a_windows_line_end() {
    for id in [
        "dir:/a",
        "size:/a",
        "big:/a",
        "file:/a",
        "grep:/a:b",
        "mnt:/a",
        "pid:1",
        "svc:a",
        "ctr:a",
        "port:tcp:public:1",
        "nic:a",
        "net",
        "peer:10.0.0.1",
        "disk:sda",
        "cmp:os",
        "tree:/a",
        "cpu",
        "mem",
        "os",
    ] {
        assert!(!plan(&Ask::new(id), "xyz").unwrap().contains(&b'\r'), "{id}");
    }
    assert!(!xray_core::SCAN_SCRIPT.contains('\r'));
}

/// What a shell that got CRLF says: numbers with a CR behind them are still numbers.
#[test]
fn an_answer_with_windows_line_ends_is_read() {
    let raw = include_str!("look/cpu.txt").replace("\n@@xyz end ps 0\n", "\n@@xyz end ps 0\r\n");
    assert!(raw.contains('\r'));
    let d = read(&Ask::new("cpu"), "xyz", raw.as_bytes(), 5);
    assert_eq!(status(&d, "procs"), GroupStatus::Ok);
}

#[test]
fn an_answer_that_stops_half_way_says_why() {
    use xray_core::look::{cut, whole};
    let raw = include_str!("look/cpu.txt");
    let half = &raw[..raw.find("\n@@xyz lscpu").unwrap()];
    // Its time was up: what was not reached is "too slow", and what arrived is shown.
    let d = read(&Ask::new("cpu"), "xyz", format!("{half}{}", cut("xyz")).as_bytes(), 5);
    assert_eq!((status(&d, "cores"), status(&d, "procs")), (GroupStatus::Ok, GroupStatus::Timeout));
    assert!(d.notes.iter().any(|n| n.text.contains("chưa đọc hết")), "{:?}", d.notes);
    // The shell gave up: no numbers are made out of nothing, and its own words are shown.
    let mut d = read(&Ask::new("cpu"), "xyz", b"\n@@xyz who\n0\n1798600000 +0700\n12\n\n@@xyz end who 0\n", 5);
    d.stumbled("\nsh: 134: Syntax error: end of file unexpected (expecting \"}\")\n");
    assert_eq!(status(&d, "procs"), GroupStatus::Failed);
    assert!(d.facts.is_empty(), "{:?}", d.facts);
    assert!(d.notes[0].text.contains("Syntax error: end of file unexpected"), "{:?}", d.notes);
    assert!(
        whole(b"abc\n@@xyz done\n\n@@xyz end done 0\n", "xyz") && !whole(b"abc\n@@xyz done\n\n@@xyz end done 2\n", "xyz") && !whole(b"abc", "xyz")
    );
}

/// Row by row, "first | second | ... [tag]"
fn lines(d: &Detail, part: &str) -> Vec<String> {
    rows(d, part).iter().map(|r| format!("{} [{}]", r.cells.join(" | "), r.tag)).collect()
}

#[test]
fn a_cluster_says_what_is_wrong_and_why() {
    let d = answer!("kube", "kube");
    assert_eq!((fact(&d, "Phiên bản"), fact(&d, "Cụm có")), ("v1.34.0", "2 node, 22 pod, 3 namespace"));
    assert_eq!((link(&d, "kubelet"), link(&d, "Hỏi cụm bằng")), (Some("svc:kubelet.service"), Some("file:/etc/kubernetes/admin.conf")));
    assert!(d.notes[0].severity == Crit && says(&d, "shop/api, shop/report: cứ chạy lên rồi chết"), "{:?}", d.notes);
    assert!(says(&d, "shop/train: Chưa node nào nhận: 2 node không còn đủ RAM."));
    // What needs somebody comes first, and leads to its container when that is on this node.
    let all = rows(&d, "all");
    assert_eq!(
        all.iter().take(4).map(|r| r.cells[1].as_str()).collect::<Vec<_>>(),
        ["CrashLoopBackOff", "CrashLoopBackOff", "ImagePullBackOff", "Pending"]
    );
    let at = |pod: &str| all.iter().find(|r| r.cells[0].starts_with(pod)).unwrap().link.as_deref();
    assert_eq!((at("shop/api-"), at("shop/pay-")), (Some("ctr:shop/api-7d68cdf879-7pvth/api"), Some("ctr:shop/pay-5f9f5998b6-pt2q2/")));
    assert_eq!((at("shop/web-6b69889bd8-7dpvc"), at("shop/train-")), (None, None), "on the other node, or on none");
    assert_eq!(rows(&d, "svcs")[0].cells.join(" "), "shop/pay ClusterIP 10.104.240.96 8000/TCP không có pod nào sẵn sàng");
    let ways: Vec<_> = rows(&d, "svcs").iter().filter_map(|r| r.link.as_deref()).collect();
    assert!(ways.contains(&"peer:10.104.240.96") && ways.contains(&"port:tcp:public:30080"), "{ways:?}");
    let events = lines(&d, "events");
    assert!(events.contains(&"Cứ chạy lên rồi chết, đang chờ để thử lại | shop/api-7d68cdf879-7pvth | BackOff | 289 lần []".into()), "{events:#?}");
    assert!(events.contains(&"Không tải được image, đang chờ để thử lại | shop/pay-5f9f5998b6-pt2q2 | Failed | 288 lần []".into()));
    assert!(!d.parts.iter().any(|p| p.id == "pods"), "the pods of this node are in the list of all pods already");
    // The news about a waiting pod can be old. What the pod itself says is not.
    let now = "\n@@xyz waits\nshop|train-86c7987b7b-prh98|0/2 nodes are available: 2 Insufficient cpu. preemption: 0/2 nodes are available: 2 No preemption victims found.\nshop|pay-1|\n\n@@xyz end waits 0\n";
    let d = read(&Ask::new("kube"), "xyz", format!("{}{now}", include_str!("look/kube.txt")).as_bytes(), 5);
    assert!(says(&d, "shop/train: Chưa node nào nhận: 2 node không còn đủ CPU."), "{:?}", d.notes);
}

#[test]
fn a_worker_only_knows_its_own_pods() {
    let d = answer!("kubework", "kube");
    assert!(fact(&d, "Vai trò của máy này").starts_with("worker") && says(&d, "Muốn xem toàn cụm thì mở server control plane"));
    assert_eq!((rows(&d, "pods").len(), d.parts.iter().any(|p| p.id == "all")), (5, false));
}

#[test]
fn a_pod_that_keeps_dying_shows_its_last_words() {
    let d = answer!("pod", "ctr:shop/api-7d68cdf879-7pvth/api");
    assert_eq!((fact(&d, "Namespace"), fact(&d, "Được tạo bởi")), ("shop", "Deployment api"));
    assert!(d.notes[0].severity == Crit && says(&d, "đã 16 lần, mã thoát 1"), "{:?}", d.notes);
    assert!(body(&d, "log").contains("FATAL: password authentication failed"));
    assert_eq!(rows(&d, "kubelet")[0].cells[0], "Cứ chạy lên rồi chết, lần tới phải chờ 5 phút");
    assert!(rows(&d, "env").iter().find(|r| r.cells[0] == "CACHE_PORT").is_some_and(|r| r.tag == "auto"), "Kubernetes adds these by itself");
}

#[test]
fn an_address_of_the_cluster_leads_to_its_pods() {
    let d = answer!("nodeport", "port:tcp:public:30080");
    assert!(d.found && says(&d, "Không chương trình nào nghe ở port này"));
    assert_eq!((fact(&d, "Của Service"), fact(&d, "Phía sau có")), ("shop/web", "3 pod"));
    let names =
        [("@10.244.0.42", "shop/web-6b69889bd8-fwx88/web", "web")].map(|(ip, id, label)| (ip.to_string(), (id.to_string(), label.to_string())));
    let mut known = d.clone();
    known.name_containers(&names.into_iter().collect());
    let of = |d: &Detail| {
        rows(d, "behind").iter().map(|r| format!("{} {} {}", r.cells[0], r.cells[1], r.link.as_deref().unwrap_or(""))).collect::<Vec<_>>()
    };
    assert_eq!(
        of(&known),
        [
            "10.244.0.42:8080 web ctr:shop/web-6b69889bd8-fwx88/web",
            "10.244.2.7:8080 ở máy khác peer:10.244.2.7",
            "10.244.2.8:8080 ở máy khác peer:10.244.2.8"
        ]
    );
    // Without a scan nobody can tell where they are.
    let mut bare = d.clone();
    bare.name_containers(&Default::default());
    assert_eq!(of(&bare)[0], "10.244.0.42:8080  peer:10.244.0.42");

    let d = answer!("clusterip", "peer:10.102.36.87");
    assert_eq!((fact(&d, "Service"), fact(&d, "Port"), rows(&d, "behind").len()), ("shop/cache", "6379/tcp", 1));
    let d = answer!("emptyip", "peer:10.104.240.96");
    assert!(d.notes[0].severity == Crit && says(&d, "không có pod nào sẵn sàng ở phía sau") && rows(&d, "behind").is_empty());
}

#[test]
fn a_node_says_what_every_node_should_have() {
    let d = answer!("cmpkube", "cmp:kube");
    let sys = lines(&d, "sys");
    for x in ["Bản kubelet | v1.34.0 []", "Vai trò | control plane []", "Nhận pod mới | có []", "Dải địa chỉ của pod | 10.244.0.0/24 [own]"]
    {
        assert!(sys.iter().any(|l| l == x), "{x}: {sys:#?}");
    }
    let set = lines(&d, "kubelet");
    for x in [
        "authentication.anonymous.enabled | false []",
        "clusterDNS | 10.96.0.10 []",
        "evictionHard.nodefs.available | 0% []",
        "--config | /var/lib/kubelet/config.yaml []",
    ] {
        assert!(set.iter().any(|l| l == x), "{x}: {set:#?}");
    }
    assert!(lines(&d, "node").contains(&"kubernetes.io/hostname | xk-node [own]".into()));
    // Where the scheduler puts a pod is chance. What a DaemonSet or a file on the node starts is not.
    let load = lines(&d, "load");
    let tag = |pod: &str| {
        load.iter().find(|l| l.starts_with(&format!("{pod} |"))).unwrap_or_else(|| panic!("{pod}: {load:#?}")).rsplit(' ').next().unwrap().to_string()
    };
    assert_eq!(
        ["kube-system/kube-proxy", "kube-system/etcd", "kube-system/coredns", "shop/web", "shop/web/log-tail", "shop/pay"].map(tag),
        ["[]", "[]", "[idle]", "[idle]", "[idle]", "[idle]"]
    );
    assert!(!load.iter().any(|l| l.contains("backup")), "jobs that are done do not run here any more");
    assert!(lines(&d, "images").iter().any(|l| l.starts_with("registry.k8s.io/etcd:3.6.4-0 | e4af37c8f7 |")));

    let none = read(
        &Ask::new("cmp:kube"),
        "xyz",
        b"\n@@xyz who\n0\n1798724071 +0000\n7\n\n@@xyz end who 0\n\n@@xyz here\n\n\n@@xyz end here 0\n\n@@xyz done\n\n@@xyz end done 0",
        5,
    );
    assert!(none.parts.iter().all(|p| p.status == GroupStatus::Missing) && none.notes.is_empty(), "{:?}", none.notes);
}
