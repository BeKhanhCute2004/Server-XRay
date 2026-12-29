import { expect, test } from 'vitest';
import { FILTERS, chain, filtered } from '../src/filter';
import { stress } from '../src/world';
import { session } from './sample';

const s = session.snapshot, ids = new Set(s.nodes.map(n => n.id)), name = (set: Set<string>) => [...set].map(id => s.nodes.find(n => n.id === id)!.label);

test('filters only name things that exist', () => {
  for (const f of FILTERS) { const got = filtered(f.id, s); expect(got.size, f.name).toBeGreaterThan(0); for (const id of got) expect(ids.has(id)).toBe(true); }
  expect(filtered('bad', s).size).toBe(s.nodes.filter(n => ['crit', 'warn'].includes(n.severity)).length);
  expect([...filtered('open', s)].some(id => id.includes(':local:'))).toBe(false);
});
test('a chain follows needs one way and users the other way', () => {
  const pg = s.nodes.find(n => n.label.startsWith('postgresql'))!.id, { needs, users } = chain(pg, s);
  expect(name(users)).toContain('shop-worker');
  expect(name(needs)).not.toContain('shop-worker');
  const worker = chain(s.nodes.find(n => n.label === 'shop-worker')!.id, s);
  expect(name(worker.needs)).toContain(s.nodes.find(n => n.id === pg)!.label);
});
test('a chain ends even when things need each other', () => {
  const big = stress(s, 500), { needs, users } = chain('ctr:worker-1', big);
  expect(needs.size + users.size).toBeLessThan(big.nodes.length * 2);
});
