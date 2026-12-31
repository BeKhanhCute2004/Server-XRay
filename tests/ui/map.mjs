// The map of several servers, with real calls between them: who calls whom, what hangs, what is not open yet (tests/e2e/up.sh first).
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { check, finish, IPS, OUT, put, sh, sleep, start } from '../e2e/lib.mjs';
import { browser, layout, page, pick, pins, visible } from './lib.mjs';

const A = IPS.ubuntu2404, B = IPS.ubuntu2604, C = IPS.debian12, BOXES = ['ubuntu2404', 'ubuntu2604'];
// PORT listens and picks up; PORT:deaf listens for one caller and never picks up; HOST:PORT:N calls and holds on, again and again when nobody answers.
const TALK = `import socket, sys, threading, time
held = []
def serve(port, deaf):
    s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(("0.0.0.0", port)); s.listen(1 if deaf else 64); held.append(s)
    while not deaf: held.append(s.accept()[0])
def call(host, port):
    while True:
        s = socket.socket(); s.settimeout(60)
        try: s.connect((host, port)); s.settimeout(None); s.recv(1)
        except OSError: s.close(); time.sleep(1)
def go(f, *a):
    t = threading.Thread(target=f, args=a); t.daemon = True; t.start()
for a in sys.argv[1:]:
    f = a.split(":")
    if len(f) < 3: go(serve, int(f[0]), len(f) == 2)
time.sleep(2)
for a in sys.argv[1:]:
    f = a.split(":")
    if len(f) == 3: [go(call, f[0], int(f[1])) for _ in range(int(f[2]))]
time.sleep(600)
`;
const run_ = (box, name, ...args) => { sh(box, `mkdir -p /tmp/thu && ln -sf "$(command -v python3)" /tmp/thu/${name}`); execFileSync('docker', ['exec', '-d', `xe-${box}`, `/tmp/thu/${name}`, '/tmp/thu/talk.py', ...args]); };
const hush = (box, name) => sh(box, `for p in $(pgrep -x '${name}'); do kill $p; done; true`);
for (const x of BOXES) { sh(x, 'mkdir -p /tmp/thu'); put(x, '/tmp/thu/talk.py', TALK); }
run_('ubuntu2604', 'cua-hang', '7070', `${C}:6379:2`);
run_('ubuntu2604', 'ke-toan', '7443:deaf');
run_('ubuntu2404', 'cong-vao', `${B}:7070:3`);
run_('ubuntu2404', 'sao-luu', `${B}:7443:5`);
const talking = sleep(4500);

const run = await start(), key = `  User root\n  IdentityFile ${OUT}/key\n`;
writeFileSync(`${run.home}/.ssh/config`, `Host web-01\n  HostName ${A}\n${key}Host app-01\n  HostName ${B}\n${key}Host *\n  IdentityFile ${OUT}/key\n`);
const b = await browser(), p = await page(b);
const click = name => visible(p.getByRole('button', { name, exact: true })).click({ timeout: 8000 });
const see = async (text, what, t = 20000) => check(await visible(p.getByText(text)).waitFor({ timeout: t }).then(() => true, () => false), what);
const until = async (f, t = 6000) => { for (const end = Date.now() + t; Date.now() < end; await sleep(80)) if (await f().catch(() => false)) return true; return false; };
const known = async () => { const yes = visible(p.getByRole('button', { name: 'Đúng máy này, nhớ lại' })); if (await yes.waitFor({ timeout: 15000 }).then(() => true, () => false)) await yes.click(); };
const row = name => p.locator('.racks li', { hasText: name }), plate = async () => (await visible(p.locator('.plate')).innerText()).replace(/\s*\n\s*/g, ' | '), side = async () => (await visible(p.locator('aside')).innerText()).replace(/\s*\n\s*/g, ' | ');
/** Something on the flat drawing, by the name read out for it. */
const at = name => p.locator('.seat:not([hidden]) svg').getByRole('button', { name, exact: true });
const here = () => visible(p.locator('.seat h1')).innerText();

try {
  console.log('Bản đồ với hai server');
  await p.goto(run.url); await see('Server cần soi', 'mở app');
  await click('Bản đồ server'); await see('Mở vài server ở danh sách bên trái', 'chưa mở gì thì nói phải làm gì');
  await talking;
  for (const n of ['web-01', 'app-01']) { await row(n).locator('.go').click(); await known(); await p.locator('.racks li.open', { hasText: n }).waitFor({ timeout: 25000 }); }
  await click('Bản đồ server');
  check(await until(async () => /2 máy đang mở \| 1 chỗ gọi mà không ai trả lời \| 1 địa chỉ được gọi tới mà chưa mở/.test(await plate())), `đọc đúng tình hình: ${await plate()}`);
  check(await until(async () => (await pins(p)).some(x => /web-01 gọi app-01: port 7443, \d lần gọi đang treo/.test(x))), `cảnh 3D chỉ thẳng chỗ bị treo: ${(await pins(p)).join(' | ')}`);
  await p.shot('map-1');
  await visible(p.locator('.verdict')).click(); check(/Tình trạng \| web-01 gọi app-01:7443 \| không ai trả lời/.test(await side()), 'bấm vào tình trạng thì liệt kê ra');
  check(/Được gọi tới mà chưa mở \| 10\.77\.0\.16 port 6379/.test(await side()), 'kể cả địa chỉ chưa biết là máy nào');
  await visible(p.locator('aside').getByRole('button', { name: /web-01 gọi app-01/ })).click();
  check(/không nhận thêm kết nối nào, hàng chờ đã đầy/.test(await side()) && /ke-toan/.test(await side()), `nói vì sao bị treo: ${(await side()).slice(0, 190)}`);
  await click('Xem port này'); check(await until(async () => /e2e-ubuntu2604[^]*7443/.test(await p.locator('.seat:not([hidden]) .trail').innerText())), 'đi thẳng tới port đó trên server kia');
  await see(/Hàng chờ kết nối mới/, 'tới nơi thì đọc luôn được hàng chờ');

  console.log('Bản vẽ 2D, ai cần ai');
  await click('Bản đồ server'); await p.keyboard.press('Escape'); await p.keyboard.press('v');
  await at(`app-01, ${B}`).waitFor({ timeout: 5000 });
  check(await p.locator('.seat:not([hidden]) svg path').count() >= 5, 'có dây nối');
  await p.keyboard.press('Shift'); await at('cua-hang').click();
  check(/Chương trình trên app-01 \| cua-hang/.test(await side()) && /Nó gọi ai \| 10\.77\.0\.16 port 6379 \| 2 kết nối/.test(await side()), `một chương trình gọi ra đâu: ${(await side()).slice(0, 200)}`);
  check(/Nếu chương trình này ngừng \| 1 nơi bị ảnh hưởng.*web-01/.test(await side()), 'nó ngừng thì ảnh hưởng ai');
  await click('Cả máy app-01'); check(/Ai gọi tới \| web-01 vào 7443, từ sao-luu \| .*web-01 vào 7070, từ cong-vao \| 3 kết nối/.test(await side()), `cả máy: ${(await side()).slice(0, 420)}`);
  await p.shot('map-2');
  const box = visible(p.getByLabel('Tìm trên bản đồ')); await box.fill('6379');
  check(await until(async () => await at('cong-vao').getAttribute('opacity') === '0.22' && await at('6379').getAttribute('opacity') === '1'), 'tìm thì chỉ thứ khớp còn sáng');
  await box.press('Enter'); check(await until(async () => /Port trên 10\.77\.0\.16 \| 6379/.test(await side())), 'Enter là chọn luôn');

  console.log('Mở máy chưa biết, máy đóng rồi vẫn còn trên bản đồ');
  await click(`Cả máy ${C}`); await click('Mở máy này');
  check(await p.inputValue('#to') === C, 'điền sẵn địa chỉ'); await p.fill('#to', `root@${C}`); await p.getByLabel('Lưu với tên').fill('kho-01'); await p.getByRole('combobox', { name: 'Nhóm' }).fill('Kho'); await click('Kết nối'); await known();
  await p.locator('.racks li.open', { hasText: 'kho-01' }).waitFor({ timeout: 25000 }); await click('Bản đồ server');
  check(await until(async () => /^3 máy đang mở/.test(await plate()) && !/chưa mở/.test(await plate())), `địa chỉ lạ thành một máy có tên: ${await plate()}`);
  await pick(p, 'Việc với kho-01', 'Ngắt kết nối');
  check(await until(async () => /2 máy đang mở, 1 máy theo lần quét cũ/.test(await plate())), `đóng rồi thì vẽ theo lần quét cũ: ${await plate()}`);
  await at(`kho-01, ${C}, lần quét cũ`).waitFor({ timeout: 5000 });
  await pick(p, 'Chọn nhóm', 'Kho').catch(() => {});
  await pick(p, 'Hiển thị', /Máy chưa mở, theo lần quét cũ/); check(await until(async () => /^2 máy đang mở \|/.test(await plate())), 'ẩn được máy chưa mở');
  await pick(p, 'Hiển thị', /Máy chưa mở, theo lần quét cũ/); await p.keyboard.press('Escape');

  console.log('Quét lại tất cả');
  hush('ubuntu2404', 'sao-luu'); hush('ubuntu2604', 'ke-toan'); await sleep(1200);
  await click('Quét lại tất cả');
  check(await until(async () => /2 cặp máy đang nối với nhau/.test(await plate()), 25000), `hết treo thì tình trạng đổi theo: ${await plate()}`);
  await p.keyboard.press('v'); check(await until(async () => await p.locator('.seat:not([hidden]) canvas').count() === 1), 'quay lại 3D');
  await row('web-01').locator('.go').click(); check(await until(async () => await here() === 'e2e-ubuntu2404' && await p.locator('canvas').count() === 1), 'sang server khác thì bản đồ nhả card đồ họa');
  await click('Bản đồ server'); await at('x').count(); check(await until(async () => await p.locator('.seat:not([hidden]) canvas').count() === 1), 'quay lại thì bản đồ hiện lại');
  check((await layout(p)).length === 0, `bố cục: ${await layout(p)}`);
  await p.setViewportSize({ width: 700, height: 800 }); await sleep(500); check((await layout(p)).length === 0, `cửa sổ hẹp: ${await layout(p)}`);
} catch (e) { check(false, `dừng giữa chừng: ${e.message.split('\n').slice(0, 4).join(' ')}`); await p.shot('map-x'); }
check(p.trouble.length === 0, `trình duyệt không báo lỗi: ${p.trouble.slice(0, 4).join(' | ')}`);
for (const x of BOXES) for (const n of ['cua-hang', 'ke-toan', 'cong-vao', 'sao-luu']) hush(x, n);
await b.close(); await run.stop();
finish();
