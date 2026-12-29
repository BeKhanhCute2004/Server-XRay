# Kiểm chứng trên server thật

Cần Docker. Mọi server test đều là container trên máy bạn, không đụng server nào khác.

```sh
sh tests/e2e/up.sh                 # dựng 13 distro, mỗi cái có systemd (hoặc OpenRC), user, lỗi giả lập và sshd thật
cargo build --release -p xray
node tests/e2e/matrix.mjs          # chạy hết, in bảng Markdown. Thêm tên để chạy riêng: matrix.mjs alpine centos7
node tests/e2e/hard.mjs            # Docker treo, thiếu quyền, hidepid, máy đông
sh tests/e2e/up.sh down            # dọn
```

Mật khẩu và khóa trong thư mục này chỉ dùng cho các container đó.
