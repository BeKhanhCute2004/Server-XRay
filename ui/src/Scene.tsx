import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, type Ref } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Chapter } from './types';
import { MAX_LINKS, type Box, type Decal, type Link, type Pin, type Tone, type World } from './world';

export type Pose = { p: [number, number, number]; t: [number, number, number] };
export type Api = { go: (c: Chapter) => void; focus: (id: string) => void; dive: (id: string) => void; pose: () => Pose; bench: () => Promise<{ fps: number; worst: number; gpu: string; calls: number }> };
export type Palette = Record<Tone | 'bg' | 'line' | 'hot' | 'hotter', string>;
/** How this scene was reached: going deeper, coming back out (with the view that was left), or neither. */
export type Entry = { pose?: Pose; from: 'in' | 'out' | null };
type Props = {
  world: World; palette: Palette; lit: Set<string> | null; selected: string | null; chapter: Chapter; playing: boolean; entry: Entry; tag: string;
  onPick: (id: string | null) => void; onHover: (id: string | null, x: number, y: number) => void; hovered: string | null; api: Ref<Api>; labels: HTMLDivElement | null;
};

const UP = new THREE.Vector3(0, 1, 0);
/** Fixed parts of the machine stay visible; things that do not relate to the selection fade. */
const fixed = (id?: string) => !id || /^(#|part:|nic:|disk:|os$|net$|cpu$|mem$)/.test(id);
const faded = (lit: Set<string> | null, id?: string) => !!lit && !fixed(id) && !lit.has(id!);

function painter(p: Palette) {
  const c = new THREE.Color(), base = new THREE.Color(), bg = new THREE.Color(p.deck), hot = new THREE.Color(p.hot), hotter = new THREE.Color(p.hotter);
  return (tone: Tone, heat: number | undefined, dim: boolean) => {
    c.set(p[tone]);
    if (heat !== undefined) { if (heat < 0.5) c.lerp(hot, heat * 2); else c.copy(hot).lerp(hotter, heat * 2 - 1); }
    if (dim) c.lerp(bg, 0.85);
    return base.copy(c);
  };
}

type Touch = Pick<Props, 'onPick' | 'onHover'>;
/** The same mouse rules for every solid: things without an id let the pointer through. */
function hands(idOf: (i: number) => string | undefined, { onPick, onHover }: Touch) {
  return {
    onClick: (e: ThreeEvent<MouseEvent>) => {
      const id = idOf(e.instanceId!);
      if (!id || e.delta > 5) return;
      e.stopPropagation();
      onPick(id);
    },
    onPointerMove: (e: ThreeEvent<PointerEvent>) => {
      const id = idOf(e.instanceId!);
      if (!id || e.pointerType === 'touch' || e.buttons) return;
      e.stopPropagation();
      onHover(id, e.nativeEvent.offsetX, e.nativeEvent.offsetY);
    },
    onPointerOut: () => onHover(null, 0, 0),
  };
}

function Boxes({ items, palette, lit, glass, ...touch }: { items: Box[]; palette: Palette; lit: Set<string> | null; glass: boolean } & Touch) {
  const ref = useRef<THREE.InstancedMesh>(null!);
  const { invalidate, gl } = useThree();
  useLayoutEffect(() => {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion();
    items.forEach((b, i) => ref.current.setMatrixAt(i, m.compose(new THREE.Vector3(b.x, b.y + b.h / 2, b.z), q, new THREE.Vector3(b.w, b.h, b.d))));
    ref.current.instanceMatrix.needsUpdate = true;
    ref.current.computeBoundingSphere();
    gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [items, gl, invalidate]);
  useLayoutEffect(() => {
    const paint = painter(palette);
    items.forEach((b, i) => ref.current.setColorAt(i, paint(b.tone, b.heat, faded(lit, b.id))));
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
    invalidate();
  }, [items, palette, lit, invalidate]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, items.length]} castShadow={!glass} receiveShadow={!glass} renderOrder={glass ? 3 : 0} {...hands(i => items[i]?.id, touch)}>
      <boxGeometry />
      {glass ? <meshBasicMaterial transparent opacity={0.17} depthWrite={false} /> : <meshLambertMaterial polygonOffset polygonOffsetFactor={1} polygonOffsetUnits={1} />}
    </instancedMesh>
  );
}

function Cylinders({ world, palette, ...touch }: Pick<Props, 'world' | 'palette'> & Touch) {
  const ref = useRef<THREE.InstancedMesh>(null);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
    world.cyls.forEach((k, i) => {
      ref.current!.setMatrixAt(i, m.compose(new THREE.Vector3(k.x, k.y + k.h / 2, k.z), q, new THREE.Vector3(k.r, k.h, k.r)));
      ref.current!.setColorAt(i, c.set(palette[k.tone]));
    });
    ref.current.instanceMatrix.needsUpdate = true;
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
    ref.current.computeBoundingSphere();
  }, [world, palette]);
  if (!world.cyls.length) return null;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, world.cyls.length]} castShadow receiveShadow {...hands(i => world.cyls[i]?.id, touch)}>
      <cylinderGeometry args={[1, 1, 1, 40]} /><meshLambertMaterial />
    </instancedMesh>
  );
}

const CORNERS = [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1], [0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]];
const EDGES = [0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7];

const wire = (pos: number[], b: Box, grow = 0) => {
  for (const i of EDGES) { const k = CORNERS[i]; pos.push(b.x + (k[0] - 0.5) * (b.w + grow), b.y + k[1] * (b.h + grow / 2), b.z + (k[2] - 0.5) * (b.d + grow)); }
};

/** Ink outlines, the thing that makes the shapes read as drawn objects. */
function Outlines({ world, palette, lit }: Pick<Props, 'world' | 'palette' | 'lit'>) {
  const { invalidate } = useThree();
  const drawn = useMemo(() => world.boxes.filter(b => b.line !== false), [world]);
  const geo = useMemo(() => {
    const pos: number[] = [];
    for (const b of drawn) wire(pos, b);
    for (const k of world.cyls) for (const y of [k.y, k.y + k.h]) for (let i = 0; i < 40; i++)
      for (const j of [i, i + 1]) pos.push(k.x + Math.cos((j / 20) * Math.PI) * k.r * 1.003, y, k.z + Math.sin((j / 20) * Math.PI) * k.r * 1.003);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pos.length), 3));
    return g;
  }, [world, drawn]);
  useLayoutEffect(() => {
    const at = geo.getAttribute('color') as THREE.BufferAttribute, col = at.array as Float32Array;
    const c = new THREE.Color(), ink = new THREE.Color(palette.line), bg = new THREE.Color(palette.deck);
    let n = 0;
    for (const b of drawn) {
      if (b.line) c.set(palette[b.line]); else if (b.glass) c.set(palette[b.tone]).lerp(ink, 0.25); else c.copy(ink);
      if (faded(lit, b.id)) c.lerp(bg, 0.82);
      for (let i = 0; i < EDGES.length; i++) { col[n++] = c.r; col[n++] = c.g; col[n++] = c.b; }
    }
    while (n < col.length) { col[n++] = ink.r; col[n++] = ink.g; col[n++] = ink.b; }
    at.needsUpdate = true;
    invalidate();
  }, [geo, drawn, palette, lit, invalidate]);
  useEffect(() => () => geo.dispose(), [geo]);
  return <lineSegments geometry={geo} renderOrder={2} raycast={() => null}><lineBasicMaterial vertexColors /></lineSegments>;
}

/** A bright frame around whatever is under the mouse. */
function Cursor({ world, palette, id }: Pick<Props, 'world' | 'palette'> & { id: string | null }) {
  const { invalidate } = useThree();
  const geo = useMemo(() => {
    const pos: number[] = [];
    // Drawn a few times, a little larger each time, because lines are always one pixel wide.
    if (id) for (const b of world.boxes) if (b.id === id) for (const g of [0.03, 0.07, 0.11]) wire(pos, b, g);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    return g;
  }, [world, id]);
  useEffect(() => { invalidate(); return () => geo.dispose(); }, [geo, invalidate]);
  return <lineSegments geometry={geo} renderOrder={4} raycast={() => null} frustumCulled={false}><lineBasicMaterial color={palette.net} depthTest={false} transparent /></lineSegments>;
}

/** Every printed word shares one texture, so text costs a single draw call. */
function Decals({ world, palette, lit }: Pick<Props, 'world' | 'palette' | 'lit'>) {
  const { invalidate } = useThree();
  const made = useMemo(() => {
    const cv = document.createElement('canvas'), g = cv.getContext('2d')!;
    const font = (px: number) => { g.font = `600 ${px}px Inter, "Segoe UI", system-ui, sans-serif`; };
    type Slot = { t: string; px: number; u: number; v: number; w: number };
    const slots = new Map<string, Slot>(), used: { d: Decal; s: Slot }[] = [];
    let S = 2048;
    for (const d of world.decals) {
      const px = d.px ?? 46, unit = d.size / px;
      font(px);
      let t = d.text, w = g.measureText(t).width;
      if (w * unit > d.max) {
        // A first guess from the proportions, then letter by letter.
        t = t.slice(0, Math.max(1, Math.ceil((t.length * d.max) / (w * unit)) + 1));
        while (t.length > 1 && g.measureText(`${t}…`).width * unit > d.max) t = t.slice(0, -1);
        t = `${t.trimEnd()}…`;
        if (t.length < 3) continue;
        w = g.measureText(t).width;
      }
      const key = `${px} ${t}`;
      let s = slots.get(key);
      if (!s) slots.set(key, (s = { t, px, u: 0, v: 0, w: Math.ceil(w) + 6 }));
      if (s.w > S) S = 4096;
      used.push({ d, s });
    }
    // Shelves of equal height; the texture is only as tall as needed.
    let u = 0, v = 0, row = 0;
    for (const s of [...slots.values()].sort((a, b) => b.px - a.px)) {
      const h = Math.round(s.px * 1.26);
      if (u + s.w > S) { u = 0; v += row; row = 0; }
      s.u = u; s.v = v; u += s.w; row = Math.max(row, h);
    }
    const H = Math.min(4096, 2 ** Math.ceil(Math.log2(Math.max(64, v + row))));
    cv.width = S; cv.height = H;
    g.textBaseline = 'middle';
    g.fillStyle = '#fff';
    for (const s of slots.values()) { font(s.px); g.fillText(s.t, s.u + 3, s.v + s.px * 0.63); }
    const pos: number[] = [], uv: number[] = [], idx: number[] = [], who: Decal[] = [];
    for (const { d, s } of used) {
      const h0 = Math.round(s.px * 1.26);
      if (s.v + h0 > H) continue; // full: the mouse and the side panel still name it
      const unit = d.size / s.px, W = s.w * unit, T = h0 * unit, e = 0.012, n = pos.length / 3;
      const q = d.face === 'top' ? [[0, 0, T / 2], [W, 0, T / 2], [W, 0, -T / 2], [0, 0, -T / 2]] : [[0, -T / 2, 0], [W, -T / 2, 0], [W, T / 2, 0], [0, T / 2, 0]];
      for (const k of q) pos.push(d.x + k[0], d.y + k[1] + (d.face === 'top' ? e : 0), d.z + k[2] + (d.face === 'front' ? e : 0));
      const u0 = s.u / S, u1 = (s.u + s.w) / S, v0 = 1 - (s.v + h0) / H, v1 = 1 - s.v / H;
      uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
      idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
      who.push(d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(pos.length), 3));
    geo.setIndex(idx);
    const map = new THREE.CanvasTexture(cv);
    map.anisotropy = 8;
    return { geo, map, who };
  }, [world]);
  useLayoutEffect(() => {
    const at = made.geo.getAttribute('color') as THREE.BufferAttribute, col = at.array as Float32Array;
    const c = new THREE.Color(), under = new THREE.Color(), bg = new THREE.Color(palette.deck), white = new THREE.Color('#fff'), black = new THREE.Color('#10131a');
    // three keeps colours linear, which is what the contrast formula wants.
    const lum = (x: THREE.Color) => 0.2126 * x.r + 0.7152 * x.g + 0.0722 * x.b;
    made.who.forEach((d, i) => {
      const dark = lum(under.set(palette[d.on ?? 'deck'])) < 0.24;
      if (d.ink) { c.set(palette[d.ink]); if (dark) c.lerp(white, 0.35); } else c.copy(dark ? white : black);
      if (faded(lit, d.id)) c.lerp(bg, 0.7);
      for (let k = 0; k < 4; k++) c.toArray(col, (i * 4 + k) * 3);
    });
    at.needsUpdate = true;
    invalidate();
  }, [made, palette, lit, invalidate]);
  useEffect(() => () => { made.geo.dispose(); made.map.dispose(); }, [made]);
  return <mesh geometry={made.geo} renderOrder={1} raycast={() => null}><meshBasicMaterial map={made.map} transparent vertexColors depthWrite={false} side={THREE.DoubleSide} /></mesh>;
}

const curveOf = (l: Link) => {
  const a = new THREE.Vector3(...l.a), b = new THREE.Vector3(...l.b);
  if (l.flat) return new THREE.LineCurve3(a, b) as THREE.Curve<THREE.Vector3>;
  const rise = 1.2 + a.distanceTo(b) * 0.17, y = Math.max(a.y, b.y) + rise;
  return new THREE.CubicBezierCurve3(a, new THREE.Vector3(a.x + (b.x - a.x) * 0.15, y, a.z + (b.z - a.z) * 0.15), new THREE.Vector3(a.x + (b.x - a.x) * 0.85, y, a.z + (b.z - a.z) * 0.85), b);
};

/** Cables, and packets running along them. More open connections or bytes means more packets. */
function Links({ world, palette, lit, selected, playing }: Pick<Props, 'world' | 'palette' | 'lit' | 'selected' | 'playing'>) {
  const tubes = useRef<THREE.InstancedMesh>(null!), dots = useRef<THREE.InstancedMesh>(null!);
  const { invalidate } = useThree();
  const { segs, runs } = useMemo(() => {
    const segs: { p: THREE.Vector3; q: THREE.Vector3; l: Link; on: boolean }[] = [], runs: { curve: THREE.Curve<THREE.Vector3>; phase: number; speed: number; l: Link }[] = [];
    let free = 0;
    for (const l of world.links) {
      const on = selected !== null && (l.from === selected || l.to === selected);
      if (!l.flat && !on && (lit || free++ >= MAX_LINKS)) continue;
      const curve = curveOf(l), n = l.flat ? 1 : 16, pts = curve.getPoints(n);
      for (let i = 0; i < n; i++) segs.push({ p: pts[i], q: pts[i + 1], l, on });
      const k = Math.min(6, Math.ceil(l.flow)), len = curve.getLength();
      if (runs.length < 420) for (let i = 0; i < k; i++) runs.push({ curve, phase: i / k, speed: 4.2 / Math.max(3, len), l });
    }
    return { segs, runs };
  }, [world, lit, selected]);
  useLayoutEffect(() => {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), dir = new THREE.Vector3(), c = new THREE.Color(), bg = new THREE.Color(palette.deck);
    segs.forEach((s, i) => {
      dir.subVectors(s.q, s.p);
      const len = dir.length(), r = s.on ? 0.13 : s.l.flow ? 0.075 : 0.045;
      q.setFromUnitVectors(UP, dir.normalize());
      tubes.current.setMatrixAt(i, m.compose(s.p.clone().add(s.q).multiplyScalar(0.5), q, new THREE.Vector3(r, len + 0.02, r)));
      tubes.current.setColorAt(i, c.set(palette[s.l.tone]).lerp(bg, s.on ? 0 : s.l.flow ? 0.25 : 0.4));
    });
    tubes.current.instanceMatrix.needsUpdate = true;
    if (tubes.current.instanceColor) tubes.current.instanceColor.needsUpdate = true;
    runs.forEach((r, i) => dots.current.setColorAt(i, c.set(r.l.tone === 'store' ? palette.hot : palette.net)));
    if (dots.current.instanceColor) dots.current.instanceColor.needsUpdate = true;
    invalidate();
  }, [segs, runs, palette, invalidate]);
  const clock = useRef(0), last = useRef(0);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), v: new THREE.Vector3() }), []);
  useFrame(() => {
    const now = performance.now();
    if (playing) clock.current += Math.min(0.1, (now - last.current) / 1000);
    last.current = now;
    runs.forEach((r, i) => {
      r.curve.getPoint((r.phase + clock.current * r.speed) % 1, tmp.v);
      dots.current.setMatrixAt(i, tmp.m.makeTranslation(tmp.v.x, tmp.v.y, tmp.v.z));
    });
    dots.current.instanceMatrix.needsUpdate = true;
  });
  // About 30 frames a second is enough for moving packets, and nothing is drawn in a hidden tab.
  useEffect(() => {
    if (!playing || !runs.length) return;
    let used = performance.now();
    const touch = () => { used = performance.now(); }, on = ['pointermove', 'pointerdown', 'wheel', 'keydown'];
    on.forEach(e => addEventListener(e, touch, { passive: true }));
    // Left alone for a minute, it rests: a tool that stays open must not keep the graphics card busy.
    const t = setInterval(() => { if (!document.hidden && performance.now() - used < 60000) invalidate(); }, 33);
    return () => { clearInterval(t); on.forEach(e => removeEventListener(e, touch)); };
  }, [playing, runs, invalidate]);
  return (
    <>
      <instancedMesh key={`t${segs.length}`} ref={tubes} args={[undefined, undefined, Math.max(1, segs.length)]} count={segs.length} frustumCulled={false} raycast={() => null}>
        <boxGeometry /><meshLambertMaterial />
      </instancedMesh>
      <instancedMesh key={`d${runs.length}`} ref={dots} args={[undefined, undefined, Math.max(1, runs.length)]} count={runs.length} frustumCulled={false} raycast={() => null}>
        <sphereGeometry args={[0.2, 10, 8]} /><meshBasicMaterial />
      </instancedMesh>
    </>
  );
}

const MAX_PINS = 44;

/** Readings float above the scene as sharp HTML. Overlapping ones give way to the more important. */
function Pins({ world, lit, selected, chapter, host }: { world: World; lit: Set<string> | null; selected: string | null; chapter: Chapter; host: HTMLDivElement }) {
  const order = useMemo(() => {
    const inner: Pin[] = selected ? (world.members.get(selected) ?? []) : [];
    const base = lit ? world.pins.filter(p => p.id && lit.has(p.id)) : world.pins.filter(p => !p.chapter || p.chapter === chapter);
    return [...base, ...inner].sort((a, b) => b.rank - a.rank).slice(0, 120);
  }, [world, lit, selected, chapter]);
  const els = useRef<HTMLSpanElement[]>([]);
  const { invalidate } = useThree();
  useEffect(() => {
    els.current = Array.from({ length: MAX_PINS }, () => host.appendChild(document.createElement('span')));
    invalidate();
    return () => els.current.forEach(e => e.remove());
  }, [host, invalidate]);
  useEffect(() => { invalidate(); }, [order, invalidate]);
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera, size }) => {
    camera.updateMatrixWorld();
    const seen: number[][] = [];
    let n = 0;
    for (const p of order) {
      if (n >= els.current.length) break;
      v.set(p.x, p.y, p.z).project(camera);
      const x = ((v.x + 1) / 2) * size.width, y = ((1 - v.y) / 2) * size.height - 8, w = p.text.length * 7.6 + 18;
      if (v.z > 1 || x < 0 || x > size.width || y < 20 || y > size.height) continue;
      const b = [x - w / 2, y - 24, x + w / 2, y + 2];
      if (seen.some(s => b[0] < s[2] && b[2] > s[0] && b[1] < s[3] && b[3] > s[1])) continue;
      seen.push(b);
      const el = els.current[n++];
      if (el.textContent !== p.text) el.textContent = p.text;
      if (el.className !== p.tone) el.className = p.tone;
      el.style.transform = `translate(-50%,-100%) translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
      el.style.display = '';
    }
    for (let i = n; i < els.current.length; i++) els.current[i].style.display = 'none';
  });
  return null;
}

function Rig({ world, api, entry, tag }: Pick<Props, 'world' | 'api' | 'entry' | 'tag'>) {
  const { camera, gl, invalidate, size } = useThree();
  const cam = camera as THREE.PerspectiveCamera;
  const controls = useRef<OrbitControls>(null!);
  const bench = useRef(false);
  const fly = useRef<{ p0: THREE.Vector3; p1: THREE.Vector3; t0: THREE.Vector3; t1: THREE.Vector3; at: number } | null>(null);
  const calls = useRef(0);
  /** Someone has turned the view, so only a real change of size may frame it again. */
  const held = useRef(false);

  const move = (pos: THREE.Vector3, target: THREE.Vector3, now = false) => {
    if (now || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      cam.position.copy(pos); controls.current.target.copy(target); controls.current.update(); fly.current = null;
    } else fly.current = { p0: cam.position.clone(), p1: pos, t0: controls.current.target.clone(), t1: target, at: performance.now() };
    invalidate();
  };
  /** Fits a floor area in view from the front right, like an isometric drawing. */
  const frame = (c: Chapter, now = false) => {
    const z = world.zones[c] ?? world.zones.all, dir = (size.width < size.height ? new THREE.Vector3(1.3, 1.15, 0.6) : new THREE.Vector3(0.62, 0.95, 1)).normalize(), target = new THREE.Vector3(z.x, z.y, z.z);
    const right = new THREE.Vector3().crossVectors(UP, dir).normalize(), up = new THREE.Vector3().crossVectors(dir, right);
    const pts = world.boxes.filter(b => Math.abs(b.x - z.x) <= z.w / 2 && Math.abs(b.z - z.z) <= z.d / 2)
      .flatMap(b => CORNERS.map(k => new THREE.Vector3(b.x + (k[0] - 0.5) * b.w, b.y + k[1] * b.h, b.z + (k[2] - 0.5) * b.d)));
    // Room for the caption and buttons that lie over the lower edge.
    const half = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)), edge = (px: number, of: number) => Math.max(0.5, 1 - (2 * px) / of);
    const tx = half * (size.width / size.height) * edge(24, size.width), top = half * edge(20, size.height), low = half * edge(size.width < 700 ? 76 : 60, size.height), v = new THREE.Vector3();
    let dist = 40;
    // Real shapes rarely fill their bounding box, so centre on what is actually seen, then back off until it fits.
    for (let pass = 0; pass < 4; pass++) {
      let need = 0, l = 9, r = -9, lo = 9, hi = -9;
      for (const q of pts) {
        v.copy(q).sub(target);
        const x = v.dot(right), y = v.dot(up), near = v.dot(dir);
        need = Math.max(need, Math.abs(x) / tx + near, Math.abs(y) / (y > 0 ? top : low) + near);
        const deep = Math.max(1, dist - near);
        l = Math.min(l, x / deep); r = Math.max(r, x / deep); lo = Math.min(lo, y / deep); hi = Math.max(hi, y / deep);
      }
      if (pass === 3) { dist = need; break; }
      dist = pass ? dist : need;
      target.addScaledVector(right, ((l + r) / 2) * dist).addScaledVector(up, ((lo + hi - top + low) / 2) * dist);
      dist = need;
    }
    move(target.clone().add(dir.multiplyScalar(dist)), target, now);
  };
  useLayoutEffect(() => {
    const c = (controls.current = new OrbitControls(cam, gl.domElement)), f = () => invalidate(), hold = () => { held.current = true; };
    c.enableDamping = false; c.maxPolarAngle = Math.PI * 0.49; c.minDistance = 8; c.maxDistance = 900;
    c.addEventListener('change', f); c.addEventListener('start', hold);
    return () => { c.removeEventListener('change', f); c.removeEventListener('start', hold); c.dispose(); };
  }, [cam, gl, invalidate]);
  const wide = Math.round(size.width / 80), tall = Math.round(size.height / 8);
  const shown = useRef({ tag: '', wide: 0, tall: 0, w: 0, d: 0 });
  useLayoutEffect(() => {
    const was = shown.current, { w, d } = world.zones.all, calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const fresh = was.tag !== tag, grown = Math.abs(w - was.w) > was.w * 0.2 || Math.abs(d - was.d) > was.d * 0.2;
    // New numbers for the same place must not take away the view someone has turned to.
    if (!fresh && !grown && was.wide === wide && (held.current || was.tall === tall)) return invalidate();
    shown.current = { tag, wide, tall, w, d };
    if (fresh) held.current = !!entry.pose;
    if (fresh && entry.pose) {
      controls.current.target.fromArray(entry.pose.t); cam.position.fromArray(entry.pose.p); controls.current.update(); fly.current = null;
    } else frame('all', fresh || !fly.current);
    // Going in ends a little further away and settles closer; coming back does the opposite.
    if (fresh && entry.from && !calm) {
      const t = controls.current.target.clone(), p = cam.position.clone();
      cam.position.copy(t).add(p.clone().sub(t).multiplyScalar(entry.from === 'in' ? 1.5 : 0.62));
      move(p, t);
    }
    invalidate();
  }, [world, wide, tall, tag]); // eslint-disable-line

  useFrame(() => {
    const f = fly.current;
    if (!f || bench.current) return;
    const k = Math.min(1, (performance.now() - f.at) / 600), e = 1 - (1 - k) ** 3;
    cam.position.lerpVectors(f.p0, f.p1, e);
    controls.current.target.lerpVectors(f.t0, f.t1, e);
    controls.current.update();
    if (k < 1) invalidate(); else fly.current = null;
  });

  useImperativeHandle(api, () => ({
    go: c => { held.current = true; frame(c); },
    focus: id => {
      const p = world.at.get(id);
      if (!p) return;
      held.current = true;
      const target = new THREE.Vector3(p[0], p[1] - 1, p[2]), dir = cam.position.clone().sub(controls.current.target).normalize();
      const zone = Math.hypot(world.zones.all.w, world.zones.all.d);
      move(target.clone().add(dir.multiplyScalar(Math.min(zone * 1.1, Math.max(48, zone * 0.8)))), target);
    },
    dive: id => {
      const p = world.at.get(id);
      if (!p || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const target = new THREE.Vector3(p[0], p[1] - 0.6, p[2]), out = cam.position.clone().sub(controls.current.target);
      move(target.clone().add(out.multiplyScalar(0.45)), target);
    },
    pose: () => ({ p: cam.position.toArray(), t: controls.current.target.toArray() }),
    bench: () => new Promise(done => {
      const start = performance.now(), frames: number[] = [], p0 = cam.position.clone();
      let last = start;
      bench.current = true; fly.current = null;
      const tick = (now: number) => {
        if (now > last) frames.push(now - last);
        last = now;
        cam.position.copy(controls.current.target).add(p0.clone().sub(controls.current.target).applyAxisAngle(UP, ((now - start) / 5000) * Math.PI * 2));
        controls.current.update();
        invalidate();
        calls.current = Math.max(calls.current, gl.info.render.calls);
        if (now - start < 5000) return void requestAnimationFrame(tick);
        cam.position.copy(p0); controls.current.update(); invalidate(); bench.current = false;
        frames.sort((x, y) => x - y);
        const ctx = gl.getContext(), ext = ctx.getExtension('WEBGL_debug_renderer_info');
        done({
          fps: Math.round((frames.length * 1000) / frames.reduce((x, y) => x + y, 0)),
          worst: Math.round(1000 / frames[Math.floor(frames.length * 0.99)]),
          gpu: String(ctx.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : ctx.RENDERER)),
          calls: calls.current,
        });
      };
      requestAnimationFrame(tick);
    }),
  }));
  return null;
}

function Sun({ world }: { world: World }) {
  const ref = useRef<THREE.DirectionalLight>(null!);
  const { gl, invalidate } = useThree();
  const z = world.zones.all, r = Math.hypot(z.w, z.d) / 2 + 2;
  useLayoutEffect(() => {
    const l = ref.current, c = l.shadow.camera;
    l.position.set(z.x - r * 0.55, r * 1.5, z.z + r * 0.35);
    l.target.position.set(z.x, 0, z.z);
    l.target.updateMatrixWorld();
    c.left = c.bottom = -r; c.right = c.top = r; c.near = 1; c.far = r * 4;
    c.updateProjectionMatrix();
    // Nothing that casts a shadow moves, so the shadow is drawn once and reused.
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    invalidate();
  }, [world, z, r, gl, invalidate]);
  return <directionalLight ref={ref} intensity={2} castShadow shadow-mapSize={[2048, 2048]} shadow-bias={-0.0006} shadow-normalBias={0.05} />;
}

export default function Scene(p: Props) {
  const solid = useMemo(() => p.world.boxes.filter(b => !b.glass), [p.world]);
  const glass = useMemo(() => p.world.boxes.filter(b => b.glass), [p.world]);
  const z = p.world.zones.all, touch = { onPick: p.onPick, onHover: p.onHover };
  return (
    <Canvas frameloop="demand" shadows="percentage" dpr={[1, 2]} camera={{ fov: 20, near: 2, far: 2000 }} onPointerMissed={() => p.onPick(null)} onPointerLeave={() => p.onHover(null, 0, 0)}
      fallback={<p>Trình duyệt này không bật WebGL nên không vẽ được 3D.</p>}>
      <color attach="background" args={[p.palette.bg]} />
      <hemisphereLight args={['#ffffff', p.palette.ground, 1.9]} />
      <Sun world={p.world} />
      <mesh rotation-x={-Math.PI / 2} position={[z.x, -0.02, z.z]} receiveShadow raycast={() => null}>
        <planeGeometry args={[2000, 2000]} /><shadowMaterial opacity={0.16} />
      </mesh>
      <Boxes key={`s${solid.length}`} items={solid} palette={p.palette} lit={p.lit} glass={false} {...touch} />
      <Cylinders key={`c${p.world.cyls.length}`} world={p.world} palette={p.palette} {...touch} />
      <Outlines world={p.world} palette={p.palette} lit={p.lit} />
      <Decals world={p.world} palette={p.palette} lit={p.lit} />
      <Links world={p.world} palette={p.palette} lit={p.lit} selected={p.selected} playing={p.playing} />
      {glass.length > 0 && <Boxes key={`g${glass.length}`} items={glass} palette={p.palette} lit={p.lit} glass {...touch} />}
      <Cursor world={p.world} palette={p.palette} id={p.hovered} />
      <Rig world={p.world} api={p.api} entry={p.entry} tag={p.tag} />
      {p.labels && <Pins world={p.world} lit={p.lit} selected={p.selected} chapter={p.chapter} host={p.labels} />}
    </Canvas>
  );
}
