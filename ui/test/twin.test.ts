import { expect, test } from 'vitest';
import { marksOf, twin } from '../src/twin';
import type { Snapshot, XNode } from '../src/types';
import { stress } from '../src/world';
import { session } from './sample';

const s = session.snapshot;

/** The same server after somebody worked on it: things gone, things new, things changed. */
function other(from: Snapshot): Snapshot {
  const c: Snapshot = structuredClone(from), service = c.nodes.find(n => n.id === 'svc:nginx.service') ?? c.nodes.find(n => n.kind === 'service')!;
  c.nodes = c.nodes.filter((n, i) => !['svc:redis-server.service', 'port:tcp:public:6379', 'ctr:log-shipper'].includes(n.id) && (c.nodes.length < 150 || i % 23));
  c.nodes.push({ ...service, id: 'svc:haproxy.service', label: 'haproxy' }, { ...service, id: 'proc:htop', kind: 'process', label: 'htop' });
  const box = c.nodes.find(n => n.id === 'ctr:shop-api') ?? c.nodes.find(n => n.kind === 'container')!;
  box.detail = { ...box.detail, image: 'shop-api:9.9' };
  c.nodes.filter(n => n.kind === 'mount').forEach(m => { m.detail.disk = m.detail.disk?.replace('vda', 'sda').replace('vdb', 'sdb'); });
  c.host = { ...c.host, hostname: 'web-02', cores: 8, core_pct: Array(8).fill(3), mem_total_kb: c.host.mem_total_kb * 2, nics: c.host.nics.slice(0, 1) };
  return c;
}

test('what differs is named on both sides, and what only comes and goes is not', () => {
  const m = marksOf(s, other(s)), of = (id: string) => m.find(x => x.id === id);
  expect([of('svc:redis-server.service')!.on, of('svc:haproxy.service')!.on, of('ctr:shop-api')!.on]).toEqual(['a', 'b', 'both']);
  expect(of('ctr:shop-api')!.say[1]).toBe('shop-api:9.9');
  expect(of('cpu')!.say).toEqual(['4 nhân', '8 nhân']);
  expect(of('port:tcp:public:6379')).toMatchObject({ label: 'Port 6379', say: [expect.stringContaining('chỉ có ở đây'), 'không có ở đây'] });
  expect(m.some(x => x.id.startsWith('proc:') || x.id.startsWith('peer:') || x.kind === 'mount' || x.id === 'os')).toBe(false);
  expect(marksOf(s, s)).toEqual([]);
});

test('a port on the address of its own machine is the same port on a machine with another address', () => {
  const at = (ip: string, more: string[] = []): Snapshot => ({ ...s, host: { ...s.host, addresses: [ip, '172.17.0.1'] }, nodes: [...s.nodes, ...[ip, ...more].map((a): XNode => ({ ...s.nodes.find(n => n.kind === 'port')!, id: `port:tcp:${a}:9200`, label: '9200/tcp' }))] });
  const one = at('10.0.0.5'), two = at('10.0.0.6'), t = twin(one, two);
  expect(marksOf(one, two)).toEqual([]);
  // A click still leads to what it is called there.
  expect([t.real[0].get('port:tcp:own1:9200'), t.real[1].get('port:tcp:own1:9200')]).toEqual(['port:tcp:10.0.0.5:9200', 'port:tcp:10.0.0.6:9200']);
  expect(t.a.at.has('port:tcp:own1:9200')).toBe(true);
  // Open towards the containers as well is a difference: every Docker host has that address, so it is not its own.
  expect(marksOf(one, at('10.0.0.6', ['172.17.0.1'])).map(m => [m.id, m.on])).toEqual([['port:tcp:172.17.0.1:9200', 'b']]);
});

test('a thing stands at the same place in both models', () => {
  for (const base of [s, stress(s, 200)]) {
    const b = other(base), t = twin(base, b), at = (w: typeof t.a) => [...w.at].filter(([id]) => !/^(nic:|mem|cpu)/.test(id)).map(([id, p]) => [id, p[0].toFixed(3), p[2].toFixed(3)].join(' ')).sort();
    expect(at(t.a)).toEqual(at(t.b));
    expect(t.a.zones.all).toEqual(t.b.zones.all);
    for (const w of [t.a, t.b]) expect(w.boxes.flatMap(o => [o.x, o.y, o.z, o.w, o.h, o.d]).every(Number.isFinite)).toBe(true);
    // And the other way round
    const back = twin(b, base);
    expect(back.marks.map(m => m.id).sort()).toEqual(t.marks.map(m => m.id).sort());
  }
});

test('only the edge of an empty place is drawn, and what is alone stands out', () => {
  const t = twin(s, other(s)), of = (w: typeof t.a, id: string) => w.boxes.filter(o => o.id === id);
  expect(of(t.b, 'svc:redis-server.service')).toHaveLength(4);
  expect(of(t.b, 'svc:redis-server.service').every(o => o.h < 0.1 && o.tone === 'net')).toBe(true);
  expect(of(t.a, 'svc:redis-server.service').some(o => o.tone === 'net' && o.h > 0.1)).toBe(true);
  expect(of(t.a, 'ctr:shop-api').some(o => o.line === 'net')).toBe(true);
  // Drives keep the names they have on their own machine.
  expect(t.a.decals.some(d => d.text === 'vda') && t.b.decals.some(d => d.text === 'sda') && !t.b.decals.some(d => d.text === 'vda')).toBe(true);
  // Faults that both have are nothing to compare, those of one side are.
  const sick = structuredClone(s), x = sick.nodes.find((n: XNode) => n.id === 'svc:nginx.service')!;
  Object.assign(x, { severity: 'crit', members: [] });
  const u = twin(s, sick);
  expect(u.marks).toEqual([expect.objectContaining({ id: 'svc:nginx.service', say: ['đang chạy', 'bị lỗi'], crit: [false, true] })]);
  expect(u.b.pins.map(p => p.tone)).toEqual(['crit']);
});
