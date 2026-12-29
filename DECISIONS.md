# DECISIONS

Mỗi mục: chọn gì, vì sao, đổi lại mất gì.

1. **Nhánh `agent/release-v1`, không đụng `main`.** Mỗi task xong mới commit và đẩy nhánh. Gộp vào `main` là việc của chủ repo.
2. **Một engine, hai vỏ.** SSH, SQLite và thao tác nằm trong `crates/engine`; desktop gọi qua IPC, trình duyệt gọi qua 127.0.0.1.
   Giữ được bản chạy trong trình duyệt cho máy Linux có đồ họa trục trặc, và kiểm thử tự động chạy trên đúng code của bản desktop.
3. **Định dạng Rust rộng 150 cột.** Code có nhiều bảng dữ liệu một dòng; 100 cột mặc định làm nó dài gấp rưỡi mà khó đọc hơn.
