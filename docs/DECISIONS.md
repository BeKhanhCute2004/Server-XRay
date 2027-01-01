# DECISIONS

Mỗi mục: chọn gì, vì sao, đổi lại mất gì.

1. **`main` là bản dùng được.** Việc lớn làm trên một nhánh riêng, task nào xong và qua test mới commit, chủ repo đồng ý thì gộp vào `main` rồi bỏ nhánh. v1.0 và v2.0 đã gộp như vậy ngày 1/1/2027.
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

## Một cổng cho mọi thay đổi, nằm trong engine
Giao diện chỉ hỏi, engine mới là chỗ chặn. Như vậy lỗi ở giao diện không thể làm đổi server đang ở Chỉ xem. Cổng tự đóng sau 30 phút để yên, trừ khi còn terminal đang mở.

## Nút chỉ chạy những lệnh do app sinh ra
Trang gửi lại đúng lệnh đã hiện cho người dùng xem, engine so với danh sách nó tự sinh ra rồi mới chạy. Muốn chạy lệnh khác thì có terminal. Không có nút xóa container, không có nút mask service: hai việc đó khó lấy lại.
Lệnh dừng tiến trình đi kèm giờ khởi động của nó, vì số PID có thể đã sang tay tiến trình khác.

## Ghi file đè lên tại chỗ, không tạo file tạm
Ghi ra file mới rồi đổi tên thì an toàn khi mất điện, nhưng làm đổi inode, chủ, quyền, liên kết và phải để file tạm trên server. App ghi thẳng bằng `dd conv=notrunc` rồi mới cắt cho vừa, nên ổ đầy cũng không làm rỗng file,
kiểm lại mã băm sau khi ghi, và giữ bản cũ trong RAM để trả lại. Ai muốn chắc hơn thì tick để lại một bản `.bak`.

## Terminal lấy chữ bằng cách hỏi và chờ, không dùng WebSocket
Chữ nằm trong vòng đệm 1 MB ở engine, trang hỏi "có gì mới từ vị trí này không". Một cách chạy được cho cả trình duyệt lẫn Tauri, không phải nới CSP, tải lại trang không mất gì, và trang chậm thì không làm đầy RAM.

## Cảnh tự cập nhật nhờ dấu trong biến môi trường
bash nhận `PS0` và `PROMPT_COMMAND` qua biến môi trường để báo lúc lệnh bắt đầu và kết thúc, không sửa `.bashrc`. Shell khác thì đoán bằng 1,2 giây im lặng sau Enter. Quét tự động cách nhau ít nhất 5 giây,
lần quét không thấy gì mới thì thay cho lần trước nên lịch sử không bị đầy.

## Terminal luôn nền tối, vẽ bằng DOM
Phần lớn chương trình chọn màu cho nền tối. Không dùng bộ vẽ WebGL của xterm vì trình duyệt giới hạn số ngữ cảnh đồ họa và cảnh 3D cần nó hơn; bộ vẽ DOM vẫn chịu được 23 MB chữ trong 5 giây.

## Chỉ đóng gói cho Windows
Người dùng chốt ngày 29/12/2026: app chỉ cần chạy trên Windows. Bỏ bản cài Linux và macOS cùng các đường vòng cho card đồ họa trên Linux. Vỏ app vẫn build được trên Linux vì đó là nơi kiểm thử với server thật nhanh nhất.
Server được soi thì vẫn là Linux.

## Vỏ app chỉ mở đúng tám lệnh cho trang
`call`, `wanted`, `keep`, `pick`, `save`, `hold`, `leave`, `zoom`. Trang không gọi được gì của Tauri, không đọc ghi file được, không mở port nào. Hộp thoại lưu file do phía Rust mở và ghi, trang chỉ đưa tên và nội dung.
Trình hiển thị chạy ở chế độ ẩn danh nên không để lại bộ nhớ đệm hay dữ liệu form trên ổ đĩa.

Lệnh nào đụng tới cửa sổ (`zoom`, `leave`) phải là hàm `async`. Hàm thường chạy ngay trong lúc WebView2 đang chờ câu trả lời của nó; bắt nó làm thêm việc lúc đó thì trên Windows cả app đứng hình.

## Câu hỏi trước khi đóng cửa sổ nằm trong trang
Hộp thoại của hệ điều hành đặt sẵn con trỏ ở nút "Vẫn đóng", bấm Enter bừa là mất terminal. Hộp thoại trong trang đặt con trỏ ở "Thôi" như mọi câu hỏi khác của app.
Bấm đóng lần thứ hai trong lúc đang hỏi thì hệ điều hành mới hỏi, để trang có bị đơ thì vẫn đóng được.

## Nhật ký ghi trước khi chạy
Dòng nhật ký được ghi trước khi gửi lệnh rồi cập nhật kết quả sau. Máy sập hay app bị tắt giữa chừng thì vẫn còn dấu là đã gửi lệnh nào.

## Trình hiển thị trên Windows bị tắt các phím của trình duyệt
Trong WebView2, Ctrl+R và F5 tải lại trang, Ctrl+P mở hộp in. Trong terminal thì Ctrl+R là tìm lệnh cũ. App tắt hết phím của trình duyệt, tự làm lại phần cần: Ctrl +, Ctrl -, Ctrl 0 để đổi cỡ chữ, F5 để quét lại.
Chuột phải trong terminal làm như Windows Terminal: đang bôi đen thì chép, không thì dán. Chương trình tự dùng chuột (htop, vim) thì nhận cú bấm đó, giữ Shift để dán.

## Xuống dòng luôn là LF, kể cả khi lấy code về trên Windows
Git trên Windows đổi LF thành CRLF, mà script gửi lên server nằm sẵn trong chương trình. Bản build như vậy không quét được gì. `.gitattributes` giữ LF, và chương trình không biên dịch được nếu script có ký tự CR.

## Che bí mật: nghi ngờ thì che
Che nhầm một chữ vô hại thì chỉ hơi khó đọc, để lọt một mật khẩu thì không lấy lại được. Đổi lại, có một nút để xem nguyên văn đúng file đó, chỉ hiện trên màn hình và không lưu. Danh sách những dòng phải giữ nguyên nằm trong test,
vì che cả `NOPASSWD: ALL` hay `proxy_pass` thì người dùng sẽ mất tin vào phần che.

## Liên kết do chương trình in ra terminal chỉ được chép, không mở
Server lạ có thể in ra liên kết trỏ tới bất kỳ đâu với chữ hiển thị khác hẳn. Chữ dán vào terminal cũng bị bỏ ký tự điều khiển, để không đoạn dán nào tự thoát ra khỏi dấu bao của nó rồi chạy lệnh.

## Ghi kết quả ra file bằng `-o`
Dấu `>` của Windows PowerShell ghi UTF-16 và làm hỏng chữ tiếng Việt. Mọi lệnh in ra JSON đều nhận `-o`, và file UTF-16 vẫn đọc vào được.

## Kiểm bản Windows bằng ba cách
Bản biên dịch chéo chạy qua Wine ngay trên máy Linux có các container test (đăng nhập, quét, thao tác). App có cửa sổ thì cần WebView2 nên chạy trên máy Windows của GitHub Actions, nối tới một Linux trong WSL, bấm bằng phím và chuột thật.
Trang của app được điều khiển thẳng qua cổng gỡ lỗi của WebView2, không qua EdgeDriver: driver phải đúng phiên bản với WebView2, và nó truyền cấu hình bằng biến môi trường, thứ WebView2 bỏ qua khi app chạy bằng quyền administrator như trên máy của GitHub.
Phút chạy trên máy Windows của GitHub đắt hơn máy Linux (0,010 so với 0,006 đô mỗi phút, 12/2026), nên bản Windows chỉ dựng khi có người bấm chạy tay (Actions, Windows, Run workflow; GitHub chỉ hiện nút đó khi file workflow đã có trên `main`), xong thì để lại một bản phát hành nháp chờ bấm Publish. Phần kiểm tra thường ngày chạy trên Linux.

## Server chậm thì chờ, không đăng nhập lại
Máy hỏng systemd-logind, DNS hay LDAP cần khoảng 25 giây mới cho vào, mà đó lại đúng là máy người ta mở app ra để xem. Đăng nhập lần nữa cũng phải chờ ngần ấy, còn làm nó nặng thêm và bị fail2ban để ý.
Vì vậy mỗi bước đăng nhập được chờ tới 75 giây trên một kết nối duy nhất, dưới mức 80 giây im lặng mà kết nối tự cắt. Màn hình nói đang chờ gì và luôn có nút Hủy.

## Ổ mạng được hỏi riêng, và không bao giờ đi qua ổ đã chết
Chương trình nào đụng vào một ổ NFS, SMB hay sshfs mà máy bên kia đã chết cũng bị treo, kể cả `df`, `ls`, `find` và phép thử `[ -e ]` của shell. Vì vậy app đọc bảng mount trước, bỏ ổ mạng ra khỏi `df`, rồi hỏi riêng từng ổ bằng một câu `stat -f` có giới hạn 2 giây.
Ổ nào không trả lời thì đó chính là vấn đề cần báo. Phép đo nào phải đi qua mọi file (`du`, `find`, `grep -r`) mà bên dưới có ổ như vậy thì không chạy, vì các lệnh này ghé qua cả những chỗ được dặn là bỏ qua.
Với ổ dựa trên FUSE (sshfs, rclone, s3fs), kernel không cho dừng một câu hỏi đã giao đi, `kill -9` cũng không được. Đây là ngoại lệ duy nhất của việc không để lại gì trên server: một câu `stat -f -c xray` có thể nằm chờ tới khi ổ trả lời hoặc được gỡ ra.
Nó không giữ file nào, app thấy nó thì không hỏi thêm câu thứ hai, và màn hình có ghi rõ. Với NFS và SMB thì câu hỏi dừng được nên không có gì ở lại.

## Ai đã vào máy: hỏi `last` trước, không có thì đọc log của sshd
Debian 13, Ubuntu 26.04 và openSUSE 16 bỏ `last` cùng các file wtmp, btmp vì định dạng cũ hỏng vào năm 2038. Gói thay thế (wtmpdb) không cài sẵn, mà app thì không cài gì lên server.
Vì vậy khi `last` không có hoặc không biết gì, app ghép dòng "Accepted" với dòng "session closed" của cùng một phiên trong journal. Cách này còn cho biết người ta vào bằng khóa hay bằng mật khẩu.
Log bị cắt theo ngày nên có thể thiếu lần cũ, và user thường không đọc được log của hệ thống: cả hai trường hợp đều hiện thành lời.

## Chưa đọc được thì không nói là không có
Bảy bài điều tra trả lời bằng cách đọc nhiều chỗ. Khi một chỗ bị thiếu quyền, hết giờ hoặc bị cắt mà câu trả lời vẫn là "không thấy gì lạ" thì người ta tin nhầm đúng lúc cần biết nhất.
Mỗi bước vì vậy khai báo nó dựa vào phần nào. Phần nào chưa đọc hết thì bước đó ghi "Chưa biết chắc" kèm lý do, và kết luận của cả bài cũng nói theo. Tìm thấy vấn đề thì vẫn báo như thường, kèm chữ "có thể còn nữa".
Log của sshd còn có một phép thử riêng: nó phải ghi ít nhất một lần đăng nhập, là lần của chính app. Không có dòng nào thì log đó không chứng minh được gì, dù đọc bằng root.

## Không có `ss` thì đọc bảng của kernel
`/proc/net/tcp` kể cùng một chuyện với `ss`, chỉ thiếu độ trễ, lượng dữ liệu và sức chứa của hàng chờ, và đọc chậm hơn khi server có rất nhiều kết nối. Vì vậy `ss` vẫn được hỏi trước.
Server chỉ gửi về những dòng thuộc về chỗ đang xem. App viết lại chúng đúng kiểu của `ss`, nên phần còn lại chỉ phải hiểu một định dạng. Cột nào không biết thì để trống, không ghi số 0.

## Chỉ phép đo nặng mới nhường CPU
Bản 1.0 chạy mọi lệnh với `nice -n 19`. Trên server đang kịch CPU thì lệnh đó gần như không được chia phần nào: màn RAM mất 19 giây và nhiều dòng quá giờ, đúng lúc người trực cần xem nhất.
Một lần đọc chỉ tốn vài chục mili giây CPU nên giờ chạy ở mức bình thường, cùng màn đó còn 1,4 giây. Phép đo đi qua nhiều file (`du`, `find`, `grep -r`) thì vẫn nhường mọi việc khác.

## v2.0: cảnh 3D là mô hình trên bàn, số đo đứng ở lề
Bản 1.0 để nhãn trôi trên từng khối, tô màu theo loại và đặt nút ở cả bốn góc nên mắt không biết nhìn đâu trước. Giờ cả server là một mô hình màu giấy trên một tấm đế, chia khu như bản vẽ kiến trúc.
Số đo quan trọng nhất đứng thành hai cột ở lề, mỗi số có một đường mảnh dẫn tới đúng khối của nó. Khối bình thường không có màu: thấy vàng hay đỏ là chỗ cần xem, thấy xanh là thứ đang chạy hoặc đang chọn.
Chú thích chỉ đứng ở chỗ trống, cửa sổ chật thì đứng nhờ trên mặt đế: không đè lên khối, chữ hay dây nối nào. Chỗ đỏ và vàng được xếp trước, hết chỗ thì bỏ bớt chú thích bình thường, khung bên vẫn kể đủ. Thiếu một câu trong cảnh đỡ hại hơn hai câu chồng lên nhau.
Vào một phần hay một chỗ bên trong cũng cùng một kiểu: một tấm đế, các khu nằm sát nhau và thẳng mép. Mọi chỗ dùng chung một bộ dựng (`ui/src/kit.ts`) nên không chỗ nào lệch phong cách.
Khối mọc lên theo một đợt sóng khi mới vào, 0,7 tới 1,1 giây, và nhãn chỉ hiện khi sóng xong. Máy đặt giảm chuyển động thì không có gì chạy.

## Khung bên phải chỉ có khi cần
Ở toàn cảnh, cảnh chiếm cả màn hình và chỉ có một câu kết luận ("4 chỗ cần xử lý ngay"). Bấm vào câu đó hoặc vào một chỗ thì khung đọc mới mở. Việc ít dùng nằm sau ba menu: Điều tra, Hiển thị, Việc khác.

## Nhiều server: mỗi server giữ nguyên chỗ của nó, chỉ server đang xem dùng card đồ họa
Trang giữ mọi server đang mở nên quay lại là đúng thư mục, đúng bảng đang đọc, terminal vẫn chạy và phím gõ về lại đúng terminal đó. Cảnh 3D thì chỉ dựng cho server trên màn hình, vì mỗi cảnh giữ một phần bộ nhớ của card và trình duyệt chỉ cho mở số cảnh có hạn.
Danh sách bên cạnh không phân biệt server đã lưu, tên trong `~/.ssh/config`, server gõ tạm và file cũ: tất cả là một dòng, vẽ rỗng khi chưa mở và đặc khi đang mở. Không nhập từ PuTTY hay MobaXterm, theo ý người dùng.

## Tìm theo chủ đề nằm trong ô tìm chung
Gõ "cron", "tường lửa" hay "dmesg" là tìm chủ đề chứ không phải tìm tên. Tên trùng khớp hoàn toàn vẫn đứng trước, rồi tới chủ đề, rồi mới tới tên chỉ chứa chữ đó. Bảng từ nằm ở `ui/src/topics.ts`, không cần gõ dấu.

## File khóa gõ sai đường dẫn thì dừng ngay
`ssh` bỏ qua file khóa không có và đi hỏi mật khẩu, làm người ta tưởng server từ chối khóa. App nói thẳng là không có file đó. Khóa ghi trong `~/.ssh/config` thì vẫn theo cách của `ssh`.

## Bản đồ nhiều server chỉ ghép những gì mỗi máy tự thấy
Không quét mạng, không cài gì để nghe lén. Mỗi lần quét ghi lại máy đó đang nối với ai, ở port nào, chương trình nào. Ghép nhiều lần quét lại thì ra ai gọi ai, và khi cả hai đầu đều đang mở thì biết luôn chương trình ở cả hai đầu.
- Kết nối của container không hiện trong `ss` của máy chứa, vì container có mạng riêng. Nhưng `/proc/PID/net/tcp` ai cũng đọc được và số inode của nó cho biết đó là mạng nào, nên đọc được mà không cần root và không cần chui vào container.
- TIME-WAIT là cuộc gọi đã xong trong một phút vừa rồi, nên thấy được cả kiểu gọi ngắn như API. SYN-SENT đã phải gửi lại ít nhất một lần là gọi mà không ai trả lời: vẽ màu cam vì đây là thứ người trực cần nhất. Cuộc gọi chưa tới một giây thì chưa biết, nên được nhìn lại ở cuối lần quét, đúng cuộc gọi đó còn chờ mới tính. Không lấy "lại có một cuộc gọi khác tới cùng chỗ" làm bằng chứng, vì một chương trình gọi liên tục và vẫn được trả lời cũng trông như vậy. Windows không đếm số lần gửi lại nên tính theo lúc cuộc gọi bắt đầu.
- Hai máy ở hai nơi có thể cùng một địa chỉ riêng như 172.17.0.1. Chỉ nhận là máy đó khi chính nó cũng thấy cuộc gọi, không thì để là máy lạ. Bốn địa chỉ lạ trở lên cùng một dải thì gom thành một ô.
- Kết nối SSH của chính app không vẽ lên bản đồ.

## Bản đồ đọc từ trái sang phải
Bên trái gọi, bên phải được gọi. Trong mỗi máy chỉ hiện port có người gọi và chương trình nằm trên đường đi, không phải mọi thứ. Máy đang mở là mô hình đầy đủ, máy theo lần quét cũ chỉ là tấm mỏng, địa chỉ chưa biết là một thẻ. Bấm vào đâu cũng có câu "nếu cái này ngừng thì ai bị ảnh hưởng", tính cả những máy gọi vòng.
Trên bản 2D dây đi vòng qua khe giữa các máy, vì dây chui sau lưng một máy nhìn như đi ra từ máy đó.

## Port đầy hàng chờ là lỗi nặng
Khi chương trình không nhận kết nối nữa, kernel giữ người gọi trong hàng chờ, đầy thì bỏ luôn. Port vẫn mở, `systemctl` vẫn báo đang chạy, chỉ có người gọi là treo. `ss` có đủ số để biết nên app nói thẳng ra. Bảng của kernel (khi không có `ss`) không ghi hàng chờ dài bao nhiêu, nên khi đó chỉ ghi số đang chờ.

## So hai máy: mở chủ đề nào mới đọc chủ đề đó
Đọc hết mọi thứ của hai máy rồi mới so thì vừa lâu vừa nặng, mà phần lớn không ai xem. Nên chia thành 13 chủ đề (gói cài đặt, service, tham số kernel, người dùng, SSH, tường lửa, thư mục...), bấm vào chủ đề nào mới hỏi đúng chủ đề đó, hai máy cùng lúc, giữ lại để quay về không phải hỏi lần nữa. Mẫu so sánh chỉ là danh sách chủ đề theo thứ tự nên xem trước, cho từng câu hỏi: một máy chạy một máy lỗi, chuyển sang máy mới, hai máy phải giống nhau, bảo mật. Tự tạo mẫu riêng được.
- Mở đầu là hai mô hình 3D cùng hình dạng, dựng từ hai lần quét đã có nên hiện ngay: thứ gì đứng ở đâu bên này thì đứng đúng chỗ đó bên kia, chỗ giống nhau mờ đi, thứ một bên không có thì để lại ô trống viền xanh. Xoay một bên thì bên kia xoay theo.
- Mỗi dòng chạy ngang qua cả hai khung nên hai bên luôn thẳng hàng, như WinMerge. Màu xanh là khác nhau. Màu đỏ vẫn chỉ dành cho lỗi.
- Khác nhau chưa chắc là đáng xem. Tên máy, địa chỉ, machine-id, khóa của máy, RAM đang dùng thì vốn phải khác: gom vào một dòng, bấm mới hiện. Unit chỉ nằm chờ unit khác gọi cũng vậy, vì có hay không là do bản hệ điều hành.
- Ngược lại, thứ đáng ra phải khác mà lại giống thì nói ra: hai máy trùng machine-id hay trùng khóa SSH thường là do nhân bản máy ảo.
- Bên nào không đọc được thì ghi là chưa đọc được, không tính là khác. Bí mật bị che ở cả hai bên thì nói là không so được, không nói là giống.
- File so bằng `sha256sum` chạy trên server, không tải nội dung về. Chỉ khi mở một file mới đọc nội dung của nó. Thư mục chỉ một máy có thì hiện một dòng kèm số mục bên trong.
- Server chưa mở vẫn so được theo lần quét cũ, phần nào lần quét không giữ thì mời nối vào ngay tại đó.

## Kubernetes: đọc từ chính node, không cần quyền của cụm
Người trực thường có root trên node hơn là có file cấu hình của cụm, và lúc API server chết thì `kubectl` cũng im theo. Nên app hỏi thẳng bộ chạy container (`crictl`), thư mục `/proc` và các luật NAT mà kube-proxy đã viết cho kernel. Có `kubectl` và chìa khóa dùng được thì mới đọc thêm cả cụm: node, workload, Service, sự kiện.
- Chìa khóa thử theo thứ tự: của chính tài khoản đang dùng, của cụm (`admin.conf`, k3s, rke2), rồi tới chìa của kubelet, thứ này chỉ thấy được node của nó và pod trên đó. Màn cụm ghi rõ đang hỏi bằng chìa nào. `kubectl` được dặn không ghi bộ nhớ tạm ra đĩa.
- Tên hiện ra là tên người ta đặt: `web`, không phải `web-6b69889bd8-fwx88`. Phần đuôi do Kubernetes tự đặt không bao giờ có nguyên âm, nên phân biệt được với tên thật. Tên đầy đủ vẫn nằm trong khung đọc và ô tìm nhận cả `namespace/pod` lẫn `pod/tên` như `kubectl` in ra.
- NodePort và địa chỉ Service không có chương trình nào nghe, `ss` không thấy gì. App đọc luật NAT rồi nói thẳng port đó của Service nào và những pod nào nhận ở phía sau. Service không có pod nào thì báo ngay từ lần quét.
- Cuộc gọi tới địa chỉ Service được đi theo tới đúng pod nhận nó, kể cả khi pod nằm ở node khác đang mở.
- Không đọc được kube-proxy chạy kiểu IPVS và Cilium dùng eBPF, vì hai kiểu đó không để lại luật NAT.

## Restart trong Kubernetes là dừng container đó, kubelet tự dựng lại
`crictl stop -t 30`, cho chương trình 30 giây để dọn dẹp; không ghi `-t` thì crictl giết luôn. Pod không đổi chỗ, không đổi tên, và làm được cả khi API server chết. App chỉ dừng đúng container đang nhìn thấy: nếu nó vừa bị thay bằng cái khác thì không đụng gì. Kubelet chờ lâu dần giữa hai lần dựng lại, nên chưa thấy cái mới sau 15 giây thì nói đúng như vậy chứ không báo hỏng.

## Pod bị thay không phải là pod bị mất
Cập nhật phiên bản hay xóa pod thì Kubernetes dựng pod mới với tên khác. So hai lần quét theo tên sẽ ra "mất 3 container, thêm 3 container, port đổi chủ", toàn báo động giả. App ghép pod cũ với pod thay nó (cùng namespace, cùng workload) rồi mới so: "web được thay bằng pod mới", "đổi image", "được tạo lại".

## So hai node: pod nào nằm đâu là chuyện của bộ xếp lịch
Pod của Deployment nằm ở node này mà không nằm ở node kia không phải là khác cấu hình, nên không tính là chỗ khác nhau. DaemonSet và pod tĩnh thì tính, vì đáng ra phải có mặt. Chủ đề Kubernetes so phiên bản, cấu hình kubelet, nhãn và taint, mạng của pod, image cùng tên nhưng khác nội dung.
Một máy tự ghi tên hay địa chỉ của chính nó vào cấu hình (`--hostname-override`, `advertise-address`) cũng không phải là khác nhau, áp dụng cho mọi chủ đề.

## Windows Server: đọc bằng PowerShell 5.1 đi qua stdin, không ghi gì xuống đĩa
Máy nào từ Server 2016 trở lên cũng có sẵn PowerShell 5.1, nên script chỉ dùng cú pháp của bản đó. App bật `powershell` với một dòng ngắn rồi gửi script qua stdin, không có file tạm, không `-EncodedCommand`, không `-ExecutionPolicy`, không base64: đó là những thứ phần mềm diệt virus hay chặn, và người canh máy nhìn vào nhật ký vẫn đọc được app đã chạy gì.
- Script được đọc bằng `FileStream` mở trên chính đầu vào chuẩn, không dùng `[Console]::In` có sẵn. OpenSSH của Windows đưa cho chương trình một đường ống kiểu bất đồng bộ, và bộ đọc có sẵn của .NET hỏi đúng lúc ống đang trống thì chờ mãi, kể cả khi dữ liệu tới ngay sau đó. Trong mạng nội bộ hầu như không gặp vì script tới trước khi PowerShell kịp mở. Mạng chậm, script dài hay tải file lên thì kẹt. Đã dựng lại được cả hai trường hợp trên máy thật.
- Số dòng của script được báo trước, vì phần tới sau nó trên cùng đường ống có thể là một file đang tải lên.
- Nó cũng mời đăng nhập kiểu hỏi đáp rồi từ chối ngay. App thử một lần, biết là máy câm thì chuyển qua mật khẩu và nhớ lại để không tốn lượt thử của tài khoản.
- Số đo CPU, RAM, ổ đĩa đọc thẳng từ `HKEY_PERFORMANCE_DATA`, theo số hiệu của từng bộ đếm nên không dính tên theo ngôn ngữ. Hỏi qua WMI thì lần đầu sau khi máy bật mất 4 tới 11 giây, làm lần quét đầu tiên quá hạn và phải làm lại; đọc thẳng mất chưa tới 0,1 giây và ra đúng những con số đó (đã đối chiếu 32 bộ đếm trên Windows Server 2022 và 2025). Đổi lại phải tự tách khối dữ liệu nhị phân, khoảng 20 dòng trong `head.ps1`.
- `netsh http show` cũng mất vài giây ở lần đầu nên cho chạy bên cạnh ngay từ đầu, tới lượt thì lấy kết quả.
- Nhật ký sự kiện được đọc theo giá trị, không theo câu chữ, vì câu chữ đổi theo ngôn ngữ của Windows.
- Dung lượng thư mục đo bằng `robocopy /L`, chỉ liệt kê chứ không chép. Nhanh hơn PowerShell nhiều lần và đi được đường dẫn dài.
- Tìm chữ dùng bộ đọc file của .NET thay cho `findstr`, vì `findstr` không đọc được UTF-16 mà log của Windows hay dùng.
- Những gì Windows tự chạy cho nó gom thành một khối. Người trực cần thấy IIS, SQL Server, PostgreSQL, không cần thấy sáu chục service có sẵn.
- Không có nút tắt Defender, tắt tường lửa hay xóa nhật ký sự kiện. Đó là những việc phải làm có chủ ý, trong terminal, bằng chính tay mình.
- Đường dẫn trong app viết `C:/inetpub`, lúc hiện ra thì là `C:\inetpub`. Dán kiểu nào vào ô tìm cũng được.
- So một máy Windows với một máy Linux thì chỉ so hệ điều hành, phần cứng, port. Hai máy Windows có cùng SID (dựng từ một bản sao chưa sysprep) thì báo: từ các bản vá sau ngày 29/8/2025, Windows 11 24H2, 25H2 và Windows Server 2025 không cho hai máy như vậy đăng nhập qua lại bằng Kerberos hay NTLM nữa.
- Container và Kubernetes trên Windows chưa làm: danh sách container nằm trong màn của service Docker, chưa mở terminal vào trong được.

## Truyền file đi qua chính script, không dùng SFTP
SFTP luôn chạy bằng tài khoản đăng nhập, nên không lấy được file chỉ root đọc và không ghi được vào `/etc` dù đã dùng sudo. Có server còn tắt hẳn SFTP. App gửi một script nhỏ, server trả file ra stdout hoặc nhận file từ stdin, đi trong kết nối SSH đang có, dùng đúng quyền đang dùng.
- Tải về không đổi gì trên server nên Chỉ xem vẫn làm được. Cả thư mục thì server nén ngay trên đường đi (`tar.gz`, trên Windows là `zip`), không tạo file tạm trên đó. File `zip` do script tự ghép: bộ ghi có sẵn của .NET Framework đòi biết mình đang ở byte thứ mấy, mà đường ống thì không trả lời được câu đó. Phần nén vẫn là của `GZipStream`, script chỉ đặt nó vào khuôn của `zip`, kể cả khuôn cho file trên 4 GB.
- Tải lên thì ghi vào một file tạm nằm cạnh, đủ từng byte mới đổi tên thành file thật. Đứt mạng, ổ đầy, bấm dừng thì file cũ vẫn nguyên và file tạm bị xóa. Ghi đè thì giữ quyền và chủ của file cũ. Chỗ nào không tạo được file tạm (chỉ có quyền ghi vào file, không có quyền trong thư mục) mới ghi thẳng.
- Trên Windows, bấm dừng là OpenSSH giết luôn chương trình nên phần dọn dẹp cuối script không kịp chạy. Vì vậy file tạm mở bằng cờ `DeleteOnClose`: chương trình chết kiểu gì thì Windows cũng tự xóa nó. Tới đủ rồi file mới được đặt thêm một tên thứ hai (hard link), và chỉ tên đó ở lại. Ổ không có hard link (FAT) thì chép sang.
  Cờ này phải viết bằng đúng kiểu của nó. Viết bằng chữ thì PowerShell chọn nhầm hàm dựng khác của `FileStream` và bỏ cờ đi mà không báo gì.
- Script kết thúc bằng `exit` nằm cùng khối với phần chạy: lỡ hỏng giữa chừng thì phần còn lại của file không bao giờ bị shell đọc như lệnh. Có test gửi một file đầy lệnh `touch` để chắc điều đó.
- File chưa tải xong mang đuôi `.part` trong Downloads, xong mới có tên thật. Trùng tên thì thêm số. Tên có ký tự Windows không cho dùng thì thay bằng gạch dưới.
- Mỗi server mỗi chiều chỉ đi một file một lúc, và luôn chừa một đường để quét. Chưa tải lên nguyên thư mục được, app nói hãy nén lại trước.

## Chuyển tiếp port chỉ mở ở 127.0.0.1
Database, trang quản trị thường chỉ nghe trong máy hoặc trong mạng kín. Bấm một nút ở màn của port, hay của máy mà server đang gọi tới, là port đó có mặt trên máy bạn, đi trong đường SSH đang có.
- App chỉ nghe ở 127.0.0.1 nên máy khác trong mạng không dùng ké được. Đóng app hay ngắt kết nối thì port đóng theo.
- App nối thử ngay lúc mở: không ai nghe ở đầu kia, hay server cấm chuyển tiếp, thì nói liền chứ không đợi tới lúc dùng.
- OpenSSH của Windows nhận lời trước rồi mới đi hỏi: không ai nghe ở đầu kia thì nó mở kênh xong lại ngắt ngay. App chờ thêm 0,4 giây sau câu nhận lời đó mới coi là được.
- Giữ nguyên số port nếu được (5432 vẫn là 5432), dưới 1024 thì cộng 8000 (80 thành 8080). Port 3389 thành 13389 vì Remote Desktop không cho nối vào 3389 của chính máy mình.
- Trước khi nghe, app thử nối vào port đó trên máy bạn. Windows cho hai chương trình cùng nghe một port mà không báo gì, nên phải tự hỏi trước.
- Đây là port duy nhất bản desktop mở ra, và chỉ khi bạn bấm.
