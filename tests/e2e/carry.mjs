// Files from a server and to it, and its ports on this computer: every byte, what stays behind when it breaks off, and how fast it goes.
//   node carry.mjs      needs the containers from up.sh
import { createHash, randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { createServer, connect } from 'node:net';
import { gunzipSync } from 'node:zlib';
import { start, api, check, finish, fails, sh, put, sleep, IPS, OUT } from './lib.mjs';
const BOX = process.env.BOX ?? 'ubuntu2404', key = `${OUT}/key`, D = `${OUT}/downloads`;
rmSync(D, { recursive: true, force: true }); mkdirSync(D, { recursive: true });
const run = await start({ XRAY_DOWNLOADS: D }), call = await api(run), T0 = Date.now();
const stage = t => console.log(`${t} (giây thứ ${Math.round((Date.now() - T0) / 1000)})`);
const into = async (box, user = 'root', more = {}, answers = []) => { const { session: s } = await call.login({ host: IPS[box], user, key, ...more }, answers); await call('scan', { session: s.id }); return s; };
const sum = b => createHash('sha256').update(b).digest('hex'), there = (box, path) => sh(box, `sha256sum < '${path}'`).split(' ')[0];
const local = () => readdirSync(D).sort().join(' '), clear = () => { for (const f of readdirSync(D)) rmSync(`${D}/${f}`); };
const flow = async id => (await call('flows')).moves.find(m => m.id === id);
const over = async (id, ms = 60000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) { const m = await flow(id); if (!['waits', 'runs'].includes(m.step)) return m; } throw new Error('chờ mãi không xong'); };
const take = async (s, path) => over((await call('take', { session: s.id, path })).id);
/** The way the page does it: in pieces, one after the other */
const send = async (s, path, data, more = {}, each = async () => {}) => {
  const i = path.lastIndexOf('/'), r = await call('send_open', { session: s.id, dir: path.slice(0, i) || '/', name: path.slice(i + 1), size: data.length, ...more });
  if (r.there) return r;
  let at = 0, last;
  do { const part = data.subarray(at, at + 1048576); await each(at, r.id); last = await call('send_data', { id: r.id, at, data: part.toString('base64') }); at += part.length; } while (at < data.length);
  return last;
};
const says = async work => { try { return { ok: true, ...(await work) }; } catch (e) { return { ok: false, code: e.code, text: e.message }; } };
/** What an archive holds, without unpacking it here */
const names = file => execFileSync('tar', ['-tzf', `${D}/${file}`], { encoding: 'utf8' }).trim().split('\n').sort();

try {
  let u = await into(BOX), m, r;
  stage('Tải về');
  sh(BOX, `rm -rf /srv/kho /srv/web /srv/lan /srv/chung; mkdir -p '/srv/kho/sâu' && head -c 30000000 /dev/urandom > /srv/kho/lon.bin && touch -d '2024-02-03 04:05:06 UTC' /srv/kho/lon.bin && : > /srv/kho/rong && printf 'một\\n' > "/srv/kho/sâu/it's \\"lạ\\": ? .txt" && ln -sfn /srv/kho '/srv/kho/sâu/vong'`);
  sh(BOX, 'touch /tmp/moc'); const news = () => sh(BOX, `find / /tmp -xdev -newer /tmp/moc -type f ! -path '/proc/*' ! -path '/sys/*' ! -path '/var/log/*' ! -path /tmp/thu.log ! -path /tmp/moc`).trim();
  m = await take(u, '/srv/kho/lon.bin');
  check(m.step === 'done' && m.file === 'lon.bin' && m.size === 3e7 && sum(readFileSync(`${D}/lon.bin`)) === there(BOX, '/srv/kho/lon.bin'), `30 MB giống từng byte, ${m.ms} ms ${m.text}`);
  check(statSync(`${D}/lon.bin`).mtime.toISOString() === '2024-02-03T04:05:06.000Z', 'giữ ngày giờ sửa của file');
  m = await take(u, '/srv/kho/rong'); check(m.step === 'done' && statSync(`${D}/rong`).size === 0, 'file rỗng');
  m = await take(u, `/srv/kho/sâu/it's "lạ": ? .txt`); check(m.file === `it's _lạ__ _ .txt` && readFileSync(`${D}/${m.file}`, 'utf8') === 'một\n', `tên lạ thành tên Windows dùng được: ${m.file}`);
  m = await take(u, '/srv/kho/lon.bin'); check(m.file === 'lon (1).bin', `trùng tên thì thêm số: ${m.file}`);
  m = await take(u, '/proc/cpuinfo'); check(m.step === 'done' && readFileSync(`${D}/cpuinfo`, 'utf8').includes('processor') && m.size === null, `file của kernel, không biết trước dung lượng: ${m.done} byte`);
  clear(); m = await take(u, '/srv/kho'); check(m.step === 'done' && m.file === 'kho.tar.gz' && !m.text, `cả thư mục thành ${m.file}, ${(m.done / 1e6).toFixed(1)} MB, ${m.ms} ms ${m.text}`);
  check(names('kho.tar.gz').length === 6, `trong đó có đủ: ${names('kho.tar.gz').join(' | ')}`);
  sh(BOX, 'rm -f /tmp/thu.log; (i=0; while [ $i -lt 4000 ]; do i=$((i+1)); echo "dong $i cua mot log dang ghi" >> /tmp/thu.log; done) >/dev/null 2>&1 &');
  m = await take(u, '/tmp/thu.log'); check(m.step === 'done' && readFileSync(`${D}/thu.log`).length === m.done, `log đang ghi: ${m.done} byte ${m.text}`);
  for (const [path, want] of [['/khong/co', /Không thấy/], ['/dev/zero', /không phải file thường/], ['/', /quá rộng/]]) { r = await says(take(u, path)); check(want.test(r.text), `${path}: ${r.text}`); }
  check(!news(), `tải về không để lại gì trên server ${news()}`);
  const op = await into(BOX, 'ops', { key: undefined }, ['Mat-khau-ops-1']).catch(e => { console.log(`       ${e.message}`); return null; });
  if (op) {
    m = await take(op, '/etc/shadow'); check(m.step === 'failed' && /không có quyền/.test(m.text), `user thường tải /etc/shadow: ${m.text}`);
    sh(BOX, 'mkdir -p /srv/lan; echo a > /srv/lan/a; echo b > /srv/lan/kin; chmod 600 /srv/lan/kin; chmod 755 /srv/lan');
    m = await take(op, '/srv/lan'); check(m.step === 'done' && /thiếu/.test(m.text) && names('lan.tar.gz').join() === 'lan/,lan/a', `thư mục có file kín: ${m.text}`);
  }

  stage('Dừng giữa chừng');
  clear(); sh(BOX, 'truncate -s 3G /srv/kho/khong.bin');
  let { id } = await call('take', { session: u.id, path: '/srv/kho/khong.bin' }), two = (await call('take', { session: u.id, path: '/srv/kho/rong' })).id;
  await sleep(700); m = await flow(id); check(m.step === 'runs' && m.done > 1e6 && (await flow(two)).step === 'waits', `đang tải ${(m.done / 1e6).toFixed(0)} MB, cái sau chờ tới lượt`);
  const speed = m.done / m.ms / 1000, t1 = Date.now(); await call('look', { session: u.id, id: 'os' }); console.log(`       ${speed.toFixed(0)} MB mỗi giây; xem một màn trong lúc đó: ${Date.now() - t1} ms`);
  await call('move_stop', { id }); m = await over(id); const n = await over(two);
  check(m.step === 'stopped' && n.step === 'done' && local() === 'rong', `dừng: ${m.text} Trong thư mục chỉ còn: ${local()}`);
  await sleep(600); check(!sh(BOX, 'ps -eo args | grep "[k]hong.bin" || true'), 'trên server không còn tiến trình nào của nó');
  const v = await into(BOX); ({ id } = await call('take', { session: v.id, path: '/srv/kho/khong.bin' })); await sleep(300); await call('disconnect', { session: v.id }); m = await over(id); check(m.step === 'stopped' && local() === 'rong', `ngắt kết nối thì dừng theo: ${m.text}`);
  sh(BOX, 'rm -f /srv/kho/khong.bin'); check((await call('move_clear', {})).moves.length === 0, 'dọn danh sách');

  stage('Tải lên');
  const big = randomBytes(30e6), small = Buffer.from('một\nhai\n');
  r = await says(send(u, '/srv/kho/len.bin', small)); check(r.code === 'read_only' && !sh(BOX, 'ls /srv/kho').includes('len.bin'), `đang Chỉ xem: ${r.text}`);
  u = (await call('operate', { session: u.id, on: true })).session;
  let t0 = Date.now(); r = await says(send(u, '/srv/kho/len.bin', big)); check(r.ok && there(BOX, '/srv/kho/len.bin') === sum(big), `30 MB giống từng byte, ${((big.length / 1e3) / (Date.now() - t0)).toFixed(0)} MB mỗi giây. ${r.text}`);
  check(sh(BOX, 'stat -c "%a %U:%G" /srv/kho/len.bin').trim() === '644 root:root', `quyền của file mới: ${r.text}`);
  r = await says(send(u, '/srv/kho/rỗng "2".txt', Buffer.alloc(0))); check(r.ok && sh(BOX, `stat -c %s '/srv/kho/rỗng "2".txt'`).trim() === '0', `file rỗng, tên có dấu: ${r.text}`);
  sh(BOX, 'chown 33:33 /srv/kho/len.bin; chmod 640 /srv/kho/len.bin');
  r = await send(u, '/srv/kho/len.bin', small); check(r.there?.size === 3e7 && there(BOX, '/srv/kho/len.bin') === sum(big), 'đã có file cùng tên thì hỏi, chưa đụng gì');
  r = await says(send(u, '/srv/kho/len.bin', small, { over: true })); check(r.ok && there(BOX, '/srv/kho/len.bin') === sum(small) && sh(BOX, 'stat -c "%a %u:%g" /srv/kho/len.bin').trim() === '640 33:33', `thay file cũ, quyền và chủ như cũ: ${r.text}`);
  for (const [path, want] of [['/khong/co/a', /Không thấy/], ['/proc/a', /không đưa file vào chỗ này/], ['/srv/kho', /thư mục cùng tên/], ['/srv/kho/..', /không dùng được/]]) { r = await says(send(u, path, small)); check(!r.ok && want.test(r.text), `${path}: ${r.text}`); }
  if (op) {
    await call('operate', { session: op.id, on: true });
    r = await says(send(op, '/etc/a.conf', small)); check(!r.ok && /không có quyền/.test(r.text), `user thường ghi vào /etc: ${r.text}`);
    // May write into the file but not into its folder's owner's place: the file stays the same one.
    sh(BOX, 'mkdir -p /srv/chung; chmod 777 /srv/chung; echo cu > /srv/chung/x; chown root:ops /srv/chung/x; chmod 664 /srv/chung/x'); const inode = sh(BOX, 'stat -c %i /srv/chung/x');
    r = await says(send(op, '/srv/chung/x', small, { over: true })); check(r.ok && there(BOX, '/srv/chung/x') === sum(small) && sh(BOX, 'stat -c "%a %U:%G" /srv/chung/x').trim() === '664 root:ops' && sh(BOX, 'stat -c %i /srv/chung/x') === inode && sh(BOX, 'ls -A /srv/chung').trim() === 'x', `file của người khác mà ghi được: chủ vẫn là root. ${r.text}`);
  }

  stage('Hỏng giữa chừng khi tải lên');
  // What is left of the file must never reach the shell that ran the script.
  const evil = Buffer.concat([Buffer.alloc(2e6, 'x'), Buffer.from('\ntouch /tmp/HONG\nid > /tmp/HONG2\n'.repeat(2000)), Buffer.alloc(9e6, '\ntouch /tmp/HONG\n')]);
  sh(BOX, 'mkdir -p /mnt/nho && mountpoint -q /mnt/nho || mount -t tmpfs -o size=16m tmpfs /mnt/nho; echo cu > /mnt/nho/cu');
  r = await says(send(u, '/mnt/nho/lon', randomBytes(20e6))); check(!r.ok && /không đủ chỗ/.test(r.text), `ổ không đủ chỗ thì nói trước: ${r.text}`);
  r = await says(send(u, '/mnt/nho/cu', evil, { over: true }, async at => { if (!at) sh(BOX, 'head -c 14000000 /dev/zero > /mnt/nho/day'); }));
  check(!r.ok && /chỉ ghi được/.test(r.text) && sh(BOX, 'cat /mnt/nho/cu') === 'cu\n', `ổ đầy giữa chừng: ${r.text}`);
  await sleep(500); check(sh(BOX, 'ls -A /mnt/nho').trim().split('\n').join(' ') === 'cu day' && !sh(BOX, 'ls /tmp').includes('HONG'), 'không còn file dở, và phần thừa không bị shell chạy như lệnh');
  sh(BOX, 'umount /mnt/nho');
  let stop; r = await says(send(u, '/srv/kho/len.bin', big, { over: true }, async (at, id) => { if (at === 5 * 1048576) { stop = id; await call('move_stop', { id }); } }));
  await sleep(500); check(!r.ok && r.code === 'cancelled' && there(BOX, '/srv/kho/len.bin') === sum(small) && !sh(BOX, 'ls -A /srv/kho').includes('.xray'), `bấm dừng: ${r.text} File cũ vẫn nguyên`);
  r = await says(send(u, '/srv/kho/len.bin', big, { over: true }, async at => { if (at === 5 * 1048576) await call('operate', { session: u.id, on: false }); }));
  await sleep(500); check(!r.ok && there(BOX, '/srv/kho/len.bin') === sum(small) && !sh(BOX, 'ls -A /srv/kho').includes('.xray'), `về Chỉ xem giữa chừng cũng dừng: ${r.text}`);
  await call('operate', { session: u.id, on: true });
  let mid; r = await says(send(u, '/srv/kho/len.bin', big, { over: true }, async at => { if (at === 5 * 1048576) mid = await take(u, '/srv/kho/rong'); }));
  check(mid?.step === 'done' && r.ok && there(BOX, '/srv/kho/len.bin') === sum(big), 'đang tải lên dở vẫn tải về được file khác, không phải chờ nhau');

  stage('Qua sudo, và server chỉ có BusyBox');
  const d = await into(BOX, 'deploy', { sudo: true }, ['Mat-khau-deploy-1']).catch(async () => into(BOX, 'deploy', { key: undefined, sudo: true }, ['Mat-khau-deploy-1', 'Mat-khau-deploy-1']));
  if (check(d.root, `deploy lên quyền root bằng sudo: ${d.root}`)) {
    m = await take(d, '/etc/shadow'); check(m.step === 'done' && sum(readFileSync(`${D}/shadow`)) === there(BOX, '/etc/shadow'), 'tải file chỉ root đọc được');
    await call('operate', { session: d.id, on: true }); r = await says(send(d, '/etc/tu-sudo.conf', big.subarray(0, 3e6))); check(r.ok && there(BOX, '/etc/tu-sudo.conf') === sum(big.subarray(0, 3e6)), `ghi vào /etc: ${r.text}`); sh(BOX, 'rm -f /etc/tu-sudo.conf');
  }
  for (const box of (process.env.MORE ?? 'alpine debian11 rockylinux9').split(' ').filter(b => { try { return sh(b, 'echo co').trim() === 'co'; } catch { return false; } })) {
    const s = await into(box); clear(); sh(box, `mkdir -p /srv/kho; head -c 5000000 /dev/urandom > /srv/kho/a; echo x > '/srv/kho/b c'; rm -f /srv/kho/len`);
    m = await take(s, '/srv/kho/a'); const g = await take(s, '/srv/kho'); check(sum(readFileSync(`${D}/a`)) === there(box, '/srv/kho/a') && g.step === 'done' && names(g.file).length === 3, `${box}: tải file và thư mục, ${m.ms} và ${g.ms} ms ${g.text}`);
    await call('operate', { session: s.id, on: true }); r = await says(send(s, '/srv/kho/len', big.subarray(0, 7e6))); check(r.ok && there(box, '/srv/kho/len') === sum(big.subarray(0, 7e6)), `${box}: tải lên 7 MB. ${r.text}`); await call('disconnect', { session: s.id });
  }

  stage('Chuyển tiếp port');
  sh(BOX, `mkdir -p /srv/web; echo chao > /srv/web/index.html; cp /srv/kho/lon.bin /srv/web/`); sh(BOX, `pkill -f '[h]ttp.server 812' || true`); sh(BOX, `cd /srv/web; nohup python3 -m http.server 8123 --bind 127.0.0.1 >/dev/null 2>&1 &`); await sleep(700);
  await call('operate', { session: u.id, on: false });
  let p = await call('door_open', { session: u.id, host: '127.0.0.1', port: 8123 }); const at = `http://127.0.0.1:${p.local}`;
  check(p.local === 8123 && await (await fetch(at)).text() === 'chao\n', `web chỉ nghe 127.0.0.1 trong server, giờ mở được ở ${at}, đang Chỉ xem vẫn được`);
  t0 = Date.now(); const got = Buffer.from(await (await fetch(`${at}/lon.bin`)).arrayBuffer()); check(sum(got) === there(BOX, '/srv/web/lon.bin'), `30 MB qua đó giống từng byte, ${(got.length / 1e3 / (Date.now() - t0)).toFixed(0)} MB mỗi giây`);
  const many = await Promise.all(Array.from({ length: 30 }, () => fetch(at, { headers: { connection: 'close' } }).then(r => r.text()))); check(many.every(x => x === 'chao\n'), '30 lượt nối cùng lúc');
  check((await call('door_open', { session: u.id, host: '127.0.0.1', port: 8123 })).id === p.id, 'mở lần nữa thì dùng lại cái đang có');
  const mine = createServer().listen(18080, '127.0.0.1'); await sleep(50);
  r = await says(call('door_open', { session: u.id, host: 'localhost', port: 8123, local: 18080 })); check(!r.ok && /chương trình khác dùng/.test(r.text), `port trên máy mình đang bận: ${r.text}`); mine.close();
  const far = await call('door_open', { session: u.id, host: IPS.debian12, port: 22 }), hello = await new Promise((ok, no) => { const c = connect(far.local, '127.0.0.1'); c.once('data', b => { ok(String(b)); c.destroy(); }); c.on('error', no); });
  check(far.local === 8022 && /^SSH-2.0/.test(hello), `sang máy khác qua server này, ở port ${far.local}: ${hello.trim()}`);
  r = await says(call('door_open', { session: u.id, host: '127.0.0.1', port: 9 })); check(!r.ok && /không có gì trả lời/.test(r.text), `port không ai nghe: ${r.text}`);
  r = await says(call('door_open', { session: u.id, host: 'a b;c', port: 80 })); check(r.code === 'bad_request', 'địa chỉ lạ bị từ chối');
  if (sh(BOX, '[ -s /proc/net/if_inet6 ] && echo co || true')) {
    sh(BOX, `cd /srv/web; nohup python3 -m http.server 8124 --bind ::1 >/dev/null 2>&1 &`); await sleep(700);
    const six = await call('door_open', { session: u.id, host: '127.0.0.1', port: 8124 }); check(six.host === '::1' && await (await fetch(`http://127.0.0.1:${six.local}`)).text() === 'chao\n', 'chỉ nghe ở ::1 thì tự tìm ra'); await call('door_close', { id: six.id }); await sleep(100);
  } else console.log('       máy test này không có IPv6 nên bỏ qua phần chỉ nghe ở ::1');
  const f = (await call('flows')).doors; check(f.length === 2 && f[0].used >= 32 && !f[0].open, `danh sách: ${f.map(x => `${x.host}:${x.port} ở ${x.local}, ${x.used} lượt`).join('; ')}`);
  await call('door_close', { id: p.id }); await sleep(200); check(!(await call('flows')).doors.some(x => x.id === p.id) && await fetch(at).then(() => false, () => true), 'đóng rồi thì không nối được nữa');
  sh(BOX, `pkill -f 'xsshd/[c]onfig3' || true`); sh(BOX, `sed 's/^Port .*/Port 2244/; /PidFile/d; /AllowTcp/d' /etc/xsshd/config > /etc/xsshd/config3; echo 'AllowTcpForwarding no' >> /etc/xsshd/config3; /xsshd/sshd -r -f /etc/xsshd/config3 -E /run/xsshd3.log`);
  const no = await into(BOX, 'root', { port: 2244 }); r = await says(call('door_open', { session: no.id, host: '127.0.0.1', port: 8123 })); check(!r.ok && /không cho chuyển tiếp port/.test(r.text), `sshd cấm: ${r.text}`);
  await call('disconnect', { session: u.id }); await sleep(300); check((await call('flows')).doors.length === 0, 'ngắt kết nối thì port đóng theo');
  const j = (await call('journal', {})).map(x => `${x.ok ? 'xong' : 'hỏng'} ${x.what}: ${x.result}`); check(j.some(x => /^xong Tải về máy \/srv\/kho\/lon.bin: 28.6 MB/.test(x)) && j.some(x => /^xong Tải lên server/.test(x)) && j.some(x => /^xong Mở port/.test(x)) && !j.some(x => /Chưa biết kết quả/.test(x)), `nhật ký có ${j.length} dòng: ${j.filter(x => /Tải lên/.test(x)).slice(0, 3).join(' | ')}`);
  sh(BOX, `pkill -f '[h]ttp.server 812'; pkill -f 'xsshd/[c]onfig3'; true`); sh(BOX, `rm -rf /srv/kho /srv/web /srv/lan /srv/chung /etc/xsshd/config3 /tmp/thu.log /tmp/moc; true`);
} catch (e) { check(false, e.stack); } finally { await run.stop(); }
finish();
