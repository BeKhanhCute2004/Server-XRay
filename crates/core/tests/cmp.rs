//! What two servers are compared by, topic by topic.
use xray_core::look::{plan, read, Ask, Detail, TOPICS};
use xray_core::model::{GroupStatus, Severity};

fn made(who: &str, sections: &[(&str, &str)]) -> Vec<u8> {
    let head = format!("{who}\n1000 +0000\n9");
    let all = [("who", head.as_str())];
    all.iter().chain(sections).map(|(n, body)| format!("\n@@xyz {n}\n{body}\n\n@@xyz end {n} 0\n")).collect::<String>().into_bytes()
}
fn see(id: &str, sections: &[(&str, &str)]) -> Detail {
    read(&Ask::new(id), "xyz", &made("0", sections), 5)
}
/// The rows of a part, each as "cell | cell #tag"
fn lines(d: &Detail, part: &str) -> Vec<String> {
    let t = d.parts.iter().find(|p| p.id == part).and_then(|p| p.table.as_ref()).unwrap_or_else(|| panic!("no table {part}"));
    let line = |r: &xray_core::look::Row| format!("{}{}", r.cells.join(" | "), if r.tag.is_empty() { String::new() } else { format!(" #{}", r.tag) });
    t.rows.iter().map(line).collect()
}
fn has(d: &Detail, part: &str, line: &str) {
    assert!(lines(d, part).iter().any(|l| l == line), "{part} lacks {line:?}: {:#?}", lines(d, part));
}
fn status(d: &Detail, part: &str) -> GroupStatus {
    d.parts.iter().find(|p| p.id == part).unwrap().status
}

#[test]
fn every_topic_can_be_asked_for_and_nothing_else() {
    for (t, title) in TOPICS {
        let ok = plan(&Ask::new(&format!("cmp:{t}")), "n").is_ok();
        assert_eq!(ok, t != "tree", "{t}");
        assert!(t == "tree" || read(&Ask::new(&format!("cmp:{t}")), "n", b"", 1).title == title);
    }
    for id in ["cmp:", "cmp:x", "cmp:os;id", "tree:/", "tree://", "tree:etc", "tree:/proc", "tree:/sys/kernel"] {
        assert!(plan(&Ask::new(id), "n").is_err(), "{id}");
    }
    for id in ["tree:/etc", "tree:/proc/42/root/etc", "tree:/procurement"] {
        assert!(plan(&Ask::new(id), "n").is_ok(), "{id}");
    }
}

#[test]
fn a_system_is_told_apart_from_its_name() {
    let rel = "PRETTY_NAME=\"Ubuntu 24.04.5 LTS\"\nkernel=6.8.0-90-generic\narch=x86_64\nhost=web-01\nmachine=0123\ninit=systemd\nsystemd=systemd 255 (255.4-1ubuntu8.19)\nvirt=kvm\nzone=/usr/share/zoneinfo/Asia/Ho_Chi_Minh\noffset=+0700\nuptime=90000.12 1\nreboot=1\nselinux=\napparmor=Y\ncgroup=cgroup2fs";
    let d = see(
        "cmp:os",
        &[
            ("rel", rel),
            ("clock", "Timezone=Asia/Ho_Chi_Minh\nNTPSynchronized=no"),
            ("sync", "chrony.service loaded active running chrony, an NTP client/server"),
            ("peers", "/etc/chrony/chrony.conf:pool ntp.ubuntu.com        iburst maxsources 4\n/etc/chrony/chrony.conf:server 10.0.0.1 iburst\n/etc/systemd/timesyncd.conf:NTP=10.0.0.1 10.0.0.2"),
            ("boot", "BOOT_IMAGE=/vmlinuz-6.8.0-90-generic root=UUID=1-2 ro console=tty1 console=ttyS0 quiet"),
            ("env", "/etc/environment:http_proxy=\"http://10.0.0.3:3128\"\n/etc/environment:export DB_PASSWORD=hunter2\n/etc/default/locale:LANG=C.UTF-8\n/etc/locale.conf:LANG=\"C.UTF-8\""),
        ],
    );
    for l in [
        "Bản hệ điều hành | Ubuntu 24.04.5 LTS",
        "Trình khởi động | systemd 255 (255.4-1ubuntu8.19)",
        "Múi giờ | Asia/Ho_Chi_Minh (+0700)",
        "Đồng bộ giờ | không đồng bộ, bằng chrony",
        "Máy chủ giờ | 10.0.0.1, 10.0.0.2, ntp.ubuntu.com",
        "AppArmor | bật",
        "Tên máy | web-01 #own",
        "machine-id | 0123 #own",
        "Đã chạy | 1 ngày 1 giờ #live",
    ] {
        has(&d, "sys", l);
    }
    assert_eq!(
        lines(&d, "boot"),
        ["BOOT_IMAGE | /vmlinuz-6.8.0-90-generic #own", "root | UUID=1-2 #own", "ro | có", "console | tty1, ttyS0", "quiet | có"]
    );
    has(&d, "env", "http_proxy | http://10.0.0.3:3128");
    has(&d, "env", "DB_PASSWORD | *** #secret");
    assert_eq!(lines(&d, "env").iter().filter(|l| l.starts_with("LANG")).count(), 1);
}

#[test]
fn hardware_is_read_without_what_moves() {
    let d = see(
        "cmp:hw",
        &[
            ("cpu", "processor\t: 0\nmodel name\t: Intel(R)  Xeon(R)\nflags\t\t: fpu avx2 aes"),
            ("ram", "cpus 4\nsockets 1\nnodes 1\nMemTotal:       4015872 kB\nSwapTotal:             0 kB\nHugePages_Total:      16\nHugepagesize:       2048 kB\nefi"),
            ("dmi", "/sys/class/dmi/id/sys_vendor=VMware, Inc. \n/sys/class/dmi/id/product_name=VMware7,1 "),
            ("disks", "sda|41943040|0|[none] mq-deadline|Virtual disk    "),
            ("mounts", "/dev/sda2 / ext4 rw,relatime,errors=remount-ro,stripe=16 0 0\ntmpfs /run tmpfs rw,size=1k 0 0\nnas:/x /mnt/a\\040b nfs4 rw,addr=10.0.0.9,vers=4.2 0 0\noverlay /var/lib/docker/overlay2/x overlay rw 0 0\n/dev/loop1 /snap/core/1 squashfs ro 0 0"),
            ("df", "Filesystem Type 1024-blocks Used Available Capacity Mounted on\n/dev/sda2 ext4 20971520 1 2 3% /"),
            ("nics", "ens192|vmxnet3|10000|1500"),
        ],
    );
    for l in [
        "CPU | Intel(R) Xeon(R)",
        "Số nhân CPU | 4",
        "RAM | 3.8 GB",
        "Swap | không có",
        "Huge page giữ sẵn | 16 trang 2.0 MB",
        "Máy | VMware, Inc. VMware7,1",
        "Khởi động kiểu | UEFI",
    ] {
        has(&d, "main", l);
    }
    assert_eq!(lines(&d, "disks"), ["sda | 20.0 GB | SSD | Virtual disk | none"]);
    assert_eq!(lines(&d, "mounts"), ["/ | ext4 | 20.0 GB | errors=remount-ro,relatime,rw", "/mnt/a b | nfs4 |  | rw,vers=4.2"]);
    assert_eq!(lines(&d, "nics"), ["ens192 | vmxnet3 | 10 Gbit/s | 1500"]);
    assert_eq!(lines(&d, "flags"), ["aes", "avx2", "fpu"]);
}

#[test]
fn kernel_parameters_leave_out_counters_keys_and_what_every_card_repeats() {
    let sysctl = "fs.file-nr = 1 0 2\nfs.file-max = 9223\nkernel.random.uuid = x\nnet.ipv4.tcp_fastopen_key = 1-2-3\nnet.ipv4.tcp_rmem = 4096\t131072\t6291456\nnet.ipv4.conf.all.rp_filter = 2\nnet.ipv4.conf.default.rp_filter = 2\nnet.ipv4.conf.ens3.rp_filter = 0\nnet.ipv4.conf.ens3.forwarding = 1\nnet.ipv4.conf.default.forwarding = 1\nnet.ipv4.conf.veth12.rp_filter = 0\nnet.ipv6.conf.ens3/100.mtu = 9000\nnet.ipv6.conf.default.mtu = 1280\nvm.swappiness = 10\nkernel.empty = ";
    let d = see(
        "cmp:kernel",
        &[
            ("sysctl", sysctl),
            ("limits", "/etc/security/limits.d/90-x.conf:*  soft nofile 65536 # x"),
            ("mm", "/sys/kernel/mm/transparent_hugepage/enabled=always [madvise] never \nDefaultLimitNOFILE=524288"),
            ("mods", "xt_nat\nnf_nat"),
        ],
    );
    assert_eq!(
        lines(&d, "sysctl"),
        [
            "fs.file-max | 9223 #auto",
            "kernel.empty | ",
            "net.ipv4.conf.all.rp_filter | 2",
            "net.ipv4.conf.default.forwarding | 1",
            "net.ipv4.conf.default.rp_filter | 2",
            "net.ipv4.conf.ens3.rp_filter | 0",
            "net.ipv4.tcp_rmem | 4096 131072 6291456 #auto",
            "net.ipv6.conf.default.mtu | 1280",
            "net.ipv6.conf.ens3/100.mtu | 9000",
            "vm.swappiness | 10",
        ]
    );
    assert_eq!(lines(&d, "limits"), ["* soft nofile | 65536 | /etc/security/limits.d/90-x.conf"]);
    assert_eq!(lines(&d, "mm"), ["Trang nhớ lớn tự động (THP) | madvise", "DefaultLimitNOFILE | 524288"]);
    assert_eq!(lines(&d, "mods"), ["nf_nat", "xt_nat"]);
}

#[test]
fn packages_and_where_they_come_from() {
    let d = see(
        "cmp:pkgs",
        &[
            ("pkgs", "ii |nginx|amd64|1.24.0-2ubuntu7\nii |libc6|amd64|2.39\nii |libc6|i386|2.39\nhi |docker-ce|amd64|5:27.0\nrc |old|amd64|1\niF |broken|amd64|2\nii |tzdata|all|2026a"),
            ("snaps", "Name  Version  Rev  Tracking  Publisher  Notes\nlxd   5.21     1    5.21/stable  canonical  -"),
            ("repos", "/etc/apt/sources.list:deb [signed-by=/a arch=amd64] https://an:mk@repo.x.vn/deb stable main\n/etc/apt/sources.list.d/u.sources:Types: deb\n/etc/apt/sources.list.d/u.sources:URIs: http://archive.ubuntu.com/ubuntu/\n/etc/apt/sources.list.d/u.sources:Suites: noble noble-updates\n/etc/apt/sources.list.d/u.sources:Components: main\n/etc/apt/sources.list.d/u.sources: universe\n/etc/apt/sources.list.d/u.sources:Types: deb-src\n/etc/apt/sources.list.d/u.sources:URIs: http://x.vn\n/etc/apt/sources.list.d/u.sources:Suites: noble\n/etc/apt/sources.list.d/u.sources:Enabled: no\n/etc/yum.repos.d/r.repo:[base]\n/etc/yum.repos.d/r.repo:name=Base\n/etc/yum.repos.d/r.repo:baseurl=http://m.vn/base\n/etc/yum.repos.d/r.repo:[extra]\n/etc/yum.repos.d/r.repo:metalink=http://m.vn/extra\n/etc/yum.repos.d/r.repo:enabled=0"),
            ("hand", "52428800|0123456789abcdef|/usr/local/bin/helm"),
            ("opt", "/opt/app"),
            ("pip", "requests_oauthlib-2.0.0.dist-info"),
            ("npm", "/usr/lib/node_modules/@vue/cli/package.json   \"version\": \"5.0.8\","),
        ],
    );
    assert_eq!(
        lines(&d, "pkgs"),
        [
            "broken | 2 | cài dở dang",
            "docker-ce | 5:27.0 | giữ nguyên bản (hold)",
            "libc6 | 2.39 | ",
            "libc6:i386 | 2.39 | ",
            "nginx | 1.24.0-2ubuntu7 | ",
            "tzdata | 2026a | "
        ]
    );
    assert_eq!(lines(&d, "snaps"), ["lxd | 5.21 | 5.21/stable"]);
    let repos = lines(&d, "repos");
    assert_eq!(repos.len(), 6, "{repos:#?}");
    assert!(!repos.iter().any(|r| r.contains("an:mk")), "{repos:?}");
    for l in [
        "repo.x.vn/deb stable | main | /etc/apt/sources.list",
        "archive.ubuntu.com/ubuntu noble | main universe | /etc/apt/sources.list.d/u.sources",
        "archive.ubuntu.com/ubuntu noble-updates | main universe | /etc/apt/sources.list.d/u.sources",
        "x.vn noble |  (mã nguồn) (tắt) | /etc/apt/sources.list.d/u.sources",
        "base | http://m.vn/base | /etc/yum.repos.d/r.repo",
        "extra | http://m.vn/extra (tắt) | /etc/yum.repos.d/r.repo",
    ] {
        has(&d, "repos", l);
    }
    assert_eq!(
        lines(&d, "hand"),
        ["/usr/local/bin/helm | 50.0 MB | 0123456789", "/opt/app | thư mục | ", "Python: requests-oauthlib | 2.0.0 | ", "Node: @vue/cli | 5.0.8 | "]
    );
    // Nothing at all is not a server without packages.
    assert_eq!(status(&see("cmp:pkgs", &[("pkgs", "")]), "pkgs"), GroupStatus::Failed);
}

#[test]
fn services_say_whether_they_start_and_whether_they_run() {
    let files = "nginx.service enabled enabled\nredis.service disabled enabled\nmysql.service masked enabled\nssh.socket enabled enabled\nuser@.service static -\nold.service enabled enabled";
    let live = "nginx.service loaded active running A web server\n● redis.service loaded failed failed Redis\nssh.socket loaded active listening SSH\nuser@1000.service loaded active running User Manager\nauditd.service not-found inactive dead auditd.service\nmysql.service masked inactive dead mysql.service\napp.service loaded activating auto-restart App";
    let d = see("cmp:units", &[("files", files), ("live", live), ("over", "124|ce53f41f99000000|/etc/systemd/system/app.service")]);
    assert_eq!(
        lines(&d, "units"),
        [
            "app.service |  | cứ chạy lên rồi chết",
            "mysql.service | bị khóa (masked) | không chạy",
            "nginx.service | có | đang chạy",
            "old.service | có | không chạy",
            "redis.service | không | hỏng",
            "ssh.socket | có | đang chờ",
            "user@.service | khi có unit khác cần | không chạy #idle",
        ]
    );
    let t = d.parts[0].table.as_ref().unwrap();
    assert_eq!((t.rows[0].severity, t.rows[4].severity, t.rows[4].link.as_deref()), (Severity::Crit, Severity::Crit, Some("svc:redis.service")));
    assert_eq!(lines(&d, "over"), ["/etc/systemd/system/app.service | 124 B | ce53f41f99"]);
    let rc = " nginx |      default\n sshd  |\n--\nRunlevel: default\n nginx      [  started 01:02 (0) ]\n sshd       [  crashed  ]";
    let d = see("cmp:units", &[("rc", rc), ("over", "")]);
    assert_eq!(lines(&d, "units"), ["nginx | có (default) | đang chạy", "sshd | không | hỏng"]);
}

#[test]
fn containers_are_taken_apart_without_their_secrets() {
    let one = r#"{"name":"/web","image":"sha256:aaaabbbbccccdddd","state":"running","conf":{"Image":"nginx:1.27","User":"","Env":["PATH=/bin","DB_PASSWORD=hunter2","HOSTNAME=x","MODE=prod"],"Cmd":["nginx","-g"],"Entrypoint":null},"host":{"RestartPolicy":{"Name":"always"},"Memory":268435456,"NanoCpus":500000000,"NetworkMode":"web_default","CapAdd":null,"Privileged":false,"Binds":["/srv/web:/www:ro","data:/data:rw"],"PortBindings":{"80/tcp":[{"HostIp":"","HostPort":"8080"},{"HostIp":"127.0.0.1","HostPort":"81"}]}},"nets":{"web_default":{}}}"#;
    let pause = r#"{"name":"/k8s_POD_x","image":"","state":"running","conf":{},"host":{},"nets":{}}"#;
    let long = "a".repeat(64);
    let d = see(
        "cmp:ctrs",
        &[
            ("manager", "docker"),
            ("version", "29.1.0"),
            ("inspect", &format!("{one}\n{pause}")),
            ("images", "nginx:1.27|aaaabbbbcccc|192MB\n<none>:<none>|1|1MB"),
            ("nets", "bridge|bridge"),
            ("vols", &format!("data|local\n{long}|local")),
        ],
    );
    assert_eq!(lines(&d, "ctrs"), ["web | nginx:1.27 | đang chạy"]);
    assert_eq!(
        lines(&d, "setup"),
        [
            "web: bản image | aaaabbbbcc",
            "web: lệnh chạy | nginx -g",
            "web: khi dừng thì | always",
            "web: RAM tối đa | 256 MB",
            "web: CPU tối đa | 0.5 nhân",
            "web: kiểu mạng | web_default",
            "web: nối vào mạng | web_default",
            "web: port 80/tcp | chỉ máy này, port 81; mọi nơi, port 8080",
            "web: gắn /data | data",
            "web: gắn /www | /srv/web (chỉ đọc)",
            "web: biến DB_PASSWORD | *** #secret",
            "web: biến MODE | prod",
            "web: biến PATH | /bin",
        ]
    );
    assert_eq!(lines(&d, "images"), ["nginx:1.27 | aaaabbbbcc | 192MB"]);
    assert_eq!(lines(&d, "rest"), ["Bản docker | 29.1.0", "Mạng bridge | bridge", "Volume data | local"]);
    let d = see(
        "cmp:ctrs",
        &[("manager", "docker"), ("inspect", "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?")],
    );
    assert_eq!(status(&d, "ctrs"), GroupStatus::Failed);
}

#[test]
fn jobs_of_cron_and_systemd() {
    let cron = "/etc/crontab:17 *\t* * *\troot\tcd / && run-parts /etc/cron.hourly\n/etc/cron.d/x:@daily an /opt/don.sh --token=abc123\n/var/spool/cron/crontabs/deploy:*/5 * * * * /usr/bin/php artisan";
    let timers = "Id=apt-daily.timer\nUnitFileState=enabled\nActiveState=active\nTimersMonotonic={ OnBootUSec=15min ; next_elapse=1 }\nTimersCalendar={ OnCalendar=*-*-* 06,18:00:00 ; next_elapse=Fri }\n\nId=old.timer\nUnitFileState=disabled\nActiveState=inactive\nTimersCalendar={ OnCalendar=daily ; next_elapse=(null) }";
    let d = see("cmp:cron", &[("cron", cron), ("daily", "daily /etc/cron.daily/logrotate\ndaily /etc/cron.daily/.placeholder"), ("timers", timers)]);
    assert_eq!(
        lines(&d, "cron"),
        [
            "/etc/cron.daily/logrotate | mỗi ngày | root | /etc/cron.daily",
            "/opt/don.sh --token=*** | @daily | an | /etc/cron.d/x",
            "/usr/bin/php artisan | */5 * * * * | deploy | /var/spool/cron/crontabs/deploy",
            "cd / && run-parts /etc/cron.hourly | 17 * * * * | root | /etc/crontab",
        ]
    );
    assert_eq!(lines(&d, "timers"), ["apt-daily.timer | *-*-* 06,18:00:00; 15min sau khi bật máy | đang chờ tới giờ", "old.timer | daily | tắt"]);
    assert_eq!(status(&read(&Ask::new("cmp:cron"), "xyz", &made("1000", &[("cron", cron)]), 1), "cron"), GroupStatus::Partial);
}

#[test]
fn people_and_what_they_may_do() {
    let d = see(
        "cmp:users",
        &[
            ("users", "root:x:0:0:root:/root:/bin/bash\nwww-data:x:33:33::/var/www:/usr/sbin/nologin\nan:x:1000:1000::/home/an:/bin/bash"),
            ("groups", "root:x:0:\nsudo:x:27:an,binh\nan:x:1000:"),
            ("shadow", "root:locked\nan:set\nwww-data:empty"),
            ("sudoers", "/etc/sudoers:%sudo ALL=(ALL:ALL) ALL"),
            ("keys", "/home/an/.ssh/authorized_keys 256 SHA256:abc an@laptop (ED25519)\n/root/.ssh/authorized_keys 3072 SHA256:def no comment (RSA)"),
        ],
    );
    assert_eq!(
        lines(&d, "users"),
        [
            "root | 0 | root | /bin/bash | /root | khóa, không vào bằng mật khẩu",
            "www-data | 33 | 33 | /usr/sbin/nologin | /var/www | để trống #sys",
            "an | 1000 | an | /bin/bash | /home/an | có mật khẩu",
        ]
    );
    has(&d, "groups", "sudo | 27 | an, binh #sys");
    assert_eq!(lines(&d, "keys"), ["an: SHA256:abc | ED25519 256 | an@laptop", "root: SHA256:def | RSA 3072 | "]);
    assert_eq!(lines(&d, "sudo").len(), 1);
}

#[test]
fn sshd_is_asked_first_and_its_files_only_where_it_does_not_answer() {
    let conf = "/etc/ssh/sshd_config.d/50-cloud-init.conf:PasswordAuthentication yes\n/etc/ssh/sshd_config:PasswordAuthentication no\n/etc/ssh/sshd_config:Port 22\n/etc/ssh/sshd_config:Port 2222\n/etc/ssh/sshd_config:Match User ops\n/etc/ssh/sshd_config:  X11Forwarding no";
    let d = see(
        "cmp:ssh",
        &[("eff", "Missing privilege separation directory: /run/sshd"), ("conf", conf), ("host", "256 SHA256:xyz root@web-01 (ED25519)")],
    );
    assert_eq!(lines(&d, "sshd"), ["Match User ops: x11forwarding | no", "passwordauthentication | yes", "port | 22, 2222"]);
    assert_eq!(status(&d, "sshd"), GroupStatus::Partial);
    assert_eq!(lines(&d, "host"), ["Khóa ED25519 | SHA256:xyz #own"]);
    let eff = (0..30).map(|i| format!("name{i:02} value\n")).collect::<String>() + "acceptenv LANG\nacceptenv LC_*";
    let d = see("cmp:ssh", &[("eff", &eff), ("conf", conf)]);
    assert_eq!((status(&d, "sshd"), lines(&d, "sshd").len()), (GroupStatus::Ok, 31));
    has(&d, "sshd", "acceptenv | LANG, LC_*");
    // Neither the program nor its files: said so. Files that only root may read are another matter.
    let without = |shut: &str| {
        let raw = String::from_utf8(made("1000", &[("eff", ""), ("conf", ""), ("shut", shut)])).unwrap();
        read(&Ask::new("cmp:ssh"), "xyz", raw.replace("end eff 0", "end eff 127").as_bytes(), 5)
    };
    let d = without("");
    assert!(status(&d, "sshd") == GroupStatus::Missing && d.notes.iter().any(|n| n.text.contains("Dropbear")));
    let d = without("/etc/ssh/sshd_config");
    assert!(status(&d, "sshd") == GroupStatus::Denied && d.notes.is_empty());
}

#[test]
fn a_network_without_the_cards_that_docker_makes() {
    let d = see(
        "cmp:net",
        &[
            ("name", "web-01"),
            ("link", "1: lo: <LOOPBACK,UP> mtu 65536 qdisc noqueue state UNKNOWN mode DEFAULT\n2: ens3: <BROADCAST,UP> mtu 9000 qdisc fq state UP mode DEFAULT\n7: veth1@if6: <BROADCAST,UP> mtu 1500 state UP\n9: docker0: <BROADCAST> mtu 1500 state DOWN"),
            ("addr", "1: lo    inet 127.0.0.1/8 scope host lo\n2: ens3    inet 10.0.0.5/24 brd 10.0.0.255 scope global ens3\n2: ens3    inet6 fe80::1/64 scope link\n2: ens3    inet 10.0.0.6/24 scope global secondary ens3"),
            ("route", "default via 10.0.0.1 dev ens3 proto static\n10.0.0.0/24 dev ens3 proto kernel scope link"),
            ("dns", "nameserver 127.0.0.53\nsearch cty.vn\noptions edns0 trust-ad\nhosts:          files dns"),
            ("resolved", "Global:\nLink 2 (ens3): 10.0.0.2 10.0.0.3"),
            ("hosts", "/etc/hosts:127.0.0.1 localhost\n/etc/hosts:127.0.1.1 web-01.cty.vn web-01\n/etc/hosts:10.0.0.9\tdb db.cty.vn # chính\n/etc/hosts:::1 ip6-localhost ip6-loopback"),
            ("conf", "120|aabbccddeeff0011|/etc/netplan/01.yaml"),
        ],
    );
    assert_eq!(lines(&d, "links"), ["ens3 | 9000 | đang nối", "docker0 | 1500 | không nối"]);
    assert_eq!(lines(&d, "addr"), ["ens3 | 10.0.0.5/24, 10.0.0.6/24 #own"]);
    assert_eq!(lines(&d, "routes"), ["mọi nơi khác | 10.0.0.1 | ens3 | ", "10.0.0.0/24 | trực tiếp | ens3 | "]);
    assert_eq!(
        lines(&d, "dns"),
        [
            "Hỏi tên miền ở | 127.0.0.53",
            "Tên miền nội bộ | cty.vn",
            "Tùy chọn | edns0 trust-ad",
            "Tìm tên theo thứ tự | files dns",
            "Máy DNS thật phía sau | 10.0.0.2 10.0.0.3"
        ]
    );
    assert_eq!(lines(&d, "hosts"), ["db | 10.0.0.9", "db.cty.vn | 10.0.0.9", "web-01 | 127.0.1.1 #own", "web-01.cty.vn | 127.0.1.1 #own"]);
}

#[test]
fn firewall_rules_without_their_counters() {
    let body = |d: &Detail| d.parts[0].text.as_ref().unwrap().body.clone();
    let d = see(
        "cmp:fw",
        &[
            (
                "fw",
                "# Generated by iptables-save v1.8 on Thu\n*filter\n:INPUT DROP [12:3456]\n-A INPUT -p tcp --dport 22 -j ACCEPT\nCOMMIT\n# Completed",
            ),
            ("ufw", "Status: active"),
        ],
    );
    assert_eq!(body(&d), "*filter\n:INPUT DROP\n-A INPUT -p tcp --dport 22 -j ACCEPT\nCOMMIT");
    let d = see("cmp:fw", &[("fw", "table ip f {\n\t\ttcp dport 22 counter packets 5 bytes 300 accept\n\t\tcounter drop\n}")]);
    assert_eq!(body(&d), "table ip f {\n\t\ttcp dport 22 counter accept\n\t\tcounter drop\n}");
}

#[test]
fn every_file_below_a_folder_with_its_content_as_a_checksum() {
    let tree = "find: '/etc/x/kín': Permission denied\nd|?|755|root|root|4096|900.5|2|conf.d\0\0f|?|640|root|adm|12|900|1|conf.d/a b.conf\0\0l|?|777|root|root|3|900|1|mới\0../b\0f|?|644|root|root|99|900|1|dòng\nmới\0\0";
    let sums = "aaaaaaaaaaaaaaaaaaaa  ./conf.d/a b.conf\n\\bbbbbbbbbbbbbbbbbbbb  ./dòng\\nmới";
    let d = see("tree:/etc/x", &[("self", "directory"), ("tree", tree), ("sums", sums)]);
    assert_eq!(
        lines(&d, "tree"),
        [
            "conf.d | thư mục |  | 755 | root:root |  #d",
            "conf.d/a b.conf | file | 12 B | 640 | root:adm | aaaaaaaaaa #f",
            "dòng\nmới | file | 99 B | 644 | root:root | bbbbbbbbbb #f",
            "mới | liên kết |  | 777 | root:root | tới ../b #l",
        ]
    );
    assert_eq!((status(&d, "tree"), d.notes.len()), (GroupStatus::Partial, 1));
    let row = &d.parts[0].table.as_ref().unwrap().rows[1];
    assert_eq!((row.link.as_deref(), row.at), (Some("file:/etc/x/conf.d/a b.conf"), Some(900)));
    // BusyBox, and a folder that is not there or may not be read
    let d = see(
        "tree:/etc/x",
        &[
            ("self", "directory"),
            ("tree", "directory|-|755|root|root|1|900|2|./conf.d\nregular file|-|644|root|root|5|900|1|./conf.d/a"),
            ("sums", ""),
        ],
    );
    assert_eq!(lines(&d, "tree"), ["conf.d | thư mục |  | 755 | root:root |  #d", "conf.d/a | file | 5 B | 644 | root:root | ? #f"]);
    assert!(d.notes.iter().any(|n| n.text.starts_with("1 file chỉ so được cỡ")));
    let gone = String::from_utf8(made("0", &[("self", "stat: cannot statx '/etc/x/.': No such file or directory"), ("tree", "")]))
        .unwrap()
        .replace("end self 0", "end self 1");
    assert!(!read(&Ask::new("tree:/etc/x"), "xyz", gone.as_bytes(), 1).found);
}
