# PROGRESS

## Baseline, 2026-12-29 (commit 2139f24, trước khi bắt đầu v1.0)

| Kiểm tra | Kết quả |
| --- | --- |
| `cargo test --locked` | 36 qua, 0 lỗi |
| `cargo clippy --all-targets -- -D warnings` | **6 lỗi** trong `xray-core` |
| `cargo fmt --check` | **384 chỗ lệch**, chưa có `rustfmt.toml` |
| `tsc --noEmit` | sạch |
| `npm run build` | sạch, một file HTML 2,6 MB (1,3 MB khi nén) |
| Release binary Linux | 10,4 MB |

**Đã chạy được**: quét và đọc sâu qua SSH thật, cảnh 3D, bảy bài điều tra, ghi phiên. 39 kiểm tra bằng trình duyệt đều qua.
Quét máy 111 tiến trình + 5 container: 0,8 giây, 45 KB, 199 ms CPU của server. Máy 1.608 tiến trình, 23.129 socket: 1,4 giây, 1,6 MB, 741 ms CPU.

**Làm dở hoặc chưa có**: chỉ nối bằng dòng lệnh, chưa có màn hình kết nối, hồ sơ, bastion, OTP; chưa lưu lịch sử, chưa so sánh,
chưa xuất ảnh; chưa có terminal, sửa file; chưa có bản desktop; chưa có CI. Mới thử trên Ubuntu 24.04 và Alpine.

**Điểm yếu đã biết**: thiếu `ss` thì mất hẳn phần mạng (Alpine, máy cũ); `ss -H` không có trên iproute2 đời cũ;
host key dạng certificate bị từ chối; `ui/src/main.tsx` ôm quá nhiều việc.

## Nhật ký

- **A1** xong. Clippy 0 lỗi, định dạng một kiểu, 36 test vẫn qua.
- **Pha 2** xong. Kết quả nghiên cứu ở `RESEARCH.md`, thêm vào TASKS: dấu vân tay cấu hình, đo tốc độ vẽ, gom khối, điều tiết terminal.
