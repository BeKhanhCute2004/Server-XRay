// The connect screen against real servers (tests/e2e/up.sh first).
import { writeFileSync } from 'node:fs';
import { check, finish, IPS, OUT, sh, sleep, start } from '../e2e/lib.mjs';
import { browser, layout, page } from './lib.mjs';

const ip = IPS.debian12, other = IPS.rockylinux9;
const run = await start();
writeFileSync(`${run.home}/.ssh/config`, `Host may-debian\n  HostName ${ip}\n  User root\n  IdentityFile ${OUT}/key\nHost kho\n  HostName ${other}\n  User root\n  IdentityFile ${OUT}/key\n`);
const b = await browser(), p = await page(b);
const click = name => p.getByRole('button', { name, exact: true }).click();
const see = async (text, what, t = 15000) => check(await p.getByText(text).first().waitFor({ timeout: t }).then(() => true, () => false), what);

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

await p.getByRole('button', { name: 'Đọc bằng sudo' }).first().click();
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
await click('Đổi server');
await see('Đang mở', 'danh sách có phiên đang mở');
await p.shot('connect-6');
await p.locator('.hosts .go').first().click();
await see('điểm sức khỏe', 'quay lại phiên cũ ngay', 1500);
await p.reload();
await see('điểm sức khỏe', 'tải lại trang thì vào lại đúng phiên');

// A saved server
await click('Đổi server');
await p.fill('#to', `root@${other}`);
await p.getByRole('button', { name: /Khóa, bastion/ }).click();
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
await click('Đổi server');
await see('Kho chính', 'hồ sơ đã được lưu');
await click('Sửa');
check(await p.locator('#to').inputValue() === `root@${other}`, 'sửa hồ sơ: điền lại đủ địa chỉ');
await click('Thôi sửa');

// A name from the config file, a wrong address, giving up halfway
await p.fill('#to', '10.77.0.250');
await click('Kết nối');
await see('Đang đăng nhập', 'báo đang làm gì');
await click('Hủy');
check(await p.getByText('Đang đăng nhập').count() === 0, 'hủy được ngay');
await p.fill('#to', `root@${ip}:1`);
await click('Kết nối');
check(await p.locator('.door .note.crit').waitFor({ timeout: 15000 }).then(() => true, () => false), `sai port thì báo rõ: ${await p.locator('.door .note.crit').textContent().catch(() => '')}`);
await p.shot('connect-9');
await p.fill('#to', '');
await see('Lần quét cũ', 'có danh sách lần quét cũ');
await p.locator('section', { hasText: 'Lần quét cũ' }).locator('.go').first().click();
await see('lưu lúc', 'xem lại lần quét cũ không cần server');
await click('Đổi server');

// What people have in their notes is a whole command.
await p.fill('#to', `ssh -L 80:a:80 root@${ip}`);
await click('Kết nối');
await see('Không dùng được -L', 'dán lệnh ssh có thứ app không làm được thì nói rõ là thứ gì');
await p.fill('#to', `ssh -i "${OUT}/key" -p 22 root@${IPS.debian11}`);
await click('Kết nối');
await click('Đúng máy này, nhớ lại');
await see('điểm sức khỏe', 'dán nguyên lệnh ssh thì vào được bằng đúng khóa trong lệnh');
await click('Đổi server');

// Phone
await p.setViewportSize({ width: 390, height: 844 });
await p.waitForTimeout(300);
await p.shot('phone-1');
check((await layout(p)).length === 0, `bố cục điện thoại, màn hình kết nối: ${await layout(p)}`);
await p.locator('.hosts .go').first().click();
await see('điểm sức khỏe', 'mở trên điện thoại');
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
