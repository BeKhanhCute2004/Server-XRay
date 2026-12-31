/**
 * Readings stand in columns beside the model, each on a line that leads to what it speaks of, like the names on an anatomy plate.
 * Only the arithmetic is here: who gets a place, in which corner and how high, so that nothing overlaps and no two lines cross.
 */
export type P2 = [number, number];
/** x and y are where the thing itself is seen. */
export type Want<T> = { item: T; x: number; y: number; h: number; rank: number };
export type Slot<T> = Want<T> & { side: 0 | 1; top: number };
/** A free stretch of a column. `edge` is the side from which the lines leave. */
export type Bin = { side: 0 | 1; edge: number; from: number; to: number };

/** The outline around points, counter-clockwise. */
export function hull(pts: P2[]): P2[] {
  const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (p.length < 3) return p;
  const half = (q: P2[]) => {
    const o: P2[] = [];
    for (const c of q) {
      while (o.length > 1 && (o.at(-1)![0] - o.at(-2)![0]) * (c[1] - o.at(-2)![1]) - (o.at(-1)![1] - o.at(-2)![1]) * (c[0] - o.at(-2)![0]) <= 0) o.pop();
      o.push(c);
    }
    return o.slice(0, -1);
  };
  return [...half(p), ...half(p.reverse())];
}

/** How high an outline reaches within a strip of the page, or null when it stays outside. */
export function reach(h: P2[], x0: number, x1: number): P2 | null {
  const ys: number[] = [];
  h.forEach((a, i) => {
    const b = h[(i + 1) % h.length];
    if (a[0] >= x0 && a[0] <= x1) ys.push(a[1]);
    for (const x of [x0, x1]) if ((a[0] - x) * (b[0] - x) < 0) ys.push(a[1] + ((x - a[0]) / (b[0] - a[0])) * (b[1] - a[1]));
  });
  return ys.length ? [Math.min(...ys), Math.max(...ys)] : null;
}

/** As near to where they want to be as possible, in this order, without touching. */
function settle<T>(list: Slot<T>[], bin: Bin, gap: number) {
  let above = 0;
  const pool: { v: number; n: number }[] = [], lead: number[] = [];
  for (const s of list) {
    lead.push(above);
    // The line leaves at the foot of a reading, so that is what should be level with the thing.
    pool.push({ v: s.y - s.h - above, n: 1 });
    above += s.h + gap;
    while (pool.length > 1 && pool.at(-2)!.v > pool.at(-1)!.v) { const b = pool.pop()!, a = pool.pop()!; pool.push({ v: (a.v * a.n + b.v * b.n) / (a.n + b.n), n: a.n + b.n }); }
  }
  const last = Math.max(bin.from, bin.to - above + gap), at = pool.flatMap(p => Array<number>(p.n).fill(p.v));
  list.forEach((s, i) => { s.top = Math.min(last, Math.max(bin.from, at[i])) + lead[i]; });
}

const span = <T,>(s: Slot<T>, bin: Bin) => Math.hypot(s.x - bin.edge, s.y - s.top - s.h);

/** `far`: a line longer than this, from one side of the stage to the other, explains nothing. */
export function arrange<T>(want: Want<T>[], bins: Bin[], gap: number, most: number, far = Infinity, each = 6): Slot<T>[] {
  const got = bins.map(b => ({ b, list: [] as Slot<T>[], used: 0 }));
  let n = 0;
  for (const w of [...want].sort((a, b) => b.rank - a.rank)) {
    if (n >= most) break;
    let best: (typeof got)[number] | null = null, low = Infinity;
    for (const g of got) {
      if (g.list.length >= each || g.used + w.h > g.b.to - g.b.from || Math.abs(w.x - g.b.edge) > far) continue;
      const y = Math.min(g.b.to, Math.max(g.b.from + w.h, w.y)), cost = Math.hypot(w.x - g.b.edge, (w.y - y) * 1.3) + g.used * 0.7;
      if (cost < low) { low = cost; best = g; }
    }
    if (!best) continue;
    best.list.push({ ...w, side: best.b.side, top: 0 }); best.used += w.h + gap; n++;
  }
  for (const g of got) {
    g.list.sort((a, b) => a.y - b.y);
    settle(g.list, g.b, gap);
  }
  // Two lines that cross are longer than the same two lines swapped, so making them shorter also untangles them.
  const total = (g: (typeof got)[number]) => g.list.reduce((a, s) => a + span(s, g.b), 0);
  for (let round = 0, better = true; better && round < 12; round++) {
    better = false;
    for (const g of got) for (const o of got) {
      if (g.b.side !== o.b.side) continue;
      for (let i = 0; i < g.list.length; i++) for (let j = 0; j < o.list.length; j++) {
        if (g === o && j <= i) continue;
        const was = total(g) + (g === o ? 0 : total(o)), a = g.list[i], b = o.list[j];
        if (g !== o && a.h !== b.h) continue;
        g.list[i] = b; o.list[j] = a;
        settle(g.list, g.b, gap); if (g !== o) settle(o.list, o.b, gap);
        if (total(g) + (g === o ? 0 : total(o)) < was - 0.5) { better = true; continue; }
        g.list[i] = a; o.list[j] = b;
        settle(g.list, g.b, gap); if (g !== o) settle(o.list, o.b, gap);
      }
    }
  }
  return got.flatMap(g => g.list);
}
