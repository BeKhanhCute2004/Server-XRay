# BLOCKED

Những thứ thử quá ba lần không qua, hoặc cần thứ không có ở môi trường build.

Không có lỗi nào phải bỏ lại. Năm việc dưới đây chỉ làm được khi có đúng máy hoặc đúng giấy tờ:

| | Việc | Vì sao chưa làm được | Đã làm gì thay | Cần gì để xong |
| --- | --- | --- | --- | --- |
| B1 | Đo tốc độ cảnh 3D trên card đồ họa thật | Máy build và máy thử Windows đều không có card, phải vẽ bằng CPU | Đo bằng CPU, giao diện v2.0: 14 hình mỗi giây với 503 mục, 9 lệnh vẽ. Chậm quá thì app mời sang bản vẽ 2D | Mở app trên máy có card, bấm Việc khác rồi Đo độ mượt trên máy này |
| B2 | Chạy trên Windows 10 và Windows 11 bản để bàn | GitHub Actions chỉ có Windows Server 2025, cùng nền với Windows 11 24H2 | Cài, dùng, gỡ tự động trên đó | Cài thử trên một máy Windows 10 và một máy Windows 11 |
| B3 | Gõ tiếng Việt bằng UniKey thật | Máy thử không có UniKey | Gửi chữ có dấu vào app đúng theo cách UniKey gửi (`SendInput` Unicode) | Gõ thử trong terminal và trình sửa file |
| B4 | Ký số bản cài để Windows không hỏi "Run anyway", và để Smart App Control của Windows 11 không chặn hẳn | Cần mua chứng chỉ đứng tên một người hoặc một công ty | README nói rõ từng cảnh báo và cách xử lý, trang phát hành có mã SHA-256 để đối chiếu | Mua chứng chỉ, nếu muốn đưa app cho người khác dùng hoặc máy mình đang bật Smart App Control |
| B5 | Soi Windows Server 2016 và 2019 thật | GitHub Actions chỉ còn máy 2022 và 2025 | Script chỉ dùng cú pháp của PowerShell 5.1, có sẵn trên cả hai bản đó. Lệnh nào máy không có thì phần đó báo là không có, các phần khác vẫn đọc | Thử trên một máy 2016 và một máy 2019 |
