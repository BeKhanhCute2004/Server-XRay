import { type Fleet, type Spot, columnsOf } from './fleet';
import { MAT, SOLE, type Tone, type V3, type World, shelf } from './world';
import { type Cell, type Ink, type Plan, type Wire, cut } from './plan';

/**
 * Several servers on one desk. Each is a small model with its doors on the left and what runs behind them to the right;
 * cables go from a program to the door it calls, so everything reads from left to right. The same layout serves the scene
 * and the flat drawing.
 */
type Tile = { id: string; label: string; tone: Tone; x: number; z: number; w: number; door: boolean };
/** `x` and `z` are the centre. */
export type Block = { s: Spot; x: number; z: number; w: number; d: number; tiles: Tile[] };
export type Desk = { blocks: Block[]; idle: number | null; w: number; d: number };

const PAD = 0.7, HEAD = 2.5, ROW = 1.4, TALL = 1.1, DOOR = 2.4, LANE = 1.4, BIG = 1, SMALL = 0.58, APP = 0.62, ALLEY = 4.4, BETWEEN = 1.4;
/** Up to this many machines the names on the model itself can be read, so nothing beside it has to repeat them. */
const FEW = 12;
const tw = (s: string, size: number) => s.length * size * 0.6;

/** One machine by itself, its name on the near side, or on the far side for the drawing. */
function block(s: Spot, far: boolean): Block {
  const deeps = [...new Set(s.apps.map(a => a.deep))].sort((a, b) => a - b);
  const cols: { w: number; list: Omit<Tile, 'x' | 'z' | 'w'>[] }[] = [];
  if (s.doors.length) cols.push({ w: DOOR, list: s.doors.map(d => ({ id: d.id, label: String(d.port), tone: 'chip', door: true })) });
  for (const k of deeps) { const l = s.apps.filter(a => a.deep === k); cols.push({ w: Math.min(6.4, Math.max(2.6, ...l.map(a => tw(a.label, APP) + 0.7))), list: l.map(a => ({ id: a.id, label: a.label, tone: a.kind as Tone, door: false })) }); }
  const rows = Math.max(0, ...cols.map(c => c.list.length)), inner = cols.reduce((n, c) => n + c.w, 0) + LANE * Math.max(0, cols.length - 1);
  const w = Math.max(inner, Math.min(11, Math.max(tw(s.name, BIG), tw(s.sub, SMALL))), 5) + PAD * 2, d = HEAD + (rows ? rows * ROW - (ROW - TALL) + PAD : 0.25), tiles: Tile[] = [], mid = (far ? 1 : -1) * (HEAD - (rows ? PAD : 0)) / 2;
  let x = -w / 2 + PAD;
  cols.forEach((c, i) => {
    // What calls others stands at the right edge, where the cables leave.
    if (i && i === cols.length - 1) x = w / 2 - PAD - c.w;
    c.list.forEach((t, k) => tiles.push({ ...t, x: x + c.w / 2, z: mid + (k - (c.list.length - 1) / 2) * ROW, w: c.w }));
    x += c.w + LANE;
  });
  return { s, x: 0, z: 0, w, d, tiles };
}

export function desk(f: Fleet, far = false): Desk {
  const by = new Map(f.spots.map(s => [s.id, block(s, far)])), { cols, idle } = columnsOf(f), blocks: Block[] = [];
  // A few machines in a row leave the screen half empty, so they stand further apart.
  const sheer = cols.reduce((n, c) => n + Math.max(...c.map(id => by.get(id)!.w)) + ALLEY, 0) / 2.6, fill = Math.max(1, ...cols.map(c => c.reduce((n, id) => n + by.get(id)!.d, 0))), gap = Math.min(3.4, Math.max(BETWEEN, (sheer - fill) / Math.max(1, Math.max(...cols.map(c => c.length), 2) - 1)));
  const deep = (l: string[]) => l.reduce((n, id) => n + by.get(id)!.d, 0) + gap * Math.max(0, l.length - 1);
  // A long column is folded into several side by side, or thirty web servers would make a strip nobody can read.
  const most = Math.max(26, Math.sqrt(f.spots.reduce((n, s) => n + by.get(s.id)!.d * 14, 0)) * 0.85);
  let x = 0;
  cols.forEach((c, i) => {
    const parts = Math.max(1, Math.ceil(deep(c) / most)), size = Math.ceil(c.length / parts);
    for (let k = 0; k < c.length; k += size) {
      const l = c.slice(k, k + size), w = Math.max(...l.map(id => by.get(id)!.w));
      let z = -deep(l) / 2;
      for (const id of l) { const b = by.get(id)!; blocks.push({ ...b, x: x + w / 2, z: z + b.d / 2 }); z += b.d + gap; }
      x += w + BETWEEN * 1.4;
    }
    const lanes = f.calls.filter(q => c.includes(q.from)).length;
    x += (i < cols.length - 1 ? ALLEY + Math.min(3.5, lanes * 0.22) : 0) - BETWEEN * 1.4;
  });
  const W = Math.max(x, 0);
  for (const b of blocks) b.x -= W / 2;
  const D = Math.max(0, ...blocks.map(b => b.z + b.d / 2));
  // Machines that talk to nobody wait in front.
  let front: number | null = null, foot = D, wide = W;
  if (idle.length) {
    const l = shelf(idle.map(id => ({ item: by.get(id)!, w: by.get(id)!.w, d: by.get(id)!.d })), Math.max(W, 48), BETWEEN);
    front = D + (blocks.length ? 3.6 : 0.8);
    for (const c of l.cells) blocks.push({ ...c.item, x: c.x - (W > l.w ? (W - l.w) / 2 : 0), z: front + l.d / 2 + c.z });
    foot = front + l.d; wide = Math.max(W, l.w);
  }
  return { blocks, idle: front, w: wide, d: D + foot };
}

/** What is wrong on the way, in the words of the one who calls. */
export const lost = (n: number) => (n > 1 ? `${n} lần gọi đang treo` : 'đang gọi mà không ai trả lời');
const IDLE = 'Không thấy nối với máy nào';

export function atlas(f: Fleet): World {
  const w: World = { boxes: [], cyls: [], decals: [], pins: [], links: [], at: new Map(), members: new Map(), tips: new Map(), zones: { all: { x: 0, y: 0.6, z: 0, w: 1, d: 1 } }, web: true, names: new Set() };
  const { blocks, idle } = desk(f), tile = new Map<string, Tile & { x: number; z: number; y: number }>(), base = new Map<string, Block & { y: number }>(), name = new Map(f.spots.map(s => [s.id, s.name]));
  const users = new Map(f.spots.map(s => [s.id, new Set(f.calls.filter(c => c.to === s.id).map(c => c.from)).size])), loved = [...users.keys()].filter(id => id !== 'out').sort((a, b) => users.get(b)! - users.get(a)!).slice(0, 3);
  for (const b of blocks) {
    const { s } = b, whole = s.kind === 'machine' && !s.m!.past, y = whole ? 0 : -SOLE + (s.kind === 'machine' ? 0.2 : 0.1), top = whole ? MAT : y, tone: Tone = s.kind === 'machine' ? 'slab' : 'local';
    // A server that is open stands there as a whole model; one from an old scan is only its floor plan, an address just a card.
    if (whole) { w.boxes.push({ x: b.x, y: -SOLE, z: b.z, w: b.w + 0.3, h: SOLE, d: b.d + 0.3, tone: 'board', id: s.id }, { x: b.x, y: 0, z: b.z, w: b.w, h: MAT, d: b.d, tone, id: s.id }); }
    else w.boxes.push({ x: b.x, y: -SOLE, z: b.z, w: b.w, h: y + SOLE, d: b.d, tone, id: s.id });
    const left = b.x - b.w / 2 + PAD - 0.1, front = b.z + b.d / 2;
    w.decals.push({ text: s.name, x: left, y: top, z: front - 1.62, size: BIG, face: 'top', max: b.w - PAD, on: tone, id: s.id }, { text: s.sub, x: left, y: top, z: front - 0.66, size: SMALL, face: 'top', max: b.w - PAD, on: tone, id: s.id });
    // The same sign as in the list of servers: red has something to be done at once, amber something to look at.
    if (s.severity === 'crit' || s.severity === 'warn') w.boxes.push({ x: b.x + b.w / 2 - 0.7, y: top, z: front - 0.7, w: 0.55, h: 0.24, d: 0.55, tone: s.severity, id: s.id });
    base.set(s.id, { ...b, y: top });
    for (const t of b.tiles) {
      const h = t.door ? 0.42 : 0.34, x = b.x + t.x, z = b.z + t.z;
      w.boxes.push({ x, y: top, z, w: t.w, h, d: TALL, tone: t.tone, id: t.id });
      w.decals.push({ text: t.label, x: x - t.w / 2 + 0.3, y: top + h, z, size: APP, face: 'top', max: t.w - 0.45, on: t.tone, id: t.id });
      w.at.set(t.id, [x, top + h, z]);
      tile.set(t.id, { ...t, x, z, y: top + h });
      w.tips.set(t.id, `${t.label}\n${t.door ? 'port ' : ''}trên ${s.name}`);
    }
    if (blocks.length > FEW) w.at.set(s.id, [b.x, top + 0.4, b.z]); else w.pins.push({ text: s.name, x: b.x, y: top, z: b.z, tone: 'name', id: s.id, rank: 20, slim: true });
    const bad = s.m?.snapshot.health.findings.filter(x => x.severity === s.severity).length ?? 0, sick = s.severity === 'crit' ? `${bad} chỗ cần xử lý ngay` : s.severity === 'warn' ? `${bad} chỗ nên xem` : '', n = users.get(s.id) ?? 0;
    w.tips.set(s.id, [s.name, s.sub, n && `${n} bên gọi tới`, sick].filter(Boolean).join('\n'));
    // The sheet has every name on it already, so beside it stand only the machines that most of the others need.
    if (blocks.length > FEW && n > 1 && loved.includes(s.id)) w.pins.push({ text: s.name, sub: `${n} bên gọi tới`, x: b.x, y: top, z: b.z - b.d / 2 + 0.4, tone: 'plain', id: s.id, rank: 30 + Math.min(20, n) });
  }
  if (blocks.length > FEW) w.names = new Set(base.keys());
  if (idle !== null) w.decals.push({ text: IDLE, x: -desk(f).w / 2, y: -SOLE, z: idle - 1.1, size: 0.8, face: 'top', max: 40, on: 'bg' });

  const edge = (id: string, side: -1 | 1): V3 => { const t = tile.get(id); if (t) return [t.x + (side * t.w) / 2 - side * 0.12, t.y, t.z]; const b = base.get(id)!; return [b.x + (side * b.w) / 2 - side * 0.3, b.y, b.z]; };
  for (const t of f.ties) if (tile.has(t.from) && tile.has(t.to)) w.links.push({ a: edge(t.from, 1), b: edge(t.to, -1), from: t.from, to: t.to, flow: t.count ? Math.log2(t.count + 1) : 0, tone: 'store', flat: true });
  for (const c of f.calls) {
    const by = c.by.length ? c.by : [c.from], tone: Tone = c.stuck ? 'warn' : c.open ? 'net' : 'store';
    for (const b of by) w.links.push({ a: edge(b, 1), b: edge(c.door, -1), from: b, to: c.door, flow: c.open ? Math.log2(c.open / by.length + 1) : 0, tone });
    if (c.stuck) { const p = edge(by[0], 1); w.pins.push({ text: `${name.get(c.from)} gọi ${name.get(c.to)}`, sub: `port ${c.port}, ${c.stuck > 1 ? lost(c.stuck) : 'không ai trả lời'}`, x: p[0], y: p[1], z: p[2], tone: 'warn', id: c.door, rank: 95 }); }
  }
  const x = blocks.flatMap(b => [b.x - b.w / 2, b.x + b.w / 2]), z = blocks.flatMap(b => [b.z - b.d / 2, b.z + b.d / 2]);
  if (blocks.length) { const [l, r, k, n] = [Math.min(...x) - 1, Math.max(...x) + 1, Math.min(...z) - 1, Math.max(...z) + 1]; w.zones.all = { x: (l + r) / 2, y: 0.4, z: (k + n) / 2, w: r - l, d: n - k, from: [(r - l) / (n - k) > 2 ? 0.5 : 0.3, 1.05, 1] }; }
  return w;
}

/** The same map as a drawing. One unit of the scene is this many pixels. */
const U = 26;
export function sheet(f: Fleet): Plan {
  const d = desk(f, true), cells: Cell[] = [], under: Cell[] = [], wires: Wire[] = [], left = Math.min(0, ...d.blocks.map(b => b.x - b.w / 2)), top = Math.min(0, ...d.blocks.map(b => b.z - b.d / 2)), at = new Map<string, Cell>();
  const px = (x: number) => Math.round((x - left) * U) + 24, pz = (z: number) => Math.round((z - top) * U) + 44, put = (c: Cell, to = cells) => { to.push(c); at.set(c.id!, c); return c; };
  const INK: Partial<Record<Tone, Ink>> = { chip: 'chip', service: 'service', container: 'container', process: 'process' }, home = new Map<string, Cell>(), rows: Cell[] = [];
  for (const b of d.blocks) {
    const w = Math.round(b.w * U), own = put({ id: b.s.id, x: px(b.x - b.w / 2), y: pz(b.z - b.d / 2), w, h: Math.round(b.d * U), label: cut(b.s.name, 15, w - 44), sub: cut(b.s.sub, 13, w - 24), ink: 'none', severity: 'ok', mark: b.s.severity, faint: b.s.kind !== 'machine' || !!b.s.m!.past }, under);
    home.set(b.s.id, own);
    if (d.idle === null || b.z < d.idle) rows.push(own);
    for (const t of b.tiles) { put({ id: t.id, x: px(b.x + t.x - t.w / 2), y: pz(b.z + t.z - TALL / 2), w: Math.round(t.w * U), h: Math.round(TALL * U), label: cut(t.label, 13.5, t.w * U - 18), ink: INK[t.tone] ?? 'metal', severity: 'ok', small: true }); home.set(t.id, own); }
  }
  // ---- Wires run between the machines, never behind one: they would seem to come out of it on the other side
  const cols: { l: number; r: number; list: Cell[]; busy: Map<number, number> }[] = [];
  for (const c of [...rows].sort((a, b) => a.x - b.x || a.y - b.y)) { const k = cols.find(o => c.x < o.r && c.x + c.w > o.l); if (k) { k.list.push(c); k.l = Math.min(k.l, c.x); k.r = Math.max(k.r, c.x + c.w); } else cols.push({ l: c.x, r: c.x + c.w, list: [c], busy: new Map() }); }
  cols.forEach(c => c.list.sort((a, b) => a.y - b.y));
  const curve = (x0: number, y0: number, x1: number, y1: number) => { const bow = Math.max(18, (x1 - x0) * 0.45); return `C${x0 + bow} ${y0} ${x1 - bow} ${y1} ${x1} ${y1}`; };
  /** Where to get through a column: above it, below it, or between two of its machines, whichever is nearest. */
  const pass = (c: (typeof cols)[number], want: number) => {
    const gaps = [...c.list.map((x, i) => ({ i, lo: i ? c.list[i - 1].y + c.list[i - 1].h : -1e6, hi: x.y })), { i: c.list.length, lo: c.list.at(-1)!.y + c.list.at(-1)!.h, hi: 1e6 }].filter(g => g.hi - g.lo > 14);
    const near = (g: (typeof gaps)[number]) => (want < g.lo ? g.lo - want : want > g.hi ? want - g.hi : 0), g = gaps.sort((a, b) => near(a) - near(b))[0], n = c.busy.get(g.i) ?? 0;
    c.busy.set(g.i, n + 1);
    return g.lo < -1e5 ? g.hi - 12 - n * 7 : g.hi > 1e5 ? g.lo + 12 + n * 7 : Math.min(g.hi - 6, Math.max(g.lo + 6, (g.lo + g.hi) / 2 + (n % 2 ? 1 : -1) * Math.ceil(n / 2) * 6));
  };
  let low = 0;
  const wire = (from: string, to: string, kind: Wire['kind'], count: number, severity?: Wire['severity']) => {
    const a = at.get(from)!, b = at.get(to)!, x0 = a.x + a.w, y0 = a.y + a.h / 2, x1 = b.x, y1 = b.y + b.h / 2, inside = home.get(from) === home.get(to);
    let path = `M${x0} ${y0}`, x = x0, y = y0;
    if (!inside && home.get(to)!.x < home.get(from)!.x + home.get(from)!.w) {
      // Back to a machine on the left: around the foot of everything between them.
      const l = home.get(to)!.x, r = home.get(from)!.x + home.get(from)!.w, foot = Math.max(...rows.filter(c => c.x < r && c.x + c.w > l).map(c => c.y + c.h)) + 16 + low++ * 7;
      path += `C${r + 34} ${y0} ${r + 34} ${foot} ${r} ${foot}H${l}C${l - 34} ${foot} ${l - 34} ${y1} ${x1} ${y1}`;
    } else {
      if (!inside) for (const c of cols.filter(c => c.l > home.get(from)!.x + home.get(from)!.w - 1 && c.r < home.get(to)!.x + 1).sort((p, q) => p.l - q.l)) {
        const t = ((c.l + c.r) / 2 - x) / (x1 - x), v = Math.round(pass(c, y + (y1 - y) * t));
        path += `${curve(x, y, c.l - 8, v)}H${c.r + 8}`; x = c.r + 8; y = v;
      }
      path += curve(x, y, x1, y1);
    }
    wires.push({ from, to, d: path, kind, count, severity });
  };
  for (const t of f.ties) if (at.has(t.from) && at.has(t.to)) wire(t.from, t.to, 'listens', t.count);
  for (const c of f.calls) for (const b of c.by.length ? c.by : [c.from]) wire(b, c.door, c.open || c.stuck ? 'connects' : 'uses', c.open, c.stuck ? 'warn' : undefined);
  const words = d.idle === null ? [] : [{ x: 24, y: pz(d.idle) - 14, text: IDLE, size: 16, bold: true }], foot = Math.max(120, ...under.map(c => c.y + c.h));
  return { w: Math.max(400, ...under.map(c => c.x + c.w)) + 24, h: foot + 40 + low * 7, under, cells, wires, words, frames: [], gauges: [] };
}
