// The page with two Windows servers. No Windows can run here, so recorded answers of a real one stand in for it (stand.mjs). Needs only ui/dist.
import { readFileSync } from 'node:fs';
import { check, finish, sleep } from '../e2e/lib.mjs';
import { SHOTS, browser, layout, page, pick, pins, visible } from './lib.mjs';
import { recorded, stand } from './stand.mjs';

/** The first one's twin after a while of its own: cloned with the same number, then an update left out, a wall taken down, a password let in. */
function second(one) {
  const s = JSON.parse(JSON.stringify(one).replaceAll('WEB01', 'WEB02').replaceAll('web01', 'web02').replaceAll('192.168.1.20', '192.168.1.31')), at = s.snapshot;
  const rows = (id, part) => s.details[id].parts.find(p => p.id === part).table.rows, row = (id, part, key) => rows(id, part).find(r => r.cells[0].startsWith(key));
  at.nodes = at.nodes.filter(n => n.id !== 'svc:docker' && !n.id.endsWith(':53'));
  at.edges = at.edges.filter(e => ![e.from, e.to].some(x => x === 'svc:docker' || x.endsWith(':53')));
  Object.assign(at.nodes.find(n => n.id === 'svc:KeToanSvc'), { severity: 'ok', detail: { service: 'KeToanSvc', state: 'running', memory: '42 MB' }, members: [{ pid: 4100, name: 'ketoan.exe', user: 'an', state: '', cpu: 0, rss_kb: 43008, threads: 9 }] });
  at.talks = [{ ip: '192.168.1.20', port: 1433, out: true, open: 2, who: 'svc:KeToanSvc' }];
  row('cmp:pkgs', 'pkgs', '7-Zip').cells[1] = '24.09';
  rows('cmp:pkgs', 'fixes').splice(2, 1);
  row('cmp:fw', 'walls', 'Public').cells[1] = 'tắt';
  row('cmp:ssh', 'sshd', 'passwordauthentication').cells[1] = 'no';
  row('tree:C:/ProgramData/ssh', 'tree', 'administrators_authorized_keys').cells[4] = '0000000000';
  return s;
}
/** Both can show the file that differs. */
const file = (s, keys) => { const d = structuredClone(s.details['file:C:/Windows/System32/drivers/etc/hosts']), id = 'file:C:/ProgramData/ssh/administrators_authorized_keys'; d.parts[0].text.body = keys; s.details[id] = { ...d, id, title: 'administrators_authorized_keys' }; };
const one = recorded('windows'), two = second(one);
file(one, 'ssh-ed25519 AAAAC3Nz-khoa-cua-an an@may-an\n'); file(two, 'ssh-ed25519 AAAAC3Nz-khoa-cua-an an@may-an\nssh-rsa AAAAB3Nz-khoa-la ai-do@o-dau\n');
one.details['svc:Spooler'].acts = [{ verb: 'restart', label: 'Khởi động lại', command: "Restart-Service -Name 'Spooler' -Force", check: "Get-Service -Name 'Spooler'", danger: 1 }];

/** Enough of PowerShell to see how the terminal takes it: it echoes, answers, and marks where a command starts and ends. */
const PROMPT = '\x1b]133;D;0\x07\x1b]7;file://WEB01/C:/inetpub\x07\x1b]133;A\x07PS C:\\inetpub> ';
const typed = (text, shell, say) => { for (const c of text) if (c === '\r') { const l = shell.line; shell.line = ''; say(`\r\n\x1b]133;C\x07${l === 'dir' ? 'C:\\inetpub\\wwwroot\r\n' : ''}${PROMPT}`); } else { shell.line += c; say(c); } };

const b = await browser(), p = await page(b, { viewport: { width: 1430, height: 895 }, colorScheme: process.env.SCHEME ?? 'light', acceptDownloads: true });
const both = { 'web-01': { session: one, group: 'Kế toán', prompt: PROMPT, typed }, 'web-02': { session: two, group: 'Kế toán', slow: 10500 } }, run = await stand(p, both);
const click = name => visible(p.getByRole('button', { name, exact: true })).click({ timeout: 8000 });
const until = async (f, t = 6000) => { for (const end = Date.now() + t; Date.now() < end; await sleep(80)) if (await f().catch(() => false)) return true; return false; };
const see = async (text, what, t = 8000) => check(await visible(p.getByText(text)).waitFor({ timeout: t }).then(() => true, () => false), what);
const row = name => p.locator('.racks li', { hasText: name }), flat = async l => (await l.innerText()).replace(/\s*\n\s*/g, ' | '), side = () => flat(visible(p.locator('aside'))), trail = () => flat(visible(p.locator('.trail')));
const find = async text => { await p.keyboard.press('Control+k'); await visible(p.locator('#q')).fill(text); };
const STRANGE = /undefined|NaN|\[object|Linux|sudo|systemd|\/etc\/|kernel/;
const clean = async what => { const t = await visible(p.locator('.seat, .app.duo')).innerText(), odd = t.split('\n').filter(l => STRANGE.test(l)); check(!odd.length, `${what}: không có chữ nào của Linux: ${odd.slice(0, 3).join(' ; ') || 'sạch'}`); };
const duo = () => p.locator('.app.duo'), lines = () => duo().locator('.duets li:not(.cols):not(.skip)').evaluateAll(l => l.map(x => [...x.children].map(d => [...d.children].map(c => c.textContent.trim()).filter(Boolean).join(' ')).join(' | ')));
const topic = async name => { await visible(duo().locator('.items').getByRole('button', { name: new RegExp(`^${name}`) })).click(); await until(async () => !(await duo().locator('main .wait[role=status]').filter({ visible: true }).count())); await sleep(120); };

try {
  console.log('Toàn cảnh');
  await p.goto(run.url); await see('Kế toán', 'có danh sách server');
  // An account that was never on the machine waits for Windows, and is told so.
  await row('web-02').locator('.go').click(); await see('Windows phải tạo thư mục người dùng', 'lần đầu vào máy phải chờ lâu thì nói vì sao', 10400); await p.shot('win-0'); both['web-02'].slow = 0;
  await until(async () => /open/.test(await row('web-02').getAttribute('class')));
  for (const n of ['web-02', 'web-01']) { await row(n).locator('.go').click(); await until(async () => /open/.test(await row(n).getAttribute('class'))); }
  await see('Windows Server 2022 Datacenter 21H2', 'biết là Windows Server bản nào'); await see('quyền quản trị', 'biết đang có quyền quản trị');
  await until(async () => (await pins(p)).length > 5); const said = await pins(p);
  check(said.some(x => x.startsWith('KeToanSvc')) && said.some(x => /^C:: đầy 97%/.test(x)), `chỉ ra chỗ hỏng: ${said.join(' ; ')}`);
  check(said.length <= 9 + 1, `nhiều chỗ hỏng thì bớt nói chỗ không sao: ${said.length} nhãn`);
  await clean('toàn cảnh'); await p.shot('win-1');
  await p.keyboard.press('v'); await see('Phân vùng, ổ đĩa', 'bản vẽ 2D'); await clean('bản vẽ 2D'); await p.shot('win-2'); await p.keyboard.press('v');

  console.log('Tìm');
  await find('app pool'); await sleep(200); await p.shot('win-3');
  await p.keyboard.press('Enter'); check(await until(async () => /IIS/.test(await trail())) && await visible(p.locator('nav[aria-label="Các phần"] [aria-pressed=true], nav[aria-label="Các phần"] [aria-current]')).innerText().then(t => /App pool/.test(t), () => false), `gõ "app pool" là tới đúng phần: ${await trail()}`);
  await clean('màn IIS'); await p.shot('win-4');
  await find('C:\\inetpub\\wwwroot'); await p.keyboard.press('Enter'); check(await until(async () => /C:.*inetpub.*wwwroot/.test(await trail())), `gõ đường dẫn của Windows: ${await trail()}`);
  check(/C:\\inetpub\\wwwroot/.test(await side()), 'đường dẫn viết bằng dấu \\'); await clean('thư mục');
  for (const [typed, to] of [['port 1433', /Port 1433$/], ['cổng 5432', /Port 5432$/], ['ổ 0', /Ổ 0$/], ['ethernet 3', /Ethernet 3$/]]) { await find(typed); await p.keyboard.press('Enter'); check(await until(async () => to.test(await trail())), `gõ "${typed}": ${await trail()}`); }
  for (let i = 0; i < 8; i++) await p.keyboard.press('Escape');

  console.log('Góc nhìn Mạng');
  await p.setViewportSize({ width: 1920, height: 1080 }); await sleep(500); await click('Mạng'); await see('Máy bên ngoài', 'kể máy bên ngoài');
  check(/Máy bên ngoài \| 192\.168\.1\.77 \| gọi mà không ai trả lời .*Port đang mở \| 5432\/tcp PostgreSQL 14 \| mở ra mọi địa chỉ/.test(await side()), `chỗ có vấn đề đứng đầu: ${(await side()).slice(0, 330)}`);
  // Opening the panel moves everything on the page but not the camera. The readings have to follow all the same.
  const tops = () => p.locator('.labels .call:not(.off)').evaluateAll(l => l.map(e => `${e.querySelector('b').textContent} ${Math.round(e.getBoundingClientRect().top / 4)}`).sort().join(', '));
  await sleep(900); const before = await tops(); await p.setViewportSize({ width: 1920, height: 1000 }); await sleep(900); await p.setViewportSize({ width: 1920, height: 1080 }); await sleep(1200);
  check(before === await tops(), `chú thích xếp đúng ngay khi mở khung bên: ${before}`); await p.shot('win-10'); await click('Toàn cảnh'); await p.setViewportSize({ width: 1430, height: 895 });

  console.log('Điều tra');
  await pick(p, 'Điều tra', 'Hết RAM'); await see('Windows từng báo cạn bộ nhớ chưa?', 'hỏi đúng câu của Windows'); await see(/sqlservr\.exe/, 'chỉ ra chương trình ăn bộ nhớ'); await clean('điều tra'); await p.shot('win-5');
  await p.keyboard.press('Escape');

  console.log('Thao tác');
  await find('print spooler'); await p.keyboard.press('Enter');
  if (await until(async () => await visible(p.getByRole('button', { name: 'Khởi động lại', exact: true })).count() > 0, 4000)) {
    await click('Khởi động lại'); await see('Cho phép thao tác trên WEB01?', 'hỏi trước khi cho thao tác'); await click('Bật Thao tác');
    await see("Restart-Service -Name 'Spooler' -Force", 'hiện đúng lệnh sẽ chạy'); check(!/sudo/.test(await p.locator('dialog').innerText()), 'không có sudo'); await p.shot('win-6'); await p.keyboard.press('Escape');
  } else check(false, 'không tới được Print Spooler');

  console.log('Terminal PowerShell');
  await click('Terminal'); await until(async () => /PS C:/.test(await p.locator('.screen:visible .xterm-rows').innerText()), 8000);
  await p.locator('.screen:visible .xterm').click(); await p.keyboard.type('dir\n');
  check(await until(async () => /C:\\inetpub\\wwwroot/.test(await p.locator('.screen:visible .xterm-rows').innerText())), 'gõ lệnh, có câu trả lời');
  check(await until(async () => await visible(p.locator('button', { hasText: 'Xem C:\\inetpub' })).count() === 1), 'biết đang đứng ở thư mục nào'); await p.shot('win-7');
  const out = await p.locator('.screen:visible .xterm-rows > div', { hasText: /^C:\\inetpub\\wwwroot/ }).first().boundingBox();
  await p.mouse.move(out.x + 60, out.y + 8); await sleep(250); await p.mouse.click(out.x + 60, out.y + 8);
  check(await until(async () => /wwwroot/.test(await trail())), 'bấm đường dẫn trong terminal thì mở thư mục đó'); await click('Thu lại');

  console.log('Bản đồ');
  await click('Bản đồ server'); await until(async () => (await pins(p)).length > 0);
  check(/web-01 gọi 192\.168\.1\.77: port 8443, không ai trả lời/.test((await pins(p)).join(' ; ')), `chỉ ra chỗ gọi mà không ai trả lời: ${(await pins(p)).join(' ; ')}`); await p.shot('win-8');
  await p.keyboard.press('v'); await sleep(300); await visible(p.locator('.seat:not([hidden]) svg').getByRole('button', { name: 'KeToanSvc', exact: true })).click();
  check(/Nó gọi ai \| .*web-01.*1433|Nó gọi ai \| .*1433/.test(await side()), `service trên web-02 gọi SQL Server của web-01: ${(await side()).slice(0, 200)}`); await p.shot('win-9'); await p.keyboard.press('v');

  console.log('So hai máy');
  await click('So hai máy'); if (await visible(p.locator('.offer button')).count()) for (const n of ['web-01', 'web-02']) await visible(duo().locator('.offer button', { hasText: n })).click();
  await until(async () => await duo().locator('canvas').count() === 2); await sleep(500);
  let l = await lines(); check(l.some(x => /^KeToanSvc bị lỗi \| KeToanSvc đang chạy/.test(x)) && l.some(x => /^Docker .*\| không có/.test(x)), `chỗ khác nhau: ${l.join(' ; ')}`);
  check(!l.some(x => /Port 139/.test(x)), 'port mở trên địa chỉ của chính mỗi máy là cùng một port');
  await clean('toàn cảnh hai máy'); await p.shot('win-10');
  await topic('Phần mềm đã cài'); l = await lines(); check(l.some(x => /^7-Zip \(x64\) 26\.06 mới hơn .*\| 7-Zip \(x64\) 24\.09/.test(x)) && l.some(x => /^KB\d+ .*\| không có/.test(x)), `bản cũ hơn, bản vá còn thiếu: ${l.join(' ; ')}`); await p.shot('win-11');
  await topic('Tường lửa'); l = await lines(); check(l.some(x => /^Public .*bật \| Public .*tắt/.test(x)), `tường lửa bị tắt: ${l.join(' ; ')}`);
  await topic('Người dùng'); await see(/SID/, 'hai máy cùng SID thì nói ra'); await p.shot('win-12');
  await topic('C:\\\\ProgramData\\\\ssh'); l = await lines(); check(l.length === 1 && /^administrators_authorized_keys/.test(l[0]), `chỉ kể file khác nhau: ${l.join(' ; ')}`);
  await click('administrators_authorized_keys'); await until(async () => (await lines()).some(x => /khoa-la/.test(x))); l = await lines(); check(l.some(x => /\| 2 ssh-rsa/.test(x)), `khóa lạ hiện ra từng dòng: ${l.join(' ; ')}`); await p.shot('win-13');
  await clean('so hai máy');

  console.log('Xuất file đã che tên');
  await row('web-01').locator('.go').click(); await sleep(400); await pick(p, 'Việc khác', 'Xuất file'); await visible(p.locator('dialog')).waitFor(); await p.shot('win-14');
  for (const t of await p.locator('dialog .tick, dialog label').all()) if (/[Tt]ên/.test(await t.innerText())) await t.click().catch(() => {});
  const [down] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), visible(p.locator('dialog').getByRole('button', { name: /mở lại|dữ liệu|json/i })).click()]);
  await down.saveAs(`${SHOTS}/win.xray.json`); const kept = readFileSync(`${SHOTS}/win.xray.json`, 'utf8');
  check(!/WEB01|web01|KeToan|KETOAN|quantri|cty\.local|192\.168\.1\./.test(kept), `file ẩn danh không còn tên nào: ${kept.match(/WEB01|web01|KeToan|KETOAN|quantri|cty\.local|192\.168\.1\./)?.[0] ?? 'sạch'}`);
  await p.keyboard.press('Escape');
  check((await layout(p)).length === 0, `bố cục: ${await layout(p)}`);
} catch (e) { check(false, `dừng giữa chừng: ${e.message.split('\n').slice(0, 4).join(' ')}`); await p.shot('win-x'); }
check(p.trouble.length === 0, `trình duyệt không báo lỗi: ${p.trouble.slice(0, 4).join(' | ') || 'sạch'}`);
await b.close();
finish();
