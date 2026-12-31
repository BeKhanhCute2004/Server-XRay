import { type Box, type Cyl, type Decal, EDGE_, GAP, type Link, MAT, type Pin, SOLE, type Tone, type V3, type World, shelf, sum } from './world';
import type { Severity } from './types';

/**
 * Building blocks for the scene of one place. Every such scene keeps the same compass:
 * the thing itself in the middle, network to the left, files and storage to the right,
 * resources in front, logs behind. Like the whole server it lies on one base, area beside area, edges in line.
 */
export const tw = (s: string, size: number) => s.length * size * 0.6;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** How thick a tray is, the room its name takes in front, and the margin on the other sides. */
const TRAY = 0.24, HEAD = 1.5, SIDE = 0.6;

export type Item = { label: string; sub?: string; id?: string; tone?: Tone; size?: number; heat?: number; severity?: Severity; tip?: string };
/** Asks for a size and is given an area at least that large, by its centre. */
export type Section = { w: number; d: number; /** The same, laid out again for a wider area. */ wider?: (w: number) => Section | null; draw: (s: Stage, x: number, z: number, w: number, d: number) => void };
const mark = (s?: Severity): Tone | undefined => (s === 'crit' || s === 'warn' ? s : undefined);

export class Stage {
  boxes: Box[] = []; cyls: Cyl[] = []; decals: Decal[] = []; pins: Pin[] = []; links: Link[] = [];
  at = new Map<string, V3>(); tips = new Map<string, string>();

  box(b: Box, tip?: string) {
    this.boxes.push(b);
    if (b.id) {
      // The first drawing of a thing is the one that cables go to.
      if (!this.at.has(b.id)) this.at.set(b.id, [b.x, b.y + b.h, b.z]);
      if (tip && !this.tips.has(b.id)) this.tips.set(b.id, tip);
    }
  }
  text(text: string, x: number, y: number, z: number, size: number, max: number, o: Partial<Decal> = {}) {
    if (text) this.decals.push({ text, x, y, z, size, max, face: 'top', ...o });
  }
  /** An area with its name in front. A tray stands a little higher, for what is a thing of its own. */
  plate(title: string, x: number, z: number, w: number, d: number, part?: string, severity?: Severity, tray?: Tone, y = 0): number {
    const id = part && `part:${part}`, h = tray ? TRAY : MAT, top = y + h;
    this.boxes.push({ x, y, z, w, h, d, tone: tray ?? 'slab', id, line: mark(severity) });
    if (id) this.tips.set(id, `${title}: bấm để xem đủ`);
    this.text(title, x - w / 2 + SIDE - 0.1, top, z + d / 2 - 0.75, 0.8, w - 0.8, { on: tray });
    return top;
  }
  link(from: string, to: string, flow: number, tone: Tone = 'net') {
    const a = this.at.get(from), b = this.at.get(to);
    if (a && b) this.links.push({ a, b, from, to, flow, tone });
  }
  pin(text: string, sub: string | undefined, x: number, y: number, z: number, tone: Pin['tone'] = 'plain', rank = 50, id?: string) {
    this.pins.push({ text, sub, x, y, z, tone, rank, id });
  }
  done(): World {
    const xs = this.boxes.flatMap(b => [b.x - b.w / 2, b.x + b.w / 2]), zs = this.boxes.flatMap(b => [b.z - b.d / 2, b.z + b.d / 2]);
    const l = Math.min(...xs) - EDGE_, r = Math.max(...xs) + EDGE_, k = Math.min(...zs) - EDGE_, f = Math.max(...zs) + EDGE_, all = { x: (l + r) / 2, y: 1, z: (k + f) / 2, w: r - l, d: f - k };
    this.boxes.unshift({ x: all.x, y: -SOLE, z: all.z, w: all.w, h: SOLE, d: all.d, tone: 'board' });
    return { boxes: this.boxes, cyls: this.cyls, decals: this.decals, pins: this.pins, links: this.links, at: this.at, members: new Map(), tips: this.tips, zones: { all } };
  }
}

type Opt = { maxW?: number; cap?: number; part?: string; total?: number; severity?: Severity };

/** Labelled blocks in an area. Height says how much, colour says what kind. */
export function tiles(title: string, items: Item[], o: Opt = {}): Section | null {
  if (!items.length) return null;
  const cap = o.cap ?? 16, shown = items.slice(0, cap), more = (o.total ?? items.length) - shown.length;
  if (more > 0) shown.push({ label: `và ${more} mục khác`, id: o.part && `part:${o.part}`, tone: 'local' });
  const L = shelf(shown.map(item => ({ item, w: clamp(Math.max(tw(item.label, 0.6), tw(item.sub ?? '', 0.5)) + 0.7, 2.6, 9), d: item.sub ? 2 : 1.35 })), o.maxW ?? 17, 0.35);
  return {
    w: Math.max(L.w, tw(title, 0.8)) + SIDE * 2, d: L.d + HEAD + SIDE, wider: w => tiles(title, items, { ...o, maxW: w - SIDE * 2 }),
    draw(s, x, z, w, d) {
      const top = s.plate(title, x, z, w, d, o.part, o.severity), x0 = x - w / 2 + SIDE + L.w / 2, z0 = z + d / 2 - HEAD - L.d / 2;
      for (const c of L.cells) {
        const i = c.item, tone = i.tone ?? 'metal', h = 0.32 + (i.size ?? 0) * 2.2, cx = x0 + c.x, cz = z0 + c.z;
        s.box({ x: cx, y: top, z: cz, w: c.w, h, d: c.d, tone, id: i.id, heat: i.heat, line: mark(i.severity) }, i.tip ?? [i.label, i.sub].filter(Boolean).join('\n'));
        s.text(i.label, cx - c.w / 2 + 0.3, top + h, cz - (i.sub ? 0.38 : 0), 0.6, c.w - 0.45, { on: tone, id: i.id });
        if (i.sub) s.text(i.sub, cx - c.w / 2 + 0.3, top + h, cz + 0.48, 0.5, c.w - 0.45, { on: tone, id: i.id });
        if (mark(i.severity)) s.pin(i.label, i.sub, cx, top + h, cz, i.severity as 'crit' | 'warn', i.severity === 'crit' ? 90 : 80, i.id);
      }
    },
  };
}

/** Processes: a column each, taller with more RAM and redder with more CPU. */
export function columns(title: string, items: Item[], o: Opt & { tray?: Tone; glass?: boolean; lift?: number; none?: string } = {}): Section {
  const cap = o.cap ?? 24, shown = items.slice(0, cap), more = (o.total ?? items.length) - shown.length, on = o.tray;
  if (more > 0) shown.push({ label: `và ${more} nữa`, id: o.part && `part:${o.part}` });
  const L = shelf(shown.map(item => ({ item, w: clamp(Math.max(tw(item.label, 0.52), tw(item.sub ?? '', 0.46)) + 0.4, 2.1, 6), d: 3.2 })), o.maxW ?? 17, 0.4), tall = Math.max(1.4, ...shown.map(i => 0.8 + (i.size ?? 0) * 4.4));
  // A tray lies in its area with a rim around it.
  const rim = on && o.lift === undefined ? 0.45 : 0;
  return {
    w: Math.max(L.w, tw(title, 0.8), 6) + (SIDE + rim) * 2, d: Math.max(L.d, 2) + HEAD + SIDE + 0.5 + rim * 2, wider: o.lift === undefined ? w => columns(title, items, { ...o, maxW: w - (SIDE + rim) * 2 }) : undefined,
    draw(s, x, z, w, d) {
      if (rim) s.boxes.push({ x, y: 0, z, w, h: MAT, d, tone: 'slab' });
      const top = s.plate(title, x, z, w - rim * 2, d - rim * 2, o.part, o.severity, on, o.lift ?? (rim ? MAT : 0)), x0 = x - w / 2 + rim + SIDE + L.w / 2, z0 = z + d / 2 - rim - HEAD - L.d / 2;
      if (!shown.length) s.text(o.none ?? 'Không có tiến trình nào', x - w / 2 + rim + SIDE, top, z0, 0.6, w - 1, { on });
      for (const c of L.cells) {
        const i = c.item, h = 0.4 + (i.size ?? 0) * 4.4, cx = x0 + c.x, cz = z0 + c.z;
        s.box({ x: cx - c.w / 2 + 0.7, y: top, z: cz - 0.7, w: 1.2, h, d: 1.2, tone: i.tone ?? 'metal', heat: i.heat, id: i.id, line: mark(i.severity) }, i.tip ?? [i.label, i.sub].filter(Boolean).join('\n'));
        s.text(i.label, cx - c.w / 2 + 0.1, top, cz + 0.42, 0.52, c.w, { on, id: i.id });
        if (i.sub) s.text(i.sub, cx - c.w / 2 + 0.1, top, cz + 1.06, 0.46, c.w, { on, id: i.id });
        if (mark(i.severity)) s.pin(i.label, i.sub, cx - c.w / 2 + 0.7, top + h, cz - 0.7, i.severity as 'crit' | 'warn', i.severity === 'crit' ? 90 : 80, i.id);
      }
      if (o.glass) { const deep = d - rim * 2 - HEAD - 0.1; s.boxes.push({ x, y: top, z: z - d / 2 + rim + 0.15 + deep / 2, w: w - rim * 2 - 0.3, h: tall, d: deep, tone: 'container', glass: true }); }
    },
  };
}

export type Rack = { label: string; sub?: string; severity?: Severity; /** Not a machine, only a place to wait. */ bare?: boolean; cubes: Item[] };
/**
 * Machines with what runs on them. While there is room each block carries its name; when there are too many of them
 * they become small cubes, so that a glance still tells how many there are and how many of them are red.
 */
export function racks(title: string, list: Rack[], o: { part?: string; maxW?: number; severity?: Severity } = {}): Section {
  const named = sum(list.map(r => r.cubes.length)) <= 64, GAP_ = named ? 0.3 : 0.38, D = named ? 1.25 : 0.94;
  const wide = (i: Item) => (named ? clamp(tw(i.label, 0.56) + 0.6, 2, 7) : D);
  const trays = list.map(item => {
    const n = item.cubes.length, area = sum(item.cubes.map(i => (wide(i) + GAP_) * (D + GAP_)));
    const S = shelf(item.cubes.map(i => ({ item: i, w: wide(i), d: D })), Math.max(named ? 7.5 : 4, Math.sqrt(area * 2.2)), GAP_), w = Math.max(S.w, tw(item.label, 0.8), tw(item.sub ?? '', 0.54), 6) + 1;
    return { item: { ...item, S }, w, d: (n ? S.d : 1) + 2.75 };
  });
  const L = shelf(trays, o.maxW ?? 30, 0.7), deep = new Map<number, number>();
  // Trays of one row are equally deep, so that their names stand in one line.
  for (const c of L.cells) deep.set(c.z, Math.max(deep.get(c.z) ?? 0, c.d));
  return {
    w: Math.max(L.w, tw(title, 0.8), 9) + SIDE * 2, d: L.d + HEAD + SIDE, wider: w => racks(title, list, { ...o, maxW: w - SIDE * 2 }),
    draw(s, x, z, w, d) {
      const top = s.plate(title, x, z, w, d, o.part, o.severity), x0 = x - w / 2 + SIDE + L.w / 2, z0 = z + d / 2 - HEAD - L.d / 2, part = o.part && `part:${o.part}`;
      for (const c of L.cells) {
        const i = c.item, h = i.bare ? 0.12 : 0.5, cx = x0 + c.x, cz = z0 + c.z, dd = deep.get(c.z)!, y = top + h, on: Tone = i.bare ? 'local' : 'deck', left = cx - c.w / 2 + 0.5;
        s.boxes.push({ x: cx, y: top, z: cz, w: c.w, h, d: dd, tone: on, id: part, line: mark(i.severity) });
        s.text(i.label, left, y, cz + dd / 2 - 1.5, 0.8, c.w - 0.9, { on });
        if (i.sub) s.text(i.sub, left, y, cz + dd / 2 - 0.62, 0.54, c.w - 0.9, { on });
        if (mark(i.severity)) s.pin(i.label, i.sub, cx, y, cz, i.severity as 'crit' | 'warn', i.severity === 'crit' ? 95 : 85, part);
        for (const q of i.S.cells) {
          const p = q.item, px = left + i.S.w / 2 + q.x, pz = cz - dd / 2 + 0.5 + i.S.d / 2 + q.z, high = 0.1 + (p.size ?? 0.8) * 0.94, tone = mark(p.severity) ?? p.tone ?? 'metal';
          s.box({ x: px, y, z: pz, w: q.w, h: high, d: D, tone, id: p.id }, p.tip);
          if (named) s.text(p.label, px - q.w / 2 + 0.28, y + high, pz, 0.56, q.w - 0.4, { on: tone, id: p.id });
          if (mark(p.severity)) s.pin(p.label, p.sub, px, y + high, pz, p.severity as 'crit' | 'warn', p.severity === 'crit' ? 92 : 82, p.id);
        }
        if (!i.cubes.length) s.text('Không có gì ở đây', left, y, cz - dd / 2 + 0.95, 0.54, c.w - 0.9, { on });
      }
    },
  };
}

export type Plot = { label: string; /** What tells it apart from its neighbours, for when the whole name does not fit. */ short?: string; sub?: string; id: string; tone: Tone; v: number; fresh: number; severity?: Severity; tip: string; kids: { label: string; id: string; v: number; tip: string }[] };

type Cell<T> = { item: T; x: number; z: number; w: number; d: number };
/** Squarified treemap: fills the shorter side row by row while the cells get closer to squares. */
export function treemap<T>(items: { item: T; v: number }[], x: number, z: number, w: number, d: number): Cell<T>[] {
  const out: Cell<T>[] = [];
  let rest = items.filter(i => i.v > 0).sort((a, b) => b.v - a.v), total = sum(rest.map(i => i.v));
  while (rest.length && w > 0 && d > 0) {
    const short = Math.min(w, d), k = (w * d) / total;
    let s = 0, worst = Infinity, n = 0;
    for (const it of rest) {
      const next = s + it.v * k, r = Math.max((short * short * rest[0].v * k) / next ** 2, next ** 2 / (short * short * it.v * k));
      if (n && r > worst) break;
      s = next; worst = r; n++;
    }
    const thick = s / short;
    let at = 0;
    for (const it of rest.slice(0, n)) {
      const len = (it.v * k) / thick;
      out.push(w >= d ? { item: it.item, x, z: z + at, w: thick, d: len } : { item: it.item, x: x + at, z, w: len, d: thick });
      at += len;
    }
    if (w >= d) { x += thick; w -= thick; } else { z += thick; d -= thick; }
    total -= sum(rest.slice(0, n).map(i => i.v));
    rest = rest.slice(n);
  }
  return out;
}

/** A folder seen from above: bigger ground means more bytes, taller means changed more recently. */
export function city(title: string, plots: Plot[], more: number): Section {
  const n = plots.length, W0 = clamp(12 + Math.sqrt(n) * 5, 18, 58), D0 = W0 * 0.62;
  return {
    w: W0 + SIDE * 2, d: D0 + HEAD + SIDE,
    draw(s, x, z, w0, d0) {
      const base = s.plate(title, x, z, w0, d0, 'entries'), W = w0 - SIDE * 2, D = d0 - HEAD - SIDE, left = x - W / 2, back = z - d0 / 2 + SIDE;
      if (!n) s.text('Thư mục trống', left, base, z - 0.6, 1, W);
      const all = sum(plots.map(p => p.v)), floor = all * (n <= 12 ? 0.022 : n <= 40 ? 0.007 : 0.0028);
      const list = plots.map(item => ({ item: item as Plot | null, v: Math.max(item.v, floor) }));
      if (more > 0) list.push({ item: null, v: Math.max(floor * 4, all * 0.01) });
      for (const c of treemap(list, left, back, W, D)) {
        const g = 0.09, w = Math.max(0.12, c.w - g * 2), d = Math.max(0.12, c.d - g * 2), cx = c.x + c.w / 2, cz = c.z + c.d / 2, p = c.item;
        if (!p) {
          s.box({ x: cx, y: base, z: cz, w, h: 0.3, d, tone: 'local', id: 'part:entries' }, `Còn ${more} mục nữa, bấm để xem danh sách`);
          continue;
        }
        const h = 0.35 + p.fresh * 2.6, top = base + h, size = clamp(Math.min(w / 7, d / 2.6), 0.42, 0.95);
        s.box({ x: cx, y: base, z: cz, w, h, d, tone: p.tone, id: p.id, line: mark(p.severity) }, p.tip);
        if (mark(p.severity)) s.pin(p.label, p.sub, cx, top, cz, p.severity as 'crit' | 'warn', p.severity === 'crit' ? 90 : 80, p.id);
        // Folders inside this folder stand on its roof, sized the same way.
        const strip = size * (p.sub ? 2.5 : 1.45);
        const room = p.kids.length && w > 2.4 && d > strip + 1.3;
        if (room) for (const k of treemap(p.kids.map(item => ({ item, v: item.v })), cx - w / 2 + 0.2, cz - d / 2 + 0.2, w - 0.4, d - strip - 0.3)) {
          const kw = k.w - 0.14, kd = k.d - 0.14;
          if (kw < 0.15 || kd < 0.15) continue;
          s.box({ x: k.x + k.w / 2, y: top, z: k.z + k.d / 2, w: kw, h: 0.28, d: kd, tone: 'deck', id: k.item.id }, k.item.tip);
          if (kw > 1.5 && kd > 0.7) s.text(k.item.label, k.x + 0.25, top + 0.28, k.z + k.d / 2, clamp(kw / 9, 0.38, 0.6), kw - 0.25, { on: 'deck', id: k.item.id });
        }
        if (w > 1.3 && d > 0.62) {
          const lz = room || d > strip + 0.4 ? cz + d / 2 - strip + size * 0.55 : cz;
          s.text(p.short && tw(p.label, size) > w ? p.short : p.label, cx - w / 2 + 0.22, top, lz, size, w - 0.35, { on: p.tone, id: p.id });
          if (p.sub && d > strip) s.text(p.sub, cx - w / 2 + 0.22, top, lz + size * 1.15, size * 0.8, w - 0.35, { on: p.tone, id: p.id });
        }
      }
    },
  };
}

export type Seg = { label: string; v: number; tone: Tone; id?: string; glass?: boolean; sub?: string };
/** One stick cut into parts of a whole, like a RAM module or a disk with its partitions. What is free is the trough it lies in. */
export function bar(title: string, segs: Seg[], total: number, o: { w?: number; part?: string; d?: number } = {}): Section {
  const D = o.d ?? 2.4;
  return {
    w: (o.w ?? 24) + SIDE * 2, d: D + HEAD + SIDE + 0.4,
    draw(s, x, z, w0, d0) {
      const top = s.plate(title, x, z, w0, d0, o.part), W = w0 - SIDE * 2, cz = z + d0 / 2 - HEAD - 0.2 - D / 2, own = o.part && `part:${o.part}`;
      s.boxes.push({ x, y: top, z: cz, w: W + 0.4, h: 0.2, d: D + 0.4, tone: 'local', id: own });
      let at = x - W / 2;
      for (const g of segs) {
        const w = Math.min((g.v / Math.max(1, total)) * W, x + W / 2 - at);
        if (w < 0.05) continue;
        s.box({ x: at + w / 2, y: top + 0.2, z: cz, w: Math.max(0.05, w - 0.08), h: g.glass ? 0.14 : 0.8, d: D, tone: g.tone, glass: g.glass, id: g.id ?? own }, `${g.label}\n${g.sub ?? ''}`);
        const y = top + (g.glass ? 0.22 : 1), on: Tone = g.glass ? 'local' : g.tone;
        if (w > 1.6) {
          s.text(g.label, at + 0.25, y, cz - 0.35, 0.58, w - 0.4, { on });
          s.text(g.sub ?? '', at + 0.25, y, cz + 0.5, 0.52, w - 0.4, { on });
        }
        at += w;
      }
    },
  };
}

/** A glass tank filled from the bottom, for "how full is it". */
export function tank(title: string, layers: Seg[], total: number, part?: string): Section {
  const H = 6.5, R = 3.2;
  return {
    w: Math.max(R + 1.4, tw(title, 0.8) + SIDE * 2), d: R + HEAD + SIDE + 0.4,
    draw(s, x, z, w, d) {
      const top = s.plate(title, x, z, w, d, part), cz = z + d / 2 - HEAD - 0.2 - R / 2, cx = x - w / 2 + SIDE + 0.1 + R / 2;
      let y = top + 0.03;
      for (const l of layers) {
        const h = (l.v / Math.max(1, total)) * H;
        if (h < 0.02) continue;
        if (!l.glass) s.box({ x: cx, y, z: cz, w: R - 0.2, h, d: R - 0.2, tone: l.tone, id: l.id, line: h > 0.3 ? undefined : false }, `${l.label}\n${l.sub}`);
        s.pin(l.label, l.sub, cx + R / 2, y + h / 2, cz + R / 2, l.tone === 'crit' ? 'crit' : l.tone === 'warn' ? 'warn' : 'plain', 70 - layers.indexOf(l), l.id);
        y += h;
      }
      s.boxes.push({ x: cx, y: top, z: cz, w: R, h: H, d: R, tone: 'store', glass: true });
    },
  };
}

/** A standing screen with the last lines of a log. */
export function board(title: string, lines: { text: string; severity: Severity }[], part: string, W0 = 30): Section | null {
  if (!lines.length) return null;
  const H = lines.length * 0.86 + 2.3, y = 0.3;
  return {
    w: W0, d: 1.4,
    draw(s, x, z, W, d) {
      s.boxes.push({ x, y: 0, z, w: W, h: y, d, tone: 'local', id: `part:${part}` });
      s.box({ x, y, z, w: W - 0.6, h: H, d: 0.35, tone: 'chip', id: `part:${part}` }, `${title}\nbấm để đọc đủ`);
      s.text(title, x - W / 2 + 0.9, y + H - 0.95, z + 0.18, 0.85, W - 1.8, { face: 'front', on: 'chip' });
      lines.forEach((l, i) => s.text(l.text, x - W / 2 + 0.9, y + H - 2.05 - i * 0.86, z + 0.18, 0.56, W - 1.8, { face: 'front', on: 'chip', ink: mark(l.severity), px: 30 }));
    },
  };
}

/** Layers of an image, oldest at the bottom, thicker when heavier. Returns the section and its height. */
export function layers(rows: { label: string; sub: string; v: number }[], w: number, d: number): { h: number; draw: (s: Stage, x: number, z: number) => void } {
  const max = Math.max(1, ...rows.map(r => r.v)), hs = rows.map(r => 0.22 + Math.sqrt(r.v / max) * 1);
  return {
    h: MAT + sum(hs) + rows.length * 0.06,
    draw(s, x, z) {
      let y = MAT;
      rows.forEach((r, i) => {
        const tone: Tone = i % 2 ? 'local' : 'deck';
        s.box({ x, y, z, w, h: hs[i], d, tone, id: 'part:layers' }, 'Các lớp của image: bấm để xem đủ');
        if (hs[i] > 0.42) s.text(`${r.label}  ${r.sub}`, x - w / 2 + 0.4, y + hs[i] / 2, z + d / 2 + 0.01, Math.min(0.5, hs[i] * 0.8), w - 0.8, { face: 'front', on: tone });
        y += hs[i] + 0.06;
      });
    },
  };
}

const only = (l?: (Section | null | false)[]) => (l ?? []).filter((x): x is Section => !!x);
/** Puts areas around the middle one. Whatever is left over in a row or a column is shared out, so that every edge lines up. */
export function compose(s: Stage, p: { mid: Section; left?: (Section | null)[]; right?: (Section | null)[]; front?: (Section | null)[]; back?: (Section | null)[] }) {
  const fit = (c: Section, w: number) => (w > c.w + 0.5 ? c.wider?.(w) : null) ?? c, side = (l?: (Section | null)[]) => { const have = only(l), w = Math.max(0, ...have.map(x => x.w)); return have.map(c => fit(c, w)); };
  const left = side(p.left), right = side(p.right), gaps = (l: unknown[]) => GAP * Math.max(0, l.length - 1);
  const wide = (l: Section[]) => Math.max(0, ...l.map(x => x.w)), deep = (l: Section[]) => sum(l.map(x => x.d)) + gaps(l), long = (l: Section[]) => sum(l.map(x => x.w)) + gaps(l);
  const wl = wide(left), wr = wide(right), need = (wl && wl + GAP) + p.mid.w + (wr && wr + GAP), W = Math.max(need, long(only(p.front)), long(only(p.back)));
  const row = (l?: (Section | null)[]) => { const have = only(l), more = (W - long(have)) / Math.max(1, have.length); return have.map(c => ({ ...fit(c, c.w + more), w: c.w + more })); };
  const mw = p.mid.w + W - need, mid = fit(p.mid, mw), front = row(p.front), back = row(p.back), D = Math.max(mid.d, deep(left), deep(right));
  mid.draw(s, -W / 2 + (wl && wl + GAP) + mw / 2, 0, mw, D);
  const stack = (list: Section[], x: number, w: number) => {
    const more = (D - deep(list)) / list.length;
    let z = -D / 2;
    for (const c of list) { c.draw(s, x, z + (c.d + more) / 2, w, c.d + more); z += c.d + more + GAP; }
  };
  stack(left, -W / 2 + wl / 2, wl); stack(right, W / 2 - wr / 2, wr);
  const line = (list: Section[], dir: number) => {
    const d = Math.max(...list.map(x => x.d));
    let x = -W / 2;
    for (const c of list) { c.draw(s, x + c.w / 2, dir * (D / 2 + GAP + d / 2), c.w, d); x += c.w + GAP; }
  };
  if (front.length) line(front, 1);
  if (back.length) line(back, -1);
}
