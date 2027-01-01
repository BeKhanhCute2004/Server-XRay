import { type RefObject, useMemo, useState } from 'react';
import { Icon } from './icons';
import { type Go, kindName } from './Side';
import { PLACE, called, clean, meant, nameOf, parts, split, windows } from './names';
import { inPod } from './pods';
import { type Source } from './source';
import { type Topic, topics } from './topics';
import type { Snapshot, XNode } from './types';

/** Not every service is in the scan: those that rest are not, and what Windows runs for itself stands there as one. Whoever knows the name can still go there. */
const named = (t: string, hits: XNode[], live: boolean) => (live && /^[A-Za-z][\w@.$-]{2,60}$/.test(t) && !hits.some(n => n.kind === 'service' && [n.id.slice(4), n.label].some(x => x.replace(/\.service$/, '').toLowerCase() === t.toLowerCase().replace(/\.service$/, ''))) ? [{ id: `svc:${t}` }] : []);

type Deep = { text: string; from: string; id: string; part: string };
export type Found = { q: string; hits: XNode[]; list: { id: string; part?: string; topic?: string }[]; deep: Deep[] };

/** Names from the scan, places typed in full, subjects, and rows of everything read so far. */
export function useFind(query: string, src: Source, shown: Snapshot, can: (id: string) => boolean): Found {
  const { text, kind } = useMemo(() => called(query), [query]), q = text.toLowerCase(), s = src.snapshot;
  // The name itself comes before a name that starts with it, contains it, or only mentions it.
  const hits = useMemo(() => {
    // A pod goes by "namespace/pod" too, and the way kubectl prints it: "pod/name".
    const pod = q.replace(/^pods?\//, '');
    const near = (n: XNode) => { const l = n.label.toLowerCase(); return l === q ? 0 : l.startsWith(q) ? 1 : l.includes(q) ? 2 : Object.values(n.detail).join(' ').toLowerCase().includes(q) || inPod(n) && n.id.slice(4).includes(pod) ? 3 : 4; };
    return q ? shown.nodes.filter(n => !kind || n.kind === kind).map(n => ({ n, k: near(n) })).filter(x => x.k < 4).sort((a, b) => a.k - b.k).map(x => x.n) : [];
  }, [q, kind, shown]);
  // Whoever types "cron" means the service of that name first, then what runs on a schedule, then whatever else mentions it.
  const list = useMemo(() => {
    if (!q) return [];
    const ids = meant(text, hits.map(n => n.id), src.live, id => !!src.peek(id)).filter(id => !id.startsWith('pid:') || !kind || kind === 'process'), sure = ids.filter(id => { const n = hits.find(x => x.id === id); return !n || n.label.toLowerCase() === q || id.startsWith('port:') && id.endsWith(`:${q}`); });
    const some = topics(query, s, (id, part) => { const d = src.peek(id); return can(id) && (!d || !part || d.parts.some(p => p.id === part && p.status !== 'missing')); });
    const own = kind ? [] : parts(text, s).filter(x => can(x.id)), known = own.some(x => x.whole);
    return [...own.filter(x => x.whole).map(x => ({ id: x.id })), ...sure.map(id => ({ id })), ...some.map((t: Topic) => ({ id: t.id, part: t.part, topic: t.name })), ...own.filter(x => !x.whole).map(x => ({ id: x.id })), ...ids.filter(id => !sure.includes(id)).map(id => ({ id }))].slice(0, 13)
      .concat(known || (kind && kind !== 'service') ? [] : named(text, hits, src.live));
  }, [q, query, text, kind, hits, src, s, can]);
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

type SeekProps = { id?: string; box: RefObject<HTMLInputElement | null>; query: string; set: (q: string) => void; found: Found; src: Source; go: Go };
/** One box for everything on this server. What is found also lights up in the scene. */
export function Seek({ id, box, query, set, found: { q, hits, list, deep }, src, go }: SeekProps) {
  const [on, setOn] = useState(false), [at, setAt] = useState(0), all: { id: string; part?: string }[] = [...list, ...deep.map(x => ({ id: x.id, part: x.part || undefined }))];
  const s = src.snapshot, port = /^\d+$/.test(q) && Number(q) > 0 && Number(q) < 65536 && !list.some(x => x.id.startsWith('port:') && x.id.endsWith(`:${q}`)), now = Math.min(at, all.length - 1);
  const open = (x?: { id: string; part?: string }) => { if (!x) return; setOn(false); box.current?.blur(); go(x.id, x.part); };
  const row = (i: number, text: string, note: string) => <li key={i}><button tabIndex={-1} className={i === now ? 'on' : undefined} onPointerMove={() => setAt(i)} onClick={() => open(all[i])}><span>{text}</span><small>{note}</small></button></li>;
  return (
    <div className="seek" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOn(false); }}>
      <Icon is="search" />
      <input id={id} ref={box} type="search" value={query} placeholder="Tìm trong server này" aria-label="Tìm tên, port, đường dẫn, PID, IP" autoComplete="off" spellCheck={false} onFocus={() => setOn(true)} onChange={e => { set(e.target.value); setAt(0); setOn(true); }}
        onKeyDown={e => {
          if (e.key === 'Enter') { e.preventDefault(); open(all[Math.max(0, now)]); }
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (all.length) setAt((now + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length); }
          if (e.key === 'Escape' && query) set('');
        }} />
      <kbd aria-hidden>Ctrl K</kbd>
      {on && <div className="pop found" onPointerDown={e => e.preventDefault()}>
        {!q ? <p className="hint">Tên service, container, tiến trình. Hoặc gõ thẳng port <b>5432</b>, đường dẫn <b>{windows(s) ? 'C:\\inetpub' : '/etc/nginx'}</b>, PID, IP, hay thứ cần xem: <b>{windows(s) ? 'event log' : 'cron'}</b>, <b>firewall</b>, <b>user</b>.</p> : <>
          {!all.length && <h4>Không tìm thấy</h4>}
          {port && ['ok', 'partial'].includes(s.groups.network) && <p className="hint">Không có chương trình nào nghe ở port {q} lúc quét.</p>}
          <ul>{list.map((x, i) => { const n = hits.find(y => y.id === x.id); return row(i, x.topic ?? n?.label ?? nameOf(x.id, s), x.topic ? x.id.startsWith('case:') ? 'Điều tra' : x.part || nameOf(x.id, s) !== x.topic ? nameOf(x.id, s) : '' : n ? kindName(n) : src.live && x.id.startsWith('svc:') ? 'mở service tên này' : src.live && x.id.startsWith('file:') ? 'mở file hoặc thư mục' : PLACE[split(x.id)[0]]); })}</ul>
          {deep.length > 0 && <><h4>Trong những chỗ đã đọc</h4><ul>{deep.map((x, i) => row(list.length + i, clean(x.text).slice(0, 90), x.from))}</ul></>}
        </>}
      </div>}
    </div>
  );
}
