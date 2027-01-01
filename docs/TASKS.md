# TASKS

Mọi việc của server-xray, từ bản thử tới v2.0. Một việc chỉ được đánh dấu xong khi test, clippy và phần kiểm chứng thật của nó đều qua.
Kết quả đo của từng việc nằm ở `PROGRESS.md`, theo cùng ký hiệu.

## Còn lại

Không có lỗi nào phải bỏ lại. Năm việc dưới đây chỉ làm được khi có đúng máy hoặc đúng giấy tờ:

| | Việc | Vì sao chưa làm được | Đã làm gì thay | Cần gì để xong |
| --- | --- | --- | --- | --- |
| P1 | Đo tốc độ cảnh 3D trên card đồ họa thật | Máy build và máy thử Windows đều không có card, phải vẽ bằng CPU | Đo bằng CPU, giao diện v2.0: 14 hình mỗi giây với 503 mục, 9 lệnh vẽ. Chậm quá thì app mời sang bản vẽ 2D | Mở app trên máy có card, bấm Việc khác rồi Đo độ mượt trên máy này |
| P2 | Chạy trên Windows 10 và Windows 11 bản để bàn | GitHub Actions chỉ có Windows Server 2025, cùng nền với Windows 11 24H2 | Cài, dùng, gỡ tự động trên đó | Cài thử trên một máy Windows 10 và một máy Windows 11 |
| P3 | Gõ tiếng Việt bằng UniKey thật | Máy thử không có UniKey | Gửi chữ có dấu vào app đúng theo cách UniKey gửi (`SendInput` Unicode) | Gõ thử trong terminal và trình sửa file |
| P4 | Ký số bản cài để Windows không hỏi "Run anyway", và để Smart App Control của Windows 11 không chặn hẳn | Cần mua chứng chỉ đứng tên một người hoặc một công ty | README nói rõ từng cảnh báo và cách xử lý, trang phát hành có mã SHA-256 để đối chiếu | Mua chứng chỉ, nếu muốn đưa app cho người khác dùng hoặc máy mình đang bật Smart App Control |
| P5 | Soi Windows Server 2016 và 2019 thật | GitHub Actions chỉ còn máy 2022 và 2025 | Script chỉ dùng cú pháp của PowerShell 5.1, có sẵn trên cả hai bản đó. Lệnh nào máy không có thì phần đó báo là không có, các phần khác vẫn đọc | Thử trên một máy 2016 và một máy 2019 |

Chưa làm vì chưa cần: thiết bị mạng (switch, router, firewall), nhập danh sách từ PuTTY hay MobaXterm.

## Đã xong ở v1.0

### A. Nền
- [x] A1. Clippy sạch với `-D warnings`, một kiểu định dạng cho Rust (`rustfmt.toml`)
- [x] A2. Tách `crates/engine` khỏi CLI: SSH, phiên, một bộ API dùng chung cho trình duyệt và desktop
- [x] A3. Giao diện: tách `main.tsx`, một lớp gọi API duy nhất, thêm lint và unit test cho phần thuần tính toán
- [x] A4. CI: test, clippy, typecheck cho pull request; bấm chạy tay thì build, cài, dùng thử bản Windows rồi để lại bản phát hành nháp

### B. Chạy đúng trên nhiều distro
- [x] B1. Ma trận container có sshd thật: Ubuntu, Debian, Rocky, CentOS 7, Alpine; user root, sudo, không quyền
- [x] B2. Đường lui khi thiếu `ss`, thiếu cờ `-H`, thiếu `ip`, thiếu `journalctl`, `timeout` đời cũ
- [x] B3. `hidepid`, không có quyền Docker, shell bị khóa, server không phải Linux: báo rõ, không văng
- [x] B4. Đo tốc độ, dung lượng, timeout và dấu vết để lại trên từng distro, ghi vào `PROGRESS.md`
- [x] B5. Thêm các distro mới ra: Ubuntu 26.04, Debian 13, Rocky 10, Amazon Linux 2023, openSUSE Leap 15.6 và 16.0

### C. Kết nối
- [x] C1. Đăng nhập từng bước có hỏi đáp: host key, passphrase, mật khẩu, OTP, sudo
- [x] C2. Đọc `~/.ssh/config`: Host, HostName, User, Port, IdentityFile, ProxyJump, ProxyCommand, Include
- [x] C3. Tối đa 4 kênh, tự giảm khi server siết `MaxSessions`, tự nối lại, hủy được giữa chừng
- [x] C4. Màn hình kết nối: hồ sơ đã lưu, nhãn production, danh sách từ ssh config, phiên mẫu

### D. Lịch sử và so sánh
- [x] D1. SQLite: lưu mỗi lần quét đã che bí mật, tự tỉa bớt bản cũ, ghim, đặt tên, xóa
- [x] D2. Bộ so sánh trong core và lệnh `xray diff`; thêm nhóm "dấu vân tay" vào lần quét (user, nhóm, khóa SSH, cron, sudoers, sshd, gói cài đặt)
- [x] D3. Giao diện: dòng thời gian, chọn hai lần quét, làm nổi trên cảnh 3D và trong danh sách

### E. Đọc nhanh và xuất
- [x] E1. Bản vẽ 2D của cùng dữ liệu, tự dùng khi máy không có WebGL
- [x] E2. Xuất PNG của cảnh 3D, Blueprint SVG và PNG, JSON ẩn danh nhất quán
- [x] E3. Lọc, làm mờ, góc nhìn sẵn, nhãn không chồng nhau với 300 tới 500 khối; gom phần không có vấn đề khi quá đông
- [x] E4. Đo tốc độ vẽ thật và mời chuyển sang 2D khi chậm; kiểm tra không rò rỉ bộ nhớ khi đổi cảnh nhiều lần

### F. Thao tác
- [x] F1. Cổng Chỉ xem / Thao tác ở engine, nhật ký thao tác trong máy
- [x] F2. Terminal xterm.js trên cùng kết nối, cảnh tự cập nhật sau mỗi lệnh, không đụng `.bashrc`, có điều tiết khi output quá nhanh
- [x] F3. Sửa file: xem trước khác biệt, chống ghi đè người khác, kiểm tra cú pháp, hoàn tác
- [x] F4. Điều khiển service, container, tiến trình có xác nhận và hiện đúng lệnh sẽ chạy

### G. Đóng gói cho Windows
- [x] G1. Vỏ Tauri 2: IPC, hộp thoại lưu file, icon, hỏi trước khi đóng, phóng to chữ
- [x] G2. Bản cài Windows (.exe) và binary `xray.exe` chạy thẳng không cần cài
- [x] G3. Phần riêng của Windows: khóa `.ppk` của PuTTY, ssh-agent và Pageant, file cấu hình có BOM và CRLF, tên người dùng có dấu, chuột phải để dán, phím của trình duyệt không cướp phím của terminal, không nháy cửa sổ console
- [x] G4. Mở bản cài trên Windows thật và chạy hết luồng lõi
- [x] G5. Kiểm toán bảo mật: dấu vết trên server, bí mật trong SQLite và file xuất, trần thời gian và dung lượng
- [x] G6. README đầy đủ, dọn code thừa, Release Report

### H. Tự soi lại như người trực lúc 3 giờ sáng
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

## Đã xong ở v2.0

Sửa các màn báo "Không đọc được", làm lại giao diện cho gọn, mở nhiều server cùng lúc, bản đồ nhiều server, so hai máy, thêm Kubernetes và Windows Server.

### I. Không còn màn "Không đọc được" vô cớ
- [x] I1. Script gửi lên server tự bỏ kiểu xuống dòng của Windows, app build từ thư mục nguồn nào cũng chạy
- [x] I2. Lệnh đọc bị đứt giữa chừng thì tự đọc lại một lần, vẫn hỏng thì hiện đúng câu server báo
- [x] I3. Server chậm: giữ phần đã đọc được, phần chưa kịp thì ghi là chưa kịp. Đọc nhẹ chạy ở mức ưu tiên thường, đi qua nhiều file mới nhường CPU
- [x] I4. CI Windows mở mọi chỗ và kiểm trạng thái từng phần, không chỉ mở vài màn

### J. Giao diện
- [x] J1. Nghiên cứu cách trình bày, ghi vào `RESEARCH.md`
- [x] J2. Khung mới: cột server bên trái, chỗ làm việc ở giữa, bảng đọc bên phải, bớt chữ và nút
- [x] J3. Cảnh 3D mới: ít thứ hơn ở mỗi mức nhìn, tới gần mới hiện thêm
- [x] J4. Ô tìm: gõ là tới mọi chỗ, theo tên, port, đường dẫn và theo chủ đề (RAM, cron, tường lửa...), không cần gõ dấu. Tìm server khác thì ở danh sách bên cạnh
- [x] J5. Chú thích trong cảnh không bao giờ đè lên thứ gì, ở mọi góc nhìn và mọi cỡ cửa sổ, nhất là màn laptop 1366x768

### K. Nhiều server
- [x] K1. Mở nhiều server cùng lúc, đổi qua lại không mất chỗ đang xem
- [x] K2. Danh sách bên cạnh: chia nhóm, tìm, trạng thái
- [x] K3. Bản đồ nhiều server: máy nào gọi máy nào, qua port nào, chương trình nào ở hai đầu, chỗ nào gọi mà không ai trả lời, máy nào ngừng thì ảnh hưởng tới đâu
- [x] K4. So hai máy: mẫu so sánh theo chủ đề, hai cột, mở tới đâu đọc tới đó, so được cả thư mục và từng dòng trong file
- [x] K5. Chỗ gọi mà không ai trả lời: lần quét nào cũng phải thấy, kể cả lúc chương trình vừa bỏ cuộc và gọi lại

### L. Kubernetes
- [x] L1. Node: container gom theo pod và namespace, tên thật, trạng thái, log từng container, restart và terminal trong pod
- [x] L2. Cụm: node, workload, service, sự kiện khi máy có `kubectl` dùng được. NodePort và địa chỉ Service chỉ ra pod phía sau
- [x] L3. Có mặt trong bản đồ, so hai máy và so hai lần quét

### M. Windows Server
- [x] M1. Nhận ra Windows khi đăng nhập, quét bằng PowerShell đi qua stdin, không ghi file
- [x] M2. Đọc sâu: CPU, RAM, ổ đĩa, thư mục, file, service, tiến trình, port, mạng, máy ngoài, nhật ký sự kiện
- [x] M3. Thao tác: service, tiến trình, sửa file, terminal
- [x] M4. Kiểm thật trên Windows Server 2022 và 2025
- [x] M5. Máy vừa bật, chưa ai hỏi gì: lần quét đầu tiên cũng phải xong ngay. Phải chờ Windows thì nói rõ là đang chờ gì

### N. Truyền file và chuyển tiếp port
- [x] N1. Tải về (file hoặc cả thư mục), tải lên (bấm nút hoặc kéo thả), có tiến độ, dừng được, trùng tên thì hỏi, hỏng giữa chừng thì file cũ vẫn nguyên
- [x] N2. Chuyển tiếp port từ máy mình vào server hoặc tới máy mà server với tới, chỉ nghe ở 127.0.0.1, mở thẳng web hay Remote Desktop

### O. Giao hàng
- [x] O1. Kiểm thử lại toàn bộ, đo tốc độ và dấu vết trên server
- [x] O2. Tài liệu, phiên bản 2.0.0, bản cài Windows, đẩy nhánh lên GitHub
