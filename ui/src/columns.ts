/**
 * Readings stand in columns beside the model, each on a line that leads to what it speaks of, like the names on an anatomy plate.
 * Only the arithmetic is here: who gets a place, in which corner and how high, so that nothing overlaps and no two lines cross.
 */
export type P2 = [number, number];
/** x and y are where the thing itself is seen. */
export type Want<T> = { item: T; x: number; y: number; h: number; rank: number; /** How far to the side it may be reached, and how long the line may get: a longer one explains nothing. */ far?: number; long?: number };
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

/** What is left between `from` and `to` beside everything that takes a place there, in stretches of at least `least`. */
export function gaps(holes: P2[], from: number, to: number, least: number): P2[] {
  const out: P2[] = [];
  let y = from;
  for (const [a, b] of [...holes, [to, to] as P2].sort((p, q) => p[0] - q[0])) { if (Math.min(a, to) - y >= least) out.push([y, Math.min(a, to)]); y = Math.max(y, b); }
  return out;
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

/** A line that climbs counts for more than a level one of the same length: it cuts across more of what lies between. */
const STEEP = 2.4;
const span = <T,>(s: Slot<T>, bin: Bin) => Math.hypot(s.x - bin.edge, (s.y - s.top - s.h) * STEEP);

/** A thing that stands behind the edge is reached by a line that turns back, over every reading in between. */
const over = <T,>(s: Slot<T>, bin: Bin, list: Slot<T>[]) => (bin.side ? s.x > bin.edge : s.x < bin.edge) ? list.filter(o => o !== s && o.top < Math.max(s.y, s.top) && o.top + o.h > Math.min(s.y, s.top + s.h)).length * 400 : 0;

export function arrange<T>(want: Want<T>[], bins: Bin[], gap: number, most: number, each = 6): Slot<T>[] {
  type Col = { b: Bin; list: Slot<T>[] };
  const got = bins.map((b): Col => ({ b, list: [] })), used = (g: Col) => g.list.reduce((a, s) => a + s.h + gap, 0);
  const fits = (g: Col, w: Want<T>) => g.list.length < each && used(g) + w.h <= g.b.to - g.b.from && Math.abs(w.x - g.b.edge) <= (w.far ?? Infinity);
  let n = 0;
  for (const w of [...want].sort((a, b) => b.rank - a.rank)) {
    if (n >= most) break;
    let best: Col | null = null, low = Infinity;
    for (const g of got) {
      if (!fits(g, w)) continue;
      const y = Math.min(g.b.to, Math.max(g.b.from + w.h, w.y)), cost = Math.hypot(w.x - g.b.edge, (w.y - y) * STEEP) + used(g) * 0.7;
      if (cost < low) { low = cost; best = g; }
    }
    if (!best) continue;
    best.list.push({ ...w, side: best.b.side, top: 0 }); n++;
  }
  const order = (g: Col) => { g.list.sort((a, b) => a.y - b.y); settle(g.list, g.b, gap); };
  got.forEach(order);
  // Two lines that cross are longer than the same two lines swapped, so making them shorter also untangles them.
  const total = (g: Col) => g.list.reduce((a, s) => a + span(s, g.b) + over(s, g.b, g.list), 0);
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
    // Whatever was swapped into a poor place may still find a better one elsewhere.
    for (const g of got) for (const s of [...g.list]) for (const o of got) {
      if (o === g || !g.list.includes(s) || !fits(o, s)) continue;
      const was = total(g) + total(o), there = { ...s, side: o.b.side }, here = [...g.list], other = [...o.list];
      g.list = g.list.filter(x => x !== s); o.list = [...o.list, there];
      settle(g.list, g.b, gap); order(o);
      if (total(g) + total(o) < was - 0.5) { better = true; continue; }
      g.list = here; o.list = other;
      settle(g.list, g.b, gap); settle(o.list, o.b, gap);
    }
  }
  // Whoever ends up too far away leaves, the least important first, and the others move closer.
  const lost = (g: Col) => g.list.filter(s => Math.hypot(s.x - g.b.edge, s.y - s.top - s.h) > (s.long ?? Infinity)).sort((a, b) => a.rank - b.rank)[0];
  for (const g of got) for (let s = lost(g); s; s = lost(g)) { g.list = g.list.filter(x => x !== s); order(g); }
  return got.flatMap(g => g.list);
}
