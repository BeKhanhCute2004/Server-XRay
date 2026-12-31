// The page as a plain file: no program behind it, only the recorded sample.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { check, finish } from '../e2e/lib.mjs';
import { browser, layout, page, pick, visible } from './lib.mjs';

const b = await browser(), p = await page(b), asked = [];
p.on('request', r => { if (!/^(file|data|blob):/.test(r.url())) asked.push(r.url()); });
const see = async (text, what, t = 8000) => check(await visible(p.getByText(text)).waitFor({ timeout: t }).then(() => true, () => false), what);
const type = async t => { await p.fill('#q', t); await p.keyboard.press('Enter'); };

await p.goto(`file://${process.cwd()}/ui/dist/index.html`);
await see('máy ảo mẫu', 'mở thẳng vào máy mẫu');
await p.waitForTimeout(1200);
await p.shot('page-1');
for (const c of ['Mạng', 'Phần mềm', 'CPU và RAM', 'Lưu trữ']) {
  await p.getByRole('button', { name: c, exact: true }).click();
  check(await p.locator('aside h2').innerText() === c, `phần ${c} có khung bên của nó`);
}
await p.getByRole('button', { name: 'Toàn cảnh', exact: true }).click();
check(await p.locator('aside').count() === 0, 'ở toàn cảnh thì cảnh 3D chiếm cả màn hình');
await p.locator('.verdict').click();
await see('Tình trạng', 'bấm câu kết luận thì mở danh sách chỗ có vấn đề');
await pick(p, 'Điều tra', 'Ổ đĩa đầy');
await see('Đáng nghi nhất', 'bài điều tra ra kết luận');
await p.shot('page-2');
await p.keyboard.press('Escape');
await type('nginx');
await see('Liên quan', 'tìm tên rồi Enter là vào thẳng chỗ đó');
await p.getByRole('button', { name: /^Log/ }).first().click();
await see('Tự gõ thì là', 'xem log kèm lệnh tương đương');
await p.shot('page-3');
await p.fill('#q', 'tuong lua');
await see('Firewall', 'tìm theo chủ đề, không cần gõ dấu');
await p.keyboard.press('Enter');
await see('Tự gõ thì là', 'Enter là vào thẳng phần đó');
check(/firewall/.test(await p.locator('nav [aria-pressed=true]').innerText()), 'mở đúng thẻ nói về firewall');
await type('/etc/nginx');
await see('Số mục', 'mở thư mục bằng đường dẫn');
await type('/khong/co/that');
await see('Không tìm thấy', 'đường dẫn không có trong bản mẫu');
await p.fill('#q', '');
for (let i = 0; i < 4; i++) await p.keyboard.press('Escape');
await see('điểm sức khỏe', 'Esc đưa về toàn cảnh');
await pick(p, 'Việc khác', 'Lịch sử các lần quét');
await see('thì đầy sau khoảng', 'so với lần quét ba ngày trước: thứ gì đã đổi và ổ đĩa còn chịu được bao lâu');
await p.waitForTimeout(800); await p.shot('page-4');
for (let i = 0; i < 4; i++) await p.keyboard.press('Escape');
check((await layout(p)).length === 0, `bố cục máy tính: ${await layout(p)}`);
await p.setViewportSize({ width: 390, height: 844 });
await p.waitForTimeout(400);
check((await layout(p)).length === 0, `bố cục điện thoại: ${await layout(p)}`);
await p.shot('page-phone');
check(asked.length === 0, `không gọi ra mạng: ${asked}`);
check(p.trouble.length === 0, `trình duyệt không báo lỗi: ${p.trouble.slice(0, 5).join(' | ')}`);

console.log('File hỏng, và lỗi bên trong giao diện');
{
  // What breaks here is expected, so this page has complaints of its own.
  const q = await page(b), good = JSON.parse(gunzipSync(readFileSync('samples/session.json.gz')).toString()), says = async (t, what) => check(await q.getByText(t).first().waitFor({ timeout: 8000 }).then(() => true, () => false), what);
  const open = async spoil => {
    const x = structuredClone(good); spoil(x);
    await q.goto(`file://${process.cwd()}/ui/dist/index.html`); await q.getByText('máy ảo mẫu').waitFor();
    await q.setInputFiles('#file', { name: 'hong.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(x)) });
  };
  await open(x => { x.snapshot.nodes = 'không phải danh sách'; });
  await says('File này không phải kết quả', 'file không đúng kiểu thì bị từ chối bằng lời');
  await open(x => { x.snapshot.health = {}; });
  await says('File này không phải kết quả', 'file thiếu một phần cũng vậy');
  await open(x => { x.snapshot.health.findings = [{ severity: 'crit', title: { a: 1 } }]; });
  await q.locator('.verdict').click();
  await says('Phần này vấp lỗi', 'khung bên không vẽ được thì nói ra');
  check(await q.locator('canvas').isVisible() && await q.getByRole('button', { name: 'Mạng', exact: true }).isVisible(), 'cảnh 3D và các nút vẫn còn');
  await q.shot('page-broken-1');
  await q.fill('#q', 'nginx', { timeout: 5000 }); await q.keyboard.press('Enter');
  await says('Liên quan', 'đi tới chỗ khác thì dùng tiếp được');
  await q.evaluate(() => { setTimeout(() => { throw new Error('thử nút hỏng'); }); });
  await says('thử nút hỏng', 'nút bấm bị lỗi thì cũng hiện thành lời');
  await q.getByRole('button', { name: 'Đóng', exact: true }).last().click();
  await open(x => { x.snapshot.edges = [null]; });
  await says('Giao diện vấp lỗi nên phải dừng lại', 'hỏng tới mức không vẽ được gì thì vẫn có lời, không phải cửa sổ trắng');
  await q.shot('page-broken-2');
  await q.getByRole('button', { name: 'Tải lại giao diện' }).click();
  await says('máy ảo mẫu', 'tải lại là dùng được');
}
await b.close();
finish();
