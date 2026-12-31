# TASKS: từ 0.1 tới v1.0

Làm từ trên xuống. Một task chỉ được đánh dấu xong khi test, clippy và phần kiểm chứng thật của nó đều qua.

## A. Nền
- [x] A1. Clippy sạch với `-D warnings`, một kiểu định dạng cho Rust (`rustfmt.toml`)
- [x] A2. Tách `crates/engine` khỏi CLI: SSH, phiên, một bộ API dùng chung cho trình duyệt và desktop
- [x] A3. Giao diện: tách `main.tsx`, một lớp gọi API duy nhất, thêm lint và unit test cho phần thuần tính toán
- [x] A4. CI: test, clippy, typecheck cho pull request; bấm chạy tay thì build, cài, dùng thử bản Windows rồi để lại bản phát hành nháp

## B. Chạy đúng trên nhiều distro
- [x] B1. Ma trận container có sshd thật: Ubuntu, Debian, Rocky, CentOS 7, Alpine; user root, sudo, không quyền
- [x] B2. Đường lui khi thiếu `ss`, thiếu cờ `-H`, thiếu `ip`, thiếu `journalctl`, `timeout` đời cũ
- [x] B3. `hidepid`, không có quyền Docker, shell bị khóa, server không phải Linux: báo rõ, không văng
- [x] B4. Đo tốc độ, dung lượng, timeout và dấu vết để lại trên từng distro, ghi vào `PROGRESS.md`
- [x] B5. Thêm các distro mới ra: Ubuntu 26.04, Debian 13, Rocky 10, Amazon Linux 2023, openSUSE Leap 15.6 và 16.0

## C. Kết nối
- [x] C1. Đăng nhập từng bước có hỏi đáp: host key, passphrase, mật khẩu, OTP, sudo
- [x] C2. Đọc `~/.ssh/config`: Host, HostName, User, Port, IdentityFile, ProxyJump, ProxyCommand, Include
- [x] C3. Tối đa 4 kênh, tự giảm khi server siết `MaxSessions`, tự nối lại, hủy được giữa chừng
- [x] C4. Màn hình kết nối: hồ sơ đã lưu, nhãn production, danh sách từ ssh config, phiên mẫu

## D. Lịch sử và so sánh
- [x] D1. SQLite: lưu mỗi lần quét đã che bí mật, tự tỉa bớt bản cũ, ghim, đặt tên, xóa
- [x] D2. Bộ so sánh trong core và lệnh `xray diff`; thêm nhóm "dấu vân tay" vào lần quét (user, nhóm, khóa SSH, cron, sudoers, sshd, gói cài đặt)
- [x] D3. Giao diện: dòng thời gian, chọn hai lần quét, làm nổi trên cảnh 3D và trong danh sách

## E. Đọc nhanh và xuất
- [x] E1. Bản vẽ 2D của cùng dữ liệu, tự dùng khi máy không có WebGL
- [x] E2. Xuất PNG của cảnh 3D, Blueprint SVG và PNG, JSON ẩn danh nhất quán
- [x] E3. Lọc, làm mờ, góc nhìn sẵn, nhãn không chồng nhau với 300 tới 500 khối; gom phần không có vấn đề khi quá đông
- [x] E4. Đo tốc độ vẽ thật và mời chuyển sang 2D khi chậm; kiểm tra không rò rỉ bộ nhớ khi đổi cảnh nhiều lần

## F. Thao tác
- [x] F1. Cổng Chỉ xem / Thao tác ở engine, nhật ký thao tác trong máy
- [x] F2. Terminal xterm.js trên cùng kết nối, cảnh tự cập nhật sau mỗi lệnh, không đụng `.bashrc`, có điều tiết khi output quá nhanh
- [x] F3. Sửa file: xem trước khác biệt, chống ghi đè người khác, kiểm tra cú pháp, hoàn tác
- [x] F4. Điều khiển service, container, tiến trình có xác nhận và hiện đúng lệnh sẽ chạy

## G. Đóng gói cho Windows
- [x] G1. Vỏ Tauri 2: IPC, hộp thoại lưu file, icon, hỏi trước khi đóng, phóng to chữ
- [x] G2. Bản cài Windows (.exe) và binary `xray.exe` chạy thẳng không cần cài
- [x] G3. Phần riêng của Windows: khóa `.ppk` của PuTTY, ssh-agent và Pageant, file cấu hình có BOM và CRLF, tên người dùng có dấu, chuột phải để dán, phím của trình duyệt không cướp phím của terminal, không nháy cửa sổ console
- [x] G4. Mở bản cài trên Windows thật và chạy hết luồng lõi
- [x] G5. Kiểm toán bảo mật: dấu vết trên server, bí mật trong SQLite và file xuất, trần thời gian và dung lượng
- [x] G6. README đầy đủ, dọn code thừa, Release Report

## H. Tự soi lại như người trực lúc 3 giờ sáng
- [x] H1. Server quá tải, lệnh treo giữa chừng, quá đông kết nối: nói "chưa đọc hết", không bao giờ nói "không có"
- [x] H2. Lỗi bên trong app hay giao diện hiện thành lời, không để nút bấm chờ mãi hay cửa sổ trắng
- [x] H3. Server cho vào rất chậm: chờ như `ssh`, một lần đăng nhập, nói rõ đang chờ gì
- [x] H4. Ổ mạng đã chết: lần quét chỉ ra ổ nào không trả lời, bấm vào thì biết ngay ai đang kẹt và cách gỡ, không đi qua ổ đó
- [x] H5. Server không mở thêm được tiến trình nào (Cannot fork): nói đúng như vậy thay vì "không được phép chạy lệnh"
- [x] H6. Server không còn lệnh `last`, sshd ghi log bằng tên khác, `sudo` viết lại: vẫn trả lời đúng ai đã vào máy, ai dò mật khẩu
- [x] H7. Bảy bài điều tra: bước nào chưa đọc được thì nói là chưa biết chắc và vì sao, không nói là không có gì
- [x] H8. Ai có quyền cao: đọc luật của sudo (cả `/etc/sudoers.d`), không chỉ nhìn nhóm
- [x] H9. Server không có lệnh `ss`: bấm vào port, máy bên ngoài, service, tiến trình hay card mạng vẫn có câu trả lời, đọc từ bảng của kernel
- [x] H10. Ô tìm: gõ số rồi Enter là mở port, không mở nhầm tiến trình trùng số. Phần nào chưa đọc được thì ghi "?", không ghi 0
