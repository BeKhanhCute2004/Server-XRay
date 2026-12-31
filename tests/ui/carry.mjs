// Files and ports from the page: the buttons, the list beside the servers, names that are taken, dropping, stopping (tests/e2e/up.sh first).
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { check, finish, IPS, OUT, sh, sleep, start } from '../e2e/lib.mjs';
import { browser, layout, page, pick, visible } from './lib.mjs';

const box = 'ubuntu2404', D = `${OUT}/downloads`, MINE = `${OUT}/mine`, dir = '/srv/tha';
for (const d of [D, MINE]) { rmSync(d, { recursive: true, force: true }); mkdirSync(d, { recursive: true }); }
const sum = b => createHash('sha256').update(b).digest('hex'), there = path => sh(box, `sha256sum < '${path}'`).split(' ')[0], local = () => readdirSync(D).sort().join(' ');
sh(box, `rm -rf ${dir}; mkdir -p ${dir}/con; head -c 3000000 /dev/urandom > ${dir}/app.bin; printf 'port = 1\\n' > ${dir}/app.conf; chmod 640 ${dir}/app.conf; echo x > ${dir}/con/y; truncate -s 8G ${dir}/nang.img; echo chao > ${dir}/index.html`);
sh(box, `pkill -f '[h]ttp.server 812' || true`); sh(box, `cd ${dir}; nohup python3 -m http.server 8123 --bind 127.0.0.1 >/dev/null 2>&1 &`); await sleep(500);
const run = await start({ XRAY_DOWNLOADS: D }, `root@${IPS[box]}`);
writeFileSync(`${run.home}/.ssh/config`, `Host *\n  IdentityFile ${OUT}/key\n`);
const b = await browser(), p = await page(b), T0 = Date.now(), stage = t => console.log(`${t} (giây thứ ${Math.round((Date.now() - T0) / 1000)})`);
const button = (name, root = p) => visible(root.getByRole('button', { name, exact: typeof name === 'string' })), click = (name, root) => button(name, root).click({ timeout: 8000 });
const see = async (text, what, t = 15000, root = p) => check(await visible(root.getByText(text)).waitFor({ timeout: t }).then(() => true, () => false), what);
const visit = async what => { await p.fill('#q', what); await p.waitForTimeout(150); await p.keyboard.press('Enter'); }, list = p.locator('.traffic').first(), rows = () => list.locator('li').allInnerTexts().then(l => l.map(t => t.replace(/\s*\n\s*/g, ' | ')));
const wait = async (test, what, t = 15000) => { for (const end = Date.now() + t; Date.now() < end; await sleep(100)) if (await test()) return check(true, typeof what === 'function' ? await what() : what); check(false, typeof what === 'function' ? await what() : what); };

try {
  stage('Tải về');
  await p.goto(run.url); await click('Đúng máy này, nhớ lại'); await see('điểm sức khỏe', 'vào tới toàn cảnh');
  check(await p.locator('.traffic').count() === 0, 'chưa truyền gì thì không có gì trên màn');
  await visit(`${dir}/app.bin`); await click('Tải về máy bạn');
  await wait(async () => local() === 'app.bin' && /Downloads/.test((await rows())[0] ?? ''), async () => `tải xong thì báo ở danh sách: ${await rows()}`);
  check(sum(readFileSync(`${D}/app.bin`)) === there(`${dir}/app.bin`), 'giống từng byte');
  await click('Thư mục chứa nó'); await see('nang.img', 'vào thư mục'); await click('Bảng') .catch(() => {});
  sh(box, `mv ${dir}/nang.img /srv/nang.img`); await click('Tải cả thư mục về');
  await wait(async () => existsSync(`${D}/tha.tar.gz`), 'cả thư mục thành một file nén'); sh(box, `mv /srv/nang.img ${dir}/nang.img`);
  await visit(`${dir}/nang.img`); await click('Tải về máy bạn');
  await wait(async () => /\d+% của 8\.0 GB, .* mỗi giây/.test((await rows())[0] ?? ''), async () => `đang tải: ${(await rows())[0]}`);
  check(await button(/^Đang tải về \d+%$/).isDisabled(), 'nút đã bấm cũng cho biết tới đâu'); await p.shot('carry-1');

  stage('Tải lại trang, thu danh sách');
  await p.reload(); await see('điểm sức khỏe', 'tải lại trang'); await wait(async () => /% của 8\.0 GB/.test((await rows())[0] ?? ''), async () => `file đang tải vẫn tải tiếp: ${(await rows())[0]}`);
  await click('Thu danh sách server'); await see(/^Đang truyền 1 file \d+%$/, 'thu danh sách server thì còn một dòng ở góc'); await p.shot('carry-2a'); await click(/^Đang truyền 1 file/); check(await p.locator('.afloat .traffic').isVisible(), 'bấm vào thì thấy đủ'); await p.shot('carry-2');
  await click(/^Dừng nang.img/); await wait(async () => (await rows()).some(t => /nang.img.*Đã dừng/.test(t)), 'bấm dừng'); check(!local().includes('nang'), `không để lại file dở: ${local()}`);
  await click('Hiện danh sách server'); await click('Dọn'); check(await p.locator('.traffic').count() === 0, 'dọn thì danh sách biến mất');

  stage('Tải lên');
  writeFileSync(`${MINE}/app.conf`, 'port = 2\n'); writeFileSync(`${MINE}/mới.txt`, 'mot\n'); writeFileSync(`${MINE}/to.bin`, randomBytes(60e6)); writeFileSync(`${MINE}/rong`, '');
  await visit(`${dir}/`); await see('Tải file lên đây', 'nút tải lên có sẵn khi đang Chỉ xem');
  await click('Tải file lên đây'); await see(/Cho phép thao tác trên/, 'bấm thì hỏi cho phép trước');
  let [choose] = await Promise.all([p.waitForEvent('filechooser', { timeout: 8000 }), click('Bật Thao tác')]);
  await choose.setFiles(['mới.txt', 'app.conf', 'rong'].map(f => `${MINE}/${f}`));
  await see('app.conf đã có trên', 'trùng tên thì hỏi'); await p.shot('carry-3'); check(await p.evaluate(() => document.activeElement?.textContent) === 'Bỏ qua', 'bấm Enter bừa thì không ghi đè');
  await click('Giữ cả hai'); await wait(async () => (await rows()).some(t => /^3 file/.test(t)), async () => `nhiều file cùng chỗ gộp thành một dòng: ${await rows()}`);
  check(sh(box, `cat '${dir}/app (1).conf' '${dir}/mới.txt'; stat -c %s ${dir}/rong; cat ${dir}/app.conf`) === 'port = 2\nmot\n0\nport = 1\n', 'cả ba file đã lên, file cũ vẫn nguyên');
  const put = async (files, on = 'Tải file lên đây') => { [choose] = await Promise.all([p.waitForEvent('filechooser', { timeout: 8000 }), click(on)]); await choose.setFiles(files.map(f => `${MINE}/${f}`)); };
  await click(/^Bên trong/); await see('mới.txt', 'thư mục trên màn tự đọc lại, thấy file mới', 8000, p.locator('td')); await click('Cảnh 3D');
  await put(['app.conf']); await click('Ghi đè'); await wait(() => sh(box, `cat ${dir}/app.conf; stat -c %a ${dir}/app.conf`) === 'port = 2\n640\n', 'ghi đè, quyền giữ như cũ');
  let t = Date.now(); await put(['to.bin']); await wait(async () => /% của 57\.2 MB/.test((await rows())[0] ?? ''), async () => `đang tải lên: ${(await rows())[0]}`);
  await wait(async () => (await rows()).some(x => /^5 file/.test(x)), async () => `60 MB lên trong ${((Date.now() - t) / 1000).toFixed(1)} giây`, 40000); check(there(`${dir}/to.bin`) === sum(readFileSync(`${MINE}/to.bin`)), 'giống từng byte');
  await put(['to.bin']); await click('Ghi đè'); await wait(async () => /% của/.test((await rows())[0] ?? ''), 'tải lên lần nữa'); await click(/^Dừng to.bin/); await wait(async () => (await rows()).some(x => /to.bin.*Đã dừng/.test(x)), 'dừng giữa chừng');
  await sleep(400); check(there(`${dir}/to.bin`) === sum(readFileSync(`${MINE}/to.bin`)) && !sh(box, `ls -A ${dir}`).includes('.xray'), 'bản cũ vẫn nguyên, không còn file dở');

  stage('Kéo thả');
  const files = (names, text = 'keo\n') => p.evaluateHandle(([n, x]) => { const d = new DataTransfer(); n.forEach(y => d.items.add(new File([x], y))); return d; }, [names, text]);
  let hold = await files(['keo1.txt', 'keo2.txt']); await p.dispatchEvent('.app:visible main', 'dragover', { dataTransfer: hold }); await see(`Thả ra để tải lên ${dir}`, 'kéo vào thì nói sẽ lên đâu'); await p.shot('carry-4');
  await p.dispatchEvent('.app:visible main', 'drop', { dataTransfer: hold }); await wait(() => sh(box, `cat ${dir}/keo1.txt ${dir}/keo2.txt 2>/dev/null || true`) === 'keo\nkeo\n', 'thả ra thì lên'); check(await p.locator('.landing').count() === 0, 'lớp phủ biến mất');
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); await p.keyboard.press('Escape'); hold = await files(['lac.txt']); await p.dispatchEvent('.app:visible main', 'dragover', { dataTransfer: hold }); await see('Mở thư mục muốn để file vào', 'ngoài thư mục thì chỉ cách'); await p.dispatchEvent('.app:visible main', 'drop', { dataTransfer: hold });
  await sleep(500); check(!sh(box, 'find / -xdev -name lac.txt 2>/dev/null || true') && new URL(p.url()).pathname === '/', 'thả nhầm chỗ thì không có gì xảy ra');
  await click('Chỉ xem');

  stage('Port');
  await click('Dọn'); await visit('8123'); await click('Mở port này trên máy bạn'); await wait(async () => /127\.0\.0\.1:8123 \| là port 8123 của/.test((await rows())[0] ?? ''), async () => `mở được khi đang Chỉ xem: ${(await rows())[0]}`);
  check(await (await fetch('http://127.0.0.1:8123')).text() === 'chao\n', 'mở bằng trình duyệt trên máy mình là thấy'); await p.shot('carry-5');
  await pick(p, 'Việc khác', 'Mở một port đi qua đây'); const dialog = p.locator('dialog'); await dialog.getByLabel(/^Địa chỉ/).fill(IPS.debian12); await dialog.getByLabel('Port', { exact: true }).fill('22'); await p.shot('carry-6');
  await click('Mở port', dialog); await wait(async () => (await rows()).some(x => new RegExp(`127.0.0.1:8022 \\| là ${IPS.debian12}:22, đi qua`).test(x)), async () => `sang máy khác qua server này: ${(await rows())[1]}`);
  await pick(p, 'Việc khác', 'Mở một port đi qua đây'); await dialog.getByLabel('Port', { exact: true }).fill('9'); await click('Mở port', dialog); await see('ở đó không có gì trả lời', 'không ai nghe thì nói ngay trong hộp'); await click('Thôi', dialog);
  await click('Đóng port 8022'); check((await rows()).length === 1, 'đóng một port');
  for (const [w, h] of [[1360, 860], [400, 800]]) { await p.setViewportSize({ width: w, height: h }); await sleep(300); const bad = await layout(p); check(!bad.length, `bố cục ở ${w}x${h} ${bad.join('; ')}`); await p.shot(`carry-7-${w}`); }
  await p.setViewportSize({ width: 1360, height: 860 }); await sleep(300); await p.emulateMedia({ colorScheme: 'dark' }); await sleep(300); await p.shot('carry-8'); await p.emulateMedia({ colorScheme: 'light' });
  await pick(p, /^Việc với root@/, 'Ngắt kết nối').catch(() => pick(p, /^Việc với /, 'Ngắt kết nối')); await see('Sẽ đóng 1 port mở trên máy bạn', 'ngắt kết nối thì hỏi trước'); await click('Ngắt kết nối', p.locator('dialog')); await wait(async () => await p.locator('.traffic').count() === 0 && await fetch('http://127.0.0.1:8123').then(() => false, () => true), 'port đóng theo');
  check(!p.trouble.length, `trình duyệt không phàn nàn gì ${p.trouble.join(' | ').slice(0, 400)}`);
} catch (e) { check(false, e.stack); await p.shot('carry-fail').catch(() => {}); } finally { await b.close(); await run.stop(); sh(box, `pkill -f '[h]ttp.server 812'; true`); sh(box, `rm -rf ${dir} /srv/nang.img; true`); }
finish();
