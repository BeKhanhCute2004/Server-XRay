import { Fragment, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { why } from './api';
import type { Targets } from './Door';
import { ago, moment, setZone } from './format';
import { Guard } from './Guard';
import { Icon } from './icons';
import { Waiting } from './look';
import { useOld } from './MapView';
import { Menu } from './Menu';
import { Modal } from './Modal';
import { brief, last as lastOf, whole, written } from './names';
import { type Group, type How, KITS, type Kit, type Line, TOPICS, type Text, clocks, closer, copies, count, deeper, differs, fits, foldersOf, groups, known, middle, newer, report, selves, system, topicOf, UNREAD } from './pair';
import { usePalette } from './palette';
import { spoken } from './pods';
import { copy } from './Reader';
import { saveAs } from './save';
import Scene, { type Api, type Entry, type Pose } from './Scene';
import { type Source, rights } from './source';
import { twin } from './twin';
import type { Detail, Row, Snapshot } from './types';
import { WEBGL, recall, remember, useView } from './view';
import { type Rights, lack, plain } from './words';

/** A server that can stand on one side: open, known from an old scan, or only saved. */
export type Stand = { id: string; name: string; group: string; state: 'shut' | 'wait' | 'open' | 'bad'; key?: string; src?: Source; target?: string; busy?: boolean; /** Why it could not be opened. */ error?: string };
type Half = { it: Stand; /** What is known of it without asking: its scan. */ snap: Snapshot | null; /** When that was, unless it is open now. */ past?: number };
type Two<T> = [T, T];
/** One line of the list on the left. `ask`: where a server answers it. */
type Entry_ = { id: string; title: string; hint: string; team: string; ask: string | null };
/** What is open. `other`: the second server calls it by another name, as every node does with its copy of a pod. */
type Spot = { id: string; ask: string | null; other?: string; name?: string };
type Cell = { d?: Detail; error?: string; busy?: boolean };

/** Something of it could not be read, so nobody can say that it is alike. */
const blind = (g: Group) => g.lack.some(s => !['ok', 'missing'].includes(s));
const ALIKE = <small title="giống nhau" aria-label="giống nhau">=</small>;
const START: Entry = { from: null }, SIDES = [0, 1] as const, STEP = 250;
const own = (): Kit[] => { try { return (JSON.parse(recall('kits') ?? '[]') as Kit[]).filter(k => k.id && k.title && Array.isArray(k.topics) && Array.isArray(k.folders)); } catch { return []; } };
const kin: Record<string, string> = { service: 'service', container: 'container', port: '', volume: 'volume', mount: 'phân vùng', host: '' };
const alike = (p: Pose, q: Pose) => [...p.p, ...p.t].every((v, i) => Math.abs(v - [...q.p, ...q.t][i]) < 1e-3);
/** A folder as it is asked for: absolute, without what only looks different. */
export const folder = (t: string) => { const w = whole(t.trim()), p = (w && w[0] !== '/' ? w : `/${t.trim()}`.replace(/\/{2,}/g, '/')).replace(/([^:])\/$/, '$1'); return /(^|\/)\.\.?(\/|$)/.test(p) ? null : p; };
/** Several of them in one field, where a name may hold spaces: a new one starts at "/" or "C:\". */
export const foldersIn = (t: string) => t.split(/[,;\n]+|\s+(?=\/|[A-Za-z]:[\\/])/).map(x => x.trim()).filter(Boolean).map(folder);

type Snaps = (Snapshot | null | undefined)[];
const entriesOf = (k: Kit, more: string[], both: Snaps): Entry_[] => k.topics.flatMap((id): Entry_[] => {
  const kind = system(both), t = topicOf(id, kind === 'windows');
  if (!t || !fits(id, both)) return [];
  if (id !== 'tree') return [{ ...t, ask: id === 'ports' || kind === 'mixed' ? null : `cmp:${id}` }];
  return [...new Set([...foldersOf(k, both), ...more])].map(f => ({ id: `tree:${f}`, title: written(f), hint: 'so từng file trong thư mục này', team: t.team, ask: `tree:${f}` }));
});

// ---- One line over both panes

/** What of a value is not the same on the other side. In a short one, or where hardly anything is left, it is the whole. */
function Part({ mine, other, first }: { mine: string; other: string; first: boolean }) {
  const [head, a, b, tail] = first ? middle(mine, other) : middle(other, mine), mid = first ? a : b;
  return mid && (mine.length < 13 || mid.length > mine.length * 0.5) ? <mark>{mine}</mark> : <>{head}{mid && <mark>{mid}</mark>}{tail}</>;
}
type Look = { g: Group; names: Two<string>; go: (l: Line) => void; can: (l: Line) => boolean; onHover?: (id: string | null) => void };
/** Parts that list files: for those it counts whether the content is the same, and which was changed last. */
const FILES = new Set(['tree', 'files', 'over', 'hand', 'conf']), SUM = /^[0-9a-f]{8,}$/, PLAIN = new Set(['Cỡ', 'Kiểu', 'Nội dung']);
const shows = (l: Line, k: number, g: Group) => { const x = l.a?.cells[k] || l.b?.cells[k]; return !!x && (l.cols.includes(k) || !(FILES.has(g.id) && SUM.test(x))); };
const date = (at: number) => moment(at).slice(0, 10);
function Side({ l, i, g, go, can, names, cols, flow }: Look & { l: Line; i: 0 | 1; cols: number[]; flow: boolean }) {
  const r = i ? l.b : l.a, o = i ? l.a : l.b, files = FILES.has(g.id);
  // Where not everything could be read, what was not seen may still be there.
  if (!r) return <div className="none"><span>{['ok', 'missing'].includes(g.lack[i]) ? 'không có' : 'không thấy'}</span></div>;
  const ahead = l.how === 'diff' && o ? ((g.id === 'pkgs' || g.id === 'snaps') ? (l.cols.includes(1) && newer(r.cells[1], o.cells[1]) > 0 ? 1 : 0) : files && r.at && o.at && r.at > o.at ? -1 : 0) : 0;
  const cell = (k: number) => {
    const c = r.cells[k] ?? '', off = l.cols.includes(k);
    // Nobody reads a checksum.
    if (files && SUM.test(c)) return off ? <span className="off"><mark>nội dung khác</mark></span> : null;
    if (c === UNREAD) return <span className="void">chưa đọc được</span>;
    if (!c) return off ? <span className="off void">không ghi</span> : null;
    // That the size is another one is no news once the content is.
    const same = files && g.columns[k] === 'Cỡ' && l.cols.some(j => g.columns[j] === 'Nội dung');
    return <span className={off && !same ? 'off' : undefined}>{(flow ? off || /^\d+$/.test(c) : cols.length < g.columns.length - 1 && /^\d+$/.test(c)) && !PLAIN.has(g.columns[k]) && <small>{g.columns[k]} </small>}{off && !same ? <Part mine={c} other={o!.cells[k] ?? ''} first={i === 0} /> : c}</span>;
  };
  const key = r.cells[0], newest = <em>mới hơn</em>, when = files && r.at && l.how === 'diff' ? <span className="when" title={moment(r.at)}>sửa {o?.at && o.at !== r.at && date(o.at) === date(r.at) ? moment(r.at).slice(0, 16) : date(r.at)}</span> : null, tone = (k: number) => (r.severity === 'crit' && (l.cols.includes(k) || k === cols.at(-1)) ? ' crit' : '');
  // What both have alike would only stand in the way of what differs.
  const said = flow && l.how === 'diff' ? cols.filter(k => l.cols.includes(k)).sort((p, q) => Number(g.columns[q] === 'Nội dung') - Number(g.columns[p] === 'Nội dung') || p - q) : cols;
  return (
    <div className={key.length > 38 ? 'tall' : undefined}>
      {can(l) ? <button className="cell" title={l.a && l.b ? 'So kỹ hơn bên trong' : `Xem trên ${names[i]}`} onClick={() => go(l)}>{key}</button> : <span className="key">{key}</span>}
      {l.inner ? <span className="vals">{l.inner} mục bên trong</span> : flow ? <span className={`vals${tone(cols.at(-1)!)}`}>{said.map(k => <Fragment key={k}>{cell(k)} </Fragment>)}{when} {ahead !== 0 && newest}</span>
        : cols.map((k, n) => <span key={k} className={`vals${tone(k)}`}>{cell(k)} {ahead === k && newest}{n === cols.length - 1 && <>{when} {ahead < 0 && newest}</>}</span>)}
    </div>
  );
}
function Rows({ lines, ...x }: Look & { lines: Line[] }) {
  const [most, setMost] = useState(STEP), cols = useMemo(() => x.g.columns.map((_, k) => k).slice(1).filter(k => lines.some(l => shows(l, k, x.g))), [lines, x.g]), flow = cols.length > 2 || (cols.length === 2 && lines.some(l => cols.some(k => ((l.a ?? l.b)!.cells[k] ?? '').length > 28)));
  return (
    <>
      <ul className={`duets${flow ? '' : ` c${cols.length}`}`}>
        {cols.length === 2 && !flow && <li className="cols" aria-hidden>{SIDES.map(i => <div key={i}>{[0, ...cols].map(k => <span key={k}>{x.g.columns[k]}</span>)}</div>)}</li>}
        {lines.slice(0, most).map((l, n) => (
          <li key={`${l.key}|${n}`} className={l.how} onPointerEnter={x.onHover && (() => x.onHover!(l.a?.link ?? l.b?.link ?? null))} onPointerLeave={x.onHover && (() => x.onHover!(null))}>
            <Side l={l} i={0} {...x} cols={cols} flow={flow} /><Side l={l} i={1} {...x} cols={cols} flow={flow} />
          </li>
        ))}
      </ul>
      {lines.length > most && <button className="more" onClick={() => setMost(most + 1000)}>Hiện thêm, còn {lines.length - most} dòng</button>}
    </>
  );
}
/** Two texts next to each other, with a few lines around what differs. */
function Texts({ list, all, solo }: { list: Text[]; all: boolean; solo: boolean }) {
  const [open, setOpen] = useState(false), [most, setMost] = useState(1000), near = useMemo(() => {
    const n = new Uint8Array(list.length);
    list.forEach((t, i) => { if (differs(t)) n.fill(1, Math.max(0, i - 3), i + 4); });
    return n;
  }, [list]);
  const out: (Text | number)[] = [];
  list.forEach((t, i) => { if (open || all || near[i]) out.push(t); else if (typeof out.at(-1) === 'number') (out[out.length - 1] as number)++; else out.push(1); });
  return (
    <>
      <ul className={`duets code${solo ? ' solo' : ''}`}>{out.slice(0, most).map((t, i) => (typeof t === 'number' ? <li key={i} className="skip"><button onClick={() => setOpen(true)}>{t} dòng giống nhau</button></li> : (
        <li key={i} className={t.how}>{SIDES.map(s => {
          const mine = s ? t.b : t.a, other = s ? t.a : t.b;
          return mine === undefined ? <div key={s} className="none" /> : <div key={s}><i>{s ? t.nb : t.na}</i><code>{t.how === 'diff' ? <Part mine={mine} other={other!} first={s === 0} /> : mine || ' '}</code></div>;
        })}</li>
      )))}</ul>
      {out.length > most && <button className="more" onClick={() => setMost(most + 3000)}>Hiện thêm, còn {out.length - most} dòng</button>}
    </>
  );
}

type Only = 'any' | 'a' | 'b' | 'diff' | 'all';
const passes = (how: How, only: Only) => (only === 'all' ? true : only === 'any' ? how === 'diff' || how === 'a' || how === 'b' : how === only);

/** Everything one topic has to say: what differs first, and one quiet line about the rest. */
function Compared({ list, names, without, roots, only, words, go, can, onHover, plainly }: { list: Group[]; names: Two<string>; without?: string; roots: Two<Rights>; only: Only; words: string[]; go: (l: Line) => void; can: (l: Line) => boolean; onHover?: (id: string | null) => void; plainly?: boolean }) {
  const [calm, setCalm] = useState<Set<string>>(new Set());
  const hit = (t: string) => words.every(w => plain(t).includes(w)), has = (l: Line) => !words.length || hit([l.key, ...(l.a?.cells ?? []), ...(l.b?.cells ?? [])].join(' '));
  const shown = list.map(g => ({ g, lines: g.lines.filter(l => passes(l.how, only) && has(l)), quiet: only === 'any' ? g.lines.filter(l => (l.how === 'calm' || l.how === 'veiled') && has(l)) : [], text: g.text && (only === 'all' || g.text.some(t => passes(t.how, only))) && (!words.length || g.text.some(t => hit(`${t.a ?? ''} ${t.b ?? ''}`))) ? g.text : undefined }));
  // Said once, not again above each part.
  const bare = SIDES.map(i => list.length > 0 && !list.every(g => g.lack[1 - i] === 'missing') && list.every(g => g.lack[i] === 'missing' && !g.gone[i]));
  const poor = (g: Group) => g.lack.map((s, i) => {
    if (bare[i]) return { i, t: '' };
    if (g.gone[i]) return { i, t: g.gone[1 - i] ? '' : `${names[i]} không có ${g.id === 'tree' ? 'thư mục' : 'thứ'} này.` };
    const own = g.notes[i].filter(t => !g.upto || !t.startsWith('Ở đây có quá nhiều')), plain = s === 'ok' || (s === 'missing' && g.lack[1 - i] === 'missing') || (own.length && s === 'partial') ? [] : [lack(s, roots[i])];
    return { i, t: own.length || plain.length ? `${names[i]}: ${[...plain, ...own].join(' ')}` : '' };
  }).filter(x => x.t);
  const some = shown.filter(x => x.lines.length || x.text || poor(x.g).length || (x.quiet.length && !x.g.lines.some(l => l.how === 'same')));
  // A part that neither of them has is not the same as one that both have alike.
  const rest = shown.filter(x => !some.includes(x) && !x.g.lines.some(differs) && !x.g.text?.some(differs)), empty = rest.filter(x => !x.g.lines.length && !x.g.text?.length), same = rest.filter(x => !empty.includes(x));
  return (
    <>
      {!plainly && SIDES.map(i => bare[i] && <p key={i} className="note warn">{names[i]} {without ?? 'không có lệnh để đọc phần này'}.</p>)}
      {some.map(({ g, lines, quiet, text }) => (
        <section key={g.id}>
          {!plainly && list.length > 1 && <h3 title={g.command || undefined}>{g.title}<small>{[g.solo ? `chỉ ${names[g.solo === 'a' ? 0 : 1]} có` : count([g]) ? `${count([g])} chỗ khác` : quiet.length ? '' : 'không thấy khác', g.lines.filter(l => l.how === 'same').length && `${g.lines.filter(l => l.how === 'same').length} giống`].filter(Boolean).join(', ')}</small></h3>}
          {poor(g).map(({ i, t }) => <p key={i} className="note warn">{t}{lines.some(l => l.how === (i ? 'a' : 'b')) && !g.gone[i] && !['ok', 'missing'].includes(g.lack[i]) && ' Chỗ ghi "không thấy" thì chưa chắc là không có.'}</p>)}
          {g.upto && <p className="note">Thư mục này nhiều file quá, mới so tới {g.upto}. Chọn một thư mục con để so tiếp phần sau.</p>}
          {lines.length > 0 && <Rows key={only + words.join()} lines={lines} g={g} names={names} go={go} can={can} onHover={onHover} />}
          {text && <Texts list={text} all={only === 'all'} solo={!!g.solo} />}
          {quiet.length > 0 && <>
            <button className="quiet" aria-expanded={calm.has(g.id)} onClick={() => setCalm(s => { const n = new Set(s); if (!n.delete(g.id)) n.add(g.id); return n; })}>{[quiet.some(l => l.how === 'calm') && `${quiet.filter(l => l.how === 'calm').length} dòng khác nhau là bình thường`, quiet.some(l => l.how === 'veiled') && `${quiet.filter(l => l.how === 'veiled').length} dòng chưa so được hết vì là bí mật hoặc không được phép đọc`].filter(Boolean).join(', ')}<Icon is="down" /></button>
            {calm.has(g.id) && <Rows lines={quiet} g={g} names={names} go={go} can={can} />}
          </>}
        </section>
      ))}
      {!words.length && same.length > 0 && <p className="hint alike"><b>Giống nhau:</b> {same.map(x => `${x.g.title}${x.g.lines.length > 1 ? ` (${x.g.lines.length})` : ''}`).join(', ')}.</p>}
      {!words.length && empty.length > 0 && <p className="hint alike"><b>Cả hai máy đều không có:</b> {empty.map(x => x.g.title).join(', ')}.</p>}
      {!some.length && words.length > 0 && <p className="none">Không có dòng nào khớp.</p>}
    </>
  );
}

// ---- Choosing

function Choose({ all, at, not, now, seen, onPick }: { all: Stand[]; at: string | null; not: string | null; now: (s: Stand) => string; seen: (s: Stand) => boolean; onPick: (id: string) => void }) {
  const [q, setQ] = useState(''), words = plain(q).split(/\s+/).filter(Boolean), list = all.filter(s => s.id !== not && words.every(w => plain(`${s.name} ${s.group} ${s.target ?? ''}`).includes(w)));
  const rank = (s: Stand) => (s.src ? 0 : seen(s) ? 1 : 2), sets = [['Đang mở', 0], ['Theo lần quét cũ', 1], ['Chưa mở lần nào', 2]] as const;
  return (
    <>
      {all.length > 8 && <input type="search" value={q} placeholder="Tìm server" aria-label="Tìm server để so" onChange={e => setQ(e.target.value)} />}
      {sets.map(([title, n]) => { const some = list.filter(s => rank(s) === n); return some.length > 0 && <div key={title}><h4>{title}</h4>{some.map(s => <button key={s.id} className="check" aria-current={s.id === at || undefined} onClick={() => onPick(s.id)}>{s.name}<small>{[s.group, now(s)].filter(Boolean).join(', ')}</small></button>)}</div>; })}
      {!list.length && <p>{all.length > 1 ? 'Không có server nào khớp.' : 'Mới có một server. Thêm server thứ hai ở danh sách bên trái.'}</p>}
    </>
  );
}
function KitForm({ kit, win, onSave, onDrop, onClose }: { kit: Kit; win: boolean; onSave: (k: Kit) => void; onDrop?: () => void; onClose: () => void }) {
  const [title, setTitle] = useState(kit.mine ? kit.title : ''), [topics, setTopics] = useState(kit.topics), [folders, setFolders] = useState(kit.folders.map(written).join(', ')), [error, setError] = useState('');
  const save = () => {
    const list = foldersIn(folders);
    if (!title.trim()) return setError('Đặt cho mẫu này một cái tên nha.');
    if (!topics.length) return setError('Chọn ít nhất một chủ đề.');
    if (list.includes(null)) return setError('Đường dẫn thư mục không dùng được dấu "..".');
    onSave({ id: kit.mine ? kit.id : `my:${Date.now()}`, title: title.trim(), hint: '', topics, folders: topics.includes('tree') ? [...new Set(list as string[])] : [], mine: true });
  };
  return (
    <Modal title={kit.mine ? `Sửa mẫu ${kit.title}` : 'Tạo mẫu so sánh'} onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); save(); }}>
        <label>Tên mẫu<input type="text" value={title} data-first autoComplete="off" placeholder="ví dụ: web server phải giống nhau" onChange={e => setTitle(e.target.value)} /></label>
        <div className="picks">{TOPICS.map(x => topicOf(x.id, win)!).map(t => <label key={t.id} className="tick"><input type="checkbox" checked={topics.includes(t.id)} onChange={e => setTopics(l => (e.target.checked ? TOPICS.map(x => x.id).filter(x => x === t.id || l.includes(x)) : l.filter(x => x !== t.id)))} /><span>{t.title}<small>{t.hint}</small></span></label>)}</div>
        {topics.includes('tree') && <label>Các thư mục cần so<input type="text" value={folders} autoComplete="off" spellCheck={false} placeholder={win ? 'C:\\inetpub, D:\\app' : '/etc, /opt/app'} onChange={e => setFolders(e.target.value)} /></label>}
        {error && <p className="note crit" role="alert">{error}</p>}
        <div className="btns"><button className="main">Lưu mẫu</button><button type="button" onClick={onClose}>Thôi</button>{onDrop && <button type="button" className="risky" onClick={onDrop}>Xóa mẫu này</button>}</div>
      </form>
    </Modal>
  );
}

type Props = {
  active: boolean; stands: Stand[]; targets: Targets;
  /** What was looked at last, and what somebody asked to compare: a new number means a new wish. */
  last: string | null; wish: { n: number; a?: string; b?: string };
  onOpen: (s: Stand, place?: string) => void; onConnect: (s: Stand) => void; onScan: (s: Stand[]) => void;
};
/** Two servers side by side: first as two models, then topic by topic. Only the topic that is open gets read. */
export function PairView({ active, stands, targets, last, wish, onOpen, onConnect, onScan }: Props) {
  const [who, setWho] = useState<Two<string | null>>([null, null]), [mine, setMine] = useState(own), [kitId, setKitId] = useState(() => recall('kit') ?? 'all'), [more, setMore] = useState<string[]>([]), [at, setAt] = useState('all'), [deep, setDeep] = useState<Spot | null>(null);
  const [only, setOnly] = useState<Only>('any'), [query, setQuery] = useState(''), [form, setForm] = useState<Kit | null>(null), [said, setSaid] = useState(''), [sweep, setSweep] = useState<number | null>(null), [, tick] = useState(0), [path, setPath] = useState(''), [clock, setClock] = useState(() => Date.now() / 1000), [paper, setPaper] = useView();
  const cells = useRef(new Map<string, Cell>()), told = useRef(new WeakMap<Snapshot, Map<string, Detail | null>>()), made = useRef(new Map<string, { a: Detail | null; b: Detail | null; list: Group[] }>()), stop = useRef(false), body = useRef<HTMLDivElement>(null), box = useRef<HTMLInputElement>(null);
  useEffect(() => { if (active) setClock(Date.now() / 1000); }, [active, targets]);

  // ---- The two
  const byId = new Map(stands.map(s => [s.id, s])), it: Two<Stand | null> = [byId.get(who[0] ?? '') ?? null, byId.get(who[1] ?? '') ?? null];
  const old = useOld(it.flatMap(s => (s && !s.src && s.target ? [{ target: s.target, name: s.name, group: s.group }] : [])), targets, active);
  const half = (s: Stand | null): Half | null => {
    if (!s) return null;
    if (s.src) return { it: s, snap: s.src.snapshot, past: s.src.live ? undefined : s.src.snapshot.taken_at };
    const m = old.list.find(x => x.key === `t:${s.target}`);
    return { it: s, snap: m?.snapshot ?? null, past: m?.past };
  };
  const h: Two<Half | null> = [half(it[0]), half(it[1])], [a, b] = h, both = !!a?.snap && !!b?.snap, live = !!a?.it.src?.live && !!b?.it.src?.live, names: Two<string> = [a?.it.name ?? '', b?.it.name ?? ''];
  if (active && a?.snap) setZone(a.snap.host.tz || '');
  const seen = (s: Stand) => !!s.target && targets.some(t => t.target === s.target);
  /** Somebody to stand next to this one: of its own group, and open rather than not. */
  const mate = (id: string | undefined) => {
    const s = id ? byId.get(id) : undefined, rank = (x: Stand) => (x.src?.live ? 4 : x.src ? 2 : seen(x) ? 1 : 0) + (s?.group && x.group === s.group ? 1.5 : 0);
    return stands.filter(x => x.id !== id && rank(x) > 1).sort((x, y) => rank(y) - rank(x))[0]?.id ?? null;
  };
  const heard = useRef(0);
  // Before anything is painted, so that the question which machines to take does not flash by when the answer is known.
  useLayoutEffect(() => {
    if (!active) return;
    if (wish.n && wish.n !== heard.current) { heard.current = wish.n; setWho([wish.a ?? null, wish.b ?? mate(wish.a)]); setAt('all'); setDeep(null); return; }
    if (!it[0] && !it[1]) { const first = last && byId.has(last) ? last : stands.find(s => s.src?.live)?.id ?? stands.find(s => s.src)?.id; if (first) setWho([first, mate(first)]); }
  }, [active, wish.n, stands.length]); // eslint-disable-line
  const choose = (i: 0 | 1, id: string) => { const s = byId.get(id)!; setWho(w => (i ? [w[0], id] : [id, w[1]])); setDeep(null); if (!s.src && !seen(s)) onConnect(s); };
  const swap = () => setWho(([x, y]) => [y, x]);

  // ---- What there is to compare, and what was read of it
  const kits = [...KITS, ...mine], kit = kits.find(k => k.id === kitId) ?? KITS[0], kind = system([a?.snap, b?.snap]), win = kind === 'windows', entries = useMemo(() => entriesOf(kit, more, [a?.snap, b?.snap]), [kit, more, a?.snap, b?.snap]);
  const takeKit = (k: Kit) => { setKitId(k.id); remember('kit', k.id); setMore([]); if (at !== 'all' && !entriesOf(k, [], [a?.snap, b?.snap]).some(e => e.id === at)) setAt('all'); setDeep(null); };
  const keep = (l: Kit[]) => { setMine(l); remember('kits', JSON.stringify(l)); };
  const key = (x: Half, id: string) => `${x.it.key ?? x.it.id}|${id}`;
  const read = useCallback(async (x: Half, id: string, fresh = false) => {
    const k = key(x, id), was = cells.current.get(k), put = (c: Cell) => { cells.current.set(k, c); tick(n => n + 1); };
    if (was?.busy || (was?.d && !fresh)) return;
    put({ d: was?.d, busy: true });
    try { put({ d: await x.it.src!.look(id, { fresh }) }); } catch (e) { put({ d: was?.d, error: why(e) }); }
  }, []);
  const readBoth = (e: Pick<Spot, 'ask' | 'other'>, fresh = false) => Promise.all(h.map((x, i) => (x?.it.src?.live && e.ask ? read(x, (i && e.other) || e.ask, fresh) : undefined)));
  const scanned = (topic: string, s: Snapshot) => { const m = told.current.get(s) ?? new Map<string, Detail | null>(); told.current.set(s, m); if (!m.has(topic)) m.set(topic, known(topic, s)); return m.get(topic) ?? undefined; };
  const me = useMemo(() => (a?.snap && b?.snap ? selves(a.snap, b.snap) : undefined), [a?.snap, b?.snap]);
  /** What both sides say to one question */
  const answer = (e: Spot): { state: 'none' | 'busy' | 'bad' | 'ok' | 'far'; list: Group[]; errors: string[]; at?: number } => {
    if (!both) return { state: 'none', list: [], errors: [] };
    const from = live && e.ask, c = SIDES.map(i => (from ? cells.current.get(key(h[i]!, (i && e.other) || e.ask!)) : { d: scanned(e.id.replace(/:.*/, ''), h[i]!.snap!) }) as Cell | undefined), errors = c.flatMap((x, i) => (x?.error ? [`${names[i]}: ${x.error}`] : []));
    if (!from && !c[0]?.d && !c[1]?.d) return { state: 'far', list: [], errors };
    if (!c[0]?.d || !c[1]?.d) return { state: errors.length ? 'bad' : c.some(x => x?.busy) ? 'busy' : 'none', list: [], errors };
    const k = `${key(h[0]!, e.id)}|${key(h[1]!, e.other ?? e.id)}`, was = made.current.get(k), da = c[0].d, db = c[1].d;
    if (was && was.a === da && was.b === db) return { state: 'ok', list: was.list, errors, at: Math.min(da.taken_at, db.taken_at) };
    const inside = /^(svc|ctr|file):/.test(e.id), list = inside ? groups(closer(da), closer(db), me) : groups(da, db, me);
    made.current.set(k, { a: da, b: db, list });
    return { state: 'ok', list, errors, at: Math.min(da.taken_at, db.taken_at) };
  };
  const entry = entries.find(e => e.id === at) ?? null, spot: Spot | null = deep ?? entry, ready = active && live && spot?.ask ? `${key(a!, '')}${key(b!, '')}${spot.ask}${spot.other ?? ''}` : '';
  useEffect(() => { if (ready) void readBoth(spot!); }, [ready]); // eslint-disable-line
  useEffect(() => { setOnly('any'); setQuery(''); body.current?.scrollTo(0, 0); }, [at, deep]);
  const all = async () => {
    stop.current = false;
    for (let i = 0; i < entries.length && !stop.current; i++) { setSweep(i); await readBoth(entries[i]); }
    setSweep(null);
  };
  // Another server on one side: what was going to be read is no longer wanted.
  useEffect(() => { stop.current = true; }, [who]);

  const pair = useMemo(() => (a?.snap && b?.snap ? twin(a.snap, b.snap) : null), [a?.snap, b?.snap]), marks = useMemo(() => pair?.marks ?? [], [pair]), real = (i: 0 | 1, id: string) => pair?.real[i].get(id) ?? id;
  const wide: Group[] = useMemo(() => [{
    id: 'marks', title: 'Toàn cảnh', columns: ['Cái gì', 'Ở đây'], command: '', lack: ['ok', 'ok'], notes: [[], []], gone: [false, false],
    lines: marks.map((m): Line => { const r = (i: 0 | 1): Row => ({ cells: [m.label, m.on === 'both' ? m.say[i] : m.say[i].replace(/^chỉ có ở đây(, )?/, '') || kin[m.kind] || 'có'], link: m.id, severity: m.crit[i] ? 'crit' : undefined }); return { key: m.label, a: m.on === 'b' ? undefined : r(0), b: m.on === 'a' ? undefined : r(1), how: m.on === 'both' ? 'diff' : m.on, cols: m.on === 'both' ? [1] : [] }; }),
  }], [marks]);
  const got = at === 'all' && !deep ? null : spot && answer(spot), list = got ? got.list : wide, tally = (how: How) => list.reduce((n, g) => n + (g.solo ? Number(g.solo === how) : (g.text ?? g.lines).filter(l => l.how === how).length), 0), n = { a: tally('a'), b: tally('b'), diff: tally('diff'), same: tally('same') }, sum = n.a + n.b + n.diff;
  const can = (l: Line) => !!(deeper(l) && live) || (!!(l.a ? !l.b : l.b) && !!(l.a ?? l.b)!.link && /^(svc|ctr|file|dir|port|mnt|vol|pid|os|cpu|mem|disk|nic):?/.test((l.a ?? l.b)!.link!));
  const dive = (x: string, y: string, name?: string) => { const [p, q] = [real(0, x), real(1, y)]; setDeep(p === q ? { id: p, ask: p } : { id: p, ask: p, other: q, name }); };
  const go = (l: Line) => { const id = live ? deeper(l) : null; if (id) dive(...id, l.key); else { const i = l.a ? 0 : 1; onOpen(h[i]!.it, real(i, (l.a ?? l.b)!.link!)); } };

  // ---- Out of here
  const take = (): string => report(`So ${names[0]} với ${names[1]}`, [`${names[0]}${a?.past ? ` (lần quét ${moment(a.past)})` : ''}`, `${names[1]}${b?.past ? ` (lần quét ${moment(b.past)})` : ''}`], [{ title: 'Toàn cảnh', list: wide }, ...entries.flatMap(e => { const x = answer(e); return x.state === 'ok' ? [{ title: e.title, list: x.list }] : []; })]);
  const save = async (how: 'copy' | 'file') => {
    try {
      const text = take(), d = new Date();
      if (how === 'copy') setSaid((await copy(text)) ? 'Đã chép những chỗ khác nhau, dán vào ticket hay chat là được.' : 'Máy không cho chép. Thử lưu ra file.');
      else { const f = await saveAs(`so-${names.join('-').replace(/[^\w.-]+/g, '_')}-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.md`, new Blob([text], { type: 'text/markdown' })); if (f) setSaid(`Đã lưu ${f}`); }
    } catch (e) { setSaid(why(e)); }
  };
  useEffect(() => { if (!said) return; const t = setTimeout(() => setSaid(''), 6000); return () => clearTimeout(t); }, [said]);
  const heading = both ? `So ${names[0]} với ${names[1]}` : 'So hai máy';
  useEffect(() => { if (active) document.title = `${heading} - server-xray`; }, [active, heading]);
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = e => {
    if (!active || document.querySelector('dialog')) return;
    const typing = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName);
    if (e.key === 'Escape') { if (typing) (e.target as HTMLElement).blur(); else if (query) setQuery(''); else if (deep) setDeep(null); else if (at !== 'all') setAt('all'); }
    if (e.key === '/' && !typing) { e.preventDefault(); box.current?.focus(); }
  };
  useEffect(() => { const f = (e: KeyboardEvent) => keys.current(e); addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, []);

  const say = (s: Stand) => { if (s.state === 'wait') return 'đang kết nối'; if (s.src) return s.src.live ? '' : `quét ${ago(s.src.snapshot.taken_at, clock)}`; const t = targets.find(x => x.target === s.target); return t ? ago(t.last.taken, clock) : s.state === 'bad' ? 'không vào được' : ''; };
  const under = (x: Half) => (x.it.state === 'wait' ? 'đang kết nối...' : x.it.error ? 'chưa vào được, đang xem lần quét cũ' : x.past ? `theo lần quét ${ago(x.past, clock)}` : x.snap?.host.os ?? '');
  const title = deep ? deep.name ?? written(deep.id.slice(deep.id.indexOf(':') + 1)) : entry?.title ?? 'Toàn cảnh', warn = [...(got && !deep ? copies(got.list) : []), ...(both && !deep && (!got || at === 'os') ? [clocks(a!.snap!, b!.snap!)] : [])].filter(t => t !== null), asked = live && !!spot?.ask;
  const words = plain(query).split(/\s+/).filter(Boolean);
  const chips: [Only, string, number][] = [['any', 'Chỗ khác nhau', sum], ['a', `Chỉ có ở ${names[0]}`, n.a], ['b', `Chỉ có ở ${names[1]}`, n.b], ['diff', 'Cùng có nhưng khác', n.diff], ['all', 'Cả chỗ giống', sum + n.same + tally('calm') + tally('veiled')]];
  const reread = () => { if (asked) void readBoth(spot!, true); else onScan(h.flatMap(x => (x?.it.src?.live ? [x.it] : []))); }, scanning = h.some(x => x?.it.busy), reading = asked ? SIDES.some(i => h[i] && cells.current.get(key(h[i]!, (i && spot!.other) || spot!.ask!))?.busy) : scanning;
  const teams = kit.id === 'all' || kit.mine ? [...new Set(entries.map(e => e.team))] : [''], addFolder = () => { const f = folder(path); if (!f || lastOf(f) === '' || (f[0] !== '/') !== win || /^.:\/$/.test(f)) return setSaid(`Chọn một thư mục cụ thể, ví dụ ${win ? 'D:\\app' : '/opt/app'}.`); if (!foldersOf(kit, [a?.snap, b?.snap]).includes(f)) setMore(l => [...new Set([...l, f])]); setAt(`tree:${f}`); setDeep(null); setPath(''); };

  return (
    <div className="app duo">
      <header className="head">
        <h1>So hai máy</h1>
        {SIDES.map(i => (
          <div key={i} className="who">
            {i === 1 && <button className="swap" aria-label="Đổi hai bên cho nhau" title="Đổi hai bên cho nhau" disabled={!a || !b} onClick={swap}><Icon is="swap" /></button>}
            <Menu label={<>{h[i] ? <span><b>{h[i]!.it.name}</b><small>{under(h[i]!)}</small></span> : <span><b>Chọn máy</b></span>}<Icon is="down" /></>} name={h[i] ? `Đổi máy bên ${i ? 'phải' : 'trái'}, đang là ${h[i]!.it.name}` : `Chọn máy bên ${i ? 'phải' : 'trái'}`}>
              <Choose all={stands} at={who[i]} not={who[1 - i]} now={say} seen={seen} onPick={id => choose(i, id)} />
            </Menu>
          </div>
        ))}
      </header>

      <nav className="topics" aria-label="So cái gì">
        <Menu label={<><span>{kit.id === 'all' ? 'Mẫu so sánh' : kit.title}</span><Icon is="down" /></>} name="Chọn mẫu so sánh">
          {kits.map(k => <button key={k.id} className="check" aria-current={k.id === kit.id || undefined} onClick={() => takeKit(k)}><span>{k.title}{(k.hint || k.mine) && <em>{k.hint || k.topics.map(t => topicOf(t, win)?.title).filter(Boolean).slice(0, 4).join(', ')}</em>}</span></button>)}
          <hr />
          <button onClick={() => setForm({ ...kit, folders: foldersOf(kit, [a?.snap, b?.snap]), mine: false })}>Tạo mẫu riêng</button>
          {kit.mine && <button onClick={() => setForm(kit)}>Sửa mẫu đang dùng</button>}
        </Menu>
        <div className="items">
        <button aria-pressed={at === 'all' && !deep} onClick={() => { setAt('all'); setDeep(null); }}>Toàn cảnh{both && (marks.length ? <small>{marks.length}</small> : ALIKE)}</button>
        {teams.map(t => (
          <div key={t}>
            {t && <h4>{t}</h4>}
            {entries.filter(e => !t || e.team === t).map(e => {
              const x = answer(e), c = x.state === 'ok' ? count(x.list) : 0;
              return <button key={e.id} title={e.id.startsWith('tree:') ? e.title : e.hint} aria-pressed={at === e.id} className={x.state === 'busy' ? 'wait' : x.state === 'far' ? 'far' : undefined} onClick={() => { setAt(e.id); setDeep(null); }}><span>{e.id.startsWith('tree:') ? brief(e.title, 26) : e.title}</span>{x.state === 'busy' ? <i className="block" aria-label="đang đọc" /> : x.state === 'bad' ? <small className="crit">lỗi</small> : x.state === 'ok' ? c ? <small>{c}</small> : x.list.some(blind) ? <small title="chưa đọc được hết" aria-label="chưa đọc được hết">?</small> : ALIKE : null}</button>;
            })}
            {(!t || t === 'File') && kit.topics.includes('tree') && live && <form className="with" onSubmit={e => { e.preventDefault(); addFolder(); }}><input type="text" value={path} spellCheck={false} autoComplete="off" placeholder="thư mục khác" aria-label="So thêm một thư mục" onChange={e => setPath(e.target.value)} /></form>}
          </div>
        ))}
        {live && entries.some(e => e.ask) && (sweep === null ? <button className="sweepall" disabled={entries.every(e => answer(e).state === 'ok')} onClick={() => void all()}>So hết {entries.length} mục</button> : <button className="sweepall" onClick={() => { stop.current = true; }}>Đang so {sweep + 1}/{entries.length}, bấm để dừng</button>)}
        </div>
      </nav>

      <main>
        {!both ? <div className="picker">{SIDES.map(i => (
          <div key={i}>{!h[i] ? <><h2>{i ? 'Máy thứ hai' : 'Máy thứ nhất'}</h2><div className="offer"><Choose all={stands} at={null} not={who[1 - i]} now={say} seen={seen} onPick={id => choose(i, id)} /></div></>
            : h[i]!.snap ? <><h2>{h[i]!.it.name}</h2><p className="kind">{under(h[i]!)}</p></>
            : <><h2>{h[i]!.it.name}</h2><p className="kind">{h[i]!.it.state === 'wait' ? 'Đang kết nối và đọc máy này...' : old.error ? old.error : h[i]!.it.error ? h[i]!.it.error : h[i]!.it.state === 'bad' ? 'Chưa vào được máy này.' : old.left ? 'Đang nạp lần quét cũ...' : 'Máy này chưa mở lần nào nên chưa có gì để so.'}</p>{h[i]!.it.state !== 'wait' && !old.left && <div className="btns"><button className="main" onClick={() => onConnect(h[i]!.it)}>Kết nối</button></div>}</>}</div>
        ))}</div> : <>
          {!got && pair && <Models key={`${who.join('|')}`} active={active} pair={pair} names={names} tag={who.join('|')} paper={paper} setPaper={setPaper} go={id => { const l = wide[0].lines.find(x => (x.a ?? x.b)!.link === id); if (l && can(l)) go(l); else if (!l && live && /^(svc|ctr):/.test(id)) dive(id, id, spoken(id)); }}>
            {over => <div className="under pairs">{tools()}<div className="scroll" ref={body}>{warn.map(t => <p key={t} className="note warn">{t}</p>)}{marks.length ? <Compared plainly list={wide} names={names} roots={[{ root: true }, { root: true }]} only={only} words={words} go={go} can={can} onHover={over} /> : <p className="none">Theo lần quét thì hai máy chạy cùng những thứ như nhau. Mở từng chủ đề bên trái để so kỹ hơn.</p>}</div></div>}
          </Models>}
          {got && <div className="part pairs">
            {tools()}
            <div className="scroll" ref={body}>
              {warn.map(t => <p key={t} className="note warn">{t}</p>)}
              {got.errors.map(t => <p key={t} className="note crit" role="alert">{t}</p>)}
              {got.state === 'ok' ? <Guard on={got.list}>{!sum && !words.length && !got.list.some(blind) && <p className="lead">{got.list.every(g => !g.lines.length && !g.text?.length) ? 'Cả hai máy đều không có phần này.' : 'Hai máy giống nhau ở phần này.'}</p>}<Compared key={at + deep?.id} list={got.list} names={names} without={deep ? undefined : topicOf(at, win)?.without} roots={[a!, b!].map(x => (x.it.src ? rights(x.it.src) : {})) as Two<Rights>} only={only} words={words} go={go} can={can} /></Guard>
                : got.state === 'far' ? <div className="note">Lần quét không giữ phần này. {h.filter(x => x && !x.it.src?.live).map(x => <button key={x!.it.id} className="link" onClick={() => onConnect(x!.it)}>Kết nối vào {x!.it.name}</button>).flatMap((x, i) => (i ? [' và ', x] : [x]))} để so.</div>
                : got.state === 'bad' ? <div className="btns"><button onClick={() => void readBoth(spot!, true)}>Thử lại</button></div> : <Waiting what={`${title} trên cả hai máy`} />}
            </div>
          </div>}
        </>}
        {said && <p className="toast" role="status">{said}</p>}
      </main>
      {form && <KitForm kit={form} win={win} onClose={() => setForm(null)} onSave={k => { keep(kits.some(x => x.id === k.id) ? mine.map(x => (x.id === k.id ? k : x)) : [...mine, k]); takeKit(k); setForm(null); }} onDrop={form.mine ? () => { keep(mine.filter(x => x.id !== form.id)); takeKit(KITS[0]); setForm(null); } : undefined} />}
    </div>
  );

  /** What is being compared, how much of it to show, and what can be done with it. */
  function tools() {
    return (
      <div className="tools">
        {deep && <button className="up" aria-label="Quay lại" title="Quay lại (Esc)" onClick={() => setDeep(null)}><Icon is="back" /></button>}
        <h2 title={list.length === 1 && list[0].command || undefined}>{title}</h2>
        <div className="ways">{sum + n.same > 0 && chips.filter(([id, , c]) => id === 'any' || (id === 'all' ? got && c > sum : c > 0 && c < sum)).map(([id, text, c]) => <button key={id} aria-pressed={only === id} onClick={() => setOnly(id)}>{text}<small>{c}</small></button>)}</div>
        <span className="hands">
        <input ref={box} type="search" value={query} placeholder="Lọc" aria-label="Lọc trong chủ đề này" onChange={e => setQuery(e.target.value)} />
        {deep && SIDES.map(i => <button key={i} onClick={() => onOpen(h[i]!.it, (i && deep.other) || deep.id)}>Xem ở {names[i]}</button>)}
        {(live || h.some(x => x?.it.src?.live)) && <button disabled={reading} title={got?.at ? `Đọc lúc ${moment(got.at)}` : undefined} onClick={reread}>{reading ? 'Đang đọc...' : asked ? 'Đọc lại' : live ? 'Quét lại hai máy' : `Quét lại ${names[a?.it.src?.live ? 0 : 1]}`}</button>}
        <Menu end label={<Icon is="dots" />} name="Việc khác"><button onClick={() => void save('copy')}>Chép những chỗ khác nhau</button><button onClick={() => void save('file')}>Lưu ra file<small>Markdown</small></button>{!got && WEBGL && <><hr /><button onClick={() => setPaper(!paper)}>{paper ? 'Hiện hai mô hình 3D' : 'Ẩn hai mô hình 3D'}</button></>}</Menu>
        </span>
      </div>
    );
  }
}

/** The two machines as two models that turn together. */
function Models({ active, pair, names, tag, paper, setPaper, go, children }: { active: boolean; pair: ReturnType<typeof twin>; names: Two<string>; tag: string; paper: boolean; setPaper: (flat: boolean, forced?: boolean) => void; go: (id: string) => void; children: (over: (id: string | null) => void) => ReactNode }) {
  const palette = usePalette(), [hovered, setHovered] = useState<string | null>(null), [on, setOn] = useState<0 | 1 | null>(null), [labels, setLabels] = useState<Two<HTMLDivElement | null>>([null, null]);
  const left = useRef<Api>(null), right = useRef<Api>(null), apis = [left, right], lead = useRef<0 | 1>(0), due = useRef(0), tips = useRef<Two<HTMLDivElement | null>>([null, null]), seat = useRef<{ on: boolean; entry: Entry }>({ on: active, entry: START });
  if (seat.current.on !== active) { const pose = left.current?.pose(); seat.current = { on: active, entry: active ? seat.current.entry : pose ? { from: null, pose } : START }; }
  /** The one that is not being turned takes the view of the other. */
  const follow = () => { due.current = 0; const l = apis[lead.current].current, f = apis[1 - lead.current].current; if (l && f && !alike(l.pose(), f.pose())) f.look(l.pose()); };
  const moved = (i: 0 | 1) => { if (i === lead.current) follow(); else due.current ||= requestAnimationFrame(follow); };
  useEffect(() => () => cancelAnimationFrame(due.current), []);
  const lit = useMemo(() => (pair.marks.length ? new Set(pair.marks.map(m => m.id)) : null), [pair]), mark = hovered ? pair.marks.find(m => m.id === hovered) : undefined, worlds = [pair.a, pair.b];
  const hover = (i: 0 | 1) => (id: string | null, x: number, y: number) => {
    setHovered(id); setOn(id ? i : null);
    const t = tips.current[i];
    if (t) t.style.transform = `translate(${Math.round(Math.max(6, Math.min(x + 16, t.parentElement!.clientWidth - t.offsetWidth - 8)))}px,${Math.round(Math.min(y + 18, t.parentElement!.clientHeight - t.offsetHeight - 8))}px)`;
  };
  return (
    <div className={`stage twins${paper ? ' flat' : ''}`} style={paper ? undefined : { gridTemplateRows: `minmax(200px,1fr) min(46cqh,${pair.marks.length * 34 + 96}px)` }}>
      {!paper && <div className="two">{SIDES.map(i => (
        <div key={i} className="view" aria-label={names[i]} onPointerEnter={() => { lead.current = i; }} onPointerDown={() => { lead.current = i; }} onWheel={() => { lead.current = i; }}>
          <Guard on={pair} more={<button onClick={() => setPaper(true)}>Chỉ xem danh sách</button>}>{active && <Scene world={worlds[i]} palette={palette} lit={lit} selected={null} hovered={hovered} chapter="all" above={false} playing={false} focus={null} entry={seat.current.entry} tag={tag} onPick={id => id && go(id)} onHover={hover(i)} api={apis[i]} labels={labels[i]} onPose={() => moved(i)} onLost={() => setPaper(true, true)} onSlow={() => {}} />}</Guard>
          <div className="labels" ref={el => { if (el && labels[i] !== el) setLabels(l => (i ? [l[0], el] : [el, l[1]])); }} />
          <div className="tip" ref={el => { tips.current[i] = el; }} style={hovered && on === i && (mark || worlds[i].tips.has(hovered)) ? undefined : { visibility: 'hidden' }} aria-hidden>{hovered && (mark ? <><b>{mark.label}</b>{SIDES.map(s => <span key={s}>{names[s]}: {mark.say[s]}</span>)}</> : (worlds[i].tips.get(hovered) ?? '').split('\n').map((t, k) => (k ? <span key={k}>{t}</span> : <b key={k}>{t}</b>)))}</div>
        </div>
      ))}</div>}
      {children(setHovered)}
    </div>
  );
}
