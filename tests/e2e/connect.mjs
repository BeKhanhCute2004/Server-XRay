// Every way in, against real sshd: passwords, keys, both, sudo, agent, bastion, ssh config, dropped lines.
//   node connect.mjs      needs the containers from up.sh
import { execFileSync } from 'node:child_process';
import { writeFileSync, statSync } from 'node:fs';
import { start, api, check, finish, fails, here, sh, sleep, IPS, OUT, WINE } from './lib.mjs';
const key = `${OUT}/key`, D = IPS.debian12, A = IPS.alpine, secrets = /Bi-mat|Mat-khau/;

const agent = execFileSync('ssh-agent', ['-s'], { encoding: 'utf8' }), sock = agent.match(/SSH_AUTH_SOCK=([^;]+)/)[1], pid = +agent.match(/PID=(\d+)/)[1];
const conf = `${OUT}/ssh_config`;
writeFileSync(conf, `Host trong\n  HostName ${A}\n  User ops\n  ProxyJump cua\nHost cua\n  HostName ${D}\n  User root\nHost ong\n  HostName ${A}\n  User ops\n  ProxyCommand nc %h %p\nHost *\n  IdentityFile ${key}\n`);
const run = await start({ XRAY_SSH_CONFIG: conf });
try {
  console.log('Cổng vào của trang');
  const post = (path, headers) => fetch(run.base + path, { method: 'POST', headers }).then(r => r.status);
  check(await post('/api/hello', {}) === 401 && await post('/api/hello', { 'x-xray-key': 'x' }) === 401, 'không có khóa thì không vào được');
  check(await post('/api/enter', { 'x-xray-ticket': 'sai' }) === 401, 'vé sai bị từ chối');
  const call = await api(run);
  check(await post('/api/enter', { 'x-xray-ticket': run.ticket }) === 401, 'vé chỉ dùng được một lần');
  const evil = execFileSync('curl', ['-s', '--noproxy', '127.0.0.1', '-o', '/dev/null', '-w', '%{http_code}', '-X', 'POST', '-H', 'Host: evil.example', '-H', `x-xray-key: ${call.key}`, `${run.base}/api/hello`], { encoding: 'utf8' });
  check(evil === '403', 'tên miền lạ trỏ về máy này bị chặn');
  const hello = await call('hello');
  check(hello.hosts.map(h => h.name).join() === 'trong,cua,ong' && hello.store && !hello.store_trouble, `đọc được ssh config: ${hello.hosts.map(h => h.name)}`);
  check(statSync(here(hello.store)).size > 0 && (WINE || (statSync(hello.store).mode & 0o777) === 0o600), 'file dữ liệu chỉ chủ máy đọc được');

  console.log('Mật khẩu');
  // A key nobody knows here, or the one from the ssh config would be tried.
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', `${run.home}/khong-ai-biet`]); const none = { key: `${run.home}/khong-ai-biet` };
  let r = await call.login({ host: D, user: 'ops', ...none }, ['sai', 'Mat-khau-ops-1']);
  check(r.kinds === 'host_key,password,password' && r.asked[2].again, `hỏi ${r.kinds}`);
  const ops = r.session;
  let s = await call('scan', { session: ops.id });
  check(s.snapshot.host.hostname === 'e2e-debian12' && s.id > 0, 'quét được');
  const d = await call('look', { session: ops.id, id: 'svc:shop-api.service' });
  check(d.found && !secrets.test(JSON.stringify(d)), 'bấm vào service được, không lộ bí mật');
  check(await fails(call.login({ host: D, user: 'ops', ...none }, ['a', 'b', 'c', 'd']), 'refused'), 'sai ba lần thì dừng, báo rõ');
  check(await fails(call.login({ host: D, user: 'ops', ...none }, []), undefined), 'bỏ dở giữa lúc hỏi');
  check(await fails(call('answer', { ticket: 'x', values: [] }), 'gone'), 'câu trả lời cho lần đăng nhập đã hủy bị từ chối');

  console.log('Khóa, khóa kèm mật khẩu, ssh-agent');
  r = await call.login({ host: D, user: 'root', key });
  check(r.kinds === '' && r.session.root, 'khóa: không hỏi gì');
  r = await call.login({ host: D, port: 2222, user: 'ops', key }, ['Mat-khau-ops-1']);
  check(r.kinds === 'host_key,password', `khóa rồi mật khẩu: ${r.kinds}`);
  const all = await Promise.all([call('scan', { session: r.session.id }), ...['os', 'net', 'mem', 'dir:/etc'].map(id => call('look', { session: r.session.id, id }))]);
  check(all.every(x => x), 'server chỉ cho một phiên cùng lúc vẫn trả lời đủ năm câu hỏi cùng lúc');

  console.log('sudo');
  r = await call.login({ host: D, user: 'deploy', key, sudo: true }, ['sai', 'Mat-khau-deploy-1']);
  check(r.kinds === 'sudo,sudo' && r.session.root && !r.sudo_trouble, `hỏi mật khẩu sudo: ${r.kinds}`);
  s = await call('scan', { session: r.session.id });
  check(s.snapshot.groups.logs === 'ok' && s.snapshot.groups.network === 'ok' && s.snapshot.marks.files['/etc/shadow'].sum, 'đọc được như root');
  check(/no/.test(sh('debian12', 'su deploy -s /bin/sh -c "sudo -n true" 2>/dev/null && echo yes || echo no')), 'server không nhớ mật khẩu sudo sau đó');
  check((await call('lower', { session: r.session.id })).session.root === false, 'bỏ quyền root được');
  r = await call.login({ host: D, user: 'ops', key, sudo: true }, ['Mat-khau-ops-1']);
  check(!r.session.root && /không được dùng sudo/.test(r.sudo_trouble), `không có quyền sudo vẫn vào được: ${r.sudo_trouble}`);

  console.log('Ubuntu 26.04: sudo viết lại, sshd ghi log bằng tên khác, không còn lệnh last');
  if (!sh('ubuntu2604', 'command -v sshd || true').trim()) console.log('  bỏ qua, vì lúc dựng server không tải được sshd của Ubuntu 26.04');
  else {
    const N = { host: IPS.ubuntu2604, port: 2200, key };
    r = await call.login({ ...N, user: 'deploy', sudo: true }, ['sai', 'Mat-khau-deploy-1']);
    check(r.kinds === 'host_key,sudo,sudo' && r.session.root && !r.sudo_trouble, `sudo: hỏi ${r.kinds}`);
    s = await call('scan', { session: r.session.id });
    const on = s.snapshot.edges.filter(e => e.from === 'port:tcp:public:2200' && e.kind === 'listens').map(e => e.to).join();
    check(s.snapshot.groups.logs === 'ok' && on === 'svc:ssh.service', `đọc được như root, port 2200 là của ${on}`);
    try { execFileSync('ssh', ['-p', '2200', '-i', '/khong/co', '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', `ai-do@${N.host}`, 'true'], { stdio: 'ignore' }); } catch { /* as it should */ }
    const os = await call('look', { session: r.session.id, id: 'os' }), of = (d, id) => d.parts.find(p => p.id === id), first = of(os, 'logins').table.rows[0].cells;
    check(first.slice(1).join() === '10.77.0.1,khóa SSH,đang ở trong máy' && os.facts.some(f => f.label === 'Đang có người' && f.value.includes('deploy')), `ai đang ở trong máy: ${first}`);
    check(of(os, 'failed').table.rows.some(x => x.cells[2].includes('ai-do')) && of(os, 'sudo').table.rows.some(x => x.cells[1] === 'deploy'), 'ai đăng nhập hụt, ai gõ sudo');
    const peer = await call('look', { session: r.session.id, id: 'peer:10.77.0.1' });
    check(of(peer, 'logins').table.rows.length > 0 && /Accepted publickey/.test(of(peer, 'ssh').text.body), 'bấm vào máy khách thì thấy các lần nó đăng nhập');
    r = await call.login({ ...N, user: 'ops', sudo: true });
    check(r.kinds === '' && !r.session.root && /không được dùng sudo/.test(r.sudo_trouble), `không có quyền sudo thì nói ngay, không hỏi mật khẩu: ${r.sudo_trouble}`);
    check(of(await call('look', { session: r.session.id, id: 'os' }), 'logins').status === 'denied', 'user thường không đọc được log thì ghi là không có quyền, không ghi là không có ai');
    // The sshd of the other servers writes to a file of its own, so their journal has not even seen this visit.
    r = await call.login({ host: IPS.debian13, user: 'root', key }, []);
    const mute = await call('look', { session: r.session.id, id: 'os' });
    check(['logins', 'failed'].every(id => of(mute, id).status === 'partial' && mute.notes.some(n => n.part === id && /kể cả lần của app/.test(n.text))), 'log không ghi cả lần app vừa vào thì nói là không dựa vào đó được');
  }

  console.log('Máy trung gian và ssh config');
  r = await call.login({ to: 'trong' });
  check(r.session.via.join() === 'cua' && (await call('scan', { session: r.session.id })).snapshot.host.hostname === 'e2e-alpine', `ProxyJump qua ${r.session.via}`);
  if (!WINE) {
    r = await call.login({ to: 'ong' });
    check((await call('scan', { session: r.session.id })).snapshot.host.hostname === 'e2e-alpine', 'ProxyCommand');
  }
  r = await call.login({ host: A, user: 'ops', key, jump: `root@${D}` });
  check(r.session.target === `${A} qua ${D}`, `gõ máy trung gian bằng tay: ${r.session.target}`);
  check(await fails(call.login({ host: '10.77.0.99', user: 'ops', key, jump: `root@${D}` }), 'network'), 'máy phía sau không tới được: báo rõ');

  console.log('Đứt kết nối');
  const lines = "ps -u ops -o pid=,args= | awk '/ld-linux/ { print $1 }'", n = sh('debian12', lines).split('\n').length - 1;
  sh('debian12', `kill $(${lines})`); await sleep(500);
  const again = await call('look', { session: ops.id, id: 'os' });
  check(n > 0 && again.found, 'sshd giết phiên, lần bấm sau tự nối lại');
  await call('disconnect', { session: ops.id });
  check(await fails(call('look', { session: ops.id, id: 'os' }), 'gone'), 'phiên đã đóng thì từ chối');

  console.log('Hồ sơ và lịch sử');
  const p = await call('profile_save', { name: 'Máy web', host: D, user: 'root', key, production: true, note: 'thử' });
  r = await call.login({ profile: p.id });
  check(r.session.name === 'Máy web' && r.session.production && !r.session.operate, 'mở từ hồ sơ, mặc định chỉ xem');
  await call('scan', { session: r.session.id });
  const h = await call('history', { target: r.session.target }), t = await call('targets');
  check(h.length >= 3 && h[0].root && t.some(x => x.target === `${A} qua ${D}`), `lịch sử ${h.length} lần quét, ${t.length} máy`);
  const kept = await Promise.all(h.map(x => call('snapshot', { id: x.id })));
  check(kept.every(k => k.snapshot.nodes.length > 5) && !secrets.test(JSON.stringify(kept)), 'bản đã lưu đọc lại được, không có bí mật');
  await call('snapshot_label', { id: h[0].id, label: 'trước khi nâng cấp', pinned: true });
  check((await call('history', { target: r.session.target }))[0].label === 'trước khi nâng cấp', 'đặt tên, ghim');
  await call('forget', { target: r.session.target });
  check((await call('history', { target: r.session.target })).length === 0, 'xóa lịch sử một server');
  check(await fails(call('profile_save', { name: 'x', host: 'a b' }), 'bad_request'), 'địa chỉ sai bị từ chối');
} finally { await run.stop(); }

console.log('Khởi động lại');
{
  const env = { SSH_AUTH_SOCK: sock };
  execFileSync('ssh-add', ['-q', key], { env: { ...process.env, SSH_AUTH_SOCK: sock } });
  const run = await start(env), call = await api(run);
  // Windows has an agent of its own, which Wine does not.
  const r = await call.login({ host: D, user: 'root', key: WINE ? key : null });
  check(r.kinds === 'host_key', 'ssh-agent: không cần chỉ khóa');
  await run.stop(); await sleep(800);
  check(!sh('debian12', "ss -Htn state established '( sport = :22 or sport = :2222 )'").trim(), 'tắt chương trình thì server không còn phiên nào');
}
process.kill(pid);
check(!execFileSync('sh', ['-c', `grep -ral Mat-khau ${OUT}/home || true`], { encoding: 'utf8' }).trim(), 'không có mật khẩu nào nằm trên ổ đĩa máy này');
finish();
