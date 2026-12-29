import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { level } from './place';
import type { Text } from './types';

/** Copies text also where the page is not allowed to use the clipboard directly. */
export async function copy(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* try the old way */ }
  const t = document.body.appendChild(Object.assign(document.createElement('textarea'), { value: text }));
  t.select();
  const ok = document.execCommand('copy');
  t.remove();
  return ok;
}
export function Copy({ text, label = 'Chép' }: { text: string; label?: string }) {
  const [said, say] = useState('');
  return <button className="mini" onClick={async () => { say((await copy(text)) ? 'Đã chép' : 'Trình duyệt chặn chép'); setTimeout(() => say(''), 1800); }}>{said || label}</button>;
}

// Paths and addresses inside a text lead to the place they name.
const PLACES = /((?<![\w./:-])\/(?:[\w.@+~-]+\/)*[\w.@+~-]*[\w@+~-]\/?)|(?<![\d.])((?:\d{1,3}\.){3}\d{1,3})(?![\d.]*\d)/g;
export type Linker = (path: string | null, ip: string | null) => string | null;

function pieces(line: string, find: RegExp | null, link: Linker, go: (id: string) => void): ReactNode[] {
  const out: ReactNode[] = [];
  const plain = (t: string) => {
    if (!find || !t) return void out.push(t);
    let at = 0;
    for (const m of t.matchAll(find)) { out.push(t.slice(at, m.index), <mark key={`m${out.length}`}>{m[0]}</mark>); at = m.index + m[0].length; }
    out.push(t.slice(at));
  };
  let at = 0;
  if (line.length < 4000) for (const m of line.matchAll(PLACES)) {
    const id = link(m[1] ?? null, m[2] ?? null);
    if (!id) continue;
    plain(line.slice(at, m.index));
    out.push(<a key={`a${out.length}`} role="button" tabIndex={0} onClick={() => go(id)} onKeyDown={e => { if (e.key === 'Enter') go(id); }}>{m[0]}</a>);
    at = m.index + m[0].length;
  }
  plain(line.slice(at));
  return out;
}

type P = { text: Text; link: Linker; go: (id: string) => void; mark?: string; onPage?: (page: string) => void; onRaw?: () => void; raw?: boolean; busy?: boolean };

/** One read brings two 64 KB pages. */
const STEP = 2;

/** Reads a file or a log: numbered lines, search, a filter for trouble, and links inside the text. */
export default function Reader({ text, link, go, mark, onPage, onRaw, raw, busy }: P) {
  const log = text.lang === 'log', hex = text.lang === 'hex', grep = text.lang === 'grep';
  const [query, setQuery] = useState(mark ?? ''), [only, setOnly] = useState(false), [wrap, setWrap] = useState(!hex), [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const lines = useMemo(() => text.body.replace(/\n$/, '').split('\n').map((t, i) => {
    // grep writes "12:text" for a match, "13-text" for a neighbour, and "--" between groups.
    const m = grep ? /^(\d+)([:-])(.*)$/.exec(t) : null;
    return { t: m ? m[3] : t === '--' && grep ? '' : t, n: m ? m[1] : grep || text.page ? '' : String(i + 1), i, hit: m?.[2] === ':', s: log ? level(t) : ('ok' as const) };
  }), [text, log, grep]);
  const noisy = (t: string) => !t.trim() || /^\s*(#|;|\/\/)/.test(t);
  const some = grep ? false : log ? lines.some(l => l.s !== 'ok') : lines.some(l => noisy(l.t));
  const shown = useMemo(() => (only ? lines.filter(l => (log ? l.s !== 'ok' : !noisy(l.t))) : lines), [lines, only, log]);
  const find = useMemo(() => (query ? new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi') : null), [query]);
  const hits = useMemo(() => (find ? shown.flatMap((l, i) => (l.t.search(find) >= 0 ? [i] : [])) : []), [shown, find]);
  // The end of a file may start on an odd page; going back from there falls into step again.
  const whole = Math.ceil(text.pages / STEP), first = text.page <= 0, last = text.page + STEP >= text.pages, nth = last ? whole : Math.floor(text.page / STEP) + 1;
  const pick = hits.length ? hits[((at % hits.length) + hits.length) % hits.length] : -1;

  // A log is read from its end, a file from its start. Read again, it stays where someone scrolled to.
  const seen = useRef({ page: -1, end: true });
  useEffect(() => {
    const b = box.current!, was = seen.current;
    if (was.page !== text.page) b.scrollTop = log || grep ? b.scrollHeight : 0;
    else if (log && was.end) b.scrollTop = b.scrollHeight;
    seen.current = { page: text.page, end: b.scrollTop + b.clientHeight > b.scrollHeight - 40 };
  }, [text, log, grep]);
  useEffect(() => { setAt(log ? hits.length - 1 : 0); }, [query]); // eslint-disable-line
  useEffect(() => { box.current?.querySelector('.at')?.scrollIntoView({ block: 'center' }); }, [pick, query]);

  return (
    <div className="reader">
      <div className="tools">
        <input type="search" value={query} placeholder="Tìm trong nội dung" aria-label="Tìm trong nội dung" onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); setAt(at + (e.shiftKey ? -1 : 1)); } }} />
        {query && <span className="count">{hits.length ? `${hits.indexOf(pick) + 1} trên ${hits.length} dòng` : 'không có'}</span>}
        {hits.length > 1 && <><button className="mini" aria-label="Kết quả trước" onClick={() => setAt(at - 1)}>↑</button><button className="mini" aria-label="Kết quả sau" onClick={() => setAt(at + 1)}>↓</button></>}
        {some && !hex && <button className="mini" aria-pressed={only} onClick={() => setOnly(!only)}>{log ? 'Chỉ lỗi và cảnh báo' : 'Ẩn ghi chú và dòng trống'}</button>}
        {!hex && <button className="mini" aria-pressed={wrap} onClick={() => setWrap(!wrap)}>Xuống dòng</button>}
        <Copy text={shown.map(l => l.t).join('\n')} />
        {whole > 1 && (
          <span className="pager">
            {onPage && <button className="mini" disabled={busy || first} onClick={() => onPage('0')}>Đầu file</button>}
            {onPage && <button className="mini" disabled={busy || first} onClick={() => onPage(String(Math.max(0, (Math.ceil(text.page / STEP) - 1) * STEP)))}>Trước</button>}
            <span>đoạn {nth} trên {whole}{!onPage && ', bản mẫu chỉ giữ đoạn này'}</span>
            {onPage && <button className="mini" disabled={busy || last} onClick={() => onPage(String(text.page + STEP))}>Sau</button>}
            {onPage && <button className="mini" disabled={busy || last} onClick={() => onPage('end')}>Cuối file</button>}
          </span>
        )}
      </div>
      {text.masked > 0 && <p className="masked">Đã che {text.masked} chỗ giống mật khẩu hoặc khóa. {onRaw ? <button className="mini" disabled={busy} onClick={onRaw}>Hiện ra</button> : 'Bản mẫu không giữ giá trị thật.'}</p>}
      {raw && <p className="masked warn">Đang hiện cả mật khẩu và khóa. Bản này không được lưu vào file phiên.</p>}
      <div className={`lines${wrap ? ' wrap' : ''}${hex ? ' hex' : ''}`} ref={box} tabIndex={0} aria-label="Nội dung" onScroll={e => { const b = e.currentTarget; seen.current.end = b.scrollTop + b.clientHeight > b.scrollHeight - 40; }}>
        {shown.map((l, i) => (
          <div key={l.i} className={`${l.s === 'crit' || l.s === 'warn' ? l.s : ''}${(grep ? !l.hit : !log && !hex && noisy(l.t)) ? ' faint' : ''}${i === pick ? ' at' : ''}`}>
            {!hex && <i>{l.n}</i>}<code>{pieces(l.t, find, link, go)}</code>
          </div>
        ))}
        {!shown.some(l => l.t) && <p className="none">{only ? 'Không có dòng nào như vậy.' : 'Trống.'}</p>}
      </div>
    </div>
  );
}
