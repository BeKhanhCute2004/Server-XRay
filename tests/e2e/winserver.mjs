// The whole program against the Windows Server it runs on: signing in, the scan, every place with every part, buttons, editing, the terminal, comparing.
//   pwsh tests/e2e/winserver.ps1 ; node tests/e2e/winserver.mjs      only on a machine that is thrown away afterwards
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { start, api, check, finish, fails, sleep, OUT, XRAY } from './lib.mjs';
const T = process.env.THU ?? 'C:\\xray-test', key = `${T}\\key`, word = readFileSync(`${T}\\password.txt`, 'utf8').trim(), HOST = '127.0.0.1', D = 'C:\\DichVu', secrets = /Bi-mat|abc12345/;
// Started from PowerShell 7, the older one would look for its modules in the wrong place.
const own = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toUpperCase() !== 'PSMODULEPATH'));
const ps = cmd => execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', `[Console]::OutputEncoding=[Text.Encoding]::UTF8;$ProgressPreference='SilentlyContinue';$ErrorActionPreference='Stop';${cmd}\nexit 0`], { encoding: 'utf8', timeout: 90000, env: own }).trim();
const state = name => ps(`(Get-Service '${name}').Status`), acl = path => ps(`(Get-Acl -LiteralPath '${path}').Sddl; [int][IO.File]::GetAttributes('${path}')`), body = path => ps(`[Convert]::ToBase64String([IO.File]::ReadAllBytes('${path}'))`);
/** PowerShells that came in over SSH and are still there */
const guests = () => ps(`@(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.ProcessId -ne $PID -and (Get-CimInstance Win32_Process -Filter "ProcessId=$($_.ParentProcessId)").Name -match 'sshd|cmd' }).Count`);
const files = () => ps(`function walk($d) { try { $all = (New-Object IO.DirectoryInfo $d).GetFileSystemInfos() } catch { return }; foreach ($i in $all) { if ([int]$i.Attributes -band 1024) { continue }; if ($i -is [IO.DirectoryInfo]) { walk $i.FullName } else { $i.FullName } } }
  'C:\\DichVu', 'C:\\Users\\quantri', 'C:\\Users\\thuong', 'C:\\Windows\\Temp', 'C:\\ProgramData\\ssh' | ForEach-Object { walk $_ } | Where-Object { $_ -notmatch 'NTUSER|UsrClass|\\\\Logs\\\\|\\\\History|INetCache|StartupProfileData|CryptnetUrlCache|\\\\Temp\\\\(Mp|sil|vmware|TS_|DiagTrack)' } | Sort-Object -Unique`).split('\r\n');
const DL = `${OUT}\\downloads`; rmSync(DL, { recursive: true, force: true }); mkdirSync(DL, { recursive: true });
const run = await start({ XRAY_DOWNLOADS: DL }), plainly = await api(run), took = [], T0 = Date.now();
/** Nothing here may take longer than this, and a test that hangs should say where. */
const call = Object.assign((m, a) => { let bell; return Promise.race([plainly(m, a), new Promise((_, no) => { bell = setTimeout(() => no(new Error(`${m} ${JSON.stringify(a).slice(0, 200)}: quá 100 giây`)), 100000); })]).finally(() => clearTimeout(bell)); }, plainly);
const stage = t => console.log(`${t} (giây thứ ${Math.round((Date.now() - T0) / 1000)})`);
setTimeout(() => { console.log('SAI  quá 12 phút nên dừng'); process.exit(1); }, 12 * 60000).unref();
const into = async (user, more = {}, answers = []) => (await call.login({ host: HOST, user, key, ...more }, answers)).session;
const look = async (s, id, more = {}) => { const t = Date.now(), d = await call('look', { session: s.id, id, ...more }); took.push([Date.now() - t, s.user, id]); return d; };
const press = async (s, id, verb, more = {}) => {
  const d = await look(s, id), a = d.acts?.find(a => a.verb === verb);
  if (!a) throw new Error(`${id} không có nút ${verb}: ${d.acts?.map(a => a.verb)}`);
  return { ...(await call('act', { session: s.id, id, verb, command: a.command, guard: a.guard, ...more })), act: a };
};
const verbs = d => (d.acts ?? []).map(a => a.verb).join(' ');
/** Several at a time, the way a page with several panels asks */
const each = async (list, n, work) => { const rest = [...list]; await Promise.all(Array.from({ length: n }, async () => { while (rest.length) await work(rest.shift()); })); };
const says = t => { try { return t(); } catch (e) { return e.message; } };

try {
  console.log(says(() => ps(`"$((Get-CimInstance Win32_OperatingSystem).Caption) $([Environment]::OSVersion.Version), OpenSSH $((Get-Item (Get-CimInstance Win32_Service -Filter "Name='sshd'").PathName.Trim('"')).VersionInfo.ProductVersion)"; $m = Get-MpComputerStatus -ErrorAction Ignore; "Defender: chạy $($m.AMServiceEnabled), canh từng file $($m.RealTimeProtectionEnabled)"`)));
  // Whether whatever watches PowerShell is awake: this line does nothing, and is there to be stopped.
  const amsi = says(() => ps(`try { iex "'AMSI Test Sample: 7e72c3ce-861b-4339-8740-0ac1484c1386'" } catch { $_.FullyQualifiedErrorId }`));
  console.log(`AMSI: ${/ScriptContainedMaliciousContent/.test(amsi) ? 'đang canh' : `không canh (${amsi.slice(0, 80)})`}`);

  stage('Đăng nhập');
  // The first login of an account makes its folder, filled from the one of a new user.
  for (const user of ['quantri', 'thuong']) await call('disconnect', { session: (await into(user)).id });
  rmSync(`${run.home}\\.ssh\\known_hosts`, { force: true });
  const before = files(); stage(`  ${before.length} file trước khi vào`);
  let r = await call.login({ host: HOST, user: 'quantri', key });
  check(r.kinds === 'host_key' && r.session.windows, `khóa, máy lạ thì hỏi vân tay, biết ngay là Windows: ${r.kinds}`);
  const a = r.session;
  r = await call.login({ host: HOST, user: 'quantri' }, ['sai', word]).catch(e => ({ kinds: e.message }));
  if (check(r.kinds === 'password,password' && r.asked[1].again, `mật khẩu, gõ sai thì hỏi lại: ${r.kinds}`)) await call('disconnect', { session: r.session.id });
  const b = await into('thuong'); check(b.windows && !b.root, 'tài khoản thường vào được, biết là không có quyền quản trị');
  const up = await call('elevate', { session: b.id }).then(x => x.sudo_trouble ?? 'được', e => e.message); check(/Windows|quản trị/.test(up), `xin quyền cao hơn: ${up}`);

  stage('Quét');
  const scan = async s => { const t = Date.now(), x = await call('scan', { session: s.id }); return { ...x.snapshot, info: x.session, ms: Date.now() - t }; };
  // Nobody was ever on this machine with this account, so Windows makes a folder for it before any session starts, half a minute at worst. A plain ssh that only wants to leave again shows when that is over.
  const since = Date.now(), plain = spawn('ssh', ['-n', '-i', key, '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=NUL', `quantri@${HOST}`, 'exit'], { stdio: 'ignore' });
  const made = new Promise(ok => { plain.on('exit', c => ok(c ? 0 : Date.now() - since)); plain.on('error', () => ok(0)); setTimeout(() => { plain.kill(); ok(0); }, 90000).unref(); });
  const A = await scan(a), folder = await made, B = await scan(b), again = await scan(a), told = x => Object.entries(x.groups).filter(g => g[1] !== 'ok').map(g => g.join(' ')).join(', ') || 'đủ cả';
  check(A.host.system === 'windows' && A.nodes.length > 30 && Object.entries(A.groups).every(([k, g]) => g === 'ok' || k === 'containers'), `quản trị (${A.info?.root}): ${A.ms} ms, lần sau ${again.ms} ms, ${A.nodes.length} chỗ, ${told(A)}`);
  // On a machine nobody has asked anything since it started, WMI alone would take longer than this to find its counters.
  check(folder && A.ms - folder < 15000, `chưa ai hỏi gì máy này từ lúc bật mà vẫn quét xong ngay lần đầu: Windows mất ${folder} ms để tạo thư mục cho tài khoản mới, app mất thêm ${A.ms - folder} ms`);
  for (const [k, h] of Object.entries({ 'lần đầu': A.host, 'lần sau': again.host })) check(h.cpu_pct !== null && h.core_pct.length === h.cores && h.mem_free_kb > 0 && h.mem_cache_kb > 0 && h.disks.length > 0, `${k} có đủ số đo: CPU ${h.cpu_pct}%, ${h.core_pct.length} trên ${h.cores} nhân, RAM trống ${h.mem_free_kb >> 10} MB, cache ${h.mem_cache_kb >> 10} MB, ${h.disks.length} ổ`);
  check(B.nodes.length > 10 && Object.values(B.groups).every(g => !/failed|timeout/.test(g)), `thường: ${B.ms} ms, ${B.nodes.length} chỗ, ${told(B)}`);
  // A disk at work has to look like one: the same four megabytes again and again, straight to the disk, in a file that goes away by itself.
  const o = '[IO.FileOptions]', load = spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', `$f = New-Object IO.FileStream('${T}\\nang.bin', [IO.FileMode]::Create, [IO.FileAccess]::Write, [IO.FileShare]::None, 4096, (${o}::WriteThrough -bor ${o}::DeleteOnClose)); $b = New-Object byte[] 4194304; $t = [Diagnostics.Stopwatch]::StartNew(); while ($t.ElapsedMilliseconds -lt 9000) { $f.Position = 0; $f.Write($b, 0, $b.Length) }; $f.Dispose()`], { env: own, stdio: 'ignore' });
  await sleep(2500);
  const C = (await scan(a)).host.disks.find(d => d.mounts.some(m => /^C:/.test(m))), facts = Object.fromEntries((await look(a, `disk:${C.name}`)).facts.map(f => [f.label, f.value]));
  check(C.busy_pct > 5 && C.write_bps > 1e6 && parseInt(facts['Bận']) > 5, `ổ ${C.name} đang bị ghi liên tục: quét thấy bận ${C.busy_pct}%, ghi ${(C.write_bps / 1048576).toFixed(0)} MB/s; màn ổ đĩa: ${facts['Bận']}, ${facts['Đang ghi']}`);
  load.kill();
  const n = id => A.nodes.find(x => x.id === id), keep = (name, x) => { if (process.env.KEEP) { mkdirSync(process.env.KEEP, { recursive: true }); writeFileSync(`${process.env.KEEP}\\${name}.json`, JSON.stringify(x)); } };
  keep('scan', { A, B });
  console.log(`       ${A.host.os} ${A.host.kernel}, điểm ${A.health.score}`); for (const f of A.health.findings) console.log(`       ${f.severity}: ${f.title}`);
  check(n('svc:CuaHangSvc') && n('svc:MatFileSvc')?.severity === 'crit' && n('svc:ChetSvc')?.severity === 'crit', 'thấy service đang chạy và hai service hỏng');
  check(n('port:tcp:public:8099') && A.edges.some(e => e.to === 'svc:CuaHangSvc' && /8099/.test(e.from)), 'port 8099 là của CuaHangSvc');
  check(A.nodes.some(x => x.kind === 'peer' && x.id.includes('192.0.2.10')), 'thấy đang gọi 192.0.2.10 mà không ai trả lời');
  const db = n('port:tcp:public:5432'); if (db) check(!!db.detail.firewall, `PostgreSQL nghe mọi địa chỉ, tường lửa: ${db.detail.firewall}`); else console.log('  bỏ qua PostgreSQL, máy này không có');
  check(!secrets.test(JSON.stringify([A, B])), 'mật khẩu trong dòng lệnh không có trong kết quả quét');

  stage('Mở từng chỗ, xem từng phần');
  const svc = ['CuaHangSvc', 'GoiDbSvc', 'ChetSvc', 'MatFileSvc', 'W3SVC', 'sshd', 'docker', 'vmms', 'LanmanServer', 'TermService', 'WinDefend', 'Spooler', 'W32Time', 'EventLog', 'mpssvc', 'WinRM', 'Schedule', 'Winmgmt', 'RpcSs'].map(x => `svc:${x}`);
  const pids = ps(`Get-Process lsass, csrss, explorer, dich-vu, svchost, System, sqlservr, postgres -ErrorAction Ignore | Group-Object Name | ForEach-Object { $_.Group[0].Id }`).split('\r\n').map(x => `pid:${x}`);
  const paths = ['dir:/', 'dir:C:/', 'dir:C:/DichVu', 'dir:C:/Windows/System32', 'dir:C:/Users', 'dir:C:/System Volume Information', 'mnt:C:', 'file:C:/Windows/win.ini', 'file:C:/DichVu/ghi chú.txt', 'file:C:/DichVu/sâu/unicode.log', 'file:C:/DichVu/sâu/hơn nữa/nhị phân.bin', 'file:C:/DichVu/kín.txt', 'file:C:/DichVu/chỉ đọc.txt',
    'file:C:/DichVu/CuaHangSvc.ini', 'file:C:/Windows/System32/config/SAM', 'file:C:/Windows/System32/drivers/etc/hosts', 'file:C:/DichVu/dich-vu.exe', 'file:C:/DichVu', 'size:C:/DichVu', 'size:C:/Program Files/Git', 'big:C:/DichVu', 'big:C:/Program Files', 'grep:C:/DichVu\nerror', 'grep:C:/DichVu\ntiếng việt'];
  const topics = ['os', 'hw', 'kernel', 'pkgs', 'units', 'cron', 'users', 'ssh', 'net', 'fw'].map(x => `cmp:${x}`), logs = ['evt:', 'evt:System', 'evt:Application', 'evt:Security', 'evt:OpenSSH/Operational', 'evt:Microsoft-Windows-TaskScheduler/Operational'];
  const all = x => [...new Set(['os', 'net', 'cpu', 'mem', 'svc:@windows', ...x.nodes.map(n => n.id).filter(id => /^(svc|port|peer|mnt|ctr):/.test(id) && !/^svc:@|^peer:others$/.test(id)), ...x.host.disks.map(d => `disk:${d.name}`), ...x.host.nics.map(d => `nic:${d.name}`), ...svc, ...pids, ...paths, ...logs, ...topics, 'tree:C:/DichVu'])];
  const seen = {}, closed = /System Volume Information|config\/SAM/, walks = /^(big|size|grep):/;
  await Promise.all([[a, A], [b, B]].map(async ([s, x]) => {
    const odd = {}, lost = [], broken = [], t0 = Date.now(), list = all(x); let parts = 0;
    await each(list, 2, async id => {
      try {
        const d = await look(s, id); seen[`${s.user} ${id}`] = d;
        if (!d.found) lost.push(id);
        for (const p of d.parts) { parts++; if (p.status !== 'ok') (odd[p.status] ??= []).push(`${id.replace('\n', ' ? ')} ${p.id}`); }
      } catch (e) { broken.push(`${id}: ${e.code} ${e.message}`); }
    });
    console.log(`       ${s.user}: ${list.length} chỗ, ${parts} phần, ${Math.round((Date.now() - t0) / 1000)} giây`);
    for (const [k, v] of Object.entries(odd)) console.log(`       ${k}: ${v.join(' | ')}`);
    if (lost.length) console.log(`       không thấy: ${lost.join(' | ')}`);
    check(!broken.length, `${s.user}: không chỗ nào hỏng${broken.map(x => `\n       ${x}`).join('')}`);
    check(!odd.failed?.some(x => !closed.test(x)) && !odd.timeout?.some(x => !walks.test(x)), `${s.user}: không phần nào "không đọc được" hay quá giờ`);
    const mute = Object.entries(seen).filter(([k, d]) => k.startsWith(s.user) && d.parts.some(p => p.status === 'failed' && !d.notes.some(n => n.part === p.id))).map(x => x[0]); check(!mute.length, `${s.user}: chỗ nào không đọc được cũng nói vì sao${mute.length ? `: ${mute}` : ''}`);
    if (s === a) check(!odd.denied?.some(x => !closed.test(x)), 'quản trị thì chỉ bị từ chối ở chỗ Windows giữ cho riêng mình');
    const leak = Object.entries(seen).filter(([k, d]) => k.startsWith(s.user) && secrets.test(JSON.stringify(d))).map(x => x[0]); check(!leak.length, `${s.user}: không lộ mật khẩu${leak.length ? `: ${leak}` : ''}`);
  }));
  keep('seen', seen);
  const at = (id, part) => seen[`quantri ${id}`]?.parts.find(p => p.id === part), rows = (id, part) => at(id, part)?.table?.rows ?? [], notes = id => (seen[`quantri ${id}`]?.notes ?? []).map(x => x.text).join(' ');
  check(/không còn|không có|không tìm thấy/i.test(notes('svc:MatFileSvc')), `vì sao MatFileSvc hỏng: ${notes('svc:MatFileSvc')}`);
  const down = (rows('os', 'units')).filter(r => r.severity === 'crit').map(r => r.cells[0]), known = down.filter(n => A.nodes.find(x => x.id === `svc:${n}`)?.severity === 'crit');
  check(down.length > 1 && known.length === down.length, `màn hệ điều hành và lần quét nói cùng những service hỏng: ${down}`);
  check(notes('svc:ChetSvc').length > 10, `vì sao ChetSvc hỏng: ${notes('svc:ChetSvc')}`);
  const kin = seen['thuong file:C:/DichVu/kín.txt']; check(kin.parts.some(p => p.status === 'denied') || /quyền/.test(JSON.stringify(kin.notes)), 'file kín: tài khoản thường được báo là thiếu quyền');
  const size = rows('size:C:/DichVu', 'sizes'); check(size.length && !size.some(x => /vòng/.test(x.cells[0]) && x.weight > 1e5), `đo dung lượng không đi vòng theo liên kết: ${size.map(x => x.cells.join(' ')).join('; ')}`);
  check(!existsSync('C:\\x-ray-only-lists'), 'robocopy chỉ liệt kê, không tạo thư mục nào');
  check(rows('cmp:users', at('cmp:users', 'users') ? 'users' : seen['quantri cmp:users']?.parts[0]?.id).some(x => x.cells.join(' ').includes('quantri')), 'danh sách tài khoản để so có quantri');
  const slow = [...took].sort((x, y) => y[0] - x[0]), mid = slow[slow.length >> 1][0];
  console.log(`       ${took.length} lần hỏi: giữa ${mid} ms, chậm nhất ${slow.slice(0, 8).map(x => `${x[2].replace('\n', ' ? ')} (${x[1]}) ${x[0]}`).join(', ')}`);

  stage('Nút bấm');
  check(await fails(call('act', { session: a.id, id: 'svc:CuaHangSvc', verb: 'stop', command: 'Stop-Service CuaHangSvc -Force' }), 'read_only') && state('CuaHangSvc') === 'Running', 'đang Chỉ xem thì bị chặn ngay trong app');
  await call('operate', { session: a.id, on: true });
  const pid = name => ps(`(Get-CimInstance Win32_Service -Filter "Name='${name}'").ProcessId`), p0 = pid('CuaHangSvc');
  let d = await look(a, 'svc:CuaHangSvc'); console.log(`       ${d.acts.map(x => `${x.verb}: ${x.command}`).join(' | ')}`);
  r = await press(a, 'svc:CuaHangSvc', 'restart'); check(r.ok && pid('CuaHangSvc') !== p0 && state('GoiDbSvc') === 'Running', `khởi động lại, service dựa vào nó cũng lên lại: ${r.text}`);
  r = await press(a, 'svc:CuaHangSvc', 'stop'); check(r.ok && state('CuaHangSvc') === 'Stopped' && state('GoiDbSvc') === 'Stopped', `dừng: ${r.text}`);
  d = await look(a, 'svc:CuaHangSvc'); check(/start/.test(verbs(d)) && !/stop/.test(verbs(d)), `dừng rồi thì còn: ${verbs(d)}`);
  r = await press(a, 'svc:CuaHangSvc', 'start'); check(r.ok && state('CuaHangSvc') === 'Running', `chạy: ${r.text}`);
  r = await press(a, 'svc:CuaHangSvc', 'disable'); check(r.ok && ps(`(Get-Service CuaHangSvc).StartType`) !== 'Automatic', r.text);
  r = await press(a, 'svc:CuaHangSvc', 'enable'); check(r.ok && ps(`(Get-Service CuaHangSvc).StartType`) === 'Automatic', r.text);
  r = await press(a, 'svc:ChetSvc', 'start'); check(!r.ok && r.said, `service hỏng: ${r.text} | ${r.said?.slice(0, 200)}`);
  r = await press(a, 'svc:MatFileSvc', 'start'); check(!r.ok && r.said, `mất file: ${r.text} | ${r.said?.slice(0, 200)}`);
  // A Docker that is down has nobody to ask, which is not the same as having no containers.
  if (/Running|Stopped/.test(says(() => state('docker')))) {
    const list = d => d.parts.find(p => p.id === 'boxes')?.table.rows.map(r => r.cells[0]).join(' '), up = state('docker') === 'Running', on = up && await look(a, 'svc:docker');
    if (up) ps('Stop-Service docker -Force'); const off = await look(a, 'svc:docker');
    check((!up || /hop-thu/.test(list(on))) && list(off) === undefined && !off.facts.some(f => f.label === 'Container') && off.notes.some(n => /Docker không trả lời/.test(n.text)) && !off.notes.some(n => /quá chậm/.test(n.text)), `Docker ${up ? `đang chạy thì có ${list(on)}, tắt` : 'hỏng sẵn'} thì nói: ${off.notes.map(n => n.text).join(' | ')}`);
  }
  ps(`Start-Service GoiDbSvc`);
  const toy = ps(`(Start-Process ping -ArgumentList '-n 600 127.0.0.1' -WindowStyle Hidden -PassThru).Id`); d = await look(a, `pid:${toy}`);
  r = await press(a, `pid:${toy}`, d.acts[0].verb, { guard: '1' }); check(!r.ok, `số PID đã sang tay người khác: ${r.text}`);
  r = await press(a, `pid:${toy}`, d.acts.at(-1).verb); check(r.ok && !ps(`Get-Process -Id ${toy} -ErrorAction Ignore`), `dừng tiến trình: ${r.text}`);
  check(!(await look(a, `pid:${ps('(Get-Process csrss)[0].Id')}`)).acts?.length, 'tiến trình của chính Windows không có nút nào');
  check(await fails(call('act', { session: a.id, id: 'svc:CuaHangSvc', verb: 'stop', command: 'Stop-Service CuaHangSvc; whoami' }), 'bad_request'), 'lệnh khác với lệnh đã hiện ra bị từ chối');
  await call('operate', { session: b.id, on: true }); d = await look(b, 'svc:CuaHangSvc');
  r = d.acts?.length ? await press(b, 'svc:CuaHangSvc', d.acts[0].verb) : { denied: true, text: 'không có nút' }; check(!r.ok && state('CuaHangSvc') === 'Running', `tài khoản thường: ${r.text}`);

  stage('Sửa file');
  const open = (s, path) => call('file_open', { session: s.id, path }), save = (s, o, text, more = {}) => call('file_save', { session: s.id, path: o.path, sum: o.sum, text, ...more }), undo = (s, path) => call('file_undo', { session: s.id, path });
  let f = await open(a, 'C:/DichVu/ghi chú.txt'); const f0 = f.text, was = acl(`${D}\\ghi chú.txt`), raw = body(`${D}\\ghi chú.txt`); check(f.text.includes('tiếng Việt') && f.writable, 'mở file có tiếng Việt trong tên và trong nội dung');
  r = await save(a, f, f0.replace('dòng một', 'dòng 1')); check(r.ok && acl(`${D}\\ghi chú.txt`) === was && Buffer.from(body(`${D}\\ghi chú.txt`), 'base64').toString() === f0.replace('dòng một', 'dòng 1'), `ghi: ${r.text} Quyền và chủ giữ nguyên`);
  r = await undo(a, 'C:/DichVu/ghi chú.txt'); check(r.ok && body(`${D}\\ghi chú.txt`) === raw, `hoàn tác đúng từng byte: ${r.text}`);
  f = await open(a, 'C:/DichVu/sâu/unicode.log'); const u0 = body(`${D}\\sâu\\unicode.log`); r = await save(a, f, f.text.replace('hai', 'hai rưỡi'));
  check(r.ok && Buffer.from(body(`${D}\\sâu\\unicode.log`), 'base64').toString('utf16le').includes('hai rưỡi Error'), `file UTF-16 vẫn là UTF-16: ${r.text}`); r = await undo(a, 'C:/DichVu/sâu/unicode.log'); check(r.ok && body(`${D}\\sâu\\unicode.log`) === u0, r.text);
  f = await open(a, 'C:/DichVu/chỉ đọc.txt'); r = await save(a, f, 'ba\r\n'); console.log(`       file chỉ đọc: ${r.ok} ${r.text} ${r.said ?? ''}`); if (r.ok) await undo(a, 'C:/DichVu/chỉ đọc.txt'); check(Number(ps(`[int][IO.File]::GetAttributes('${D}\\chỉ đọc.txt')`)) & 1, 'file chỉ đọc vẫn còn dấu chỉ đọc');
  f = await open(a, 'C:/DichVu/ghi chú.txt'); ps(`Add-Content -LiteralPath '${D}\\ghi chú.txt' 'nguoi khac'`); r = await save(a, f, 'x'); check(!r.ok && r.conflict && Buffer.from(body(`${D}\\ghi chú.txt`), 'base64').toString().includes('nguoi khac'), `có người vừa sửa: ${r.text}`);
  f = await open(a, 'C:/DichVu/ghi chú.txt'); r = await save(a, f, f0, { copy: true }); check(r.ok && r.copy && existsSync(r.copy) && acl(r.copy.replaceAll('/', '\\')).split('\r\n')[0] === was.split('\r\n')[0], `để lại bản sao cùng quyền: ${r.copy}`); if (r.copy) ps(`Remove-Item -LiteralPath '${r.copy}'`);
  check(await fails(open(b, 'C:/DichVu/kín.txt'), 'refused') && await fails(open(a, 'C:/DichVu/dich-vu.exe'), 'refused') && await fails(open(a, 'C:/khong/co'), 'refused'), 'không có quyền, file chương trình, file không có: từ chối kèm lý do');
  const long = `${Array.from({ length: 12000 }, (_, i) => `dòng ${i}: một dòng cấu hình khá dài để file nặng thêm`).join('\r\n')}\r\n`, w0 = Date.now(); writeFileSync(`${D}\\dài.conf`, long); f = await open(a, 'C:/DichVu/dài.conf');
  r = await save(a, f, f.text.replace('dòng 11999:', 'dòng cuối:')); check(r.ok && readFileSync(`${D}\\dài.conf`, 'utf8') === long.replace('dòng 11999:', 'dòng cuối:'), `file ${(Buffer.byteLength(long) / 1024).toFixed(0)} KB: ${r.text} Mở và ghi hết ${Date.now() - w0} ms`); rmSync(`${D}\\dài.conf`, { force: true });
  f = await open(b, 'C:/Windows/win.ini'); r = await save(b, f, 'x'); check(!f.writable && !r.ok && r.denied, `tài khoản thường sửa win.ini: ${r.text}`);
  if (existsSync('C:\\inetpub\\wwwroot')) {
    writeFileSync('C:\\inetpub\\wwwroot\\web.config', '<configuration>\r\n  <system.webServer />\r\n</configuration>\r\n'); f = await open(a, 'C:/inetpub/wwwroot/web.config');
    r = await save(a, f, '<configuration>\r\n  <system.webServer>\r\n</configuration>\r\n'); check(!r.ok && readFileSync('C:\\inetpub\\wwwroot\\web.config', 'utf8') === f.text, `web.config sai: ${r.text}`); ps(`Remove-Item C:\\inetpub\\wwwroot\\web.config`);
  }

  stage('Truyền file');
  const sum = x => createHash('sha256').update(x).digest('hex'), flow = async id => (await call('flows', {})).moves.find(m => m.id === id), told2 = async work => { try { return { ok: true, ...(await work) }; } catch (e) { return { ok: false, code: e.code, text: e.message }; } };
  const take = async (s, path) => { const { id } = await call('take', { session: s.id, path }); for (;; await sleep(30)) { const m = await flow(id); if (!['waits', 'runs'].includes(m.step)) return m; } };
  const send = async (s, path, data, more = {}, each = async () => {}) => {
    const i = path.lastIndexOf('/'), r = await call('send_open', { session: s.id, dir: path.slice(0, i), name: path.slice(i + 1), size: data.length, ...more }); if (r.there) return r;
    let at = 0, last; do { const part = data.subarray(at, at + 1048576); await each(at, r.id); last = await call('send_data', { id: r.id, at, data: part.toString('base64') }); at += part.length; } while (at < data.length); return last;
  };
  const big = randomBytes(40e6), half = () => readdirSync(D).filter(x => x.startsWith('.xray-')).join(' '); writeFileSync(`${D}\\lớn.bin`, big); await call('operate', { session: a.id, on: false });
  let m = await take(a, 'C:/DichVu/lớn.bin'); check(m.step === 'done' && sum(readFileSync(`${DL}\\lớn.bin`)) === sum(big), `tải về 40 MB giống từng byte, đang Chỉ xem vẫn được, ${(40000 / m.ms).toFixed(0)} MB mỗi giây ${m.text}`);
  const inside = f => ps(`Add-Type -AssemblyName System.IO.Compression.FileSystem; $z = [IO.Compression.ZipFile]::OpenRead('${DL}\\${f}'); $z.Entries | ForEach-Object FullName; $z.Dispose()`).split('\r\n');
  m = await take(a, 'C:/DichVu'); let list = m.step === 'done' ? inside(m.file) : []; check(list.includes('DichVu/sâu/hơn nữa/nhị phân.bin') && list.includes('DichVu/kín.txt') && !list.some(x => /vòng/.test(x)), `cả thư mục thành ${m.file}: ${list.length} mục, ${(m.done / 1e6).toFixed(1)} MB, ${m.ms} ms ${m.text}`);
  m = await take(b, 'C:/DichVu/sâu'); check(m.step === 'done' && inside(m.file).length === 2, `tài khoản thường cũng tải được chỗ mình đọc được: ${m.file} ${m.text}`);
  m = await take(b, 'C:/DichVu'); check(m.step === 'done' && /thiếu/.test(m.text) && /kín/.test(m.text) && !inside(m.file).includes('DichVu/kín.txt'), `thiếu file nào thì nói: ${m.text}`);
  for (const [s, path, want] of [[b, 'C:/DichVu/kín.txt', /quyền|denied/], [a, 'C:/Windows/System32/config/SAM', /./], [a, 'C:/khong/co', /Không thấy/]]) { m = await take(s, path); check(m.step === 'failed' && want.test(m.text), `${path}: ${m.text}`); }
  r = await told2(send(a, 'C:/DichVu/lên.bin', big)); check(r.code === 'read_only' && !existsSync(`${D}\\lên.bin`), `đang Chỉ xem: ${r.text}`);
  await call('operate', { session: a.id, on: true });
  let t1 = Date.now(); r = await told2(send(a, 'C:/DichVu/lên.bin', big)); check(r.ok && sum(readFileSync(`${D}\\lên.bin`)) === sum(big), `tải lên 40 MB giống từng byte, ${(40000 / (Date.now() - t1)).toFixed(0)} MB mỗi giây ${r.text}`);
  ps(`icacls '${D}\\lên.bin' /inheritance:r /grant '*S-1-5-32-544:F' /grant 'thuong:R' | Out-Null`); const rights = acl(`${D}\\lên.bin`), tiny = Buffer.from('một\r\n');
  r = await send(a, 'C:/DichVu/lên.bin', tiny); check(r.there?.size === 4e7, 'trùng tên thì hỏi, chưa đụng gì'); r = await told2(send(a, 'C:/DichVu/lên.bin', tiny, { over: true })); check(r.ok && readFileSync(`${D}\\lên.bin`).equals(tiny) && acl(`${D}\\lên.bin`) === rights, `ghi đè, quyền giữ như cũ ${r.text}`);
  r = await told2(send(a, 'C:/DichVu/rỗng.txt', Buffer.alloc(0))); check(r.ok && readFileSync(`${D}\\rỗng.txt`).length === 0, `file rỗng ${r.text}`);
  r = await told2(send(a, 'C:/DichVu/chỉ đọc.txt', tiny, { over: true })); check(!r.ok && /attrib -R/.test(r.text), `file có dấu chỉ đọc: ${r.text}`);
  await call('operate', { session: b.id, on: true }); r = await told2(send(b, 'C:/Windows/thu.txt', tiny)); check(!r.ok && /quyền/.test(r.text), `tài khoản thường ghi vào C:\\Windows: ${r.text}`);
  for (const bad of ['C:/DichVu/a:b', 'C:/DichVu/..', 'C:/khong/co/a.txt', 'C:/DichVu/sâu']) { r = await told2(send(a, bad, tiny)); check(!r.ok, `${bad}: ${r.text}`); }
  r = await told2(send(a, 'C:/DichVu/lên.bin', big, { over: true }, async (at, id) => { if (at === 5 * 1048576) await call('move_stop', { id }); })); check(r.code === 'cancelled' && readFileSync(`${D}\\lên.bin`).equals(tiny), `bấm dừng: ${r.text} File cũ vẫn nguyên`);
  // Cut at one moment or another: whatever becomes of the program on the server, nothing of the file stays.
  for (let i = 0; i < 6; i++) { const c = await into('quantri'); await call('operate', { session: c.id, on: true }); r = await told2(send(c, 'C:/DichVu/lên.bin', big, { over: true }, async at => { if (at === (i + 1) * 1048576) { await sleep(i * 9); await call('disconnect', { session: c.id }); } })); if (r.ok) break; }
  t1 = Date.now(); while (half() && Date.now() - t1 < 8000) await sleep(100); check(!r.ok && !half() && readFileSync(`${D}\\lên.bin`).equals(tiny), `ngắt kết nối giữa chừng, sáu lần: ${r.text} File cũ vẫn nguyên, không còn file dở sau ${Date.now() - t1} ms ${half()}`);
  m = (await call('flows', {})).moves.find(x => x.down && x.step === 'done'); check(await call('move_show', { id: m.id }).then(() => true, () => false), 'mở thư mục Downloads bằng Explorer'); for (const x of ['lớn.bin', 'lên.bin', 'rỗng.txt']) rmSync(`${D}\\${x}`, { force: true });

  stage('Chuyển tiếp port');
  /** What the other end says first, after `say` */
  const hears = (port, say) => new Promise((ok, no) => { const k = connect(port, '127.0.0.1', () => say && k.write(say)); k.once('data', x => { ok(x); k.destroy(); }); k.once('error', no); k.setTimeout(15000, () => { no(new Error('không ai nói gì')); k.destroy(); }); });
  await call('operate', { session: a.id, on: false }); let g = await call('door_open', { session: a.id, host: '127.0.0.1', port: 22 }); r = String(await hears(g.local)); check(g.local === 8022 && /^SSH-2.0-OpenSSH_for_Windows/.test(r), `port 22 mở ở ${g.local}: ${r.trim()}`);
  g = await call('door_open', { session: a.id, host: '127.0.0.1', port: 8099 }); check(g.local !== 8099 && String(await hears(g.local)) === '!', `8099 trên máy mình đang bận thì tự chọn port khác: ${g.local}`);
  const mine = createServer().listen(18080, '0.0.0.0'); await sleep(100); r = await told2(call('door_open', { session: a.id, host: '127.0.0.1', port: 22, local: 18080 }).then(x => (x.local === 8022 ? call('door_close', { id: x.id }).then(() => sleep(200)).then(() => call('door_open', { session: a.id, host: '127.0.0.1', port: 22, local: 18080 })) : x))); check(r.code === 'busy', `không chen vào port chương trình khác đang nghe: ${r.text}`); mine.close();
  const six = spawn('powershell', ['-NoProfile', '-Command', `$l = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::IPv6Loopback), 8124; $l.Start(); 'on'; while ($true) { $c = $l.AcceptTcpClient(); $c.GetStream().WriteByte(54); $c.Close() }`], { env: own }); await new Promise(ok => six.stdout.once('data', ok));
  t1 = Date.now(); r = await told2(call('door_open', { session: a.id, host: '127.0.0.1', port: 8124 })); check(r.ok && r.host === '::1' && String(await hears(r.local)) === '6', `chỉ nghe ở ::1 cũng tìm ra, ${Date.now() - t1} ms ${r.text ?? ''}`); six.kill();
  t1 = Date.now(); r = await told2(call('door_open', { session: a.id, host: '127.0.0.1', port: 9 })); check(!r.ok && /không có gì trả lời/.test(r.text), `không ai nghe: ${r.text} ${Date.now() - t1} ms`);
  if (n('port:tcp:public:3389')) {
    g = await call('door_open', { session: a.id, host: '127.0.0.1', port: 3389 }); r = await hears(g.local, Buffer.from('030000130ee000000000000100080003000000', 'hex')); check(g.local === 13389 && r[0] === 3, `Remote Desktop trả lời qua port ${g.local}: ${r.toString('hex')}`);
    const rdp = () => ps(`(Get-Process mstsc -ErrorAction Ignore).Id -join ' '`).split(' ').filter(Boolean), old = rdp(); r = await told2(call('door_show', { id: g.id, with: 'rdp' })); await sleep(2500); const fresh = rdp().filter(x => !old.includes(x)); check(r.ok && fresh.length === 1, `mở Remote Desktop: ${r.text ?? fresh}`); for (const x of fresh) ps(`Stop-Process -Id ${x} -Force`);
  } else console.log('       máy này không mở Remote Desktop');
  for (const x of (await call('flows', {})).doors) await call('door_close', { id: x.id }); await sleep(300); check(!(await call('flows', {})).doors.length && await hears(8022).then(() => false, () => true), 'đóng hết thì không vào được nữa');
  await call('operate', { session: a.id, on: true });

  stage('Đường truyền chậm');
  // 30 KB a second towards the server: a script comes in bit by bit, while PowerShell is waiting for it already
  const narrow = createServer(up => {
    const down = connect(22, HOST), rest = [], tick = setInterval(() => rest.length && down.write(rest.shift()), 10), end = () => { clearInterval(tick); up.destroy(); down.destroy(); };
    up.on('data', x => { for (let i = 0; i < x.length; i += 300) rest.push(x.subarray(i, i + 300)); }); down.pipe(up); for (const x of [up, down]) x.on('close', end).on('error', end);
  });
  await new Promise(ok => narrow.listen(0, HOST, ok)); const z = await into('quantri', { port: narrow.address().port }), Z = await scan(z); check(Z.nodes.length > 30, `quét: ${Z.ms} ms, ${Z.nodes.length} chỗ`);
  for (const id of ['os', 'cmp:os', 'svc:@windows', 'cmp:kernel']) { const t = Date.now(), d = await told2(look(z, id)), bad = d.parts?.filter(p => /failed|timeout/.test(p.status)) ?? []; check(d.ok && !bad.length, `${id}: ${Date.now() - t} ms ${d.ok ? bad.map(p => p.name).join(' ') : d.text}`); }
  await call('operate', { session: z.id, on: true }); const some = randomBytes(300000); t1 = Date.now(); r = await told2(send(z, 'C:/DichVu/chậm.bin', some)); check(r.ok && sum(readFileSync(`${D}\\chậm.bin`)) === sum(some), `tải lên 300 KB: ${Date.now() - t1} ms ${r.text}`); rmSync(`${D}\\chậm.bin`, { force: true });
  await call('disconnect', { session: z.id }); narrow.close();

  stage('Terminal');
  const have = {}, text = {}, over = {}; let on = true;
  (async () => { while (on) { const g = await call('shell_read', { session: a.id, have }).catch(() => null); if (!g) return; for (const x of g.got) { text[x.id] = (text[x.id] ?? '') + Buffer.from(x.data, 'base64').toString(); have[x.id] = x.next; if (x.over) over[x.id] = x.over; } for (const id of Object.keys(have)) if (!g.all.includes(id)) { over[id] ??= 'mất'; delete have[id]; } } })();
  const until = async (id, what, ms = 15000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(20)) if (what ? what.test(text[id] ?? '') : over[id]) return true; console.log(`       ${JSON.stringify((text[id] ?? '').slice(-700))}`); return false; }, type = (id, t) => call('shell_send', { session: a.id, id, text: t });
  let t0 = Date.now(), { id } = await call('shell_open', { session: a.id, cols: 100, rows: 30, folder: 'C:/DichVu' });
  check(await until(id, /133;A/) && /7;file:\/\/[^\x07]*DichVu/.test(text[id]), `mở đúng thư mục sau ${Date.now() - t0} ms, có dấu của từng lệnh`);
  await type(id, 'Get-Item C:\\khong-co\r'); check(await until(id, /133;D;1/), 'biết lệnh vừa rồi thất bại');
  await type(id, 'echo "tiếng Việt: đ$(6*7)"\r'); check(await until(id, /tiếng Việt: đ42/) && await until(id, /133;D;0/), 'gõ và đọc tiếng Việt');
  await call('shell_size', { session: a.id, id, cols: 132, rows: 40 }); await type(id, '"rong $([Console]::WindowWidth)"\r'); check(await until(id, /rong 132/), 'đổi kích thước');
  t0 = Date.now(); for (let i = 0; i < 10; i++) { await type(id, `"n${i}-$(${i}+${i})"\r`); await until(id, new RegExp(`n${i}-${i + i}\\b`)); } console.log(`       gõ và thấy kết quả: ${Math.round((Date.now() - t0) / 10)} ms mỗi lệnh`);
  await type(id, 'cmd\r'); check(await until(id, /Microsoft Windows \[Version/), 'vào cmd được'); await type(id, 'cd /d C:\\Windows & exit\r'); await sleep(600);
  await type(id, 'cd C:\\Windows\r'); check(await until(id, /7;file:\/\/[^\x07]*C:[/\\]Windows\x07/), 'đổi thư mục thì app biết theo');
  const two = await call('shell_open', { session: a.id, cols: 80, rows: 24 }); await until(two.id, /133;A/); await type(two.id, 'exit 3\r'); check(await until(two.id, null), `gõ exit: ${over[two.id]}`);
  const s1 = Date.now(); await type(id, '1..200000 | % { "dòng $_ dài một chút cho đầy đường truyền" }; "XONG-$(40+2)"\r'); await sleep(300); await scan(a); console.log(`       quét trong lúc terminal trào chữ: ${Date.now() - s1} ms`); await type(id, '\x03'); await sleep(500);
  await type(id, 'ping -t 127.0.0.1\r'); await sleep(1000); await call('operate', { session: a.id, on: false }); await sleep(1500);
  check(over[id] && !ps(`Get-CimInstance Win32_Process -Filter "Name='ping.exe'" | Where-Object CommandLine -match '-t 127.0.0.1' | Where-Object { (Get-CimInstance Win32_Process -Filter "ProcessId=$($_.ParentProcessId)").Name -match 'powershell' }`), 'về Chỉ xem thì terminal đóng, chương trình trong đó dừng theo'); on = false;

  stage('Dấu vết');
  const j = await call('journal', { target: a.target }); check(j.some(x => /CuaHangSvc/.test(x.what) && x.ok) && j.some(x => x.what === 'Sửa file' && !x.ok), `nhật ký ${j.length} dòng, có cả lần không thành`);
  await call('disconnect', { session: a.id }); await call('disconnect', { session: b.id }); await sleep(2500); check(guests() === '0', `không để lại PowerShell nào: ${guests()}`);
  // Windows goes on filling the folder of a new user long after the first login, with copies of what lies in the one it keeps for that.
  const given = x => existsSync(x.replace(/^C:\\Users\\[^\\]+\\/i, 'C:\\Users\\Default\\'));
  const left = files().filter(x => !before.includes(x) && !given(x) && !/ConsoleHost_history|\\AppData\\Local\\Microsoft\\|\\AppData\\Local\\Temp\\|\\AppData\\Roaming\\Microsoft\\Protect\\/.test(x)); check(!left.length, `không để lại file nào${left.length ? `:\n${left.slice(0, 20).join('\n')}\n${left.length} file` : ''}`);
  if (process.env.KEEP) {
    const also = all(A).filter(id => !/^(size|big|cmp|tree|grep)/.test(id)).slice(0, 90).flatMap(id => ['--also', id]);
    try { execFileSync(XRAY, ['record', `quantri@${HOST}`, '-i', key, '--accept-new', '--only', ...also, '-o', `${process.env.KEEP}\\session.json`], { env: { ...process.env, USERPROFILE: run.home, XRAY_DATA: `${OUT}\\record` }, stdio: 'inherit' }); } catch (e) { console.log(`       ghi phiên: ${e.message}`); }
  }
} catch (e) { check(false, e.stack); } finally { await run.stop(); }
finish();
