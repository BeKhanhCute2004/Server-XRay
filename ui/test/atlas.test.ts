import { describe, expect, it } from 'vitest';
import { atlas, sheet } from '../src/atlas';
import { type Machine, fleet, spotOf } from '../src/fleet';
import type { Talk } from '../src/types';
import { machine } from './fleet.test';

/** Machines that call each other every which way, in circles and past each other too. The same number gives the same ones. */
function some(seed: number, n: number): Machine[] {
  let s = seed * 7919 + 1;
  const dice = (k: number) => { s = (s * 48271) % 2147483647; return s % k; }, ip = (i: number) => `10.0.${i >> 8}.${(i & 255) + 1}`, ports = Array.from({ length: n }, () => Array.from({ length: 1 + dice(3) }, (_, k) => 8000 + k)), talks: Talk[][] = Array.from({ length: n }, () => []);
  for (let k = 0; k < n * 1.6; k++) {
    const a = dice(n), b = dice(n);
    if (a === b) continue;
    const port = ports[b][dice(ports[b].length)], open = dice(4), stuck = open ? 0 : dice(2);
    talks[a].push({ ip: ip(b), port, out: true, who: 'svc:client', open, past: open || stuck ? 0 : 1, stuck });
  }
  for (let k = 0; k < n / 2; k++) talks[dice(n)].push(k % 2 ? { ip: `203.0.113.${k + 1}`, port: 443, out: true, who: 'svc:client', open: 1 } : { ip: `192.168.7.${k + 1}`, port: 8000, out: false, who: 'port:tcp:public:8000', open: 1 });
  return ports.map((p, i) => machine(`may-${i}`, ip(i), { ports: p.map((x, k) => `${x} svc:srv${k}`), apps: ['svc:client'], talks: talks[i] }));
}
const FLEETS = [some(1, 2), some(2, 4), some(3, 7), some(4, 12), some(5, 30), some(6, 30)];

/** Points along M, C and H of a path. */
function walk(d: string): [number, number][] {
  const out: [number, number][] = [];
  let x = 0, y = 0;
  for (const [, c, rest] of d.matchAll(/([MCH])([^MCH]*)/g)) {
    const v = rest.trim().split(/[ ,]+/).map(Number);
    if (c === 'M') { [x, y] = v; out.push([x, y]); }
    if (c === 'H') { for (let k = 1; k <= 20; k++) out.push([x + ((v[0] - x) * k) / 20, y]); x = v[0]; }
    if (c === 'C') { for (let k = 1; k <= 20; k++) { const t = k / 20, u = 1 - t, f = (a: number, b: number, e: number, g: number) => u ** 3 * a + 3 * u * u * t * b + 3 * u * t * t * e + t ** 3 * g; out.push([f(x, v[0], v[2], v[4]), f(y, v[1], v[3], v[5])]); } [x, y] = [v[4], v[5]]; }
  }
  return out;
}

describe('the map as a drawing', () => {
  it.each(FLEETS.map((m, i) => [m.length, i, m] as const))('keeps %i machines apart and leads no wire behind one (%i)', (_, __, m) => {
    const f = fleet(m), p = sheet(f), hosts = p.under!;
    expect(hosts.length).toBe(f.spots.length);
    for (const [i, a] of hosts.entries()) for (const b of hosts.slice(i + 1)) expect(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, `${a.id} trên ${b.id}`).toBe(true);
    const lost = p.wires.flatMap(w => { const own = [spotOf(w.from), spotOf(w.to)]; return walk(w.d).flatMap(([x, y]) => hosts.filter(c => !own.includes(c.id!) && x > c.x + 1 && x < c.x + c.w - 1 && y > c.y + 1 && y < c.y + c.h - 1).map(c => `${w.from} > ${w.to} qua ${c.id}`)); });
    expect([...new Set(lost)]).toEqual([]);
    for (const w of p.wires) for (const [x, y] of walk(w.d)) expect(x > -20 && y > 0 && x < p.w + 20 && y < p.h, `${w.from} > ${w.to} ra ngoài giấy ở ${x},${y}`).toBe(true);
    // Every call is there, and what nobody answers has the colour of a warning.
    expect(p.wires.filter(w => w.severity === 'warn').length).toBe(f.calls.filter(c => c.stuck).reduce((n, c) => n + Math.max(1, c.by.length), 0));
  });
});

describe('the map as a scene', () => {
  it.each(FLEETS.map((m, i) => [m.length, i, m] as const))('stands %i machines side by side, each with its own things on it (%i)', (_, __, m) => {
    const f = fleet(m), w = atlas(f), ground = new Map(f.spots.map(s => [s.id, w.boxes.find(b => b.id === s.id)!])), list = [...ground.values()];
    for (const [i, a] of list.entries()) for (const b of list.slice(i + 1)) expect(Math.abs(a.x - b.x) >= (a.w + b.w) / 2 - 0.01 || Math.abs(a.z - b.z) >= (a.d + b.d) / 2 - 0.01, `${a.id} trên ${b.id}`).toBe(true);
    for (const b of w.boxes) { const g = ground.get(spotOf(b.id!))!; expect(Math.abs(b.x - g.x) + b.w / 2 <= g.w / 2 + 0.01 && Math.abs(b.z - g.z) + b.d / 2 <= g.d / 2 + 0.01, `${b.id} rơi khỏi máy`).toBe(true); }
    expect(w.links.length).toBe(f.ties.length + f.calls.reduce((n, c) => n + Math.max(1, c.by.length), 0));
    expect(w.pins.filter(p => p.tone === 'warn').length).toBe(f.calls.filter(c => c.stuck).length);
    expect(f.spots.every(s => w.tips.has(s.id))).toBe(true);
  });
  it('is empty when there is nothing', () => { expect([atlas(fleet([])).boxes.length, sheet(fleet([])).under!.length]).toEqual([0, 0]); });
});
