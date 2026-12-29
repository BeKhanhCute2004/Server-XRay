import { useCallback, useEffect, useState } from 'react';
import { why } from './api';
import Grid from './Grid';
import Reader, { Copy, type Linker } from './Reader';
import type { Go } from './Side';
import { inside, needle, split } from './names';
import { type Source } from './source';
import type { Detail, Part, Severity, Text } from './types';
import { STATUS } from './words';

export const worst = (d: Detail, part: string): Severity | '' => (d.notes.some(n => n.part === part && n.severity === 'crit') ? 'crit' : d.notes.some(n => n.part === part && n.severity === 'warn') ? 'warn' : '');
export const filled = (p: Part) => (p.table ? p.table.rows.length > 0 : !!p.text?.body.trim());

/** One tab of a place: its table or its text, with the command that gives the same thing by hand. */
export function PartView({ p, d, src, go, can }: { p: Part; d: Detail; src: Source; go: Go; can: (id: string) => boolean }) {
  const [page, setPage] = useState<{ text: Text; raw: boolean } | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { setPage(null); setError(''); }, [d, p.id]);
  const read = async (at: string, raw: boolean) => {
    setBusy(true); setError('');
    try { const x = await src.look(d.id, { at, raw }); const t = x.parts.find(q => q.id === p.id)?.text; if (t) setPage({ text: t, raw }); } catch (e) { setError(why(e)); }
    setBusy(false);
  };
  const s = src.snapshot, box = inside(d.kind === 'grep' ? needle(split(d.id)[1])[0] : split(d.id)[1], s), root = box?.top ?? (d.kind === 'ctr' ? d.facts.find(f => f.link?.endsWith('/root'))?.link?.slice(4) ?? '' : '');
  // A path written inside a container means a path in that container.
  const link: Linker = useCallback((path, ip) => {
    const ids = ip ? [`peer:${ip}`] : path ? [`file:${root}${path.replace(/\/$/, '')}`, `dir:${root}${path.replace(/\/$/, '')}`, ...(root ? [] : [`mnt:${path}`])] : [];
    if (ip === '0.0.0.0' || ip?.startsWith('127.') || path === '/' || (path && src.live && !/^\/(etc|var|opt|srv|home|root|usr|data|tmp|run|mnt|media|boot|app|proc|sys|dev|backup|lib)\b/.test(path))) return null;
    return ids.find(i => can(i)) ?? null;
  }, [root, src, can]);
  const text = page?.text ?? p.text;
  return (
    <div className="part">
      <p className="cmd"><span>Tự gõ thì là</span><code>{p.command}</code><Copy text={p.command} /></p>
      {error && <p className="note crit" role="alert">{error}</p>}
      {p.status !== 'ok' && <p className="note warn">{STATUS[p.status] ?? p.status}{(p.status === 'partial' || p.status === 'denied') && !src.info?.root ? ': dùng tài khoản có sudo thì thấy đủ hơn.' : '.'}</p>}
      {text ? <Reader text={text} link={link} go={go} busy={busy} raw={page?.raw} onPage={src.live && d.kind === 'file' ? n => void read(n, !!page?.raw) : undefined} mark={d.kind === 'grep' ? needle(d.id)[1] : undefined} onRaw={src.live && !page?.raw ? () => void read(String(text.page), true) : undefined} />
        : p.table ? <Grid key={d.id + p.id} table={p.table} now={d.taken_at} go={go} can={can} /> : <p className="none">{p.status === 'ok' ? 'Không có gì ở đây.' : STATUS[p.status] ?? p.status}</p>}
    </div>
  );
}
