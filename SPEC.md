# SPEC: server-xray v2.0

Tài liệu này mô tả đúng sản phẩm v2.0: làm được gì, và những luật không được phá.
Việc còn lại nằm ở `TASKS.md`, kết quả đo ở `PROGRESS.md`, lý do chọn ở `DECISIONS.md`.

## 1. Sản phẩm là gì

Bộ đồ nghề mang theo cho người làm system: nối SSH vào server Linux hoặc Windows Server, thấy ngay cả máy bằng một cảnh 3D,
bấm từ toàn cảnh xuống tới từng file, xem máy nào đang gọi máy nào, so hai máy hay hai thời điểm, rồi thao tác khi cần. Không cài gì lên server.
Không phải hệ thống giám sát như Zabbix hay Prometheus: không chạy nền, không thu thập liên tục.

## 2. Luồng lõi

1. Mở app, chọn server từ danh sách bên cạnh (server đã lưu, tên trong `~/.ssh/config`) hoặc gõ `user@host`. Mở được nhiều server cùng lúc, chia nhóm, tìm, đổi qua lại.
2. Xác nhận host key ở lần đầu, đăng nhập bằng agent, khóa, mật khẩu hoặc mã OTP, qua bastion nếu có.
3. Quét một lần, dưới 5 giây trong mạng nội bộ, ra cảnh 3D và điểm sức khỏe.
4. Bấm vào từng phần để đi sâu: ổ đĩa, thư mục, nội dung file, service, container, pod, tiến trình, port, mạng, log.
5. Bản đồ server ghép các máy đang mở lại: máy nào gọi máy nào, qua port nào, chương trình nào, chỗ nào gọi mà không ai trả lời.
6. So hai máy cạnh nhau theo chủ đề, bấm chủ đề nào mới đọc chủ đề đó, xuống tới từng dòng trong từng file. Có mẫu sẵn và mẫu tự tạo.
7. Mỗi lần quét được lưu vào máy mình. Chọn hai lần để thấy cái gì mới, cái gì mất, cái gì đổi.
8. Xuất ảnh, bản vẽ (PNG, SVG) hoặc JSON, có tùy chọn đổi tên server, người dùng, IP, tên miền thành tên giả.
9. Tải file hoặc cả thư mục về máy mình, mở một port của server ra máy mình.
10. Cần sửa thì tự bật chế độ Thao tác: terminal, sửa file, tải file lên, điều khiển service, container, tiến trình.

## 3. Luật không được phá

| Luật | Con số hoặc cách kiểm |
| --- | --- |
| Không để lại gì trên server | Script đi qua stdin của SSH, không ghi file, không chạy nền. `matrix.mjs` và `winserver.mjs` so file và tiến trình trước, sau, kể cả khi ngắt giữa chừng. Hai ngoại lệ: một câu `stat` chờ ổ FUSE đã chết, kernel không cho dừng nó; và file tạm nằm cạnh file đang tải lên, tự mất khi tải xong, bấm dừng hay rớt mạng (xem `DECISIONS.md`) |
| Mặc định chỉ đọc | Engine từ chối mọi lệnh ghi, tải lên và terminal khi phiên chưa bật Thao tác. Kiểm ở engine, không chỉ ở giao diện. Có test đọc từng script để chắc không có lệnh ghi nào |
| Không làm nặng server | Tối đa 4 kênh SSH cùng lúc cho mỗi server kể cả terminal. Quét dưới 0,5 giây CPU trên máy Linux cỡ vừa. Phép đo đi qua nhiều file chỉ chạy khi người dùng bấm, và chạy với `nice -n 19` |
| Luôn có trần | Bắt tay SSH 45 giây, mỗi bước đăng nhập 75 giây, một lệnh 2 giây (chờ lâu: 10), một lần quét 20 giây (chờ lâu: 60), một lần đọc sâu 40 giây, kết quả tối đa 16 MB, file sửa được tới 1 MB. Truyền file không giới hạn dung lượng, dừng khi đứng yên 90 giây |
| Dữ liệu ở máy mình | Không gửi đi đâu, không telemetry, không tự cập nhật ngầm. App desktop chỉ mở port khi người dùng bấm chuyển tiếp port, và chỉ ở 127.0.0.1 |
| Không lưu mật khẩu | Mật khẩu SSH, sudo, passphrase, OTP chỉ nằm trong RAM. Hồ sơ không có trường mật khẩu, và gõ `user:mật_khẩu@host` thì bị từ chối |
| Che bí mật trước khi lưu | Mọi thứ vào SQLite, file phiên hay file xuất đều đã đi qua bộ che. Nội dung terminal và nội dung file đang sửa không được lưu ở đâu cả. File tải về thì nguyên văn, vì người dùng xin đúng file đó |
| Thiếu quyền vẫn chạy | Phần đọc được vẫn vẽ đủ, phần thiếu có nhãn nói rõ thiếu gì và làm sao để đọc được |
| Chưa đọc được thì không nói là không có | Chỗ đang xem, phép so sánh, bản đồ và bảy bài điều tra đều ghi "chưa biết chắc" kèm lý do khi một phần bị thiếu quyền, hết giờ hoặc bị cắt |

## 4. Kiến trúc

```
crates/core      thuần tính toán, không I/O: script gửi lên server, parse, che bí mật, chấm điểm,
                 so sánh hai lần quét, kiểm tra và sinh lệnh thao tác. Phần của Windows nằm trong src/win
crates/engine    SSH (đăng nhập, bastion, kênh, terminal), phiên, SQLite, cổng thao tác, truyền file,
                 chuyển tiếp port, một bộ API duy nhất
crates/desktop   app Windows: cửa sổ Tauri 2, gọi thẳng engine
crates/cli       lệnh `xray`: quét, so sánh, ghi phiên; `xray open` mở giao diện trong trình duyệt
ui               React + three.js, một file HTML, dùng chung cho app và trình duyệt
tests/e2e        19 server Linux trong container, cụm Kubernetes hai node, Windows Server; kịch bản đăng nhập,
                 quét, so sánh, thao tác, truyền file
tests/ui         bấm giao diện thật, trong trình duyệt và trong cửa sổ app
samples          phiên mẫu và cách dựng lại máy ảo mẫu
```

Một API cho mọi vỏ: giao diện gọi `call(phương thức, tham số)`. Trong app nó đi qua IPC của Tauri,
trong trình duyệt nó đi qua HTTP ở 127.0.0.1 kèm khóa phiên ngẫu nhiên. Chữ của terminal cũng đi đường này:
engine giữ 1 MB gần nhất, trang hỏi phần nó chưa có.

### Dữ liệu
- `Snapshot` (schema 3): host, nhóm đọc được, node, edge, máy này đang nói chuyện với ai (`talks`), dấu vân tay cấu hình, sức khỏe. 11 tới 50 KB cho máy cỡ vừa.
- `Detail`: kết quả đọc sâu một chỗ: facts, notes, parts (bảng hoặc văn bản). Chỗ được gọi bằng một cái tên có đầu ngữ:
  `svc:`, `proc:`, `port:`, `ctr:`, `dir:`, `file:`, `fs:`, `peer:`... Vài tên không ứng với khối nào trong cảnh mà là một câu hỏi: `cmp:CHỦ_ĐỀ` (đọc để so hai máy), `kube` (cả cụm), `big:` (cái gì chiếm chỗ), `find:` (tìm chữ).
- `Diff`: thay đổi giữa hai `Snapshot`, xếp theo mức nghiêm trọng. Thứ gì một trong hai lần không đọc được thì ghi chú, không báo là thay đổi.
- `%APPDATA%\server-xray`: `xray.db` (hồ sơ, các lần quét đã nén, nhật ký thao tác) và `choices.json` (cỡ chữ, chiều cao terminal, nhóm đang gập, mẫu so sánh...).

### Kết nối
- Một kết nối SSH cho mỗi server, dùng chung cho quét, đọc sâu, terminal, truyền file và chuyển tiếp port. Mỗi server một phiên riêng, server này đứng không làm server kia đứng theo.
- Host key đối chiếu với `known_hosts` và `known_hosts2` của OpenSSH. Lạ thì hỏi, đã đổi thì từ chối.
- Rớt mạng thì tự nối lại với cách đăng nhập đang giữ trong RAM.
- Khóa: OpenSSH, PEM, PuTTY `.ppk` 2 và 3, ssh-agent của Windows, Pageant.

### Thao tác
- Cổng đóng khi mở server, mỗi server một cổng riêng. Server production phải gõ lại tên. Để yên 30 phút không có terminal nào thì tự đóng.
- Nút bấm chỉ chạy được lệnh do engine sinh ra, và lệnh luôn hiện ra trước khi chạy.
- Sửa file: xem khác biệt, từ chối nếu file vừa bị người khác sửa, kiểm tra cú pháp sau khi ghi và tự trả lại nếu sai, hoàn tác từ RAM.
- Tải lên: file mới tới đủ rồi mới thay chỗ file cũ, giữ nguyên quyền và chủ của file cũ. Trùng tên thì hỏi. Dừng giữa chừng thì file cũ còn nguyên.
- Sau mỗi lệnh thì cảnh tự quét lại và đánh dấu chỗ thay đổi.

### Windows Server
- Server cần có OpenSSH Server. Script viết cho Windows PowerShell 5.1, đi qua stdin, không đổi ExecutionPolicy, không tắt hay né phần mềm bảo mật.
- Cùng một bộ `Snapshot` và `Detail` với Linux, nên cảnh, bản đồ, so sánh, lịch sử và xuất file dùng chung. Khác ở chỗ đọc: service, IIS, SQL Server, Windows Firewall, Event Log, Task Scheduler, bản vá, người dùng và nhóm.
- Tài khoản không thuộc nhóm Administrators vẫn quét được phần Windows cho xem.

### Kubernetes
- Đọc từ chính node qua bộ chạy container và các luật mạng của node, không cần `kubectl` hay file cấu hình của cụm. Có chìa khóa của cụm thì màn cụm hiện thêm phần của các node khác.
- Restart là dừng đúng container đó để kubelet dựng lại. App không sửa Deployment hay đối tượng nào của cụm.

## 5. Không nằm trong v2.0

Giám sát liên tục và cảnh báo, thiết bị mạng (switch, router, firewall), macOS làm đích, chạy một lệnh trên nhiều server cùng lúc,
nhập danh sách từ PuTTY hay MobaXterm, tự cập nhật app, ký số bản cài, bản cài cho Linux và macOS.

## 6. Hỗ trợ
- Server Linux có `sh`, `awk`, `sed`. Đã kiểm thật: Ubuntu 16.04 tới 26.04, Debian 10 tới 13, Rocky 8 tới 10, CentOS 7, Amazon Linux 2023, openSUSE Leap 15.6 và 16.0, Alpine 3.20 và 3.25.
- Windows Server có OpenSSH Server. Đã kiểm thật: 2022 (OpenSSH 8.1) và 2025 (OpenSSH 9.5). Bản 2016 và 2019 dùng cùng PowerShell 5.1 nhưng chưa thử trên máy thật.
- Kubernetes: node có `crictl`, kube-proxy kiểu iptables hoặc nftables. Đã kiểm thật: bản 1.34 với containerd 2.1, cụm hai node dựng bằng kubeadm, kube-proxy kiểu iptables.
- Máy chạy app: Windows 10 và 11, 64-bit. Code vẫn build được trên Linux vì các bộ kiểm thử chạy ở đó.
