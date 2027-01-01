# server-xray

Bộ đồ nghề mang theo để điều tra và thao tác trên server Linux và Windows Server, chạy trên Windows. Nối SSH vào là thấy cả máy bằng một cảnh 3D. Bấm vào từng phần để đi sâu dần: phân vùng, thư mục, file, nội dung file. Service, container, pod, tiến trình, port, card mạng, máy bên ngoài, CPU, RAM và ổ đĩa cũng vậy. Mở nhiều server cùng lúc thì có bản đồ máy nào gọi máy nào, và so được hai máy khác nhau chỗ nào.

- **Không cài gì lên server.** Mọi thứ đi qua một kết nối SSH. Script được gửi thẳng vào `sh` hoặc PowerShell, không ghi file, không chạy nền.
- **Mặc định chỉ xem.** Muốn thay đổi gì thì phải tự bật Thao tác, và lệnh nào cũng hiện ra trước khi chạy.
- **Dữ liệu ở lại máy bạn.** Không gửi đi đâu, không cần tài khoản, không tự cập nhật ngầm.
- **Không phải hệ thống giám sát.** Nó không chạy nền và không vẽ biểu đồ theo thời gian. Nó dành cho lúc bạn cần tìm ra chuyện gì đang xảy ra.

![Toàn cảnh máy ảo mẫu: máy bên ngoài, port, service, container, CPU, RAM, ổ đĩa](docs/images/toan-canh.png)

| Vào một thư mục | Vào một container |
| --- | --- |
| ![Thư mục /etc vẽ thành các khối, rộng theo dung lượng](docs/images/thu-muc.png) | ![Container với tiến trình, log, volume và các lớp image](docs/images/container.png) |
| **Bản đồ nhiều server** | **So hai máy cạnh nhau** |
| ![Bản đồ các server đang mở, dây nối là ai gọi ai và qua port nào](docs/images/ban-do.png) | ![Hai server cạnh nhau, chỗ khác nhau được đánh dấu theo từng chủ đề](docs/images/so-hai-may.png) |
| **Khác gì so với hôm trước** | **Terminal, cảnh tự cập nhật sau mỗi lệnh** |
| ![Danh sách thay đổi giữa hai lần quét, đánh dấu luôn trên cảnh 3D](docs/images/so-sanh.png) | ![Terminal nằm dưới cảnh 3D](docs/images/terminal.png) |

## Cài đặt

Cần Windows 10 hoặc 11, bản 64-bit.

| File | Dùng khi |
| --- | --- |
| `server-xray_2.0.0_x64-setup.exe` | Cài app có cửa sổ riêng. Cài cho tài khoản đang dùng nên không cần quyền admin. Đang có bản cũ thì cài đè lên, danh sách server và các lần quét vẫn còn |
| `xray.exe` | Lệnh chạy trong PowerShell, một file duy nhất, không cần cài. `xray open` mở cùng giao diện đó trong trình duyệt |

Hai file này chưa được ký số nên Windows sẽ cảnh báo. Đối chiếu mã SHA-256 được gửi kèm trước khi cho chạy:

| Lúc nào | Windows nói gì | Bấm gì |
| --- | --- | --- |
| Tải bằng Edge | "isn't commonly downloaded" | **...** rồi **Keep**, **Show more**, **Keep anyway** |
| Mở file lần đầu | "Windows protected your PC" | **More info** rồi **Run anyway** |
| Mở file trên Windows 11 đang bật Smart App Control | "Smart App Control blocked an app that may be unsafe" | Không có nút cho qua riêng một app. Chỉ còn cách tắt nó ở Windows Security, mục App & browser control, và khi đó Windows cũng thôi chặn các app lạ khác. Windows 11 cập nhật từ tháng 4/2026 thì bật lại được, bản cũ hơn phải cài lại Windows |

App vẽ giao diện bằng WebView2, có sẵn trong Windows 11 và hầu hết Windows 10; máy nào thiếu thì bản cài tự tải về từ Microsoft.

## Dùng lần đầu

1. Bấm **Thêm server**, gõ `user@10.0.0.5`, dán nguyên lệnh `ssh -p 2222 user@10.0.0.5`, hoặc chọn một tên có sẵn trong `~/.ssh/config`. Khóa SSH, bastion, sudo nằm trong phần mở rộng ngay bên dưới. Đặt tên và nhóm thì lần sau có sẵn trong danh sách bên trái.
2. Lần đầu nối tới một server, app hiện vân tay của nó để bạn đối chiếu. Đồng ý thì vân tay được lưu vào `~/.ssh/known_hosts`, dùng chung với lệnh `ssh`. Lần sau vân tay khác đi thì app từ chối nối.
3. App hỏi mật khẩu, passphrase hoặc mã OTP nếu server cần. Khoảng một giây sau là thấy cảnh 3D.

Chưa có server để thử thì bấm **Xem máy mẫu** ở màn hình đầu: một phiên ghi sẵn từ [máy ảo có nhiều lỗi cố ý](samples/vm/README.md) để tập điều tra.

### Nối vào Windows Server

App vào Windows Server cũng bằng SSH, nên server phải có OpenSSH Server của Microsoft. Chỉ cần làm một lần trên server:

| Bản | Cách bật |
| --- | --- |
| 2025 | Đã cài sẵn nhưng đang tắt. Mở Server Manager, **Local Server**, bấm vào chữ bên cạnh **Remote SSH Access** để chuyển thành **Enabled** |
| 2019, 2022 | Mở PowerShell bằng quyền admin rồi chạy ba lệnh bên dưới |

    Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0
    Start-Service sshd
    Set-Service sshd -StartupType Automatic

Tường lửa trên server phải cho port 22 đi vào từ máy bạn. Đăng nhập bằng tài khoản trong nhóm Administrators thì mới đọc được hết, vì Windows không có `sudo` để xin thêm quyền giữa chừng. Dùng khóa SSH với tài khoản đó thì khóa công khai nằm trong `C:\ProgramData\ssh\administrators_authorized_keys`, không phải trong thư mục của tài khoản. Hướng dẫn đầy đủ ở [trang của Microsoft](https://learn.microsoft.com/en-us/windows-server/administration/openssh/openssh_install_firstuse).

## Làm được gì

**Nhìn toàn cảnh.** Ai đang nối vào, qua port nào, tới phần mềm nào, phần mềm đó dùng ổ đĩa nào. Chỗ có vấn đề được tô màu kèm lý do, cộng lại thành điểm sức khỏe. Lọc theo vấn đề, port mở ra ngoài, container. Ô tìm nhận tên, port, đường dẫn, PID, IP và cả chủ đề: gõ "cron", "tường lửa", "chứng chỉ" là tới đúng màn. Máy yếu hoặc cần in thì chuyển sang bản vẽ 2D.

**Đi sâu từng chỗ.** Thư mục nào chiếm chỗ, file nào nặng nhất, nội dung file kèm metadata, log của một service, tiến trình và port bên trong container, luật firewall, chứng chỉ sắp hết hạn, file đã xóa mà chưa nhả chỗ, ai được dùng sudo và được làm gì.

**Nhiều server cùng lúc.** Danh sách bên trái chia theo nhóm, tìm không cần gõ dấu, `Ctrl+1` tới `Ctrl+9` để đổi qua lại (trong trình duyệt là `Alt`), mở cả nhóm một lần. Server nào cũng giữ nguyên chỗ bạn đang xem, terminal ở đó vẫn chạy khi bạn qua server khác.

**Bản đồ server.** Máy nào gọi máy nào, qua port nào, chương trình nào ở hai đầu, chỗ nào gọi mà không ai trả lời và vì sao. Bấm vào một máy hay một chương trình để thấy nó ngừng thì ai bị ảnh hưởng.

**So hai máy.** Hai server cạnh nhau, chia theo chủ đề: hệ điều hành, gói phần mềm, service, port, người dùng, sudo, cron, tham số kernel, sshd, tường lửa, file cấu hình... Mở chủ đề nào mới đọc chủ đề đó, tới từng dòng trong từng file. Có mẫu sẵn cho các việc hay gặp như "vì sao máy này chạy mà máy kia không", tự tạo mẫu riêng được, chép kết quả ra chữ để dán vào ticket.

**Kubernetes.** Mở một node là thấy container gom theo pod và namespace, pod nào cứ lên rồi chết và vì sao, NodePort với địa chỉ Service dẫn tới pod nào. Máy có `kubectl` dùng được thì có thêm màn của cả cụm. Restart container, mở terminal trong pod.

**Windows Server.** Service, IIS, SQL Server, tiến trình, port, tường lửa, ổ đĩa, thư mục dùng chung, nhật ký sự kiện, bản vá, tài khoản, tác vụ định kỳ. Service không chạy thì nói rõ vì sao. Bật tắt service, sửa file, terminal PowerShell.

**Bảy bài điều tra có hướng dẫn.** Ổ đĩa đầy, máy chạy chậm, không vào được web, service chết, hết RAM, vừa thay đổi gì, nghi có người lạ.

**So với lần trước.** Mỗi lần quét được lưu trên máy bạn. Chọn hai lần để thấy cái gì mới, mất, đổi: port, service, container, dung lượng (kèm dự đoán bao lâu nữa thì đầy), user, khóa SSH, sudoers, cron, gói phần mềm.

**Thao tác.** Terminal dùng chung kết nối, cảnh 3D tự quét lại sau mỗi lệnh và đánh dấu chỗ vừa đổi. Sửa file có tô màu, xem khác biệt trước khi ghi, kiểm tra cú pháp (`nginx -t`, `sshd -t`...) và hoàn tác. Nút khởi động lại, dừng cho service, container và tiến trình.

**Truyền file.** Tải một file hoặc cả thư mục về Downloads, kéo thả file vào cửa sổ để tải lên. Trùng tên thì hỏi. Đứt mạng, ổ đầy hay bấm dừng giữa chừng thì file cũ trên server vẫn nguyên.

**Chuyển tiếp port.** Database hay trang quản trị chỉ nghe trong máy: bấm **Mở port này trên máy bạn** là dùng được từ máy mình, mở thẳng web hoặc Remote Desktop. Với tới cả máy khác mà server đó với tới.

**Xuất ra file.** Ảnh cảnh 3D, bản vẽ PNG hoặc SVG, dữ liệu JSON mở lại được. Có chế độ ẩn danh, đổi tên server, người dùng, IP và tên miền thành tên giả.

## Lệnh `xray`

| Lệnh | Để làm gì |
| --- | --- |
| `xray open [SERVER]` | Mở giao diện trong trình duyệt |
| `xray scan SERVER -o FILE` | Quét một lần, ghi kết quả ra JSON |
| `xray look SERVER CHỖ` | Đọc kỹ một chỗ, ví dụ `svc:nginx.service` hoặc `dir:/etc` |
| `xray diff SERVER` | Quét rồi so với lần quét đã lưu gần nhất |
| `xray diff FILE FILE` | So hai kết quả quét |
| `xray record SERVER -o FILE` | Ghi lại cả phiên để xem lúc không có mạng |
| `xray script [CHỖ]` | In ra đúng đoạn script sẽ gửi lên server, để bạn đọc trước. `xray script windows [CHỖ]` là bản cho Windows Server |

`xray help` liệt kê đủ tùy chọn. Trong Windows PowerShell hãy ghi ra file bằng `-o` thay cho `>`, vì `>` làm hỏng chữ tiếng Việt.

## An toàn

**Trên server còn lại gì.** Không file, không tiến trình nào của app. Ngoài app thì server vẫn tự ghi những gì nó luôn ghi: lần đăng nhập trong log của sshd, lệnh `sudo` trong log của sudo, giờ "đọc gần nhất" của file (khi đọc bằng root thì app tránh được). Nếu bạn dùng terminal thì shell của bạn ghi `.bash_history` như thường. Lần đầu đăng nhập vào một Windows Server thì Windows tạo thư mục cho tài khoản đó, như mọi cách đăng nhập khác.

Có một ngoại lệ: server đang gắn một ổ sshfs, rclone hay s3fs mà bên kia đã chết thì một câu `stat` của app có thể nằm chờ tới khi ổ đó trả lời hoặc được gỡ ra, vì kernel không cho dừng nó. App chỉ hỏi một lần và nói rõ khi việc này xảy ra.

**Không làm nặng server.** Mọi lệnh đều có giới hạn thời gian. Một lần quét tốn khoảng 0,2 giây CPU, tối đa 4 kênh SSH cùng lúc. Những phép đo phải đi qua nhiều file (dung lượng thư mục, file nặng nhất) chỉ chạy khi bạn bấm, và nhường CPU cho mọi việc khác trên server.

**Mật khẩu.** Mật khẩu SSH, sudo, passphrase và OTP chỉ nằm trong RAM, đóng app là mất.

**Che bí mật.** Mật khẩu, token, khóa riêng trong dòng lệnh, file cấu hình và log bị che trước khi lên màn hình và trước khi lưu. Không cách che nào bắt được hết, nên xem lại file xuất trước khi gửi cho ai. Terminal, trình sửa file và file bạn tải về thì giữ nguyên văn.

**Chế độ Thao tác.** Bị khóa ngay trong phần lõi chứ không chỉ ẩn nút đi. Server đánh dấu production phải gõ lại tên mới bật được. Để yên 30 phút không có terminal nào mở thì tự về Chỉ xem. Lệnh nào đã chạy, file nào đã truyền cũng có một dòng trong nhật ký trên máy bạn; nội dung file và chữ gõ trong terminal không vào nhật ký.

**Port chuyển tiếp** chỉ nghe ở 127.0.0.1 nên máy khác trong mạng không dùng ké được. Ngắt kết nối hay đóng app thì port đóng theo.

**Dữ liệu trên máy bạn** nằm ở `%APPDATA%\server-xray`: danh sách server, các lần quét, nhật ký. File này không mã hóa, ai đọc được tài khoản Windows của bạn thì đọc được nó. Gỡ cài đặt sẽ hỏi có xóa luôn không.

## Giới hạn đã biết

- **Linux** phải có `sh`, `awk`, `sed`. Đã thử trên Ubuntu 16.04 tới 26.04, Debian 10 tới 13, Rocky 8 tới 10, CentOS 7, Amazon Linux 2023, openSUSE Leap 15.6 và 16.0, Alpine 3.20 và 3.25.
- **Windows Server** đã thử thật trên bản 2022 và 2025. Bản 2016 và 2019 cũng có PowerShell 5.1 nhưng chưa thử. Máy vừa khởi động thì lần quét đầu mất khoảng 8 giây, các lần sau hơn 2 giây. Tài khoản chưa từng vào máy đó thì lần đầu còn phải chờ Windows tạo thư mục người dùng, có khi hơn nửa phút. Container trên Windows chỉ xem được danh sách.
- **Thiết bị mạng** (switch, router, firewall) chưa hỗ trợ.
- **Kubernetes**: đường đi của Service đọc từ iptables và nftables, chưa đọc được kube-proxy ở chế độ IPVS hay mạng Cilium chạy bằng eBPF. MicroK8s không có `crictl` nên thiếu phần container.
- Tài khoản thường vẫn dùng được, nhưng thiếu log, chủ của port và container. Chỗ nào không đọc được đều ghi rõ.
- Server không có lệnh `ss` (Alpine, vài bản Linux rút gọn) thì vẫn biết ai đang nối vào đâu, nhưng không có độ trễ và lượng dữ liệu của từng kết nối.
- Tốc độ CPU, mạng và ổ đĩa được đo trong khoảng nửa giây, nên chỉ là một khoảnh khắc.
- Bản đồ chỉ biết những gì các server đang mở hoặc đã quét tự thấy: một cuộc gọi quá ngắn, không còn dấu vết lúc quét, thì không có trên đó.
- Cảnh chỉ tự cập nhật ngay sau mỗi lệnh khi shell là bash hoặc PowerShell. Shell khác thì cập nhật chậm hơn một chút.
- Sửa được file chữ tới 1 MB, mỗi lần một file. Tải lên được nhiều file một lần nhưng chưa tải lên nguyên thư mục, hãy nén lại trước. Chưa có X11.
- App được thử tự động trên Windows Server 2025, cùng nền với Windows 11. Windows 10 thì chưa thử. Chưa có bản cho Windows trên chip ARM, chưa tự cập nhật.

## Build từ mã nguồn

Cần [Rust](https://rustup.rs) 1.97, [Node.js](https://nodejs.org) 22.12 trở lên và Build Tools của Visual Studio (phần C++).

    cd ui
    npm ci
    npm run build
    cd ..\crates\desktop
    node ..\..\ui\node_modules\@tauri-apps\cli\tauri.js build
    cd ..\..
    cargo build --release -p xray

Bản cài nằm ở `target\release\bundle\nsis`, lệnh dòng lệnh ở `target\release\xray.exe`.

## Cấu trúc

| Thư mục | Bên trong |
| --- | --- |
| `crates/core` | Script chỉ đọc gửi lên server (sh và PowerShell), bộ phân tích, chấm điểm, so sánh, che bí mật. Không có I/O |
| `crates/engine` | SSH, đăng nhập, phiên, terminal, thao tác, truyền file, chuyển tiếp port, SQLite, và một bộ API duy nhất cho mọi giao diện |
| `crates/desktop` | App Windows (Tauri 2), gọi thẳng engine |
| `crates/cli` | Lệnh `xray`, và máy chủ nhỏ trên `127.0.0.1` cho `xray open` |
| `ui` | Giao diện: React, three.js, xterm.js, CodeMirror, đóng thành một file HTML |
| `tests` | Kiểm thử với 19 server Linux trong container, một cụm Kubernetes, Windows Server thật, và bằng cách bấm giao diện thật |
| `samples` | Phiên mẫu và cách dựng lại máy ảo mẫu |
| `docs` | Tài liệu và hình |

Kiểm tra trước khi sửa gì: `cargo test`, `cargo clippy --all-targets -- -D warnings`, và `npm run check` trong `ui`. Cách chạy phần kiểm thử với server thật nằm ở [tests/e2e/README.md](tests/e2e/README.md).

Tài liệu khác nằm trong `docs`: [SPEC](docs/SPEC.md) mô tả sản phẩm và những luật không được phá, [DECISIONS](docs/DECISIONS.md) ghi lý do của từng lựa chọn, [RESEARCH](docs/RESEARCH.md) ghi nguồn tham khảo, [PROGRESS](docs/PROGRESS.md) ghi kết quả đo, [TASKS](docs/TASKS.md) ghi việc còn lại và việc đã xong.

Chữ trong giao diện là [IBM Plex](https://github.com/IBM/plex), theo giấy phép [SIL Open Font License 1.1](https://github.com/IBM/plex/blob/master/LICENSE.txt).
