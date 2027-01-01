# PROGRESS

Đã làm gì và đo được gì, mới nhất ở trên. Ký hiệu như J5, A1 là tên việc trong `TASKS.md`.

## v2.0

- **I1, I2, I3** xong. Hai script `cpu.sh`, `mem.sh` lấy từ thư mục nguồn trên Windows bị xuống dòng kiểu CRLF nên màn CPU và RAM báo "Không đọc được" dù gõ tay vẫn chạy. Giờ bộ gửi tự bỏ ký tự đó, đứt giữa chừng thì đọc lại, hỏng thì hiện đúng câu server báo.
  Đo trên server kịch CPU: màn RAM từ 19 giây còn 1,4 giây.
- **J1 tới J4** xong. Khung mới, cảnh 3D mới, bản vẽ 2D cùng kiểu, nền sáng và tối, tìm theo chủ đề. Nguồn tham khảo ở mục 5 của `RESEARCH.md`, lý do ở `DECISIONS.md`.
  Viết lại test trên trình duyệt cho khớp giao diện mới thì lộ ra ba lỗi thật và đã sửa: bấm một mục trong menu không có gì xảy ra, file khóa gõ sai đường dẫn thì app đi hỏi mật khẩu, icon của nút thu danh sách bị vẽ lệch.
- **K1, K2** xong. `tests/ui/desk.mjs`: ba server cùng mở, chia nhóm, đổi tên nhóm, mở cả nhóm, tìm không dấu, đổi bằng phím, terminal vẫn chạy khi xem server khác, tải lại trang vẫn còn đủ, ngắt kết nối thì server không còn shell nào của app.
- **K3** xong. `tests/ui/map.mjs`: hai server gọi nhau thật, một chương trình treo không nhận kết nối, một địa chỉ chưa biết là máy nào. Bản đồ chỉ đúng chỗ treo và vì sao treo, mở máy lạ ngay từ bản đồ, đóng rồi vẫn vẽ theo lần quét cũ, quét lại tất cả thì tình trạng đổi theo.
  Cách xếp được thử với tới 30 máy gọi nhau ngẫu nhiên, có cả gọi vòng: không máy nào đè lên máy nào, không dây nào chạy sau lưng máy khác (`ui/test/atlas.test.ts`).
  Được thêm cho cả màn một server: thấy kết nối của container mà không cần sudo, cuộc gọi vừa xong trong một phút, cuộc gọi không ai trả lời, và port đã đầy hàng chờ vì chương trình không nhận thêm.
- **K4** xong. `tests/ui/pair.mjs`: hai server thật (Ubuntu 24.04 và 26.04) cạnh nhau, xoay mô hình bên này thì bên kia xoay theo, mở chủ đề nào mới đọc chủ đề đó và mỗi máy chỉ một lần, tới từng dòng trong từng file, đổi bên không phải đọc lại, mẫu có sẵn và mẫu tự tạo, chép kết quả ra chữ, một bên ngắt kết nối thì lùi về lần quét cũ rồi nối lại ngay tại chỗ, một bên không có quyền thì ghi rõ là chưa đọc được chứ không gọi là khác.
  Phần đọc chạy thử trên Ubuntu, Debian, Rocky và Alpine (BusyBox), có root và không root: mỗi chủ đề từ 6 tới 650 ms.
- **L1, L2, L3** xong. Cụm thật 2 node, Kubernetes v1.34 (`tests/e2e/kube.sh`), có pod chạy tốt, pod cứ lên rồi chết, pod tràn RAM, image không có, pod không node nào nhận, Service không có ai phía sau. `tests/ui/kube.mjs` đi từ cả cụm xuống một container: biến môi trường (mật khẩu bị che), port không ai nghe, restart một container rồi đếm lại bằng `kubectl`, mở terminal trong pod, tài khoản không quyền, so hai node, bản đồ đi qua Service tới đúng node.
  Lần quét một node 22 pod: 0,9 giây. Màn cả cụm: 1,5 giây.
  Test bằng dữ liệu cắt ngang lộ ra một lỗi thật: tên bị cắt giữa một chữ có dấu làm hỏng cả lần quét, đã sửa.
- **M1, M2, M3** xong. Windows Server: quét, 18 màn đọc sâu, 11 chủ đề so sánh, bật tắt service, sửa file, terminal PowerShell. `tests/e2e/winserver.mjs` chạy cả app trên Windows Server 2022 thật có Windows Defender canh, bằng khóa và bằng mật khẩu, tài khoản quản trị và tài khoản thường: 63 mục đều đạt. Lần quét 2,6 giây, 207 màn, xong không còn file hay tiến trình nào của app.
  Chạy trên máy thật lộ ra sáu lỗi mà dữ liệu ghi sẵn không thấy được: đăng nhập bằng mật khẩu luôn hỏng, tài khoản quản trị không được nhận ra, một service hỏng bị báo hai lần, service trỏ vào chương trình không tồn tại không nói lý do, phần đọc hỏng không kèm câu server báo, terminal không biết lệnh vừa hỏng. Đã sửa hết.
- **N1, N2** xong. `tests/e2e/carry.mjs` thử với server thật (Ubuntu, Debian 11, Rocky 9, Alpine chỉ có BusyBox), qua cả sudo: so từng byte, đứt giữa chừng, ổ đầy, bấm dừng, file cùng tên, tên lạ, log đang ghi dở. Tải về 444 MB mỗi giây, tải lên 41 MB mỗi giây, port chuyển tiếp 129 MB mỗi giây.
  `tests/ui/carry.mjs` làm lại đường đó trên trình duyệt: nút bấm, kéo thả, hỏi khi trùng tên, tải lại trang giữa chừng, thu danh sách, mở port của máy khác qua server này.
- **M4** xong. `tests/e2e/winserver.mjs` chạy cả app trên Windows Server 2022 và 2025 thật, có Windows Defender canh, bằng khóa và mật khẩu, tài khoản quản trị và tài khoản thường: 104 mục đều đạt trên cả hai máy, xong không còn file hay tiến trình nào của app.
  Những gì chỉ máy thật mới lộ ra và đã sửa: bộ đọc đầu vào có sẵn của .NET chờ mãi khi mạng chậm hoặc đang tải file lên; nén thư mục thẳng ra đường ống thì `zip` hỏng; cờ tự xóa file tạm bị PowerShell hiểu thành cờ khác; OpenSSH nhận lời chuyển tiếp port cả khi đầu kia không có ai.
  Lượt cuối in ra từng câu app nói về hai máy đó rồi đọc lại hết, lộ thêm ba câu sai: Docker đang tắt mà màn service nói "0 container đang chạy", lại còn đổ cho server chậm; service khởi động trễ như Edge Update bị tính là đáng lẽ phải chạy. Đã sửa, có test.
- **M5** xong. Máy vừa bật, tài khoản mới tinh: lần quét đầu tiên mất 31 tới 40 giây. Đo tách ra thì 8 tới 36 giây là Windows tạo thư mục người dùng trước khi cho mở phiên, app không làm nhanh hơn được, nên màn chờ giờ nói đúng lý do đó thay vì đoán là máy quá tải.
  Phần của app: lần hỏi đầu WMI cần 4 tới 11 giây để gom số đo CPU, RAM, ổ đĩa, có lúc quá hạn nên phải quét lại từ đầu. Giờ đọc thẳng `HKEY_PERFORMANCE_DATA`: dưới 0,1 giây, khớp với WMI ở 32 bộ đếm trên cả hai bản Windows. Lần quét đầu còn 3 tới 8 giây, các lần sau khoảng 2 giây. Màn CPU, RAM, ổ đĩa, tiến trình cũng đổi theo.
- **K5** xong. Máy đang tắt trong cùng mạng thì cuộc gọi hỏng sau 3 giây rồi chương trình gọi lại. Giây đầu của mỗi cuộc gọi app coi là mới gọi nên bỏ qua: 23 lần quét liên tiếp thì 9 lần không thấy. Giờ cuộc gọi mới được nhìn lại ở cuối lần quét (Linux), hoặc tính theo lúc nó bắt đầu (Windows): 128 lần quét chỉ sót 1, đúng lúc chương trình nghỉ giữa hai cuộc gọi. `tests/e2e/matrix.mjs` có thêm một cuộc gọi như vậy ngay trước khi quét, trên cả 19 bản Linux.
- **I4** xong. `tests/ui/desktop.mjs` mở từng chỗ của server và xem trạng thái từng phần trong app đã cài trên Windows: 53 chỗ, 219 phần, không phần nào "không đọc được". Đúng kiểu lỗi đã lọt ở v1.0.
- **O1** kiểm thử lại toàn bộ với mã cuối. 19 bản Linux đều đạt, lần quét từ 0,67 tới 0,79 giây, 12 tới 17 KB, bằng v1.0 dù đọc thêm nhiều thứ, không máy nào còn file hay tiến trình của app (`tests/e2e/matrix.mjs`).
  Đạt hết: `connect`, `diff`, `hard`, `operate`, `carry` trong `tests/e2e`, mười hai bài trình duyệt trong `tests/ui`, và cả cửa sổ app bấm bằng chuột, bàn phím thật (`tests/ui/desktop.mjs`).
  Lần kiểm này lộ ra và đã sửa: lý do một pod chưa có node nhận lấy từ sự kiện nên có lúc cũ, giờ hỏi thẳng pod; máy không cài OpenSSH thì màn so cách đăng nhập chỉ nói "đọc được một phần", giờ nói rõ là không thấy OpenSSH; đường nối trong cảnh 3D vẽ đè lên câu kết luận ở góc trái; đường kẻ của nhãn chạy ngang qua nhãn khác.
- **J5** xong. Soi lại bằng mắt ở cỡ 1366x768: góc nhìn Mạng và Lưu trữ rối vì chú thích hai bên đè lên tên máy, port, dây nối, và khi mở khung bên thì chú thích còn giữ chỗ cũ. Giờ chú thích chỉ nằm ở chỗ trống (`ui/src/Callouts.tsx`, `ui/src/columns.ts`), đường dẫn dài quá thì bỏ, hình đổi cỡ là xếp lại. Khung bên của Mạng kể chỗ có vấn đề trước và thêm máy bên ngoài. Ô tìm hiểu "port 22", "service nginx", tên ổ đĩa, tên card mạng.
- **O2** xong. Hướng dẫn và cả 7 hình viết lại cho v2.0. Bản cài build từ commit `c6019e4` trên máy Windows của GitHub (run 53068609232), cài đè lên v1.0 rồi bấm thử như người dùng: 37 kiểm tra đạt hết, 53 chỗ với 219 phần không phần nào "không đọc được", gỡ thì app hết sạch và dữ liệu còn nguyên, chọn xóa cả dữ liệu thì dữ liệu cũng hết.
  Mở lần đầu sau khi cài: trang hiện sau 7,7 giây (v1.0 là 15,5). Mở lại: 0,7 giây (v1.0 là 3,0).

  | File | Dung lượng | SHA-256 |
  | --- | --- | --- |
  | `server-xray_2.0.0_x64-setup.exe` | 7,9 MB | `1bb33c65b1352608b42589d3bca13b219604a29ee307affe6ea0cfc2ecdfde24` |
  | `xray.exe` | 23,7 MB | `ef82f680ae2a24a3bff0b23c435000977203bf96c6af54e40a042ab9218f91b8` |

## v1.0

- **A1** xong. Clippy 0 lỗi, định dạng một kiểu, 36 test vẫn qua.
- **Pha 2** xong. Kết quả nghiên cứu ở `RESEARCH.md`, thêm vào TASKS: dấu vân tay cấu hình, đo tốc độ vẽ, gom khối, điều tiết terminal.
- **B1 tới B4** xong. Dựng 13 server test (nay là 19) có sshd thật (`tests/e2e/up.sh`), mỗi server có user root, user thường, user bị khóa shell, shell nói nhiều,
  service hỏng, bí mật nằm ở dòng lệnh, file và unit. `matrix.mjs` quét, đọc sâu 20 chỗ bằng hai user, tìm bí mật lọt, ngắt giữa chừng, tìm file và tiến trình còn sót.
  Lỗi thật đã tìm ra và sửa:
  - Máy cgroup v1 (CentOS 7, Ubuntu 20.04 trở xuống): `ps` cắt cụt tên cgroup nên port không về đúng service. Giờ đọc từ `/proc`.
  - `rpm` chạy bằng root để lại file khóa trong `/var/lib/rpm`. Giờ hỏi bằng user `nobody`.
  - Docker treo làm trang container đứng 36 giây. Giờ hỏi một lần rồi dừng: 5 giây, có ghi rõ quá thời gian.
  - `systemctl --value` không có trên systemd đời cũ nên mất danh sách tiến trình của service.
  - Alpine: có mạng, chủ của port và service OpenRC dù thiếu `ss` và systemd.

### Ma trận distro (đo từng máy một, lấy số giữa của ba lần, tính cả đăng nhập)

| Distro | Thời gian | Kết quả | root thiếu gì | user thường thiếu gì | Chỗ đọc sâu bị lỗi |
| --- | --- | --- | --- | --- | --- |
| Ubuntu 26.04.1 LTS | 0.85 s | 16 KB | không có Docker | không có Docker, log, chủ của port | không |
| Ubuntu 24.04.5 LTS | 0.72 s | 15 KB | không có Docker | không có Docker, log, chủ của port | không |
| Ubuntu 22.04.5 LTS | 0.73 s | 15 KB | không có Docker | không có Docker, log, chủ của port | không |
| Ubuntu 20.04.6 LTS | 0.71 s | 16 KB | không có Docker | không có Docker, log, chủ của port | không |
| Ubuntu 18.04.6 LTS | 0.71 s | 15 KB | không có Docker | không có Docker, log, chủ của port, trạng thái service | không |
| Ubuntu 16.04.7 LTS | 0.70 s | 14 KB | không có Docker | không có Docker, log, chủ của port, trạng thái service | không |
| Debian GNU/Linux 13 (trixie) | 0.71 s | 13 KB | không có Docker | không có Docker, log, chủ của port | không |
| Debian GNU/Linux 12 (bookworm) | 0.73 s | 13 KB | không có Docker | không có Docker, log, chủ của port | không |
| Debian GNU/Linux 11 (bullseye) | 0.71 s | 12 KB | không có Docker | không có Docker, log, chủ của port | không |
| Debian GNU/Linux 10 (buster) | 0.72 s | 11 KB | không có Docker | không có Docker, log, chủ của port, trạng thái service | không |
| Rocky Linux 10.3 (Red Quartz) | 0.81 s | 13 KB | không có Docker | không có Docker, log, chủ của port | không |
| Rocky Linux 9.9 (Blue Onyx) | 0.82 s | 12 KB | không có Docker | không có Docker, log, chủ của port | không |
| Rocky Linux 8.10 (Green Obsidian) | 0.80 s | 11 KB | không có Docker | không có Docker, log, chủ của port | không |
| CentOS Linux 7 (Core) | 0.74 s | 12 KB | không có Docker | không có Docker, log, chủ của port | không |
| Amazon Linux 2023 | 0.80 s | 14 KB | không có Docker | không có Docker, log, chủ của port | không |
| openSUSE Leap 16.0 | 0.79 s | 11 KB | không có Docker | không có Docker, log, chủ của port | không |
| openSUSE Leap 15.6 | 0.80 s | 12 KB | không có Docker | không có Docker, log, chủ của port | không |
| Alpine Linux v3.25 | 0.70 s | 11 KB | không có Docker, không có journal | không có Docker, không có journal, chủ của port | không |
| Alpine Linux v3.20 | 0.69 s | 11 KB | không có Docker, không có journal, không có service | không có Docker, không có journal, chủ của port, không có service | không |

Không máy nào còn file hay tiến trình sau khi quét, kể cả khi ngắt giữa chừng. Thời gian trên gồm cả 0,5 giây chờ để đo tốc độ CPU, mạng, đĩa.

### Tình huống khó (`tests/e2e/hard.mjs`, máy Ubuntu 24.04)

| Tình huống | Kết quả |
| --- | --- |
| Đường truyền chậm, mỗi vòng đi về 300 ms (như VPN ra nước ngoài) | đăng nhập và quét xong sau 3,6 giây; 200 ms thì 2,6 giây, 50 ms thì 1,1 giây |
| Đăng nhập được ngay nhưng 12 giây sau server mới mở phiên, như khi systemd-logind hỏng | chờ rồi quét được, chỉ đăng nhập một lần |
| Ba ổ mạng: một không trả lời, một báo lỗi, một đầy 93% | quét 2,7 giây, nói đúng cả ba; bấm mười chỗ cùng lúc thì chỗ lâu nhất 0,3 giây; gỡ ổ ra thì server không còn tiến trình nào của app |
| Tài khoản đã chạm giới hạn số tiến trình | nói ngay là server không mở thêm được tiến trình (Cannot fork) và nên thử gì |
| `ss` và `journalctl` in được vài dòng rồi treo | nhóm mạng, kết nối, log ghi "quá giờ"; bấm vào port, RAM, hệ điều hành, máy bên ngoài đều được báo là chưa đọc hết |
| Docker không trả lời | quét 2,7 giây, nhóm container ghi "quá thời gian", các nhóm khác đủ |
| Không có quyền dùng Docker | nhóm container ghi "thiếu quyền" kèm câu báo của Docker |
| `hidepid=2` | nhóm tiến trình ghi "thiếu quyền", port và service vẫn thấy |
| 1.500 tiến trình, 6.000 đầu kết nối | 1,0 giây, nhận 840 KB; đếm đủ, và cảnh nói rõ là chỉ vẽ một phần |

- **A2, C1, C2, C3, D1** xong phần engine. `crates/engine` giữ kết nối, đăng nhập, lịch sử; dòng lệnh và trang web gọi chung một hàm `Engine::call`.
  60 unit test qua, trong đó 12 bài đăng nhập chạy với server SSH dựng ngay trong test: host key mới và host key bị đổi, passphrase chỉ hỏi khi server muốn khóa đó,
  khóa rồi OTP, mật khẩu rồi OTP, bastion, server chỉ cho 2 phiên, lệnh treo, đứt mạng, gõ chậm quá hạn, thuật toán cũ.
  `tests/e2e/connect.mjs` chạy 34 kiểm tra với sshd thật: mật khẩu, khóa kèm mật khẩu, `MaxSessions 1`, sudo, ssh-agent, ProxyJump, ProxyCommand, sshd giết phiên rồi tự nối lại,
  hồ sơ, lịch sử, không có mật khẩu nào trên ổ đĩa. Lỗi thật đã sửa: làn SSH được trả lại trước khi kênh cũ đóng hẳn nên server `MaxSessions` thấp từ chối nhầm.
- **A3, C4** xong. `main.tsx` 395 dòng tách thành các file theo việc (`Start`, `App`, `Overview`, `Search`, `PartView`, `Modal`, `api`, `names`...), mọi lời gọi tới engine đi qua `ui/src/api.ts`.
  Màn hình kết nối: gõ địa chỉ hoặc chọn từ hồ sơ và ssh config, hỏi vân tay, mật khẩu, OTP, passphrase, sudo; nhãn production; phiên đang mở; xem lại lần quét cũ khi không có mạng.
  `npm run check` chạy typecheck, oxlint, 11 unit test. `tests/ui/connect.mjs` (30 kiểm tra với server thật) và `tests/ui/page.mjs` (11 kiểm tra với trang mở từ file) đều đạt, trình duyệt không báo lỗi nào.
- **D2** xong. `crates/core/src/diff.rs` so hai lần quét: máy khởi động lại, port, service, container, phân vùng (kèm dự đoán bao lâu nữa thì đầy), user, nhóm quyền cao, khóa SSH, sudoers, cron, file cấu hình, gói phần mềm.
  Thứ gì một trong hai lần không đọc được thì ghi chú chứ không báo là thay đổi. Lệnh `xray diff SERVER` quét rồi so với lần đã lưu gần nhất; so được cả file với file, file với server, có `--json`.
  `tests/e2e/diff.mjs` đổi thật trên server test rồi so: 15 kiểm tra đều đạt, và khi không đổi gì thì không báo gì. 67 unit test qua.
- **D3** xong. Bấm Quét lại là thấy ngay khác gì so với lần trước, trên cảnh 3D (mới, đổi, không còn) và trong danh sách. Phần Lịch sử so được với lần quét bất kỳ, đặt tên, ghim, xóa,
  mở lại nguyên lần cũ. `tests/ui/history.mjs`: 23 kiểm tra với server thật đều đạt.
- **E1, E2, E3, E4** xong. Bản vẽ 2D (`ui/src/plan.ts`, `Blueprint.tsx`) dựng từ cùng dữ liệu, tự dùng khi máy không có WebGL hoặc khi card đồ họa ngắt giữa chừng, nhớ lựa chọn cho lần sau.
  Xuất ảnh cảnh 3D, bản vẽ PNG và SVG, JSON; có chế độ ẩn danh đổi tên server, người dùng, IP, tên miền thành tên giả nhất quán. Lọc theo vấn đề, port mở ra ngoài, kết nối, container;
  nút "Ai cần nó, nó cần ai" đưa một thứ về toàn cảnh cùng cả chuỗi phụ thuộc. Nhãn cảnh báo gọi đúng tên, chữ quá nhỏ tự mờ đi, server trên 40 phần mềm thì gom những thứ yên ắng vào một khay.
  Cảnh 503 mục: 1.245 khối, 10 lệnh vẽ, 20 tới 31 hình mỗi giây khi vẽ hoàn toàn bằng CPU (chưa đo được trên card thật vì máy thử không có). Dưới 12 hình mỗi giây thì mời sang 2D.
  60 lần vào ra các chỗ khác nhau: số vùng nhớ trên card và bộ nhớ trang đứng yên. `tests/ui/view.mjs` 35 kiểm tra, cộng `page`, `connect`, `history` đều đạt; 22 unit test giao diện.
  Lỗi thật đã sửa: khung nhìn lệch hẳn khỏi cảnh khi server lớn; mở file thứ hai trong trang thì không có gì xảy ra.
- **F1, F2, F3, F4** xong. Mở server nào cũng ở Chỉ xem; mọi thay đổi đi qua một cổng nằm trong engine, server production phải gõ tên mới mở được, để yên 30 phút thì tự đóng, việc nào cũng có dòng trong nhật ký trên máy mình.
  - Nút trên từng service, container, tiến trình hiện đúng lệnh sẽ chạy rồi mới hỏi; cấu hình được kiểm tra trước (`nginx -t`, `sshd -t`...) và chạy xong thì đọc lại trạng thái thật, kèm log nếu hỏng.
  - Sửa file có tô màu, xem khác biệt trước khi ghi, không ghi đè người khác, kiểm tra cú pháp sau khi ghi và tự trả lại nếu sai, hoàn tác từ RAM.
  - Terminal nằm dưới cảnh 3D, cùng kết nối SSH, còn nguyên khi tải lại trang; lệnh chạy xong thì cảnh tự quét lại và đánh dấu chỗ thay đổi so với trước khi bắt đầu.
  - `tests/e2e/operate.mjs`: 86 kiểm tra trên systemd, OpenRC, CentOS 7, Docker thật. `tests/ui/operate.mjs`: 75 kiểm tra bằng trình duyệt trên server thật.

| Đo được | Kết quả |
| --- | --- |
| Gõ một phím tới khi thấy chữ (server cùng máy) | 23 ms |
| Ghi file 1 MB rồi kiểm lại | 174 ms |
| `seq 1 3000000` (23 MB chữ) trong terminal | 5,2 giây, giao diện khựng lâu nhất 92 ms, app dùng 24 MB RAM |
| Ctrl+C khi `yes` đang tràn màn hình | dừng sau 0,5 giây |
| Quét lại trong lúc terminal đang tràn 80 MB | vẫn 0,72 giây |

  Lỗi thật đã sửa: shell không biết kích thước thật của khung terminal lúc mới mở; shell do chính app mở bị báo là "tiến trình mới"; đóng tab hay về Chỉ xem khi lệnh còn chạy thì mất lệnh mà không hỏi.
- **G1** xong. App desktop là một cửa sổ riêng dùng chung engine và trang với `xray open`, không mở port nào. Lưu file bằng hộp thoại của máy, phóng to thu nhỏ chữ bằng Ctrl +, Ctrl -, Ctrl 0,
  đóng khi còn terminal, file chưa ghi hoặc lệnh đang chạy thì hỏi lại. `tests/ui/desktop.mjs`: 26 kiểm tra trên cửa sổ thật với bàn phím, chuột và clipboard thật (bản build trên Linux).
  Mở cửa sổ trong 0,2 tới 0,7 giây, từ lúc đồng ý vân tay tới khi thấy cảnh 3D khoảng 0,9 giây.
  Lỗi thật đã sửa: server trả lời nhanh hơn trang kịp vẽ thì câu hỏi vân tay bị bỏ qua lặng lẽ; rời màn hình khi đang có câu hỏi thì lần đăng nhập đó treo mãi; app tắt giữa lúc chạy lệnh thì nhật ký không có dấu vết.
- **G3** xong. Khóa `.ppk` đời 2 và 3 của PuTTY, ssh-agent của Windows và Pageant, `~/.ssh/config` do Notepad lưu (BOM, UTF-16, CRLF), đường dẫn có dấu và khoảng trắng, chuột phải để chép và dán,
  Ctrl+R và F5 không tải lại trang, không nháy cửa sổ console, báo bằng hộp thoại khi máy thiếu WebView2. Server chậm thì `xray scan` và `xray diff` tự quét lại và chờ lâu hơn.
- **Tự soi lại trước khi đóng gói**, đóng vai người trực lúc 3 giờ sáng. Lỗi thật đã sửa:
  - Lần quét trước Docker trả lời chậm, lần sau trả lời kịp: container hỏng từ lâu bị báo là "vấn đề mới". Giờ chỉ so những gì cả hai lần đều nhìn thấy, và một nhóm không đọc được không còn làm mất dòng "đã hết" của các nhóm khác.
  - Container cứ chạy lên rồi chết, quét trúng vài giây nó đang sống thì được khen là "đang chạy". Giờ vẫn báo khởi động lại liên tục, và so sánh ghi "khởi động lại thêm 12 lần".
  - SQLite đi kèm có lỗ hổng CVE-2026-119375, đã nâng lên bản đã vá; `cargo audit` và `npm audit` sạch.
  - `xray.exe` cần Visual C++ Redistributable mới chạy, giờ không cần.
  - Trên Windows, bấm Ctrl + là app đứng hình luôn: lệnh đổi cỡ chữ chạm vào cửa sổ ngay trong lúc WebView2 đang gọi nó. Mọi lệnh chạm vào cửa sổ giờ chạy ở luồng khác.
  - Trên Windows, đang gõ trong terminal thì Alt+F4 không đóng app, vì terminal nuốt mất phím đó.
  - Phân vùng chỉ đọc có chủ ý (đĩa CD, snap, thư mục gắn vào container) bị báo là "đầy". Ngược lại, phân vùng bị kernel khóa ghi vì lỗi ổ đĩa thì không được nhắc tới, giờ là lỗi nặng đứng đầu danh sách.
    Đã thử bằng cách bắt kernel khóa một phân vùng ext4 thật; kernel mới chỉ ghi `emergency_ro` chứ không đổi `rw` thành `ro`.
    Ảnh chụp app trên Windows cho thấy cảnh 3D vẫn tô đỏ phân vùng chỉ đọc. Giờ màu trong cảnh lấy từ cùng kết luận với danh sách bên phải, và mục "Ổ đĩa đầy" không dẫn tới chúng nữa.
  - Server quá tải làm `ss`, `journalctl` hay `ps` hết giờ giữa chừng thì app tưởng là đã đọc hết, rồi ghi "không có gì" hoặc báo nhầm là thay đổi. Kết quả đi qua `head`, `grep` nên mã thoát thật bị che mất.
    Giờ mọi lệnh hết giờ đều tự báo, nhóm đó ghi "quá giờ", chỗ đang xem nói rõ là chưa đọc hết, so sánh thì bỏ qua phần đó. Thử bằng cách cho `ss` và `journalctl` treo thật.
  - Server có trên 5.000 kết nối thì app chỉ đếm phần đọc được, rồi khi so sánh lại gọi những máy ngoài phần đó là "lần trước không thấy". Giờ server tự đếm hết, cảnh nói rõ là chỉ vẽ một phần; bấm vào port, máy bên ngoài hay tiến trình đang mở hàng chục nghìn file cũng vậy.
  - Lỗi bên trong app thì nút vừa bấm chờ mãi không có câu trả lời, lỗi trong giao diện thì cửa sổ trắng trơn. Giờ lỗi nào cũng hiện thành lời kèm vị trí trong code, phần còn lại vẫn dùng tiếp được, tải lại giao diện thì phiên SSH và terminal vẫn còn.
    Tìm bằng cách cho bộ đọc xử lý 1,1 triệu câu trả lời bị làm hỏng ngẫu nhiên, lấy gốc từ 8 distro (`crates/core/tests/mangled.rs`). Ba chỗ làm app dừng đã sửa, trong đó một chỗ gặp được ngoài đời: server không có `ss` mà bảng kết nối bị cắt giữa dòng.
    2.900 kết quả từ những câu trả lời đó đưa qua giao diện: 95.000 phép tính và 11.000 lần vẽ, không chỗ nào vấp nữa.
  - Dán nguyên lệnh `ssh -p 2222 user@host` vào ô địa chỉ thì app đăng nhập bằng user tên là "ssh -p 2222 user". Giờ hiểu cả lệnh, gồm `-p`, `-i`, `-l`, `-J`; thứ gì không làm được (`-L`, `-D`, lệnh kèm theo) thì nói rõ.
    `xray open SERVER -i KHÓA` trước đây lặng lẽ bỏ qua khóa, giờ dùng đúng.
  - Server hỏng systemd-logind, DNS hay LDAP vẫn nhận mật khẩu ngay, nhưng khoảng 25 giây sau mới cho vào. App bỏ cuộc sau 10 giây, đăng nhập lại tới 7 lần rồi báo một lỗi không đúng, trong khi `ssh` thường thì vào được.
    Giờ app chờ như `ssh` với một lần đăng nhập duy nhất, và từ giây thứ 10 thì nói rõ đang chờ gì: vào được sau 25,8 giây, so với 25,3 giây của `ssh`. Bastion và `sudo` chậm kiểu đó cũng qua được.
  - Máy chủ NFS, SMB hay sshfs chết thì `df`, `ls`, `find` đụng vào ổ đó là treo mãi. Lần quét không nhắc gì tới ổ chết, bấm vào thì chờ 40 giây, và tiến trình treo nằm lại trên server.
    Giờ lần quét hỏi riêng từng ổ mạng trong 2 giây rồi chỉ ra ổ nào không trả lời. Bấm vào thấy ngay lý do, tiến trình nào đang kẹt và cách gỡ; đo dung lượng hay tìm chữ ở thư mục phía trên thì nói là có ổ chết chứ không đi vào.
    Đã thử với NFS thật trong máy ảo (cho máy chủ NFS đứng hình rồi mở 16 loại chỗ xem, chỗ nào cũng trả lời, không còn tiến trình nào ở lại) và với ổ FUSE trên 7 distro. Lệnh `umount -f -l` mà app khuyên cũng đã thử: tiến trình kẹt được thả ra ngay.
  - Tài khoản đã chạm `ulimit -u` thì app nói "có thể không được phép chạy lệnh" hoặc chỉ báo hết giờ. Giờ nói đúng là server không mở thêm được tiến trình nào.
  - Trên Alpine, liên kết nào trong thư mục cũng bị gọi là "liên kết hỏng". Mật khẩu viết thẳng trong địa chỉ ổ mạng giờ được che.
  - Che bí mật viết lại: thử trên 4.290 file cấu hình thật (306.922 dòng), khoảng 200 dòng bị đổi.
- **B5, H6, H7** xong. Thêm sáu distro mới ra vào bộ kiểm thử, quét và đọc sâu đạt ngay cả sáu. Nhưng so từng chỗ với Ubuntu 24.04 thì lộ ra câu trả lời sai mà bộ kiểm thử không thấy:
  - Debian 13, Ubuntu 26.04 và openSUSE 16 không còn lệnh `last`, còn sshd đời mới ghi log bằng tên `sshd-session`. Bài "Nghi có người lạ" vì vậy nói là không ai đăng nhập, không ai dò mật khẩu.
    Giờ các lần đăng nhập được ghép từ log của sshd, biết cả cách vào (khóa hay mật khẩu). Có kiểm tra riêng với sshd thật của Ubuntu 26.04.
  - Bài điều tra nào cũng nói "không có gì" khi user không có quyền đọc phần đó. Giờ nói "chưa biết chắc" kèm lý do.
  - Bước "Docker chiếm bao nhiêu" luôn trả lời là không có Docker. Giờ đọc được bảng dung lượng thật, kèm phần lấy lại được.
  - Bước "Tài khoản nào có quyền cao?" chỉ nhìn nhóm, nên không nhắc tới người được cấp quyền bằng file riêng trong `/etc/sudoers.d`. Giờ có bảng "Ai được dùng sudo": ai, chạy được gì, có phải gõ mật khẩu không, khai báo ở file nào.
  - Server mà sshd ghi log ra chỗ khác thì app nói "không thấy ai dò". Giờ app nhận ra log đó không có cả lần đăng nhập của chính nó, và nói là không dựa vào đó được.
  - `sudo-rs` của Ubuntu 26.04 từ chối bằng câu khác, nên user không có quyền sudo bị hỏi mật khẩu ba lần rồi bị nói là sai mật khẩu. Giờ được báo ngay là không có quyền.
  - Từ Ubuntu 22.10, port 22 hiện thêm một chủ là systemd. Giờ chỉ còn sshd.
  - Chạy cả `operate.mjs` và `hard.mjs` trên Ubuntu 26.04: đạt. Cho bộ đọc xử lý thêm 2,7 triệu câu trả lời hỏng, lấy gốc từ sáu distro này và một máy có 19 container: tìm ra ba phép cộng tràn số, đã sửa.
  - Bộ thử đăng nhập trượt khoảng 1 trong 60 lần chạy vì hai server giả tình cờ trùng port, và app từ chối đúng như phải làm khi vân tay khác đi. Giờ mỗi server giả có port riêng: 160 lần chạy không trượt lần nào.
- **H9** xong. So từng chỗ giữa Alpine, Amazon Linux bản gọn và Ubuntu 24.04 thì thấy: server không có lệnh `ss` thì lần quét vẫn đủ, nhưng bấm vào một port không ra gì, còn bấm vào một máy đang nối thì app ghi "Đang nối: 0 kết nối" dù chưa đọc được.
  Giờ mọi chỗ bấm vào đều đọc cùng một bảng của kernel như lần quét. Bộ kiểm thử thêm một phép thử cho cả 19 distro: chính lần ghé thăm này là một kết nối, nên chỗ nào nói không có kết nối là sai.
  - Kernel trước 4.1 không đếm byte của từng kết nối, `ss` ở đó im lặng còn app ghi "0 B". Giờ để trống.
  - Bấm vào một máy bên ngoài trên Alpine mất thêm một giây chờ không, vì `timeout` của BusyBox giữ đường truyền. Đã sửa.
- **H10** xong. Gõ `5432` vào ô tìm rồi Enter thì app mở tiến trình số 5432 nếu có, vì kết quả xếp theo thứ tự đọc được. Giờ số trần được hiểu là port trước, PID sau; port không ai nghe thì nói ngay.
  - Phần chưa đọc được hiện số "?" trên nút và "Chưa đọc được" trong cảnh, bản vẽ 2D cũng vậy. Trước đó ghi "0" và "Không có tiến trình nào".
  - Bài thử hộp hỏi "Đóng server-xray?" trượt một lần trên Windows mà không rõ vì sao: ảnh chụp cho thấy hộp hỏi đúng như thiết kế. Giờ bài thử chờ thay vì nhìn một lần, nói rõ điều kiện nào sai, và thử thêm lúc đang gõ dở một lệnh trong terminal.

- **A4, G2, G4** xong. GitHub Actions build bản cài và `xray.exe` trên Windows Server 2025, cài, bấm thử như người dùng với một Ubuntu trong WSL, gỡ, rồi để hai file ở bản phát hành nháp. Từ nay chỉ chạy khi có người bấm; nút đó hiện ra ở trang Actions sau khi nhánh này được gộp vào `main`.
  Lỗi thật chỉ Windows mới lộ ra đã ghi ở mục tự soi lại bên trên.
- **G5, G6** xong. Kiểm toán bảo mật ở bảng bên dưới, README viết cho người cài bản Windows, code thừa đã dọn.
  Tải lại giao diện sau một lỗi thì app từng đăng nhập thêm lần nữa, lúc đóng vẫn hỏi về việc dở của trang cũ. Giờ về đúng phiên đang mở.

### Bản Windows (máy của GitHub: 2 nhân, không có card đồ họa)

| Đo được | Kết quả |
| --- | --- |
| Mở app lần đầu tiên sau khi cài | cửa sổ sau 7,4 giây, trang sau 15,5 giây, vì WebView2 phải tự dựng lần đầu |
| Mở lại | cửa sổ sau 0,3 giây, trang sau 3,0 giây |
| Từ lúc đồng ý vân tay tới khi thấy cảnh 3D | 1,4 giây |
| Chọn Vẫn đóng khi còn terminal | app thoát sau 2,5 giây, server không còn shell nào của app |
| Bấm thử như người dùng (`tests/ui/desktop.mjs`) | 36 kiểm tra, đạt hết |
| Đăng nhập bằng file khóa, ssh-agent của Windows, Pageant | đạt cả ba |
| Gỡ cài đặt | app hết sạch, dữ liệu còn nguyên; chọn xóa cả dữ liệu thì dữ liệu cũng hết |

### Kiểm toán bảo mật (G5)

| Câu hỏi | Kết quả | Kiểm bằng |
| --- | --- | --- |
| Quét và đọc sâu có để lại gì trên server? | Không file, không tiến trình, kể cả khi ngắt giữa chừng, với root và user thường, trên 19 distro | `tests/e2e/matrix.mjs` |
| Script đọc có lệnh nào ghi không? | Không. Test đọc từng script, cấm mọi lệnh ghi và mọi dấu `>` không nằm trong ngoặc | `scripts_only_read` trong `crates/core/tests/look.rs` |
| Đang Chỉ xem thì có đường nào sửa được server? | Không. Nút bấm, ghi file, hoàn tác, mở và gõ terminal đều bị chặn trong engine, không phải ở giao diện | `tests/e2e/operate.mjs` |
| Mật khẩu có nằm trên ổ đĩa máy mình? | Không. Dò cả thư mục home và dữ liệu sau khi đăng nhập bằng mật khẩu, passphrase, sudo | `tests/e2e/connect.mjs` |
| Bí mật có lọt vào kết quả quét, SQLite, file xuất? | Bí mật giả cài trong dòng lệnh, `.env`, unit, cron, WireGuard, Docker, `.pgpass`... không lọt cái nào | `tests/e2e/matrix.mjs`, `crates/core/src/redact.rs` |
| Lệnh treo hay trả về quá nhiều? | Mọi lệnh có giới hạn thời gian, mỗi câu trả lời tối đa 16 MB, tối đa 4 kênh, terminal giữ 1 MB cuối | `crates/engine/tests`, `tests/e2e/hard.mjs` |
| Server giả mạo? | Vân tay đổi là từ chối nối, không có nút bỏ qua | `crates/engine/tests` |
| `xray open` có bị trang web khác hay người khác trên máy lợi dụng? | Chỉ nghe trên 127.0.0.1, vé trong đường dẫn dùng một lần, mọi yêu cầu phải có khóa riêng của phiên và đúng tên máy | `tests/e2e/connect.mjs` |
| App desktop mở ra những gì? | Không mở port nào, trừ khi bạn tự bấm chuyển tiếp một port: lúc đó nghe đúng port ấy ở 127.0.0.1, ngắt kết nối là đóng. Trang chỉ gọi được tám lệnh, không tự đọc file, không ra mạng được (CSP) | `tests/ui/desktop.mjs`, `crates/desktop/capabilities` |
| Thư viện có lỗ hổng đã biết? | `cargo audit` và `npm audit` không còn mục nào, ngày 29/12/2026 | chạy tay |

Những gì server tự ghi, ngoài tầm của app: dòng đăng nhập trong log của sshd, dòng `sudo` trong log và một file 112 byte ở `/run/sudo/ts` (RAM), `.bash_history` khi dùng terminal.

## Bản thử, 2026-12-29 (commit 2139f24)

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
