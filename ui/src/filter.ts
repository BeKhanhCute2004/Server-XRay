import type { Snapshot } from './types';

/** `also` is what belongs to the things found, shown with them but not counted. */
export type Filter = { id: string; name: string; pick: (s: Snapshot) => { ids: string[]; also?: string[] } };
/** What someone in a hurry wants to see alone. Everything else fades. */
export const FILTERS: Filter[] = [
  { id: 'bad', name: 'Có vấn đề', pick: s => ({ ids: s.nodes.filter(n => n.severity === 'crit' || n.severity === 'warn').map(n => n.id) }) },
  { id: 'open', name: 'Port mở ra ngoài', pick: s => { const ids = s.nodes.filter(n => n.kind === 'port' && n.id.split(':')[2] !== 'local').map(n => n.id), own = new Set(ids); return { ids, also: s.edges.filter(e => e.kind === 'listens' && own.has(e.from)).map(e => e.to) }; } },
  { id: 'busy', name: 'Đang có kết nối', pick: s => ({ ids: [...new Set(s.edges.filter(e => e.count > 0).flatMap(e => [e.from, e.to]))] }) },
  { id: 'box', name: 'Container', pick: s => { const ids = s.nodes.filter(n => n.kind === 'container').map(n => n.id), own = new Set(ids); return { ids, also: s.edges.flatMap(e => (own.has(e.to) && e.kind === 'listens' ? [e.from] : own.has(e.from) && e.kind === 'uses' ? [e.to] : [])) }; } },
];
export const filtered = (id: string, s: Snapshot) => { const x = FILTERS.find(f => f.id === id)?.pick(s); return new Set([...(x?.ids ?? []), ...(x?.also ?? [])]); };
/** Only some things of a scan, and how they are tied to each other. */
export const part = (s: Snapshot, keep: Set<string>): Snapshot => ({ ...s, nodes: s.nodes.filter(n => keep.has(n.id)), edges: s.edges.filter(e => keep.has(e.from) && keep.has(e.to)) });

/**
 * Everything one thing depends on, and everything that depends on it, however far away.
 * Relations point from who needs to who is needed: machine, port, program, port, program, volume, disk.
 */
export function chain(id: string, s: Snapshot): { needs: Set<string>; users: Set<string> } {
  const walk = (from: 'from' | 'to', to: 'from' | 'to') => {
    const next = new Map<string, string[]>(), seen = new Set<string>(), todo = [id];
    for (const e of s.edges) next.set(e[from], [...(next.get(e[from]) ?? []), e[to]]);
    while (todo.length) for (const x of next.get(todo.pop()!) ?? []) if (x !== id && !seen.has(x)) { seen.add(x); todo.push(x); }
    return seen;
  };
  return { needs: walk('from', 'to'), users: walk('to', 'from') };
}
