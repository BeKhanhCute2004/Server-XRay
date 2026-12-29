# DECISIONS

Mỗi mục: chọn gì, vì sao, đổi lại mất gì.

1. **Nhánh `agent/release-v1`, không đụng `main`.** Mỗi task xong mới commit và đẩy nhánh. Gộp vào `main` là việc của chủ repo.
2. **Một engine, hai vỏ.** SSH, SQLite và thao tác nằm trong `crates/engine`; desktop gọi qua IPC, trình duyệt gọi qua 127.0.0.1.
   Giữ được bản chạy trong trình duyệt cho máy Linux có đồ họa trục trặc, và kiểm thử tự động chạy trên đúng code của bản desktop.
3. **Định dạng Rust rộng 150 cột.** Code có nhiều bảng dữ liệu một dòng; 100 cột mặc định làm nó dài gấp rưỡi mà khó đọc hơn.

## Hỏi đáp khi đăng nhập thay cho cờ dòng lệnh
`connect` trả về một câu hỏi hoặc một phiên. Mọi thứ cần người trả lời (host key, passphrase, mật khẩu, OTP, sudo) đi qua một kiểu `Asker`, nên giao diện, bản desktop và dòng lệnh dùng chung một đoạn đăng nhập.
Host key lạ: ngắt, hỏi, rồi nối lại và chỉ chấp nhận đúng khóa đó. Giữ kết nối mở trong lúc người dùng đọc dấu vân tay thì server sẽ tự ngắt sau 2 phút.

## Tối đa 4 khóa mỗi lần đăng nhập
sshd ngắt sau 6 lần sai và fail2ban đếm các lần đó. Chừa chỗ cho mật khẩu, và không tự thử lại bằng những khóa server đã từ chối.

## Terminal và đọc dữ liệu chung một kết nối, tối đa 4 kênh
Mặc định sshd cho 10. Bị từ chối mở kênh thì bớt một làn và chờ, không báo lỗi. Đăng nhập kết nối thứ hai cho terminal thì phải hỏi OTP lần nữa nên không chọn.

## Đường dẫn mở trang chỉ dùng được một lần
Người khác trên cùng máy có thể thấy đường dẫn trong danh sách tiến trình. Vé trong đường dẫn đổi lấy khóa thật rồi hết hạn.

## Lịch sử gom theo máy và đường đi tới máy, không theo user
`10.0.0.5 qua bastion-a` và `10.0.0.5 qua bastion-b` là hai máy khác nhau. User nào quét được ghi kèm từng lần.

## Giao diện biết mình đang chạy ở đâu
Cùng một file HTML dùng cho ba nơi: mở từ ổ đĩa (chỉ có máy mẫu), trang của `xray open`, và app desktop. `xray open` đánh dấu trang bằng `data-xray="web"`,
Tauri có sẵn dấu của nó. Lý do: không phải đoán theo địa chỉ, và mở lại trang khi vé đã dùng thì báo rõ chứ không lặng lẽ hiện máy mẫu.

## Lint không dùng bộ luật của React Compiler
Dự án không dùng React Compiler, còn cảnh 3D phải sửa thẳng vào đối tượng của three.js. Vẫn giữ luật về hooks và khả năng tiếp cận.

## Hồ sơ build `quick`
Chỉ để thử trong lúc làm: bỏ LTO, build lại sau khi sửa giao diện mất vài giây thay vì hơn hai phút. Bản phát hành vẫn dùng `release`.

## Bản vẽ 2D là SVG tự dựng, không thêm thư viện sơ đồ
Bố cục cố định theo đúng đường đi của dữ liệu (máy ngoài, port, phần mềm, volume, ổ đĩa) nên không cần thuật toán xếp đồ thị, lần quét nào cũng ra cùng một chỗ và so bằng mắt được.
Cùng một hàm vẽ cho màn hình và cho file xuất ra, nên không có hai bản lệch nhau.

## Ẩn danh làm ở giao diện, bằng tên giả nhất quán
Che bằng dấu sao thì mất quan hệ ai nối với ai. Tên phần mềm phổ biến giữ lại vì không lộ gì mà vẫn giúp người ngoài hiểu. Chi tiết từng chỗ đã đọc (log, nội dung file) không vào file ẩn danh,
vì không có cách nào chắc chắn đã đổi hết tên trong chữ tự do.

## Gom phần yên ắng thay vì ẩn đi
Server nhiều phần mềm thì thứ không ai nối tới, ít tốn tài nguyên và không có vấn đề được xếp chung một khay, mỗi thứ một ô nhỏ. Vẫn rê chuột, tìm, bấm vào được, nên không có gì biến mất mà người dùng không biết.
