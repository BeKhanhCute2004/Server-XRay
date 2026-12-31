// A real Kubernetes cluster of two nodes: from the whole of it down to one container, and back (tests/e2e/kube.sh first).
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { check, finish, IPS, OUT, sleep, start } from '../e2e/lib.mjs';
import { browser, layout, page, pins, visible } from './lib.mjs';

const kube = (...a) => execFileSync('docker', ['exec', '-e', 'KUBECONFIG=/etc/kubernetes/admin.conf', 'xk-node', 'kubectl', ...a], { encoding: 'utf8' }).trim();
const at = (app, node, what) => kube('-n', 'shop', 'get', 'pods', '-l', `app=${app}`, '--field-selector', `spec.nodeName=${node}`, '-o', `jsonpath={.items[0].${what}}`);
const again = () => at('web', 'xk-node', 'status.containerStatuses[?(@.name=="log-tail")].restartCount') !== '0';
// The kubelet waits longer each time a container stops, so an earlier run of this test would slow this one down.
if (again()) { kube('-n', 'shop', 'delete', 'pod', at('web', 'xk-node', 'metadata.name'), '--grace-period=1'); await sleep(1500); kube('-n', 'shop', 'wait', '--for=condition=Ready', 'pod', '-l', 'app=web', '--timeout=60s'); }
// A cluster that has only just started has not had time to be in trouble yet.
const sick = () => /CrashLoopBackOff/.test(kube('-n', 'shop', 'get', 'pods', '-l', 'app=api')) && /ImagePullBackOff/.test(kube('-n', 'shop', 'get', 'pods', '-l', 'app=pay')) && Date.now() - Date.parse(kube('-n', 'shop', 'get', 'pods', '-l', 'app=pay', '-o', 'jsonpath={.items[0].metadata.creationTimestamp}')) > 180000;
for (let i = 0; i < 50 && !sick(); i++) await sleep(5000);
const pod = at('web', 'xk-node', 'metadata.name'), times = () => Number(at('web', 'xk-node', 'status.containerStatuses[?(@.name=="log-tail")].restartCount'));

const run = await start(), key = `  IdentityFile ${OUT}/key\n`;
writeFileSync(`${run.home}/.ssh/config`, `Host node\n  HostName 10.77.0.60\n  User root\n${key}Host work\n  HostName 10.77.0.61\n  User root\n${key}Host node-ops\n  HostName 10.77.0.60\n  User ops\n${key}Host thuong\n  HostName ${IPS.debian12}\n  User root\n${key}`);
const b = await browser(), p = await page(b, { viewport: { width: 1430, height: 895 } });
const click = name => visible(p.getByRole('button', { name, exact: true })).click({ timeout: 8000 });
const until = async (f, t = 8000) => { for (const end = Date.now() + t; Date.now() < end; await sleep(80)) if (await f().catch(() => false)) return true; return false; };
const known = async () => { const yes = visible(p.getByRole('button', { name: 'Đúng máy này, nhớ lại' })); if (await yes.waitFor({ timeout: 15000 }).then(() => true, () => false)) await yes.click(); };
const row = name => p.locator('.racks li').filter({ has: p.locator('.go span', { hasText: new RegExp(`^${name}$`) }) });
const open = async name => { await row(name).locator('.go').click(); await known(); return until(async () => /open/.test(await row(name).getAttribute('class')), 25000); };
const flat = t => t.replace(/\s*\n\s*/g, ' | '), side = async () => flat(await visible(p.locator('aside')).innerText()), body = async () => flat(await p.locator('.seat:not([hidden]) main').innerText());
/** Goes to something by name and waits until it has been read. */
const visit = async what => { await visible(p.locator('#q')).fill(what); await p.waitForTimeout(150); await p.keyboard.press('Enter'); return until(async () => /Đọc lúc/.test(await side()), 15000); };
const tab = name => visible(p.locator('.seat:not([hidden]) nav[aria-label="Các phần"]').getByRole('button', { name: new RegExp(`^${name}`) })).click({ timeout: 8000 });
const says = async (text, what) => check(await until(async () => text.test(await p.locator('.screen:visible .xterm-rows').innerText()), 10000), what);

try {
  console.log('Cả cụm');
  await p.goto(run.url); await p.getByText('Server cần soi').first().waitFor();
  check(await open('node'), 'mở node điều khiển');
  check(await until(async () => (await pins(p)).some(t => /^pay: chưa chạy được/.test(t))), `cảnh chung chỉ ra pod hỏng: ${(await pins(p)).join(' | ')}`);
  await p.shot('kube-1');
  check(await visit('pod'), 'gõ "pod" thì vào cả cụm');
  const all = await side(); let names = [];
  check(/shop\/train: Chưa node nào nhận: 2 node không còn đủ RAM/.test(all) && /shop\/pay: (ImagePullBackOff: )?không tải được image/i.test(all), 'nói vì sao pod không chạy');
  check(/2 node, \d+ pod, 3 namespace/.test(all) && /control plane/.test(all) && /containerd v/.test(all), 'cụm có gì, dựng bằng gì');
  check(await until(async () => (names = await pins(p)).some(t => t === 'api: cứ chạy lên rồi chết') && names.some(t => /^train: Chưa node nào nhận/.test(t))), `pod hỏng có nhãn riêng: ${names.join(' | ')}`);
  await p.shot('kube-2');
  await tab('Mọi pod'); const list = await body();
  check(list.includes(pod) && /xk-work/.test(list), 'có danh sách mọi pod, cả ở node kia');
  await tab('Service'); check(/shop\/cache/.test(await body()) && /không có ai phía sau|không có pod nào/.test(await body()), 'Service nào không có pod phía sau thì nói');

  console.log('Một container');
  await visit(`shop/${pod}/web`);
  const one = await side();
  check(one.includes(pod) && /Namespace \| shop/.test(one) && /Deployment web/.test(one), `đúng pod: ${one.slice(0, 160)}`);
  check(/Service phía trước \| shop\/web/.test(one) && /IP của pod \| 10\.244\./.test(one), 'địa chỉ của pod và Service phía trước');
  await tab('Biến môi trường'); const env = await body();
  check(/LEVEL/.test(env) && /DB_PASSWORD/.test(env) && !/hunter2-kube/.test(env), 'biến môi trường có, mật khẩu thì che');
  await p.shot('kube-3');
  check(!/hunter2-kube/.test(await p.content()), 'trang không giữ mật khẩu ở đâu cả');

  console.log('Port và Service');
  await visit('pod'); await tab('Service'); await visible(p.locator('.seat:not([hidden]) main').getByRole('button', { name: 'shop/cache' })).click();
  await until(async () => /Service trong cụm \| shop\/cache/.test(await side()) && /Đọc lúc/.test(await side()));
  await tab('Ai nhận ở phía sau'); check(/10\.244\.\d+\.\d+:6379\s+(\| )?(cache-0|ở máy khác)/.test(await body()), `từ danh sách Service đi tới pod phía sau: ${(await body()).slice(0, 260)}`);
  await visit('30080'); check(/kernel chuyển thẳng gói tin/.test(await side()) && /shop\/web/.test(await side()) && /3 pod/.test(await side()), `port không ai nghe mà vẫn có người nhận: ${(await side()).slice(0, 200)}`);
  await tab('Ai nhận ở phía sau'); check((await body()).includes(pod), 'kể ra pod đứng phía sau'); await p.shot('kube-4');

  console.log('Thao tác trong pod');
  const was = times();
  await visit(`shop/${pod}/log-tail`); await click('Khởi động lại'); await click('Bật Thao tác');
  check(await until(async () => /crictl/.test(await p.locator('dialog').innerText())), `hiện đúng lệnh sẽ chạy: ${flat(await p.locator('dialog').innerText()).slice(0, 260)}`);
  await p.shot('kube-5');
  await p.locator('dialog').getByRole('button', { name: 'Khởi động lại', exact: true }).click();
  check(await until(async () => times() === was + 1, 45000), `Kubernetes đã dựng lại container đó: ${was} thành ${times()} lần`);
  check(await until(async () => /đang chạy/.test(await p.locator('dialog, aside').filter({ visible: true }).first().innerText()), 20000), `báo kết quả: ${flat(await p.locator('dialog, aside').filter({ visible: true }).first().innerText()).slice(0, 200)}`);
  await p.shot('kube-6');
  if (await p.locator('dialog').count()) await p.keyboard.press('Escape');
  await visit(`shop/${pod}/web`); await click('Vào trong container');
  await says(/\/ #/, 'mở được shell bên trong');
  // BusyBox asks the terminal where the cursor is, and what comes within 50 ms of the answer "ESC [1;5R" is lost with it: 15 bytes in all. No person types that fast.
  await sleep(300); await p.keyboard.type('hostname; id -u; ls /etc/web\n');
  await says(new RegExp(`${pod}[^]*0[^]*app\\.conf`), 'đúng là đang ở trong pod đó'); await p.shot('kube-7');
  await p.keyboard.type('exit\n'); await sleep(500);

  console.log('Tài khoản không có quyền');
  check(await open('node-ops'), 'vào bằng user thường'); await visit('pod');
  const poor = await side(); check(/sudo|quyền/.test(poor), `nói thiếu quyền gì: ${poor.slice(0, 260)}`); await p.shot('kube-8');

  console.log('Hai node cạnh nhau, và bản đồ');
  check(await open('work'), 'mở node thứ hai');
  await click('So hai máy');
  const duo = p.locator('.app.duo'), who = async i => { const s = duo.locator('.who').nth(i); return flat(await s.innerText()); };
  check(await until(async () => await duo.locator('canvas').count() === 2, 12000), `hai mô hình cạnh nhau: ${await who(0)} và ${await who(1)}`);
  await p.shot('kube-9');
  await click('Bản đồ server');
  check(await until(async () => /máy đang mở/.test(flat(await visible(p.locator('.plate')).innerText()))), `bản đồ: ${flat(await visible(p.locator('.plate')).innerText())}`);
  await p.keyboard.press('v'); const seat = p.locator('.seat:not([hidden]) svg').getByRole('button', { name: '6379', exact: true });
  check(await until(async () => await seat.count() === 1), 'lời gọi qua Service tới đúng node đang chạy pod');
  await p.shot('kube-10');

  console.log('Server không có Kubernetes');
  check(await open('thuong'), 'mở một server thường'); await visible(p.locator('#q')).fill('kubernetes'); await sleep(400);
  check(!/Cụm Kubernetes/.test(await p.locator('.seat:not([hidden])').innerText()), 'không mời xem thứ không có'); await p.keyboard.press('Escape');
  check((await layout(p)).length === 0, `bố cục: ${await layout(p)}`);
} catch (e) { check(false, `dừng giữa chừng: ${e.message.split('\n').slice(0, 5).join(' ')}`); await p.shot('kube-x'); }
check(p.trouble.length === 0, `trình duyệt không báo lỗi: ${p.trouble.slice(0, 4).join(' | ')}`);
await b.close(); await run.stop();
finish();
