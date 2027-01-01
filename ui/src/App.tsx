import { type DragEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MODE, call, ipc, talk, why } from './api';
import { Tags } from './bits';
import Blueprint from './Blueprint';
import { Editor } from './Editor';
import { Export } from './Export';
import { Guard } from './Guard';
import { FILTERS, chain, filtered, part as only_ } from './filter';
import { refuse, send, useCarry } from './carry';
import { CASES, caseName } from './cases';
import { mark, merge, signs, useSince, useVersus } from './compare';
import { gb, moment, setZone, span } from './format';
import { CompareSide, Since } from './History';
import { Waiting, absent, useLook } from './look';
import { Overview } from './Overview';
import { Journal, Mode, Operator, type Ops, type Wish, rises } from './ops';
import { usePalette } from './palette';
import { CHAPTERS } from './Panels';
import { PartView, filled, worst } from './PartView';
import { plan } from './plan';
import { type Extra, LEGEND, READ, buildPlace, readOf } from './place';
import { Seek, useFind } from './Search';
import { Icon } from './icons';
import { Keys } from './Keys';
import { Menu } from './Menu';
import Scene, { type Api, type Entry, type Pose } from './Scene';
import { CaseSide, type Go, PlaceSide } from './Side';
import { PLACE, clean, dead, folderOf, last as lastOf, nameOf, placeOf, rootOf, split, whole as asPath, windows, written } from './names';
import { type Source, live, openFile, past } from './source';
import { Term } from './Term';
import { DoorForm } from './Traffic';
import type { Chapter, Info, Part, Session, Snapshot } from './types';
import { WEBGL, recall, remember, useView } from './view';
import { lacking } from './words';
import { build, stress } from './world';

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Parts of a scene that open the tab holding the same data. */
const ALIAS: Record<string, string> = { core: 'cores', use: 'uses', gate: 'conns', tower: 'conns', card: 'raw', platter: 'parts', pod: 'all', behind: 'behind' };

/** What each chapter is about, for the drawing, where everything is on one sheet. */
const ZONE: Record<Chapter, string[]> = { all: [], net: ['peer', 'port'], app: ['service', 'container', 'process'], hw: [], disk: ['volume', 'mount'] };

type Props = {
  /** The name this view goes by in the history of the page, and whether it is the one on screen. The others stay as they are, terminals included. */
  own: string; active: boolean;
  first: Source; onChange: (s: Source) => void; onInfo: (i: Info) => void; onOpen: (s: Source) => void;
  /** What another view asks of this one: go to a place, or read the server again. */
  order?: Order; onBusy?: (busy: boolean) => void;
  /** Puts this server next to another one. */
  onPair?: () => void;
};
export type Order = { n: number; to?: string; scan?: boolean };

/** Everything about one server: the whole of it in 3D, and every place inside it. */
export default function App({ own, active, first, onChange, onInfo, onOpen, order, onBusy, onPair }: Props) {
  const [src, setSrc] = useState(first), [heavy, setHeavy] = useState(false), [bench, setBench] = useState<string | null>(null), [error, setError] = useState('');
  const [trail, setTrail] = useState<string[]>([]), [entry, setEntry] = useState<Entry>({ from: null }), [tabs, setTabs] = useState<Record<string, string>>({});
  const [rounds, setRounds] = useState<Record<string, number>>({}), [asked, setAsked] = useState<string[]>([]), [only, setOnly] = useState<string | null>(null);
  const [query, setQuery] = useState(''), [chapter, setChapter] = useState<Chapter>('all'), [hovered, setHovered] = useState<string | null>(null), [near, setNear] = useState<string | null>(null), [told, setTold] = useState(false);
  const [caseLit, setCaseLit] = useState<Set<string>>(new Set()), [toast, setToast] = useState(''), [scanning, setScanning] = useState(false), [help, setHelp] = useState(false);
  const [playing, setPlaying] = useState(() => !calm()), [paper, setPaper] = useView(), [top, setTop] = useState(false), [focus, setFocus] = useState<string | null>(null), [slow, setSlow] = useState<number | null>(null), [out, setOut] = useState(false), [mask, setMask] = useState<Snapshot | null>(null), palette = usePalette(), [labels, setLabels] = useState<HTMLDivElement | null>(null);
  const api = useRef<Api>(null), poses = useRef(new Map<string, Pose>()), tipBox = useRef<HTMLDivElement>(null), side = useRef<HTMLElement>(null), search = useRef<HTMLInputElement>(null), file = useRef<HTMLInputElement>(null);

  const [info, setInfo] = useState(first.info), [term, setTerm] = useState(false), [terms, setTerms] = useState(0), [wish, setWish] = useState<Wish & { n: number }>({ n: 0 }), [editing, setEditing] = useState<string | null>(null), [did, setDid] = useState(false);
  // Only the scene on screen holds the graphics card. Coming back, it is seen from where it was left.
  const seat = useRef<{ on: boolean; entry?: Entry; pose?: Pose }>({ on: active });
  if (seat.current.on !== active) seat.current = active ? { ...seat.current, on: true } : { on: false, entry, pose: api.current?.pose() };
  const coming = seat.current.entry === entry && seat.current.pose ? { from: null, pose: seat.current.pose } : entry;

  // Coming back, the keys go where they went before: into a terminal, for example.
  const frame = useRef<HTMLDivElement>(null), held = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const e = frame.current!, took = (x: FocusEvent) => { held.current = x.target as HTMLElement; }, left = (x: FocusEvent) => { if (!x.relatedTarget && e.offsetParent) held.current = null; };
    e.addEventListener('focusin', took); e.addEventListener('focusout', left);
    return () => { e.removeEventListener('focusin', took); e.removeEventListener('focusout', left); };
  }, []);
  useEffect(() => { if (active && !document.querySelector('dialog')) held.current?.focus({ preventScroll: true }); }, [active]);

  const s = src.snapshot, h = s.host, now = h.now || s.taken_at;
  if (active) setZone(h.tz || '');
  const here = trail.at(-1) ?? null, theCase = here?.startsWith('case:') ? CASES.find(c => c.id === here.slice(5)) : undefined, versus = here?.startsWith('diff:') ? Number(here.slice(5)) : null, place = here && !theCase && versus === null ? here : null;
  const [kind, arg] = split(place ?? '');

  const toastTimer = useRef(0);
  const say = useCallback((t: string) => { setToast(t); clearTimeout(toastTimer.current); toastTimer.current = window.setTimeout(() => setToast(''), Math.max(6000, t.length * 55)); }, []);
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

  useEffect(() => { if (!active) return; document.title = `${h.hostname}${info?.production ? ' [production]' : ''} - server-xray`; return () => { document.title = 'server-xray'; }; }, [active, h.hostname, info?.production]);
  useEffect(() => { if (info) onInfo({ ...info, shells: terms }); }, [info, terms]); // eslint-disable-line

  // ---- What is known about the place on screen
  const { d, error: failed, busy } = useLook(src, place, place ? rounds[place] : 0);
  const win = windows(s), from = rootOf(arg);
  // The drives of Windows lie in no folder, so there is nothing to walk through.
  const folder = kind === 'mnt' || (kind === 'dir' && !(win && arg === '/')), dirId = kind === 'mnt' ? `dir:${from}` : null, sizeId = `size:${from}`, bigId = `big:${from}`;
  const dir = useLook(src, dirId, place ? rounds[place] : 0), size = useLook(src, folder && (asked.includes(sizeId) || src.peek(sizeId)) ? sizeId : null), big = useLook(src, folder && (asked.includes(bigId) || src.peek(bigId)) ? bigId : null);
  const parts = useMemo((): Part[] => {
    if (!d) return [];
    const own = [...d.parts];
    if (dead(d)) return own;
    if (kind === 'mnt' && dir.d) own.unshift(...dir.d.parts);
    if (folder) {
      const blank = (id: string, title: string, command: string): Part => ({ id, title, status: 'ask', command });
      own.push(size.d?.parts[0] ?? blank('sizes', 'Dung lượng từng thư mục', ''), big.d?.parts[0] ?? blank('big', 'File lớn nhất', ''));
    }
    return own;
  }, [d, dir.d, size.d, big.d, kind, folder]);
  // What was listed or measured afterwards may have found something wrong too.
  const whole = useMemo(() => {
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
    if (src.live) history[t.length > trail.length ? 'pushState' : 'replaceState']({ key: own, at: t }, '');
    side.current?.scrollTo(0, 0);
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
    const f = (e: PopStateEvent) => { const at = e.state?.key === own && Array.isArray(e.state.at) ? (e.state.at as string[]) : null; if (at) { setEntry({ from: 'out', pose: poses.current.get(at.at(-1) ?? '') }); setTrail(at); } };
    addEventListener('popstate', f);
    return () => removeEventListener('popstate', f);
  }, [src.live, own]);
  // Asked for a file but it is a folder: go on to the folder instead.
  useEffect(() => { if (d?.moved && d.moved !== here) setTrail(t => [...t.slice(0, -1), d.moved!]); }, [d, here]);
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = e => {
    // What is typed into a terminal belongs to the server.
    if (!active || (e.target as Element).closest?.('.term')) return;
    const typing = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName);
    if (e.key === 'Escape') { if (typing) (e.target as HTMLElement).blur(); else if (focus || only || query) { setFocus(null); setOnly(null); setQuery(''); } else if (trail.length) up(trail.length - 1); else if (chapter !== 'all') turn('all'); else setTold(false); }
    if (e.ctrlKey && e.key === '`') { e.preventDefault(); document.getElementById('term')?.click(); }
    if (e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); search.current?.focus(); search.current?.select(); }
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
    // What the first answers lead to lights up as well. An answer that has no place in the scene, such as a log, leaves it as it is.
    if (found.q) { const ids = new Set([...found.hits.map(n => n.id), ...found.list.slice(0, 5).map(x => x.id)].filter(id => root.at.has(id))); return ids.size || !found.list.length ? ids : null; }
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
  useEffect(() => { onBusy?.(scanning); }, [scanning]); // eslint-disable-line
  useEffect(() => {
    if (order?.scan && src.live && !scanning) void rescan();
    // Someone comes from outside, so this starts from the whole server and not from where this view was left.
    if (order?.to) { const id = placeOf(order.to, s); if (can(id)) travel([id], 'in'); else if (s.nodes.some(n => n.id === order.to)) show(order.to); }
  }, [order?.n]); // eslint-disable-line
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
  // So does a file that has arrived there.
  const { lines } = useCarry(), landed = info ? lines.filter(m => !m.down && m.step === 'done' && m.session === info.id).length : 0, before = useRef(landed);
  useEffect(() => { if (landed > before.current) changed(); before.current = landed; }, [landed]); // eslint-disable-line
  // Files from this computer, dropped anywhere on the server, go into the folder on screen.
  const [over, setOver] = useState(false), [gate, setGate] = useState(false), into = d && src.live && info ? folderOf(d, win) : null;
  const drop = (ops: Ops) => ({
    onDragOver: (e: DragEvent) => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); e.dataTransfer.dropEffect = into ? 'copy' : 'none'; setOver(true); },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false); },
    onDrop: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return;
      e.preventDefault(); setOver(false);
      if (!into) return;
      // What was dropped can only be asked now, not after a question.
      const all = [...e.dataTransfer.items].filter(i => i.kind === 'file').map(i => ({ whole: !!i.webkitGetAsEntry()?.isDirectory, file: i.getAsFile() })), at = { session: ops.info.id, server: ops.info.name, dir: into };
      ops.need(() => {
        for (const x of all) if (x.whole) refuse(at, x.file?.name ?? 'thư mục', 'Chưa tải nguyên thư mục lên được. Nén lại thành một file .zip hoặc .tar.gz rồi tải file đó lên.');
        send(at, all.flatMap(x => (x.whole || !x.file ? [] : [x.file])));
      });
    },
  });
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
    if (id.startsWith('case:')) { const c = CASES.find(c => c.id === id.slice(5)); return c ? caseName(c, s) : ''; }
    if (id.startsWith('diff:')) return cmp.v ? `So với ${moment(cmp.v.taken).slice(0, 16)}` : 'So sánh';
    const [k, a] = split(id), before = split(trail[i - 1] ?? '')[1], trunk = `${before.replace(/\/$/, '')}/`;
    // Going down a tree, only the new part of the path is worth repeating.
    if ((k === 'dir' || k === 'file') && asPath(before) && a.startsWith(trunk) && a.length > trunk.length) return clean(a.slice(trunk.length)).replaceAll('/', win ? '\\' : '/');
    const name = nameOf(id, s);
    // Of a long path it is the end that says what this is.
    return asPath(name) && name.length > 32 ? lastOf(a) : name;
  };
  // A long way in: the last steps are what a person goes back to, the first ones wait behind "…".
  const far = trail.length > 3 ? trail.length - 2 : 0;
  const tip = hovered && (world.tips.get(hovered) ?? (hovered[0] === '#' ? CHAPTERS.find(c => c.id === hovered.slice(1))?.name : undefined));
  const present = folder && d ? LEGEND.map(l => ({ ...l, n: entries?.filter(r => l.tags.includes(r.tag ?? '')).length ?? 0 })).filter(l => l.n) : [];
  const measure = part?.id === 'sizes' ? { look: size, id: sizeId, text: 'Đo dung lượng từng thư mục phải đi qua mọi file bên dưới.' } : { look: big, id: bigId, text: 'Tìm file nặng phải đi qua mọi file bên dưới.' };
  const count = (v: string) => shown.health.findings.filter(f => f.severity === v).length, crit = count('crit'), warn = count('warn'), gaps = lacking(shown).length;
  const verdict = crit || warn ? [crit && `${crit} chỗ cần xử lý ngay`, warn && `${warn} chỗ nên xem`].filter(Boolean).join(', ') : gaps ? 'Chưa thấy gì bất thường' : 'Không thấy gì bất thường';
  const panel = !heavy && (here !== null || chapter !== 'all' || told);

  const page = (ops: Ops | null) => (
    <div ref={frame} className={`app${panel ? ' sided' : ''}${info?.operate ? ` operating${info.production ? ' prod' : ''}` : ''}`} {...(ops ? drop(ops) : {})}>
      <header className="head">
        {trail.length > 0 && !heavy ? (
          <div className="trail" aria-label="Đang ở đâu">
            <button className="up" onClick={() => up(trail.length - 1)} aria-label="Quay lại một bước" title="Quay lại một bước (Esc)"><Icon is="back" /></button>
            <button onClick={() => up(0)}>{h.hostname}</button>
            {far > 0 && <span><i aria-hidden>/</i><button className="dots" onClick={() => up(far)} aria-label={`Về ${crumb(trail[far - 1], far - 1)}`} title={trail.slice(0, far).map(crumb).join(' / ')}>…</button></span>}
            {trail.map((id, i) => i >= far && <span key={id}><i aria-hidden>/</i>{i === trail.length - 1 ? <b title={nameOf(id, s)}>{crumb(id, i)}</b> : <button onClick={() => up(i + 1)}>{crumb(id, i)}</button>}</span>)}
          </div>
        ) : <h1>{heavy ? 'Cảnh thử tải' : h.hostname}</h1>}
        <span className="tags">{info && <Tags production={info.production} root={info.root} windows={info.windows} />}{!src.live && !heavy && <em className="tag">{src.sample ? 'máy ảo mẫu' : `lưu lúc ${moment(now)}`}</em>}</span>
        <i className="gap" />
        {!heavy && <Seek id={active ? 'q' : undefined} box={search} query={query} set={setQuery} found={found} src={src} go={go} />}
        {src.now && <button className="main" onClick={() => onOpen(src.now!)}>Về lúc này</button>}
        {ops && <Mode ops={ops} onInfo={know} terms={terms} />}
        {src.live && <button disabled={scanning} onClick={() => void rescan()}>{scanning ? 'Đang quét...' : 'Quét lại'}</button>}
        {ops && <button id={active ? 'term' : undefined} aria-pressed={term} title="Ctrl+`" onClick={() => { if (terms) setTerm(!term); else ops.shell(); }}>Terminal{terms > 0 && <small>{terms}</small>}</button>}
        {!heavy && <Menu end label={<Icon is="dots" />} name="Việc khác">
          {(src.scan || src.before) && versus === null && <button onClick={() => go(`diff:${last?.entry.id ?? 0}`)}>Lịch sử các lần quét</button>}
          {onPair && <button onClick={onPair}>So với máy khác</button>}
          <button onClick={() => setOut(true)}>Xuất file</button>
          {ops && <button onClick={() => setGate(true)}>Mở một port đi qua đây</button>}
          {ops && <button onClick={() => setDid(true)}>Nhật ký thao tác</button>}
          {src.live && info && (info.root && info.user !== 'root' && !info.windows ? <button disabled={scanning} onClick={() => void rights('lower')}>Thôi dùng sudo</button> : rises(info) && <button disabled={scanning} onClick={() => void rights('elevate')}>Đọc bằng sudo</button>)}
          <hr />
          {MODE === 'page' && <button onClick={() => file.current?.click()}>Mở file đã lưu</button>}
          {!paper && <button disabled={bench?.startsWith('Đang')} onClick={() => void run()}>Đo độ mượt trên máy này</button>}
          <button onClick={() => setHelp(true)}>Phím tắt</button>
        </Menu>}
        {MODE === 'page' && <input id={active ? 'file' : undefined} ref={file} type="file" hidden accept=".json,.gz,application/json" onChange={e => { void pickFile(e.target.files?.[0]); e.target.value = ''; }} />}
      </header>

      {place && d && <nav aria-label="Các phần">
        {scene3 && <button aria-pressed={!flat} onClick={() => setTabs(t => ({ ...t, [place]: '3d' }))}>Cảnh 3D</button>}
        {parts.filter(p => p.id === tab || (p.status === 'ask' ? src.live : filled(p) || p.status !== 'ok')).map(p => (
          <button key={p.id} aria-pressed={tab === p.id} onClick={() => setTabs(t => ({ ...t, [place]: p.id }))}>
            {worst(d, p.id) && <i className={worst(d, p.id)} />}{p.title}{p.table && <small>{filled(p) || p.status === 'ok' ? p.table.rows.length : '?'}</small>}
          </button>
        ))}
      </nav>}

      <main>
        <div className={`stage${sheet ? ' paper' : ''}`} style={flat ? { visibility: 'hidden' } : undefined}>
          <div className="view">
          {!here && !heavy && chapter === 'all' && <div className="plate" data-keep>
            <p>{h.os}, {h.cores} nhân, {gb(h.mem_total_kb)} RAM, chạy được {span(h.uptime_s)}{h.boxed && '. Đây là container nên số liệu phần cứng có thể của máy chứa nó'}{info && <span className="by">{info.address}{info.via.length > 0 && ` qua ${info.via.join(', ')}`}</span>}</p>
            <button className={`verdict ${crit ? 'crit' : warn ? 'warn' : ''}`} aria-expanded={told} onClick={() => setTold(!told)}><b>{verdict}</b><span>điểm sức khỏe {shown.health.score} trên 100{gaps > 0 && `, ${gaps} phần chưa đọc được hết`}</span></button>
            {last && <button className="since" onClick={() => go(`diff:${last.entry.id}`)}>{last.diff.changes.length || 'Không có gì'} thay đổi từ lần quét {span(last.diff.to - last.entry.taken)} trước</button>}
          </div>}
          <Guard on={sheet ?? world} more={!paper && <button onClick={() => setPaper(true)}>Dùng bản vẽ 2D</button>}>{sheet ? <Blueprint plan={sheet} paper={palette} lit={lit} near={theCase ? null : near} focus={focus} signs={marks} onPick={pick} onHover={hover} />
            : active && <Scene world={world} palette={palette} lit={lit} selected={place || theCase ? null : near} hovered={hovered} chapter={place ? 'all' : chapter} above={top} playing={playing && !flat} focus={tied} entry={coming} tag={`${placeWorld ? place : ''}|${heavy}`} onPick={pick} onHover={hover} api={api} labels={labels} onLost={lost} onSlow={crawl} />}</Guard>
          <div className="labels" ref={setLabels} />
          <div className="tip" ref={tipBox} style={tip && !flat ? undefined : { visibility: 'hidden' }} aria-hidden>{tip && tip.split('\n').map((t, i) => (i ? <span key={i}>{t}</span> : <b key={i}>{t}</b>))}</div>
          </div>
          <div className="under">
            <div className="ways">
              {!place && !theCase && versus === null && !heavy && <>
                {CHAPTERS.map(c => <button key={c.id} aria-pressed={chapter === c.id} onClick={() => turn(c.id)}>{c.name}</button>)}
                <Menu up label={<>Điều tra<Icon is="down" /></>} className="hunt"><h4>Đang gặp chuyện gì?</h4>{CASES.map(c => <button key={c.id} onClick={() => go(`case:${c.id}`)}>{caseName(c, s)}</button>)}</Menu>
              </>}
              {place && present.map(l => <button key={l.tone} className="chip" aria-pressed={only === l.tone} onClick={() => setOnly(only === l.tone ? null : l.tone)}><i style={{ background: `var(--${l.tone})` }} />{l.name}<small>{l.n}</small></button>)}
              {place && folder && !size.d && src.live && <button disabled={size.busy} onClick={() => setAsked(a => [...a, sizeId])}>{size.busy ? 'Đang đo...' : 'Đo dung lượng thư mục con'}</button>}
            </div>
            <div className="states">
              {!here && around && <button aria-pressed onClick={() => setFocus(null)}>Quanh {nameOf(focus!, s)}: {around.needs.size} thứ nó cần, {around.users.size} thứ cần nó<Icon is="close" /></button>}
              {!here && only && <button aria-pressed onClick={() => setOnly(null)}>Chỉ hiện: {FILTERS.find(f => f.id === only)?.name}<Icon is="close" /></button>}
              {!here && recent !== null && moved.size > 0 && <button onClick={() => setBase(null)}>Bỏ dấu thay đổi từ {moment(cmp.v!.taken).slice(11, 16)}</button>}
              <Menu up end label={<>Hiển thị<Icon is="down" /></>} className="looks">
                <div className="switch" role="group" aria-label="Cách vẽ">
                  <button aria-pressed={!paper} disabled={!WEBGL} title={WEBGL ? undefined : 'Máy này không bật WebGL 2 nên chỉ vẽ được 2D'} onClick={() => setPaper(false)}>3D</button>
                  <button aria-pressed={paper} onClick={() => setPaper(true)}>2D</button>
                </div>
                {!paper && <button className="check" aria-pressed={top} onClick={() => above(!top)}>Nhìn từ trên</button>}
                {!paper && <button className="check" aria-pressed={!playing} onClick={() => setPlaying(!playing)}>Đứng yên</button>}
                {!here && sieve.length > 0 && <><h4>Chỉ hiện</h4>{sieve.map(f => <button key={f.id} className="check" aria-pressed={only === f.id} onClick={() => { setOnly(only === f.id ? null : f.id); setFocus(null); }}>{f.name}<small>{f.n}</small></button>)}</>}
                {!paper && <><h4>Đọc cảnh này thế nào</h4>
                  <p>{place ? (d && dead(d) ? READ.dead : folder && !size.d ? 'Thư mục chưa đo nên vẽ rộng bằng nhau. File càng rộng càng nặng, càng cao càng mới sửa.' : readOf(win && place === 'dir:/' ? 'drives' : kind, win)) : CHAPTERS.find(c => c.id === chapter)!.read}</p>
                  {!place && <p className="heat">CPU ít<i />nhiều</p>}</>}
              </Menu>
            </div>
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
        {error ? <p className="toast bad" role="alert">{error} <button className="mini" onClick={() => setError('')}>Đóng</button></p>
          : bench ? <p className="toast bench" role="status">{bench} {!bench.startsWith('Đang') && <button className="mini" onClick={() => { setHeavy(false); setBench(null); }}>Về {h.hostname}</button>}</p>
          : toast && <p className="toast" role="status">{toast}</p>}
        {over && <div className="landing"><p>{into ? <>Thả ra để tải lên <b>{written(into)}</b></> : 'Mở thư mục muốn để file vào, rồi thả file ở đó.'}</p></div>}
      </main>

      {panel && <aside ref={side}>
        {!here && <button className="shut" aria-label="Đóng khung này" title="Đóng khung này (Esc)" onClick={() => { setTold(false); if (chapter !== 'all') turn('all'); }}><Icon is="close" /></button>}
        <Guard on={`${versus}|${theCase?.id}|${place}|${s.taken_at}`}>
        {versus !== null ? <CompareSide key={versus} src={src} v={cmp.v} error={cmp.error} list={since.list} go={go} can={can} reload={since.reload}
            onPick={id => (id ? travel([...trail.slice(0, -1), `diff:${id}`], null) : up(trail.length - 1))}
            onLook={e => void call('snapshot', { id: e.id }).then(x => onOpen({ ...past(x.entry, x.target, x.snapshot), now: src.now ?? src }), e => setError(why(e)))} />
          : theCase ? <CaseSide key={theCase.id} c={theCase} src={src} go={go} can={can} onLit={setCaseLit} />
          : place ? d ? <PlaceSide key={place} d={whole ?? d} src={src} go={go} can={can} follow={src.live && !/^(proc|grep|size|big):/.test(place)} again={src.live && !place.startsWith('proc:') ? again : undefined} onShow={spot ? () => show(spot) : undefined} /> : <section className="first"><p className="kind">{PLACE[kind]}</p><h2>{nameOf(place, s)}</h2></section>
          : <Overview src={src} shown={shown} chapter={chapter} go={go} scanning={scanning} onPatient={() => void rescan(true)} onElevate={() => void rights('elevate')} since={last && <Since diff={last.diff} taken={last.entry.taken} go={go} can={can} onAll={() => go(`diff:${last.entry.id}`)} />} />}
        </Guard>
      </aside>}
      {ops && <Guard on={term}><Term info={ops.info} build={win ? Number(h.kernel.split('.')[2]) || 20348 : undefined} wish={wish} shown={term} onShow={setTerm} onEnd={() => soon(300)} go={go} say={say} count={setTerms} /></Guard>}
      {ops && editing && <Editor key={editing} path={editing} ops={ops} onInfo={know} onSaved={changed} say={say} onClose={() => setEditing(null)} />}
      {gate && ops && <DoorForm info={ops.info} onDone={say} onClose={() => setGate(false)} />}
      {did && info && <Journal target={info.target} name={h.hostname} onClose={() => setDid(false)} />}
      {out && <Export shown={shown} session={session} signs={marks} shoot={paper || flat ? undefined : shoot} onClose={() => setOut(false)} />}
      {help && <Keys ops={!!ops} onClose={() => setHelp(false)} />}
    </div>
  );
  return src.live && info ? <Operator info={info} onInfo={know} onDone={t => { if (t) say(t); changed(); }} shell={o => setWish(w => ({ ...o, n: w.n + 1 }))} edit={setEditing}>{page}</Operator> : page(null);
}
