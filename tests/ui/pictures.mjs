// Takes the pictures of the README. The first four show the recorded sample. The others need more:
//   SERVER=root@10.20.0.11 IDENTITY=key node tests/ui/pictures.mjs     the terminal, on the sample's machine (samples/vm) or another that may be changed a little
//   FLEET=1 node tests/ui/pictures.mjs                                 the map and two servers side by side, on five containers of tests/e2e/up.sh
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hush, IPS, OUT, sleep, start, talk } from '../e2e/lib.mjs';
import { browser, page, pick, visible } from './lib.mjs';

const { SERVER, IDENTITY, XRAY = 'target/release/xray', DOCS = 'docs/images' } = process.env, b = await browser(), look = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark' };
const p = await page(b, look), wait = ms => p.waitForTimeout(ms), shot = (q, name) => q.screenshot({ path: join(DOCS, `${name}.png`) });
const to = async t => { await p.fill('#q', t); await p.keyboard.press('Enter'); await p.locator('#q').blur(); await wait(2500); };
const home = async () => { for (let i = 0; i < 3; i++) await p.keyboard.press('Escape'); };

await p.goto(`file://${process.cwd()}/ui/dist/index.html`);
await p.getByText('điểm sức khỏe').first().waitFor();
await wait(3000); await shot(p, 'toan-canh');
await to('/etc'); await shot(p, 'thu-muc');
await home(); await to('shop-api'); await shot(p, 'container');
await home();
await pick(p, 'Việc khác', 'Lịch sử các lần quét'); await wait(2500); await shot(p, 'so-sanh');

if (SERVER) {
  const x = spawn(XRAY, ['open', '--no-browser', '--no-store'], { env: { ...process.env, XRAY_DATA: mkdtempSync(join(tmpdir(), 'xray-')) } });
  const url = await new Promise(ok => x.stdout.on('data', d => { const m = String(d).match(/http\S+/); if (m) ok(m[0]); })), q = await page(b, look);
  await q.goto(url); await q.fill('#to', SERVER);
  await q.getByRole('button', { name: /Khóa riêng/ }).click(); await q.getByLabel('File khóa riêng').fill(IDENTITY);
  await q.getByRole('button', { name: 'Kết nối', exact: true }).click();
  const yes = q.getByRole('button', { name: 'Đúng máy này, nhớ lại' });
  await Promise.race([yes.waitFor().then(() => yes.click()), q.getByText('điểm sức khỏe').first().waitFor()]);
  await q.getByText('điểm sức khỏe').first().waitFor({ timeout: 90000 });
  await q.getByRole('button', { name: 'Terminal', exact: true }).click(); await q.getByRole('button', { name: 'Bật Thao tác' }).click();
  await q.waitForTimeout(6000);
  for (const l of (process.env.LINES ?? 'clear;systemctl stop nginx;systemctl is-active nginx;df -h / /data').split(';')) { await q.keyboard.type(`${l}\n`); await q.waitForTimeout(4000); }
  await q.waitForTimeout(25000); await shot(q, 'terminal');
  await q.keyboard.type('systemctl start nginx\n'); await q.waitForTimeout(4000);
  x.kill();
}

if (process.env.FLEET) {
  const FLEET = { 'web-01': 'ubuntu2404', 'app-01': 'debian11', 'app-02': 'debian12', 'db-01': 'rockylinux9', 'cache-01': 'ubuntu2604' }, ip = name => IPS[FLEET[name]];
  const CALLS = [['web-01', 'nginx', '443', `${ip('app-01')}:8081:6`, `${ip('app-02')}:8081:5`], ['db-01', 'postgres', '5433'], ['cache-01', 'redis-server', '6380'], ['cache-01', 'rabbitmq', '5672:deaf'],
    ['app-01', 'checkout', '8081', `${ip('db-01')}:5433:4`, `${ip('cache-01')}:6380:3`], ['app-01', 'mail-worker', `${ip('cache-01')}:5672:5`], ['app-02', 'checkout', '8081', `${ip('db-01')}:5433:4`, `${ip('cache-01')}:6380:3`]];
  for (const [name, ...a] of CALLS) talk(FLEET[name], ...a);
  const run = await start(), q = await page(b, look), press = name => visible(q.getByRole('button', { name, exact: true })).click();
  writeFileSync(`${run.home}/.ssh/config`, Object.keys(FLEET).map(n => `Host ${n}\n  HostName ${ip(n)}\n  User root\n  IdentityFile ${OUT}/key\n`).join(''));
  await sleep(4000); await q.goto(run.url);
  for (const n of Object.keys(FLEET)) {
    await q.locator('.racks li', { hasText: n }).locator('.go').click(); const yes = visible(q.getByRole('button', { name: 'Đúng máy này, nhớ lại' })); await yes.waitFor(); await yes.click();
    await q.locator('.racks li.open', { hasText: n }).waitFor({ timeout: 30000 });
  }
  await press('Bản đồ server'); await sleep(3500); await shot(q, 'ban-do');
  await q.locator('.racks li', { hasText: 'app-01' }).locator('.go').click(); await pick(q, 'Việc khác', 'So với máy khác');
  await visible(q.getByRole('button', { name: /máy bên phải/ })).click(); await visible(q.locator('.pop').getByRole('button', { name: /app-02/ })).click();
  await visible(q.locator('button', { hasText: 'Phần mềm đã cài' })).click(); await sleep(6000); await shot(q, 'so-hai-may');
  for (const [name, program] of CALLS) hush(FLEET[name], program);
  await q.close(); await run.stop();
}
await b.close();
