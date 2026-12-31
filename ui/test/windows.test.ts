import { expect, test } from 'vitest';
import { masker } from '../src/anon';
import { CASES, judge, stepsOf } from '../src/cases';
import { PLACES, above, brief, last, mainIp, meant, nameOf, pointed, rootOf, whole, written } from '../src/names';
import { KITS, closer, copies, fits, foldersOf, groups, known, selves, system, topicOf } from '../src/pair';
import { folder, foldersIn } from '../src/PairView';
import { buildPlace, program, readOf } from '../src/place';
import { plan } from '../src/plan';
import { topics } from '../src/topics';
import { marksOf } from '../src/twin';
import type { Snapshot } from '../src/types';
import { lacking } from '../src/words';
import { build } from '../src/world';
import { session, windows } from './sample';

const s = windows.snapshot, linux = session.snapshot, all = Object.values(windows.details!);
/** Words that mean nothing on Windows, or show that something was not there */
const STRANGE = /undefined|NaN|\[object|Linux|sudo|systemd|\bSwap\b|\/etc\b|quyền root/;

test('paths are kept with "/" and written with "\\"', () => {
  expect(['C:\\inetpub\\wwwroot', 'c:/inetpub', 'C:\\', 'C:', 'D:\\a\\\\b', '/etc', 'inetpub', 'http://x'].map(whole)).toEqual(['C:/inetpub/wwwroot', 'C:/inetpub', 'C:/', 'C:/', 'D:/a/b', '/etc', null, null]);
  expect(['C:/Program Files/a.txt', 'C:/', '/var/log/x'].map(written)).toEqual(['C:\\Program Files\\a.txt', 'C:\\', '/var/log/x']);
  // The drives lie side by side, and above them is the list of drives.
  expect(['C:/inetpub/wwwroot', 'C:/inetpub', 'C:/', '/etc/ssh', '/etc', '/'].map(above)).toEqual(['C:/inetpub', 'C:/', '/', '/etc', '/', '/']);
  expect([rootOf('C:'), rootOf('/data'), last('C:/inetpub/a b.log'), last('C:/')]).toEqual(['C:/', '/data', 'a b.log', 'C:']);
  expect(['dir:/', 'dir:C:/inetpub', 'disk:disk0', 'evt:System', 'evt:Microsoft-Windows-DNS-Client/Operational', 'svc:TermService', 'grep:C:/a\nx'].map(id => nameOf(id, s)))
    .toEqual(['Các ổ đĩa', 'C:\\inetpub', 'Ổ 0', 'Log System', 'Log DNS-Client/Operational', 'Remote Desktop', '"x" trong C:\\a']);
  expect(nameOf('disk:sda', linux)).toBe('sda');
});
test('a long path is cut in its middle, and a card is known by its IPv4 address', () => {
  expect(['C:\\inetpub', 'C:\\Windows\\System32\\inetsrv\\config', 'C:\\Windows\\System32\\drivers\\etc', '/usr/local/share/ca-certificates/extra', '/etc'].map(p => brief(p, 26)))
    .toEqual(['C:\\inetpub', 'C:\\…\\inetsrv\\config', 'C:\\…\\System32\\drivers\\etc', '/…/ca-certificates/extra', '/etc']);
  const nic = (...addresses: string[]) => mainIp({ name: 'x', addresses, rx_bps: 0, tx_bps: 0 });
  expect([nic('fe80::1', '10.0.0.5/24'), nic('fe80::1', '2001:db8::5'), nic('fe80::1'), nic()]).toEqual(['10.0.0.5', '2001:db8::5', 'fe80::1', '']);
});
test('paths and addresses are found in a text of Windows', () => {
  const found = (t: string, win = true) => [...t.matchAll(PLACES)].flatMap(m => (m[2] ? [m[2]] : pointed(m[1], win) ?? []));
  expect(found('lỗi ở C:\\inetpub\\logs\\a.log, gọi 10.0.0.5:1433')).toEqual(['C:/inetpub/logs/a.log', '10.0.0.5']);
  // Between quotes a path may hold spaces. A web address is no path there, and a path of Linux neither.
  expect(found('"C:\\Program Files\\Ke Toan\\svc.exe" --cfg D:\\cfg\\a.xml (xem http://a.vn/b)')).toEqual(['C:/Program Files/Ke Toan/svc.exe', 'D:/cfg/a.xml']);
  expect(found('mở /etc/hosts rồi C:\\x', false)).toEqual(['/etc/hosts']);
});
test('what is typed is found the way Windows writes it', () => {
  const live = (t: string, hits: string[] = []) => meant(t, hits, true, () => false);
  expect([live('C:\\inetpub'), live('c:\\inetpub\\'), live('D:\\')]).toEqual([['file:C:/inetpub'], ['dir:C:/inetpub'], ['dir:D:/']]);
  const ways = { 'event viewer': 'evt:', rdp: 'svc:TermService now', 'tường lửa': 'net ufw', firewall: 'net ufw', iis: 'svc:W3SVC sites', 'app pool': 'svc:W3SVC pools', smb: 'net shares', pagefile: 'mem sys', taskschd: 'os jobs', 'services.msc': 'os units', hotfix: 'os fixes', 'chứng chỉ': 'os certs', virus: 'svc:WinDefend caught', admin: 'os sudoers', ntp: 'svc:W32Time time' };
  for (const [q, at] of Object.entries(ways)) expect(topics(q, s, () => true).slice(0, 3).map(t => [t.id, t.part].filter(Boolean).join(' ')), q).toContain(at);
  // Nothing of Linux is offered on Windows, and nothing of Windows on Linux.
  for (const q of ['sudo', 'dmesg', 'k8s', 'lsmod', 'sysctl']) expect(topics(q, s, () => true).filter(t => !t.id.startsWith('case:')), q).toEqual([]);
  for (const q of ['event viewer', 'pagefile', 'app pool', 'rdp', 'hotfix']) expect(topics(q, linux, () => true), q).toEqual([]);
});
test('a program is known by its name, wherever it lies', () => {
  const says: Record<string, string> = {
    'C:\\Windows\\system32\\svchost.exe -k iissvcs': 'svchost.exe', '"C:\\Program Files\\KeToan\\svc.exe" --service': 'svc.exe', 'C:\\Program Files\\Ke Toan\\Nghe Lenh.exe run': 'Nghe Lenh.exe',
    '\\??\\C:\\Windows\\system32\\conhost.exe 0x4': 'conhost.exe', '\\SystemRoot\\System32\\smss.exe': 'smss.exe', '%SystemRoot%\\System32\\lsass.exe': 'lsass.exe', 'MsMpEng.exe': 'MsMpEng.exe',
    'powershell.exe -NoProfile -File D:\\DongBo\\chay.ps1': 'chay.ps1', '"C:\\Program Files\\dotnet\\dotnet.exe" "D:\\Web\\KeToan.Api.dll" --urls x': 'KeToan.Api.dll', 'C:\\Windows\\system32\\cmd.exe /c D:\\SaoLuu\\chay.bat': 'chay.bat',
    'c:\\windows\\system32\\inetsrv\\w3wp.exe -ap "KeToanPool" -v "v4.0" -l "webengine4.dll"': 'w3wp.exe KeToanPool', 'powershell -NoProfile -Command "x"': 'powershell',
    '/usr/bin/python3 /opt/a/worker.py --x': 'worker.py', 'nginx: master process': 'nginx', '[kworker/0:1]': '0:1',
  };
  for (const [cmd, name] of Object.entries(says)) expect(program(cmd), cmd).toBe(name);
});

test('no scene, drawing or tip of Windows speaks of Linux', () => {
  const w = build(s), flat = plan(s), said = [...w.decals.map(d => d.text), ...w.pins.flatMap(p => [p.text, p.sub ?? '']), ...w.tips.values(), ...flat.words.map(x => x.text), ...flat.cells.flatMap(c => [c.label, c.sub ?? '', c.note ?? ''])];
  expect(said.filter(t => STRANGE.test(t))).toEqual([]);
  expect(said.join('\n')).toMatch(/Windows Server 2022/);
  expect(said.join('\n')).toMatch(/Pagefile/);
  let drawn = 0;
  for (const d of all) {
    const p = buildPlace(d, { dir: windows.details!['dir:C:/'] }, s);
    if (!p) continue;
    drawn++;
    // What the server itself wrote, in a log for example, may say anything.
    expect([...p.pins.flatMap(x => [x.text, x.sub ?? '']), ...p.decals.filter(x => x.face === 'top').map(x => x.text)].filter(t => STRANGE.test(t)), d.id).toEqual([]);
    expect(readOf(d.id === 'dir:/' ? 'drives' : d.kind, true), d.id).toBeTruthy();
    expect(STRANGE.test(readOf(d.kind, true) ?? ''), d.id).toBe(false);
  }
  expect(drawn).toBeGreaterThan(15);
});
test('drives stand as tanks that lead into them', () => {
  const w = buildPlace(windows.details!['dir:/'], {}, s)!;
  expect([...new Set(w.boxes.filter(b => b.glass).map(b => b.id))]).toEqual(['dir:C:/', 'dir:D:/']);
  expect(w.pins.map(p => p.text)[0]).toMatch(/^C: đầy \d+%$/);
});
test('sites and pools of IIS have a side of their own', () => {
  const w = buildPlace(windows.details!['svc:W3SVC'], {}, s)!, texts = w.decals.map(d => d.text);
  for (const t of ['Website', 'App pool', 'Port đang mở', 'File liên quan']) expect(texts, t).toContain(t);
});

test('investigations ask what Windows can answer', () => {
  for (const c of CASES) {
    const steps = stepsOf(c, s);
    expect(steps.length, c.id).toBeGreaterThan(2);
    expect(stepsOf(c, linux).some(t => t.os === 'windows'), c.id).toBe(false);
    for (const st of steps) {
      expect(`${st.ask} ${st.none}`).not.toMatch(/sudo|kill|Docker|Container|\/etc|unit/);
      const v = judge(st, st.at(s).flatMap(id => windows.details![id] ?? []), s);
      expect([...v.notes, ...v.clues].every(k => k.text && !STRANGE.test(`${k.text} ${k.note ?? ''}`)), st.ask).toBe(true);
    }
  }
  const says = (id: string, ask: RegExp) => { const st = stepsOf(CASES.find(c => c.id === id)!, s).find(t => ask.test(t.ask))!, v = judge(st, st.at(s).flatMap(x => windows.details![x] ?? []), s); return [...v.notes, ...v.clues].map(k => [k.text, k.note].filter(Boolean).join(': ')).join('\n'); };
  expect(says('full', /Phân vùng/)).toMatch(/Ổ C: chỉ còn .+ trống/);
  expect(says('full', /dùng chỗ/)).toMatch(/pagefile\.sys/);
  expect(says('ram', /cạn bộ nhớ/)).toMatch(/sqlservr\.exe \(2152\): lúc đó dùng 4\.0 GB/);
  expect(says('down', /đang hỏng/)).toMatch(/mã 1067/);
  expect(says('change', /tài khoản nào mới/)).toMatch(/quantri vào Administrators: thêm vào nhóm, bởi an/);
  expect(says('guest', /đăng nhập được/)).toMatch(/quantri: từ 127\.0\.0\.1, SSH, bằng khóa, \d+ lần/);
  // The sizes of a drive are asked for by its root.
  expect(CASES[0].steps.filter(t => t.heavy).flatMap(t => t.at(s))).toEqual(['size:C:/', 'big:C:/']);
});

test('two of Windows are compared in its own words, one of each only by what both tell', () => {
  expect([system([s, s]), system([s, linux]), system([linux, null]), system([null, null])]).toEqual(['windows', 'mixed', 'linux', 'linux']);
  const both = KITS[0].topics.filter(t => fits(t, [s, s])), mixed = KITS[0].topics.filter(t => fits(t, [s, linux]));
  expect([both.includes('ctrs'), both.includes('kube'), both.includes('users')]).toEqual([false, false, true]);
  expect(mixed.sort()).toEqual(['hw', 'os', 'ports']);
  for (const t of both) expect(STRANGE.test(JSON.stringify(topicOf(t, true))), t).toBe(false);
  expect(foldersOf(KITS[0], [s, s])).toEqual(['C:/inetpub', 'C:/Windows/System32/inetsrv/config', 'C:/ProgramData/ssh', 'C:/Windows/System32/drivers/etc']);
  expect(foldersOf(KITS[0], [linux, linux])).toEqual(['/etc']);
  expect(['C:\\inetpub\\', 'd:\\Ke Toan', '/etc/', 'C:\\a\\..\\b'].map(folder)).toEqual(['C:/inetpub', 'D:/Ke Toan', '/etc', null]);
  expect(foldersIn('C:\\inetpub, D:\\Ke Toan C:\\Program Files\\A; /etc')).toEqual(['C:/inetpub', 'D:/Ke Toan', 'C:/Program Files/A', '/etc']);
});
test('a machine and its copy: same number, same keys, other name', () => {
  // The second is the first with another name, as when a virtual machine was cloned and only renamed.
  const twin = <T,>(x: T): T => JSON.parse(JSON.stringify(x).replaceAll('WEB01', 'WEB02').replaceAll('web01', 'web02').replaceAll('192.168.1.20', '192.168.1.31')), t: Snapshot = twin(s), me = selves(s, t);
  const users = groups(windows.details!['cmp:users'], twin(windows.details!['cmp:users']), me), ssh = groups(windows.details!['cmp:ssh'], twin(windows.details!['cmp:ssh']), me);
  expect(users.flatMap(g => g.lines).filter(l => !['same', 'calm'].includes(l.how)).map(l => l.key)).toEqual([]);
  expect(copies(users).join(' ')).toMatch(/SID/);
  expect(copies(ssh).join(' ')).toMatch(/[Kk]hóa/);
  expect(marksOf(s, t).filter(m => m.kind !== 'host')).toEqual([]);
  // Windows and Linux: what the scans tell, and nothing is called a difference that only one of them can have.
  for (const id of ['os', 'hw', 'ports']) { const g = groups(closer(known(id, s)), closer(known(id, linux)), selves(s, linux)); expect(g.length, id).toBeGreaterThan(0); }
});
test('a Windows server without Docker lacks nothing', () => {
  expect(lacking({ groups: { host: 'ok', containers: 'missing' } })).toEqual([]);
  expect(lacking({ groups: { host: 'ok', services: 'denied', containers: 'denied' } }).map(x => x[0])).toEqual(['services', 'containers']);
});

test('a masked Windows server gives away no name of a person, a company or a machine', () => {
  const plain = JSON.stringify(masker(s).snapshot), hard = JSON.stringify(masker(s, true).snapshot);
  for (const x of ['WEB01', 'web01', '192.168.1.', '203.0.113.40"', 'cty.local', 'CTY', 'quantri', '"marks"', 'S-1-5-21-1111']) { expect(plain, x).not.toContain(x); expect(hard, x).not.toContain(x); }
  // Programs keep their names until it is asked for. Then only those that everybody knows do.
  expect(plain).toContain('KeToanSvc');
  for (const x of ['KeToan', 'KETOAN', 'kế toán', 'DongBo', 'dongbo', 'BaoCao', 'Báo cáo', 'SaoLuu']) expect(hard, x).not.toContain(x);
  for (const x of ['svchost.exe', 'IIS', 'Remote Desktop', 'Microsoft Defender', 'SQL Server', 'C:\\\\Windows\\\\']) expect(hard, x).toContain(x);
  // Everything is still there, and still drawn.
  const m = masker(s, true).snapshot, ids = new Set(m.nodes.map(n => n.id));
  expect(ids.size).toBe(s.nodes.length);
  expect(m.edges.every(e => ids.has(e.from) && ids.has(e.to))).toBe(true);
  expect(new Set(build(m).boxes.map(b => b.id)).size).toBe(new Set(build(s).boxes.map(b => b.id)).size);
  const { text } = masker(s, true);
  expect(text('WEB01\\quantri mở D:\\KeToan\\a.txt, web01 lỗi System.IO.IOException ở Microsoft.NET, gọi kho.cty.local')).toMatch(/^server-1\\user-\d+ mở D:\\\w+-\d+\\a\.txt, server-1 lỗi System\.IO\.IOException ở Microsoft\.NET, gọi site-\d+\.example$/);
});
