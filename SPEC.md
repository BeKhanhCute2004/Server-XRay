# SPEC: server-xray v1.0

Tài liệu này mô tả đúng sản phẩm v1.0: đang có gì, sẽ có gì, và những luật không được phá.
Việc còn lại nằm ở `TASKS.md`, tiến độ ở `PROGRESS.md`, lý do chọn ở `DECISIONS.md`.

## 1. Sản phẩm là gì

Bộ đồ nghề mang theo cho người làm system: nối SSH vào một server Linux, thấy ngay cả máy bằng một cảnh 3D,
bấm từ toàn cảnh xuống tới từng file, so sánh hai thời điểm, rồi thao tác khi cần. Không cài gì lên server.
Không phải hệ thống giám sát như Zabbix hay Prometheus: không chạy nền, không thu thập liên tục.

## 2. Luồng lõi

1. Mở app, chọn server (từ `~/.ssh/config`, hồ sơ đã lưu, hoặc gõ `user@host`).
2. Xác nhận host key ở lần đầu, đăng nhập bằng agent, khóa, mật khẩu hoặc mã OTP, qua bastion nếu có.
3. Quét một lần, dưới 5 giây trong mạng nội bộ, ra cảnh 3D và điểm sức khỏe.
4. Bấm vào từng phần để đi sâu: ổ đĩa, thư mục, nội dung file, service, container, tiến trình, port, mạng, log.
5. Mỗi lần quét được lưu vào máy mình. Chọn hai lần để thấy cái gì mới, cái gì mất, cái gì đổi.
6. Xuất Blueprint (PNG, SVG) hoặc JSON, có tùy chọn che IP, hostname, tên miền, user.
7. Cần sửa thì tự bật chế độ Thao tác: terminal, sửa file, điều khiển service, container, tiến trình.

## 3. Luật không được phá

| Luật | Con số hoặc cách kiểm |
| --- | --- |
| Không để lại gì trên server | Script đi qua stdin của SSH, không ghi file, không chạy nền. Kiểm bằng so sánh file và tiến trình trước, sau |
| Mặc định chỉ đọc | Engine từ chối mọi lệnh ghi và terminal khi phiên chưa bật Thao tác. Kiểm ở engine, không chỉ ở giao diện |
| Không làm nặng server | `nice -n 19`, mỗi lệnh có giới hạn thời gian, tối đa 4 kênh SSH cùng lúc kể cả terminal, một lần quét dưới 0,5 giây CPU trên máy cỡ vừa |
| Luôn có trần | Một lệnh 2 giây (chờ lâu: 10), một lần quét 20 giây, một lần đọc sâu 40 giây, kết quả tối đa 16 MB |
| Dữ liệu ở máy mình | Không gửi đi đâu, không telemetry, không tự cập nhật ngầm |
| Không lưu mật khẩu | Mật khẩu SSH, sudo, passphrase, OTP chỉ nằm trong RAM. Hồ sơ không có trường mật khẩu |
| Che bí mật trước khi lưu | Mọi thứ vào SQLite, file phiên hay file xuất đều đã đi qua bộ che |
| Thiếu quyền vẫn chạy | Phần đọc được vẫn vẽ đủ, phần thiếu có nhãn "Thiếu quyền đọc chi tiết" |

## 4. Kiến trúc

```
crates/core      thuần tính toán, không I/O: script gửi lên server, parse, che bí mật, chấm điểm,
                 so sánh hai lần quét, ẩn danh khi xuất
crates/engine    SSH (đăng nhập, bastion, kênh, terminal), phiên, SQLite, thao tác ghi, một bộ API duy nhất
crates/cli       lệnh `xray`: quét, so sánh, ghi phiên trong terminal; `xray open` mở giao diện trong trình duyệt
desktop          vỏ Tauri 2, gọi thẳng engine, không mở port nào
ui               React + three.js, một file HTML, dùng chung cho desktop và trình duyệt
tests/e2e        ma trận container thật và kịch bản trình duyệt
samples          phiên mẫu và cách dựng lại máy ảo mẫu
```

Một API cho mọi vỏ: giao diện gọi `call(phương thức, tham số)`. Trên desktop nó đi qua IPC của Tauri,
trên trình duyệt nó đi qua HTTP ở 127.0.0.1 kèm khóa phiên ngẫu nhiên. Terminal là một luồng byte hai chiều riêng.

### Dữ liệu
- `Snapshot` (schema 3): host, nhóm đọc được, node, edge, sức khỏe. Khoảng 45 KB cho máy cỡ vừa.
- `Detail`: kết quả đọc sâu một chỗ: facts, notes, parts (bảng hoặc văn bản).
- SQLite ở thư mục dữ liệu của user, quyền 0600: hồ sơ, các lần quét (nén), nhật ký thao tác.

### Kết nối
- Một kết nối SSH cho mỗi server, dùng chung cho quét, đọc sâu và terminal.
- Host key đối chiếu với `known_hosts`. Lạ thì hỏi, đã đổi thì từ chối.
- Rớt mạng thì tự nối lại với cách đăng nhập đang giữ trong RAM.

## 5. Phạm vi

**Đang có (bản 0.1, nhánh `main`)**: quét chỉ đọc, cảnh 3D, đi sâu 17 loại chỗ, bảy bài điều tra, che bí mật khi đọc,
phiên ghi lại để xem lúc không có mạng, lệnh `xray` cho terminal, `xray open` trong trình duyệt.

**Thêm trong v1.0**: màn hình kết nối và hồ sơ, `~/.ssh/config`, bastion, OTP, lịch sử SQLite, so sánh hai lần quét,
bản vẽ 2D và xuất PNG/SVG/JSON ẩn danh, terminal cập nhật cảnh sau mỗi lệnh, chế độ Thao tác có rào chắn,
app desktop Tauri, kiểm thử trên nhiều distro thật.

**Không nằm trong v1.0**: giám sát liên tục và cảnh báo, server Windows hoặc macOS làm đích, Kubernetes ở mức cụm,
chạy một lệnh trên nhiều server cùng lúc, tự cập nhật app, ký số bản cài.

## 6. Hỗ trợ
- Server đích: Linux có `sh`, `awk`, `sed`. Mục tiêu kiểm thật: Ubuntu, Debian, Rocky/Alma, CentOS 7, Alpine.
- Máy chạy app: Linux, Windows, macOS.
