// Several servers at once: the list at the side, groups, searching, switching, and what goes on in one while another is on screen (tests/e2e/up.sh first).
import { writeFileSync } from 'node:fs';
import { check, finish, IPS, OUT, sh, sleep, start } from '../e2e/lib.mjs';
import { browser, layout, page, pick, pins, visible } from './lib.mjs';

const A = IPS.ubuntu2404, B = IPS.ubuntu2604, more = ['kho-1', 'kho-2', 'mail', 'dns-phu', 'giam-sat', 'thu-nghiem'];
const run = await start(), key = `  User root\n  IdentityFile ${OUT}/key\n`;
writeFileSync(`${run.home}/.ssh/config`, `${more.map((n, i) => `Host ${n}\n  HostName 10.99.0.${i + 1}\n${key}`).join('')}Host may-26\n  HostName ${B}\n${key}Host *\n  IdentityFile ${OUT}/key\n`);
const b = await browser(), p = await page(b);
const click = name => visible(p.getByRole('button', { name, exact: true })).click({ timeout: 8000 });
const see = async (text, what, t = 20000) => check(await visible(p.getByText(text)).waitFor({ timeout: t }).then(() => true, () => false), what);
const row = name => p.locator('.racks li', { hasText: name }), list = () => p.locator('.racks').innerText().then(t => t.replace(/\s*\n\s*/g, ' | ')), here = () => visible(p.locator('.seat h1')).innerText();
const until = async (f, t = 6000) => { for (const end = Date.now() + t; Date.now() < end; await sleep(80)) if (await f()) return true; return false; };
const known = async () => { const yes = visible(p.getByRole('button', { name: 'Đúng máy này, nhớ lại' })); if (await yes.waitFor({ timeout: 15000 }).then(() => true, () => false)) await yes.click(); };
const add = async (to, name, group, production) => {
  await click('Thêm server'); await p.fill('#to', to); await p.getByLabel('Lưu với tên').fill(name); await p.getByRole('combobox', { name: 'Nhóm' }).fill(group);
  if (production) await p.getByLabel(/Server production/).check();
};

try {
  console.log('Thêm server, chia nhóm');
  await p.goto(run.url); await see('Server cần soi', 'mở ra là chỗ thêm server');
  check(/Từ ~\/\.ssh\/config \| 7/.test(await list()) && /may-26/.test(await list()), 'có sẵn các tên trong ssh config');
  await add(`root@${A}`, 'web-01', 'Công ty A'); await click('Kết nối'); await known();
  await see('điểm sức khỏe', 'vào server thứ nhất');
  check(/^Công ty A \| 1 \| web-01/.test(await list()), `nằm đúng nhóm: ${(await list()).slice(0, 60)}`);
  await add(`deploy@${B}`, 'db-01', 'Công ty A', true); await click('Chỉ lưu');
  await see('db-01', 'lưu mà chưa cần kết nối');
  check(await row('db-01').getAttribute('class') === 'shut', 'server chưa mở thì vẽ rỗng');
  await add(`root@${B}`, 'file-01', 'Kho'); await click('Chỉ lưu'); await see('file-01', 'thêm một server ở nhóm khác');

  console.log('Tìm và đổi qua lại');
  const find = p.locator('#find-server'); await find.fill('cong ty');
  check(await p.locator('.racks li').count() === 2, 'tìm theo tên nhóm, không cần gõ dấu');
  await find.fill('10.99.0.3'); check(await p.locator('.racks li').innerText() === 'mail', 'tìm theo IP');
  await find.fill('khong co'); await see('Không có server nào khớp', 'không thấy thì nói');
  await find.fill('file'); await p.keyboard.press('Enter'); await known();
  check(await until(async () => await here().catch(() => '') === 'e2e-ubuntu2604', 25000), 'gõ tên rồi Enter là mở luôn');
  check(await find.inputValue() === '' && await p.locator('.racks li.open').count() === 2, 'hai server cùng mở');
  await p.keyboard.press('Alt+1'); check(await until(async () => await here() === 'e2e-ubuntu2404'), 'Alt 1 sang server đầu danh sách');
  await p.fill('#q', '/etc/ssh'); await p.keyboard.press('Enter'); await see('Số mục', 'đi sâu vào một thư mục');
  await p.keyboard.press('Alt+2'); check(await until(async () => await here().catch(() => '') === 'e2e-ubuntu2604'), 'Alt 2 sang server kia');
  await row('web-01').locator('.go').click(); await see('Số mục', 'quay lại thì vẫn đúng thư mục đang xem', 1500);
  await p.goBack(); check(await until(async () => await here().catch(() => '') === 'e2e-ubuntu2604'), 'nút Back của trình duyệt về đúng server trước');
  check(await until(async () => (await pins(p)).length > 3), 'cảnh 3D của nó hiện lại');
  await p.shot('desk-1');

  console.log('Việc ở server này không dừng khi xem server kia');
  await row('web-01').locator('.go').click(); await p.keyboard.press('Escape');
  await p.keyboard.press('Control+`'); await click('Bật Thao tác');
  const screen = () => visible(p.locator('.screen .xterm-rows')).innerText().catch(() => '');
  check(await until(async () => /#/.test(await screen())), 'mở terminal trên web-01');
  check(/đang thao tác/.test(await row('web-01').innerText()), 'danh sách nói server nào đang thao tác');
  await p.keyboard.type('sleep 3; echo xong-$((40+2))\n');
  await row('file-01').locator('.go').click(); await sleep(3600);
  check(await p.locator('.app.operating').filter({ visible: true }).count() === 0, 'server kia vẫn là Chỉ xem');
  await row('web-01').locator('.go').click();
  check(await until(async () => /xong-42/.test(await screen())), 'lệnh vẫn chạy và in ra trong lúc đang xem server khác');
  await p.keyboard.type('echo go-tiep\n'); check(await until(async () => /\ngo-tiep/.test(await screen())), 'về lại là gõ tiếp được ngay, không cần bấm vào');

  console.log('Nhóm, hồ sơ');
  await pick(p, 'Việc với file-01', 'Chuyển nhóm'); await p.locator('dialog').getByRole('button', { name: 'Công ty A' }).click();
  check(await until(async () => /Công ty A \| 3/.test(await list()) && !/Kho \| 1/.test(await list())), 'chuyển nhóm bằng một cú bấm');
  await pick(p, 'Việc với nhóm Công ty A', 'Đổi tên nhóm'); await p.getByRole('textbox', { name: 'Tên nhóm' }).fill('Khách A'); await click('Lưu');
  check(await until(async () => /Khách A \| 3 \| db-01/.test(await list())), `đổi tên cả nhóm: ${(await list()).slice(0, 50)}`);
  await pick(p, 'Việc với nhóm Khách A', 'Mở cả nhóm');
  check(await until(async () => await p.locator('.racks li.open').count() === 3, 25000), 'mở cả nhóm bằng một cú bấm');
  check(await here() === 'e2e-ubuntu2404', 'màn hình đang xem không bị giật sang chỗ khác');
  check(/production/.test(await row('db-01').innerText()), 'nhãn production nằm ngay trong danh sách');
  await p.locator('.team', { hasText: 'Khách A' }).getByRole('button', { name: /^Khách A/ }).click();
  check(await row('db-01').count() === 0, 'gập được nhóm'); await p.reload();
  await see('điểm sức khỏe', 'tải lại trang thì về đúng server đang xem', 25000);
  check(await here() === 'e2e-ubuntu2404' && await row('db-01').count() === 0, 'vẫn nhớ nhóm nào đang gập');
  await p.locator('.team', { hasText: 'Khách A' }).getByRole('button', { name: /^Khách A/ }).click();
  check(await p.locator('.racks li.open').count() === 3, `ba server vẫn mở sau khi tải lại: ${(await list()).slice(0, 80)}`);
  await row('file-01').locator('.go').click(); check(await until(async () => await here().catch(() => '') === 'e2e-ubuntu2604', 15000), 'vào lại không phải đăng nhập');
  await p.shot('desk-2');

  console.log('Ngắt kết nối');
  await pick(p, 'Việc với web-01', 'Ngắt kết nối'); await see('Sẽ đóng 1 terminal', 'còn terminal thì hỏi lại');
  await p.locator('dialog').getByRole('button', { name: 'Thôi' }).click(); check(await row('web-01').getAttribute('class').then(c => /open/.test(c)), 'thôi thì vẫn còn');
  await pick(p, 'Việc với web-01', 'Ngắt kết nối'); await p.locator('dialog .danger').click();
  check(await until(async () => await row('web-01').getAttribute('class') === 'shut'), 'ngắt xong thì thành chưa mở, vẫn nằm trong danh sách');
  check(await until(() => sh('ubuntu2404', 'ps -eo tty,args | grep -c "[p]ts/.*bash" || true').trim() === '0'), 'trên server không còn shell nào');
  await pick(p, 'Việc với file-01', 'Bỏ khỏi danh sách'); await p.locator('dialog .danger').click();
  check(await until(async () => /Đang mở, chưa lưu \| 1/.test(await list())), `bỏ khỏi danh sách khi đang mở thì vẫn xem tiếp được: ${(await list()).slice(0, 90)}`);
  check((await layout(p)).length === 0, `bố cục: ${await layout(p)}`);
} catch (e) { check(false, `dừng giữa chừng: ${e.message.split('\n').slice(0, 4).join(' ')}`); await p.shot('desk-x'); }
check(p.trouble.length === 0, `trình duyệt không báo lỗi: ${p.trouble.slice(0, 4).join(' | ')}`);
await b.close(); await run.stop();
finish();
