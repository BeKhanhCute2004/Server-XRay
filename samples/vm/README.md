# Máy ảo mẫu

Một máy ảo Ubuntu thật, dựng riêng để thử xray và để ghi dữ liệu cho bản xem thử. Tên miền, IP, mật khẩu, đơn hàng trong đó đều đặt ra cho vui, không thuộc về ai.

Cần một máy Linux có quyền root, khoảng 10 GB trống, `debootstrap`, `qemu-system-x86`, `docker`, Python 3. Không cần KVM, nhưng có thì nhanh hơn nhiều.

1. `sudo ./1-rootfs.sh` tải Ubuntu 24.04 và cài nginx, PostgreSQL, Redis, Docker, Postfix.
2. Build các image mẫu từ `apps/Dockerfile` (target `service`, `resizer`, `shipper`), rồi `sudo ./2-configure.sh` đặt cấu hình, ứng dụng mẫu và những lỗi cố ý.
3. `sudo ./3-boot.sh` tạo ổ đĩa, bật máy bằng QEMU trên mạng riêng 10.20.0.0/24, không có đường ra Internet.
4. `sudo ./4-clients.sh` tạo năm máy khách giả: load balancer, văn phòng, máy lưu trữ, bản sao database, và một máy lạ dò mật khẩu SSH.
5. `sudo ./5-people.sh` cho hai người đăng nhập làm việc bình thường. `apps/backdate.sh` chạy trong máy ảo để file có tuổi như một server đã dùng lâu.
6. `sudo ./6-record.sh` ghi lại một phiên đi khắp máy và đóng gói vào `samples/session.json.gz`, là dữ liệu nằm sẵn trong giao diện.

## Những lỗi cố ý

| Chuyện gì | Tìm thấy ở đâu |
| --- | --- |
| `/data` đầy 93%, phần lớn là file backup cũ | phân vùng `/data`, thư mục `backup/pg` |
| 3,1 GB bị giữ bởi file log đã xóa | `/data`, mục "File đã xóa mà chưa nhả chỗ" |
| Backup hằng đêm hỏng vì thiếu chỗ | service `backup-nightly` |
| `image-resizer` khởi động lại liên tục | container `image-resizer` |
| `search-index` bị kill vì vượt giới hạn RAM | service `search-index`, RAM |
| Redis mở ra mọi địa chỉ, firewall có luật mở từ một lần debug | port 6379 |
| Chứng chỉ HTTPS sắp hết hạn | port 443 |
| Một máy lạ dò mật khẩu SSH | máy `10.20.0.99` |
| Một container được giao quyền điều khiển cả Docker | container `log-shipper` |
| Một job migrate bị kill giữa chừng | container `migrate-2026-12` |
