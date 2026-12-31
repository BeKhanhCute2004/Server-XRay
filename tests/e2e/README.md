# Kiểm chứng trên server thật

Cần Linux, Docker và Node.js 22.12 trở lên; các bộ bấm giao diện cần thêm Playwright. Mọi server test đều là container trên máy bạn, không đụng server nào khác.

```sh
sh tests/e2e/up.sh                       # dựng 19 distro, mỗi cái có systemd (hoặc OpenRC), user, lỗi giả lập và sshd thật
(cd ui && npm ci && npm run build)
cargo build --release -p xray
node tests/e2e/matrix.mjs                # chạy hết, in bảng Markdown. Thêm tên để chạy riêng: matrix.mjs alpine centos7
sh tests/e2e/up.sh down                  # dọn
```

Chạy từ thư mục gốc của repo, mỗi lúc một bộ, vì các bộ dùng chung một thư mục home tạm.

| Bộ | Kiểm gì |
| --- | --- |
| `tests/e2e/matrix.mjs` | Quét và đọc sâu trên 19 distro, bằng root và user thường. So file và tiến trình trên server trước và sau, tìm bí mật giả trong kết quả |
| `tests/e2e/connect.mjs` | Mọi cách đăng nhập, sudo, bastion, rớt kết nối, `xray open`; sshd và sudo riêng của Ubuntu 26.04 |
| `tests/e2e/diff.mjs` | Thay đổi server thật rồi so hai lần quét |
| `tests/e2e/hard.mjs` | Ổ mạng đã chết, Docker treo, lệnh treo giữa chừng, đường truyền chậm, thiếu quyền, `hidepid`, tài khoản hết chỗ cho tiến trình mới, máy có 1.500 tiến trình và 6.000 đầu kết nối |
| `tests/e2e/operate.mjs` | Cổng thao tác, nút bấm, sửa file, terminal |
| `tests/ui/page.mjs`, `tests/ui/view.mjs` | Trang mở từ file với máy mẫu: cảnh 3D, bản vẽ 2D, lọc, xuất file |
| `tests/ui/connect.mjs`, `tests/ui/history.mjs`, `tests/ui/operate.mjs` | Bấm giao diện trong trình duyệt với server thật |
| `tests/ui/desk.mjs` | Nhiều server cùng mở: danh sách, nhóm, tìm, đổi qua lại, terminal chạy song song |
| `tests/ui/map.mjs` | Bản đồ nhiều server, với kết nối thật giữa hai server |
| `tests/ui/pair.mjs` | So hai server, từ toàn cảnh tới từng dòng trong file |
| `tests/ui/kube.mjs` | Cụm Kubernetes hai node, từ cả cụm tới terminal trong một container. Dựng cụm bằng `sh tests/e2e/kube.sh` sau `up.sh`, mất khoảng một phút |
| `tests/ui/desktop.mjs` | App trong cửa sổ của nó, bằng bàn phím, chuột và clipboard thật. Trên Windows thì xem `.github/workflows/windows.yml` |

Biến môi trường: `XRAY` là đường dẫn tới lệnh `xray`, `PLAYWRIGHT` là thư mục của gói Playwright, `CHROMIUM` là đường dẫn tới trình duyệt.
`BOX` chọn server khác cho `hard.mjs` và `operate.mjs`, ví dụ `BOX=ubuntu2604 node tests/e2e/hard.mjs`.

Mật khẩu và khóa trong thư mục này chỉ dùng cho các container đó.
