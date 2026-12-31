import { useMemo } from 'react';
import { type Go, kindName } from './Side';
import { PLACE, clean, meant, nameOf, split } from './names';
import { type Source } from './source';
import type { Snapshot, XNode } from './types';

type Deep = { text: string; from: string; id: string; part: string };
export type Found = { q: string; hits: XNode[]; list: string[]; deep: Deep[] };

/** Names from the scan, places typed in full, and rows of everything read so far. */
export function useFind(query: string, src: Source, shown: Snapshot, can: (id: string) => boolean): Found {
  const q = query.trim().toLowerCase(), s = src.snapshot;
  // The name itself comes before a name that starts with it, contains it, or only mentions it.
  const hits = useMemo(() => {
    const near = (n: XNode) => { const l = n.label.toLowerCase(); return l === q ? 0 : l.startsWith(q) ? 1 : l.includes(q) ? 2 : Object.values(n.detail).join(' ').toLowerCase().includes(q) ? 3 : 4; };
    return q ? shown.nodes.map(n => ({ n, k: near(n) })).filter(x => x.k < 4).sort((a, b) => a.k - b.k).map(x => x.n) : [];
  }, [q, shown]);
  const list = useMemo(() => (q ? meant(query, hits.map(n => n.id), src.live, id => !!src.peek(id)).slice(0, 14) : []), [q, query, hits, src]);
  const deep = useMemo(() => {
    if (q.length < 3) return [];
    const out: Deep[] = [];
    for (const x of src.kept.values()) for (const p of x.parts) for (const r of p.table?.rows ?? []) {
      if (out.length >= 14) return out;
      if (r.cells[0].toLowerCase().includes(q) && !out.some(o => o.text === r.cells[0])) out.push({ text: r.cells[0].trim(), from: `${p.title}, ${nameOf(x.id, s)}`, id: r.link && can(r.link) ? r.link : x.id, part: r.link && can(r.link) ? '' : p.id });
    }
    return out;
  }, [q, src, s, can]);
  return { q, hits, list, deep };
}

export function Results({ found: { q, hits, list, deep }, src, go }: { found: Found; src: Source; go: Go }) {
  const s = src.snapshot, port = /^\d+$/.test(q) && Number(q) > 0 && Number(q) < 65536 && !list.some(id => id.startsWith('port:') && id.endsWith(`:${q}`));
  return (
    <section>
      <h2>{list.length + deep.length ? 'Tìm thấy' : 'Không tìm thấy'}</h2>
      {port && ['ok', 'partial'].includes(s.groups.network) && <p className="hint">Không có chương trình nào nghe ở port {q} lúc quét.</p>}
      <ul className="rows">
        {list.map(id => {
          const n = hits.find(x => x.id === id);
          return <li key={id}><button onClick={() => go(id)}><span>{n?.label ?? nameOf(id, s)}</span><small>{n ? kindName(n) : src.live && id.startsWith('file:') ? 'mở file hoặc thư mục' : PLACE[split(id)[0]]}</small></button></li>;
        })}
      </ul>
      {deep.length > 0 && <><h3>Trong những chỗ đã đọc</h3><ul className="rows">{deep.map(x => <li key={x.text}><button onClick={() => go(x.id, x.part || undefined)}><span>{clean(x.text).slice(0, 90)}</span><small>{x.from}</small></button></li>)}</ul></>}
    </section>
  );
}
