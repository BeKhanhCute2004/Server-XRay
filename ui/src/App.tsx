import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { call, ipc, talk, why } from './api';
import { Tags } from './bits';
import Blueprint from './Blueprint';
import { Editor } from './Editor';
import { Export } from './Export';
import { Guard } from './Guard';
import { FILTERS, chain, filtered, part as only_ } from './filter';
import { CASES } from './cases';
import { mark, merge, signs, useSince, useVersus } from './compare';
import { gb, moment, setZone, span } from './format';
import { CompareSide, Since } from './History';
import { Waiting, absent, useLook } from './look';
import { Overview } from './Overview';
import { Journal, Mode, Operator, type Ops, type Wish } from './ops';
import { usePalette } from './palette';
import { CHAPTERS } from './Panels';
import { PartView, filled, worst } from './PartView';
import { plan } from './plan';
import { type Extra, LEGEND, READ, buildPlace } from './place';
import { Results, useFind } from './Search';
import Scene, { type Api, type Entry, type Pose } from './Scene';
import { CaseSide, type Go, PlaceSide } from './Side';
import { PLACE, clean, nameOf, placeOf, split, dead } from './names';
import { type Source, live, openFile, past } from './source';
import { Term } from './Term';
import type { Chapter, Info, Part, Session, Snapshot } from './types';
import { WEBGL, recall, remember, useView } from './view';
import { build, stress } from './world';

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const touch = () => matchMedia('(hover: none)').matches;
/** Parts of a scene that open the tab holding the same data. */
const ALIAS: Record<string, string> = { core: 'cores', use: 'uses', gate: 'conns', tower: 'conns', card: 'raw', platter: 'parts' };

/** What each chapter is about, for the drawing, where everything is on one sheet. */
const ZONE: Record<Chapter, string[]> = { all: [], net: ['peer', 'port'], app: ['service', 'container', 'process'], hw: [], disk: ['volume', 'mount'] };

type Props = { first: Source; onChange: (s: Source) => void; onOpen: (s: Source) => void; onLeave?: () => void };

/** Everything about one server: the whole of it in 3D, and every place inside it. */
export default function App({ first, onChange, onOpen, onLeave }: Props) {
  const [src, setSrc] = useState(first), [heavy, setHeavy] = useState(false), [bench, setBench] = useState<string | null>(null), [error, setError] = useState('');
  const [trail, setTrail] = useState<string[]>([]), [entry, setEntry] = useState<Entry>({ from: null }), [tabs, setTabs] = useState<Record<string, string>>({});
  const [rounds, setRounds] = useState<Record<string, number>>({}), [asked, setAsked] = useState<string[]>([]), [only, setOnly] = useState<string | null>(null);
  const [query, setQuery] = useState(''), [chapter, setChapter] = useState<Chapter>('all'), [hovered, setHovered] = useState<string | null>(null), [near, setNear] = useState<string | null>(null);
  const [caseLit, setCaseLit] = useState<Set<string>>(new Set()), [toast, setToast] = useState(''), [scanning, setScanning] = useState(false);
  const [playing, setPlaying] = useState(() => !calm()), [paper, setPaper] = useView(), [top, setTop] = useState(false), [focus, setFocus] = useState<string | null>(null), [slow, setSlow] = useState<number | null>(null), [out, setOut] = useState(false), [mask, setMask] = useState<Snapshot | null>(null), palette = usePalette(), [labels, setLabels] = useState<HTMLDivElement | null>(null);
  const api = useRef<Api>(null), poses = useRef(new Map<string, Pose>()), tipBox = useRef<HTMLDivElement>(null), side = useRef<HTMLElement>(null), search = useRef<HTMLInputElement>(null);

  const [info, setInfo] = useState(first.info), [term, setTerm] = useState(false), [terms, setTerms] = useState(0), [wish, setWish] = useState<Wish & { n: number }>({ n: 0 }), [editing, setEditing] = useState<string | null>(null), [did, setDid] = useState(false);

  const s = src.snapshot, h = s.host, now = h.now || s.taken_at;
  setZone(h.tz || '');
  const here = trail.at(-1) ?? null, theCase = here?.startsWith('case:') ? CASES.find(c => c.id === here.slice(5)) : undefined, versus = here?.startsWith('diff:') ? Number(here.slice(5)) : null, place = here && !theCase && versus === null ? here : null;
  const [kind, arg] = split(place ?? '');

  const toastTimer = useRef(0);
  const say = useCallback((t: string) => { setToast(t); clearTimeout(toastTimer.current); toastTimer.current = window.setTimeout(() => setToast(''), 6000); }, []);
  useEffect(() => { if (first.said) say(first.said); return () => clearTimeout(toastTimer.current); }, [first, say]);

  // ---- Now and then
  // Scanned again: what differs from the scan of before stays marked until someone has seen it.
  const since = useSince(src), [base, setBase] = useState<number | null>(null);
  const recent = versus === null && base !== src.scan ? base : null, cmp = useVersus(src, versus ?? recent), last = recent !== null && cmp.v ? { entry: { id: recent, taken: cmp.v.taken }, diff: cmp.v.diff } : since.last;
  const take = (x: Source, auto = false) => {
    const old = src.scan ?? null;
    // Many small steps are compared with how it was before the first of them, a scan by hand with the one just before.
    setBase(b => (!auto || b === null || b === x.replaced ? (old === x.replaced ? x.scan ?? null : old) : b));
    setSrc(x); setInfo(x.info); setRounds({}); onChange(x);
    if (x.said) say(x.said);
  };

  useEffect(() => { document.title = `${h.hostname}${info?.production ? ' [production]' : ''} - server-xray`; return () => { document.title = 'server-xray'; }; }, [h.hostname, info?.production]);

  // ---- What is known about the place on screen
  const { d, error: failed, busy } = useLook(src, place, place ? rounds[place] : 0);
  const folder = kind === 'dir' || kind === 'mnt', dirId = kind === 'mnt' ? `dir:${arg}` : null, sizeId = `size:${arg}`, bigId = `big:${arg}`;
  const dir = useLook(src, dirId, place ? rounds[place] : 0), size = useLook(src, folder && (asked.includes(sizeId) || src.peek(sizeId)) ? sizeId : null), big = useLook(src, folder && (asked.includes(bigId) || src.peek(bigId)) ? bigId : null);
  const parts = useMemo((): Part[] => {
    if (!d) return [];
    const own = [...d.parts];
    if (dead(d)) return own;
    if (kind === 'mnt' && dir.d) own.unshift(...dir.d.parts);
    if (folder) {
      const blank = (id: string, title: string, command: string): Part => ({ id, title, status: 'ask', command });
      own.push(size.d?.parts[0] ?? blank('sizes', 'Dung lượng từng thư mục', `du -xh --max-depth=2 ${arg} | sort -rh`), big.d?.parts[0] ?? blank('big', 'File nặng nhất', `find ${arg} -xdev -type f -size +50M`));
    }
    return own;
  }, [d, dir.d, size.d, big.d, kind, folder, arg]);
  // What was listed or measured afterwards may have found something wrong too.
  const told = useMemo(() => {
    const more = [dir.d, size.d, big.d].flatMap(x => x?.notes.filter(n => n.severity === 'crit' || n.severity === 'warn') ?? []);
    return d && more.length && !dead(d) ? { ...d, notes: [...new Map([...d.notes, ...more].map(n => [n.text, n])).values()] } : d;
  }, [d, dir.d, size.d, big.d]);
  const extra = useMemo((): Extra => ({ dir: dir.d ?? undefined, size: size.d ?? undefined }), [dir.d, size.d]);
  const entries = (dir.d ?? d)?.parts.find(p => p.id === 'entries')?.table?.rows;

  // ---- The world on screen
  const real = useMemo(() => (heavy ? stress(s) : cmp.v ? merge(s, cmp.v.old, cmp.v.diff) : s), [s, heavy, cmp.v]), shown = mask ?? real;
  const { world: root, ids: moved } = useMemo(() => mark(build(shown), cmp.v?.diff), [shown, cmp.v]);
  const placeWorld = useMemo(() => (d && place ? buildPlace(d, extra, s) : null), [d, extra, s, place]);
  const world = place ? placeWorld ?? root : root, scene3 = !place || (!paper && !!placeWorld);
  const firstText = parts.find(p => filled(p)) ?? parts[0], tab = place && d ? (tabs[place] && (tabs[place] === '3d' ? scene3 : parts.some(p => p.id === tabs[place])) ? tabs[place] : scene3 ? '3d' : firstText?.id) : '3d';
  const flat = place !== null && tab !== '3d', part = flat ? parts.find(p => p.id === tab) : undefined;

  // ---- Moving around
  const can = useCallback((id: string) => (src.live ? split(id)[0] in PLACE : !!src.peek(placeOf(id, s))), [src, s]);
  const travel = (t: string[], from: Entry['from']) => {
    if (api.current && !flat) poses.current.set(here ?? '', api.current.pose());
    setEntry({ from, pose: from === 'out' ? poses.current.get(t.at(-1) ?? '') : undefined });
    setTrail(t); setHovered(null); setNear(null); setOnly(null); setQuery(''); setFocus(null); setTop(false);
    if (src.live) history[t.length > trail.length ? 'pushState' : 'replaceState'](t, '');
    side.current?.scrollTo(0, 0);
    if (innerWidth <= 820) scrollTo(0, 0);
  };
  const up = (n: number) => travel(trail.slice(0, n), 'out');
  const go: Go = (raw, tabId) => {
    if (heavy) return say('Đây là cảnh thử tải với số liệu giả lập, bên trong không có gì để xem.');
    const id = placeOf(raw, s);
    if (id !== here && !/^(case|diff):/.test(id) && !can(id)) return say(absent(src, nameOf(id, s)));
    if (tabId) setTabs(t => ({ ...t, [id]: tabId }));
    if (id === here) return;
    const i = trail.indexOf(id);
    if (i >= 0) return up(i + 1);
    if (!flat) api.current?.dive(raw);
    travel([...trail, id], 'in');
  };
  const again = () => setRounds(r => ({ ...r, [place!]: (r[place!] ?? 0) + 1 }));
  useEffect(() => {
    if (!src.live) return;
    const f = (e: PopStateEvent) => { setEntry({ from: 'out', pose: poses.current.get(e.state?.at?.(-1) ?? '') }); setTrail(Array.isArray(e.state) ? e.state : []); };
    addEventListener('popstate', f);
    return () => removeEventListener('popstate', f);
  }, [src.live]);
  // Asked for a file but it is a folder: go on to the folder instead.
  useEffect(() => { if (d?.moved && d.moved !== here) setTrail(t => [...t.slice(0, -1), d.moved!]); }, [d, here]);
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = e => {
    // What is typed into a terminal belongs to the server.
    if ((e.target as Element).closest?.('.term')) return;
    const typing = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName);
    if (e.key === 'Escape') { if (typing) (e.target as HTMLElement).blur(); else if (focus || only || query) { setFocus(null); setOnly(null); setQuery(''); } else if (trail.length) up(trail.length - 1); }
    if (e.ctrlKey && e.key === '`') { e.preventDefault(); document.getElementById('term')?.click(); }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    // In a browser F5 loads the page again, and the page finds its way back by itself.
    if (e.key === 'F5' && ipc && src.live && !scanning) void rescan();
    if (e.key === '/') { e.preventDefault(); search.current?.focus(); }
    if (e.key === 'v') setPaper(!paper);
    if (!here && CHAPTERS[Number(e.key) - 1]) turn(CHAPTERS[Number(e.key) - 1].id);
    if (e.key === 't' && !here && !paper) above(!top);
  };
  useEffect(() => { const f = (e: KeyboardEvent) => keys.current(e); addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, []);

  const turn = (c: Chapter) => { setChapter(c); setQuery(''); setFocus(null); api.current?.go(c, top); };
  const above = (on: boolean) => { setTop(on); api.current?.go(chapter, on); };
  /** Back to the whole server, with one thing and all it is tied to standing out. */
  const show = (id: string) => { travel([], null); setChapter('all'); setFocus(id); };
  const pick = (id: string | null) => {
    if (!id) return;
    if (id[0] === '#') return turn(id.slice(1) as Chapter);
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

  const found = useFind(query, src, shown, can), around = useMemo(() => (focus ? chain(focus, shown) : null), [focus, shown]), tied = useMemo(() => (around ? new Set([focus!, ...around.needs, ...around.users]) : null), [around, focus]);
  const lit = useMemo(() => {
    if (place) return only && entries ? new Set(entries.filter(r => LEGEND.find(l => l.tone === only)!.tags.includes(r.tag ?? '')).map(r => r.link ?? '')) : null;
    if (theCase) return caseLit.size && [...caseLit].some(id => root.at.has(id)) ? caseLit : null;
    if (found.q) return new Set(found.hits.map(n => n.id));
    if (near && shown.nodes.some(n => n.id === near)) return new Set([near, ...shown.edges.flatMap(e => (e.from === near ? [e.to] : e.to === near ? [e.from] : []))]);
    if (versus !== null && moved.size) return moved;
    if (tied) return tied;
    if (only) return filtered(only, shown);
    if (paper && chapter !== 'all') return new Set(shown.nodes.filter(n => ZONE[chapter].includes(n.kind)).map(n => n.id));
    return null;
  }, [place, only, entries, theCase, caseLit, root, versus, moved, found, near, shown, tied, paper, chapter]);
  const sieve = useMemo(() => FILTERS.map(f => ({ ...f, n: f.pick(shown).ids.length })).filter(f => f.n && f.n < shown.nodes.length), [shown]);
  // On paper there is no camera to come closer with, so a choice redraws the sheet with only what was chosen.
  const chosen = !place && (only || focus || found.q) && lit?.size && !near ? lit : null, kept = useRef(chosen);
  if (!near) kept.current = chosen;
  const few = kept.current, sheet = useMemo(() => (paper ? plan(few ? only_(shown, few) : shown) : null), [paper, shown, few]), marks = useMemo(() => signs(cmp.v?.diff), [cmp.v]);
  /** The item of the whole picture that this place looks into. */
  const spot = place ? s.nodes.find(n => n.id === place || placeOf(n.id, s) === place)?.id : undefined;

  // ---- The server
  const work = async (job: () => Promise<Source>) => {
    setScanning(true); setError('');
    try { take(await job()); } catch (e) { setError(why(e)); }
    setScanning(false);
  };
  const rescan = (patient = false) => work(() => src.rescan!({ patient }));
  // With other rights everything reads differently, so nothing read before is kept.
  const anew = async () => live(await call('scan', { session: info!.id }));
  const rights = (method: 'elevate' | 'lower') => work(async () => {
    await (method === 'elevate' ? talk<{ session: Info }>('elevate', { session: info!.id }) : call('lower', { session: info!.id }));
    return anew();
  });
  const know = (i: Info) => { const other = i.root !== info?.root; setInfo(i); if (other) void work(anew); };

  // ---- After something was done the picture catches up by itself, at most every 5 seconds and never twice at once
  const auto = useRef({ due: 0, at: 0, busy: false, more: false }), follow = useRef<() => Promise<void>>(async () => {});
  const soon = useCallback((wait = 0) => {
    const a = auto.current;
    if (a.busy) { a.more = true; return; }
    clearTimeout(a.due);
    a.due = window.setTimeout(() => void follow.current(), Math.max(wait, a.at + 5000 - Date.now()));
  }, []);
  follow.current = async () => {
    const a = auto.current;
    if (scanning) return soon(1000);
    a.busy = true;
    // It is a comfort: when it cannot be had right now, the next one or the button will do.
    try { const x = await src.rescan!({ auto: true }); if (a.due >= 0) take(x, true); } catch { /* as before */ }
    a.busy = false; a.at = Date.now();
    if (a.more) { a.more = false; soon(); }
  };
  useEffect(() => { const a = auto.current; return () => { clearTimeout(a.due); a.due = -1; }; }, []);
  const changed = () => { if (place && !/^(proc|grep|size|big):/.test(place)) again(); soon(); };
  // Left alone for long enough the engine goes back to looking only; the page says so instead of finding out later.
  useEffect(() => {
    if (!info?.operate) return;
    const t = setInterval(() => void call('hello', {}).then(x => { const i = x.sessions.find(y => y.id === info.id); if (i && !i.operate) { setInfo(i); say('Để yên 30 phút nên server này đã tự về Chỉ xem.'); } }, () => {}), 60_000);
    return () => clearInterval(t);
  }, [info, say]);

  // ---- Files, measuring
  const pickFile = async (f?: File) => { if (!f) return; try { setError(''); onOpen(await openFile(f)); } catch (e) { setError(why(e)); } };
  const session = (): Session => ({ schema: 3, target: src.name, snapshot: s, details: Object.fromEntries([...src.kept].map(([id, x]) => [id, { ...x, acts: undefined }])), before: src.before });
  // The scene has a renderer of its own that follows a little later than this page.
  const latest = useRef(world);
  latest.current = world;
  const settled = async (past?: typeof world) => { while (latest.current === past || (api.current && api.current.shows() !== latest.current)) await new Promise(r => setTimeout(r, 30)); };
  /** A picture of the scene, for which it may wear other names for a moment. */
  const shoot = async (as: Snapshot | null) => {
    const pose = api.current!.pose();
    if (as) { setMask(as); await settled(world); api.current!.look(pose); }
    try { return api.current!.shot(labels!); } finally { if (as) { const past = latest.current; setMask(null); await settled(past); api.current?.look(pose); } }
  };
  const lost = useCallback(() => { setPaper(true, true); say('Card đồ họa vừa ngắt cảnh 3D nên chuyển sang bản vẽ 2D. Bấm 3D để thử lại.'); }, [setPaper, say]);
  const crawl = useCallback((fps: number) => { if (!recall('slow-ok')) setSlow(fps); }, []);
  const run = async () => {
    setQuery(''); setOnly(null); setFocus(null); setTop(false); setChapter('all'); setPlaying(true); setBench('Đang đo trong 5 giây...');
    if (!heavy) { setHeavy(true); await settled(world); } else api.current!.go('all');
    await new Promise(r => setTimeout(r, 700));
    const r = await api.current!.bench();
    const verdict = /swiftshader|llvmpipe|software/i.test(r.gpu) ? 'Máy đang vẽ bằng CPU, chưa dùng card đồ họa' : r.fps >= 50 ? 'Mượt' : r.fps >= 30 ? 'Dùng được' : 'Giật, cần tối ưu thêm';
    setBench(`${verdict}: trung bình ${r.fps} khung hình/giây, lúc chậm nhất ${r.worst}. ${r.calls} lệnh vẽ cho ${stress(s).nodes.length} mục, ${build(stress(s)).boxes.length} khối hình. Card: ${r.gpu}`);
  };

  const crumb = (id: string, i: number) => {
    if (id.startsWith('case:')) return CASES.find(c => c.id === id.slice(5))?.name ?? '';
    if (id.startsWith('diff:')) return cmp.v ? `So với ${moment(cmp.v.taken).slice(0, 16)}` : 'So sánh';
    const [k, a] = split(id), before = split(trail[i - 1] ?? '')[1];
    // Going down a tree, only the new part of the path is worth repeating.
    return (k === 'dir' || k === 'file') && before.startsWith('/') && a.startsWith(before === '/' ? '/' : `${before}/`) ? clean(a.slice(before === '/' ? 1 : before.length + 1)) : nameOf(id, s);
  };
  const tip = hovered && (world.tips.get(hovered) ?? (hovered[0] === '#' ? CHAPTERS.find(c => c.id === hovered.slice(1))?.name : undefined));
  const present = folder && d ? LEGEND.map(l => ({ ...l, n: entries?.filter(r => l.tags.includes(r.tag ?? '')).length ?? 0 })).filter(l => l.n) : [];
  const measure = part?.id === 'sizes' ? { look: size, id: sizeId, text: 'Đo dung lượng từng thư mục phải đi qua mọi file bên dưới.' } : { look: big, id: bigId, text: 'Tìm file nặng phải đi qua mọi file bên dưới.' };

  const page = (ops: Ops | null) => (
    <div className={`app${place ? ' deep' : ''}${info?.operate ? ` operating${info.production ? ' prod' : ''}` : ''}`}>
      <header>
        {trail.length > 0 && !heavy ? (
          <div className="trail" aria-label="Đang ở đâu">
            <button className="up" onClick={() => up(trail.length - 1)} aria-label="Quay lại một bước">←</button>
            <button onClick={() => up(0)}>{h.hostname}</button>{info?.production && <Tags production />}
            {trail.map((id, i) => <span key={id}><i aria-hidden>/</i>{i === trail.length - 1 ? <b>{crumb(id, i)}</b> : <button onClick={() => up(i + 1)}>{crumb(id, i)}</button>}</span>)}
          </div>
        ) : (
          <div className="title">
            <h1>{heavy ? 'Cảnh thử tải' : h.hostname}</h1>
            <p>{info && <Tags production={info.production} root={info.root} />}{!src.live && !heavy && <em className="tag">{src.sample ? 'máy ảo mẫu' : `lưu lúc ${moment(now)}`}</em>}{heavy ? `${shown.nodes.length} khối giả lập` : <>{h.os}, {h.cores} nhân, tải {h.load1}, RAM còn dùng được {gb(h.mem_available_kb)} trên {gb(h.mem_total_kb)}, chạy được {span(h.uptime_s)}{h.boxed && ', là container nên số liệu phần cứng có thể của máy chứa nó'}{info && <span className="by"> · {info.address}{info.via.length > 0 && ` qua ${info.via.join(', ')}`}</span>}</>}</p>
          </div>
        )}
        <div className="bar3">
          {src.now && <button className="main" onClick={() => onOpen(src.now!)}>Về lúc này</button>}
          {ops && <Mode ops={ops} onInfo={know} terms={terms} />}
          {src.live && <button className="main" disabled={scanning} onClick={() => void rescan()}>{scanning ? 'Đang quét...' : 'Quét lại'}</button>}
          {ops && <button id="term" aria-pressed={term} onClick={() => { if (terms) setTerm(!term); else ops.shell(); }}>Terminal{terms > 0 && <small>{terms}</small>}</button>}
          {(src.scan || src.before) && versus === null && <button onClick={() => go(`diff:${last?.entry.id ?? 0}`)}>Lịch sử</button>}
          {!heavy && <button onClick={() => setOut(true)}>Xuất file</button>}
          {onLeave && <button onClick={onLeave}>Đổi server</button>}
        </div>
      </header>

      <nav>
        {place ? d && (
          <>
            {scene3 && <button aria-pressed={!flat} onClick={() => setTabs(t => ({ ...t, [place]: '3d' }))}>Cảnh 3D</button>}
            {parts.filter(p => (p.status === 'ask' ? src.live : filled(p) || p.status !== 'ok')).map(p => (
              <button key={p.id} aria-pressed={tab === p.id} onClick={() => setTabs(t => ({ ...t, [place]: p.id }))}>
                {worst(d, p.id) && <i className={worst(d, p.id)} />}{p.title}{p.table && <small>{filled(p) || p.status === 'ok' ? p.table.rows.length : '?'}</small>}
              </button>
            ))}
          </>
        ) : !theCase && CHAPTERS.map(c => <button key={c.id} aria-pressed={chapter === c.id} onClick={() => turn(c.id)}>{c.name}</button>)}
        <div className="switch" role="group" aria-label="Cách vẽ">
          <button aria-pressed={!paper} disabled={!WEBGL} title={WEBGL ? undefined : 'Máy này không bật WebGL 2 nên chỉ vẽ được 2D'} onClick={() => setPaper(false)}>3D</button>
          <button aria-pressed={paper} onClick={() => setPaper(true)}>2D</button>
        </div>
      </nav>

      <main>
        <div className="stage" style={flat ? { visibility: 'hidden' } : undefined}>
          <Guard on={sheet ?? world} more={!paper && <button onClick={() => setPaper(true)}>Dùng bản vẽ 2D</button>}>{sheet ? <Blueprint plan={sheet} paper={palette} lit={lit} near={theCase ? null : near} focus={focus} signs={marks} onPick={pick} onHover={hover} />
            : <Scene world={world} palette={palette} lit={lit} selected={place || theCase ? null : near} hovered={hovered} chapter={place ? 'all' : chapter} playing={playing && !flat} focus={tied} entry={entry} tag={`${placeWorld ? place : ''}|${heavy}`} onPick={pick} onHover={hover} api={api} labels={labels} onLost={lost} onSlow={crawl} />}</Guard>
          <div className="labels" ref={setLabels} aria-hidden />
          <div className="tip" ref={tipBox} style={tip && !flat ? undefined : { visibility: 'hidden' }} aria-hidden>{tip && tip.split('\n').map((t, i) => (i ? <span key={i}>{t}</span> : <b key={i}>{t}</b>))}</div>
          <div className="foot3">
            {place ? <>
              {present.map(l => <button key={l.tone} className="chip" aria-pressed={only === l.tone} onClick={() => setOnly(only === l.tone ? null : l.tone)}><i style={{ background: `var(--${l.tone})` }} />{l.name}<small>{l.n}</small></button>)}
              {folder && !size.d && src.live && <button disabled={size.busy} onClick={() => setAsked(a => [...a, sizeId])}>{size.busy ? 'Đang đo...' : 'Đo dung lượng thư mục con'}</button>}
              {placeWorld && <span className="say">{d && dead(d) ? READ.dead : folder && !size.d ? 'Thư mục chưa đo nên vẽ rộng bằng nhau. File càng rộng càng nặng, càng cao càng mới sửa.' : READ[kind]}</span>}
            </> : <>
              {around && <button aria-pressed onClick={() => setFocus(null)}>Quanh {nameOf(focus!, s)}: {around.needs.size} thứ nó cần, {around.users.size} thứ cần nó ✕</button>}
              {!around && !theCase && versus === null && sieve.map(f => <button key={f.id} aria-pressed={only === f.id} onClick={() => setOnly(only === f.id ? null : f.id)}>{f.name}<small>{f.n}</small></button>)}
              {recent !== null && moved.size > 0 && <button onClick={() => setBase(null)}>Bỏ dấu thay đổi từ {moment(cmp.v!.taken).slice(11, 16)}</button>}
              {!paper && <button aria-pressed={top} onClick={() => above(!top)}>Nhìn từ trên</button>}
              {!paper && <button aria-pressed={!playing} onClick={() => setPlaying(!playing)}>Đứng yên</button>}
              {!paper && <span className="heat">CPU ít <i /> nhiều</span>}
              {!paper && root.hiddenLinks > 0 && !lit && <span>Ẩn bớt {root.hiddenLinks} đường nối</span>}
            </>}
          </div>
        </div>
        {flat && d && part && (part.status === 'ask'
          ? <div className="part ask"><p>{measure.text} Lệnh chạy ở mức ưu tiên thấp nhất và tự dừng nếu quá lâu.</p>
            {src.live ? <button className="main" disabled={measure.look.busy} onClick={() => setAsked(a => [...a, measure.id])}>{measure.look.busy ? 'Đang đo...' : 'Đo'}</button> : <p>{absent(src, 'phép đo này')}</p>}
            {measure.look.error && <p className="note crit" role="alert">{measure.look.error}</p>}</div>
          : <Guard key={place + part.id} on={d}><PartView p={part} d={part.id === 'entries' && dir.d ? dir.d : part.id === 'sizes' && size.d ? size.d : part.id === 'big' && big.d ? big.d : d} src={src} go={go} can={can} /></Guard>)}
        {flat && !part && d?.found && <div className="cover"><p>Chỗ này không có bảng hay chữ để đọc, số liệu nằm ở khung bên.</p></div>}
        {place && !d && <div className="cover">{failed ? <div className="note crit" role="alert">{failed === 'absent' ? absent(src, nameOf(place, s)) : failed}<div className="btns">{failed !== 'absent' && <button onClick={again}>Thử lại</button>}<button onClick={() => up(trail.length - 1)}>Quay lại</button></div></div> : busy && <Waiting what={nameOf(place, s)} />}</div>}
        {d && !d.found && !parts.some(filled) && <div className="cover"><div className="note warn">Không thấy {nameOf(d.id, s)} trên server này.<div className="btns"><button onClick={() => up(trail.length - 1)}>Quay lại</button></div></div></div>}
        {place && d && failed && failed !== 'absent' && <p className="toast bad" role="alert">Chưa đọc lại được, đang xem bản cũ. {failed}</p>}
        {slow !== null && !paper && <p className="toast" role="status">Máy này chỉ vẽ được {slow} hình mỗi giây. <button className="mini" onClick={() => { setSlow(null); setPaper(true); }}>Dùng bản vẽ 2D</button><button className="mini" onClick={() => { setSlow(null); remember('slow-ok', '1'); }}>Cứ để 3D</button></p>}
        {error ? <p className="toast bad" role="alert">{error} <button className="mini" onClick={() => setError('')}>Đóng</button></p> : toast && <p className="toast" role="status">{toast}</p>}
      </main>

      <aside ref={side}>
        <label htmlFor="q">Tìm tên, port, đường dẫn, PID, IP</label>
        <input id="q" ref={search} type="search" value={query} placeholder="nginx, 5432, /etc/nginx" onChange={e => setQuery(e.target.value)} onKeyDown={e => { const first = found.list[0]; if (e.key === 'Enter' && first) { e.currentTarget.blur(); go(first); } }} />
        <Guard on={`${found.q}|${versus}|${theCase?.id}|${place}|${s.taken_at}`}>
        {found.q ? <Results found={found} src={src} go={go} />
          : versus !== null ? <CompareSide key={versus} src={src} v={cmp.v} error={cmp.error} list={since.list} go={go} can={can} reload={since.reload}
            onPick={id => (id ? travel([...trail.slice(0, -1), `diff:${id}`], null) : up(trail.length - 1))}
            onLook={e => void call('snapshot', { id: e.id }).then(x => onOpen({ ...past(x.entry, x.target, x.snapshot), now: src.now ?? src }), e => setError(why(e)))} />
          : theCase ? <CaseSide key={theCase.id} c={theCase} src={src} go={go} can={can} onLit={setCaseLit} />
          : place ? d ? <PlaceSide key={place} d={told ?? d} src={src} go={go} can={can} follow={src.live && !/^(proc|grep|size|big):/.test(place)} again={src.live && !place.startsWith('proc:') ? again : undefined} onShow={spot ? () => show(spot) : undefined} /> : <section><p className="kind">{PLACE[kind]}</p><h2>{nameOf(place, s)}</h2></section>
          : !heavy && <Overview src={src} shown={shown} chapter={chapter} go={go} scanning={scanning} onPatient={() => void rescan(true)} onElevate={() => void rights('elevate')} since={last && <Since diff={last.diff} taken={last.entry.taken} go={go} can={can} onAll={() => go(`diff:${last.entry.id}`)} />} />}
        </Guard>

        {!here && !found.q && <section className="foot">
          {ops && <><h3>Đã làm gì ở đây</h3><div className="btns"><button onClick={() => setDid(true)}>Nhật ký thao tác</button></div></>}
          {src.live && info && !(info.root && info.user === 'root') && <>
            <h3>Quyền đọc</h3>
            <div className="btns">{info && (info.root && info.user !== 'root' ? <button disabled={scanning} onClick={() => void rights('lower')}>Thôi dùng sudo</button> : !info.root && <button disabled={scanning} onClick={() => void rights('elevate')}>Đọc bằng sudo</button>)}</div>
          </>}
          {!onLeave && <>
            <h3>Mở kết quả đã lưu</h3>
            <label className="button">Chọn file<input id="file" type="file" accept=".json,.gz,application/json" onChange={e => { void pickFile(e.target.files?.[0]); e.target.value = ''; }} /></label>
            <p className="hint">File chỉ được đọc trong trình duyệt này, không gửi đi đâu.</p>
          </>}
          {!touch() && <><h3>Phím tắt</h3><p className="hint"><kbd>/</kbd> tìm, <kbd>Esc</kbd> lùi một bước, <kbd>1</kbd> tới <kbd>5</kbd> chuyển phần, <kbd>T</kbd> nhìn từ trên, <kbd>V</kbd> đổi 3D và 2D{ops && <>, <kbd>Ctrl</kbd> <kbd>`</kbd> mở hoặc thu terminal</>}</p></>}
          {!paper && <><h3>Đo độ mượt trên máy này</h3>
          <div className="btns">
            <button disabled={bench?.startsWith('Đang')} onClick={() => void run()}>Đo với server lớn</button>
            {heavy && <button disabled={bench?.startsWith('Đang')} onClick={() => setHeavy(false)}>Về {h.hostname}</button>}
          </div>
          {bench && <p role="status" className="bench">{bench}</p>}</>}
        </section>}
      </aside>
      {ops && <Guard on={term}><Term info={ops.info} wish={wish} shown={term} onShow={setTerm} onEnd={() => soon(300)} go={go} say={say} count={setTerms} /></Guard>}
      {ops && editing && <Editor key={editing} path={editing} ops={ops} onInfo={know} onSaved={changed} say={say} onClose={() => setEditing(null)} />}
      {did && info && <Journal target={info.target} name={h.hostname} onClose={() => setDid(false)} />}
      {out && <Export shown={shown} session={session} signs={marks} shoot={paper || flat ? undefined : shoot} onClose={() => setOut(false)} />}
    </div>
  );
  return src.live && info ? <Operator info={info} onInfo={know} onDone={t => { if (t) say(t); changed(); }} shell={o => setWish(w => ({ ...o, n: w.n + 1 }))} edit={setEditing}>{page}</Operator> : page(null);
}
