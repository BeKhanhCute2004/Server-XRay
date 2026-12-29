// Everything that changes a server: the gate, buttons, files and terminals, against real systemd, OpenRC, BusyBox and Docker.
//   node operate.mjs      needs the containers from up.sh
import { execFileSync } from 'node:child_process';
import { start, api, check, finish, fails, sh, put, sleep, IPS, OUT } from './lib.mjs';
const key = `${OUT}/key`, run = await start(), call = await api(run);
const into = async (box, user = 'root', more = {}, answers = []) => { const { session: s } = await call.login({ host: IPS[box], user, key, ...more }, answers); await call('scan', { session: s.id }); return s; };
const files = box => sh(box, 'find /etc /root /home /srv /opt /mnt /tmp /var/tmp /var/lib /dev/shm /run/user -type f ! -path "/root/.cache/*" ! -path "/var/lib/systemd/*" 2>/dev/null | sort');
/** Presses the button a place offers. */
const press = async (s, id, verb, more = {}) => {
  const d = await call('look', { session: s.id, id }), a = d.acts?.find(a => a.verb === verb);
  if (!a) throw new Error(`${id} không có nút ${verb}: ${d.acts?.map(a => a.verb)}`);
  return { ...(await call('act', { session: s.id, id, verb, command: a.command, guard: a.guard, ...more })), act: a };
};
const verbs = async (s, id) => ((await call('look', { session: s.id, id })).acts ?? []).map(a => a.verb).join(' ');

try {
  console.log('Cổng Chỉ xem / Thao tác');
  let u = await into('ubuntu2404');
  put('ubuntu2404', '/etc/thu.conf', 'a = 1\n');
  const o0 = await call('file_open', { session: u.id, path: '/etc/thu.conf' });
  const before = files('ubuntu2404');
  const change = {
    act: { id: 'svc:shop-api.service', verb: 'stop', command: 'systemctl stop shop-api.service' }, file_save: { path: '/etc/thu.conf', sum: o0.sum, text: 'b' }, file_undo: { path: '/etc/thu.conf' },
    shell_open: { cols: 80, rows: 24 }, shell_send: { id: 'x', text: 'reboot\r' },
  };
  for (const [m, a] of Object.entries(change)) check(await fails(call(m, { session: u.id, ...a }), 'read_only'), `đang Chỉ xem thì ${m} bị chặn ngay trong engine`);
  check(!u.operate && files('ubuntu2404') === before && sh('ubuntu2404', 'cat /etc/thu.conf; systemctl is-active shop-api') === 'a = 1\nactive\n', 'server không có gì đổi');
  const prod = await into('debian12', 'root', { production: true });
  check(await fails(call('operate', { session: prod.id, on: true }), 'need_name') && await fails(call('operate', { session: prod.id, on: true, name: 'web' }), 'need_name'), 'server production đòi gõ đúng tên');
  check((await call('operate', { session: prod.id, on: true, name: 'e2e-debian12' })).session.operate, 'gõ đúng tên thì bật được');
  check(!(await call('operate', { session: prod.id, on: false })).session.operate && await fails(call('shell_open', { session: prod.id, cols: 80, rows: 24 }), 'read_only'), 'tắt là khóa lại liền');
  u = (await call('operate', { session: u.id, on: true })).session;
  check(u.operate, 'server thường bật không cần gõ tên');

  console.log('Service với systemd');
  const svc = 'svc:shop-api.service';
  check(await verbs(u, svc) === 'restart stop enable', `nút theo trạng thái: ${await verbs(u, svc)}`);
  const pid = () => sh('ubuntu2404', 'systemctl show -p MainPID shop-api').trim(), p0 = pid();
  let r = await press(u, svc, 'restart');
  check(r.ok && r.text === 'shop-api đang chạy.' && pid() !== p0, `khởi động lại: ${r.text}`);
  r = await press(u, svc, 'stop');
  check(r.ok && r.act.danger === 1 && sh('ubuntu2404', 'systemctl is-active shop-api || true').trim() === 'inactive', `dừng: ${r.text}`);
  check(await verbs(u, svc) === 'start enable', 'dừng rồi thì chỉ còn nút chạy');
  r = await press(u, svc, 'start'); check(r.ok, `chạy lại: ${r.text}`);
  r = await press(u, svc, 'enable'); check(r.ok && sh('ubuntu2404', 'systemctl is-enabled shop-api').trim() === 'enabled', r.text);
  r = await press(u, svc, 'disable'); check(r.ok && sh('ubuntu2404', 'systemctl is-enabled shop-api || true').trim() === 'disabled', r.text);
  r = await press(u, 'svc:backup.service', 'start');
  check(!r.ok && /khong ghi duoc file backup/.test(r.said), `service hỏng: ${r.text} kèm log`);
  put('ubuntu2404', '/etc/systemd/system/vong.service', '[Service]\nExecStart=/bin/sh -c "sleep 0.2; echo het duong; exit 7"\nRestart=always\nRestartSec=0.5\n');
  sh('ubuntu2404', 'systemctl daemon-reload');
  r = await press(u, 'svc:vong.service', 'start');
  check(!r.ok && /vừa lên đã chết/.test(r.text), `lên rồi chết ngay: ${r.text}`);
  sh('ubuntu2404', 'systemctl stop vong; rm /etc/systemd/system/vong.service; systemctl daemon-reload');
  check(await fails(call('act', { session: u.id, id: svc, verb: 'stop', command: 'systemctl stop shop-api.service; id' }), 'bad_request'), 'lệnh khác với lệnh đã hiện ra bị từ chối');

  console.log('Kiểm tra cấu hình trước khi đụng vào service');
  put('ubuntu2404', '/usr/local/sbin/nginx', '#!/bin/sh\nif grep -q hong /etc/nginx/nginx.conf; then echo "nginx: [emerg] unknown directive \\"hong\\" in /etc/nginx/nginx.conf:2" >&2; exit 1; fi\necho "syntax is ok"\n');
  sh('ubuntu2404', 'chmod 755 /usr/local/sbin/nginx; mkdir -p /etc/nginx; printf "worker 1;\\n" > /etc/nginx/nginx.conf; printf "[Service]\\nExecStart=/bin/sleep infinity\\nExecReload=/bin/true\\n" > /etc/systemd/system/nginx.service; systemctl daemon-reload; systemctl start nginx');
  r = await press(u, 'svc:nginx.service', 'reload'); check(r.ok && r.act.check === 'nginx -t', `cấu hình đúng: ${r.text}`);
  sh('ubuntu2404', 'echo "hong 1;" >> /etc/nginx/nginx.conf'); const n0 = sh('ubuntu2404', 'systemctl show -p MainPID nginx');
  r = await press(u, 'svc:nginx.service', 'restart');
  check(!r.ok && /chưa bị đụng tới/.test(r.text) && /unknown directive/.test(r.said) && sh('ubuntu2404', 'systemctl show -p MainPID nginx') === n0, `cấu hình sai: ${r.text}`);

  console.log('Tiến trình');
  sh('ubuntu2404', 'nohup sleep 7777 >/dev/null 2>&1 & nohup sh -c "trap : TERM; while :; do sleep 1; done" >/dev/null 2>&1 &'); await sleep(300);
  const find = args => sh('ubuntu2404', `ps -eo pid=,args= | grep -F '${args}' | grep -v grep | awk '{print $1}'`).trim().split('\n')[0];
  const victim = find('sleep 7777'), stubborn = find('trap : TERM');
  check(/không còn là tiến trình/.test((await press(u, `pid:${victim}`, 'TERM', { guard: '1' })).text) && find('sleep 7777') === victim, 'số PID đã sang tay người khác thì không gửi gì');
  r = await press(u, `pid:${victim}`, 'TERM'); check(r.ok && !find('sleep 7777'), r.text);
  r = await press(u, `pid:${stubborn}`, 'TERM'); check(!r.ok && /vẫn còn sau 2 giây/.test(r.text), r.text);
  r = await press(u, `pid:${stubborn}`, 'KILL'); check(r.ok, `buộc dừng: ${r.text}`);
  check(await verbs(u, 'pid:1') === '', 'PID 1 không có nút nào');
  const master = await call('look', { session: u.id, id: `pid:${sh('ubuntu2404', "ps -eo pid=,ppid=,args= | awk '$2 == 1 && /ld-linux/ { print $1; exit }'").trim()}` });
  check(master.acts.every(a => a.danger === 2 || a.verb === 'HUP') && /kết nối SSH của bạn/.test(master.acts[0].warn), 'sshd đang giữ phiên này được cảnh báo riêng');

  console.log('OpenRC, sudo bằng mật khẩu, tài khoản không có quyền');
  let a = await into('openrc'); await call('operate', { session: a.id, on: true });
  check(await verbs(a, svc) === 'restart stop disable', `nút theo trạng thái: ${await verbs(a, svc)}`);
  r = await press(a, svc, 'restart'); check(r.ok && r.act.command === 'rc-service shop-api restart', r.text);
  r = await press(a, svc, 'stop'); check(r.ok && !/started/.test(sh('openrc', 'rc-service shop-api status 2>&1 || true')), r.text);
  r = await press(a, svc, 'start'); check(r.ok, r.text);
  const c7 = await into('centos7', 'deploy', { sudo: true }, ['Mat-khau-deploy-1']); await call('operate', { session: c7.id, on: true });
  r = await press(c7, svc, 'restart'); check(r.ok, `CentOS 7 qua sudo: ${r.text}`);
  const ops = await into('debian12', 'ops'); await call('operate', { session: ops.id, on: true });
  r = await call('act', { session: ops.id, id: svc, verb: 'restart', command: 'systemctl restart shop-api.service' });
  check(!r.ok && r.denied, `không có quyền: ${r.text}`);

  console.log('Docker');
  execFileSync('sh', ['-c', `docker rm -f xe-docker xe-toy >/dev/null 2>&1; docker run -d --name xe-toy alpine:3.20 sleep infinity >/dev/null; mkdir -p ${OUT}/dockercli/lib; cp $(which docker) ${OUT}/dockercli/docker.bin; ldd $(which docker) | grep -o '/[^ ]*' | while read -r l; do cp -L "$l" ${OUT}/dockercli/lib/; done; printf '#!/bin/sh\\nexec /cli/lib/ld-linux-x86-64.so.2 --library-path /cli/lib /cli/docker.bin "$@"\\n' > ${OUT}/dockercli/docker; chmod +x ${OUT}/dockercli/docker; docker run -d --name xe-docker --hostname e2e-docker --network xray-e2e --ip 10.77.0.60 --init --pid host -v /var/run/docker.sock:/var/run/docker.sock -v ${OUT}/dockercli:/cli:ro -v ${OUT}/sshd:/xsshd:ro geerlingguy/docker-ubuntu2404-ansible sh -c 'ln -s /cli/docker /usr/local/bin/docker; sh /xsshd/fixture.sh; sleep infinity' >/dev/null; sleep 4`]);
  IPS.docker = '10.77.0.60';
  const k = await into('docker'); await call('operate', { session: k.id, on: true });
  const toy = () => execFileSync('docker', ['inspect', '--format', '{{.State.Status}}', 'xe-toy'], { encoding: 'utf8' }).trim();
  for (const [verb, want] of [['pause', 'paused'], ['unpause', 'running'], ['restart', 'running'], ['kill', 'exited'], ['start', 'running'], ['stop', 'exited']]) { r = await press(k, 'ctr:xe-toy', verb); check(r.ok && toy() === want, `container ${verb}: ${r.text}`); }
  execFileSync('docker', ['start', 'xe-toy']);

  console.log('Sửa file');
  const save = (s, o, text, more = {}) => call('file_save', { session: s.id, path: o.path, sum: o.sum, text, ...more }), open = (s, path) => call('file_open', { session: s.id, path }), undo = (s, path) => call('file_undo', { session: s.id, path });
  sh('ubuntu2404', 'mkdir -p /srv/thu; cd /srv/thu; printf "a\\r\\nb caf\\351 tiếng Việt\\nkhông xuống dòng cuối" > la.txt; chown ops:ops la.txt; chmod 640 la.txt; ln la.txt cung.txt; ln -s la.txt link.txt; : > rong.txt; printf "x\\0y" > nhiphan; head -c 1000000 /dev/urandom | base64 -w 80 | head -c 1000000 > lon.txt; seq 200000 > qualon.txt');
  const look = path => sh('ubuntu2404', `stat -c '%i %a %U:%G %h' ${path}`).trim(), was = look('/srv/thu/la.txt');
  let f = await open(u, '/srv/thu/link.txt'); check(f.text.includes('\r\n') && f.writable, 'mở qua liên kết, giữ nguyên \\r và byte lạ');
  r = await save(u, f, f.text.replace('a\r\n', 'a sửa\r\nthêm\n'));
  check(r.ok && look('/srv/thu/la.txt') === was && sh('ubuntu2404', 'od -An -c /srv/thu/cung.txt | tr -d " \\n"').includes('caf351'), `ghi: ${r.text} Giữ inode, quyền, chủ, liên kết`);
  check(sh('ubuntu2404', 'readlink /srv/thu/link.txt').trim() === 'la.txt' && sh('ubuntu2404', 'tail -c 7 /srv/thu/la.txt') === ' cuối', 'liên kết còn nguyên, không tự thêm xuống dòng cuối');
  r = await undo(u, '/srv/thu/link.txt'); check(r.ok && (await open(u, '/srv/thu/link.txt')).text === f.text, `hoàn tác: ${r.text}`);
  check(await fails(undo(u, '/srv/thu/link.txt'), 'missing'), 'hoàn tác xong thì hết, không ghi đè bằng gì khác');
  f = await open(u, '/srv/thu/rong.txt'); r = await save(u, f, 'x'); check(r.ok && sh('ubuntu2404', 'cat /srv/thu/rong.txt') === 'x', 'file rỗng thành có chữ');
  r = await save(u, { ...f, sum: r.sum }, ''); check(r.ok && sh('ubuntu2404', 'cat /srv/thu/rong.txt') === '', 'rồi lại thành rỗng');
  f = await open(u, '/srv/thu/lon.txt'); const big = `${f.text}\n${'đ'.repeat(4000)}\n'$(id)'\\n\\\\`; let t0 = Date.now(); r = await save(u, f, big);
  check(r.ok && (await open(u, '/srv/thu/lon.txt')).text === big, `file 1 MB có đủ thứ dấu nháy: ${Date.now() - t0} ms`);
  check(await fails(open(u, '/srv/thu/nhiphan'), 'refused') && await fails(open(u, '/srv/thu/qualon.txt'), 'refused') && await fails(open(u, '/srv/thu'), 'refused') && await fails(open(u, '/khong/co'), 'refused'), 'nhị phân, quá lớn, thư mục, không có: báo rõ');
  f = await open(u, '/etc/thu.conf'); sh('ubuntu2404', 'echo "người khác" >> /etc/thu.conf');
  r = await save(u, f, 'a = 2\n'); check(!r.ok && r.conflict && sh('ubuntu2404', 'cat /etc/thu.conf').includes('người khác'), `có người vừa sửa: ${r.text}`);
  f = await open(u, '/etc/thu.conf'); r = await save(u, f, 'a = 3\n', { copy: true }); check(r.ok && /^\/etc\/thu\.conf\.bak-\d{8}-?\d{6}$/.test(r.copy) && sh('ubuntu2404', `cat ${r.copy}`).includes('người khác'), `để lại bản sao khi được yêu cầu: ${r.copy}`);
  sh('ubuntu2404', `rm ${r.copy}`);
  sh('ubuntu2404', 'printf "worker 1;\\n" > /etc/nginx/nginx.conf'); f = await open(u, '/etc/nginx/nginx.conf'); check(f.check === 'nginx -t', 'biết file này kiểm bằng nginx -t');
  r = await save(u, f, 'worker 1;\nhong 1;\n'); check(!r.ok && r.back && /unknown directive/.test(r.said) && sh('ubuntu2404', 'cat /etc/nginx/nginx.conf') === 'worker 1;\n', `sai cú pháp: ${r.text}`);
  r = await save(u, f, 'worker 1;\nhong 1;\n', { keep: true }); check(r.ok && sh('ubuntu2404', 'cat /etc/nginx/nginx.conf').includes('hong'), `cố ý giữ: ${r.text}`);
  r = await undo(u, f.path); check(r.ok && sh('ubuntu2404', 'cat /etc/nginx/nginx.conf') === 'worker 1;\n', 'hoàn tác được cả bản cố ý giữ');
  f = await open(u, f.path); r = await save(u, f, 'worker 2;\n'); check(r.ok && r.next?.[0] === 'svc:nginx.service' && r.next[1] === 'reload', `đúng cú pháp: ${r.text} Gợi ý nạp lại nginx`);
  put('ubuntu2404', '/etc/docker-thu.json', '{"a": 1}\n'); f = await open(u, '/etc/docker-thu.json'); r = await save(u, f, '{"a": 1,}\n'); check(!r.ok && /JSON sai ở dòng 1/.test(r.text) && sh('ubuntu2404', 'cat /etc/docker-thu.json') === '{"a": 1}\n', r.text);
  sh('ubuntu2404', 'mkdir -p /mnt/day; mount -t tmpfs -o size=64k tmpfs /mnt/day; printf "%05000d" 7 > /mnt/day/c.conf; cat /dev/zero > /mnt/day/lap 2>/dev/null || true');
  f = await open(u, '/mnt/day/c.conf'); r = await save(u, f, 'y'.repeat(40000)); check(!r.ok && /No space left/.test(r.said) && sh('ubuntu2404', 'cat /mnt/day/c.conf') === f.text, `ổ đầy: ${r.text}`);
  r = await save(u, f, 'z'.repeat(4000)); check(r.ok && sh('ubuntu2404', 'cat /mnt/day/c.conf') === 'z'.repeat(4000), 'ổ đầy vẫn sửa được khi không cần thêm chỗ');
  sh('ubuntu2404', 'mount -o remount,ro /mnt/day'); f = await open(u, '/mnt/day/c.conf'); check(!f.writable, 'biết ổ chỉ đọc'); r = await save(u, f, 'q'); check(!r.ok && /nguyên vẹn/.test(r.text), `ổ chỉ đọc: ${r.text}`); sh('ubuntu2404', 'umount /mnt/day');
  f = await open(ops, '/etc/hostname'); check(!f.writable, 'user thường biết trước là không ghi được'); r = await save(ops, f, 'x'); check(!r.ok && r.denied && /nguyên vẹn/.test(r.text), r.text);
  for (const [box, s] of [['openrc', a], ['centos7', c7]]) { sh(box, 'printf "một\\nhai\\n" > /etc/thu2.conf; chmod 600 /etc/thu2.conf'); f = await open(s, '/etc/thu2.conf'); r = await save(s, f, 'một\nba\n'); check(r.ok && sh(box, 'cat /etc/thu2.conf; stat -c %a /etc/thu2.conf; rm /etc/thu2.conf') === 'một\nba\n600\n', `${box}: ${r.text}`); }
  sh('centos7', 'printf "#\\nDefaults !lecture\\n" > /etc/sudoers.d/thu; chmod 440 /etc/sudoers.d/thu'); f = await open(c7, '/etc/sudoers.d/thu'); r = await save(c7, f, 'hong hong\n');
  check(!r.ok && r.back && sh('centos7', 'cat /etc/sudoers.d/thu') === '#\nDefaults !lecture\n', `sudoers sai: ${r.text}`); sh('centos7', 'rm /etc/sudoers.d/thu');

  console.log('Terminal');
  /** Reads like the page does: every byte once, from every terminal of a server. */
  const screen = s => { const have = {}, text = {}, over = {}; let on = true, skipped = 0; const loop = (async () => { while (on) { const g = await call('shell_read', { session: s.id, have }).catch(() => null); if (!g) return; for (const x of g.got) { text[x.id] = (text[x.id] ?? '') + Buffer.from(x.data, 'base64').toString(); have[x.id] = x.next; skipped += x.skipped; if (x.over) over[x.id] = x.over; } for (const id of Object.keys(have)) if (!g.all.includes(id)) { over[id] ??= 'mất'; delete have[id]; } } })();
    return { text, over, stop: () => { on = false; }, loop, skipped: () => skipped, wait: async (id, what, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (what instanceof RegExp ? what.test(text[id] ?? '') : over[id]) return true; console.log(JSON.stringify((text[id] ?? '').slice(-300))); return false; } }; };
  const sc = screen(u), type = (id, text) => call('shell_send', { session: u.id, id, text });
  let { id } = await call('shell_open', { session: u.id, cols: 90, rows: 30, folder: '/etc/nginx' });
  check(await sc.wait(id, /\x1b\]133;A\x07/) && sc.text[id].includes(']7;file://e2e-ubuntu2404/etc/nginx\x07'), 'mở đúng thư mục, có dấu của từng lệnh mà không sửa .bashrc');
  await type(id, 'stty size; false\r'); check(await sc.wait(id, /30 90[\s\S]*133;C\x07[\s\S]*133;D;1\x07|133;C\x07[\s\S]*30 90[\s\S]*133;D;1\x07/), 'đúng kích thước, biết lệnh vừa rồi thất bại');
  await call('shell_size', { session: u.id, id, cols: 120, rows: 40 }); await type(id, 'stty size; echo "tiếng Việt: đ$((6*7))"\r'); check(await sc.wait(id, /40 120/) && await sc.wait(id, /tiếng Việt: đ42/), 'đổi kích thước, gõ tiếng Việt');
  t0 = Date.now(); for (let i = 0; i < 20; i++) { await type(id, `echo n${i}-$((i+${i}))\r`); await sc.wait(id, new RegExp(`n${i}-${i}`)); } check((Date.now() - t0) / 20 < 60, `gõ và thấy kết quả: ${Math.round((Date.now() - t0) / 20)} ms mỗi lệnh`);
  await type(id, 'yes "dòng rất dài để lấp đầy đường truyền" | head -c 80000000; echo XONG-$((40+2))\r'); await sleep(300); t0 = Date.now(); const s1 = await call('scan', { session: u.id }); const scanned = Date.now() - t0;
  check(s1.id > 0 && scanned < 8000 && await sc.wait(id, /XONG-42/, 60000), `80 MB chữ trào ra: quét cùng lúc vẫn xong sau ${scanned} ms, bỏ qua ${Math.round(sc.skipped() / 1e6)} MB không ai đọc kịp`);
  const more = [await call('shell_open', { session: u.id, cols: 80, rows: 24 }), await call('shell_open', { session: u.id, cols: 80, rows: 24 })];
  check(await fails(call('shell_open', { session: u.id, cols: 80, rows: 24 }), 'busy') && (await call('scan', { session: u.id })).id > 0, 'tối đa ba terminal, luôn còn chỗ để quét');
  await sc.wait(more[0].id, /133;A/); await type(more[0].id, 'exit 3\r'); check(await sc.wait(more[0].id, null) && /mã 3/.test(sc.over[more[0].id]), `gõ exit: ${sc.over[more[0].id]}`);
  await type(more[1].id, 'sleep 4321\r'); await sleep(400); await call('shell_close', { session: u.id, id: more[1].id }); await sleep(800); check(!sh('ubuntu2404', "ps -eo args= | grep 'sleep 432[1]' || true").trim(), 'đóng terminal thì chương trình đang chạy trong đó dừng theo');
  await type(id, 'sleep 4322\r'); await sleep(300); const off = await call('operate', { session: u.id, on: false }); await sleep(800);
  check(!off.session.operate && sc.over[id] && !sh('ubuntu2404', "ps -eo args= | grep 'sleep 432[2]' || true").trim(), 'về Chỉ xem thì mọi terminal đóng');
  sc.stop();
  const ks = screen(k), box = await call('shell_open', { session: k.id, cols: 80, rows: 24, inside: 'xe-toy' });
  await sleep(700); await call('shell_send', { session: k.id, id: box.id, text: 'cat /etc/alpine-release; hostname\r' }); check(await ks.wait(box.id, /3\.20/), 'vào thẳng trong container');
  check(await fails(call('shell_open', { session: k.id, cols: 80, rows: 24, inside: '-x; id' }), 'bad_request'), 'tên container lạ bị từ chối'); ks.stop();
  const one = await into('debian12', 'ops', { port: 2222 }, ['Mat-khau-ops-1']); await call('operate', { session: one.id, on: true }); const os = screen(one), lone = await call('shell_open', { session: one.id, cols: 80, rows: 24 });
  check(await os.wait(lone.id, /[$#] /) && await fails(call('scan', { session: one.id }), 'busy'), 'server chỉ cho một phiên: terminal vẫn mở được, quét thì báo rõ là bận'); os.stop();
  for (const [name, s] of [['openrc', a], ['centos7', c7]]) { const x = screen(s), t = await call('shell_open', { session: s.id, cols: 80, rows: 24, folder: "/srv" }); await sleep(500); await call('shell_send', { session: s.id, id: t.id, text: 'pwd; echo n$((1+1))\r' }); check(await x.wait(t.id, /\/srv[\s\S]*n2/), `${name}: terminal chạy`); x.stop(); await call('shell_close', { session: s.id, id: t.id }); }

  console.log('Nhật ký và dấu vết');
  const j = await call('journal', { target: u.target }), all = JSON.stringify(await call('journal', {}));
  check(j[0].what === 'Về chế độ Chỉ xem' || j.some(x => x.what === 'Về chế độ Chỉ xem'), 'nhật ký ghi cả lúc bật và tắt');
  check(j.some(x => x.command === 'systemctl restart shop-api.service' && x.ok) && j.some(x => x.what === 'Sửa file' && x.command === '/etc/nginx/nginx.conf' && !x.ok) && j.some(x => x.what.startsWith('Mở terminal')), `${j.length} dòng, có lệnh, kết quả, cả lần không thành`);
  check(all.includes('sudo systemctl restart shop-api.service') && !/Bi-mat|Mat-khau|sleep 432|tiếng Việt: đ|hong 1/.test(all), 'không ghi mật khẩu, nội dung file hay chữ gõ trong terminal');
  sh('ubuntu2404', 'rm -rf /srv/thu /etc/thu.conf /etc/docker-thu.json /mnt/day'); sh('ubuntu2404', 'systemctl stop nginx; rm -rf /etc/nginx /usr/local/sbin/nginx /etc/systemd/system/nginx.service; systemctl daemon-reload');
  // A terminal is an ordinary login: the shell of the account keeps its own history, as it always does.
  const left = files('ubuntu2404').split('\n').filter(x => !before.includes(x) && x !== '/root/.bash_history'); check(!left.length, `không để lại file nào trên server${left.length ? `: ${left}` : ''}`);
  check(!/133|PROMPT_COMMAND|sh -c/.test(sh('ubuntu2404', 'cat /root/.bash_history 2>/dev/null || true')), 'lịch sử của shell chỉ có những gì đã gõ'); sh('ubuntu2404', 'rm -f /root/.bash_history');
  await sleep(500); const ps = sh('ubuntu2404', 'ps -eo user=,args= | grep -v "ps -eo" | grep -E "sh -s|bash -l|sudo -k" | grep -v grep || true').trim(); check(!ps, `không để lại tiến trình nào${ps ? `: ${ps}` : ''}`);
} finally { await run.stop(); execFileSync('sh', ['-c', 'docker rm -f xe-docker xe-toy >/dev/null 2>&1 || true']); }
finish();
