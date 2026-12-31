// Two servers side by side: what differs, topic by topic, down to the lines of one file (tests/e2e/up.sh first).
import { writeFileSync } from 'node:fs';
import { check, finish, IPS, OUT, put, sh, sleep, start } from '../e2e/lib.mjs';
import { browser, layout, page, pick, visible } from './lib.mjs';

const A = IPS.ubuntu2404, B = IPS.ubuntu2604, BOXES = ['ubuntu2404', 'ubuntu2604'];
const conf = n => `# máy chủ web\nlisten 8080\nroot /srv/www\nindex index.html\ngzip on\nkeepalive 65\nworkers ${n}\ntimeout 30\nlog /var/log/thu.log\npassword = bi-mat-${n}\nend\n${n === 8 ? 'cache on\n' : ''}`;
const clear = () => { for (const x of BOXES) sh(x, 'rm -f /etc/thu/app.conf /etc/thu/giong.conf /etc/thu/quyen.conf /etc/thu/chi-a/1 /etc/thu/chi-a/2 /etc/thu/chi-a/3; rmdir /etc/thu/chi-a /etc/thu 2>/dev/null; true'); };
clear();
for (const [i, x] of BOXES.entries()) {
  sh(x, 'mkdir -p /etc/thu'); put(x, '/etc/thu/app.conf', conf(i ? 8 : 2)); put(x, '/etc/thu/giong.conf', 'như nhau\n'); put(x, '/etc/thu/quyen.conf', 'như nhau\n');
  sh(x, `chmod ${i ? 644 : 600} /etc/thu/quyen.conf`);
}
sh('ubuntu2404', 'mkdir -p /etc/thu/chi-a && cd /etc/thu/chi-a && for i in 1 2 3; do echo $i > $i; done');

const run = await start(), key = `  IdentityFile ${OUT}/key\n`;
writeFileSync(`${run.home}/.ssh/config`, `Host web-01\n  HostName ${A}\n  User root\n${key}Host web-02\n  HostName ${B}\n  User root\n${key}Host web-ops\n  HostName ${IPS.debian12}\n  User ops\n${key}`);
const b = await browser(), p = await page(b, { viewport: { width: 1430, height: 895 }, permissions: ['clipboard-read', 'clipboard-write'] });
const reads = [];
p.on('request', r => { if (r.url().endsWith('/api/look')) reads.push(JSON.parse(r.postData()).id); });
const click = name => visible(p.getByRole('button', { name, exact: true })).click({ timeout: 8000 });
const until = async (f, t = 6000) => { for (const end = Date.now() + t; Date.now() < end; await sleep(80)) if (await f().catch(() => false)) return true; return false; };
const see = async (text, what, t = 20000) => check(await visible(p.getByText(text)).waitFor({ timeout: t }).then(() => true, () => false), what);
const known = async () => { const yes = visible(p.getByRole('button', { name: 'Đúng máy này, nhớ lại' })); if (await yes.waitFor({ timeout: 15000 }).then(() => true, () => false)) await yes.click(); };
const row = name => p.locator('.racks li').filter({ has: p.locator('.go span', { hasText: new RegExp(`^${name}`) }) });
const duo = () => p.locator('.app.duo'), names = () => duo().locator('.who b').allInnerTexts().then(l => l.join(' | '));
/** Opens a topic and waits until both sides have answered. */
const topic = async name => { await visible(duo().locator('.items').getByRole('button', { name: new RegExp(`^${name}`) })).click(); await until(async () => !(await duo().locator('main .wait[role=status], .items .block').filter({ visible: true }).count()), 20000); };
/** The lines on screen as "left | right". */
const lines = () => duo().locator('.duets li:not(.cols):not(.skip)').evaluateAll(l => l.map(x => [...x.children].map(d => [...d.children].map(c => c.textContent.trim()).filter(Boolean).join(' ')).join(' | ')));
const chip = name => visible(duo().locator('.ways').getByRole('button', { name: new RegExp(name) }));
const said = async name => (await visible(duo().locator('.items').getByRole('button', { name: new RegExp(`^${name}`) })).locator('small').textContent().catch(() => ''));

try {
  console.log('Chưa mở gì');
  await p.goto(run.url); await see('Server cần soi', 'mở app');
  await click('So hai máy');
  check(await duo().locator('.picker h2').allInnerTexts().then(l => l.join()) === 'Máy thứ nhất,Máy thứ hai', 'hỏi hai máy ngay trên màn hình');
  check(/Chưa mở lần nào \| web-01 \| web-02 \| web-ops/.test((await duo().locator('.offer').first().innerText()).replace(/\s*\n\s*/g, ' | ')), 'kể ra những server đã biết');

  console.log('Toàn cảnh');
  for (const n of ['web-02', 'web-01']) { await row(n).locator('.go').click(); await known(); await until(async () => /open/.test(await row(n).getAttribute('class')), 25000); }
  await until(async () => (await p.locator('.seat:not([hidden]) h1').innerText()).includes('2404'));
  reads.length = 0;
  await pick(p, 'Việc khác', 'So với máy khác');
  check(await until(async () => await names() === 'web-01 | web-02'), `đang đứng ở máy nào thì máy đó bên trái, tự chọn máy kia: ${await names()}`);
  check(await until(async () => await duo().locator('canvas').count() === 2), 'hai mô hình cạnh nhau');
  const wide = await lines();
  check(wide.some(l => /^Hệ điều hành Ubuntu 24\.04\.\d LTS \| Hệ điều hành Ubuntu 26\.04/.test(l)), `chỗ khác nhau kể ngay bên dưới: ${wide.join(' ; ').slice(0, 260)}`);
  const spots = async () => (await duo().locator('.two .view').evaluateAll(l => l.map(v => { const e = [...v.querySelectorAll('.labels span')].find(x => x.style.display !== 'none' && x.textContent === 'Hệ điều hành'); return e ? e.style.transform.match(/translate\(([\d.]+)px, ?([\d.]+)px\)/).slice(1).map(Number) : null; })));
  await until(async () => (await spots()).every(Boolean));
  const before = await spots(), box = await duo().locator('.two .view').last().boundingBox();
  await p.mouse.move(box.x + 200, box.y + 200); await p.mouse.down(); await p.mouse.move(box.x + 260, box.y + 220, { steps: 6 }); await p.mouse.up(); await sleep(500);
  const after = await spots(), off = (x, y) => (x && y ? Math.hypot(x[0] - y[0], x[1] - y[1]) : 999);
  check(off(before[1], after[1]) > 8 && off(after[0], after[1]) < 3, `xoay máy bên phải thì máy bên trái xoay theo: ${JSON.stringify([before, after])}`);
  await p.shot('pair-1');
  check(reads.length === 0, 'chưa đọc thêm gì từ server');

  console.log('Mở chủ đề nào đọc chủ đề đó');
  await topic('Hệ điều hành');
  check(reads.join() === 'cmp:os,cmp:os', `chỉ hỏi đúng chủ đề này, mỗi máy một lần: ${reads.join()}`);
  let l = await lines();
  check(l.some(x => /^Bản hệ điều hành Ubuntu 24\.04.* \| Bản hệ điều hành Ubuntu 26\.04/.test(x)) && !l.some(x => /machine-id/.test(x)), `hai bên canh thẳng hàng: ${l.join(' ; ').slice(0, 240)}`);
  check(await duo().locator('.duets li').first().evaluate(e => Math.abs(e.children[0].getBoundingClientRect().height - e.children[1].getBoundingClientRect().height) < 1), 'dòng nào cũng cao bằng nhau');
  await visible(duo().getByText(/dòng khác nhau là bình thường/)).click();
  check((await lines()).some(x => /^machine-id \w+ \| machine-id \w+/.test(x)), 'chỗ khác nhau tự nhiên thì để riêng, bấm mới hiện');
  await topic('Phần mềm đã cài'); l = await lines();
  check(l.some(x => /^bash 5\.2\S+ \| bash 5\.\d\S+ ?mới hơn$/.test(x)), `bản mới hơn được chỉ ra: ${l.filter(x => /^bash/.test(x)).join(' ; ')}`);
  await chip('^Chỉ có ở web-02').click(); l = await lines();
  check(l.length > 5 && l.every(x => x.startsWith('không có | ')), `lọc còn thứ chỉ một máy có: ${l.length} dòng`);
  await chip('^Cả chỗ giống').click(); await visible(duo().getByLabel('Lọc trong chủ đề này')).fill('openssh-server'); l = await lines();
  check(l.length === 1 && /openssh-server.*\| openssh-server/.test(l[0]), `gõ để lọc: ${l.join(' ; ')}`);
  await topic('Hệ điều hành'); check(reads.length === 4, 'quay lại chủ đề cũ thì không đọc lại');

  console.log('Từng file trong một thư mục, từng dòng trong một file');
  await visible(duo().getByLabel('So thêm một thư mục')).fill('/etc/thu/'); await p.keyboard.press('Enter');
  await until(async () => (await lines()).length > 0, 15000); l = await lines();
  check(l.length === 3, `chỉ kể file khác nhau: ${l.join(' ; ')}`);
  check(/^app\.conf nội dung khác .*\| app\.conf nội dung khác /.test(l[0]) && l[1].startsWith('chi-a 3 mục bên trong | không có') && /^quyen\.conf Quyền 600.*\| quyen\.conf Quyền 644/.test(l[2]), 'nói rõ khác ở nội dung, ở quyền, hay cả thư mục chỉ một máy có');
  await click('app.conf'); await until(async () => (await lines()).some(x => /workers/.test(x)), 15000); l = await lines();
  check(l.includes('7 workers 2 | 7 workers 8') && l.some(x => / \| 12 cache on$/.test(x)), `hai file cạnh nhau, đúng số dòng: ${l.join(' ; ').slice(0, 300)}`);
  check(!l.some(x => /bi-mat/.test(x)) && l.some(x => /password = \*\*\*/.test(x)), 'mật khẩu vẫn bị che');
  await p.shot('pair-2');
  await p.keyboard.press('Escape'); check(await until(async () => (await lines()).length === 3), 'Esc quay lại thư mục');
  await click('chi-a'); check(await until(async () => /chi-a/.test(await p.locator('.seat:not([hidden]) .trail').innerText()) && /2404/.test(await p.locator('.seat:not([hidden]) .trail').innerText()), 10000), 'thứ chỉ một máy có thì mở ngay trên máy đó');
  await click('So hai máy'); check(await until(async () => (await lines()).length === 3), 'quay lại vẫn đúng chỗ đang so');
  const n = reads.length; await click('Đổi hai bên cho nhau'); await sleep(300);
  check(await names() === 'web-02 | web-01' && (await lines())[1].startsWith('không có | chi-a') && reads.length === n, 'đổi bên không phải đọc lại');
  await click('Đổi hai bên cho nhau');

  console.log('Mẫu so sánh');
  await click('Chọn mẫu so sánh'); await visible(p.getByText('ai vào được, qua đâu, bằng cách nào')).click();
  const list = async () => (await duo().locator('.items button').evaluateAll(l => l.map(e => e.querySelector('span')?.textContent).filter(Boolean))).join(', ');
  check(await list() === 'Người dùng và quyền, Cách đăng nhập SSH, Tường lửa, Port đang mở, Lịch chạy, /etc/ssh, /etc/sudoers.d, Phần mềm đã cài', `mẫu bảo mật: ${await list()}`);
  await click('Chọn mẫu so sánh'); await visible(p.getByText('Tạo mẫu riêng')).click();
  await visible(p.getByLabel('Tên mẫu')).fill('Web của tôi');
  for (const t of ['Phần mềm đã cài', 'Lịch chạy', 'Port đang mở', 'Tường lửa']) await p.locator('dialog .tick', { hasText: t }).click();
  await visible(p.getByLabel('Các thư mục cần so')).fill('/etc/thu, /etc/ssh'); await click('Lưu mẫu');
  check(await until(async () => await list() === 'Người dùng và quyền, Cách đăng nhập SSH, /etc/thu, /etc/ssh'), `mẫu riêng: ${await list()}`);
  reads.length = 0; await click('So hết 4 mục');
  check(await until(async () => await duo().locator('.items button:has-text("So hết"):disabled').count() === 1, 30000), 'so hết một lượt');
  check(reads.filter(x => x.startsWith('cmp:users')).length === 2 && !reads.includes('tree:/etc/thu') && (await Promise.all(['Người dùng', 'Cách đăng nhập', '/etc/thu', '/etc/ssh'].map(said))).every(x => /^(\d+|=)$/.test(x)), `mục đã đọc thì thôi, mục nào cũng có kết quả: ${reads.join()} ; ${await Promise.all(['Người dùng', 'Cách đăng nhập', '/etc/thu', '/etc/ssh'].map(said))}`);
  await visible(duo().getByRole('button', { name: 'Việc khác' })).click(); await click('Chép những chỗ khác nhau');
  const text = await until(async () => (await p.evaluate(() => navigator.clipboard.readText())).includes('# So web-01 với web-02')) ? await p.evaluate(() => navigator.clipboard.readText()) : '';
  check(/## \/etc\/thu\n[^]*- app\.conf\n {2}- A: .*\n {2}- B: /.test(text) && /- chi-a\n {2}- A: .*\n {2}- B: không có/.test(text) && !/bi-mat/.test(text), `chép ra chữ để dán vào ticket: ${text.length} ký tự`);

  console.log('Máy không mở, và tài khoản không đủ quyền');
  await row('web-02').hover(); await row('web-02').getByRole('button', { name: 'Việc với web-02' }).click(); await click('Ngắt kết nối');
  check(await until(async () => /theo lần quét/.test(await duo().locator('.who').last().innerText())), `tự lùi về lần quét cũ: ${(await duo().locator('.who').last().innerText()).replace(/\n/g, ', ')}`);
  await topic('Người dùng'); check((await lines()).length >= 0 && await duo().locator('main .note.crit').count() === 0, 'phần nào lần quét có giữ thì vẫn so được');
  await topic('Cách đăng nhập'); await see('Lần quét không giữ phần này', 'phần không giữ thì nói ra'); await click('Kết nối vào web-02');
  check(await until(async () => await names() === 'web-01 | web-02' && !/lần quét|kết nối/.test(await duo().locator('.who').last().innerText()) && await duo().isVisible(), 25000), 'nối lại ngay tại đây, không phải đi đâu');
  await until(async () => /^(\d+|=)$/.test(await said('Cách đăng nhập')), 15000); check(/^(\d+|=)$/.test(await said('Cách đăng nhập')), 'nối xong thì đọc luôn chủ đề đang mở');
  await click('Đổi máy bên phải, đang là web-02'); await visible(p.locator('.who .pop button', { hasText: 'web-ops' })).click(); await known();
  check(await until(async () => await names() === 'web-01 | web-ops' && await duo().isVisible() && !/kết nối/.test(await duo().locator('.who').last().innerText()), 25000), `chọn máy chưa mở thì mở luôn: ${await names()}`);
  await topic('Người dùng'); await see(/web-ops: .*(quyền|sudo)/, 'nói rõ bên nào thiếu quyền'); await p.shot('pair-3');
  check((await lines()).some(x => /\| không thấy$/.test(x)), 'chỗ thiếu quyền chỉ ghi là không thấy');

  console.log('Màn hẹp, và mở lại app');
  for (const [w, h] of [[1100, 700], [700, 900]]) { await p.setViewportSize({ width: w, height: h }); await sleep(400); for (const t of ['Toàn cảnh', '/etc/thu']) { await topic(t); const bad = await layout(p); check(!bad.length, `${t} ở ${w}x${h}: ${bad.slice(0, 3).join('; ') || 'gọn'}`); } await p.shot(`pair-${w}`); }
  await p.setViewportSize({ width: 1430, height: 895 });
  await p.reload(); await see(/xe-|e2e-/, 'mở lại app', 25000); await click('So hai máy'); await until(async () => await duo().locator('.topics').isVisible());
  check(/Web của tôi/.test(await duo().locator('.topics > .menu').innerText()), 'mẫu riêng còn nguyên');
} catch (e) { check(false, e.stack ?? String(e)); await p.shot('pair-loi'); }
check(p.trouble.length === 0, `trình duyệt không than phiền: ${p.trouble.slice(0, 4).join(' ; ') || 'sạch'}`);
await b.close(); await run.stop(); clear();
finish();
