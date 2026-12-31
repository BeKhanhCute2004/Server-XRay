// The whole server at a glance: flat drawing, filters, chains, saving files, and what stays behind.
import { readFileSync, statSync } from 'node:fs';
import { check, finish } from '../e2e/lib.mjs';
import { SHOTS, browser, layout, page, pick, pins, visible } from './lib.mjs';

const HOME = `file://${process.cwd()}/ui/dist/index.html`, REAL = ['shop-prod-01', '10.20.0', '192.168.50'];
const button = (p, name, exact = false) => p.getByRole('button', { name, exact }).first();
/** What a switch inside the menu of the view says. */
const isOn = async (p, name) => { const at = p.getByRole('button', { name: 'Hiển thị', exact: true }); if (await at.getAttribute('aria-expanded') !== 'true') await at.click(); const v = await p.locator('.pop').getByRole('button', { name }).getAttribute('aria-pressed'); await at.click(); return v === 'true'; };
const see = async (p, text, what, t = 8000) => check(await visible(p.getByText(text)).waitFor({ timeout: t }).then(() => true, () => false), what);
const size = path => { const b = readFileSync(path); return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; };

// ---- With a graphics card
{
  const b = await browser(), p = await page(b);
  await p.goto(HOME);
  await see(p, 'máy ảo mẫu', 'mở máy mẫu');
  await p.waitForTimeout(800);
  await pick(p, 'Hiển thị', /^Có vấn đề/);
  await see(p, 'Chỉ hiện: Có vấn đề', 'lọc phần có vấn đề, trên màn hình có ghi đang lọc gì');
  await p.waitForTimeout(400);
  check((await pins(p)).some(t => /^image-resizer/.test(t)), `chỗ có vấn đề có tên trên cảnh: ${(await pins(p)).join(' | ')}`);
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
  check(!await isOn(p, /^Có vấn đề/), 'Esc bỏ bộ lọc');
  await p.keyboard.press('t');
  check(await isOn(p, 'Nhìn từ trên'), 'phím T nhìn từ trên');
  await p.waitForTimeout(300);
  await p.shot('view-top');
  await p.keyboard.press('2');
  check(await button(p, 'Mạng', true).getAttribute('aria-pressed') === 'true', 'phím 2 sang phần mạng');
  await p.keyboard.press('1');
  await p.fill('#q', 'nginx'); await p.keyboard.press('Enter');
  await button(p, 'Ai cần nó, nó cần ai').click();
  await see(p, /Quanh nginx: \d+ thứ nó cần, \d+ thứ cần nó/, 'từ một service về toàn cảnh cùng chuỗi phụ thuộc');
  await p.waitForTimeout(400);
  await p.shot('view-chain');
  await p.keyboard.press('Escape');

  // Every kind of file, plain and with invented names.
  const save = async (name, to) => { const [d] = await Promise.all([p.waitForEvent('download'), p.getByRole('dialog').getByRole('button', { name }).click()]); await d.saveAs(`${SHOTS}/${to}`); return d.suggestedFilename(); };
  await pick(p, 'Việc khác', 'Xuất file');
  await p.shot('view-export');
  const name = await save(/Ảnh cảnh 3D/, 'out-3d.png');
  check(/^shop-prod-01-\d{8}-\d{4}-3d\.png$/.test(name), `tên file dễ nhận ra: ${name}`);
  check(size(`${SHOTS}/out-3d.png`).w > 1500, `ảnh 3D đủ nét: ${JSON.stringify(size(`${SHOTS}/out-3d.png`))}`);
  await save(/dán vào tài liệu/, 'out-flat.png');
  await save(/SVG/, 'out-flat.svg');
  await save(/JSON/, 'out-full.xray.json');
  check(size(`${SHOTS}/out-flat.png`).w > 2000, `bản vẽ PNG đủ nét: ${JSON.stringify(size(`${SHOTS}/out-flat.png`))}`);
  const svg = readFileSync(`${SHOTS}/out-flat.svg`, 'utf8');
  check(svg.includes('shop-prod-01') && svg.includes('image-resizer') && !/light-dark|var\(/.test(svg), `SVG đứng một mình được, ${Math.round(svg.length / 1024)} KB`);
  const full = JSON.parse(readFileSync(`${SHOTS}/out-full.xray.json`, 'utf8'));
  check(Object.keys(full.details).length > 40, 'JSON đầy đủ giữ mọi chỗ đã đọc');

  await p.getByLabel(/^Ẩn danh/).check();
  await p.getByLabel(/Đổi luôn tên/).check();
  const hidden = await save(/JSON/, 'out-hidden.xray.json');
  check(hidden.startsWith('server-1-'), `tên file cũng ẩn danh: ${hidden}`);
  await save(/SVG/, 'out-hidden.svg');
  await save(/Ảnh cảnh 3D/, 'out-hidden-3d.png');
  await save(/dán vào tài liệu/, 'out-hidden.png');
  for (const f of ['out-hidden.xray.json', 'out-hidden.svg']) { const t = readFileSync(`${SHOTS}/${f}`, 'utf8'), left = [...REAL, 'image-resizer', 'shop-api'].filter(x => t.includes(x)); check(left.length === 0, `${f} không còn tên thật: ${left}`); }
  await p.getByRole('button', { name: 'Đóng' }).click();
  await see(p, 'shop-prod-01', 'màn hình trở lại tên thật sau khi chụp');
  check(statSync(`${SHOTS}/out-hidden-3d.png`).size > 50000, 'ảnh 3D ẩn danh có nội dung');
  await p.setInputFiles('#file', `${SHOTS}/out-hidden.xray.json`);
  await see(p, 'server-1', 'mở lại được file ẩn danh');
  await p.goto(HOME);
  await see(p, 'máy ảo mẫu', 'về máy mẫu');

  // In and out of many places: what the graphics card holds must not grow.
  const held = () => p.evaluate(() => ({ ...document.querySelector('main canvas').held, heap: performance.memory?.usedJSHeapSize ?? 0 }));
  const tour = async () => { for (const q of ['nginx', '/etc', '/data', '6379', 'shop-api']) { await p.fill('#q', q); await p.keyboard.press('Enter'); await p.waitForTimeout(120); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.waitForTimeout(80); } };
  await tour(); await tour();
  const before = await held();
  for (let i = 0; i < 12; i++) await tour();
  const after = await held();
  check(after.geometries <= before.geometries + 1 && after.textures <= before.textures + 1, `60 lần vào ra không để lại gì trên card đồ họa: ${JSON.stringify(before)} rồi ${JSON.stringify(after)}`);

  // 2D
  await p.keyboard.press('v');
  await see(p, 'Phân vùng, ổ đĩa', 'phím V sang bản vẽ 2D');
  await p.waitForTimeout(300);
  await p.shot('view-flat');
  check((await layout(p)).length === 0, `bố cục bản vẽ: ${await layout(p)}`);
  const cells = () => p.locator('.sheet g[role=button]').count(), all = await cells();
  await pick(p, 'Hiển thị', /^Có vấn đề/); await p.keyboard.press('Escape');
  const some = await cells();
  check(some < all / 2 && some >= 5, `lọc trên bản vẽ thì chỉ vẽ phần được chọn: ${all} rồi ${some}`);
  await p.keyboard.press('Escape');
  await p.locator('.sheet g[aria-label^="nginx"]').click();
  await see(p, 'Liên quan', 'bấm một ô trên bản vẽ để đi vào trong');
  check(await p.locator('main canvas').count() === 0, 'ở chế độ 2D không dùng card đồ họa');
  await p.reload();
  await see(p, 'Phân vùng, ổ đĩa', 'nhớ lựa chọn 2D cho lần mở sau');
  await p.setViewportSize({ width: 390, height: 844 });
  await p.waitForTimeout(300);
  check((await layout(p)).length === 0, `bố cục 2D trên điện thoại: ${await layout(p)}`);
  await p.shot('view-flat-phone');
  check(p.trouble.length === 0, `trình duyệt không báo lỗi: ${p.trouble.slice(0, 5).join(' | ')}`);
  await b.close();
}

// ---- With one that is too slow
{
  const b = await browser(), p = await page(b, { reducedMotion: 'no-preference' }), cdp = await p.context().newCDPSession(p);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 12 });
  await p.goto(HOME);
  await see(p, /Máy này chỉ vẽ được \d+ hình mỗi giây/, 'vẽ quá chậm thì nói ra và mời sang 2D', 45000);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await button(p, 'Dùng bản vẽ 2D').click();
  await see(p, 'Phân vùng, ổ đĩa', 'bấm một cái là sang 2D');
  await b.close();
}

// ---- Without one
{
  const b = await browser(['--disable-3d-apis']), p = await page(b);
  await p.goto(HOME);
  await see(p, 'Phân vùng, ổ đĩa', 'máy không có WebGL thì tự vẽ 2D');
  await button(p, 'Hiển thị', true).click();
  check(await button(p, '3D', true).isDisabled(), 'nút 3D tắt và nói lý do');
  await button(p, 'Hiển thị', true).click();
  await p.fill('#q', '/etc'); await p.keyboard.press('Enter');
  await see(p, 'Số mục', 'không có WebGL vẫn vào được thư mục');
  check(await p.locator('table').count() > 0, 'và đọc bằng bảng');
  await pick(p, 'Việc khác', 'Xuất file');
  check(await p.getByRole('dialog').getByRole('button', { name: /Ảnh cảnh 3D/ }).count() === 0, 'không mời chụp cảnh 3D khi không có nó');
  check(p.trouble.length === 0, `trình duyệt không báo lỗi: ${p.trouble.slice(0, 5).join(' | ')}`);
  await b.close();
}
finish();
