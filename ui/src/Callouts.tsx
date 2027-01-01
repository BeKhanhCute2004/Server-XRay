import { useFrame, useThree } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { type Bin, type P2, type Slot, arrange, gaps, hull, reach } from './columns';
import type { Chapter } from './types';
import { type Tide, curveOf } from './solids';
import { MAX_LINKS, type Pin, type Tone, type World, textWidth } from './world';

type Props = { world: World; lit: Set<string> | null; selected: string | null; chapter: Chapter; host: HTMLDivElement; tide: Tide; onPick: (id: string | null) => void; onHover: (id: string | null, x: number, y: number) => void };
/** Width of a column, its distance from the edge of the stage, and the room between two readings. */
const COL = 176, OUT = 22, GAP = 14;
/** Below this width there is no room for columns, so the few that matter stand right above what they speak of. */
export const NARROW = 760;
const SVG = 'http://www.w3.org/2000/svg';
type Shown = { slot: Slot<Pin>; el: HTMLButtonElement; line: SVGPathElement; dot: SVGCircleElement; y: number };

const keyOf = (p: Pin) => `${p.id ?? ''}|${p.chapter ?? ''}|${p.text}`;
const say = (el: HTMLElement, p: Pin) => {
  const [b, s] = el.children;
  if (b.textContent !== p.text) b.textContent = p.text;
  if (s.textContent !== (p.sub ?? '')) s.textContent = p.sub ?? '';
};

export function Callouts({ world, lit, selected, chapter, host, tide, onPick, onHover }: Props) {
  const { invalidate } = useThree(), hands = useRef({ onPick, onHover }), shown = useRef(new Map<string, Shown>()), tags = useRef<HTMLSpanElement[]>([]), fresh = useRef(true), taken = useRef<number[][]>([]), rest = useRef(0), last = useRef({ eye: new THREE.Matrix4(), wide: 0 }), v = useMemo(() => new THREE.Vector3(), []), eye = useMemo(() => new THREE.Matrix4(), []);
  hands.current = { onPick, onHover };
  // While the mouse rests on something the columns stay as they are: what has nothing to do with it only steps back.
  const steady = useRef<Set<string> | null>(null);
  if (!selected) steady.current = lit;
  const about = steady.current;
  const want = useMemo(() => {
    // Looking at one part, only what stands in that part has something to say.
    const z = chapter === 'all' ? null : world.zones[chapter], near = (p: Pin) => !z || (Math.abs(p.x - z.x) <= z.w / 2 && Math.abs(p.z - z.z) <= z.d / 2);
    const base = about ? world.pins.filter(p => !p.slim && p.id && about.has(p.id)) : world.pins.filter(p => !p.slim && (!p.chapter || p.chapter === chapter) && near(p)), said = new Set(base.map(p => p.id));
    const names = [...(about ?? [])].filter(id => !world.names || world.names.has(id)).flatMap((id): Pin[] => { const p = world.at.get(id), t = world.tips.get(id)?.split('\n'); return p && t && !said.has(id) ? [{ text: t[0], sub: t[1], x: p[0], y: p[1], z: p[2], tone: 'plain', id, rank: 35 }] : []; });
    return [...base, ...names].sort((a, b) => b.rank - a.rank).slice(0, 60);
  }, [world, about, chapter]);
  /** Names that show up beside the things themselves, as long as the mouse is there. */
  const close = useMemo((): Pin[] => {
    if (!selected) return [];
    const seen = new Set<string>(), inner = (world.members.get(selected) ?? []).filter(p => !seen.has(p.text) && seen.add(p.text));
    const round = [...(lit ?? [])].flatMap((id): Pin[] => { const p = world.at.get(id), t = world.tips.get(id); return p && t && id !== selected ? [{ text: t.split('\n')[0], x: p[0], y: p[1], z: p[2], tone: 'name', id, rank: 70 }] : []; });
    return [...round, ...(inner.length > 1 ? inner : [])];
  }, [world, lit, selected]);

  const svg = useMemo(() => document.createElementNS(SVG, 'svg'), []);
  useEffect(() => {
    const all = shown.current;
    host.prepend(svg);
    tags.current = Array.from({ length: 24 }, () => host.appendChild(document.createElement('span')));
    invalidate();
    return () => { clearTimeout(rest.current); all.forEach(s => { s.el.remove(); s.line.remove(); s.dot.remove(); }); all.clear(); tags.current.forEach(t => t.remove()); svg.remove(); };
  }, [host, svg, invalidate]);
  useEffect(() => { fresh.current = true; invalidate(); }, [want, invalidate]);
  useEffect(() => { invalidate(); }, [close, lit, invalidate]);

  const drop = (k: string) => { const s = shown.current.get(k); if (!s) return; s.el.remove(); s.line.remove(); s.dot.remove(); shown.current.delete(k); };
  const add = (k: string, slot: Slot<Pin>): Shown => {
    const el = document.createElement('button'), line = document.createElementNS(SVG, 'path'), dot = document.createElementNS(SVG, 'circle'), id = slot.item.id;
    el.append(document.createElement('b'), document.createElement('small'));
    el.type = 'button';
    line.setAttribute('pathLength', '1'); dot.setAttribute('r', '3');
    if (id) {
      el.onclick = () => hands.current.onPick(id);
      el.onpointerenter = e => { if (e.pointerType !== 'touch') hands.current.onHover(id, -1e4, 0); };
      el.onpointerleave = () => hands.current.onHover(null, 0, 0);
    } else el.disabled = true;
    // They come in one after the other, from the top down.
    [el, line, dot].forEach(x => { x.style.animationDelay = `${Math.min(700, shown.current.size * 45)}ms`; });
    host.append(el); svg.append(line, dot);
    const s = { slot, el, line, dot, y: slot.top };
    shown.current.set(k, s);
    return s;
  };

  useFrame(({ camera, size }) => {
    // First the things themselves, then what there is to say about them.
    if (tide.value < 1) return;
    camera.updateMatrixWorld();
    const see = (x: number, y: number, z: number): P2 => { v.set(x, y, z).project(camera); return [((v.x + 1) / 2) * size.width, ((1 - v.y) / 2) * size.height]; };
    // A panel that opens leaves the camera where it is, yet everything stands elsewhere on the page.
    eye.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const still = eye.equals(last.current.eye) && size.width === last.current.wide, narrow = size.width < NARROW;
    if (!still && !fresh.current) { clearTimeout(rest.current); rest.current = window.setTimeout(() => { fresh.current = true; invalidate(); }, 160); }
    last.current.eye.copy(eye); last.current.wide = size.width;

    if (fresh.current) {
      fresh.current = false;
      taken.current = kept(host).map(r => [r.x0, r.y0, r.x1, r.y1]);
      // A server as a whole is told by its readings. Looking at one part, the panel beside it lists everything, so only what is near by is worth a line.
      const near = size.width * (chapter === 'all' ? 0.44 : 0.3), list = narrow ? [] : want.flatMap(p => { const [x, y] = see(p.x, p.y, p.z); return v.z > 1 || x < 4 || y < 4 || x > size.width - 4 || y > size.height - 4 ? [] : [{ item: p, x, y, h: p.sub ? 41 : 24, rank: p.rank, far: p.tone === 'plain' ? near : size.width * 0.56, long: p.tone === 'plain' ? near : undefined }]; });
      // The more there is to put right, the less is said about what is fine.
      const ill = list.filter(w => w.item.tone === 'crit' || w.item.tone === 'warn').length, fine = about || !ill ? Infinity : Math.max(3, 9 - ill);
      let told = 0;
      const few = list.filter(w => w.item.tone !== 'plain' || told++ < fine);
      const next = arrange(few, bins(world, (x, y, z) => { const p = see(x, y, z); return v.z > 1 ? [NaN, NaN] : p; }, size, host), GAP, size.height < 560 ? 8 : 12), keep = new Set(next.map(s => `${s.side}|${keyOf(s.item)}`));
      for (const k of [...shown.current.keys()]) if (!keep.has(k)) drop(k);
      for (const slot of [...next].sort((a, b) => a.top - b.top)) {
        const k = `${slot.side}|${keyOf(slot.item)}`, s = shown.current.get(k) ?? add(k, slot);
        s.slot = slot;
        s.el.className = `call ${slot.item.tone}${slot.side ? ' right' : ''}`;
        s.line.setAttribute('class', slot.item.tone); s.dot.setAttribute('class', slot.item.tone);
        say(s.el, slot.item);
      }
    }
    let moving = false;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    for (const { 1: s } of shown.current) {
      const { item: p, side, h } = s.slot, gap = s.slot.top - s.y, [x, y] = see(p.x, p.y, p.z), out = v.z > 1 || x < -20 || y < -20 || x > size.width + 20 || y > size.height + 20;
      s.y = calm || Math.abs(gap) < 0.4 ? s.slot.top : s.y + gap * 0.22;
      if (s.y !== s.slot.top) moving = true;
      const left = side ? size.width - OUT - COL : OUT, foot = Math.round(s.y + h) + 0.5, off = !!selected && !!lit && !(p.id && lit.has(p.id));
      s.el.style.transform = `translate(${left}px,${s.y.toFixed(1)}px)`;
      s.line.setAttribute('d', side ? `M${left + COL} ${foot}H${left}L${x.toFixed(1)} ${y.toFixed(1)}` : `M${left} ${foot}H${left + COL}L${x.toFixed(1)} ${y.toFixed(1)}`);
      s.dot.setAttribute('cx', x.toFixed(1)); s.dot.setAttribute('cy', y.toFixed(1));
      for (const e of [s.el, s.line, s.dot]) { e.classList.toggle('off', off || out); e.classList.toggle('on', !!selected && p.id === selected); }
    }
    if (moving) invalidate();

    // Beside the things themselves, the more important first, and none over another.
    const used = [...taken.current];
    let n = 0;
    for (const p of narrow ? [...close, ...want, ...world.pins.filter(p => p.slim)] : close) {
      if (n >= tags.current.length) break;
      const [x, y] = see(p.x, p.y, p.z), w = p.text.length * 7 + 14, b = [x - w / 2, y - 28, x + w / 2, y - 6];
      if (v.z > 1 || b[0] < 0 || b[2] > size.width || b[1] < 0 || y > size.height || used.some(u => b[0] < u[2] && b[2] > u[0] && b[1] < u[3] && b[3] > u[1])) continue;
      used.push(b);
      const el = tags.current[n++];
      if (el.textContent !== p.text) el.textContent = p.text;
      if (el.className !== p.tone) el.className = p.tone;
      el.style.transform = `translate(-50%,-100%) translate(${x.toFixed(1)}px,${(y - 7).toFixed(1)}px)`;
      el.style.display = '';
    }
    for (let i = n; i < tags.current.length; i++) tags.current[i].style.display = 'none';
  });
  return null;
}

/** The words and buttons that lie over the stage. */
const kept = (host: HTMLElement) => { const o = host.getBoundingClientRect(); return [...host.parentElement!.querySelectorAll('[data-keep]')].map(e => { const r = e.getBoundingClientRect(); return { x0: r.left - o.left, x1: r.right - o.left, y0: r.top - o.top, y1: r.bottom - o.top }; }).filter(r => r.x1 > r.x0); };

type See = (x: number, y: number, z: number) => P2;
/** What lies flat and carries the rest. */
const FLOOR = new Set<Tone>(['ground', 'slab', 'kernel', 'deck', 'board']);
/** The outline of everything a reading would cover: what stands there, every word, every cable, and the floors if they count. */
function outlines(world: World, see: See, floors: boolean): P2[][] {
  const out: P2[][] = [];
  const block = (x: number, y: number, z: number, w: number, h: number, d: number) => {
    const pts = [-0.5, 0.5].flatMap(i => [-0.5, 0.5].flatMap(k => (h ? [y, y + h] : [y]).map(at => see(x + i * w, at, z + k * d))));
    if (pts.every(p => Number.isFinite(p[0]))) out.push(hull(pts));
  };
  for (const b of world.boxes) if (floors || !FLOOR.has(b.tone)) block(b.x, b.y, b.z, b.w, b.h, b.d);
  for (const c of world.cyls) block(c.x, c.y, c.z, c.r * 2, c.h, c.r * 2);
  for (const t of world.decals) { const w = Math.min(t.max, textWidth(t.text, t.size)), up = t.face === 'front'; block(t.x + w / 2, up ? t.y - t.size / 2 : t.y, t.z, w, up ? t.size : 0, up ? 0 : t.size); }
  let busy = 0;
  for (const l of world.links) {
    if (!world.web && !l.flat && (!l.flow || busy++ >= MAX_LINKS)) continue;
    const pts = curveOf(l).getPoints(l.flat ? 1 : 16).map(p => see(p.x, p.y, p.z));
    for (let i = 1; i < pts.length; i++) if (Number.isFinite(pts[i - 1][0]) && Number.isFinite(pts[i][0])) out.push([pts[i - 1], pts[i]]);
  }
  return out;
}

/** The free stretches of both columns: below the title, above whatever lies at the foot of the stage, and beside everything in the scene. */
function bins(world: World, see: See, size: { width: number; height: number }, host: HTMLElement): Bin[] {
  const keep = kept(host);
  const cut = (floors: boolean) => {
    const all = outlines(world, see, floors);
    return ([0, 1] as const).flatMap((side): Bin[] => {
      const x0 = side ? size.width - OUT - COL - 10 : 0, x1 = side ? size.width : OUT + COL + 10, edge = side ? x0 + 10 : x1 - 10, own = keep.filter(r => r.x0 < x1 && r.x1 > x0);
      const from = Math.max(16, ...own.filter(r => r.y0 + r.y1 < size.height).map(r => r.y1 + 18)), to = Math.min(size.height - 18, ...own.filter(r => r.y0 + r.y1 >= size.height).map(r => r.y0 - 14));
      const holes = all.flatMap((h): P2[] => { const r = reach(h, x0, x1); return r ? [[r[0] - 8, r[1] + 8]] : []; });
      return gaps(holes, from, to, 41).map(([a, b]) => ({ side, edge, from: a, to: b }));
    });
  };
  const free = cut(true);
  // Seen from close by the model fills the stage. Then readings may stand on a floor of it, but never on anything else.
  return free.reduce((a, b) => a + b.to - b.from, 0) > size.height * 0.45 ? free : cut(false);
}

/** Cut to what fits, as the page does it. */
const fit = (g: CanvasRenderingContext2D, t: string, max: number) => { if (g.measureText(t).width <= max) return t; while (t.length > 1 && g.measureText(`${t}…`).width > max) t = t.slice(0, -1); return `${t.trimEnd()}…`; };

/** Copies the readings, which are part of the page, onto a picture of the scene. */
export function stamp(g: CanvasRenderingContext2D, host: HTMLElement) {
  const o = host.getBoundingClientRect(), font = (c: CSSStyleDeclaration) => { g.font = `${c.fontWeight} ${c.fontSize} ${c.fontFamily}`; g.fillStyle = c.color; };
  g.textBaseline = 'middle';
  for (const e of host.querySelectorAll('path')) { const c = getComputedStyle(e); if (e.classList.contains('off')) continue; g.strokeStyle = c.stroke; g.lineWidth = parseFloat(c.strokeWidth); g.stroke(new Path2D(e.getAttribute('d')!)); }
  for (const e of host.querySelectorAll('circle')) { if (e.classList.contains('off')) continue; g.fillStyle = getComputedStyle(e).fill; g.beginPath(); g.arc(Number(e.getAttribute('cx')), Number(e.getAttribute('cy')), 3, 0, 7); g.fill(); }
  g.textAlign = 'left';
  for (const e of host.querySelectorAll('.call :is(b,small)')) {
    if (e.parentElement!.classList.contains('off') || !e.textContent) continue;
    const r = e.getBoundingClientRect(), c = getComputedStyle(e);
    font(c);
    // The same halo as on the page, so that a line or an edge behind a word does not cut through it.
    g.strokeStyle = getComputedStyle(host).getPropertyValue('--halo') || c.backgroundColor; g.lineWidth = 4; g.lineJoin = 'round';
    const t = fit(g, e.textContent, r.width);
    g.strokeText(t, r.left - o.left, r.top - o.top + r.height / 2); g.fillText(t, r.left - o.left, r.top - o.top + r.height / 2);
  }
  g.textAlign = 'center';
  for (const e of host.querySelectorAll<HTMLElement>(':scope>span')) {
    if (e.style.display === 'none' || !e.textContent) continue;
    const r = e.getBoundingClientRect(), c = getComputedStyle(e), x = r.left - o.left, y = r.top - o.top;
    g.beginPath(); g.roundRect(x, y, r.width, r.height, Math.min(r.height / 2, parseFloat(c.borderTopLeftRadius) || 0));
    g.fillStyle = c.backgroundColor; g.fill();
    font(c); g.fillText(e.textContent, x + r.width / 2, y + r.height / 2 + 0.5);
  }
}
