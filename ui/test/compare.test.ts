import { expect, test } from 'vitest';
import { mark, merge } from '../src/compare';
import type { Change, Diff } from '../src/types';
import { build } from '../src/world';
import { session } from './sample';

const s = session.snapshot, svc = s.nodes.find(n => n.kind === 'service' && n.members.length)!, port = s.nodes.find(n => n.kind === 'port')!;
const change = (x: Partial<Change>): Change => ({ how: 'changed', group: 'service', id: null, title: '', before: '', after: '', at: null, severity: 'info', ...x });
const diff = (...changes: Change[]): Diff => ({ from: 1, to: 2, changes, meters: [], notes: [] });

test('what is gone comes back as a ghost, once', () => {
  const now = { ...s, nodes: s.nodes.filter(n => n.id !== svc.id), edges: s.edges.filter(e => e.from !== svc.id && e.to !== svc.id) };
  const d = diff(change({ how: 'removed', id: svc.id, title: svc.label, severity: 'warn' }), change({ how: 'added', id: port.id, title: port.label }), change({ group: 'config', id: 'file:/etc/hosts', title: '/etc/hosts' }));
  const both = merge(now, s, d), { world, ids } = mark(build(both), d);
  expect(both.nodes.filter(n => n.id === svc.id)).toHaveLength(1);
  expect(world.boxes.filter(b => b.id === svc.id).every(b => b.glass)).toBe(true);
  expect(world.pins.filter(p => p.id === svc.id).map(p => [p.text, p.sub])).toEqual([[svc.label, 'không còn']]);
  expect(world.pins.find(p => p.id === port.id)?.sub).toBe('mới có');
  expect(world.pins.find(p => p.id === 'os')?.text).toContain('1 thay đổi');
  expect([...ids].sort()).toEqual([svc.id, port.id, 'os'].sort());
  expect(merge(s, s, d)).toBe(s);
});
test('nothing changed leaves the scene alone', () => {
  const w = build(s);
  expect(mark(w, diff()).world).toBe(w);
  expect(mark(w, undefined).ids.size).toBe(0);
});
