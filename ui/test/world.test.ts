import { expect, test } from 'vitest';
import { CASES, judge } from '../src/cases';
import { buildPlace } from '../src/place';
import { type Box, type World, MAX_LINKS, build, stress } from '../src/world';
import type { Detail } from '../src/types';
import { session, shares } from './sample';

const s = session.snapshot;
const numbers = (w: World) => [...w.boxes.flatMap(b => [b.x, b.y, b.z, b.w, b.h, b.d]), ...w.cyls.flatMap(c => [c.x, c.y, c.z, c.r, c.h]), ...w.decals.flatMap(d => [d.x, d.y, d.z, d.size, d.max]), ...w.pins.flatMap(p => [p.x, p.y, p.z]), ...Object.values(w.zones).flatMap(z => [z!.x, z!.z, z!.w, z!.d])];
const cross = (a: Box, b: Box) => Math.min(a.x + a.w / 2, b.x + b.w / 2) - Math.max(a.x - a.w / 2, b.x - b.w / 2) > 0.01 && Math.min(a.z + a.d / 2, b.z + b.d / 2) - Math.max(a.z - a.d / 2, b.z - b.d / 2) > 0.01;

test('every item of a scan has a place in the scene, and two never share one', () => {
  for (const x of [s, shares, stress(s)]) {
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
  expect(w.hiddenLinks).toBeGreaterThan(0);
  expect(MAX_LINKS).toBeLessThanOrEqual(120);
});
test('an almost empty server is no problem', () => {
  const bare = { ...s, nodes: [], edges: [], host: { ...s.host, nics: [], disks: [], core_pct: [], mem_total_kb: 0 } };
  expect(numbers(build(bare)).every(Number.isFinite)).toBe(true);
});
test('every recorded place can be drawn', () => {
  let drawn = 0;
  for (const d of Object.values(session.details!)) {
    const w = buildPlace(d, {}, s);
    if (!w) continue;
    drawn++;
    expect(numbers(w).every(Number.isFinite), d.id).toBe(true);
  }
  expect(drawn).toBeGreaterThan(40);
});
test('investigations ask for real places and read them without falling over', () => {
  for (const c of CASES) for (const st of c.steps) {
    const ids = st.at(s);
    expect(Array.isArray(ids)).toBe(true);
    const v = judge(st, ids.flatMap(id => session.details![id] ?? []), s);
    expect([...v.notes, ...v.clues].every(k => k.text.length > 0)).toBe(true);
  }
});
test('a file system that can only be read is full by nature, not by accident', () => {
  const x = structuredClone(s), cd = x.nodes.find(n => n.id === 'mnt:/')!;
  Object.assign(cd, { load: 100 }); Object.assign(cd.detail, { used: '100%', read_only: 'yes' });
  const w = build(x), tank = w.boxes.find(b => b.id === cd.id && !b.glass)!;
  expect([tank.tone, w.pins.find(p => p.id === cd.id)?.text]).toEqual(['store', 'chỉ đọc']);
  expect(w.boxes.find(b => b.id === 'mnt:/data' && !b.glass)!.tone).toBe('crit');
  expect(CASES.flatMap(c => c.steps).filter(t => /đầy/.test(t.ask)).map(t => t.at(x).includes(cd.id))).toEqual([false, false]);
});
test('a share that gives no answer is told apart from a full one', () => {
  const w = build(shares), said = w.pins.map(p => p.text), glass = (id: string) => w.boxes.find(b => b.id === id && b.glass)?.tone;
  expect(said).toEqual(expect.arrayContaining(['/mnt/chet không trả lời', '/mnt/loi báo lỗi', '41%', 'không rõ']));
  expect(w.decals.filter(d => d.text === 'Ổ mạng')).toHaveLength(1);
  expect([glass('mnt:/mnt/chet'), glass('mnt:/mnt/song')]).toEqual(['crit', 'metal']);
  const row = { cells: ['tar cf /tmp/a.tar /mnt/chet', '501', 'an', 'rpc_wait_bit_killable'], link: 'pid:501' };
  const dead: Detail = { id: 'dir:/mnt/chet/anh', kind: 'dir', title: '/mnt/chet/anh', found: true, taken_at: 1, took_ms: 1, facts: [], notes: [], parts: [{ id: 'stuck', title: '', status: 'ok', command: '', table: { columns: [], rows: [row] } }] };
  expect(buildPlace(dead, {}, shares)!.boxes.some(b => b.id === 'pid:501')).toBe(true);
  // An error is only text.
  expect(buildPlace({ ...dead, parts: [{ id: 'why', title: '', status: 'ok', command: '' }] }, {}, shares)).toBeNull();
});
