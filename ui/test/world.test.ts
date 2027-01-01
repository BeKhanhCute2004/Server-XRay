import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { CASES, judge } from '../src/cases';
import { buildPlace } from '../src/place';
import { plan } from '../src/plan';
import { type Box, type World, MAX_LINKS, build, stress } from '../src/world';
import type { Detail, Part } from '../src/types';
import { lack } from '../src/words';
import { session, shares, windows } from './sample';

const s = session.snapshot;
const numbers = (w: World) => [...w.boxes.flatMap(b => [b.x, b.y, b.z, b.w, b.h, b.d]), ...w.cyls.flatMap(c => [c.x, c.y, c.z, c.r, c.h]), ...w.decals.flatMap(d => [d.x, d.y, d.z, d.size, d.max]), ...w.pins.flatMap(p => [p.x, p.y, p.z]), ...Object.values(w.zones).flatMap(z => [z!.x, z!.z, z!.w, z!.d])];
const cross = (a: Box, b: Box) => Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2) > 0.01 && Math.min(a.z + a.d / 2, b.z + b.d / 2) - Math.max(a.z - a.d / 2, b.z - b.d / 2) > 0.01;

test('every item of a scan has a place in the scene, and two never share one', () => {
  for (const x of [s, shares, stress(s), windows.snapshot]) {
    const w = build(x), trays = w.boxes.filter(b => ['service', 'container', 'process'].includes(b.tone) && !b.glass);
    expect(x.nodes.filter(n => !w.at.has(n.id)).map(n => n.id)).toEqual([]);
    expect(numbers(w).every(Number.isFinite)).toBe(true);
    trays.forEach((a, i) => trays.slice(i + 1).forEach(b => { if (cross(a, b)) throw new Error(`${a.id} đè lên ${b.id}`); }));
  }
});
test('the same scan always gives the same scene', () => {
  expect(JSON.stringify(build(s))).toBe(JSON.stringify(build(structuredClone(s))));
});
test('a big server stays drawable', () => {
  const w = build(stress(s, 500));
  expect(w.boxes.length).toBeLessThan(2500);
  expect(w.links.filter(l => l.flow && !l.flat).length).toBeGreaterThan(MAX_LINKS);
  expect(MAX_LINKS).toBeLessThanOrEqual(12);
});
test('an almost empty server is no problem', () => {
  const bare = { ...s, nodes: [], edges: [], host: { ...s.host, nics: [], disks: [], core_pct: [], mem_total_kb: 0 } };
  expect(numbers(build(bare)).every(Number.isFinite)).toBe(true);
});
test('the name of the system stands where the cores do not hide it', () => {
  for (const cores of [1, 4, 16, 64, 256]) {
    const w = build({ ...s, host: { ...s.host, cores, core_pct: Array(cores).fill(98) } }), d = w.decals.find(x => x.face === 'front')!, slab = w.boxes.find(b => b.id === 'os')!, chip = w.boxes.find(b => b.id === 'cpu')!;
    expect(d.text).toBe(`Linux ${s.host.kernel}`);
    expect(d.x).toBeGreaterThan(slab.x - slab.w / 2); expect(d.x + d.max).toBeLessThan(slab.x + slab.w / 2);
    if (cores < 256) expect(d.x).toBeGreaterThan(chip.x + chip.w / 2);
  }
});
test('every recorded place can be drawn', () => {
  let drawn = 0;
  for (const [d, at] of [session, windows].flatMap(x => Object.values(x.details!).map(d => [d, x.snapshot] as const))) {
    const w = buildPlace(d, {}, at);
    if (!w) continue;
    drawn++;
    expect(numbers(w).every(Number.isFinite), d.id).toBe(true);
    // One base under everything, areas that never overlap, and rows whose ends line up.
    const [base, ...rest] = w.boxes, areas = rest.filter(b => b.y === 0 && !b.glass), side = (b: Box, k: 1 | -1) => b.x + (k * b.w) / 2;
    expect(base.tone, d.id).toBe('board');
    areas.forEach((a, i) => areas.slice(i + 1).forEach(b => { if (cross(a, b)) throw new Error(`${d.id}: ${a.id} đè lên ${b.id}`); }));
    expect(areas.some(a => side(a, -1) < side(base, -1) + 0.7 || side(a, 1) > side(base, 1) - 0.7), d.id).toBe(false);
    expect([-1, 1].map(k => areas.filter(a => Math.abs(side(a, k as 1) - side(base, k as 1)) < 0.76).length > 0), d.id).toEqual([true, true]);
  }
  expect(drawn).toBeGreaterThan(40);
});
test('an empty plate says whether anybody could look', () => {
  const port = Object.values(session.details!).find(d => d.kind === 'port' && d.id.startsWith('port:tcp'))!;
  const said = (id: string, change: (p: Part) => Partial<Part> | null) => buildPlace({ ...port, id, parts: port.parts.flatMap(p => { const c = p.id === 'peers' ? change(p) : {}; return c ? [{ ...p, ...c }] : []; }) }, {}, s)!.decals.map(d => d.text);
  const nobody = (p: Part) => ({ table: { ...p.table!, rows: [] } });
  expect(said(port.id, nobody)).toContain('Không có máy nào');
  expect(said(port.id, p => ({ ...nobody(p), status: 'missing' }))).toContain('Chưa đọc được');
  expect(said('port:udp:public:53', () => null)).toContain('UDP không giữ kết nối');
  expect(plan({ ...s, nodes: s.nodes.filter(n => n.kind !== 'peer') }, false).words.map(w => w.text)).toContain('Không có kết nối');
  expect(plan({ ...s, nodes: s.nodes.filter(n => n.kind !== 'peer'), groups: { ...s.groups, connections: 'missing' } }, false).words.map(w => w.text)).toContain('Chưa đọc được');
});
test('investigations ask for real places and read them without falling over', () => {
  for (const c of CASES) for (const st of c.steps) {
    const ids = st.at(s);
    expect(Array.isArray(ids)).toBe(true);
    const v = judge(st, ids.flatMap(id => session.details![id] ?? []), s);
    expect([...v.notes, ...v.clues].every(k => k.text.length > 0)).toBe(true);
  }
});
test('nothing found proves nothing when nobody could look', () => {
  const step = (ask: string) => CASES.flatMap(c => c.steps).find(t => t.ask === ask)!;
  const os = (status: string): Detail => ({ id: 'os', kind: 'os', title: '', found: true, taken_at: 1, took_ms: 1, facts: [], notes: [], parts: ['failed', 'logins', 'sudo'].map(id => ({ id, title: '', status, command: '', table: { columns: [], rows: [] } })) });
  const who = step('Ai đã đăng nhập được?'), guess = step('Có ai đang dò mật khẩu không?'), box = step('Container nào cầm quyền quá lớn?');
  expect(['ok', 'denied', 'partial', 'missing', 'timeout'].map(x => judge(who, [os(x)], s).gap)).toEqual([undefined, 'denied', 'partial', 'missing', 'timeout']);
  expect(judge(guess, [os('partial')], s).gap).toBe('partial');
  // No Docker on the server is an answer, no right to ask Docker is not.
  expect(['ok', 'missing', 'denied'].map(x => judge(box, [], { ...s, groups: { ...s.groups, containers: x } }).gap)).toEqual([undefined, undefined, 'denied']);
  // A log without a single visit, not even this one, says why it cannot be trusted. No firewall command is an answer too.
  const mute = os('partial'); mute.notes = [{ severity: 'info', text: 'Log không ghi gì.', part: 'failed' }];
  expect([judge(guess, [mute], s).why, judge(who, [mute], s).why, judge(guess, [os('denied')], s).why]).toEqual(['Log không ghi gì.', undefined, undefined]);
  const doors = step('Cửa nào mở cho mọi nơi?'), net = (status: string): Detail => ({ ...os(status), id: 'net', parts: [{ ...os(status).parts[0], id: 'fw' }] });
  expect(['missing', 'denied'].map(x => judge(doors, [net(x)], s).gap)).toEqual([undefined, 'denied']);
  // Every part a step rests on is one that the core really makes: the names are taken from its source.
  const made = (folder: string) => {
    const at = new URL(`../../crates/core/src/look/${folder}`, import.meta.url), source = readdirSync(at).filter(f => f.endsWith('.rs')).map(f => readFileSync(new URL(f, at), 'utf8')).join('');
    return new Set([...source.matchAll(/\.(?:table|text)\(\s*"([a-z]+)"/g)].map(m => m[1]));
  };
  for (const [system, ids] of [['linux', made('')], ['windows', made('win/')]] as const) {
    const asked = CASES.flatMap(c => c.steps).filter(t => !t.os || t.os === system);
    expect(asked.flatMap(t => t.on ?? []).filter(x => (x[0] === '@' ? !(x.slice(1) in s.groups) : !ids.has(x.replace('?', '')))), system).toEqual([]);
  }
  expect([lack('denied'), lack('denied', { root: true }), lack('timeout'), lack('partial', { root: true }), lack('denied', { windows: true })]).toEqual(['Không có quyền đọc: dùng tài khoản có sudo thì thấy đủ hơn.', 'Không có quyền đọc.', 'Quá giờ.', 'Chỉ đọc được một phần.', 'Không có quyền đọc: đăng nhập bằng tài khoản trong nhóm Administrators thì thấy đủ hơn.']);
});
test('whoever may use sudo is named, with or without a group', () => {
  const st = CASES.flatMap(c => c.steps).find(t => t.os === 'linux' && /^Tài khoản nào/.test(t.ask))!;
  const part = (id: string, status: string, rows: { cells: string[]; tag?: string }[]) => ({ id, title: '', status, command: '', table: { columns: [], rows } });
  const os = (...parts: ReturnType<typeof part>[]): Detail => ({ id: 'os', kind: 'os', title: '', found: true, taken_at: 1, took_ms: 1, facts: [], notes: [], parts });
  const says = (d: Detail) => judge(st, [d], s).clues.map(k => [k.text, k.note].filter(Boolean).join(': '));
  const root = { cells: ['root', '0', '', '2 khóa'], tag: 'admin' }, an = { cells: ['an', '1000', 'sudo', ''], tag: 'admin' }, binh = { cells: ['binh', '1001', 'docker', ''], tag: 'admin' };
  const rules = [{ cells: ['an', 'mọi lệnh', 'không hỏi', '/etc/sudoers.d/an'], tag: 'on' }, { cells: ['nhóm sudo (chưa có ai)', 'mọi lệnh', 'có', '/etc/sudoers'] }];
  expect(says(os(part('users', 'ok', [root, an, binh]), part('sudoers', 'ok', rules)))).toEqual(['root: 2 khóa', 'binh: quyền docker', 'an: sudo mọi lệnh, không hỏi mật khẩu']);
  // An ordinary user sees the groups and is told that the rules stay closed. A recording from before knows only the groups.
  const closed = judge(st, [os(part('users', 'ok', [root, an]), part('sudoers', 'denied', []))], s);
  expect([closed.clues.length, closed.gap]).toEqual([2, 'denied']);
  expect(says(os(part('users', 'ok', [root, an])))).toEqual(['root: 2 khóa', 'an: quyền sudo']);
});
test('the disk case tells how much Docker takes', () => {
  const st = CASES[0].steps.find(t => /Docker/.test(t.ask))!, none = { ...s, nodes: s.nodes.filter(n => n.kind !== 'container') };
  const d = (parts: Detail['parts']): Detail => ({ id: 'mnt:/', kind: 'mnt', title: '/', found: true, taken_at: 1, took_ms: 1, facts: [], notes: [], parts });
  const row = { cells: ['Image', '23.3 GB', '10.8 GB', '34, đang dùng 19'] };
  expect(judge(st, [d([{ id: 'docker', title: '', status: 'ok', command: '', table: { columns: [], rows: [row] } }])], s).clues.map(k => `${k.text}: ${k.note}`)).toEqual(['Image: 23.3 GB, lấy lại được 10.8 GB']);
  expect([judge(st, [d([])], none).clues, judge(st, [d([])], s).clues.length]).toEqual([[], 1]);
});
test('a file system that can only be read is full by nature, not by accident', () => {
  const x = structuredClone(s), cd = x.nodes.find(n => n.id === 'mnt:/')!;
  Object.assign(cd, { load: 100 }); Object.assign(cd.detail, { used: '100%', read_only: 'yes' });
  const w = build(x), tank = w.boxes.find(b => b.id === cd.id && !b.glass)!;
  expect([tank.tone, w.pins.find(p => p.id === cd.id)?.text]).toEqual(['store', '/ chỉ đọc']);
  expect(w.boxes.find(b => b.id === 'mnt:/data' && !b.glass)!.tone).toBe('crit');
  expect(CASES.flatMap(c => c.steps).filter(t => /đầy/.test(t.ask)).map(t => t.at(x).includes(cd.id))).toEqual([false, false]);
});
test('a share that gives no answer is told apart from a full one', () => {
  const w = build(shares), said = w.pins.map(p => `${p.text}: ${p.sub}`), glass = (id: string) => w.boxes.find(b => b.id === id && b.glass)?.tone;
  expect(said).toEqual(expect.arrayContaining(['/mnt/chet: không trả lời', '/mnt/loi: báo lỗi', '/mnt/song đầy 41%: trên 2.0 TB', '/mnt/kin: không rõ dung lượng']));
  expect(w.decals.filter(d => d.text === 'Ổ mạng')).toHaveLength(1);
  expect([glass('mnt:/mnt/chet'), glass('mnt:/mnt/song')]).toEqual(['crit', 'store']);
  const row = { cells: ['tar cf /tmp/a.tar /mnt/chet', '501', 'an', 'rpc_wait_bit_killable'], link: 'pid:501' };
  const dead: Detail = { id: 'dir:/mnt/chet/anh', kind: 'dir', title: '/mnt/chet/anh', found: true, taken_at: 1, took_ms: 1, facts: [], notes: [], parts: [{ id: 'stuck', title: '', status: 'ok', command: '', table: { columns: [], rows: [row] } }] };
  expect(buildPlace(dead, {}, shares)!.boxes.some(b => b.id === 'pid:501')).toBe(true);
  // An error is only text.
  expect(buildPlace({ ...dead, parts: [{ id: 'why', title: '', status: 'ok', command: '' }] }, {}, shares)).toBeNull();
});
