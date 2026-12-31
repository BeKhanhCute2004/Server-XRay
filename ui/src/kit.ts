import { type Box, type Cyl, type Decal, type Link, type Pin, type Tone, type V3, type World, shelf, sum } from './world';
import type { Severity } from './types';

/**
 * Building blocks for the scene of one place. Every such scene keeps the same compass:
 * the thing itself in the middle, network to the left, files and storage to the right,
 * resources in front, logs behind.
 */
export const tw = (s: string, size: number) => s.length * size * 0.6;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const BASE = 0.5;

export type Item = { label: string; sub?: string; id?: string; tone?: Tone; size?: number; heat?: number; severity?: Severity; tip?: string };
export type Section = { w: number; d: number; draw: (s: Stage, x: number, z: number) => void };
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
  plate(title: string, x: number, z: number, w: number, d: number, part?: string, severity?: Severity) {
    const id = part && `part:${part}`;
    this.boxes.push({ x, y: 0, z, w, h: BASE, d, tone: 'slab', id, line: mark(severity) });
    if (id) this.tips.set(id, `${title}: bấm để xem đủ`);
    this.text(title, x - w / 2 + 0.5, BASE, z + d / 2 - 0.75, 0.8, w - 0.8);
  }
  link(from: string, to: string, flow: number, tone: Tone = 'net') {
    const a = this.at.get(from), b = this.at.get(to);
    if (a && b) this.links.push({ a, b, from, to, flow, tone });
  }
  pin(text: string, x: number, y: number, z: number, tone: Pin['tone'] = 'plain', rank = 50, id?: string) {
    this.pins.push({ text, x, y, z, tone, rank, id });
  }
  done(): World {
    const xs = this.boxes.flatMap(b => [b.x - b.w / 2, b.x + b.w / 2]), zs = this.boxes.flatMap(b => [b.z - b.d / 2, b.z + b.d / 2]);
    const [l, r, k, f] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    return { boxes: this.boxes, cyls: this.cyls, decals: this.decals, pins: this.pins, links: this.links, hiddenLinks: 0, at: this.at, members: new Map(), tips: this.tips, zones: { all: { x: (l + r) / 2, y: 1, z: (k + f) / 2, w: r - l, d: f - k } } };
  }
}

type Opt = { maxW?: number; cap?: number; part?: string; total?: number; severity?: Severity };

/** Labelled blocks on a plate. Height says how much, colour says what kind. */
export function tiles(title: string, items: Item[], o: Opt = {}): Section | null {
  if (!items.length) return null;
  const cap = o.cap ?? 16, shown = items.slice(0, cap), more = (o.total ?? items.length) - shown.length;
  if (more > 0) shown.push({ label: `và ${more} mục khác`, id: o.part && `part:${o.part}`, tone: 'local' });
  const L = shelf(shown.map(item => ({ item, w: clamp(Math.max(tw(item.label, 0.6), tw(item.sub ?? '', 0.5)) + 0.7, 2.6, 9), d: item.sub ? 2 : 1.35 })), o.maxW ?? 17, 0.45);
  const w = Math.max(L.w, tw(title, 0.8)) + 1.2, d = L.d + 2.3;
  return {
    w, d,
    draw(s, x, z) {
      s.plate(title, x, z, w, d, o.part, o.severity);
      for (const c of L.cells) {
        const i = c.item, tone = i.tone ?? 'metal', h = 0.35 + (i.size ?? 0) * 2.4, cx = x + c.x - (w - 1.2 - L.w) / 2, cz = z - 0.6 + c.z;
        s.box({ x: cx, y: BASE, z: cz, w: c.w, h, d: c.d, tone, id: i.id, heat: i.heat, line: mark(i.severity) }, i.tip ?? [i.label, i.sub].filter(Boolean).join(', '));
        s.text(i.label, cx - c.w / 2 + 0.3, BASE + h, cz - (i.sub ? 0.38 : 0), 0.6, c.w - 0.45, { on: tone, id: i.id });
        if (i.sub) s.text(i.sub, cx - c.w / 2 + 0.3, BASE + h, cz + 0.48, 0.5, c.w - 0.45, { on: tone, id: i.id });
      }
    },
  };
}

/** Processes: a column each, taller with more RAM and redder with more CPU. */
export function columns(title: string, items: Item[], o: Opt & { tone?: Tone; glass?: boolean; lift?: number; none?: string } = {}): Section {
  const cap = o.cap ?? 24, shown = items.slice(0, cap), more = (o.total ?? items.length) - shown.length, tone = o.tone ?? 'slab', y0 = o.lift ?? 0;
  if (more > 0) shown.push({ label: `và ${more} nữa`, id: o.part && `part:${o.part}` });
  const L = shelf(shown.map(item => ({ item, w: clamp(Math.max(tw(item.label, 0.52), tw(item.sub ?? '', 0.46)) + 0.4, 2.1, 6), d: 3.1 })), o.maxW ?? 17, 0.5);
  const w = Math.max(L.w, tw(title, 0.8), 6) + 1.4, d = Math.max(L.d, 2) + 2.4, tall = Math.max(1.4, ...shown.map(i => 0.8 + (i.size ?? 0) * 4.4));
  return {
    w, d,
    draw(s, x, z) {
      s.box({ x, y: y0, z, w, h: BASE, d, tone, id: o.part && `part:${o.part}`, line: mark(o.severity) }, `${title}: bấm để xem đủ`);
      s.text(title, x - w / 2 + 0.5, y0 + BASE, z + d / 2 - 0.75, 0.8, w - 0.8, { on: tone });
      if (!shown.length) s.text(o.none ?? 'Không có tiến trình nào', x - w / 2 + 0.7, y0 + BASE, z - 0.6, 0.6, w - 1, { on: tone });
      for (const c of L.cells) {
        const i = c.item, h = 0.4 + (i.size ?? 0) * 4.4, cx = x + c.x, cz = z - 0.7 + c.z;
        s.box({ x: cx - c.w / 2 + 0.75, y: y0 + BASE, z: cz - 0.55, w: 1.2, h, d: 1.2, tone: i.tone ?? 'metal', heat: i.heat, id: i.id, line: mark(i.severity) }, i.tip ?? [i.label, i.sub].filter(Boolean).join(', '));
        s.text(i.label, cx - c.w / 2 + 0.15, y0 + BASE, cz + 0.6, 0.52, c.w, { on: tone, id: i.id });
        if (i.sub) s.text(i.sub, cx - c.w / 2 + 0.15, y0 + BASE, cz + 1.25, 0.46, c.w, { on: tone, id: i.id });
      }
      if (o.glass) s.boxes.push({ x, y: y0 + BASE, z: z - 0.7, w: w - 0.25, h: tall, d: d - 1.7, tone: 'container', glass: true });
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
  const n = plots.length, W = clamp(12 + Math.sqrt(n) * 5, 18, 58), D = W * 0.62;
  return {
    w: W + 1.2, d: D + 2.6,
    draw(s, x, z) {
      s.plate(title, x, z, W + 1.2, D + 2.6, 'entries');
      if (!n) s.text('Thư mục trống', x - W / 2, BASE, z - 0.6, 1, W);
      const all = sum(plots.map(p => p.v)), floor = all * (n <= 12 ? 0.022 : n <= 40 ? 0.007 : 0.0028);
      const list = plots.map(item => ({ item: item as Plot | null, v: Math.max(item.v, floor) }));
      if (more > 0) list.push({ item: null, v: Math.max(floor * 4, all * 0.01) });
      for (const c of treemap(list, x - W / 2, z - D / 2 - 0.7, W, D)) {
        const g = 0.09, w = Math.max(0.12, c.w - g * 2), d = Math.max(0.12, c.d - g * 2), cx = c.x + c.w / 2, cz = c.z + c.d / 2, p = c.item;
        if (!p) {
          s.box({ x: cx, y: BASE, z: cz, w, h: 0.3, d, tone: 'local', id: 'part:entries' }, `Còn ${more} mục nữa, bấm để xem danh sách`);
          continue;
        }
        const h = 0.35 + p.fresh * 2.6, top = BASE + h, size = clamp(Math.min(w / 7, d / 2.6), 0.42, 0.95);
        s.box({ x: cx, y: BASE, z: cz, w, h, d, tone: p.tone, id: p.id, line: mark(p.severity) }, p.tip);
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
/** One stick cut into parts of a whole, like a RAM module or a disk with its partitions. */
export function bar(title: string, segs: Seg[], total: number, o: { w?: number; part?: string; d?: number } = {}): Section {
  const W = o.w ?? 24, D = o.d ?? 2.4;
  return {
    w: W + 1.2, d: D + 2.7,
    draw(s, x, z) {
      s.plate(title, x, z, W + 1.2, D + 2.7, o.part);
      let at = x - W / 2;
      const cz = z - 0.75;
      for (const g of segs) {
        const w = Math.min((g.v / Math.max(1, total)) * W, x + W / 2 - at);
        if (w < 0.05) continue;
        s.box({ x: at + w / 2, y: BASE, z: cz, w: Math.max(0.05, w - 0.08), h: 1, d: D, tone: g.tone, glass: g.glass, id: g.id ?? (o.part && `part:${o.part}`) }, `${g.label}: ${g.sub ?? ''}`);
        const y = g.glass ? BASE + 0.02 : BASE + 1;
        if (w > 1.6) {
          s.text(g.label, at + 0.25, y, cz - 0.35, 0.58, w - 0.4, { on: g.glass ? 'slab' : g.tone });
          s.text(g.sub ?? '', at + 0.25, y, cz + 0.5, 0.52, w - 0.4, { on: g.glass ? 'slab' : g.tone });
        }
        at += w;
      }
    },
  };
}

/** A glass tank filled from the bottom, for "how full is it". */
export function tank(title: string, layers: Seg[], total: number, part?: string): Section {
  const H = 8, R = 3.2, w = Math.max(R + 1.4, tw(title, 0.8) + 1);
  return {
    w, d: R + 2.8,
    draw(s, x, z) {
      s.plate(title, x, z, w, R + 2.8, part);
      let y = BASE + 0.03;
      for (const l of layers) {
        const h = (l.v / Math.max(1, total)) * H;
        if (h < 0.02) continue;
        if (!l.glass) s.box({ x, y, z: z - 0.7, w: R - 0.2, h, d: R - 0.2, tone: l.tone, id: l.id, line: h > 0.3 ? undefined : false }, `${l.label}: ${l.sub}`);
        s.pin(`${l.label} ${l.sub}`, x + R / 2, y + h / 2 + 0.3, z - 0.7 + R / 2, l.tone === 'crit' ? 'crit' : l.tone === 'warn' ? 'warn' : 'plain', 80);
        y += h;
      }
      s.boxes.push({ x, y: BASE, z: z - 0.7, w: R, h: H, d: R, tone: 'metal', glass: true });
    },
  };
}

/** A standing screen with the last lines of a log. */
export function board(title: string, lines: { text: string; severity: Severity }[], part: string, W = 30): Section | null {
  if (!lines.length) return null;
  const H = lines.length * 0.86 + 2.3;
  return {
    w: W, d: 1.6,
    draw(s, x, z) {
      s.boxes.push({ x, y: 0, z, w: W * 0.6, h: 0.4, d: 1.6, tone: 'metal', id: `part:${part}` });
      s.box({ x, y: 0.4, z, w: W, h: H, d: 0.35, tone: 'chip', id: `part:${part}` }, `${title}: bấm để đọc đủ`);
      s.text(title, x - W / 2 + 0.6, 0.4 + H - 0.95, z + 0.18, 0.85, W - 1.2, { face: 'front', on: 'chip' });
      lines.forEach((l, i) => s.text(l.text, x - W / 2 + 0.6, 0.4 + H - 2.05 - i * 0.86, z + 0.18, 0.56, W - 1.2, { face: 'front', on: 'chip', ink: mark(l.severity), px: 30 }));
    },
  };
}

/** Layers of an image, oldest at the bottom, thicker when heavier. Returns the section and its height. */
export function layers(rows: { label: string; sub: string; v: number }[], w: number, d: number): { h: number; draw: Section['draw'] } {
  const max = Math.max(1, ...rows.map(r => r.v)), hs = rows.map(r => 0.22 + Math.sqrt(r.v / max) * 1);
  return {
    h: sum(hs) + rows.length * 0.06,
    draw(s, x, z) {
      let y = 0;
      rows.forEach((r, i) => {
        s.box({ x, y, z, w: w + 0.7, h: hs[i], d: d + 0.7, tone: i % 2 ? 'crate' : 'cache', id: 'part:layers' }, 'Các lớp của image: bấm để xem đủ');
        if (hs[i] > 0.42) s.text(`${r.label}  ${r.sub}`, x - w / 2, y + hs[i] / 2, z + d / 2 + 0.36, Math.min(0.5, hs[i] * 0.8), w, { face: 'front', on: i % 2 ? 'crate' : 'cache' });
        y += hs[i] + 0.06;
      });
    },
  };
}

/** Puts sections around the middle one. */
export function compose(s: Stage, p: { mid: Section; left?: (Section | null)[]; right?: (Section | null)[]; front?: (Section | null)[]; back?: (Section | null)[] }) {
  const G = 2.6, only = (l?: (Section | null)[]) => (l ?? []).filter((x): x is Section => !!x);
  p.mid.draw(s, 0, 0);
  const side = (list: Section[], dir: number) => {
    const D = sum(list.map(x => x.d)) + G * 0.6 * Math.max(0, list.length - 1);
    let z = -D / 2;
    for (const x of list) { x.draw(s, dir * (p.mid.w / 2 + G + x.w / 2), z + x.d / 2); z += x.d + G * 0.6; }
    return D;
  };
  const half = Math.max(p.mid.d, side(only(p.left), -1), side(only(p.right), 1)) / 2;
  const line = (list: Section[], dir: number) => {
    const W = sum(list.map(x => x.w)) + G * Math.max(0, list.length - 1);
    let x = -W / 2;
    for (const c of list) { c.draw(s, x + c.w / 2, dir * (half + G + c.d / 2)); x += c.w + G; }
  };
  line(only(p.front), 1);
  line(only(p.back), -1);
}
