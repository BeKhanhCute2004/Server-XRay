// The connect screen against real servers (tests/e2e/up.sh first).
import { writeFileSync } from 'node:fs';
import { check, finish, IPS, OUT, sh, sleep, start } from '../e2e/lib.mjs';
import { browser, layout, page, pick, visible } from './lib.mjs';

const ip = IPS.debian12, other = IPS.rockylinux9;
const run = await start();
writeFileSync(`${run.home}/.ssh/config`, `Host may-debian\n  HostName ${ip}\n  User root\n  IdentityFile ${OUT}/key\nHost kho\n  HostName ${other}\n  User root\n  IdentityFile ${OUT}/key\n`);
const b = await browser(), p = await page(b);
const click = name => visible(p.getByRole('button', { name, exact: true })).click({ timeout: 8000 });
const see = async (text, what, t = 15000) => check(await visible(p.getByText(text)).waitFor({ timeout: t }).then(() => true, () => false), what);

await p.goto(run.url);
await see('Server cần soi', 'mở thẳng vào màn hình kết nối');
await see('may-debian', 'thấy tên trong ~/.ssh/config');
await p.shot('connect-1');
check(!(await p.evaluate(() => location.href)).includes('t='), 'vé một lần đã biến mất khỏi thanh địa chỉ');

await p.fill('#to', `deploy@${ip}`);
await click('Kết nối');
await see('Lần đầu nối tới', 'hỏi vân tay của server lạ');
await p.shot('connect-2');
await p.keyboard.press('Enter');
check(await p.getByText('Lần đầu nối tới').isVisible(), 'bấm Enter không vô tình tin máy lạ');
await click('Đúng máy này, nhớ lại');
await see('Mật khẩu của deploy', 'hỏi mật khẩu');
await p.locator('dialog input').fill('sai bét');
await p.keyboard.press('Enter');
await see('Chưa đúng', 'sai mật khẩu thì hỏi lại');
await p.locator('dialog input').fill('Mat-khau-deploy-1');
await p.shot('connect-3');
await p.keyboard.press('Enter');
await see('điểm sức khỏe', 'vào tới toàn cảnh');
await p.waitForTimeout(1500);
await p.shot('connect-4');
check((await layout(p)).length === 0, `bố cục máy tính: ${await layout(p)}`);

await p.locator('.verdict').click();
await see('Thiếu quyền đọc chi tiết', 'nói rõ phần nào chưa đọc được hết');
await p.locator('aside').getByRole('button', { name: 'Đọc bằng sudo' }).click();
await see('Mật khẩu sudo của deploy', 'hỏi mật khẩu sudo');
await p.locator('dialog input').fill('Mat-khau-deploy-1');
await p.keyboard.press('Enter');
await see('quyền root', 'có nhãn quyền root');
check(await p.getByText('Thiếu quyền đọc chi tiết').count() === 0, 'không còn nhóm nào thiếu quyền');

// The server drops the line; the next click picks it up again without a question.
sh('debian12', "kill $(ps -u deploy -o pid=,args= | awk '/ld-linux/ { print $1 }')");
await sleep(500);
await p.fill('#q', '/etc/apt');
await p.keyboard.press('Enter');
await see('Số mục', 'server giết phiên thì tự nối lại, mở được thư mục');
await p.shot('connect-5');
// The box itself suggests a port by its number, so Enter opens the port and not the process of that number.
await p.fill('#q', '5999'); await see('Không có chương trình nào nghe ở port 5999', 'gõ một port không ai nghe thì nói ngay');
await p.fill('#q', '22'); await p.keyboard.press('Enter');
await see('Chương trình đang nghe', 'gõ 22 rồi Enter là mở port 22, không phải PID 22');
await click('Thêm server');
check(await p.locator('.racks li.open').count() === 1 && await p.locator('.racks').getByText('Đang mở, chưa lưu').isVisible(), 'danh sách có server đang mở');
await p.shot('connect-6');
await p.locator('.racks li.open .go').click();
await see('Chương trình đang nghe', 'quay lại server đang mở thì vẫn đúng chỗ đang xem', 1500);
await p.reload();
await see('điểm sức khỏe', 'tải lại trang thì vào lại đúng phiên');

check(await p.locator('.racks li.open').count() === 1, 'vẫn là một dòng, không đẻ thêm dòng nào');

// A saved server
await click('Thêm server');
await p.fill('#to', `root@${other}`);
await p.getByRole('button', { name: /Khóa riêng/ }).click();
await p.getByLabel('File khóa riêng').fill(`${OUT}/khong-co-khoa-nay`);
await click('Kết nối');
await see('không có file này', 'gõ sai đường dẫn khóa thì nói ngay, không đi hỏi mật khẩu');
await p.shot('connect-key');
await click('Bỏ qua'); await click('Thêm server');
await p.fill('#to', `root@${other}`);
await p.getByRole('button', { name: /Khóa riêng/ }).click();
await p.getByLabel('File khóa riêng').fill(`${OUT}/key`);
await p.getByLabel('Lưu với tên').fill('Kho chính');
await p.getByLabel(/Server production/).check();
await p.shot('connect-7');
await click('Kết nối');
await see('Lần đầu nối tới', 'server mới cũng hỏi vân tay');
await click('Đúng máy này, nhớ lại');
await see('điểm sức khỏe', 'vào bằng khóa riêng');
await see('production', 'có nhãn production');
await p.shot('connect-8');
check(await p.locator('.racks li.open').count() === 2, 'hai server cùng mở');
await see('Kho chính', 'server được lưu vào danh sách');
await pick(p, 'Việc với Kho chính', 'Sửa');
check(await p.locator('#to').inputValue() === `root@${other}`, 'sửa hồ sơ: điền lại đủ địa chỉ');
await click('Thôi sửa');

// A name from the config file, a wrong address, giving up halfway
await p.fill('#to', '10.77.0.250');
await click('Kết nối');
await see('Đang đăng nhập', 'báo đang làm gì');
await click('Hủy');
check(await p.getByText('Đang đăng nhập').count() === 0, 'hủy được ngay');
await click('Thêm server');
await p.fill('#to', `root@${ip}:1`);
await click('Kết nối');
const wrong = p.locator('.arrive .note.crit');
check(await wrong.waitFor({ timeout: 15000 }).then(() => true, () => false), `sai port thì báo rõ: ${await wrong.textContent().catch(() => '')}`);
await p.shot('connect-9');
await click('Sửa địa chỉ');
check(await p.locator('#to').inputValue() === `root@${ip}:1`, 'sửa lại được địa chỉ vừa gõ');
await p.fill('#to', '');
await see('Lần quét cũ', 'có danh sách lần quét cũ');
await p.locator('section', { hasText: 'Lần quét cũ' }).locator('.go').first().click();
await see('lưu lúc', 'xem lại lần quét cũ không cần server');
await click('Thêm server');

// What people have in their notes is a whole command.
await p.fill('#to', `ssh -L 80:a:80 root@${ip}`);
await click('Kết nối');
await see('Không dùng được -L', 'dán lệnh ssh có thứ app không làm được thì nói rõ là thứ gì');
await click('Bỏ qua'); await click('Thêm server');
await p.fill('#to', `ssh -i "${OUT}/key" -p 22 root@${IPS.debian11}`);
await click('Kết nối');
await click('Đúng máy này, nhớ lại');
await see('điểm sức khỏe', 'dán nguyên lệnh ssh thì vào được bằng đúng khóa trong lệnh');
check(await p.locator('.racks li.open').count() === 4, 'mở thêm cái nào thì cái cũ vẫn còn đó');
await click('Thêm server');

// Phone
await p.setViewportSize({ width: 390, height: 844 });
await p.waitForTimeout(300);
check(await p.locator('.rail').count() === 0, 'cửa sổ hẹp lại thì danh sách tự cất đi');
await click('Hiện danh sách server'); await p.waitForTimeout(200);
await p.shot('phone-0');
check((await layout(p)).length === 0, `bố cục điện thoại, danh sách server: ${await layout(p)}`);
await p.locator('.racks li.open .go').first().click();
await see('điểm sức khỏe', 'mở trên điện thoại');
check(await p.locator('.rail').count() === 0, 'chọn xong thì danh sách tự cất đi');
await click('Hiện danh sách server'); await click('Thêm server');
await p.waitForTimeout(300);
await p.shot('phone-1');
check((await layout(p)).length === 0, `bố cục điện thoại, màn hình kết nối: ${await layout(p)}`);
await click('Hiện danh sách server'); await p.locator('.racks li.open .go').first().click();
await p.waitForTimeout(800);
await p.shot('phone-2');
check((await layout(p)).length === 0, `bố cục điện thoại, toàn cảnh: ${await layout(p)}`);

// Without a ticket the page says so instead of showing the sample.
const q = await page(b);
await q.goto(run.base);
check(await q.getByText('Chạy lại xray open').first().waitFor({ timeout: 5000 }).then(() => true, () => false), 'mở lại không có vé thì được chỉ cách làm');
check(p.trouble.length + q.trouble.length === 0, `trình duyệt không báo lỗi: ${[...p.trouble, ...q.trouble].slice(0, 5).join(' | ')}`);
await b.close();
await run.stop();
finish();
