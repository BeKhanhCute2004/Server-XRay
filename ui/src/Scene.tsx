import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, type Ref } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { Chapter } from './types';
import { Callouts, NARROW, stamp } from './Callouts';
import { Boxes, Cylinders, Rim, Shade, type Tide, lifts } from './solids';
import { MAX_LINKS, type Decal, type Link, type Tone, type V3, type World, type Zone, faded } from './world';

export type Pose = { p: [number, number, number]; t: [number, number, number] };
export type Api = {
  go: (c: Chapter, top?: boolean) => void; dive: (id: string) => void; pose: () => Pose; look: (p: Pose) => void;
  /** What is drawn right now. It follows the page a moment later, because the scene has a renderer of its own. */
  shows: () => World;
  /** The scene as it stands on screen, readings included, at twice the size. */
  shot: (labels: HTMLElement) => HTMLCanvasElement;
  bench: () => Promise<{ fps: number; worst: number; gpu: string; calls: number }>;
};
export type Palette = Record<Tone | 'panel' | 'text' | 'dim' | 'rule' | 'line' | 'hot' | 'hotter', string>;
/** How this scene was reached: going deeper, coming back out (with the view that was left), or neither. */
export type Entry = { pose?: Pose; from: 'in' | 'out' | null };
type Props = {
  world: World; palette: Palette; lit: Set<string> | null; /** The links to light, as FROM>TO, where being lit at both ends is not enough. */ way?: Set<string> | null; selected: string | null; chapter: Chapter; /** Seen from straight above. */ above: boolean; playing: boolean; entry: Entry; tag: string;
  /** Moves the camera so that these items fill the view. */
  focus: Set<string> | null;
  onPick: (id: string | null) => void; onHover: (id: string | null, x: number, y: number) => void; hovered: string | null; api: Ref<Api>; labels: HTMLDivElement | null;
  /** The graphics card took the scene away and did not give it back. */
  onLost: () => void;
  /** Drawing takes so long that moving around is no fun; told once, with frames per second. */
  onSlow: (fps: number) => void;
  /** The view has moved, so another scene may want to follow. */
  onPose?: () => void;
};

const UP = new THREE.Vector3(0, 1, 0);
const CORNERS = [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1], [0, 1, 0], [1, 1, 0], [1, 1, 1], [0, 1, 1]];

/** Text too small to read is only noise, so it fades out with distance and comes back when someone gets closer. */
const legible = (tall: { value: number }, tide: Tide) => (sh: { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string }) => {
  sh.uniforms.tall = tall; sh.uniforms.tide = tide;
  sh.vertexShader = `attribute float em; uniform float tall; uniform float tide; varying float seen;\n${sh.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nseen = smoothstep(6.5, 9.0, em * projectionMatrix[1][1] * tall * 0.5 / gl_Position.w) * smoothstep(0.72, 1.0, tide);')}`;
  sh.fragmentShader = `varying float seen;\n${sh.fragmentShader.replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.a *= seen;')}`;
};

/** Every printed word shares one texture, so text costs a single draw call. */
function Decals({ world, palette, lit, tide }: Pick<Props, 'world' | 'palette' | 'lit'> & { tide: Tide }) {
  const { invalidate, size } = useThree(), tall = useMemo(() => ({ value: 1 }), []), fade = useMemo(() => legible(tall, tide), [tall, tide]);
  useLayoutEffect(() => { tall.value = size.height; invalidate(); }, [tall, size.height, invalidate]);
  const made = useMemo(() => {
    const cv = document.createElement('canvas'), g = cv.getContext('2d')!;
    const font = (px: number) => { g.font = `500 ${px}px "IBM Plex Sans Condensed", "Segoe UI", system-ui, sans-serif`; };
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
    const pos: number[] = [], uv: number[] = [], em: number[] = [], idx: number[] = [], who: Decal[] = [];
    for (const { d, s } of used) {
      const h0 = Math.round(s.px * 1.26);
      if (s.v + h0 > H) continue; // full: the mouse and the side panel still name it
      const unit = d.size / s.px, W = s.w * unit, T = h0 * unit, e = 0.024, n = pos.length / 3;
      const q = d.face === 'top' ? [[0, 0, T / 2], [W, 0, T / 2], [W, 0, -T / 2], [0, 0, -T / 2]] : [[0, -T / 2, 0], [W, -T / 2, 0], [W, T / 2, 0], [0, T / 2, 0]];
      for (const k of q) pos.push(d.x + k[0], d.y + k[1] + (d.face === 'top' ? e : 0), d.z + k[2] + (d.face === 'front' ? e : 0));
      const u0 = s.u / S, u1 = (s.u + s.w) / S, v0 = 1 - (s.v + h0) / H, v1 = 1 - s.v / H;
      uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
      em.push(d.size, d.size, d.size, d.size);
      idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
      who.push(d);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('em', new THREE.Float32BufferAttribute(em, 1));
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
  return <mesh geometry={made.geo} renderOrder={1} raycast={() => null}><meshBasicMaterial map={made.map} transparent vertexColors depthWrite={false} side={THREE.DoubleSide} onBeforeCompile={fade} /></mesh>;
}

const within = (p: V3, z: Zone) => Math.abs(p[0] - z.x) <= z.w / 2 && Math.abs(p[2] - z.z) <= z.d / 2;
const curveOf = (l: Link) => {
  const a = new THREE.Vector3(...l.a), b = new THREE.Vector3(...l.b);
  if (l.flat) return new THREE.LineCurve3(a, b) as THREE.Curve<THREE.Vector3>;
  const rise = 1.2 + a.distanceTo(b) * 0.17, y = Math.max(a.y, b.y) + rise;
  return new THREE.CubicBezierCurve3(a, new THREE.Vector3(a.x + (b.x - a.x) * 0.15, y, a.z + (b.z - a.z) * 0.15), new THREE.Vector3(a.x + (b.x - a.x) * 0.85, y, a.z + (b.z - a.z) * 0.85), b);
};

/** Cables, and packets running along them. More open connections or bytes means more packets. */
function Links({ world, palette, lit, way, selected, playing, tide }: Pick<Props, 'world' | 'palette' | 'lit' | 'way' | 'selected' | 'playing'> & { tide: Tide }) {
  const tubes = useRef<THREE.InstancedMesh>(null!), dots = useRef<THREE.InstancedMesh>(null!);
  const { invalidate } = useThree();
  const { segs, runs } = useMemo(() => {
    const segs: { p: THREE.Vector3; q: THREE.Vector3; l: Link; on: boolean; thin: number }[] = [], runs: { curve: THREE.Curve<THREE.Vector3>; phase: number; speed: number; l: Link }[] = [];
    let free = 0;
    for (const l of world.links) {
      const on = world.web ? !!way?.has(`${l.from}>${l.to}`) : selected !== null ? l.from === selected || l.to === selected : !!lit && lit.has(l.from) && lit.has(l.to);
      if (world.web ? way && !on : !l.flat && !on && (lit || !l.flow || free++ >= MAX_LINKS)) continue;
      const curve = curveOf(l), n = l.flat ? (l.fade ? 8 : 1) : 16, pts = curve.getPoints(n);
      for (let i = 0; i < n; i++) segs.push({ p: pts[i], q: pts[i + 1], l, on, thin: l.fade ? Math.max(0, 1 - (l.fade === 'a' ? i : n - 1 - i) / 5) : 0 });
      const k = Math.min(6, Math.ceil(l.flow)), len = curve.getLength();
      if (runs.length < 420) for (let i = 0; i < k; i++) runs.push({ curve, phase: i / k, speed: 4.2 / Math.max(3, len), l });
    }
    return { segs, runs };
  }, [world, lit, way, selected]);
  useLayoutEffect(() => {
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), dir = new THREE.Vector3(), c = new THREE.Color(), bg = new THREE.Color(palette.deck), paper = new THREE.Color(palette.bg);
    segs.forEach((s, i) => {
      dir.subVectors(s.q, s.p);
      const len = dir.length(), r = s.on ? 0.1 : s.l.flow ? 0.05 : 0.035;
      q.setFromUnitVectors(UP, dir.normalize());
      tubes.current.setMatrixAt(i, m.compose(s.p.clone().add(s.q).multiplyScalar(0.5), q, new THREE.Vector3(r, len + 0.02, r)));
      tubes.current.setColorAt(i, c.set(palette[s.l.tone]).lerp(bg, s.on ? 0 : s.l.flow ? 0.25 : 0.4).lerp(paper, s.thin));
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
    // Nothing runs before both of its ends stand.
    tubes.current.visible = dots.current.visible = tide.value >= 1;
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
        <sphereGeometry args={[0.15, 10, 8]} /><meshBasicMaterial />
      </instancedMesh>
    </>
  );
}

/** Below this many frames a second, turning the scene feels stuck. */
const SLOW = 12;

function Rig({ world, api, entry, tag, chapter, above: up, focus, playing, onLost, onSlow, onPose, tide }: Pick<Props, 'world' | 'api' | 'entry' | 'tag' | 'chapter' | 'above' | 'focus' | 'playing' | 'onLost' | 'onSlow' | 'onPose'> & { tide: Tide }) {
  const { camera, gl, invalidate, size, advance } = useThree();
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
  /** Where the words over the scene stand. The line about the last scan comes a moment later, so its place is kept. */
  const corner = () => {
    const o = gl.domElement.getBoundingClientRect(), all = [...(gl.domElement.closest('.view')?.querySelectorAll('.plate > *') ?? [])].map(e => e.getBoundingClientRect()).filter(r => r.width > 0);
    return all.map((r, i) => ({ x0: r.left - o.left - 10, x1: r.right - o.left + 10, y0: r.top - o.top - 6, y1: r.bottom - o.top + (i === all.length - 1 && i < 2 ? 34 : 6) }));
  };
  /** Fits a floor area in view from the front right, like an isometric drawing, or from straight above, like a map. */
  const frame = (z: Zone, now = false, above = false) => {
    const dir = (above ? new THREE.Vector3(0, 1, 0.001) : size.width < size.height && !z.fixed ? new THREE.Vector3(1.3, 1.15, 0.6) : new THREE.Vector3(...(z.from ?? [0.62, 0.95, 1]))).normalize(), target = new THREE.Vector3(z.x, z.y, z.z);
    const right = new THREE.Vector3().crossVectors(UP, dir).normalize(), up = new THREE.Vector3().crossVectors(dir, right);
    const pts = world.boxes.filter(b => Math.abs(b.x - z.x) <= z.w / 2 && Math.abs(b.z - z.z) <= z.d / 2)
      .flatMap(b => CORNERS.map(k => new THREE.Vector3(b.x + (k[0] - 0.5) * b.w, b.y + k[1] * b.h, b.z + (k[2] - 0.5) * b.d)));
    // Room for the readings above and for the caption and buttons that lie over the lower edge.
    const half = Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)), edge = (px: number, of: number) => Math.max(0.5, 1 - (2 * px) / of);
    const slim = size.width < NARROW, tx = half * (size.width / size.height) * edge(slim ? 20 : Math.min(110, size.width * 0.07), size.width), top = half * edge(slim ? 34 : 48, size.height), low = half * edge(slim ? 60 : 40, size.height), v = new THREE.Vector3();
    let dist = 0;
    // Real shapes rarely fill their bounding box, so centre on what is actually seen, then back off until it fits.
    for (let pass = 0; pass < 4; pass++) {
      dist = 0;
      for (const q of pts) { v.copy(q).sub(target); const y = v.dot(up); dist = Math.max(dist, Math.abs(v.dot(right)) / tx + v.dot(dir), Math.abs(y) / (y > 0 ? top : low) + v.dot(dir)); }
      if (pass === 3) break;
      let l = 9, r = -9, lo = 9, hi = -9;
      for (const q of pts) {
        v.copy(q).sub(target);
        const x = v.dot(right), y = v.dot(up), deep = Math.max(1, dist - v.dot(dir));
        l = Math.min(l, x / deep); r = Math.max(r, x / deep); lo = Math.min(lo, y / deep); hi = Math.max(hi, y / deep);
      }
      target.addScaledVector(right, ((l + r) / 2) * dist).addScaledVector(up, ((lo + hi - top + low) / 2) * dist);
    }
    // The words in the corner stay free of shapes and lines. The scene moves into the room that is left on the right and below, and steps back when that is not enough.
    const words = corner();
    if (words.length) {
      const all = [...pts, ...world.links.filter(l => within(l.a, z) && within(l.b, z)).flatMap(l => curveOf(l).getPoints(10))].map(q => { v.copy(q).sub(target); return [v.dot(right), v.dot(up), v.dot(dir)]; });
      let best = { hits: Infinity, dist, x: 0, y: 0 };
      search: for (const k of [1, 1.03, 1.06, 1.09, 1.12, 1.15, 1.18]) {
        const far = dist * k; let r = -9, lo = 9;
        for (const [x, y, n] of all.slice(0, pts.length)) { r = Math.max(r, x / (far - n)); lo = Math.min(lo, y / (far - n)); }
        for (const part of [0, 0.35, 0.7, 1]) {
          const dx = Math.max(0, tx - r) * part, dy = Math.max(0, low + lo) * part; let hits = 0;
          for (const [x, y, n] of all) {
            const px = ((x / (far - n) + dx) / (half * (size.width / size.height)) + 1) * size.width / 2, py = (1 - (y / (far - n) - dy) / half) * size.height / 2;
            if (words.some(w => px > w.x0 && px < w.x1 && py > w.y0 && py < w.y1)) hits++;
          }
          if (hits < best.hits) best = { hits, dist: far, x: dx, y: dy };
          if (!hits) break search;
        }
      }
      dist = best.dist; target.addScaledVector(right, -best.x * dist).addScaledVector(up, best.y * dist);
    }
    move(target.clone().add(dir.multiplyScalar(dist)), target, now);
  };
  const told = useRef(onPose);
  told.current = onPose;
  useLayoutEffect(() => {
    const c = (controls.current = new OrbitControls(cam, gl.domElement)), f = () => { invalidate(); told.current?.(); }, hold = () => { held.current = true; };
    c.enableDamping = false; c.maxPolarAngle = Math.PI * 0.49; c.minDistance = 8; c.maxDistance = 900;
    c.addEventListener('change', f); c.addEventListener('start', hold);
    return () => { c.removeEventListener('change', f); c.removeEventListener('start', hold); c.dispose(); };
  }, [cam, gl, invalidate]);
  const swell = useRef<{ at: number; long: number } | null>(null);
  useFrame(() => {
    const s = swell.current;
    if (!s) return;
    tide.value = Math.min(1, (performance.now() - s.at) / s.long);
    if (tide.value < 1) invalidate(); else swell.current = null;
  }, -1);
  const wide = Math.round(size.width / 80), tall = Math.round(size.height / 8);
  const shown = useRef({ tag: '', wide: 0, tall: 0, w: 0, d: 0 });
  useLayoutEffect(() => {
    const was = shown.current, { w, d } = world.zones.all, calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const fresh = was.tag !== tag, grown = Math.abs(w - was.w) > was.w * 0.2 || Math.abs(d - was.d) > was.d * 0.2;
    // New numbers for the same place must not take away the view someone has turned to.
    if (!fresh && !grown && was.wide === wide && (held.current || was.tall === tall)) return invalidate();
    shown.current = { tag, wide, tall, w, d };
    if (fresh) held.current = !!entry.pose;
    // What is seen for the first time comes up in front of the eyes; what was left a moment ago is simply there again.
    if (fresh) { const wave = !calm && !entry.pose && entry.from !== 'out'; tide.value = wave ? 0 : 1; swell.current = wave ? { at: performance.now(), long: entry.from ? 700 : 1100 } : null; }
    if (fresh && entry.pose) {
      controls.current.target.fromArray(entry.pose.t); cam.position.fromArray(entry.pose.p); controls.current.update(); fly.current = null;
    } else frame(world.zones[chapter] ?? world.zones.all, fresh, up);
    // Going in ends a little further away and settles closer; coming back does the opposite.
    if (fresh && entry.from && !calm) {
      const t = controls.current.target.clone(), p = cam.position.clone();
      cam.position.copy(t).add(p.clone().sub(t).multiplyScalar(entry.from === 'in' ? 1.5 : 0.62));
      move(p, t);
    }
    invalidate();
  }, [world, wide, tall, tag]); // eslint-disable-line
  useLayoutEffect(() => {
    const at = [...(focus ?? [])].flatMap(id => (world.at.has(id) ? [world.at.get(id)!] : []));
    if (!at.length) return;
    const [x0, x1, z0, z1] = [0, 0, 2, 2].map((k, i) => (i % 2 ? Math.max(...at.map(p => p[k])) + 4 : Math.min(...at.map(p => p[k])) - 4));
    held.current = true;
    frame({ x: (x0 + x1) / 2, y: 1, z: (z0 + z1) / 2, w: x1 - x0, d: z1 - z0 });
  }, [focus, tag]); // eslint-disable-line

  useEffect(() => {
    // A driver may give the card back after a moment. If not, there is still the flat drawing.
    const el = gl.domElement;
    // For the tests, which count what stays behind on the graphics card.
    Object.assign(el, { held: gl.info.memory });
    let t = 0;
    const lost = () => { t = window.setTimeout(onLost, 3000); }, back = () => { clearTimeout(t); invalidate(); };
    el.addEventListener('webglcontextlost', lost); el.addEventListener('webglcontextrestored', back);
    return () => { clearTimeout(t); el.removeEventListener('webglcontextlost', lost); el.removeEventListener('webglcontextrestored', back); };
  }, [gl, onLost, invalidate]);

  // While packets move there is always a next frame to draw, so the time between two of them tells how fast this computer is.
  const pace = useRef({ last: 0, busy: 0, n: 0, told: false }), moving = useMemo(() => playing && world.links.some(l => l.flow > 0), [playing, world]);
  useFrame(() => {
    const now = performance.now(), w = pace.current, gap = now - w.last;
    w.last = now;
    if (moving && !w.told && !bench.current && gap < 1000) {
      w.busy += gap; w.n++;
      if (w.busy > 4000) { if ((w.n * 1000) / w.busy < SLOW) { w.told = true; onSlow(Math.round((w.n * 1000) / w.busy)); } w.busy = w.n = 0; }
    }
  });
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
    go: (c, above) => { held.current = true; frame(world.zones[c] ?? world.zones.all, false, above); },
    look: p => { held.current = true; move(new THREE.Vector3(...p.p), new THREE.Vector3(...p.t), true); },
    shot: host => {
      const el = gl.domElement, was = gl.getPixelRatio(), k = Math.max(2, was), cv = document.createElement('canvas'), g = cv.getContext('2d')!;
      gl.setPixelRatio(k); tide.value = 1; swell.current = null;
      // A whole frame at once, so that readings and shapes belong to the same moment.
      advance(performance.now());
      cv.width = el.width; cv.height = el.height;
      g.drawImage(el, 0, 0);
      gl.setPixelRatio(was);
      invalidate();
      g.scale(k, k);
      stamp(g, host);
      return cv;
    },
    dive: id => {
      const p = world.at.get(id);
      if (!p || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const target = new THREE.Vector3(p[0], p[1] - 0.6, p[2]), out = cam.position.clone().sub(controls.current.target);
      move(target.clone().add(out.multiplyScalar(0.45)), target);
    },
    pose: () => ({ p: cam.position.toArray(), t: controls.current.target.toArray() }),
    shows: () => world,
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

export default function Scene(p: Props) {
  const solid = useMemo(() => p.world.boxes.filter(b => !b.glass), [p.world]), glass = useMemo(() => p.world.boxes.filter(b => b.glass), [p.world]);
  // Only what is wrong wears a rim of its own; what is under the mouse gets one in the colour of a choice.
  const marked = useMemo(() => p.world.boxes.filter(b => b.line && !b.glass && !faded(p.lit, b.id)), [p.world, p.lit]), under = useMemo(() => (p.hovered ? p.world.boxes.filter(b => b.id === p.hovered && !b.glass) : []), [p.world, p.hovered]);
  const touch = { onPick: p.onPick, onHover: p.onHover }, tide = useMemo((): Tide => ({ value: 1 }), []), lift = useMemo(() => lifts(p.world), [p.world]), up = { tide, lift };
  return (
    <Canvas frameloop="demand" dpr={[1, 2]} flat camera={{ fov: 17, near: 2, far: 2000 }} onPointerMissed={() => p.onPick(null)} onPointerLeave={() => p.onHover(null, 0, 0)}>
      <color attach="background" args={[p.palette.bg]} />
      <hemisphereLight args={['#ffffff', p.palette.ground, 2.1]} />
      <directionalLight position={[-3, 8, 4]} intensity={1.15} />
      <Boxes key={`s${solid.length}`} items={solid} palette={p.palette} lit={p.lit} glass={false} {...up} {...touch} />
      <Cylinders key={`c${p.world.cyls.length}`} world={p.world} palette={p.palette} lit={p.lit} {...up} {...touch} />
      <Shade world={p.world} palette={p.palette} tide={tide} />
      <Rim items={marked} color={b => p.palette[b.line as Tone]} grow={0.06} tide={tide} />
      <Rim items={under} color={p.palette.net} />
      <Decals world={p.world} palette={p.palette} lit={p.lit} tide={tide} />
      <Links world={p.world} palette={p.palette} lit={p.lit} way={p.way} selected={p.selected} playing={p.playing} tide={tide} />
      {glass.length > 0 && <Boxes key={`g${glass.length}`} items={glass} palette={p.palette} lit={p.lit} glass {...up} {...touch} />}
      <Rig world={p.world} api={p.api} entry={p.entry} tag={p.tag} chapter={p.chapter} above={p.above} focus={p.focus} playing={p.playing} onLost={p.onLost} onSlow={p.onSlow} onPose={p.onPose} tide={tide} />
      {p.labels && <Callouts world={p.world} lit={p.lit} selected={p.selected} chapter={p.chapter} host={p.labels} tide={tide} {...touch} />}
    </Canvas>
  );
}
