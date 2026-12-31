# server-xray

Bộ đồ nghề mang theo để điều tra và thao tác trên server Linux, chạy trên Windows. Nối SSH vào là thấy cả máy bằng một cảnh 3D. Bấm vào từng phần để đi sâu dần: phân vùng, thư mục, file, nội dung file. Service, container, tiến trình, port, card mạng, máy bên ngoài, CPU, RAM và ổ đĩa cũng vậy. Cần sửa thì bật chế độ Thao tác: terminal, sửa file cấu hình, khởi động lại service.

- **Không cài gì lên server.** Mọi thứ đi qua một kết nối SSH. Script được gửi thẳng vào `sh`, không ghi file, không chạy nền.
- **Mặc định chỉ xem.** Muốn thay đổi gì thì phải tự bật Thao tác, và lệnh nào cũng hiện ra trước khi chạy.
- **Dữ liệu ở lại máy bạn.** Không gửi đi đâu, không cần tài khoản, không tự cập nhật ngầm.
- **Không phải hệ thống giám sát.** Nó không chạy nền và không vẽ biểu đồ theo thời gian. Nó dành cho lúc bạn cần tìm ra chuyện gì đang xảy ra.

![Toàn cảnh máy ảo mẫu: máy bên ngoài, port, service, container, CPU, RAM, ổ đĩa](docs/toan-canh.png)

| Vào một thư mục | Vào một container |
| --- | --- |
| ![Thư mục /etc vẽ thành các khối, rộng theo dung lượng](docs/thu-muc.png) | ![Container với tiến trình, log, volume và các lớp image](docs/container.png) |
| **Khác gì so với hôm trước** | **Terminal, cảnh tự cập nhật sau mỗi lệnh** |
| ![Danh sách thay đổi giữa hai lần quét, đánh dấu luôn trên cảnh 3D](docs/so-sanh.png) | ![Terminal nằm dưới cảnh 3D](docs/terminal.png) |

## Cài đặt

Cần Windows 10 hoặc 11, bản 64-bit.

| File | Dùng khi |
| --- | --- |
| `server-xray_1.0.0_x64-setup.exe` | Cài app có cửa sổ riêng. Cài cho tài khoản đang dùng nên không cần quyền admin |
| `xray.exe` | Lệnh chạy trong PowerShell, một file duy nhất, không cần cài. `xray open` mở cùng giao diện đó trong trình duyệt |

Hai file này chưa được ký số nên Windows sẽ cảnh báo. Đối chiếu mã SHA-256 ghi ở trang phát hành trước khi cho chạy:

| Lúc nào | Windows nói gì | Bấm gì |
| --- | --- | --- |
| Tải bằng Edge | "isn't commonly downloaded" | **...** rồi **Keep**, **Show more**, **Keep anyway** |
| Mở file lần đầu | "Windows protected your PC" | **More info** rồi **Run anyway** |
| Mở file trên Windows 11 đang bật Smart App Control | "Smart App Control blocked an app that may be unsafe" | Không có nút cho qua riêng một app. Chỉ còn cách tắt nó ở Windows Security, mục App & browser control, và khi đó Windows cũng thôi chặn các app lạ khác. Windows 11 cập nhật từ tháng 4/2026 thì bật lại được, bản cũ hơn phải cài lại Windows |

App vẽ giao diện bằng WebView2, có sẵn trong Windows 11 và hầu hết Windows 10; máy nào thiếu thì bản cài tự tải về từ Microsoft.

## Dùng lần đầu

1. Mở app, gõ `user@10.0.0.5`, dán nguyên lệnh `ssh -p 2222 user@10.0.0.5`, hoặc chọn một tên có sẵn trong `~/.ssh/config`. Khóa SSH, bastion, sudo nằm trong phần mở rộng ngay bên dưới. Đặt tên thì lần sau có sẵn để bấm.
2. Lần đầu nối tới một server, app hiện vân tay của nó để bạn đối chiếu. Đồng ý thì vân tay được lưu vào `~/.ssh/known_hosts`, dùng chung với lệnh `ssh`. Lần sau vân tay khác đi thì app từ chối nối.
3. App hỏi mật khẩu, passphrase hoặc mã OTP nếu server cần. Khoảng một giây sau là thấy cảnh 3D.

Chưa có server để thử thì bấm **Xem máy mẫu** ở màn hình đầu: một phiên ghi sẵn từ [máy ảo có nhiều lỗi cố ý](samples/vm/README.md) để tập điều tra.

## Làm được gì

**Nhìn toàn cảnh.** Ai đang nối vào, qua port nào, tới phần mềm nào, phần mềm đó dùng ổ đĩa nào. Chỗ có vấn đề được tô màu kèm lý do, cộng lại thành điểm sức khỏe. Lọc theo vấn đề, port mở ra ngoài, container; tìm theo tên, port, đường dẫn, PID, IP. Máy yếu hoặc cần in thì chuyển sang bản vẽ 2D.

**Đi sâu từng chỗ.** Thư mục nào chiếm chỗ, file nào nặng nhất, nội dung file kèm metadata, log của một service, tiến trình và port bên trong container, luật firewall, chứng chỉ sắp hết hạn, file đã xóa mà chưa nhả chỗ, ai được dùng sudo và được làm gì.

**Bảy bài điều tra có hướng dẫn.** Ổ đĩa đầy, máy chạy chậm, không vào được web, service chết, hết RAM, vừa thay đổi gì, nghi có người lạ.

**So sánh.** Mỗi lần quét được lưu trên máy bạn. Chọn hai lần để thấy cái gì mới, mất, đổi: port, service, container, dung lượng (kèm dự đoán bao lâu nữa thì đầy), user, khóa SSH, sudoers, cron, gói phần mềm.

**Thao tác.** Terminal dùng chung kết nối, cảnh 3D tự quét lại sau mỗi lệnh và đánh dấu chỗ vừa đổi. Sửa file có tô màu, xem khác biệt trước khi ghi, kiểm tra cú pháp (`nginx -t`, `sshd -t`...) và hoàn tác. Nút khởi động lại, dừng cho service, container và tiến trình.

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
| `xray script [CHỖ]` | In ra đúng đoạn script sẽ gửi lên server, để bạn đọc trước |

`xray help` liệt kê đủ tùy chọn. Trong Windows PowerShell hãy ghi ra file bằng `-o` thay cho `>`, vì `>` làm hỏng chữ tiếng Việt.

## An toàn

**Trên server còn lại gì.** Không file, không tiến trình nào của app. Ngoài app thì server vẫn tự ghi những gì nó luôn ghi: lần đăng nhập trong log của sshd, lệnh `sudo` trong log của sudo, giờ "đọc gần nhất" của file (khi đọc bằng root thì app tránh được). Nếu bạn dùng terminal thì shell của bạn ghi `.bash_history` như thường.

Có một ngoại lệ: server đang gắn một ổ sshfs, rclone hay s3fs mà bên kia đã chết thì một câu `stat` của app có thể nằm chờ tới khi ổ đó trả lời hoặc được gỡ ra, vì kernel không cho dừng nó. App chỉ hỏi một lần và nói rõ khi việc này xảy ra.

**Không làm nặng server.** Mọi lệnh chạy ở mức ưu tiên thấp nhất và có giới hạn thời gian. Một lần quét tốn khoảng 0,2 giây CPU, tối đa 4 kênh SSH cùng lúc. Những phép đo phải đi qua nhiều file (dung lượng thư mục, file nặng nhất) chỉ chạy khi bạn bấm.

**Mật khẩu.** Mật khẩu SSH, sudo, passphrase và OTP chỉ nằm trong RAM, đóng app là mất.

**Che bí mật.** Mật khẩu, token, khóa riêng trong dòng lệnh, file cấu hình và log bị che trước khi lên màn hình và trước khi lưu. Không cách che nào bắt được hết, nên xem lại file xuất trước khi gửi cho ai. Terminal và trình sửa file thì hiện nguyên văn, và không được lưu lại.

**Chế độ Thao tác.** Bị khóa ngay trong phần lõi chứ không chỉ ẩn nút đi. Server đánh dấu production phải gõ lại tên mới bật được. Để yên 30 phút không có terminal nào mở thì tự về Chỉ xem. Lệnh nào đã chạy cũng có một dòng trong nhật ký trên máy bạn; nội dung file và chữ gõ trong terminal không vào nhật ký.

**Dữ liệu trên máy bạn** nằm ở `%APPDATA%\server-xray`: danh sách server, các lần quét, nhật ký. File này không mã hóa, ai đọc được tài khoản Windows của bạn thì đọc được nó. Gỡ cài đặt sẽ hỏi có xóa luôn không.

## Giới hạn đã biết

- Server phải là Linux có `sh`, `awk`, `sed`. Đã thử trên Ubuntu 16.04 tới 26.04, Debian 10 tới 13, Rocky 8 tới 10, CentOS 7, Amazon Linux 2023, openSUSE Leap 15.6 và 16.0, Alpine 3.20 và 3.25.
- Tài khoản thường vẫn dùng được, nhưng thiếu log, chủ của port và container. Chỗ nào không đọc được đều ghi rõ.
- Server không có lệnh `ss` (Alpine, vài bản Linux rút gọn) thì vẫn biết ai đang nối vào đâu, nhưng không có độ trễ và lượng dữ liệu của từng kết nối.
- Tốc độ CPU, mạng và ổ đĩa được đo trong khoảng nửa giây, nên chỉ là một khoảnh khắc.
- Cảnh chỉ tự cập nhật ngay sau mỗi lệnh khi shell là bash. Shell khác thì cập nhật chậm hơn một chút.
- Trong terminal, `tmux` và `vim` chạy được, nhưng chưa có truyền file, chuyển tiếp port hay X11.
- Sửa được file chữ tới 1 MB, mỗi lần một file. Mỗi lúc xem một server, các server khác vẫn mở ở phía sau.
- Bản cài được thử tự động trên Windows Server 2025, cùng nền với Windows 11. Windows 10 thì chưa thử.
- Chưa ký số nên Smart App Control của Windows 11, nếu đang bật, sẽ chặn hẳn. Chưa tự cập nhật, chưa có bản cho Windows trên chip ARM.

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
| `crates/core` | Script chỉ đọc gửi lên server, bộ phân tích, chấm điểm, so sánh, che bí mật. Không có I/O |
| `crates/engine` | SSH, đăng nhập, phiên, terminal, thao tác, SQLite, và một bộ API duy nhất cho mọi giao diện |
| `crates/desktop` | App Windows (Tauri 2), gọi thẳng engine, không mở port nào |
| `crates/cli` | Lệnh `xray`, và máy chủ nhỏ trên `127.0.0.1` cho `xray open` |
| `ui` | Giao diện: React, three.js, xterm.js, CodeMirror, đóng thành một file HTML |
| `tests` | Kiểm thử với 19 server Linux trong container và bằng cách bấm giao diện thật |
| `samples` | Phiên mẫu và cách dựng lại máy ảo mẫu |

Kiểm tra trước khi sửa gì: `cargo test`, `cargo clippy --all-targets -- -D warnings`, và `npm run check` trong `ui`. Cách chạy phần kiểm thử với server thật nằm ở [tests/e2e/README.md](tests/e2e/README.md).

Tài liệu khác: [SPEC](SPEC.md) mô tả sản phẩm và những luật không được phá, [DECISIONS](DECISIONS.md) ghi lý do của từng lựa chọn, [PROGRESS](PROGRESS.md) ghi kết quả đo, [BLOCKED](BLOCKED.md) ghi những gì chưa kiểm được và vì sao.
