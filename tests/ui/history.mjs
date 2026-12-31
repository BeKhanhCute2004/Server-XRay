// Scan, change the server, scan again: what changed shows in the picture and in words.
import { check, finish, IPS, OUT, put, sh, sleep, start } from '../e2e/lib.mjs';
import { browser, layout, page, pick, pins, visible } from './lib.mjs';

const box = 'ubuntu2404', undo = () => sh(box, `systemctl stop nghe-len 2>/dev/null; rm -f /etc/systemd/system/nghe-len.service /etc/cron.d/la; systemctl daemon-reload; systemctl start shop-api docs 2>/dev/null; true`);
undo(); await sleep(1200);
const run = await start({}, `root@${IPS[box]}`, '-i', `${OUT}/key`);
const b = await browser(), p = await page(b);
const click = name => visible(p.getByRole('button', { name, exact: true })).click({ timeout: 8000 }), past = () => pick(p, 'Việc khác', 'Lịch sử các lần quét');
const see = async (text, what, t = 15000) => check(await visible(p.getByText(text)).waitFor({ timeout: t }).then(() => true, () => false), what);

await p.goto(run.url);
await click('Đúng máy này, nhớ lại');
await see('điểm sức khỏe', 'xray open SERVER -i KHÓA vào thẳng server');
await past();
await see('Đây là lần quét đầu tiên', 'lần đầu thì nói rõ là chưa có gì để so');
await p.keyboard.press('Escape');
await click('Quét lại');
await see('Không có gì thay đổi từ lần quét', 'quét lại khi không đổi gì');

put(box, '/etc/systemd/system/nghe-len.service', `[Unit]
Description=Nghe thu
[Service]
ExecStart=/usr/bin/python3 -c "import socket,time; s=socket.socket(); s.bind(('0.0.0.0',4444)); s.listen(); time.sleep(9999)"
`);
sh(box, `systemctl daemon-reload; systemctl start nghe-len; systemctl stop shop-api; echo '* * * * * root true' > /etc/cron.d/la`);
await sleep(1200);
await click('Quét lại');
await see(/\d+ thay đổi từ lần quét/, 'thấy ngay ở toàn cảnh là có thay đổi');
await p.waitForTimeout(600);
await p.shot('history-1');
const seen = await pins(p), has = (list, name, what) => list.some(t => name.test(t) && what.test(t));
check(has(seen, /^nghe-len/, /mới có/) && has(seen, /^shop-api/, /không còn/) && has(seen, /thay đổi khác/, /file cấu hình/), `đánh dấu trên cảnh 3D: ${seen.join(' | ')}`);
await p.locator('.verdict').click();
await see('Port 4444/tcp', 'khung tình trạng kể thay đổi đáng chú ý');
await p.keyboard.press('Escape');
await p.locator('.since').click();
await see('Dòng thời gian', 'mở phần so sánh');
await see('không còn chạy', 'service đã tắt có trong danh sách');
await p.waitForTimeout(700);
await p.shot('history-2');
check(has(await pins(p), /^shop-api/, /không còn/), 'thứ đã mất vẫn hiện trên cảnh');
check((await layout(p)).length === 0, `bố cục: ${await layout(p)}`);
await p.getByRole('button', { name: /Port 4444/ }).click();
await see('Liên quan', 'bấm vào thay đổi thì tới đúng chỗ');
await p.keyboard.press('Escape');
await see('Dòng thời gian', 'quay lại phần so sánh');

const row = p.locator('.times li');
await row.last().getByRole('button', { name: 'Đặt tên' }).click();
await p.getByLabel('Tên lần quét').fill('trước khi đổi');
await p.keyboard.press('Enter');
await see('trước khi đổi', 'đặt tên cho một lần quét');
check(await row.last().getByRole('button', { name: 'Đã ghim' }).isVisible(), 'lần quét có tên được ghim luôn');
await row.last().locator('.go').click();
await see('Port 4444/tcp', 'so với lần quét khác');
await row.last().getByRole('button', { name: 'Xem' }).click();
await see('lưu lúc', 'xem lại nguyên lần quét cũ');
await p.fill('#q', '6379');
check(await visible(p.locator('.found li', { hasText: '6379/tcp' })).waitFor({ timeout: 4000 }).then(() => true, () => false), 'lần cũ vẫn còn port đã mất');
await p.fill('#q', '');
check(/e2e-ubuntu2404|10\.77/.test(await p.locator('.racks li.here').innerText()), `danh sách vẫn gọi đúng tên server: ${await p.locator('.racks li.here').innerText()}`);
await click('Về lúc này');
await see('Quét lại', 'về lại lúc này');
await past();
const n = await row.count();
await row.nth(1).getByRole('button', { name: 'Xóa' }).click();
await see('không lấy lại được', 'xóa phải hỏi lại');
await p.locator('dialog .danger').click();
await p.waitForTimeout(700);
check(await row.count() === n - 1 || !(await p.getByText('Dòng thời gian').count()), 'xóa được một lần quét');
await p.setViewportSize({ width: 390, height: 844 });
await p.waitForTimeout(400);
if (!(await p.getByText('Dòng thời gian').count())) await past();
await p.waitForTimeout(400);
await p.shot('history-phone');
check((await layout(p)).length === 0, `bố cục điện thoại: ${await layout(p)}`);
check(p.trouble.length === 0, `trình duyệt không báo lỗi: ${p.trouble.slice(0, 5).join(' | ')}`);
await b.close();
await run.stop();
undo();
finish();
