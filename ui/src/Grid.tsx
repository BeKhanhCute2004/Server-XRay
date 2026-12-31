import { useMemo, useState } from 'react';
import { ago, moment, value } from './format';
import { FAMILY } from './place';
import { clean } from './names';
import type { Table } from './types';

/** Any table that was read: sort by a heading, narrow it by typing, and click a row to go there. */
export default function Grid({ table, now, go, can, only }: { table: Table; now: number; go: (id: string) => void; can: (id: string) => boolean; only?: string | null }) {
  const [sort, setSort] = useState<{ c: number; up: boolean } | null>(null), [q, setQ] = useState(''), [limit, setLimit] = useState(250);
  const timed = table.rows.some(r => r.at), big = Math.max(0, ...table.rows.map(r => r.weight ?? 0)), T = table.columns.length;
  // The bar belongs to the column whose numbers it draws.
  const wide = useMemo(() => {
    if (!big) return -1;
    const top = table.rows.find(r => r.weight === big)!, score = table.columns.map((_, c) => { const v = value(top.cells[c] ?? ''); return v === null ? 9 : Math.abs(Math.log((v + 1) / (big + 1))); });
    const best = Math.min(...score);
    return best < 0.2 ? score.indexOf(best) : -1;
  }, [table, big]);
  const rows = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    let list = table.rows.filter(r => (!only || r.tag === only) && words.every(w => r.cells.some(c => c.toLowerCase().includes(w)) || (FAMILY[r.tag ?? ''] ?? '').includes(w)));
    if (sort) {
      const key = (r: (typeof list)[number]) => (sort.c === T ? (r.at ?? null) : sort.c === wide ? (r.weight ?? null) : value(r.cells[sort.c] ?? ''));
      const number = list.filter(r => key(r) !== null).length > list.length / 3;
      list = [...list].sort((a, b) => {
        const x = key(a), y = key(b);
        // Rows without a number stay at the end whichever way it is sorted.
        const d = number ? (x === null || y === null ? (x === null ? 1 : 0) - (y === null ? 1 : 0) || 0 : (x - y) * (sort.up ? 1 : -1)) : a.cells[sort.c].localeCompare(b.cells[sort.c]) * (sort.up ? 1 : -1);
        return d || a.cells[0].localeCompare(b.cells[0]);
      });
    }
    return list;
  }, [table, q, sort, only, T, wide]);
  const head = [...table.columns, ...(timed ? ['Lúc'] : [])];
  return (
    <div className="grid">
      {table.rows.length > 8 && (
        <div className="tools">
          <input type="search" value={q} placeholder="Lọc trong bảng này" aria-label="Lọc trong bảng này" onChange={e => { setQ(e.target.value); setLimit(250); }} />
          <span className="count">{rows.length === table.rows.length ? `${rows.length} dòng` : `${rows.length} trên ${table.rows.length} dòng`}</span>
        </div>
      )}
      <div className="scroll">
        <table>
          <thead><tr>{head.map((h, c) => <th key={h} aria-sort={sort?.c === c ? (sort.up ? 'ascending' : 'descending') : 'none'}><button onClick={() => setSort(s => (s?.c === c ? (s.up ? null : { c, up: true }) : { c, up: false }))}>{h}<span aria-hidden>{sort?.c === c ? (sort.up ? ' ↑' : ' ↓') : ''}</span></button></th>)}</tr></thead>
          <tbody>
            {rows.slice(0, limit).map((r, i) => {
              const open = r.link && can(r.link) ? r.link : null;
              return (
                <tr key={i} className={`${open ? 'go ' : ''}${r.severity === 'crit' || r.severity === 'warn' ? r.severity : ''}`} onClick={open ? () => go(open) : undefined}>
                  {r.cells.map((c, j) => (
                    <td key={j} className={j > 0 && !/\S{18}/.test(c) ? 'whole' : undefined}>
                      {j === 0 && r.tag && FAMILY[r.tag] && <i className={`fam ${r.tag}`} title={FAMILY[r.tag]} />}
                      {j === 0 && open ? <button className="cell" onClick={e => { e.stopPropagation(); go(open); }}>{clean(c)}</button> : clean(c)}
                      {j === wide && !!r.weight && <span className="bar"><i style={{ width: `${Math.max(1, (r.weight / big) * 100)}%` }} /></span>}
                    </td>
                  ))}
                  {timed && <td className="when">{r.at ? <>{moment(r.at)}<small>{ago(r.at, now)}</small></> : ''}</td>}
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length && <p className="none">{table.rows.length ? 'Không có dòng nào khớp.' : 'Không có gì ở đây.'}</p>}
        {rows.length > limit && <button className="more" onClick={() => setLimit(limit + 500)}>Hiện thêm, còn {rows.length - limit} dòng</button>}
      </div>
    </div>
  );
}
