// The desktop app from the first login to the last click on Close, the way a person uses it.
//   Linux:   sh tests/e2e/up.sh debian12, then APP=target/release/server-xray node tests/ui/desktop.mjs
//   Windows: see .github/workflows/windows.yml. SERVER is a login on some Linux, WSL the name of the distribution it runs in, IDENTITY the key.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { check, finish, IPS, OUT, sh, sleep } from '../e2e/lib.mjs';
import { APP, desktop, until, WINDOWS } from './window.mjs';

const { SERVER = `root@${IPS.debian12}`, WSL, IDENTITY = `${OUT}/key` } = process.env, address = SERVER.split('@')[1];
const remote = cmd => (WSL ? execFileSync('wsl', ['-d', WSL, '-u', 'root', '-e', 'sh'], { input: cmd, encoding: 'utf8' }) : sh('debian12', cmd)).trim(), name = remote('hostname');
const shells = () => Number(remote('ps -eo tty,args | grep -c "[p]ts/.*bash" || true')), others = shells();
const w = await desktop(`Host *\n  IdentityFile ${IDENTITY}\n`);
const screen = async (text, t = 6000) => !!await w.until(`t => (document.querySelector('.screen .xterm-rows')?.innerText ?? '').includes(t)`, t, text);
const scene = async t => { await w.until(`() => /điểm sức khỏe|Đúng máy này/.test(document.body.innerText)`, t); if (await w.sees('Đúng máy này', 1)) await w.click('Đúng máy này, nhớ lại'); return w.sees('điểm sức khỏe', t); };
const window = async (title, t) => until(async () => (await w.titles()).includes(title), t), dialog = () => w.run(`() => document.querySelector('dialog')?.innerText ?? ''`), main = `${name} - server-xray`;

/** One part of the visit. When something breaks in the middle, the parts after it still get an app that shows the server. */
let broken = 0;
async function part(title, work) {
  console.log(title);
  try { await work(); } catch (e) { check(false, String(e.stack)); await w.shot(`desktop-err-${++broken}`).catch(() => {}); await w.open(SERVER).then(() => scene(30000)).catch(x => console.log(`  mở lại cũng không được: ${x.message}`)); }
}
/** What the page offers after a fault of its own. For a moment there is nothing in the window then, which is no failure. */
const reload = async () => { await w.run('() => { setTimeout(() => location.reload(), 100); }'); await sleep(1200); return until(() => w.sees('điểm sức khỏe', 1).catch(() => false), 30000); };
const terminal = async () => { await w.front('*server-xray'); await w.click('Terminal'); if (await w.sees('Cho phép thao tác', 1500)) await w.click('Bật Thao tác'); await screen('#'); await sleep(500); };

await part('Mở cửa sổ', async () => {
  check(await w.sees('Server cần soi'), `khung cửa sổ hiện sau ${w.framed} ms, trang sau ${w.opened} ms`);
  await w.front('*server-xray'); await w.write(SERVER); await w.keys('Return');
  check(await w.sees('Lần đầu nối tới'), 'mở lên là gõ được ngay, Enter là nối');
  const t = Date.now();
  await w.click('Đúng máy này, nhớ lại');
  if (!check(await w.sees('điểm sức khỏe', 30000), `đăng nhập và quét xong, vào cảnh sau ${Date.now() - t} ms`)) throw new Error('chưa vào được cảnh');
  check(await window(main), 'tên server nằm trên thanh tiêu đề');
  await sleep(1500);
  const gl = await w.run(`() => { const g = document.createElement('canvas').getContext('webgl2'), d = g?.getExtension('WEBGL_debug_renderer_info'); return g ? g.getParameter(d ? d.UNMASKED_RENDERER_WEBGL : g.RENDERER) : ''; }`);
  check(await w.run(`() => !!document.querySelector('canvas') && document.querySelectorAll('.labels .call').length > 2`), `cảnh 3D chạy được, vẽ bằng ${gl}`);
  await w.front('*server-xray'); await w.shot('desktop-1');
});

// With the very scripts this program carries. Built on Windows it once sent them with the line ends of Windows, and two screens stayed empty that no test had opened.
await part('Mở từng chỗ, xem từng phần', async () => {
  const ask = (method, args = {}) => w.run(`(method, args) => __TAURI_INTERNALS__.invoke('call', { method, args })`, method, args), t = Date.now();
  const session = (await ask('hello')).sessions[0].id, { nodes, host } = await w.run(`async session => { const s = (await __TAURI_INTERNALS__.invoke('call', { method: 'scan', args: { session } })).snapshot; return { nodes: s.nodes.map(n => n.id), host: s.host }; }`, session);
  const ids = ['os', 'net', 'cpu', 'mem', ...nodes.filter(id => /^(svc|port|peer|mnt|ctr|pid):/.test(id) && id !== 'peer:others'), ...host.disks.map(d => `disk:${d.name}`), ...host.nics.map(n => `nic:${n.name}`), 'pid:1', 'dir:/', 'dir:/etc', 'file:/etc/hosts', 'file:/etc/passwd',
    'size:/etc', 'big:/usr/lib', 'grep:/etc\nroot', ...['os', 'hw', 'kernel', 'pkgs', 'units', 'ctrs', 'cron', 'users', 'ssh', 'net', 'fw'].map(x => `cmp:${x}`), 'tree:/etc'], seen = [];
  while (ids.length) seen.push(...await w.run(`(session, ids) => Promise.all(ids.map(id => __TAURI_INTERNALS__.invoke('call', { method: 'look', args: { session, id } }).then(
    d => ({ id, found: d.found, parts: d.parts.length, bad: d.parts.filter(p => /failed|timeout/.test(p.status)).map(p => p.id + ' ' + p.status + ' ' + d.notes.filter(n => n.part === p.id).map(n => n.text).join(' ')) }), e => ({ id, found: false, parts: 0, bad: [e.text] }))))`, session, ids.splice(0, 3)));
  const bad = seen.filter(x => !x.found || x.bad.length || !x.parts);
  for (const x of bad) console.log(`       ${x.id.replace('\n', ' ? ')}: ${x.found ? '' : 'không thấy '}${x.bad.join('; ')}`);
  check(!bad.length && seen.length > 25, `${seen.length} chỗ, ${seen.reduce((n, x) => n + x.parts, 0)} phần, không phần nào "không đọc được", ${Date.now() - t} ms`);
});

await part('Phóng to, thu nhỏ, quét lại', async () => {
  const wide = () => w.run('() => innerWidth'), was = await wide();
  await w.keys('ctrl+equal'); await w.keys('ctrl+equal');
  check(await until(async () => await wide() < was * 0.9), `Ctrl + làm chữ to hơn: khung từ ${was} còn ${await wide()}`);
  await w.keys('ctrl+0');
  check(await until(async () => await wide() === was), 'Ctrl 0 trả về cỡ cũ');
  await w.keys('F5');
  check(await w.sees('thay đổi từ lần quét'), 'F5 quét lại chứ không tải lại trang');
  // The next part closes the window, which must not ask about something that went away with the old page.
  await w.run(`() => { __TAURI_INTERNALS__.invoke('hold', { why: 'Còn dở.' }); }`);
  check(await reload(), 'tải lại giao diện thì về đúng server đang xem');
});

await part('Lưu ra file bằng hộp thoại của máy', async () => {
  const file = join(tmpdir(), 'thu xuat.svg'); rmSync(file, { force: true });
  const save = () => w.run(`() => { [...document.querySelectorAll('dialog button')].find(b => /in khổ lớn/.test(b.textContent)).click(); }`);
  await w.click('Việc khác'); await sleep(200); await w.click('Xuất file'); await sleep(300); await save();
  check(await window('Lưu ra file'), 'hỏi chỗ lưu');
  await sleep(700); await w.keys('Escape'); await until(async () => !(await w.titles()).includes('Lưu ra file')); await sleep(300);
  check(!/Đã lưu|error|Lỗi/.test(await dialog()), 'bấm Cancel thì thôi, không báo lỗi');
  await save(); await window('Lưu ra file'); await sleep(700);
  await w.keys('ctrl+a'); await w.write(file); await sleep(300); await w.keys('Return');
  check(await w.sees('Đã lưu ') && (await dialog()).includes(basename(file)) && readFileSync(file, 'utf8').includes('</svg>'), 'chọn chỗ thì file nằm đúng đó');
  await w.click('Đóng'); await sleep(200);
  await w.keys('alt+F4');
  check(await until(async () => !await w.pid()), 'không có gì dang dở thì đóng là đóng luôn');
  await w.open(SERVER);
  check(await w.sees('điểm sức khỏe', 30000) && !await dialog(), `mở lại, khung hiện sau ${w.framed} ms, trang sau ${w.opened} ms, tự nối tới server ghi ở dòng lệnh, nhớ là đã tin nó`);
});

await part('Terminal bằng bàn phím và chuột thật', async () => {
  await terminal();
  await w.write('echo tieng-$((40+2))'); await w.keys('Return');
  check(await screen('tieng-42'), 'gõ lệnh, có kết quả');
  // What UniKey does when somebody types "tieesng": takes letters back and sends others in their place. A shell without a UTF-8 locale would
  // take back half a letter, in every terminal, so this one gets one. On Linux xdotool loses such letters now and then, before the app sees them.
  if (WINDOWS) {
    await w.write('export LC_ALL=C.utf8'); await w.keys('Return'); await sleep(300);
    await w.write('echo tie'); await w.keys('BackSpace'); await w.write('ê'); await w.keys('BackSpace'); await w.write('ếng-Việt'); await w.keys('Return');
    check(await screen('\ntiếng-Việt'), 'gõ tiếng Việt có dấu kiểu UniKey');
  }
  await w.keys('ctrl+r'); check(await screen('reverse-i-search'), 'Ctrl R là tìm lệnh cũ, không phải tải lại trang');
  await w.keys('Escape'); await w.keys('Return'); await sleep(300);
  await w.copy('echo dan-mot'); await w.keys('ctrl+shift+v'); await sleep(300); await w.keys('Return');
  check(await screen('\ndan-mot'), 'dán bằng Ctrl Shift V');
  await w.copy('echo dan-hai'); await w.keys('shift+Insert'); await sleep(300); await w.keys('Return');
  check(await screen('\ndan-hai'), 'dán bằng Shift Insert');
  const at = text => w.run(`t => { const b = [...document.querySelectorAll('.screen .xterm-rows > div')].findLast(d => d.textContent.trim() === t).getBoundingClientRect(); return [b.left + 4, b.top + b.height / 2]; }`, text);
  await w.mouse(...await at('tieng-42'), { times: 3 }); await sleep(300); await w.keys('ctrl+shift+c');
  check(await until(async () => await w.pasted() === 'tieng-42', 3000), 'bôi đen rồi chép bằng Ctrl Shift C');
  await w.mouse(...await at('dan-hai'), { times: 3 }); await sleep(300); await w.mouse(...await at('dan-hai'), { right: true });
  check(await until(async () => await w.pasted() === 'dan-hai', 3000), 'chuột phải chép phần đang bôi đen');
  // WebKit on Linux asks before a page may read the clipboard; WebView2 has been told that this one may.
  if (WINDOWS) {
    await w.copy('echo dan-chuot'); await sleep(200); await w.mouse(...await at('dan-hai'), { right: true }); await sleep(500); await w.keys('Return');
    check(await screen('\ndan-chuot'), 'không bôi đen gì thì chuột phải là dán');
  }
  // The app was started for one server this time, which must not mean a second connection to it.
  check(await reload() && await screen('\ndan-hai', 15000) && shells() === others + 1, 'tải lại giao diện thì về đúng phiên đang mở, terminal còn nguyên chữ cũ');
  await w.shot('desktop-2');
});

await part('Đóng khi còn việc dở', async () => {
  if (!await screen('#', 500)) await terminal();
  const old = await w.pid();
  // Half a command waits at the prompt. The Enter that answers the question must not get there.
  await w.front('*server-xray'); await w.run(`() => document.querySelector('.screen .xterm-helper-textarea').focus()`); await w.write('echo chay-$((6*7))');
  check(await screen('$((6*7))'), 'gõ dở một lệnh');
  await w.keys('alt+F4');
  check(await w.sees('Đóng server-xray?') && await w.sees('Đang mở 1 terminal'), 'còn terminal thì hỏi lại');
  await sleep(900); await w.shot('desktop-3'); await w.keys('Return');
  const gone = await until(async () => !await dialog()); await sleep(600);
  const still = [gone, await w.pid() === old, await until(() => shells() === others + 1, 3000), !await screen('chay-42', 1)];
  check(still.every(Boolean), `bấm Enter bừa thì ở lại, terminal vẫn sống, lệnh gõ dở không tự chạy${still.every(Boolean) ? '' : `: ${still}, ${shells() - others} shell`}`);
  await w.keys('alt+F4'); await w.sees('Đóng server-xray?'); await w.keys('alt+F4');
  check(await window('Đóng server-xray?'), 'đóng lần hai thì hệ điều hành hỏi, phòng khi trang bị đơ');
  await sleep(500); await w.keys('Escape'); await sleep(500);
  check(await w.pid() === old, 'Esc thì vẫn ở lại');
  const t = Date.now(); await w.click('Vẫn đóng').catch(() => {});
  check(await until(async () => !await w.pid()), `chọn Vẫn đóng thì app thoát sau ${Date.now() - t} ms`);
  check(await until(() => shells() === others), 'trên server không còn shell nào của app');
});

await part('Như người dùng mở, không có trình điều khiển kiểm thử', async () => {
  w.plain(); const before = w.files().length, p = spawn(APP, [SERVER], { env: { ...w.env }, stdio: 'ignore' });
  check(await window(main, 30000), 'vào tới cảnh');
  await sleep(2500); await w.shot('desktop-4');
  check(await w.ports(await w.pid()) === 0, 'app không mở port nào trên máy mình');
  const q = spawn(APP, [], { env: { ...w.env }, stdio: 'ignore' });
  check(await window('server-xray', 20000), 'mở thêm được một cửa sổ nữa bên cạnh');
  await sleep(2500); await w.shot('desktop-5'); await w.front('server-xray'); await w.keys('alt+F4');
  check(await until(() => q.exitCode === 0) && p.exitCode === null && await window(main), 'đóng cửa sổ đó thì cửa sổ kia vẫn sống');
  await w.front('*server-xray'); await w.keys('alt+F4');
  check(await until(() => p.exitCode === 0), 'đóng gọn, mã thoát 0');
  const kept = w.files(name, 'tieng-42').map(f => basename(f));
  check(kept.every(f => ['xray.db', 'xray.db-journal', 'known_hosts', 'known_hosts2'].includes(f)), `chỉ ${kept.join(', ') || 'không file nào'} nhắc tới server; app có ${w.files().length} file, trước đó ${before}`);
});
await w.stop(); finish();
