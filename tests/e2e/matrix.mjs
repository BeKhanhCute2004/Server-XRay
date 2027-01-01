// Runs the real program over real SSH against every container from up.sh, and checks what must hold everywhere.
//   node matrix.mjs [name...]      XRAY=path to the binary, OUT=folder used by up.sh
import { execFile, execFileSync, spawn } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { IPS } from './lib.mjs';
const XRAY = process.env.XRAY ?? 'target/release/xray', OUT = process.env.OUT ?? '/tmp/e2e';
const NAMES = Object.keys(IPS);
const pick = process.argv.slice(2), secrets = /Bi-mat|Mat-khau/;
const PLACES = ['os', 'net', 'cpu', 'mem', 'disk:vda', 'nic:eth0', 'mnt:/', 'dir:/etc', 'dir:/', 'file:/etc/passwd', 'file:/srv/app/.env', 'file:/etc/app.conf', 'file:/srv/app/wp-config.php', 'file:/etc/wireguard/wg0.conf', 'file:/etc/cron.daily/backup-db', 'file:/srv/app/deploy.yaml', 'file:/srv/app/secrets/db', 'file:/srv/app/.pgpass',
  'size:/etc', 'big:/', 'grep:/etc:root', 'grep:/srv/app:define', 'grep:/srv/app:db', 'grep:/etc:mysqldump', 'grep:/srv/app/deploy.yaml:value', 'pid:1', 'svc:shop-api.service', 'svc:backup.service', 'port:tcp:public:8080', 'peer:10.77.0.1'];

// This very visit is a connection, so whoever says there is none has not looked. Cards need ip, which is missing in the image of Amazon.
const fact = (d, label) => d.facts.find(f => f.label === label)?.value ?? '', cells = (d, id) => d.parts.find(p => p.id === id)?.table?.rows.map(r => r.cells) ?? [];
const SEEN = {
  'peer:10.77.0.1': d => /^[1-9]\d* kết nối$/.test(fact(d, 'Đang nối')) && cells(d, 'uses').some(c => c[0] === 'gọi vào port 22'),
  'port:tcp:public:8080': (d, user) => (user === 'root' ? /^\S+ \(\d+/ : /\(\d+|không đủ quyền/).test(fact(d, 'Chương trình đang nghe')) && /^\d+ kết nối$/.test(fact(d, 'Đang nối')),
  'nic:eth0': d => d.parts.find(p => p.id === 'peers').status === 'missing' || cells(d, 'peers').some(c => c[0] === '10.77.0.1' && /vào 22/.test(c[2])),
  net: d => cells(d, 'states').some(c => c[2] === 'ESTAB'),
};

// What gets trusted here is of no use to the person who runs this.
const HOME = `${OUT}/matrix`, env = { ...process.env, HOME, XDG_DATA_HOME: `${HOME}/data` };
rmSync(HOME, { recursive: true, force: true }); mkdirSync(`${HOME}/.ssh`, { recursive: true });
const run = (args, ms = 60000) => new Promise(done => {
  const t = Date.now();
  execFile(XRAY, args, { env, maxBuffer: 64e6, timeout: ms }, (e, out, err) => done({ ok: !e, out, err, ms: Date.now() - t }));
});
const sh = (name, cmd) => execFileSync('docker', ['exec', `xe-${name}`, 'sh', '-c', cmd], { encoding: 'utf8' });
const sleep = ms => new Promise(r => setTimeout(r, ms));
let bad = 0;

async function one(name) {
  const ip = IPS[name], on = user => [`${user}@${ip}`, '-i', `${OUT}/key`, '--accept-new'];
  const say = [], check = (ok, what) => { if (!ok) { bad++; say.push(`  SAI  ${what}`); } };
  const bare = ['alpine', 'openrc'].includes(name), row = { name };
  // What a visit may leave behind: only the login records that sshd itself keeps.
  sh(name, 'touch /tmp/mark; sleep 1');
  // The greeting is written by the server's own PAM whenever anybody signs in.
  const files = () => sh(name, "find / -xdev \\( -path /proc -o -path /sys \\) -prune -o -newer /tmp/mark -type f -print 2>/dev/null; find /tmp /run /dev/shm -xdev -newer /tmp/mark -type f 2>/dev/null").split('\n').filter(f => f && !/^\/(run\/xsshd.log|run\/utmp|var\/run\/utmp|var\/log\/|tmp\/mark|run\/systemd|run\/log|run\/dbus|run\/motd|home\/\w+\/\.cache\/motd|srv\/app)/.test(f));

  const root = await run(['scan', ...on('root')]), ops = await run(['scan', ...on('ops')]);
  check(root.ok && ops.ok, `quét được: ${root.err}${ops.err}`);
  if (!root.ok || !ops.ok) return { row, say };
  const s = JSON.parse(root.out), o = JSON.parse(ops.out), node = (x, id) => x.nodes.find(n => n.id === id), owner = (x, port) => x.edges.filter(e => e.from === port && e.kind === 'listens').map(e => e.to).join();
  row.os = s.host.os; row.ms = root.ms; row.kb = Math.round(Buffer.byteLength(root.out) / 1024);
  row.root = Object.entries(s.groups).filter(([, v]) => v !== 'ok').map(x => x.join(' ')).join(', ') || 'đủ';
  row.ops = Object.entries(o.groups).filter(([, v]) => v !== 'ok').map(x => x.join(' ')).join(', ') || 'đủ';
  check(!secrets.test(root.out + ops.out), 'bí mật lọt ra trong kết quả quét');
  check(s.host.hostname === `e2e-${name}` && s.host.os && s.host.cores > 0 && s.host.mem_total_kb > 0 && s.host.mem_available_kb > 0 && s.host.addresses.includes(ip), 'thông tin máy');
  check(s.host.boxed && !s.nodes.some(n => n.kind === 'container'), 'máy chủ là container thì không được tự vẽ mình thành container');
  for (const p of ['port:tcp:public:8080', 'port:tcp:public:6379', 'port:tcp:public:22']) check(node(s, p) && node(o, p), `thiếu ${p}`);
  check(node(s, 'mnt:/')?.load > 0, 'phân vùng /');
  check(s.marks.users.ops && s.marks.files['/etc/passwd']?.sum && s.marks.files['/etc/shadow']?.mode, 'dấu vân tay');
  check(o.marks.files['/etc/passwd']?.sum && !o.marks.files['/etc/shadow']?.sum, 'user thường không được có dấu của shadow');
  if (name !== 'alpine') check(node(s, 'svc:backup.service')?.detail.state === 'failed' && /active|running/.test(node(s, 'svc:shop-api.service')?.detail.state), 'service đang chạy và service lỗi');
  if (bare) check(owner(s, 'port:tcp:public:8080').startsWith('proc:'), 'chủ của port 8080 khi không có ss');
  else {
    check(owner(s, 'port:tcp:public:8080') === 'svc:shop-api.service', `chủ của port 8080: ${owner(s, 'port:tcp:public:8080')}`);
    check(owner(o, 'port:tcp:public:8080') === 'svc:shop-api.service', `user thường: chủ của port 8080: ${owner(o, 'port:tcp:public:8080')}`);
    check(s.edges.some(e => e.from === 'svc:shop-api.service' && e.to === 'port:tcp:local:9000' && e.kind === 'calls'), 'đường gọi nội bộ');
    check(o.groups.logs === 'partial' || o.groups.logs === 'denied' && o.reasons.logs, `user thường: log phải báo thiếu quyền, nhận được ${o.groups.logs}`);
  }
  check(o.groups.network === 'partial', `user thường: mạng phải là thiếu quyền, nhận được ${o.groups.network}`);

  const locked = await run(['scan', ...on('locked')]), noisy = await run(['scan', ...on('noisy')]);
  check(!locked.ok && /không được phép chạy lệnh/.test(locked.err), `tài khoản bị khóa shell: ${locked.err.slice(-200)}`);
  check(noisy.ok && JSON.parse(noisy.out).host.hostname === `e2e-${name}`, 'shell hay nói nhiều');

  const places = [];
  for (const user of ['root', 'ops']) for (const p of PLACES) {
    const r = await run(['look', on(user)[0], p, ...on(user).slice(1)]);
    if (!r.ok) { check(false, `${user} ${p}: ${r.err.slice(-160)}`); continue; }
    const d = JSON.parse(r.out);
    check(!secrets.test(r.out), `${user} ${p}: bí mật lọt ra`);
    for (const x of d.parts) if (x.status === 'failed') places.push(`${user} ${p} ${x.id}`);
    if (!d.found && !(name === 'alpine' && p.startsWith('svc:'))) places.push(`${user} ${p} không thấy`);
    check(!SEEN[p] || SEEN[p](d, user), `${user} ${p}: ${JSON.stringify([d.facts.map(f => `${f.label}: ${f.value}`), d.parts.map(p => `${p.id} ${p.status}`)])}`);
    // deploy may use sudo by a file of its own, without being in any group.
    const may = p === 'os' && d.parts.find(x => x.id === 'sudoers');
    if (may) check(user === 'root' ? may.status === 'ok' && may.table.rows.some(r => r.cells[0] === 'deploy' && r.cells[1] === 'mọi lệnh' && r.cells[3] === '/etc/sudoers.d/deploy') : may.status !== 'ok', `${user}: ai được dùng sudo: ${may.status} ${JSON.stringify(may.table?.rows.map(r => r.cells))}`);
  }
  row.failed = places.join('; ') || 'không';

  // A call to a machine of this network that is switched off, made right before the scan. It fails after three seconds, when the scan is long over.
  for (const [user, off] of [['root', '10.77.0.250'], ['ops', '10.77.0.251']]) {
    execFileSync('docker', ['exec', '-d', `xe-${name}`, 'sh', '-c', `if command -v bash; then exec bash -c 'exec 3<>/dev/tcp/${off}/5999'; else exec nc ${off} 5999 </dev/null; fi`]);
    const r = await run(['scan', ...on(user)]), n = r.ok && node(JSON.parse(r.out), `peer:${off}`);
    check(n?.detail?.unanswered === '1', `${user}: gọi tới máy đang tắt mà không ai trả lời: ${JSON.stringify(n?.detail) ?? 'không thấy'}`);
  }

  // Cut off half way: the server must fall quiet by itself.
  const cut = spawn(XRAY, ['scan', ...on('root')], { env, stdio: 'ignore' });
  await sleep(450); cut.kill('SIGKILL'); await sleep(4000);
  const left = sh(name, "for p in /proc/[0-9]*; do tr '\\0' ' ' < $p/cmdline 2>/dev/null; echo; done").split('\n').filter(l => /sh -s|nice -n 19/.test(l));
  check(!left.length, `còn tiến trình sau khi ngắt giữa chừng: ${left.join(' | ')}`);
  const f = files();
  check(!f.length, `còn file: ${f.join(' ')}`);
  return { row, say };
}

const todo = NAMES.filter(n => !pick.length || pick.includes(n)), rows = [];
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let n; (n = todo.shift());) {
    let r;
    try { r = await one(n); } catch (e) { bad++; r = { row: { name: n }, say: [`  SAI  ${e.message}`] }; }
    rows.push(r.row);
    console.log(`${n}: ${r.say.length ? `\n${r.say.join('\n')}` : 'đạt'}`);
  }
}));
// Speed is measured on its own: one scan at a time, the middle one of three.
for (const r of rows.filter(r => r.os)) {
  const t = [];
  for (let i = 0; i < 3; i++) t.push((await run(['scan', `root@${IPS[r.name]}`, '-i', `${OUT}/key`, '--accept-new'])).ms);
  r.ms = t.sort((a, b) => a - b)[1];
}
rows.sort((a, b) => NAMES.indexOf(a.name) - NAMES.indexOf(b.name));
console.log('\n| Distro | Thời gian | Kết quả | root thiếu gì | user thường thiếu gì | Chỗ đọc sâu bị lỗi |\n| --- | --- | --- | --- | --- | --- |');
for (const r of rows) console.log(`| ${r.os} | ${(r.ms / 1000).toFixed(2)} s | ${r.kb} KB | ${r.root} | ${r.ops} | ${r.failed} |`);
console.log(bad ? `\n${bad} chỗ sai` : '\nTất cả đều đạt');
process.exit(bad ? 1 : 0);
