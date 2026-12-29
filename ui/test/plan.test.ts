import { expect, test } from 'vitest';
import { cut, plan, wide } from '../src/plan';
import { stress } from '../src/world';
import { session, shares } from './sample';

const s = session.snapshot;
test('the drawing shows every item once, inside the page, and none on top of another', () => {
  for (const [x, t] of [[s, false], [s, true], [shares, false], [stress(s, 500), false]] as const) {
    const p = plan(x, t), ids = p.cells.flatMap(c => c.id ?? []);
    for (const n of x.nodes) expect(ids.filter(i => i === n.id), n.id).toHaveLength(1);
    for (const c of p.cells) {
      expect([c.x, c.y, c.w, c.h].every(Number.isFinite), c.label).toBe(true);
      expect(c.x >= 0 && c.y >= 0 && c.x + c.w <= p.w && c.y + c.h <= p.h, `${c.label} tràn khỏi giấy`).toBe(true);
    }
    // A file system lies inside its drive on purpose; everything else keeps its distance.
    const solid = p.cells.filter(c => !(c.id?.startsWith('disk:') || c.label === 'Ổ khác' || c.label === 'Ổ mạng'));
    solid.forEach((a, i) => solid.slice(i + 1).forEach(b => {
      if (Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0.5 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0.5) throw new Error(`${a.id ?? a.label} đè lên ${b.id ?? b.label}`);
    }));
    for (const w of p.wires) expect(w.d).not.toMatch(/NaN|Infinity|undefined/);
  }
});
test('long names keep both ends', () => {
  expect(cut('ngắn', 14, 200)).toBe('ngắn');
  const t = cut('shop-production-worker-2026-12-29', 14, 120);
  expect(t.startsWith('shop-')).toBe(true);
  expect(t.endsWith('12-29')).toBe(true);
  expect(wide(t, 14)).toBeLessThanOrEqual(120);
});
test('shares over the network stand together and say how they are', () => {
  const cells = plan(shares, false).cells, frame = cells.find(c => c.label === 'Ổ mạng')!, inside = cells.filter(c => c.label.startsWith('/mnt/'));
  expect(inside.map(c => c.sub)).toEqual(['không trả lời', 'không rõ dung lượng', expect.stringMatching(/^Trans.*…/), '41% của 2.0 TB']);
  for (const c of inside) expect(c.x > frame.x && c.y > frame.y && c.x + c.w < frame.x + frame.w && c.y + c.h < frame.y + frame.h, c.label).toBe(true);
});
