import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { Palette } from './Scene';
import { type Box, type Link, type Tone, type World, faded } from './world';

/** Everything solid in a scene: rounded blocks, drums, glass, and the soft shade they leave on what they stand on. */
export type Touch = { onPick: (id: string | null) => void; onHover: (id: string | null, x: number, y: number) => void };

/** The way a cable takes. */
export const curveOf = (l: Link) => {
  const a = new THREE.Vector3(...l.a), b = new THREE.Vector3(...l.b);
  if (l.flat) return new THREE.LineCurve3(a, b) as THREE.Curve<THREE.Vector3>;
  const rise = 1.2 + a.distanceTo(b) * 0.17, y = Math.max(a.y, b.y) + rise;
  return new THREE.CubicBezierCurve3(a, new THREE.Vector3(a.x + (b.x - a.x) * 0.15, y, a.z + (b.z - a.z) * 0.15), new THREE.Vector3(a.x + (b.x - a.x) * 0.85, y, a.z + (b.z - a.z) * 0.85), b);
};

export function painter(p: Palette) {
  const c = new THREE.Color(), bg = new THREE.Color(p.deck), hot = new THREE.Color(p.hot), hotter = new THREE.Color(p.hotter);
  return (tone: Tone, heat: number | undefined, dim: boolean) => {
    c.set(p[tone]);
    if (heat !== undefined) { if (heat < 0.5) c.lerp(hot, heat * 2); else c.copy(hot).lerp(hotter, heat * 2 - 1); }
    if (dim) c.lerp(bg, 0.8);
    return c;
  };
}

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

/** A cube cut into thirds. The vertex shader pulls the outer thirds in to one small radius, so the edge looks the same on a box of any size. */
const cube = (() => {
  const g = new THREE.BoxGeometry(1, 1, 1, 3, 3, 3), p = g.getAttribute('position') as THREE.BufferAttribute, n = g.getAttribute('normal') as THREE.BufferAttribute, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    // Flat third: this axis does not lean. Outer third: it leans outwards.
    v.set(...([v.x, v.y, v.z].map(k => (Math.abs(k) > 0.4 ? Math.sign(k) : 0)) as [number, number, number])).normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  return g;
})();
export const EDGE = 0.1;

/** How far a scene has come up, 0 to 1: things grow out of what they stand on, in a wave from the front left to the back right. */
export type Tide = { value: number };
/** Each thing has the floor it grows from and its turn, so that a pile rises as one. */
const GROW = `attribute vec2 lift; uniform float tide;
  float grown(float y) { float t = clamp((tide - lift.y) / 0.42, 0.0, 1.0) - 1.0; return tide >= 1.0 ? y : lift.x + (y - lift.x) * (1.0 + 2.1 * t * t * t + 1.1 * t * t); }`;
const grow = 'transformed.y = (grown(transformed.y * length(instanceMatrix[1].xyz) + instanceMatrix[3].y) - instanceMatrix[3].y) / length(instanceMatrix[1].xyz);';
type Raw = { uniforms: Record<string, unknown>; vertexShader: string };
const rising = (tide: Tide) => (sh: Raw) => { sh.uniforms.tide = tide; sh.vertexShader = `${GROW}\n${sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${grow}`)}`; };

const round = (fat: number, tide?: Tide) => (sh: Raw) => {
  if (tide) sh.uniforms.tide = tide;
  sh.vertexShader = (tide ? `${GROW}\n` : '') + sh.vertexShader
    .replace('#include <beginnormal_vertex>', `vec3 lean = normal;
      vec3 dims = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      vec3 objectNormal = lean * dims;`)
    .replace('#include <begin_vertex>', `vec3 full = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
      float bend = min(${EDGE.toFixed(3)}, 0.45 * min(full.x, min(full.y, full.z)));
      vec3 transformed = (sign(position) * (full * 0.5 - bend + ${fat.toFixed(3)}) + normal * bend) / full;
      ${tide ? grow : ''}`);
};

const place = (b: Box, m: THREE.Matrix4) => m.compose(new THREE.Vector3(b.x, b.y + b.h / 2, b.z), new THREE.Quaternion(), new THREE.Vector3(b.w, b.h, b.d));

/** The floor and the turn of every solid. What lies flat is there from the start. */
export function lifts(world: World) {
  const under = floors(world), known = new Map<Box, [number, number]>(), { x, z, w, d } = world.zones.all;
  const turn = (px: number, pz: number) => 0.58 * Math.min(1, Math.max(0, 0.5 + 0.62 * ((px - x) / Math.max(1, w)) - 0.38 * ((pz - z) / Math.max(1, d))));
  const of = (b: Box): [number, number] => {
    const was = known.get(b);
    if (was) return was;
    const on = b.h > 0.26 || b.glass ? under(b.x, b.y, b.z) : null, base = on && on !== b && (on.h > 0.26 && on.w * on.d < 90) ? of(on) : null, l: [number, number] = base ?? [b.y, turn(b.x, b.z)];
    known.set(b, l);
    return l;
  };
  return { box: of, spot: (px: number, py: number, pz: number): [number, number] => { const on = under(px, py, pz); return on && on.h > 0.26 && on.w * on.d < 90 ? of(on) : [py, turn(px, pz)]; } };
}

export function Boxes({ items, palette, lit, glass, tide, lift, ...touch }: { items: Box[]; palette: Palette; lit: Set<string> | null; glass: boolean; tide: Tide; lift: ReturnType<typeof lifts> } & Touch) {
  const ref = useRef<THREE.InstancedMesh>(null!), { invalidate } = useThree(), shape = useMemo(() => cube.clone(), []), plain = useMemo(() => round(0, tide), [tide]);
  useLayoutEffect(() => { shape.setAttribute('lift', new THREE.InstancedBufferAttribute(new Float32Array(items.flatMap(b => lift.box(b))), 2)); }, [shape, items, lift]);
  useEffect(() => () => shape.dispose(), [shape]);
  useLayoutEffect(() => {
    const m = new THREE.Matrix4();
    items.forEach((b, i) => ref.current.setMatrixAt(i, place(b, m)));
    ref.current.instanceMatrix.needsUpdate = true;
    ref.current.computeBoundingSphere();
    invalidate();
  }, [items, invalidate]);
  useLayoutEffect(() => {
    const paint = painter(palette);
    items.forEach((b, i) => ref.current.setColorAt(i, paint(b.tone, b.heat, faded(lit, b.id))));
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
    invalidate();
  }, [items, palette, lit, invalidate]);
  return (
    <instancedMesh ref={ref} args={[shape, undefined, items.length]} renderOrder={glass ? 5 : 0} {...hands(i => items[i]?.id, touch)}>
      {glass ? <meshLambertMaterial key="g" transparent opacity={0.2} depthWrite={false} onBeforeCompile={plain} /> : <meshLambertMaterial key="s" onBeforeCompile={plain} />}
    </instancedMesh>
  );
}

export function Cylinders({ world, palette, lit, tide, lift, ...touch }: { world: World; palette: Palette; lit: Set<string> | null; tide: Tide; lift: ReturnType<typeof lifts> } & Touch) {
  const ref = useRef<THREE.InstancedMesh>(null), up = useMemo(() => rising(tide), [tide]);
  // The discs of one drive rise together, from what the lowest lies on.
  const turns = useMemo(() => new Float32Array(world.cyls.flatMap(k => lift.spot(k.x, Math.min(...world.cyls.filter(o => o.x === k.x && o.z === k.z).map(o => o.y)), k.z))), [world, lift]);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), paint = painter(palette);
    world.cyls.forEach((k, i) => {
      ref.current!.setMatrixAt(i, m.compose(new THREE.Vector3(k.x, k.y + k.h / 2, k.z), q, new THREE.Vector3(k.r, k.h, k.r)));
      ref.current!.setColorAt(i, paint(k.tone, undefined, faded(lit, k.id)));
    });
    ref.current.instanceMatrix.needsUpdate = true;
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
    ref.current.computeBoundingSphere();
  }, [world, palette, lit]);
  if (!world.cyls.length) return null;
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, world.cyls.length]} {...hands(i => world.cyls[i]?.id, touch)}>
      <cylinderGeometry args={[1, 1, 1, 48]}><instancedBufferAttribute attach="attributes-lift" args={[turns, 2]} /></cylinderGeometry><meshLambertMaterial onBeforeCompile={up} />
    </instancedMesh>
  );
}

/** What each thing stands on, so that its shade ends where that ends. */
function floors(world: World) {
  const tops = new Map<number, Box[]>(), key = (y: number) => Math.round(y * 50);
  for (const b of world.boxes) if (!b.glass) { const k = key(b.y + b.h), l = tops.get(k); if (l) l.push(b); else tops.set(k, [b]); }
  return (x: number, y: number, z: number) => {
    const under = (tops.get(key(y)) ?? []).filter(b => Math.abs(b.x - x) <= b.w / 2 && Math.abs(b.z - z) <= b.d / 2);
    return under.length ? under.reduce((a, b) => (a.w * a.d < b.w * b.d ? a : b)) : null;
  };
}

/** Soft shade worked out per pixel from the shape of each foot: no shadow map, the same on any graphics card, and nothing to redraw. */
export function Shade({ world, palette, tide }: { world: World; palette: Palette; tide: Tide }) {
  const { invalidate } = useThree();
  const geo = useMemo(() => {
    const at: number[] = [], foot: number[] = [], clip: number[] = [], look: number[] = [], under = floors(world);
    const add = (x: number, y: number, z: number, w: number, d: number, h: number, r: number) => {
      const f = under(x, y, z), c = f ? [f.x - f.w / 2 + EDGE, f.z - f.d / 2 + EDGE, f.x + f.w / 2 - EDGE, f.z + f.d / 2 - EDGE] : [-1e4, -1e4, 1e4, 1e4];
      // Close and dark where it touches, then long and faint away from the light.
      for (const [off, soft, dark] of [[0, 0.16 + Math.min(0.3, h * 0.12), 0.3], [Math.min(1.6, h * 0.42), 0.35 + Math.min(1.7, h * 0.55), 0.2]]) {
        at.push(x + off * 0.62, y + 0.014, z + off * 0.5); foot.push(w, d); clip.push(...c); look.push(soft, dark, r);
      }
    };
    for (const b of world.boxes) if (!b.glass && b.h > 0.1) add(b.x, b.y, b.z, b.w, b.d, b.h, EDGE);
    const low = new Map<string, (typeof world.cyls)[number] & { top: number }>();
    for (const k of world.cyls) { const id = `${k.x}|${k.z}`, was = low.get(id); if (!was) low.set(id, { ...k, top: k.y + k.h }); else { was.y = Math.min(was.y, k.y); was.top = Math.max(was.top, k.y + k.h); } }
    for (const k of low.values()) add(k.x, k.y, k.z, k.r * 2, k.r * 2, k.top - k.y, k.r);
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], 3));
    g.setIndex([0, 2, 1, 0, 3, 2]);
    g.setAttribute('at', new THREE.InstancedBufferAttribute(new Float32Array(at), 3));
    g.setAttribute('foot', new THREE.InstancedBufferAttribute(new Float32Array(foot), 2));
    g.setAttribute('clip', new THREE.InstancedBufferAttribute(new Float32Array(clip), 4));
    g.setAttribute('look', new THREE.InstancedBufferAttribute(new Float32Array(look), 3));
    g.instanceCount = at.length / 3;
    return g;
  }, [world]);
  const mat = useMemo(() => new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { ink: { value: new THREE.Color() }, force: { value: 1 }, tide },
    vertexShader: `attribute vec3 at; attribute vec2 foot; attribute vec4 clip; attribute vec3 look; varying vec2 p; varying vec2 world2; varying vec2 half2; varying vec4 edge; varying vec3 kind;
      void main() { half2 = foot * 0.5; p = position.xz * (half2 + look.x * 1.6); world2 = at.xz + p; edge = clip; kind = look; gl_Position = projectionMatrix * modelViewMatrix * vec4(at.x + p.x, at.y, at.z + p.y, 1.0); }`,
    fragmentShader: `uniform vec3 ink; uniform float force; uniform float tide; varying vec2 p; varying vec2 world2; varying vec2 half2; varying vec4 edge; varying vec3 kind;
      void main() {
        if (world2.x < edge.x || world2.y < edge.y || world2.x > edge.z || world2.y > edge.w) discard;
        float r = min(kind.z + kind.x * 0.4, min(half2.x, half2.y)); vec2 q = abs(p) - half2 + r;
        float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r, a = 1.0 - smoothstep(-kind.x, kind.x * 1.5, d);
        gl_FragColor = vec4(ink, a * a * kind.y * force * tide);
      }`,
  }), [tide]);
  useLayoutEffect(() => {
    const dark = new THREE.Color(palette.bg).getHSL({ h: 0, s: 0, l: 0 }).l < 0.4;
    mat.uniforms.ink.value.set(dark ? '#000' : '#1c2530'); mat.uniforms.force.value = dark ? 1.9 : 1;
    invalidate();
  }, [mat, palette, geo, invalidate]);
  useEffect(() => () => geo.dispose(), [geo]);
  useEffect(() => () => mat.dispose(), [mat]);
  return <mesh geometry={geo} material={mat} renderOrder={1} frustumCulled={false} raycast={() => null} />;
}

/** A rim around chosen things: their own shape, a little larger, seen from the inside. */
export function Rim({ items, color, grow = 0.09, tide }: { items: Box[]; color: string | ((b: Box) => string); grow?: number; tide?: Tide }) {
  const ref = useRef<THREE.InstancedMesh>(null), { invalidate } = useThree(), fat = useMemo(() => round(grow), [grow]);
  useFrame(() => { if (ref.current && tide) ref.current.visible = tide.value >= 1; });
  useLayoutEffect(() => {
    if (!ref.current) return;
    const m = new THREE.Matrix4(), c = new THREE.Color();
    items.forEach((b, i) => { ref.current!.setMatrixAt(i, place(b, m)); ref.current!.setColorAt(i, c.set(typeof color === 'string' ? color : color(b))); });
    ref.current.instanceMatrix.needsUpdate = true;
    if (ref.current.instanceColor) ref.current.instanceColor.needsUpdate = true;
    invalidate();
    return () => invalidate();
  }, [items, color, invalidate]);
  if (!items.length) return null;
  return (
    <instancedMesh key={items.length} ref={ref} args={[cube, undefined, items.length]} renderOrder={0} frustumCulled={false} raycast={() => null}>
      <meshBasicMaterial side={THREE.BackSide} onBeforeCompile={fat} />
    </instancedMesh>
  );
}
