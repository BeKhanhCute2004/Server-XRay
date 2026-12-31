# RESEARCH: những gì tìm được và áp dụng vào đâu

Chỉ ghi thứ dùng được ngay. Cột cuối trỏ tới task trong `TASKS.md`. Phần đo trên container thật nằm ở cuối file.

## 1. Linux đa distro

| Phát hiện | Áp dụng | Task |
| --- | --- | --- |
| Cờ `ss -H` chỉ có từ bản vá 7/2016 ([lore.kernel.org](https://lore.kernel.org/all/1468622739-26410-1-git-send-email-dsa@cumulusnetworks.com/T/)), nên Ubuntu 16.04 trở về trước báo lỗi cờ lạ | Không dùng `-H`, tự bỏ dòng tiêu đề khi parse | B2 |
| Alpine và container tối giản không có `ss` | Đọc thẳng `/proc/net/{tcp,tcp6,udp,udp6}` và ghép inode với `/proc/PID/fd` | B2 |
| `timeout` của BusyBox cũ dùng cú pháp `-t SECS` ([busybox](https://www.bkhome.org/news/202012/busybox-timeout-commandline-change-breaks-scripts.html)), chạy kiểu mới thì hỏng cả lệnh bên trong | Thử `timeout 1 true` trước, không chạy được thì dùng cú pháp cũ | B2 |
| `hidepid=2` làm user thường chỉ thấy tiến trình của mình; Red Hat khuyên không dùng nhưng vẫn gặp trên máy "hardening" ([Red Hat](https://access.redhat.com/solutions/6704531)) | Không thấy PID 1 thì ghi nhãn thiếu quyền, không coi là máy trống | B3 |
| Output đổi theo ngôn ngữ máy làm hỏng parse ([bình luận về Sib](https://dev.to/abuzhuma/sib-agentless-linux-server-monitoring-over-ssh-7fg)) | Đã có `LC_ALL=C` ở mọi script, thêm test chặn lùi | B1 |
| Podman dùng cùng mẫu `--format` với Docker cho các cột đang cần ([podman ps](https://docs.podman.io/en/v6.2.1/markdown/podman-ps.1.html)) | Giữ một đường code cho cả hai | B1 |
| Máy chủ NFS chết thì `df` treo theo ([Red Hat](https://access.redhat.com/solutions/27570)). Đo thêm: `df -l`, `find -prune`, `du --exclude`, `grep --exclude-dir` vẫn đụng vào ổ đó, chỉ có liệt kê tên (`ls -1fA`) là không | Đọc bảng mount trước, bỏ ổ mạng ra khỏi `df` bằng `-x`, hỏi riêng từng ổ bằng `stat -f` trong 2 giây; có ổ chết bên dưới thì không chạy các phép đo đi qua mọi file | H4 |
| Câu hỏi đã giao cho một chương trình FUSE thì SIGKILL cũng không rút lại được ([docs.kernel.org](https://docs.kernel.org/7.2/_sources/filesystems/fuse/fuse.rst.txt)); `umount -f` cắt được kết nối, miễn là chưa gỡ kiểu lazy trước đó | Mỗi ổ chỉ hỏi một câu, thấy câu cũ còn chờ thì thôi; khuyên `umount -f -l` trong cùng một lệnh, đã thử với cả FUSE và NFS | H4 |
| Debian 13 bỏ `last`, `lastb`, `lastlog` vì định dạng wtmp hỏng vào năm 2038, gói thay thế `wtmpdb` không cài sẵn ([Debian](https://www.debian.org/releases/trixie/release-notes/issues.html)). Thử thật thì Ubuntu 26.04 và openSUSE 16 cũng vậy; Rocky 10, Amazon Linux 2023, openSUSE 15 vẫn còn | Không có `last` thì ghép các lần đăng nhập từ log của sshd; giờ khởi động lại lấy từ `journalctl --list-boots` | H6 |
| Từ OpenSSH 9.8, phần phục vụ từng người ghi log bằng tên `sshd-session` ([OpenSSH](https://www.openssh.org/txt/release-9.8)), bản 10 có thêm `sshd-auth`. `journalctl -t sshd` bỏ sót đúng những dòng "Accepted", "Failed", "Invalid user" | Đọc cả ba tên | H6 |
| Ubuntu 26.04 dùng `sudo-rs` thay cho `sudo` và uutils thay cho GNU coreutils ([Ubuntu](https://documentation.ubuntu.com/release-notes/26.04/summary-for-lts-users/)). `sudo-rs` từ chối bằng câu "I'm afraid I can't do that", và nói câu đó ngay khi chưa hỏi mật khẩu | Hiểu câu từ chối của cả hai loại, không có quyền thì nói ngay chứ không hỏi mật khẩu ba lần. Chạy lại cả bộ kiểm thử trên đó: `timeout`, `stat`, `df` cho cùng kết quả | H6 |
| Thử thật: Ubuntu có luật `%admin` trong sudoers dù không có nhóm đó, openSUSE cho mọi tài khoản dùng sudo nhưng phải gõ mật khẩu của root (`targetpw`) và để file ở `/usr/etc`; sudo bỏ qua file có dấu chấm trong tên. Nhìn nhóm `sudo`, `wheel` thì sót người được cấp quyền bằng file riêng, là cách cloud-init vẫn làm | Đọc luật của sudo đúng như sudo đọc, kèm ai nằm trong nhóm nào; chỉ tính là quyền cao khi luật thật sự cho vào | H7 |
| Từ Ubuntu 22.10, `ssh.socket` làm cho systemd (PID 1) cùng giữ port 22 với sshd | Port có chủ khác thì không tính PID 1 | B5 |
| systemd 259 của Ubuntu 26.04 không chạy trên cgroup v1 nữa ([Ubuntu](https://documentation.ubuntu.com/release-notes/26.04/summary-for-lts-users/)) | Container test của bản này được gắn cây cgroup v2 | B5 |
| Kernel từ 4.1 mới đếm byte của từng kết nối ([tcp.h 4.0](https://github.com/torvalds/linux/blob/v4.0/include/uapi/linux/tcp.h), [tcp.h 4.1](https://github.com/torvalds/linux/blob/v4.1/include/uapi/linux/tcp.h)), còn `ss` thì không in những số bằng 0. `/proc/net/tcp` không có byte lẫn độ trễ | Server không cho biết thì để trống, không ghi 0 | H9 |

## 2. SSH, terminal, đồ họa, đóng gói

| Phát hiện | Áp dụng | Task |
| --- | --- | --- |
| CIS yêu cầu `MaxSessions` từ 4 trở xuống ([Tenable](https://www.tenable.com/audits/items/CIS_Ubuntu_18.04_LTS_Server_v2.0.1_L1.audit:aee84009064cb0f6e68acfceff111c28)) | Tổng số kênh mở cùng lúc tối đa 4, tính cả terminal; bị từ chối thì tự giảm | C3 |
| sshd báo đăng nhập xong trước khi PAM dựng xong phiên. Khi systemd-logind, dbus, DNS hay LDAP hỏng thì bước đó mất khoảng 25 giây, `sudo` cũng vậy ([Launchpad](https://bugs.launchpad.net/ubuntu/+source/dbus/+bug/1591411), [Red Hat](https://bugzilla.redhat.com/show_bug.cgi?id=1271394)) | Kênh đầu tiên được chờ tới 75 giây chứ không đăng nhập lại; thời gian riêng `sudo` cần được cộng vào giới hạn của mỗi lần đọc | H3 |
| Dấu OSC 133: `A` trước prompt, `C` trước khi chạy lệnh, `D;mã` khi xong ([kitty](https://github.com/kovidgoyal/kitty/blob/master/docs/shell-integration.rst)). kitty chép file lên server, bản này thì không được phép | Truyền `PROMPT_COMMAND` và `PS0` qua môi trường của đúng phiên bash đó. Shell khác thì đoán theo lúc output ngừng | F2 |
| xterm.js bỏ dữ liệu khi hàng đợi quá 50 MB, xử lý 5 tới 35 MB/s; nên báo nhận theo ngưỡng 100 KB ([flow control](https://xtermjs.org/docs/guides/flowcontrol/)) | Giao diện báo đã vẽ tới đâu, engine ngừng đọc kênh SSH khi nợ quá ngưỡng, server tự chậm lại | F2 |
| WebKitGTK trên NVIDIA: cửa sổ trắng, `Error 71`. Chữa bằng `__NV_DISABLE_EXPLICIT_SYNC=1` rồi `WEBKIT_DISABLE_DMABUF_RENDERER=1`, không bật đại trà ([Tauri](https://v2.tauri.app/develop/debug/linux-graphics/)) | Không áp dụng nữa: app chỉ đóng gói cho Windows | - |
| Trong WebKitGTK, WebGL có thể chạy chậm mà không báo, tên card luôn là "Apple GPU" nên không đoán được | Đo tốc độ vẽ thật, chậm thì mời chuyển sang bản vẽ 2D, và luôn có nút chọn | E1, E3 |
| Ít hơn 500 lệnh vẽ, dưới 2 triệu tam giác; theo dõi `renderer.info.memory` khi đổi cảnh ([three.js forum](https://discourse.threejs.org/t/cutting-webgl-draw-calls-with-instancedmesh-and-explicit-geometry-disposal/97954)) | Đang ở khoảng 12 lệnh vẽ. Thêm kiểm tra tự động: đổi cảnh 40 lần, số geometry và texture không tăng | E3 |
| AppImage phải build trên nền cũ nhất còn WebKitGTK 4.1, tức Ubuntu 22.04 ([Tauri](https://v2.tauri.app/distribute/appimage/)) | Không áp dụng nữa: app chỉ đóng gói cho Windows | - |
| Bản cài Windows chỉ được hỗ trợ chính thức với MSVC; build chéo từ Linux là đường cuối ([Tauri](https://v2.tauri.app/distribute/windows-installer/)) | Bản phát hành build bằng MSVC trên máy Windows của GitHub Actions. Build chéo bằng MinGW chỉ để thử nhanh qua Wine | G2, A4 |

## 3. Riêng cho Windows

| Phát hiện | Áp dụng | Task |
| --- | --- | --- |
| Chương trình Rust build bằng MSVC mặc định cần `vcruntime140.dll`, máy Windows mới cài không có ([static_vcruntime](https://docs.rs/static_vcruntime)). Tauri tự gắn sẵn cho app, còn lệnh dòng lệnh thì không | Gắn luôn vào `xray.exe`, và workflow kiểm cả hai file không cần DLL đó | G2 |
| Git trên Windows đổi LF thành CRLF khi lấy code về, script gửi lên server hỏng theo | `.gitattributes` giữ LF, và không biên dịch nếu script có CR | G4 |
| WebView2 bỏ qua biến môi trường `WEBVIEW2_*` và khóa `HKCU` khi app chạy bằng quyền administrator, chỉ nghe khóa `HKLM` ([Microsoft](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/security)) | Kiểm thử trên máy GitHub mở cổng gỡ lỗi qua `HKLM`. App không tự đọc các biến này | G4 |
| Smart App Control của Windows 11 chặn hẳn app chưa ký số, không cho qua riêng một app; từ bản cập nhật tháng 4/2026 tắt rồi bật lại được ([Microsoft](https://support.microsoft.com/en-us/topic/what-is-smart-app-control-285ea03d-fa88-4d56-882e-6698afdb7003), [iTechtics](https://www.itechtics.com/smart-app-control/)) | README nói rõ, vì người gặp nó sẽ tưởng bản cài hỏng. Muốn hết hẳn thì phải ký số | B4 trong BLOCKED |
| PowerShell giữ lại dấu `--` khi gọi script `.ps1`, và dấu `>` của bản 5.1 ghi UTF-16 | Workflow gọi Tauri qua `node`; lệnh `xray` có `-o` và đọc được UTF-16 | G2, G3 |
| Người dùng Windows giữ khóa ở một trong hai nơi: ssh-agent đi kèm Windows (named pipe `openssh-ssh-agent`) hoặc Pageant của PuTTY (đường riêng) | Thử `SSH_AUTH_SOCK` nếu có, rồi ssh-agent, trống thì tới Pageant | G3 |

## 4. Trải nghiệm cho người trực hệ thống

| Phát hiện | Áp dụng | Task |
| --- | --- | --- |
| Sib: mọi thao tác đều hỏi lại và ghi nhật ký; phân tích 77 mục bảo mật ([dev.to](https://dev.to/abuzhuma/sib-agentless-linux-server-monitoring-over-ssh-7fg)) | Nhật ký thao tác trong máy, xác nhận kèm đúng lệnh sẽ chạy | F1, F4 |
| Gợi ý từ người dùng Sib: băm port đang nghe và `authorized_keys` để có nguồn "vừa đổi gì" rất rẻ | Thêm nhóm "dấu vân tay": user, nhóm, khóa SSH, cron, sudoers, cấu hình SSH, gói cài đặt; so sánh hai lần quét sẽ thấy | D2 |
| Cockpit được tin vì dùng đúng công cụ có sẵn và quyền của chính user, không có kho cấu hình riêng ([LWN](https://lwn.net/Articles/965434/)) | Luôn hiện lệnh tương đương để tự gõ lại; không tự đặt quyền riêng | đã có, giữ |
| Cockpit bị chê vì mỗi máy một giao diện, phải mở port web, và đăng nhập sudo qua web ([HN](https://hn.nuxtjs.org/item/39861398)) | Một app cho mọi server, đi qua SSH sẵn có, không mở port trên server | C4 |
| Nhiều người phản đối bấm chuột trên máy production | Mặc định chỉ xem; server gắn nhãn production phải gõ tên máy mới bật được Thao tác | F1 |
| Đồ thị lớn đọc được nhờ gom nhóm và thu gọn, mở ra khi cần ([yWorks](https://www.yworks.com/blog/case-study-jdisc)) | Khi quá nhiều khối: gom phần không có vấn đề, luôn vẽ phần có vấn đề và phần có mạng | E3 |
| NetVisor không có so sánh và không có xuất, phải tự tay gom nhóm ([GitHub](https://github.com/secureonelabs/netvisor)) | So sánh và Blueprint là điểm khác biệt, làm cho kỹ | D3, E2 |

## 5. Giao diện cho v2.0

Câu hỏi: vì sao màn của v1.0 vẫn rối, và làm sao để nó trông như có người vẽ chứ không như máy sinh ra.

| Phát hiện | Áp dụng | Task |
| --- | --- | --- |
| Linear làm lại giao diện bằng cách hạ độ nổi của phần khung (menu, viền, nền) để phần nội dung tự đứng lên, và bỏ bớt vạch chia ([Linear](https://linear.app/now/behind-the-latest-design-refresh.md)) | Cột server và thanh trên cùng chìm vào nền, chỉ khung đọc là trắng. Bỏ gần hết viền, nút thường chỉ là chữ | J2 |
| Dấu hiệu của giao diện do AI sinh: chữ có nhãn nhỏ viết hoa phía trên, mọi thứ là thẻ bo góc có viền, huy hiệu màu khắp nơi, màu tím, mỗi mục một icon ([Supercharge](https://supercharge.design/blog/60-signs-of-ai-slop-in-ui-design), [Impeccable](https://www.mintlify.com/pbakaus/impeccable/concepts/anti-patterns)) | Một họ chữ, cỡ chữ ít bậc, không huy hiệu cho thứ bình thường. Màu chỉ dành cho chỗ cần nhìn: vàng, đỏ, và một màu xanh cho thứ đang chọn hoặc đang chạy | J2, J3 |
| Bản đồ phần mềm 3D chỉ đọc được khi tới gần mới hiện chi tiết, xa thì hiện vài mốc ([arXiv 2510.00003](https://arxiv.org/pdf/2510.00003)) | Toàn cảnh chỉ có vài số đo treo ở hai bên, có đường dẫn tới đúng khối. Tên từng thứ in lên mặt khối, tới gần mới đọc | J3 |
| Sơ đồ dịch vụ của SkyWalking xếp cột từ trái sang phải, chọn một cái thì phần còn lại mờ đi, phần lặt vặt gom vào "Others" ([SkyWalking](https://skywalking.apache.org/blog/2026-06-21-horizon-ui-topology-and-dependency/)) | Giữ hướng đọc từ trái sang phải cho cả toàn cảnh, bản vẽ 2D và bản đồ nhiều server | J3, K3 |
| Bóng mềm chỗ khối chạm mặt bàn là thứ làm mô hình trông thật, không phải hiệu ứng ánh sáng ([softbox](https://cdn.jsdelivr.net/npm/softbox@4.25.0/README.md)) | Bóng vẽ sẵn thành một lớp phẳng dưới mỗi khối, không tốn thêm lượt vẽ nào của card đồ họa | J3 |
| Trình quản lý SSH mà người ta quen dùng đều có: nhóm, tìm, trạng thái, mở cả nhóm, phím số để đổi ([Oryxis](https://raw.githubusercontent.com/wilsonglasser/oryxis/main/docs/FEATURES.md)) | Đủ những thứ đó, không có tab màu và cây lồng nhiều tầng | K1, K2 |

## 6. Windows Server làm máy đích

| Phát hiện | Áp dụng | Task |
| --- | --- | --- |
| OpenSSH Server cài sẵn nhưng đang tắt trên Windows Server 2025, còn 2019 và 2022 phải tự thêm ([Microsoft](https://learn.microsoft.com/en-us/windows-server/administration/openssh/openssh-overview)) | README ghi cách bật cho từng bản | O2 |
| Hai máy dựng từ cùng một bản sao chưa sysprep có chung SID. Sau các bản cập nhật từ ngày 29/8/2025, Windows 11 24H2, 25H2 và Windows Server 2025 không cho chúng đăng nhập qua lại bằng Kerberos hay NTLM ([Microsoft KB5070568](https://support.microsoft.com/help/5070568), [BornCity](https://borncity.com/win/2025/10/23/windows-11-24h2-25-h2-server-2025-sid-duplicates-cause-ntlm-kerberos-authentication-errors/)) | So hai máy Windows mà trùng SID thì báo ngay, kèm hậu quả | K4, M2 |
| OpenSSH cho Windows mở ống đầu vào của chương trình con ở chế độ bất đồng bộ ([mã nguồn](https://github.com/PowerShell/openssh-portable/blob/latestw_all/contrib/win32/win32compat/fileio.c)). Đo trên Windows Server 2025: `[Console]::In` và `[Console]::OpenStandardInput()` của .NET Framework kẹt mãi khi hỏi lúc ống đang trống, còn `ReadFile` gọi thẳng thì chạy tốt | Đọc bằng `FileStream` mở trên đầu vào chuẩn, cho cả script lẫn file tải lên | M1, N1 |
| Bộ ghi `zip` của .NET Framework hỏi vị trí hiện tại của đường ra, nên không ghi thẳng ra đường ống được. Đo trên Windows Server 2025: báo `Stream does not support seeking` ngay ở file đầu tiên | Script tự ghép `zip` từ phần nén của `GZipStream` | N1 |

## 7. Đo trên container thật

Xem bảng trong `PROGRESS.md`, mục B4.
