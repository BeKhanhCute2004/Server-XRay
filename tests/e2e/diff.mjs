// What `xray diff` says after real changes on a real server, and that it says nothing without any.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { check, finish, IPS, OUT, put, sh, sleep, XRAY } from './lib.mjs';

const box = 'ubuntu2404', home = `${OUT}/diff`;
rmSync(home, { recursive: true, force: true }); mkdirSync(`${home}/.ssh`, { recursive: true });
const env = { ...process.env, HOME: home, XDG_DATA_HOME: `${home}/data` };
const xray = (...a) => execFileSync(XRAY, a, { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const server = `root@${IPS[box]}`, go = (...a) => xray('diff', server, '-i', `${OUT}/key`, '--accept-new', ...a);
const undo = `systemctl stop nghe-len 2>/dev/null; rm -f /etc/systemd/system/nghe-len.service /etc/cron.d/la /etc/cron.d/la2 /var/tmp/day; systemctl daemon-reload; systemctl reset-failed nghe-len 2>/dev/null;
  id kela >/dev/null 2>&1 && userdel -r kela 2>/dev/null; chmod 644 /etc/app.conf; sed -i '/kiem-tra/d' /etc/hosts 2>/dev/null || { grep -v kiem-tra /etc/hosts > /tmp/h; cat /tmp/h > /etc/hosts; rm /tmp/h; }; systemctl start shop-api; true`;

sh(box, undo); await sleep(1000);
go();
await sleep(1500);
const quiet = go();
check(quiet.includes('Không thấy gì thay đổi'), `không đổi gì thì không báo gì: ${quiet.split('\n\n')[1]?.trim()}`);

// Before the server changes, for comparing with a file later
writeFileSync(`${home}/truoc.json`, xray('scan', server, '-i', `${OUT}/key`));
put(box, '/etc/systemd/system/nghe-len.service', `[Unit]
Description=Nghe thu
[Service]
ExecStart=/usr/bin/python3 -c "import socket,time; s=socket.socket(); s.bind(('0.0.0.0',4444)); s.listen(); time.sleep(9999)"
`);
sh(box, `systemctl daemon-reload; systemctl start nghe-len; systemctl restart shop-api
  useradd -m -s /bin/bash kela; usermod -aG sudo kela; mkdir -p /home/kela/.ssh; cp /root/.ssh/authorized_keys /home/kela/.ssh/
  echo '* * * * * root true' > /etc/cron.d/la; echo '10.9.9.9 kiem-tra' >> /etc/hosts`);
await sleep(1500);
const t = go();
console.log(t.trim().split('\n').map(l => `       ${l}`).join('\n'));
for (const [re, what] of [
  [/! \+ Port 4444\/tcp: mới mở, mọi địa chỉ, nghe-len/, 'port mới kèm chủ của nó'],
  [/\+ nghe-len: vừa bắt đầu chạy/, 'service mới'],
  [/~ shop-api đã khởi động lại: PID \d+ → PID \d+/, 'service vừa khởi động lại'],
  [/! \+ User kela/, 'user mới'],
  [/! \+ kela vào nhóm sudo/, 'user được thêm vào nhóm có quyền cao'],
  [/! \+ Khóa SSH vào được user kela/, 'khóa SSH mới'],
  [/! \+ \/etc\/cron.d\/la: file mới/, 'cron mới'],
  [/~ \/etc\/hosts: .*nội dung đã đổi/, 'file cấu hình bị sửa'],
]) check(re.test(t), what);
check(!/Port 8080|Port 22\b|backup/.test(t), 'không nhắc tới thứ không đổi');

const again = JSON.parse(xray('diff', `${home}/truoc.json`, server, '-i', `${OUT}/key`, '--json'));
check(again.changes.some(c => c.id === 'port:tcp:public:4444' && c.how === 'added' && c.severity === 'warn'), 'so file với server, in ra JSON');

sh(box, 'systemctl stop nghe-len; systemctl stop shop-api; chmod 666 /etc/hosts');
await sleep(1200);
const gone = go();
for (const [re, what] of [
  [/- Port 4444\/tcp: mọi địa chỉ, nghe-len → không còn ai nghe/, 'port đã đóng'],
  [/! - shop-api: đang chạy → không còn chạy/, 'service đã tắt'],
  [/!! ~ Quyền của \/etc\/hosts: 644 root → 666 root/, 'file ai cũng ghi được'],
]) check(re.test(gone), what) || console.log(gone);
sh(box, `chmod 644 /etc/hosts; ${undo}`);

let said = '';
try { xray('diff', `${home}/truoc.json`, `${home}/.ssh/known_hosts`); } catch (e) { said = e.stderr; }
check(said.includes('không phải kết quả của xray scan'), `file lạ thì báo rõ: ${said.trim()}`);
check(!readFileSync(`${home}/data/server-xray/xray.db`).includes('Bi-mat'), 'lịch sử không chứa bí mật nào');
finish();
