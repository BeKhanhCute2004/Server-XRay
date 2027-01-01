import { expect, test } from 'vitest';
import { type Bin, type P2, type Slot, type Want, arrange, gaps, hull, reach } from '../src/columns';

/** The same numbers in every run. */
const dice = (seed: number) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
const bins: Bin[] = [{ side: 0, edge: 198, from: 160, to: 300 }, { side: 0, edge: 198, from: 460, to: 800 }, { side: 1, edge: 1232, from: 60, to: 380 }, { side: 1, edge: 1232, from: 560, to: 800 }];
const inside = (b: Bin, s: Slot<number>) => s.side === b.side && s.top >= b.from - 0.01 && s.top + s.h <= b.to + 0.01;
const cross = (a: P2, b: P2, c: P2, d: P2) => {
  const side = (p: P2, q: P2, r: P2) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
};

test('the outline leaves out what lies within, and tells how high it reaches in a strip', () => {
  const square: P2[] = [[0, 0], [10, 0], [10, 10], [0, 10], [5, 5], [2, 7]];
  expect(hull(square).map(String).sort()).toEqual(['0,0', '0,10', '10,0', '10,10']);
  expect(reach(hull([[0, 5], [5, 0], [10, 5], [5, 10]]), 4, 6)).toEqual([0, 10]);
  expect(reach(hull([[0, 5], [5, 0], [10, 5], [5, 10]]), 0, 1)).toEqual([4, 6]);
  expect(reach(hull(square), 20, 30)).toBeNull();
});
test('what is free between two things is found, and too little is nothing', () => {
  expect(gaps([], 10, 100, 41)).toEqual([[10, 100]]);
  expect(gaps([[150, 200], [60, 90], [70, 110]], 10, 300, 41)).toEqual([[10, 60], [200, 300]]);
  expect(gaps([[50, 260]], 10, 300, 41)).toEqual([]);
  expect(gaps([[-50, 400]], 10, 300, 41)).toEqual([]);
  expect(gaps([[400, 500]], 10, 300, 41)).toEqual([[10, 300]]);
});
test('readings never touch each other, stay in their column, and their lines do not cross', () => {
  for (let run = 1; run <= 60; run++) {
    const r = dice(run), want: Want<number>[] = Array.from({ length: 20 }, (_, i) => ({ item: i, x: 230 + r() * 960, y: 80 + r() * 700, h: r() < 0.8 ? 41 : 24, rank: r() * 100 }));
    const got = arrange(want, bins, 14, 12);
    expect(got.length).toBeGreaterThan(7); expect(got.length).toBeLessThanOrEqual(12);
    expect(new Set(got.map(s => s.item)).size).toBe(got.length);
    for (const s of got) expect(bins.some(b => inside(b, s))).toBe(true);
    for (const side of [0, 1]) {
      const list = got.filter(s => s.side === side).sort((a, b) => a.top - b.top), edge = side ? 1232 : 198;
      list.forEach((s, i) => { if (i) expect(s.top - list[i - 1].top - list[i - 1].h).toBeGreaterThan(13.9); });
      // Every pair in one stretch of a column. Heights that differ cannot always be swapped, so those of one size are what counts.
      for (const b of bins.filter(x => x.side === side)) { const own = list.filter(s => inside(b, s) && s.h === 41); own.forEach((s, i) => own.slice(i + 1).forEach(o => expect(cross([edge, s.top + s.h], [s.x, s.y], [edge, o.top + o.h], [o.x, o.y])).toBe(false))); }
    }
  }
});
test('what matters most gets a place first, and nothing is reached by a line across the whole stage', () => {
  const at = (item: string, rank: number, x: number, far?: number): Want<string> => ({ item, x, y: 200, h: 41, rank, far }), one: Bin[] = [{ side: 0, edge: 198, from: 100, to: 200 }];
  expect(arrange([at('nhẹ', 1, 300), at('nặng', 90, 320), at('vừa', 50, 310)], one, 14, 12).map(s => s.item).sort()).toEqual(['nặng', 'vừa']);
  expect(arrange([at('xa', 90, 1100, 800), at('gần', 1, 300, 800)], one, 14, 12).map(s => s.item)).toEqual(['gần']);
  expect(arrange([], one, 14, 12)).toEqual([]);
  // Far down counts as well: the free stretch ends at 200, and what it speaks of stands at 900.
  const deep: Want<string>[] = [{ item: 'dưới sâu', x: 300, y: 900, h: 41, rank: 50, long: 400 }, { item: 'kề bên', x: 300, y: 220, h: 41, rank: 10, long: 400 }, { item: 'hỏng', x: 300, y: 900, h: 41, rank: 5 }];
  expect(arrange(deep, [{ ...one[0], from: 0 }], 14, 12).map(s => s.item).sort()).toEqual(['hỏng', 'kề bên']);
});
test('a line that has to turn back does not run over the readings of others', () => {
  const at = (item: string, x: number, y: number): Want<string> => ({ item, x, y, h: 41, rank: 1 }), order = (l: Slot<string>[]) => [...l].sort((a, b) => a.top - b.top).map(s => s.item);
  const low: Bin[] = [{ side: 0, edge: 198, from: 460, to: 800 }], high: Bin[] = [{ side: 1, edge: 1232, from: 60, to: 380 }];
  expect(order(arrange([at('port', 270, 260), at('eth0', 205, 300), at('máy ngoài', 90, 200), at('RAM', 460, 400)], low, 14, 12))[0]).toBe('máy ngoài');
  expect(order(arrange([at('port', 1160, 560), at('ổ đĩa', 1225, 520), at('khuất', 1340, 620)], high, 14, 12)).at(-1)).toBe('khuất');
});
