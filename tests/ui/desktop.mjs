// The desktop app in a window of its own, with real keys and the dialogs of the system (Linux; tests/e2e/up.sh first).
// Needs Xvfb, openbox, xdotool, xclip, imagemagick and webkit2gtk-driver.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { check, finish, IPS, OUT, sh, sleep } from '../e2e/lib.mjs';
import { APP, desktop } from './window.mjs';

const box = 'debian12', server = `root@${IPS[box]}`, w = await desktop([server]);
const out = (cmd, ...a) => spawnSync(cmd, a, { encoding: 'utf8', env: w.env }).stdout.trim(), pid = () => out('pgrep', '-x', 'server-xray');
const shells = () => Number(sh(box, 'ps -eo tty,args | grep -c "[p]ts/.*bash" || true')), dialogs = () => w.titles().map(t => t.name);
const screen = async (text, t = 5000) => !!await w.until(`t => (document.querySelector('.screen .xterm-rows')?.innerText ?? '').includes(t)`, t, text);
const clip = input => spawnSync('xclip', ['-selection', 'clipboard', '-i'], { env: w.env, input, stdio: ['pipe', 'ignore', 'ignore'] });
const until = async (f, t = 6000) => { for (const end = Date.now() + t; Date.now() < end; await sleep(80)) if (f()) return true; return false; };

try {
  console.log('Mở cửa sổ');
  check(await w.sees('Lần đầu nối tới'), `mở sau ${w.opened} ms và tự nối tới server ghi ở dòng lệnh`);
  let t = Date.now();
  await w.click('Đúng máy này, nhớ lại');
  check(await w.sees('điểm sức khỏe'), `đăng nhập và quét xong, vào cảnh sau ${Date.now() - t} ms`);
  check(await until(() => dialogs().includes('e2e-debian12 - server-xray')), 'tên server nằm trên thanh tiêu đề');
  await sleep(1500);
  check(await w.run(`() => !!document.querySelector('canvas') && document.querySelectorAll('.labels span').length > 3`), 'cảnh 3D chạy được trong WebKit');
  w.shot('desktop-1');

  console.log('Phóng to, thu nhỏ');
  const wide = () => w.run('() => innerWidth'), was = await wide();
  w.x('key', 'ctrl+equal'); w.x('key', 'ctrl+equal'); await sleep(400);
  check(await wide() < was * 0.9, `Ctrl + làm chữ to hơn: khung từ ${was} còn ${await wide()}`);
  w.x('key', 'ctrl+0'); await sleep(400);
  check(await wide() === was, 'Ctrl 0 trả về cỡ cũ');

  console.log('Lưu ra file bằng hộp thoại của máy');
  const file = `${OUT}/thu.svg`; rmSync(file, { force: true });
  const save = () => w.run(`() => { [...document.querySelectorAll('dialog button')].find(b => /in khổ lớn/.test(b.textContent)).click(); }`);
  await w.click('Xuất file'); await sleep(300); await save();
  check(await until(() => dialogs().includes('Lưu ra file')), 'hỏi chỗ lưu');
  await sleep(500); w.x('key', 'Escape'); await until(() => dialogs().length === 1); await sleep(300);
  check(!await w.run(`() => /Đã lưu|error|Lỗi/.test(document.querySelector('dialog').innerText)`), 'bấm Cancel thì thôi, không báo lỗi');
  await save(); await until(() => dialogs().includes('Lưu ra file')); await sleep(500);
  w.x('key', 'ctrl+a'); w.x('type', file); await sleep(200); w.x('key', 'Return');
  check(await w.sees(`Đã lưu ${file}`) && readFileSync(file, 'utf8').includes('</svg>'), 'chọn chỗ thì file nằm đúng đó');
  await w.click('Đóng'); await sleep(200);
  w.x('key', 'alt+F4');
  check(await until(() => !pid()), 'không có gì dang dở thì đóng là đóng luôn');
  await w.again();
  check(await w.sees('điểm sức khỏe') && !await w.run(`() => !!document.querySelector('dialog')`), 'mở lại thì nhớ server đã tin, không hỏi nữa');

  console.log('Terminal bằng bàn phím thật');
  await w.click('Terminal'); await w.sees('Cho phép thao tác'); await w.click('Bật Thao tác');
  await screen('#'); await sleep(400);
  w.x('type', '--delay', '12', 'echo tieng-$((40+2))'); w.x('key', 'Return');
  check(await screen('tieng-42'), 'gõ lệnh, có kết quả');
  clip('echo dan-mot'); w.x('key', 'ctrl+shift+v'); await sleep(300); w.x('key', 'Return');
  check(await screen('\ndan-mot'), 'dán bằng Ctrl Shift V');
  clip('echo dan-hai'); w.x('key', 'shift+Insert'); await sleep(300); w.x('key', 'Return');
  check(await screen('\ndan-hai'), 'dán bằng Shift Insert');
  const at = await w.run(`() => { const b = [...document.querySelectorAll('.screen .xterm-rows > div')].find(d => d.textContent.trim() === 'tieng-42').getBoundingClientRect(); return [b.left + 4, b.top + b.height / 2]; }`);
  w.point(...at); w.x('click', '--repeat', '3', '--delay', '50', '1'); await sleep(300); w.x('key', 'ctrl+shift+c');
  check(await until(() => out('timeout', '2', 'xclip', '-selection', 'clipboard', '-o') === 'tieng-42', 3000), 'bôi đen rồi chép bằng Ctrl Shift C');
  w.shot('desktop-2');

  console.log('Đóng khi còn việc dở');
  const old = pid();
  w.x('key', 'alt+F4');
  check(await w.sees('Đóng server-xray?') && await w.sees('Đang mở 1 terminal'), 'còn terminal thì hỏi lại');
  await sleep(200); w.shot('desktop-3'); w.x('key', 'Return'); await sleep(600);
  check(pid() === old && shells() === 1 && !await w.run(`() => !!document.querySelector('dialog')`), 'bấm Enter bừa thì ở lại, terminal vẫn sống');
  w.x('key', 'alt+F4'); await w.sees('Đóng server-xray?'); w.x('key', 'alt+F4');
  check(await until(() => dialogs().includes('Đóng server-xray?')), 'đóng lần hai thì hệ điều hành hỏi, phòng khi trang bị đơ');
  await sleep(300); w.x('key', 'Escape'); await sleep(500);
  check(pid() === old, 'Esc thì vẫn ở lại');
  t = Date.now(); await w.click('Vẫn đóng').catch(() => {});
  check(await until(() => !pid()), `chọn Vẫn đóng thì app thoát sau ${Date.now() - t} ms`);
  check(await until(() => shells() === 0), 'trên server không còn shell nào');
  const kept = out('grep', '-rlaE', `e2e-${box}|${IPS[box]}|tieng-42`, w.home).split('\n').map(f => f.replace(`${w.home}/`, '')).sort();
  check(kept.every(f => ['.ssh/known_hosts', 'data/server-xray/xray.db', 'data/server-xray/xray.db-journal'].includes(f)), `trên máy mình chỉ còn ${kept.join(', ')}`);

  console.log('Như người dùng mở, không có trình điều khiển kiểm thử');
  const env = { ...w.env }; delete env.TAURI_WEBVIEW_AUTOMATION; delete env.TAURI_AUTOMATION;
  const before = out('find', w.home, '-type', 'f').split('\n').length, p = spawn(APP, [server], { env, stdio: 'ignore' });
  check(await until(() => dialogs().includes('e2e-debian12 - server-xray'), 15000), 'vào tới cảnh');
  await sleep(2000); w.shot('desktop-4');
  check(Number(out('convert', '/tmp/ui-shots/desktop-4.png', '-unique-colors', '-format', '%w', 'info:')) > 500, 'cửa sổ có hình, không phải màn trắng');
  check(!out('ss', '-Hlntup').includes(`pid=${p.pid},`), 'app không mở port nào trên máy mình');
  const files = out('find', w.home, '-type', 'f').split('\n');
  check(files.length <= before + 2, `trình hiển thị không ghi thêm gì ra ổ đĩa: ${files.length} file, trước đó ${before}`);
  w.x('key', 'alt+F4');
  check(await until(() => p.exitCode === 0), 'đóng gọn, mã thoát 0');
} catch (e) { check(false, String(e.stack)); w.shot('desktop-err'); }
await w.stop(); finish();
