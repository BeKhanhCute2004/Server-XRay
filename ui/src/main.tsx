import { StrictMode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import packed from '../../samples/session.json.gz?inline';
import { CASES } from './cases';
import { gb, setZone, span } from './format';
import Grid from './Grid';
import { CHAPTERS, ChapterPanel } from './Panels';
import { type Extra, LEGEND, READ, buildPlace } from './place';
import Reader, { Copy, type Linker } from './Reader';
import Scene, { type Api, type Entry, type Palette, type Pose } from './Scene';
import { CaseSide, type Go, PlaceSide, kindName } from './Side';
import { Absent, PLACE, type Source, clean, connect, inside, isSnapshot, liveKey, nameOf, needle, placeOf, recorded, split } from './source';
import './style.css';
import type { Chapter, Detail, Part, Session, Severity, Text, XNode } from './types';
import { build, stress } from './world';

const GROUP: Record<string, string> = { host: 'Thông tin máy', network: 'Port', connections: 'Kết nối', processes: 'Tiến trình', services: 'Service', storage: 'Ổ đĩa', containers: 'Container', logs: 'Log' };
const STATUS: Record<string, string> = { partial: 'Thiếu quyền đọc chi tiết', denied: 'Không có quyền đọc', missing: 'Server không có lệnh này', timeout: 'Quá giờ', failed: 'Không đọc được' };
const TONES = ['bg', 'line', 'hot', 'hotter', 'ground', 'slab', 'kernel', 'deck', 'board', 'chip', 'metal', 'gold', 'service', 'container', 'process', 'net', 'local', 'store', 'crate', 'cache', 'dir', 'log', 'conf', 'data', 'ink', 'crit', 'warn', 'ram0', 'ram1', 'ram2', 'ram3', 'ram4', 'ram5'];
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function readPalette(): Palette {
  // The browser resolves light-dark() for us once the value sits in a real property.
  const probe = document.body.appendChild(document.createElement('i'));
  const get = (k: string) => { probe.style.color = `var(--${k})`; return getComputedStyle(probe).color; };
  const p = Object.fromEntries(TONES.map(k => [k, get(k)])) as Palette;
  probe.remove();
  return p;
}

async function unpack(url: string): Promise<Session> {
  const raw = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), c => c.charCodeAt(0));
  return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
}

type Got = { key: string; d?: Detail; error?: string };
/** Reads one place and keeps showing the old answer while it is read again. */
function useLook(src: Source, id: string | null, round = 0) {
  const [got, set] = useState<Got | null>(null), key = `${round} ${id}`;
  // Decided once per visit, so that a text never changes under the eyes of someone reading it.
  const ready = useMemo(() => (id && !round && !src.stale(id) ? src.peek(id) : null), [src, id, round]);
  useEffect(() => {
    if (!id || ready) return;
    let live = true;
    src.look(id, { fresh: round > 0 }).then(d => { if (live) set({ key, d }); }, e => { if (live) set({ key, error: e instanceof Absent ? 'absent' : e.message }); });
    return () => { live = false; };
  }, [src, id, key, ready, round]);
  const mine = got && got.key.slice(got.key.indexOf(' ') + 1) === id ? got : null;
  return { d: ready ?? mine?.d ?? (id ? src.peek(id) : null), error: got?.key === key ? got.error : undefined, busy: !!id && !ready && got?.key !== key };
}

function Waiting({ what }: { what: string }) {
  const [s, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set(x => x + 1), 1000); return () => clearInterval(t); }, []);
  return <p className="wait" role="status">Đang đọc {what}{s > 1 ? `, ${s} giây` : ''}...</p>;
}

const EMPTY: Record<string, string> = { ...STATUS, ok: 'Không có gì ở đây.' };

/** One tab of a place: its table or its text, with the command that gives the same thing by hand. */
function PartView({ p, d, src, go, can, only }: { p: Part; d: Detail; src: Source; go: Go; can: (id: string) => boolean; only: string | null }) {
  const [page, setPage] = useState<{ text: Text; raw: boolean } | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { setPage(null); setError(''); }, [d, p.id]);
  const read = async (at: string, raw: boolean) => {
    setBusy(true); setError('');
    try { const x = await src.look(d.id, { at, raw }); const t = x.parts.find(q => q.id === p.id)?.text; if (t) setPage({ text: t, raw }); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  const s = src.snapshot, box = inside(d.kind === 'grep' ? needle(split(d.id)[1])[0] : split(d.id)[1], s), root = box?.top ?? (d.kind === 'ctr' ? d.facts.find(f => f.link?.endsWith('/root'))?.link?.slice(4) ?? '' : '');
  // A path written inside a container means a path in that container.
  const link: Linker = useCallback((path, ip) => {
    const ids = ip ? [`peer:${ip}`] : path ? [`file:${root}${path.replace(/\/$/, '')}`, `dir:${root}${path.replace(/\/$/, '')}`, ...(root ? [] : [`mnt:${path}`])] : [];
    if (ip === '0.0.0.0' || ip?.startsWith('127.') || path === '/' || (path && src.live && !/^\/(etc|var|opt|srv|home|root|usr|data|tmp|run|mnt|media|boot|app|proc|sys|dev|backup|lib)\b/.test(path))) return null;
    return ids.find(i => can(i)) ?? null;
  }, [root, src, can]);
  const text = page?.text ?? p.text, now = d.taken_at;
  return (
    <div className="part">
      <p className="cmd"><span>Tự gõ thì là</span><code>{p.command}</code><Copy text={p.command} /></p>
      {error && <p className="note crit" role="alert">{error}</p>}
      {p.status !== 'ok' && <p className="note warn">{STATUS[p.status] ?? p.status}{p.status === 'partial' || p.status === 'denied' ? ': dùng tài khoản có sudo thì thấy đủ hơn.' : '.'}</p>}
      {text ? <Reader text={text} link={link} go={go} busy={busy} raw={page?.raw} onPage={src.live && d.kind === 'file' ? n => read(n, !!page?.raw) : undefined} mark={d.kind === 'grep' ? needle(d.id)[1] : undefined} onRaw={src.live && !page?.raw ? () => read(String(text.page), true) : undefined} />
        : p.table ? <Grid key={d.id + p.id} table={p.table} now={now} go={go} can={can} only={only} /> : <p className="none">{EMPTY[p.status] ?? p.status}</p>}
    </div>
  );
}

const worst = (d: Detail, part: string): Severity | '' => (d.notes.some(n => n.part === part && n.severity === 'crit') ? 'crit' : d.notes.some(n => n.part === part && n.severity === 'warn') ? 'warn' : '');
const filled = (p: Part) => (p.table ? p.table.rows.length > 0 : !!p.text?.body.trim());

function App({ first }: { first: Source }) {
  const [src, setSrc] = useState(first), [opened, setOpened] = useState(0), [heavy, setHeavy] = useState(false), [bench, setBench] = useState<string | null>(null), [error, setError] = useState('');
  const [trail, setTrail] = useState<string[]>([]), [entry, setEntry] = useState<Entry>({ from: null }), [tabs, setTabs] = useState<Record<string, string>>({});
  const [rounds, setRounds] = useState<Record<string, number>>({}), [asked, setAsked] = useState<string[]>([]), [only, setOnly] = useState<string | null>(null);
  const [query, setQuery] = useState(''), [chapter, setChapter] = useState<Chapter>('all'), [hovered, setHovered] = useState<string | null>(null), [near, setNear] = useState<string | null>(null);
  const [caseLit, setCaseLit] = useState<Set<string>>(new Set()), [toast, setToast] = useState(''), [scanning, setScanning] = useState(false);
  const [playing, setPlaying] = useState(() => !calm()), [palette, setPalette] = useState(readPalette), [labels, setLabels] = useState<HTMLDivElement | null>(null);
  const api = useRef<Api>(null), poses = useRef(new Map<string, Pose>()), tipBox = useRef<HTMLDivElement>(null), side = useRef<HTMLElement>(null), search = useRef<HTMLInputElement>(null);

  const s = src.snapshot, h = s.host, now = h.now || s.taken_at;
  setZone(h.tz || '');
  const here = trail.at(-1) ?? null, theCase = here?.startsWith('case:') ? CASES.find(c => c.id === here.slice(5)) : undefined, place = here && !theCase ? here : null;
  const [kind, arg] = split(place ?? '');

  useEffect(() => {
    const f = () => setPalette(readPalette());
    const mq = matchMedia('(prefers-color-scheme: dark)'), mo = new MutationObserver(f);
    mq.addEventListener('change', f);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { mq.removeEventListener('change', f); mo.disconnect(); };
  }, []);

  // ---- What is known about the place on screen
  const { d, error: failed, busy } = useLook(src, place, place ? rounds[place] : 0);
  const folder = kind === 'dir' || kind === 'mnt', dirId = kind === 'mnt' ? `dir:${arg}` : null, sizeId = `size:${arg}`, bigId = `big:${arg}`;
  const dir = useLook(src, dirId, place ? rounds[place] : 0), size = useLook(src, folder && (asked.includes(sizeId) || src.peek(sizeId)) ? sizeId : null), big = useLook(src, folder && (asked.includes(bigId) || src.peek(bigId)) ? bigId : null);
  const parts = useMemo((): Part[] => {
    if (!d) return [];
    const own = [...d.parts];
    if (kind === 'mnt' && dir.d) own.unshift(...dir.d.parts);
    if (folder) {
      const blank = (id: string, title: string, command: string): Part => ({ id, title, status: 'ask', command });
      own.push(size.d?.parts[0] ?? blank('sizes', 'Dung lượng từng thư mục', `du -xh --max-depth=2 ${arg} | sort -rh`), big.d?.parts[0] ?? blank('big', 'File nặng nhất', `find ${arg} -xdev -type f -size +50M`));
    }
    return own;
  }, [d, dir.d, size.d, big.d, kind, folder, arg]);
  const extra = useMemo((): Extra => ({ dir: dir.d ?? undefined, size: size.d ?? undefined }), [dir.d, size.d]);

  // ---- The world on screen
  const shown = useMemo(() => (heavy ? stress(s) : s), [s, heavy]);
  const root = useMemo(() => build(shown), [shown]);
  const placeWorld = useMemo(() => (d && place ? buildPlace(d, extra, s) : null), [d, extra, s, place]);
  const world = place ? placeWorld ?? root : root;
  const scene3 = place ? !!placeWorld : true;
  const firstText = parts.find(p => filled(p)) ?? parts[0], tab = place && d ? (tabs[place] && (tabs[place] === '3d' ? scene3 : parts.some(p => p.id === tabs[place])) ? tabs[place] : scene3 ? '3d' : firstText?.id) : '3d';
  const flat = place !== null && tab !== '3d', part = flat ? parts.find(p => p.id === tab) : undefined;

  // ---- Moving around
  const can = useCallback((id: string) => (src.live ? split(id)[0] in PLACE : !!src.peek(placeOf(id, s))), [src, s]);
  const toastTimer = useRef(0);
  const say = (t: string) => { setToast(t); clearTimeout(toastTimer.current); toastTimer.current = setTimeout(() => setToast(''), 5000); };
  const travel = (t: string[], from: Entry['from']) => {
    if (api.current && !flat) poses.current.set(here ?? '', api.current.pose());
    setEntry({ from, pose: from === 'out' ? poses.current.get(t.at(-1) ?? '') : undefined });
    setTrail(t); setHovered(null); setNear(null); setOnly(null); setQuery('');
    if (src.live) history[t.length > trail.length ? 'pushState' : 'replaceState'](t, '');
    side.current?.scrollTo(0, 0);
    if (innerWidth <= 820) scrollTo(0, 0);
  };
  const up = (n: number) => travel(trail.slice(0, n), 'out');
  const go: Go = (raw, tabId) => {
    const id = placeOf(raw, s);
    if (id !== here && !id.startsWith('case:') && !can(id)) return say(`Bản mẫu không ghi lại ${nameOf(id, s)}. Khi nối vào server thật thì bấm đâu cũng đọc được.`);
    if (tabId) setTabs(t => ({ ...t, [id]: tabId }));
    if (id === here) return;
    const i = trail.indexOf(id);
    if (i >= 0) return up(i + 1);
    if (!flat) api.current?.dive(raw);
    travel([...trail, id], 'in');
  };
  useEffect(() => {
    if (!src.live) return;
    const f = (e: PopStateEvent) => { setEntry({ from: 'out', pose: poses.current.get(e.state?.at(-1) ?? '') }); setTrail(Array.isArray(e.state) ? e.state : []); };
    addEventListener('popstate', f);
    return () => removeEventListener('popstate', f);
  }, [src.live]);
  // Asked for a file but it is a folder: go on to the folder instead.
  useEffect(() => { if (d?.moved && d.moved !== here) setTrail(t => [...t.slice(0, -1), d.moved!]); }, [d, here]);
  const keys = useRef((_: KeyboardEvent) => {});
  keys.current = e => {
    const typing = /INPUT|TEXTAREA/.test((e.target as HTMLElement).tagName);
    if (e.key === 'Escape') { if (typing) (e.target as HTMLElement).blur(); else if (trail.length) up(trail.length - 1); }
    if (e.key === '/' && !typing) { e.preventDefault(); search.current?.focus(); }
  };
  useEffect(() => { const f = (e: KeyboardEvent) => keys.current(e); addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, []);

  const open3 = (c: Chapter) => { setChapter(c); setQuery(''); api.current?.go(c); };
  const ALIAS: Record<string, string> = { core: 'cores', use: 'uses', gate: 'conns', tower: 'conns', card: 'raw', platter: 'parts' };
  const pick = (id: string | null) => {
    if (!id) return;
    if (id[0] === '#') return open3(id.slice(1) as Chapter);
    const [k, a] = split(id), t = k === 'part' ? a : ALIAS[k];
    if (t && place) { if (parts.some(p => p.id === t)) setTabs(x => ({ ...x, [place]: t })); return; }
    if (k in PLACE || /^(vol|bind|proc|svc|ctr|mnt|port|peer)$/.test(k)) go(id);
  };
  const hover = useCallback((id: string | null, x: number, y: number) => {
    setHovered(id);
    const t = tipBox.current;
    if (t) t.style.transform = `translate(${Math.round(Math.min(x + 16, t.parentElement!.clientWidth - t.offsetWidth - 8))}px,${Math.round(Math.min(y + 18, t.parentElement!.clientHeight - t.offsetHeight - 8))}px)`;
  }, []);
  // Relations light up only once the mouse has settled, otherwise the scene flickers.
  useEffect(() => { const t = setTimeout(() => setNear(hovered), hovered ? 160 : 60); return () => clearTimeout(t); }, [hovered]);

  // ---- Search: names from the scan, typed places, and rows of everything read so far
  const q = query.trim().toLowerCase();
  // The name itself comes before a name that starts with it, contains it, or only mentions it.
  const hits = useMemo(() => {
    const near = (n: XNode) => { const l = n.label.toLowerCase(); return l === q ? 0 : l.startsWith(q) ? 1 : l.includes(q) ? 2 : Object.values(n.detail).join(' ').toLowerCase().includes(q) ? 3 : 4; };
    return q ? shown.nodes.map(n => ({ n, k: near(n) })).filter(x => x.k < 4).sort((a, b) => a.k - b.k).map(x => x.n) : [];
  }, [q, shown]);
  const typed = useMemo(() => {
    const t = query.trim(), out: string[] = [];
    if (/^\/\S*/.test(t)) out.push(...[`dir:${t.length > 1 ? t.replace(/\/$/, '') : t}`, `file:${t}`].filter(id => (src.live ? id.startsWith('file:') !== (t.endsWith('/') || t === '/') : !!src.peek(id))));
    if (/^\d+$/.test(t) && (src.live || src.peek(`pid:${t}`))) out.push(`pid:${t}`);
    if (/^(\d{1,3}\.){3}\d{1,3}$/.test(t) && (src.live || src.peek(`peer:${t}`))) out.push(`peer:${t}`);
    return out;
  }, [query, src]);
  const deep = useMemo(() => {
    if (q.length < 3) return [];
    const out: { text: string; from: string; id: string; part: string }[] = [];
    for (const x of src.kept.values()) for (const p of x.parts) for (const r of p.table?.rows ?? []) {
      if (out.length >= 14) return out;
      if (r.cells[0].toLowerCase().includes(q) && !out.some(o => o.text === r.cells[0])) out.push({ text: r.cells[0].trim(), from: `${p.title}, ${nameOf(x.id, s)}`, id: r.link && can(r.link) ? r.link : x.id, part: r.link && can(r.link) ? '' : p.id });
    }
    return out;
  }, [q, src, s, can]);

  const lit = useMemo(() => {
    if (place) return only && d ? new Set((dir.d ?? d).parts.find(p => p.id === 'entries')?.table?.rows.filter(r => LEGEND.find(l => l.tone === only)!.tags.includes(r.tag ?? '')).map(r => r.link ?? '')) : null;
    if (theCase) return caseLit.size && [...caseLit].some(id => root.at.has(id)) ? caseLit : null;
    if (q) return new Set(hits.map(n => n.id));
    if (near && s.nodes.some(n => n.id === near)) return new Set([near, ...s.edges.flatMap(e => (e.from === near ? [e.to] : e.to === near ? [e.from] : []))]);
    return null;
  }, [place, only, d, dir.d, theCase, caseLit, root, q, hits, near, s]);

  // ---- Files, measuring
  const load = (x: Source) => { setSrc(x); setOpened(n => n + 1); setHeavy(false); setError(''); setChapter('all'); setTrail([]); setEntry({ from: null }); setTabs({}); setRounds({}); setAsked([]); setQuery(''); poses.current.clear(); };
  const open = async (f?: File) => {
    if (!f) return;
    try {
      const x = JSON.parse(await (f.name.endsWith('.gz') ? new Response(f.stream().pipeThrough(new DecompressionStream('gzip'))).text() : f.text()));
      const session: Session = isSnapshot(x) ? { schema: 3, snapshot: x } : x;
      if (!isSnapshot(session.snapshot)) throw 0;
      load(recorded(session, false));
    } catch { setError('File này không phải kết quả của xray scan hay xray record, hoặc do bản xray cũ tạo ra. Hãy quét lại bằng bản mới.'); }
  };
  const save = () => {
    const x: Session = { schema: 3, target: src.name, snapshot: s, details: Object.fromEntries(src.kept) };
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(x)], { type: 'application/json' })), download: `${h.hostname}-${new Date((now) * 1000).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.xray.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };
  const rescan = async (patient = false) => {
    setScanning(true); setError('');
    try { setSrc(await src.rescan!(patient)); setRounds({}); } catch (e) { setError((e as Error).message); }
    setScanning(false);
  };
  const run = async () => {
    setQuery(''); setChapter('all'); setPlaying(true); setHeavy(true); setBench('Đang đo trong 5 giây...');
    await new Promise(r => setTimeout(r, 400));
    const r = await api.current!.bench();
    const verdict = /swiftshader|llvmpipe|software/i.test(r.gpu) ? 'Máy đang vẽ bằng CPU, chưa dùng card đồ họa' : r.fps >= 50 ? 'Mượt' : r.fps >= 30 ? 'Dùng được' : 'Giật, cần tối ưu thêm';
    setBench(`${verdict}: trung bình ${r.fps} khung hình/giây, lúc chậm nhất ${r.worst}. ${r.calls} lệnh vẽ cho ${stress(s).nodes.length} mục, ${build(stress(s)).boxes.length} khối hình. Card: ${r.gpu}`);
  };

  const lacking = Object.entries(shown.groups).filter(([, v]) => v !== 'ok');
  const crumb = (id: string, i: number) => {
    if (id.startsWith('case:')) return CASES.find(c => c.id === id.slice(5))?.name ?? '';
    const [k, a] = split(id), before = split(trail[i - 1] ?? '')[1];
    // Going down a tree, only the new part of the path is worth repeating.
    return (k === 'dir' || k === 'file') && before.startsWith('/') && a.startsWith(before === '/' ? '/' : `${before}/`) ? clean(a.slice(before === '/' ? 1 : before.length + 1)) : nameOf(id, s);
  };
  const tip = hovered && (world.tips.get(hovered) ?? (hovered[0] === '#' ? CHAPTERS.find(c => c.id === hovered.slice(1))?.name : undefined));
  const present = folder && d ? LEGEND.map(l => ({ ...l, n: (dir.d ?? d).parts.find(p => p.id === 'entries')?.table?.rows.filter(r => l.tags.includes(r.tag ?? '')).length ?? 0 })).filter(l => l.n) : [];

  return (
    <div className={`app${place ? ' deep' : ''}`}>
      <header>
        {trail.length > 0 && !heavy ? (
          <div className="trail" aria-label="Đang ở đâu">
            <button className="up" onClick={() => up(trail.length - 1)} aria-label="Quay lại một bước">←</button>
            <button onClick={() => up(0)}>{h.hostname}</button>
            {trail.map((id, i) => <span key={id}><i aria-hidden>/</i>{i === trail.length - 1 ? <b>{crumb(id, i)}</b> : <button onClick={() => up(i + 1)}>{crumb(id, i)}</button>}</span>)}
          </div>
        ) : (
          <>
            <h1>{heavy ? 'Cảnh thử tải' : h.hostname}</h1>
            <p>{heavy ? `${shown.nodes.length} khối giả lập` : <>{h.os}, {h.cores} nhân, tải {h.load1}, RAM còn dùng được {gb(h.mem_available_kb)} trên {gb(h.mem_total_kb)}, chạy được {span(h.uptime_s)}{src.live ? <b> · {src.name}</b> : src.sample && <b> · Máy ảo mẫu</b>}</>}</p>
          </>
        )}
      </header>

      <nav>
        {place ? d && (
          <>
            {scene3 && <button aria-pressed={!flat} onClick={() => setTabs(t => ({ ...t, [place]: '3d' }))}>Cảnh 3D</button>}
            {parts.filter(p => (p.status === 'ask' ? src.live : filled(p) || p.status !== 'ok')).map(p => (
              <button key={p.id} aria-pressed={tab === p.id} onClick={() => setTabs(t => ({ ...t, [place]: p.id }))}>
                {worst(d, p.id) && <i className={worst(d, p.id)} />}{p.title}{p.table && <small>{p.table.rows.length}</small>}
              </button>
            ))}
          </>
        ) : !theCase && CHAPTERS.map(c => <button key={c.id} aria-pressed={chapter === c.id} onClick={() => open3(c.id)}>{c.name}</button>)}
      </nav>

      <main>
        <div className="stage" style={flat ? { visibility: 'hidden' } : undefined}>
          <Scene world={world} palette={palette} lit={lit} selected={place || theCase ? null : near} hovered={hovered} chapter={place ? 'all' : chapter} playing={playing && !flat} entry={entry} tag={`${placeWorld ? place : ''}|${heavy}|${opened}`} onPick={pick} onHover={hover} api={api} labels={labels} />
          <div className="labels" ref={setLabels} aria-hidden />
          <div className="tip" ref={tipBox} style={tip && !flat ? undefined : { visibility: 'hidden' }} aria-hidden>{tip && tip.split('\n').map((t, i) => (i ? <span key={i}>{t}</span> : <b key={i}>{t}</b>))}</div>
          <div className="foot3">
            {place ? <>
              {present.map(l => <button key={l.tone} className="chip" aria-pressed={only === l.tone} onClick={() => setOnly(only === l.tone ? null : l.tone)}><i style={{ background: `var(--${l.tone})` }} />{l.name}<small>{l.n}</small></button>)}
              {folder && !size.d && src.live && <button disabled={size.busy} onClick={() => setAsked(a => [...a, sizeId])}>{size.busy ? 'Đang đo...' : 'Đo dung lượng thư mục con'}</button>}
              {placeWorld && <span className="say">{folder && !size.d ? 'Thư mục chưa đo nên vẽ rộng bằng nhau. File càng rộng càng nặng, càng cao càng mới sửa.' : READ[kind]}</span>}
            </> : <>
              <button onClick={() => setPlaying(!playing)}>{playing ? 'Dừng chuyển động' : 'Chạy chuyển động'}</button>
              <span className="heat">CPU ít <i /> CPU nhiều</span>
              {!heavy && <span className="say">{matchMedia('(hover: none)').matches ? 'Chạm để đi vào trong, hai ngón để phóng to' : 'Rê chuột để xem nhanh, bấm để đi vào trong'}</span>}
              {root.hiddenLinks > 0 && !near && <span>Ẩn bớt {root.hiddenLinks} đường nối</span>}
            </>}
          </div>
        </div>
        {flat && d && part && (part.status === 'ask'
          ? <div className="part ask"><p>{part.id === 'sizes' ? 'Đo dung lượng từng thư mục phải đi qua mọi file bên dưới. Lệnh chạy ở mức ưu tiên thấp nhất và tự dừng nếu quá lâu.' : 'Tìm file nặng phải đi qua mọi file bên dưới. Lệnh chạy ở mức ưu tiên thấp nhất và tự dừng nếu quá lâu.'}</p>
            {src.live ? <button className="main" disabled={size.busy || big.busy} onClick={() => setAsked(a => [...a, part.id === 'sizes' ? sizeId : bigId])}>{(part.id === 'sizes' ? size.busy : big.busy) ? 'Đang đo...' : 'Đo'}</button> : <p>Bản mẫu không ghi lại phép đo này.</p>}
            {(part.id === 'sizes' ? size.error : big.error) && <p className="note crit">{part.id === 'sizes' ? size.error : big.error}</p>}</div>
          : <PartView key={place + part.id} p={part} d={part.id === 'entries' && dir.d ? dir.d : part.id === 'sizes' && size.d ? size.d : part.id === 'big' && big.d ? big.d : d} src={src} go={go} can={can} only={null} />)}
        {place && !d && <div className="cover">{failed ? <div className="note crit" role="alert">{failed === 'absent' ? `Bản mẫu không ghi lại ${nameOf(place, s)}.` : failed}<div className="btns">{failed !== 'absent' && <button onClick={() => setRounds(r => ({ ...r, [place]: (r[place] ?? 0) + 1 }))}>Thử lại</button>}<button onClick={() => up(trail.length - 1)}>Quay lại</button></div></div> : busy && <Waiting what={nameOf(place, s)} />}</div>}
        {toast && <p className="toast" role="status">{toast}</p>}
      </main>

      <aside ref={side}>
        <label htmlFor="q">Tìm tên, port, đường dẫn, PID, IP</label>
        <input id="q" ref={search} type="search" value={query} placeholder="nginx, 5432, /etc/nginx" onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && (typed[0] || hits[0])) { e.currentTarget.blur(); go(typed[0] ?? hits[0].id); } }} />
        {q && (
          <section>
            <h2>{hits.length + typed.length + deep.length ? 'Tìm thấy' : 'Không tìm thấy'}</h2>
            <ul className="rows">
              {typed.map(id => <li key={id}><button onClick={() => go(id)}><span>{nameOf(id, s)}</span><small>{src.live && id.startsWith('file:') ? 'mở file hoặc thư mục' : PLACE[split(id)[0]]}</small></button></li>)}
              {hits.slice(0, 12).map(n => <li key={n.id}><button onClick={() => go(n.id)}><span>{n.label}</span><small>{kindName(n)}</small></button></li>)}
            </ul>
            {deep.length > 0 && <><h3>Trong những chỗ đã đọc</h3><ul className="rows">{deep.map(x => <li key={x.text}><button onClick={() => go(x.id, x.part || undefined)}><span>{clean(x.text).slice(0, 90)}</span><small>{x.from}</small></button></li>)}</ul></>}
          </section>
        )}

        {!q && (theCase ? <CaseSide key={theCase.id} c={theCase} src={src} go={go} can={can} onLit={setCaseLit} />
          : place ? d ? <PlaceSide key={place} d={d} src={src} go={go} can={can} follow={src.live && !/^(proc|grep|size|big):/.test(place)} again={src.live && !place.startsWith('proc:') ? () => setRounds(r => ({ ...r, [place]: (r[place] ?? 0) + 1 })) : undefined} /> : <section><p className="kind">{PLACE[kind]}</p><h2>{nameOf(place, s)}</h2></section>
          : !heavy && <>
            {chapter === 'all' && <section>
              <h3>Đang gặp chuyện gì?</h3>
              <div className="cases">{CASES.map(c => <button key={c.id} onClick={() => go(`case:${c.id}`)}>{c.name}</button>)}</div>
            </section>}
            <section>
              <p className="read">{CHAPTERS.find(c => c.id === chapter)!.read}</p>
              {chapter !== 'all' && <ChapterPanel id={chapter} s={shown} jump={go} />}
            </section>
            {chapter === 'all' && <section>
              <div className="score"><strong>{shown.health.score}</strong><span>điểm sức khỏe trên 100</span></div>
              <ul className="rows">{shown.health.findings.map(f => (
                <li key={f.title}>{f.node
                  ? <button onClick={() => go(f.node!)}><span><i className={f.severity} />{f.title}</span><small>{f.penalty ? `−${f.penalty}` : ''}</small></button>
                  : <p><span><i className={f.severity} />{f.title}</span><small>{f.penalty ? `−${f.penalty}` : ''}</small></p>}</li>
              ))}</ul>
              {lacking.length > 0 && <>
                <h3>Chưa đánh giá đủ</h3>
                <ul className="plain">{lacking.map(([k, v]) => <li key={k}>{GROUP[k] ?? k}: {STATUS[v] ?? v}</li>)}</ul>
                {src.live && lacking.some(([, v]) => v === 'timeout') && <div className="btns"><button disabled={scanning} onClick={() => rescan(true)}>{scanning ? 'Đang quét...' : 'Quét lại, chờ lâu hơn'}</button></div>}
              </>}
            </section>}
          </>)}

        {!place && !theCase && !q && <section className="foot">
          {src.live && <>
            <h3>Phiên này</h3>
            <div className="btns"><button className="main" disabled={scanning} onClick={() => rescan()}>{scanning ? 'Đang quét...' : 'Quét lại'}</button><button onClick={save}>Lưu ra file</button></div>
            <p className="hint">File gồm toàn cảnh và {src.kept.size} chỗ đã mở, mật khẩu đã được che. Mở lại được mà không cần server.</p>
          </>}
          <h3>Đo độ mượt trên máy này</h3>
          <div className="btns">
            <button className={src.live ? '' : 'main'} disabled={bench?.startsWith('Đang')} onClick={run}>Đo với server lớn</button>
            {heavy && <button disabled={bench?.startsWith('Đang')} onClick={() => setHeavy(false)}>Về {h.hostname}</button>}
          </div>
          {bench && <p role="status" className="bench">{bench}</p>}
          <h3>Mở kết quả đã lưu</h3>
          <input id="file" type="file" accept=".json,.gz,application/json" aria-label="Mở file JSON" onChange={e => { open(e.target.files?.[0]); e.target.value = ''; }} />
          {error && <p role="alert" className="note crit">{error}</p>}
          <p className="hint">File chỉ được đọc trong trình duyệt này, không gửi đi đâu.</p>
        </section>}
      </aside>
    </div>
  );
}

function Start() {
  const [src, set] = useState<Source | null>(null), [error, setError] = useState(''), [n, again] = useState(0), key = useMemo(liveKey, []);
  useEffect(() => {
    setError('');
    (key ? connect(key) : unpack(packed).then(x => recorded(x, true))).then(set, e => setError(e.message));
  }, [key, n]);
  if (src) return <App first={src} />;
  return <div className="splash">{error ? <><p className="note crit" role="alert">{error}</p><button onClick={() => again(n + 1)}>Thử lại</button></> : key ? <Waiting what="server lần đầu" /> : <p>Đang dựng cảnh 3D...</p>}</div>;
}

createRoot(document.getElementById('root')!).render(<StrictMode><Start /></StrictMode>);
