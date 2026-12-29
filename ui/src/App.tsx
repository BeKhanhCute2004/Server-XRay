import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { call, talk, why } from './api';
import { Tags } from './bits';
import { CASES } from './cases';
import { mark, merge, useSince, useVersus } from './compare';
import { gb, moment, setZone, span } from './format';
import { CompareSide, Since } from './History';
import { Waiting, absent, useLook } from './look';
import { Overview } from './Overview';
import { usePalette } from './palette';
import { CHAPTERS } from './Panels';
import { PartView, filled, worst } from './PartView';
import { type Extra, LEGEND, READ, buildPlace } from './place';
import { Results, useFind } from './Search';
import Scene, { type Api, type Entry, type Pose } from './Scene';
import { CaseSide, type Go, PlaceSide } from './Side';
import { PLACE, clean, nameOf, placeOf, split } from './names';
import { type Source, live, openFile, past } from './source';
import type { Chapter, Info, Part, Session } from './types';
import { build, stress } from './world';

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const touch = () => matchMedia('(hover: none)').matches;
/** Parts of a scene that open the tab holding the same data. */
const ALIAS: Record<string, string> = { core: 'cores', use: 'uses', gate: 'conns', tower: 'conns', card: 'raw', platter: 'parts' };

type Props = { first: Source; onChange: (s: Source) => void; onOpen: (s: Source) => void; onLeave?: () => void };

/** Everything about one server: the whole of it in 3D, and every place inside it. */
export default function App({ first, onChange, onOpen, onLeave }: Props) {
  const [src, setSrc] = useState(first), [heavy, setHeavy] = useState(false), [bench, setBench] = useState<string | null>(null), [error, setError] = useState('');
  const [trail, setTrail] = useState<string[]>([]), [entry, setEntry] = useState<Entry>({ from: null }), [tabs, setTabs] = useState<Record<string, string>>({});
  const [rounds, setRounds] = useState<Record<string, number>>({}), [asked, setAsked] = useState<string[]>([]), [only, setOnly] = useState<string | null>(null);
  const [query, setQuery] = useState(''), [chapter, setChapter] = useState<Chapter>('all'), [hovered, setHovered] = useState<string | null>(null), [near, setNear] = useState<string | null>(null);
  const [caseLit, setCaseLit] = useState<Set<string>>(new Set()), [toast, setToast] = useState(''), [scanning, setScanning] = useState(false);
  const [playing, setPlaying] = useState(() => !calm()), palette = usePalette(), [labels, setLabels] = useState<HTMLDivElement | null>(null);
  const api = useRef<Api>(null), poses = useRef(new Map<string, Pose>()), tipBox = useRef<HTMLDivElement>(null), side = useRef<HTMLElement>(null), search = useRef<HTMLInputElement>(null);

  const s = src.snapshot, h = s.host, now = h.now || s.taken_at, info = src.info;
  setZone(h.tz || '');
  const here = trail.at(-1) ?? null, theCase = here?.startsWith('case:') ? CASES.find(c => c.id === here.slice(5)) : undefined, versus = here?.startsWith('diff:') ? Number(here.slice(5)) : null, place = here && !theCase && versus === null ? here : null;
  const [kind, arg] = split(place ?? '');

  const toastTimer = useRef(0);
  const say = useCallback((t: string) => { setToast(t); clearTimeout(toastTimer.current); toastTimer.current = window.setTimeout(() => setToast(''), 6000); }, []);
  useEffect(() => { if (first.said) say(first.said); return () => clearTimeout(toastTimer.current); }, [first, say]);
  const take = (x: Source) => { setSrc(x); setRounds({}); onChange(x); };

  // ---- Now and then
  const since = useSince(src), [fresh, setFresh] = useState<number | null>(null);
  // Scanned again: what differs from the scan just before stays marked until someone has seen it.
  const recent = versus === null && fresh === src.scan && since.last ? since.last.entry.id : null, cmp = useVersus(src, versus ?? recent);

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
  const entries = (dir.d ?? d)?.parts.find(p => p.id === 'entries')?.table?.rows;

  // ---- The world on screen
  const shown = useMemo(() => (heavy ? stress(s) : cmp.v ? merge(s, cmp.v.old, cmp.v.diff) : s), [s, heavy, cmp.v]);
  const { world: root, ids: moved } = useMemo(() => mark(build(shown), cmp.v?.diff), [shown, cmp.v]);
  const placeWorld = useMemo(() => (d && place ? buildPlace(d, extra, s) : null), [d, extra, s, place]);
  const world = place ? placeWorld ?? root : root, scene3 = !place || !!placeWorld;
  const firstText = parts.find(p => filled(p)) ?? parts[0], tab = place && d ? (tabs[place] && (tabs[place] === '3d' ? scene3 : parts.some(p => p.id === tabs[place])) ? tabs[place] : scene3 ? '3d' : firstText?.id) : '3d';
  const flat = place !== null && tab !== '3d', part = flat ? parts.find(p => p.id === tab) : undefined;

  // ---- Moving around
  const can = useCallback((id: string) => (src.live ? split(id)[0] in PLACE : !!src.peek(placeOf(id, s))), [src, s]);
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
    const typing = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName);
    if (e.key === 'Escape') { if (typing) (e.target as HTMLElement).blur(); else if (trail.length) up(trail.length - 1); }
    if (e.key === '/' && !typing) { e.preventDefault(); search.current?.focus(); }
  };
  useEffect(() => { const f = (e: KeyboardEvent) => keys.current(e); addEventListener('keydown', f); return () => removeEventListener('keydown', f); }, []);

  const turn = (c: Chapter) => { setChapter(c); setQuery(''); api.current?.go(c); };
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

  const found = useFind(query, src, shown, can);
  const lit = useMemo(() => {
    if (place) return only && entries ? new Set(entries.filter(r => LEGEND.find(l => l.tone === only)!.tags.includes(r.tag ?? '')).map(r => r.link ?? '')) : null;
    if (theCase) return caseLit.size && [...caseLit].some(id => root.at.has(id)) ? caseLit : null;
    if (versus !== null && moved.size && !near) return moved;
    if (found.q) return new Set(found.hits.map(n => n.id));
    if (near && s.nodes.some(n => n.id === near)) return new Set([near, ...s.edges.flatMap(e => (e.from === near ? [e.to] : e.to === near ? [e.from] : []))]);
    return null;
  }, [place, only, entries, theCase, caseLit, root, versus, moved, found, near, s]);

  // ---- The server
  const work = async (job: () => Promise<Source>) => {
    setScanning(true); setError('');
    try { const x = await job(); take(x); setFresh(x.scan ?? null); } catch (e) { setError(why(e)); }
    setScanning(false);
  };
  const rescan = (patient = false) => work(() => src.rescan!(patient));
  // With other rights everything reads differently, so nothing read before is kept.
  const rights = (method: 'elevate' | 'lower') => work(async () => {
    const r = await (method === 'elevate' ? talk<{ session: Info }>('elevate', { session: info!.id }) : call('lower', { session: info!.id }));
    return live(r.session, await call('scan', { session: info!.id }));
  });

  // ---- Files, measuring
  const pickFile = async (f?: File) => { if (!f) return; try { setError(''); onOpen(await openFile(f)); } catch (e) { setError(why(e)); } };
  const save = () => {
    const x: Session = { schema: 3, target: src.name, snapshot: s, details: Object.fromEntries(src.kept) };
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(x)], { type: 'application/json' })), download: `${h.hostname}-${new Date(now * 1000).toISOString().slice(0, 16).replace(/[:T]/g, '-')}.xray.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  };
  const run = async () => {
    setQuery(''); setChapter('all'); setPlaying(true); setHeavy(true); setBench('Đang đo trong 5 giây...');
    await new Promise(r => setTimeout(r, 400));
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
          <div className="title">
            <h1>{heavy ? 'Cảnh thử tải' : h.hostname}{info && <Tags production={info.production} root={info.root} />}{!src.live && !heavy && <em className="tag">{src.sample ? 'máy ảo mẫu' : `lưu lúc ${moment(now)}`}</em>}</h1>
            <p>{heavy ? `${shown.nodes.length} khối giả lập` : <>{h.os}, {h.cores} nhân, tải {h.load1}, RAM còn dùng được {gb(h.mem_available_kb)} trên {gb(h.mem_total_kb)}, chạy được {span(h.uptime_s)}{h.boxed && ', là container nên số liệu phần cứng có thể của máy chứa nó'}{info && <span className="by"> · {info.address}{info.via.length > 0 && ` qua ${info.via.join(', ')}`}</span>}</>}</p>
          </div>
        )}
        <div className="bar3">
          {src.now && <button className="main" onClick={() => onOpen(src.now!)}>Về lúc này</button>}
          {src.live && <button className="main" disabled={scanning} onClick={() => void rescan()}>{scanning ? 'Đang quét...' : 'Quét lại'}</button>}
          {(src.scan || src.before) && versus === null && <button onClick={() => go(`diff:${since.last?.entry.id ?? 0}`)}>Lịch sử</button>}
          {onLeave && <button onClick={onLeave}>Đổi server</button>}
        </div>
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
        ) : !theCase && CHAPTERS.map(c => <button key={c.id} aria-pressed={chapter === c.id} onClick={() => turn(c.id)}>{c.name}</button>)}
      </nav>

      <main>
        <div className="stage" style={flat ? { visibility: 'hidden' } : undefined}>
          <Scene world={world} palette={palette} lit={lit} selected={place || theCase ? null : near} hovered={hovered} chapter={place ? 'all' : chapter} playing={playing && !flat} entry={entry} tag={`${placeWorld ? place : ''}|${heavy}`} onPick={pick} onHover={hover} api={api} labels={labels} />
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
              {!heavy && <span className="say">{touch() ? 'Chạm để đi vào trong, hai ngón để phóng to' : 'Rê chuột để xem nhanh, bấm để đi vào trong'}</span>}
              {recent !== null && moved.size > 0 && <button onClick={() => setFresh(null)}>Bỏ dấu thay đổi</button>}
              {root.hiddenLinks > 0 && !near && <span>Ẩn bớt {root.hiddenLinks} đường nối</span>}
            </>}
          </div>
        </div>
        {flat && d && part && (part.status === 'ask'
          ? <div className="part ask"><p>{measure.text} Lệnh chạy ở mức ưu tiên thấp nhất và tự dừng nếu quá lâu.</p>
            {src.live ? <button className="main" disabled={measure.look.busy} onClick={() => setAsked(a => [...a, measure.id])}>{measure.look.busy ? 'Đang đo...' : 'Đo'}</button> : <p>{absent(src, 'phép đo này')}</p>}
            {measure.look.error && <p className="note crit" role="alert">{measure.look.error}</p>}</div>
          : <PartView key={place + part.id} p={part} d={part.id === 'entries' && dir.d ? dir.d : part.id === 'sizes' && size.d ? size.d : part.id === 'big' && big.d ? big.d : d} src={src} go={go} can={can} />)}
        {place && !d && <div className="cover">{failed ? <div className="note crit" role="alert">{failed === 'absent' ? absent(src, nameOf(place, s)) : failed}<div className="btns">{failed !== 'absent' && <button onClick={again}>Thử lại</button>}<button onClick={() => up(trail.length - 1)}>Quay lại</button></div></div> : busy && <Waiting what={nameOf(place, s)} />}</div>}
        {d && !d.found && !parts.some(filled) && <div className="cover"><div className="note warn">Không thấy {nameOf(d.id, s)} trên server này.<div className="btns"><button onClick={() => up(trail.length - 1)}>Quay lại</button></div></div></div>}
        {place && d && failed && failed !== 'absent' && <p className="toast bad" role="alert">Chưa đọc lại được, đang xem bản cũ. {failed}</p>}
        {error ? <p className="toast bad" role="alert">{error} <button className="mini" onClick={() => setError('')}>Đóng</button></p> : toast && <p className="toast" role="status">{toast}</p>}
      </main>

      <aside ref={side}>
        <label htmlFor="q">Tìm tên, port, đường dẫn, PID, IP</label>
        <input id="q" ref={search} type="search" value={query} placeholder="nginx, 5432, /etc/nginx" onChange={e => setQuery(e.target.value)} onKeyDown={e => { const first = found.typed[0] ?? found.hits[0]?.id; if (e.key === 'Enter' && first) { e.currentTarget.blur(); go(first); } }} />
        {found.q ? <Results found={found} src={src} go={go} />
          : versus !== null ? <CompareSide key={versus} src={src} v={cmp.v} error={cmp.error} list={since.list} go={go} can={can} reload={since.reload}
            onPick={id => (id ? travel([...trail.slice(0, -1), `diff:${id}`], null) : up(trail.length - 1))}
            onLook={e => void call('snapshot', { id: e.id }).then(x => onOpen({ ...past(x.entry, x.target, x.snapshot), now: src.now ?? src }), e => setError(why(e)))} />
          : theCase ? <CaseSide key={theCase.id} c={theCase} src={src} go={go} can={can} onLit={setCaseLit} />
          : place ? d ? <PlaceSide key={place} d={d} src={src} go={go} can={can} follow={src.live && !/^(proc|grep|size|big):/.test(place)} again={src.live && !place.startsWith('proc:') ? again : undefined} /> : <section><p className="kind">{PLACE[kind]}</p><h2>{nameOf(place, s)}</h2></section>
          : !heavy && <Overview src={src} shown={shown} chapter={chapter} go={go} scanning={scanning} onPatient={() => void rescan(true)} onElevate={() => void rights('elevate')} since={since.last && <Since diff={since.last.diff} taken={since.last.entry.taken} go={go} can={can} onAll={() => go(`diff:${since.last!.entry.id}`)} />} />}

        {!here && !found.q && <section className="foot">
          {src.live && <>
            <h3>Phiên này</h3>
            <div className="btns"><button onClick={save}>Lưu ra file</button>{info && (info.root && info.user !== 'root' ? <button disabled={scanning} onClick={() => void rights('lower')}>Thôi dùng sudo</button> : !info.root && <button disabled={scanning} onClick={() => void rights('elevate')}>Đọc bằng sudo</button>)}</div>
            <p className="hint">File gồm toàn cảnh và {src.kept.size} chỗ đã mở, mật khẩu đã được che. Mở lại được mà không cần server.</p>
          </>}
          {!onLeave && <>
            <h3>Mở kết quả đã lưu</h3>
            <input id="file" type="file" accept=".json,.gz,application/json" aria-label="Mở file JSON" onChange={e => { void pickFile(e.target.files?.[0]); e.target.value = ''; }} />
            <p className="hint">File chỉ được đọc trong trình duyệt này, không gửi đi đâu.</p>
          </>}
          <h3>Đo độ mượt trên máy này</h3>
          <div className="btns">
            <button disabled={bench?.startsWith('Đang')} onClick={() => void run()}>Đo với server lớn</button>
            {heavy && <button disabled={bench?.startsWith('Đang')} onClick={() => setHeavy(false)}>Về {h.hostname}</button>}
          </div>
          {bench && <p role="status" className="bench">{bench}</p>}
        </section>}
      </aside>
    </div>
  );
}
