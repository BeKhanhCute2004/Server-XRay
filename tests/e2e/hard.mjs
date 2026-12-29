// Situations that break naive scanners, each made for real inside a test container: a docker daemon that never answers,
// no right to use docker, hidden processes, a crowded server.
//   node hard.mjs      XRAY=path to the binary, OUT=folder used by up.sh, DOCKER_CLI=path to a docker client
import { execFile, execFileSync } from 'node:child_process';
const XRAY = process.env.XRAY ?? 'target/release/xray', OUT = process.env.OUT ?? '/tmp/e2e', BOX = 'xe-ubuntu2404', IP = '10.77.0.11';
const CLI = process.env.DOCKER_CLI ?? execFileSync('sh', ['-c', 'readlink -f "$(command -v docker)"'], { encoding: 'utf8' }).trim();
const sh = cmd => execFileSync('docker', ['exec', BOX, 'sh', '-c', cmd], { encoding: 'utf8' });
const later = cmd => execFileSync('docker', ['exec', '-d', BOX, 'sh', '-c', cmd]);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const run = (...args) => new Promise(done => {
  const t = Date.now();
  execFile(XRAY, [args[0], args[1], ...args.slice(2), '-i', `${OUT}/key`, '--accept-new'], { maxBuffer: 256e6, timeout: 60000 }, (e, out, err) =>
    done({ ok: !e, err, ms: Date.now() - t, kb: Math.round(out.length / 1024), v: e ? null : JSON.parse(out) }));
});
let bad = 0;
const check = (ok, what) => { console.log(`  ${ok ? 'đạt' : 'SAI'}  ${what}`); if (!ok) bad++; };
const quiet = () => sh("for p in /proc/[0-9]*; do tr '\\0' ' ' < $p/cmdline 2>/dev/null; echo; done").split('\n').filter(l => /sh -s|nice -n 19|docker (ps|inspect)/.test(l));

console.log('Docker không trả lời, và user không có quyền dùng Docker');
execFileSync('docker', ['cp', CLI, `${BOX}:/usr/local/bin/docker`]);
later("python3 -c \"import socket,os,time; p='/run/docker.sock'; os.path.exists(p) and os.unlink(p); s=socket.socket(socket.AF_UNIX); s.bind(p); os.chmod(p,0o660); s.listen(64); time.sleep(40)\"");
await sleep(700);
try {
  const root = await run('scan', `root@${IP}`), ops = await run('scan', `ops@${IP}`);
  check(root.ok && root.v.groups.containers === 'timeout', `Docker treo thì nhóm container là "timeout": ${root.v?.groups.containers}, ${root.ms} ms`);
  check(root.ms < 20000 && /chờ lâu hơn/.test(root.err), 'dòng lệnh báo là server chậm, thử thêm một lần và chờ lâu hơn');
  const t = Date.now(), once = execFileSync(XRAY, ['scan', `root@${IP}`, '-i', `${OUT}/key`, '--accept-new', '--raw'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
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

console.log('Máy đông: 1.500 tiến trình, 3.000 kết nối');
later("python3 -c \"import os,time\nfor i in range(1500):\n  if os.fork()==0: time.sleep(45); os._exit(0)\ntime.sleep(45)\"");
later("ulimit -n 20000; python3 -c \"import socket,time\ns=socket.socket(); s.bind(('0.0.0.0',7000)); s.listen(4000); k=[]\nfor i in range(3000):\n  c=socket.create_connection(('127.0.0.1',7000)); k.append(c); k.append(s.accept()[0])\ntime.sleep(40)\"");
await sleep(5000);
{
  const { ok, v, ms, kb, err } = await run('scan', `root@${IP}`);
  check(ok && v.groups.processes === 'ok' && v.groups.network === 'ok', `quét được ${err.slice(-100)}`);
  check(ms < 5000, `${ms} ms, ${kb} KB, ${v?.nodes.length} node, ${v?.host.processes} tiến trình`);
}
console.log(bad ? `\n${bad} chỗ sai` : '\nTất cả đều đạt');
process.exit(bad ? 1 : 0);
