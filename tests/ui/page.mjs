// The page as a plain file: no program behind it, only the recorded sample.
import { check, finish } from '../e2e/lib.mjs';
import { browser, layout, page } from './lib.mjs';

const b = await browser(), p = await page(b), asked = [];
p.on('request', r => { if (!/^(file|data|blob):/.test(r.url())) asked.push(r.url()); });
const see = async (text, what, t = 8000) => check(await p.getByText(text).first().waitFor({ timeout: t }).then(() => true, () => false), what);
const type = async t => { await p.fill('#q', t); await p.keyboard.press('Enter'); };

await p.goto(`file://${process.cwd()}/ui/dist/index.html`);
await see('máy ảo mẫu', 'mở thẳng vào máy mẫu');
await p.waitForTimeout(1200);
await p.shot('page-1');
for (const c of ['Mạng', 'Phần mềm', 'CPU và RAM', 'Lưu trữ', 'Toàn cảnh']) await p.getByRole('button', { name: c, exact: true }).click();
await p.getByRole('button', { name: 'Ổ đĩa đầy' }).click();
await see('Đáng nghi nhất', 'bài điều tra ra kết luận');
await p.shot('page-2');
await p.keyboard.press('Escape');
await type('nginx');
await see('Liên quan', 'tìm tên rồi Enter là vào thẳng chỗ đó');
await p.getByRole('button', { name: /^Log/ }).first().click();
await see('Tự gõ thì là', 'xem log kèm lệnh tương đương');
await p.shot('page-3');
await type('/etc/nginx');
await see('Số mục', 'mở thư mục bằng đường dẫn');
await type('/khong/co/that');
await see('Không tìm thấy', 'đường dẫn không có trong bản mẫu');
await p.fill('#q', '');
for (let i = 0; i < 4; i++) await p.keyboard.press('Escape');
await see('điểm sức khỏe', 'Esc đưa về toàn cảnh');
check((await layout(p)).length === 0, `bố cục máy tính: ${await layout(p)}`);
await p.setViewportSize({ width: 390, height: 844 });
await p.waitForTimeout(400);
check((await layout(p)).length === 0, `bố cục điện thoại: ${await layout(p)}`);
await p.shot('page-phone');
check(asked.length === 0, `không gọi ra mạng: ${asked}`);
check(p.trouble.length === 0, `trình duyệt không báo lỗi: ${p.trouble.slice(0, 5).join(' | ')}`);
await b.close();
finish();
