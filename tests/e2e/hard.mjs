// Situations that break naive scanners, each made for real inside a test container: a docker daemon that never answers,
// no right to use docker, network shares that have died, commands that never finish, hidden processes, no room for
// another process, a crowded server, a line to the other side of the world.
//   node hard.mjs      XRAY=path to the binary, OUT=folder used by up.sh, DOCKER_CLI=path to a docker client
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { IPS } from './lib.mjs';
const XRAY = process.env.XRAY ?? 'target/release/xray', OUT = process.env.OUT ?? '/tmp/e2e', NAME = process.env.BOX ?? 'ubuntu2404', BOX = `xe-${NAME}`, IP = IPS[NAME];
const CLI = process.env.DOCKER_CLI ?? execFileSync('sh', ['-c', 'readlink -f "$(command -v docker)"'], { encoding: 'utf8' }).trim();
const sh = cmd => execFileSync('docker', ['exec', BOX, 'sh', '-c', cmd], { encoding: 'utf8' });
const later = cmd => execFileSync('docker', ['exec', '-d', BOX, 'sh', '-c', cmd]);
const sleep = ms => new Promise(r => setTimeout(r, ms));
// What gets trusted here is of no use to the person who runs this.
const HOME = `${OUT}/hard`, env = { ...process.env, HOME, XDG_DATA_HOME: `${HOME}/data` };
rmSync(HOME, { recursive: true, force: true }); mkdirSync(`${HOME}/.ssh`, { recursive: true });
const run = (...args) => new Promise(done => {
  const t = Date.now();
  execFile(XRAY, [args[0], args[1], ...args.slice(2), '-i', `${OUT}/key`, '--accept-new'], { env, maxBuffer: 256e6, timeout: 60000 }, (e, out, err) =>
    done({ ok: !e, err, ms: Date.now() - t, kb: Math.round(out.length / 1024), v: e ? null : JSON.parse(out) }));
});
let bad = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'đạt' : 'SAI'}  ${what}`); if (!ok) bad++; };
const quiet = () => sh("for p in /proc/[0-9]*; do tr '\\0' ' ' < $p/cmdline 2>/dev/null; echo; done").split('\n').filter(l => /sh -s|nice -n 19|docker (ps|inspect)/.test(l));

// With PAM: takes the key at once and then needs 12 seconds to set up the session. A broken systemd-logind, DNS or LDAP does the same.
// The borrowed sshd only gets along with the PAM of the system it comes from.
const pam = NAME === 'ubuntu2404';
const stop = '[ ! -f /run/slow.pid ] || kill $(cat /run/slow.pid); rm -f /etc/pam.d/sshd.bin /etc/xsshd/slow /run/slow.*';
sh(`${stop}; printf 'auth required pam_permit.so\\naccount required pam_permit.so\\nsession optional pam_exec.so quiet /bin/sleep 12\\n' > /etc/pam.d/sshd.bin
sed -e 's/^Port .*/Port 2225/' -e 's#^PidFile .*#PidFile /run/slow.pid#' -e '/^UsePAM/d' -e '$aUsePAM yes' /etc/xsshd/config > /etc/xsshd/slow; /xsshd/sshd -r -f /etc/xsshd/slow -E /run/slow.log`);
const slow = pam && run('scan', `root@${IP}`, '-p', '2225');

console.log('Đường truyền chậm: 300 ms cho mỗi vòng đi về');
{
  const half = 150, line = createServer(a => {
    const b = connect(22, IP), t = Date.now();
    // The handshake of TCP takes a round trip of its own.
    const pass = (from, to) => { const after = f => setTimeout(f, half + Math.max(0, 2 * half - (Date.now() - t))); from.setNoDelay(true).on('data', d => after(() => to.destroyed || to.write(d))).on('close', () => after(() => to.destroy())).on('error', () => {}); };
    pass(a, b); pass(b, a);
  });
  await new Promise(ok => line.listen(0, '127.0.0.1', ok));
  const at = ['root@127.0.0.1', '-p', String(line.address().port)]; await run('scan', ...at);
  const { ok, ms, err } = await run('scan', ...at);
  check(ok && ms < 5000, `đăng nhập và quét xong sau ${ms} ms ${ok ? '' : err.slice(-200)}`);
  line.close();
}

if (pam) {
  console.log('Đăng nhập được ngay nhưng 12 giây sau mới có phiên');
  const { ok, ms, err } = await slow, logins = Number(sh('grep -c "Accepted publickey" /run/slow.log || true'));
  check(ok && ms > 12000, `chờ rồi vẫn quét được, sau ${ms} ms ${ok ? '' : err.slice(-200)}`);
  check(logins === 1, `chỉ đăng nhập ${logins} lần`);
  sh(stop);
}

console.log('Ổ mạng: một ổ không trả lời, một ổ báo lỗi, một ổ gần đầy');
execFileSync('docker', ['exec', '-i', BOX, 'sh', '-c', 'cat > /run/share.py'], { input: readFileSync(`${import.meta.dirname}/share.py`) });
for (const x of ['fuse.sshfs an@nas01:/kho /srv/kho silent', 'fuse.glusterfs nas02:/cu /srv/cu gone', 'fuse.cephfs nas03:/day /srv/day 93']) later(`exec python3 /run/share.py ${x}`);
await sleep(1000);
later('exec ls /srv/kho');
// Of this visit. What is stuck there anyway, like the ls above, is not counted.
const left = () => sh("for p in /proc/[0-9]*; do tr '\\0' ' ' < $p/cmdline 2>/dev/null; echo; done").split('\n').filter(l => /^(sh -s|stat|nice|timeout|df|find|du|grep|ls -) /.test(l));
try {
  const said = x => x.v?.health.findings.map(f => f.title).filter(t => t.startsWith('Ổ mạng')).sort().join('; ');
  const all = 'Ổ mạng /srv/cu báo lỗi (máy nas02): Transport endpoint is not connected; Ổ mạng /srv/day đã dùng 93%; Ổ mạng /srv/kho không trả lời (máy nas01), chương trình đụng vào sẽ bị treo';
  for (const who of ['root', 'ops']) {
    const x = await run('scan', `${who}@${IP}`);
    check(x.ok && x.ms < 6000 && x.v.groups.storage === 'ok' && said(x) === all, `quét bằng ${who} mất ${x.ms} ms, nói đúng cả ba ổ${said(x) === all ? '' : `: ${said(x)} ${x.err.slice(-100)}`}`);
  }
  // Clicked one after the other without waiting, as people do.
  const ids = ['mnt:/srv/kho', 'dir:/srv/kho/anh', 'file:/srv/kho/a.txt', 'dir:/srv', 'size:/srv', 'big:/srv', 'grep:/srv\nx', 'mnt:/', 'mnt:/srv/day', 'dir:/srv/cu'];
  const got = Object.fromEntries(await Promise.all(ids.map(async id => [id, await run('look', `root@${IP}`, id)]))), note = id => got[id].v?.notes.map(n => n.text).join(' ') ?? '';
  const on = ids.slice(0, 3), above = ids.slice(4, 7), slowest = Math.max(...ids.map(id => got[id].ms));
  check(ids.every(id => got[id].ok) && slowest < 8000, `bấm vào mười chỗ cùng lúc, chỗ lâu nhất ${slowest} ms`);
  check(on.every(id => /\/srv\/kho không trả lời \(máy nas01\)/.test(note(id)) && /umount -f -l \/srv\/kho /.test(note(id))), 'bấm vào ổ chết, hay thư mục và file trên đó: nói rõ vì sao và cách gỡ');
  check(on.every(id => got[id].v.parts.find(p => p.id === 'stuck')?.table.rows.some(r => r.cells[0] === 'ls /srv/kho')), 'chỉ ra lệnh ls đang kẹt ở đó');
  check(above.every(id => /Bên trong có ổ mạng không trả lời: \/srv\/kho/.test(note(id))), 'đo dung lượng và tìm chữ ở thư mục phía trên: nói là có ổ chết nên không đi vào');
  const names = got['dir:/srv'].v?.parts.find(p => p.id === 'entries').table.rows.map(r => r.cells[0]) ?? [];
  check(['kho', 'cu', 'day'].every(n => names.includes(n)) && /Không đọc được cu: Transport/.test(note('dir:/srv')), `thư mục phía trên vẫn liệt kê được: ${names}`);
  check(/93%/.test(got['mnt:/srv/day'].v?.facts[0]?.value) && /báo lỗi.*umount -l \/srv\/cu/.test(note('dir:/srv/cu')), 'ổ còn sống xem được như thường, ổ báo lỗi thì nói cách gắn lại');
  await sleep(4000);
  const waits = left();
  check(waits.length === 1 && waits[0].startsWith('stat -f -c xray -- /srv/kho'), `ổ còn chết: kernel giữ lại đúng một câu hỏi của app: ${waits.join(' | ')}`);
} finally { sh('pkill -f "^python3 /run/share.py"; rm -f /run/share.py'); }
await sleep(1000);
check(!left().length && !sh('grep /srv/ /proc/mounts || true'), `gỡ ổ ra thì không còn gì ${left().join(' | ')}`);

console.log('Docker không trả lời, và user không có quyền dùng Docker');
execFileSync('docker', ['cp', CLI, `${BOX}:/usr/local/bin/docker`]);
later("python3 -c \"import socket,os,time; p='/run/docker.sock'; os.path.exists(p) and os.unlink(p); s=socket.socket(socket.AF_UNIX); s.bind(p); os.chmod(p,0o660); s.listen(64); time.sleep(40)\"");
await sleep(700);
try {
  const root = await run('scan', `root@${IP}`), ops = await run('scan', `ops@${IP}`);
  check(root.ok && root.v.groups.containers === 'timeout', `Docker treo thì nhóm container là "timeout": ${root.v?.groups.containers}, ${root.ms} ms`);
  check(root.ms < 20000 && /chờ lâu hơn/.test(root.err), 'dòng lệnh báo là server chậm, thử thêm một lần và chờ lâu hơn');
  const t = Date.now(), once = execFileSync(XRAY, ['scan', `root@${IP}`, '-i', `${OUT}/key`, '--accept-new', '--raw'], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  check(Date.now() - t < 6000 && once.length > 5000, `một lần quét như app làm vẫn xong sau ${Date.now() - t} ms`);
  check(root.v?.nodes.some(n => n.id === 'svc:shop-api.service'), 'các nhóm khác vẫn đủ');
  check(ops.ok && ops.v.groups.containers === 'denied' && /permission denied/.test(ops.v.reasons.containers), `không có quyền Docker: ${ops.v?.groups.containers}, "${ops.v?.reasons.containers?.slice(0, 90)}"`);
  const look = await run('look', `root@${IP}`, 'ctr:khong-co');
  check(look.ok && look.v.parts.some(p => p.status === 'timeout') && look.ms < 8000, `bấm vào container lúc Docker treo: ${look.ms} ms, ${look.v?.parts.map(p => p.status)}`);
  const root2 = await run('look', `root@${IP}`, 'mnt:/');
  check(root2.ok && root2.ms < 8000, `bấm vào phân vùng / lúc Docker treo: ${root2.ms} ms`);
  await sleep(1500);
  check(!quiet().length, `không còn tiến trình: ${quiet().join(' | ')}`);
} finally { sh('rm -f /usr/local/bin/docker /run/docker.sock'); }

console.log('ss và journalctl nói được vài dòng rồi treo');
for (const x of ['ss', 'journalctl']) sh(`printf '#!/bin/sh\\n/usr/bin/${x} "$@" | head -n 3; exec sleep 77\\n' > /usr/local/bin/${x}; chmod 755 /usr/local/bin/${x}`);
try {
  const raw = `${HOME}/raw`; execFileSync(XRAY, ['scan', `root@${IP}`, '-i', `${OUT}/key`, '--accept-new', '--raw', '-o', raw], { env, stdio: 'ignore' });
  const { groups } = JSON.parse(execFileSync(XRAY, ['parse', raw], { env, encoding: 'utf8' }));
  check(['network', 'connections', 'logs'].every(g => groups[g] === 'timeout') && groups.services === 'ok', `nhóm nào không đọc hết đều ghi là quá giờ: ${Object.entries(groups).filter(x => x[1] === 'timeout').map(x => x[0])}`);
  for (const at of ['port:tcp:public:22', 'mem', 'os', 'peer:10.77.0.1']) {
    const { ok, v, ms } = await run('look', `root@${IP}`, at);
    check(ok && v.notes.some(n => n.text.includes('chưa đọc hết')), `bấm vào ${at} thì được báo là chưa đọc hết, ${ms} ms`);
  }
  await sleep(1500);
  check(!quiet().length && !sh('pgrep -fx "sleep 77" || true').trim(), 'không còn tiến trình');
} finally { sh('rm -f /usr/local/bin/ss /usr/local/bin/journalctl'); }

console.log('hidepid=2: user thường không thấy tiến trình của người khác');
sh('mount -o remount,hidepid=2 /proc');
try {
  const { ok, v, err } = await run('scan', `ops@${IP}`);
  check(ok, `quét được ${err.slice(-100)}`);
  check(v?.groups.processes === 'partial', `nhóm tiến trình báo thiếu quyền: ${v?.groups.processes}`);
  check(v?.nodes.some(n => n.id === 'port:tcp:public:22') && v?.nodes.some(n => n.id === 'svc:backup.service'), 'port và service vẫn thấy');
  const pid = await run('look', `ops@${IP}`, 'pid:1');
  check(pid.ok, `bấm vào tiến trình bị giấu: ${pid.v?.found}, ${pid.err.slice(-120)}`);
} finally { sh('mount -o remount,hidepid=0 /proc'); }

console.log('Tài khoản đã chạm giới hạn số tiến trình');
sh(`printf '#!/bin/bash\\nulimit -u 1\\nexec /bin/sh "$@"\\n' > /usr/local/bin/few; chmod 755 /usr/local/bin/few; usermod -s /usr/local/bin/few ops`);
try {
  const { ok, err } = await run('scan', `ops@${IP}`);
  check(!ok && /không mở thêm được tiến trình nào \(Cannot fork\).*ulimit -u/.test(err), err.trim().split('\n').at(-1).slice(0, 110));
} finally { sh('usermod -s /bin/sh ops; rm -f /usr/local/bin/few'); }

console.log('Máy đông: 1.500 tiến trình, 3.000 kết nối');
later("python3 -c \"import os,time\nfor i in range(1500):\n  if os.fork()==0: time.sleep(45); os._exit(0)\ntime.sleep(45)\"");
later("ulimit -n 20000; python3 -c \"import socket,time\ns=socket.socket(); s.bind(('0.0.0.0',7000)); s.listen(4000); k=[]\nfor i in range(3000):\n  c=socket.create_connection(('127.0.0.1',7000)); k.append(c); k.append(s.accept()[0])\ntime.sleep(40)\"");
await sleep(5000);
{
  const { ok, v, ms, kb, err } = await run('scan', `root@${IP}`);
  check(ok && v.groups.processes === 'ok' && v.groups.network === 'ok', `quét được ${err.slice(-100)}`);
  check(ms < 5000, `${ms} ms, ${kb} KB, ${v?.nodes.length} node`);
  check(v?.host.connection_count >= 6000 && v.health.findings.some(f => f.title.includes(`${v.host.connection_count} kết nối`)), `đếm đủ ${v?.host.connection_count} đầu kết nối, và nói rõ là cảnh chỉ vẽ một phần`);
  const port = await run('look', `root@${IP}`, 'port:tcp:public:7000'), pid = sh('pgrep -f "^python3 .*listen.4000."').trim(), proc = await run('look', `root@${IP}`, `pid:${pid}`);
  const fact = (x, label) => x.v?.facts.find(f => f.label === label)?.value;
  check(fact(port, 'Đang nối') === '3000 kết nối' && port.v.notes.some(n => n.text.includes('kết nối. Đã đếm đủ')), `bấm vào port đó: ${fact(port, 'Đang nối')}, ${port.ms} ms`);
  check(/^600\d trên/.test(fact(proc, 'File đang mở')), `bấm vào tiến trình đó: mở ${fact(proc, 'File đang mở')} file, ${proc.ms} ms`);
}
// The next suite finds the server quiet again.
sh('pkill -f "^python3 -c" || true');
console.log(bad ? `\n${bad} chỗ sai` : '\nTất cả đều đạt');
process.exit(bad ? 1 : 0);
