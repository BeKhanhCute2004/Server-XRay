# server-xray

Bộ đồ nghề mang theo để điều tra một server Linux. Trỏ vào là thấy toàn cảnh bằng 3D, rồi bấm vào từng phần để đi sâu dần: phân vùng, thư mục, file, nội dung file. Service, container, tiến trình, port, card mạng, máy bên ngoài, CPU, RAM và ổ đĩa cũng vậy.

- **Không cài gì lên server.** Mọi thứ đi qua một kết nối SSH, script được gửi thẳng vào `sh`, không ghi file nào.
- **Chỉ đọc.** Bản này chưa có lệnh nào làm thay đổi server.
- **Dữ liệu ở lại máy bạn.** Giao diện chạy ở `127.0.0.1`, không gọi ra ngoài.
- **Không phải hệ thống giám sát.** Nó không chạy nền và không lưu biểu đồ. Nó dành cho lúc bạn cần tìm ra chuyện gì đang xảy ra.

![Toàn cảnh máy ảo mẫu: máy bên ngoài, port, service, container, CPU, RAM, ổ đĩa](docs/toan-canh.png)

| Vào một thư mục | Vào một container | Đọc một file |
| --- | --- | --- |
| ![Thư mục /etc vẽ thành các khối, rộng theo dung lượng](docs/thu-muc.png) | ![Container với tiến trình, log, volume và các lớp image](docs/container.png) | ![Nội dung file cấu hình nginx cùng metadata](docs/file.png) |

## Xem thử không cần server

Mở `ui/dist/index.html` sau khi build. Trang này chạy offline và có sẵn một phiên ghi lại từ [máy ảo mẫu](samples/vm/README.md), trong đó có nhiều lỗi cố ý để tập điều tra.

## Dùng với server thật

Cần [Rust](https://rustup.rs) 1.89 và [Node.js](https://nodejs.org) 22.12 trở lên để build. Hãy thử trên máy ảo của bạn trước, và chỉ soi server bạn được phép.

    cd ui && npm ci && npm run build && cd ..
    cargo build --release -p xray

    ./target/release/xray open user@10.0.0.5 --accept-new

| Lệnh | Để làm gì |
| --- | --- |
| `xray open user@host` | Mở giao diện 3D, bấm tới đâu đọc tới đó |
| `xray scan user@host` | Quét một lần, in ra JSON |
| `xray look user@host CHỖ` | Đọc kỹ một chỗ, in ra JSON |
| `xray record user@host -o FILE` | Ghi lại cả phiên để xem lúc không có mạng |
| `xray script [CHỖ]` | In ra đúng đoạn script sẽ gửi lên server, để bạn đọc trước |

`CHỖ` là một trong: `os`, `net`, `cpu`, `mem`, `disk:sda`, `nic:eth0`, `mnt:/data`, `dir:/etc`, `file:/etc/hosts`, `size:/var`, `big:/`, `grep:/etc:6379`, `pid:1`, `svc:nginx.service`, `ctr:TÊN`, `port:tcp:public:443`, `peer:10.0.0.5`.

**Đăng nhập** bằng ssh-agent, khóa trong `~/.ssh`, `-i KHÓA`, hoặc `--password` để gõ mật khẩu (chỉ giữ trong RAM). Chưa hỗ trợ máy trung gian (bastion).

**Quyền.** Tài khoản thường vẫn dùng được, chỗ nào không đọc được thì ghi rõ là thiếu quyền. `--sudo` đọc bằng quyền root qua sudo, và server sẽ ghi việc đó vào log sudo như bình thường.

## Những điều nên biết

- Mật khẩu, khóa và token bị che trước khi lên màn hình. Không chắc bắt được hết, nên xem lại file phiên trước khi gửi cho ai. `--raw` tắt việc che.
- Mỗi lệnh có giới hạn thời gian và chạy ở mức ưu tiên thấp nhất. Những phép đo phải đi qua nhiều file (dung lượng thư mục, file nặng nhất) chỉ chạy khi bạn bấm.
- Tốc độ CPU, mạng và ổ đĩa được đo trong khoảng nửa giây tới một giây, nên chỉ là một khoảnh khắc.
- Đọc file có thể làm server cập nhật giờ "đọc gần nhất" của file đó. Với quyền root, xray đọc theo cách không chạm vào giờ này.

## Cấu trúc

- `crates/core`: các script chỉ đọc, bộ phân tích, luật chấm điểm, phần che mật khẩu
- `crates/cli`: kết nối SSH, lệnh `xray`, máy chủ nhỏ trên `127.0.0.1` cho giao diện
- `ui`: cảnh 3D, trình đọc file và log, bảng, các bài điều tra (React, Three.js)
- `samples`: phiên ghi sẵn và cách dựng máy ảo mẫu

`cargo test` chạy các kiểm tra, dùng câu trả lời thật của máy ảo mẫu. Một kiểm tra đi qua mọi script để chắc rằng chúng không ghi gì lên server.

## Chưa có

Terminal, các thao tác thay đổi server (khởi động lại service, sửa file cấu hình), so sánh hai lần quét, xuất Blueprint PNG/SVG, bản cài đặt cho máy tính.
