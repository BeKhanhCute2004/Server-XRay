// Takes the pictures of the README. The first four show the recorded sample; the last one needs its machine (samples/vm) or another
// server that may be changed a little: SERVER=root@10.20.0.11 IDENTITY=key node tests/ui/pictures.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browser, page } from './lib.mjs';

const { SERVER, IDENTITY, XRAY = 'target/release/xray', DOCS = 'docs' } = process.env, b = await browser(), look = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: 'dark' };
const p = await page(b, look), wait = ms => p.waitForTimeout(ms), shot = (q, name) => q.screenshot({ path: join(DOCS, `${name}.png`) });
const to = async t => { await p.fill('#q', t); await p.keyboard.press('Enter'); await p.fill('#q', ''); await wait(2500); };
const home = async () => { for (let i = 0; i < 3; i++) await p.keyboard.press('Escape'); };

await p.goto(`file://${process.cwd()}/ui/dist/index.html`);
await p.getByText('điểm sức khỏe').first().waitFor();
await wait(3000); await shot(p, 'toan-canh');
await to('/etc'); await shot(p, 'thu-muc');
await home(); await to('shop-api'); await shot(p, 'container');
await home();
await p.getByRole('button', { name: 'Lịch sử', exact: true }).click(); await wait(2500); await shot(p, 'so-sanh');

if (SERVER) {
  const x = spawn(XRAY, ['open', '--no-browser', '--no-store'], { env: { ...process.env, XRAY_DATA: mkdtempSync(join(tmpdir(), 'xray-')) } });
  const url = await new Promise(ok => x.stdout.on('data', d => { const m = String(d).match(/http\S+/); if (m) ok(m[0]); })), q = await page(b, look);
  await q.goto(url); await q.fill('#to', SERVER);
  await q.getByRole('button', { name: /Khóa, bastion/ }).click(); await q.getByLabel('File khóa riêng').fill(IDENTITY);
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
await b.close();
