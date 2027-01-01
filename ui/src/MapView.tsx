import { useEffect, useMemo, useRef, useState } from 'react';
import { call, why } from './api';
import { atlas, lost, sheet } from './atlas';
import Blueprint from './Blueprint';
import type { Targets } from './Door';
import { still } from './Export';
import { type Call, type Machine, type Spot, distinct, fleet, isPrivate, reach, spotOf } from './fleet';
import { ago } from './format';
import { Guard } from './Guard';
import { Icon } from './icons';
import { Menu } from './Menu';
import { usePalette } from './palette';
import { png, rasterize, saveAs } from './save';
import Scene, { type Api, type Entry } from './Scene';
import { WEBGL, recall, remember, useView } from './view';
import { plain } from './words';

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const START: Entry = { from: null };

/** Past scans of servers that are not open now, read from this computer one after the other. */
export function useOld(wanted: { target: string; name: string; group: string }[], targets: Targets, on: boolean): { list: Machine[]; left: number; error: string } {
  const [got, setGot] = useState<Record<number, Machine>>({}), [error, setError] = useState(''), asked = useRef(new Set<number>());
  const want = on ? wanted.flatMap(w => { const t = targets.find(x => x.target === w.target); return t ? [{ ...w, id: t.last.id, taken: t.last.taken }] : []; }) : [], ids = want.map(w => w.id).join();
  useEffect(() => {
    let off = false;
    void (async () => {
      for (const w of want) {
        if (off) return;
        if (asked.current.has(w.id)) continue;
        asked.current.add(w.id);
        try {
          const { snapshot } = await call('snapshot', { id: w.id }), host = w.target.split(' qua ')[0].replace(/:\d+$/, '');
          setGot(g => ({ ...g, [w.id]: { key: `t:${w.target}`, name: w.name, group: w.group, at: /^[\d.]+$|:.*:/.test(host) ? [host] : [], snapshot, past: w.taken } }));
        } catch (e) { setError(why(e)); }
      }
    })();
    return () => { off = true; };
  }, [ids]); // eslint-disable-line
  // Names and groups may have changed since it was read.
  return { list: want.flatMap(w => (got[w.id] ? [{ ...got[w.id], name: w.name, group: w.group }] : [])), left: want.filter(w => !got[w.id]).length, error };
}

type Go = (id: string) => void;
const many = (n: number, what: string) => `${n} ${what}`;
/** What a call amounts to, in a few words. */
const amount = (c: Call) => [c.stuck && lost(c.stuck), c.open && many(c.open, 'kết nối'), !c.open && c.past && `${c.past} lần trong phút vừa rồi`].filter(Boolean).join(', ') || 'chỉ thoáng qua';

type Ways = {
  /** Goes to a server that is open, or to the last scan of one that is not; `place`: something on it. */
  onOpen: (m: Machine, place?: string) => void; onConnect: (m: Machine) => void; onAdd: (ip: string) => void; onPair: (a: Machine, b?: Machine) => void;
};
type Side = Ways & { f: ReturnType<typeof fleet>; at: string; go: Go; clock: number };
function Lines({ title, list, of, at, f, go }: { title: string; list: Call[]; of: 'from' | 'to'; at: string; f: Side['f']; go: Go }) {
  if (!list.length) return null;
  const spot = new Map(f.spots.map(s => [s.id, s])), label = (id: string) => spot.get(spotOf(id))?.apps.find(a => a.id === id)?.label ?? '';
  return (
    <>
      <h3>{title}</h3>
      <ul className="rows">{list.map(c => {
        const x = spot.get(c[of])!, by = c.by.filter(b => b !== at).map(label).join(', ');
        return <li key={c.id}><button onClick={() => go(of === 'to' ? c.door : c.from)}><span>{(c.stuck > 0) && <i className="warn" />}{x.name}<em> {of === 'to' ? `port ${c.port}${by && `, do ${by}`}` : `vào ${c.port}${by && `, từ ${by}`}`}</em></span><small>{amount(c)}</small></button></li>;
      })}</ul>
    </>
  );
}
/** Why nobody may be answering, as far as the scans of both ends can tell. */
function silence(c: Call, to: Spot): string {
  if (!to.m) return `Chưa mở ${to.name} nên chưa biết vì sao. Thường là máy tắt, sai địa chỉ, hoặc tường lửa nuốt gói tin.`;
  const node = to.doors.find(d => d.id === c.door)?.node, wait = to.m.snapshot.nodes.find(n => n.id === node)?.detail.waiting;
  if (wait?.includes('đầy')) return `Chương trình sau port ${c.port} trên ${to.name} không nhận thêm kết nối nào, hàng chờ đã đầy. Thường là nó đang treo hoặc quá tải.`;
  return node ? `${to.name} có mở port ${c.port}, nên gói tin bị chặn trên đường: xem tường lửa trên ${to.name} và giữa hai máy.` : `Trên ${to.name} không có gì nghe port ${c.port}. Máy im lặng chứ không từ chối, nên cũng có tường lửa đang chặn.`;
}

/** Beside the map: one machine, one door or one program, with who needs it and what it needs. */
function Chosen({ f, at, go, onOpen, onConnect, onAdd, onPair, clock }: Side) {
  const s = f.spots.find(x => x.id === spotOf(at)), door = s?.doors.find(d => d.id === at), app = s?.apps.find(a => a.id === at), ways = useMemo(() => reach(f, at), [f, at]);
  if (!s) return <section className="first"><p className="note warn">Thứ này không còn trên bản đồ.</p></section>;
  const mine = (c: Call, end: 'from' | 'to') => (door ? end === 'to' && c.door === at : app ? (end === 'from' ? c.by.includes(at) : false) : c[end] === s.id);
  const into = f.calls.filter(c => mine(c, 'to')), out = f.calls.filter(c => mine(c, 'from')), stuck = [...into, ...out].filter(c => c.stuck), hurt = [...new Set([...ways.users].map(spotOf))].filter(id => id !== s.id).map(id => f.spots.find(x => x.id === id)!), behind = door ? f.ties.filter(t => t.from === at).map(t => t.to) : [];
  const bad = s.m && !door && !app ? s.m.snapshot.health.findings.filter(x => x.severity === 'crit' || x.severity === 'warn') : [], n = new Set(s.ips).size, label = (id: string) => s.apps.find(a => a.id === id)?.label ?? '';
  const inner = app ? [...f.ties.filter(t => t.from === at && !t.to.includes('|port:')), ...f.ties.filter(t => t.to === at && !t.from.includes('|port:'))] : [];
  return (
    <>
      <section className="first">
        <p className="kind">{door ? `Port trên ${s.name}` : app ? `Chương trình trên ${s.name}` : s.m ? (s.m.past ? `Theo lần quét ${ago(s.m.past, clock)}` : 'Đang mở') : s.kind === 'lone' ? 'Máy chưa mở' : s.kind === 'service' ? 'Service trong cụm Kubernetes' : s.kind === 'crowd' ? 'Các máy chưa mở' : s.kind === 'in' ? 'Từ ngoài vào' : 'Từ trong ra'}</p>
        <h2>{door ? door.port : app ? app.label : s.name}</h2>
        {!door && !app && s.m && s.sub && <p className="kind">{s.sub}</p>}
        <div className="btns">
          {s.m && !door && !app && s.m.past && <button className="main" onClick={() => onConnect(s.m!)}>Kết nối</button>}
          {s.m && (!door || door.node) && <button className={s.m.past && !door && !app ? undefined : 'main'} onClick={() => onOpen(s.m!, door?.node ?? app?.node)}>{door ? 'Xem port này' : app ? `Xem ${app.label}` : s.m.past ? 'Xem lần quét này' : 'Vào server này'}</button>}
          {(door || app) && <button onClick={() => go(s.id)}>Cả máy {s.name}</button>}
          {s.m && !door && !app && <button onClick={() => onPair(s.m!)}>So với máy khác</button>}
          {s.kind === 'lone' && <button className="main" onClick={() => onAdd(s.ips[0])}>Mở máy này</button>}
        </div>
        {stuck.map(c => <p key={c.id} className="note warn"><b>{f.spots.find(x => x.id === c.from)!.name} gọi {f.spots.find(x => x.id === c.to)!.name}:{c.port} mà không ai trả lời.</b> {silence(c, f.spots.find(x => x.id === c.to)!)}</p>)}
        {bad.slice(0, 4).map(x => <button key={x.title} className={`note ${x.severity}`} disabled={!x.node} onClick={() => onOpen(s.m!, x.node ?? undefined)}>{x.title}</button>)}
      </section>
      {behind.length > 0 && <section><h3>Chạy phía sau</h3><ul className="rows">{behind.map(id => <li key={id}><button onClick={() => go(id)}><span>{label(id)}</span></button></li>)}</ul></section>}
      {inner.length > 0 && <section><h3>Trong cùng máy</h3><ul className="rows">{inner.map(t => { const to = t.from === at; return <li key={t.from + t.to}><button onClick={() => go(to ? t.to : t.from)}><span><em>{to ? 'gọi tới' : 'được gọi bởi'}</em> {label(to ? t.to : t.from)}</span><small>{t.count > 0 && many(t.count, 'kết nối')}</small></button></li>; })}</ul></section>}
      {(into.length > 0 || out.length > 0) && <section><Lines title="Ai gọi tới" list={into} of="from" at={at} f={f} go={go} /><Lines title={s.kind === 'machine' ? 'Nó gọi ai' : 'Gọi vào đâu'} list={out} of="to" at={at} f={f} go={go} /></section>}
      {hurt.length > 0 && s.kind !== 'in' && <section><h3>Nếu {door ? 'port' : app ? 'chương trình' : 'máy'} này ngừng</h3><p className="hint">{hurt.length} nơi bị ảnh hưởng, trực tiếp hoặc gọi vòng qua máy khác: {hurt.map((x, i) => <span key={x.id}>{i > 0 && ', '}<button className="link" onClick={() => go(x.id)}>{x.name}{x.kind === 'crowd' ? ` ${x.sub}` : ''}</button></span>)}.</p></section>}
      {s.m && !door && !app && !into.length && !out.length && <section><p className="hint">Lúc quét, máy này không nối với máy nào khác. Kết nối ngắn hơn một phút trước thì vẫn thấy, lâu hơn thì không.</p></section>}
      {s.kind === 'service' && <section><p className="hint">Đây là địa chỉ của Service ({s.ips[0]}), không phải một máy. Mở thêm các node của cụm thì bản đồ chỉ ra pod nào nhận và nằm ở node nào.</p></section>}
      {!s.m && s.kind !== 'lone' && s.kind !== 'service' && <section><h3>{n} địa chỉ</h3><ul className="rows tight">{[...new Set(s.ips)].slice(0, 200).map(ip => <li key={ip}>{isPrivate(ip) ? <button onClick={() => onAdd(ip)}><span>{ip}</span><small>mở máy này</small></button> : <p><span>{ip}</span></p>}</li>)}</ul></section>}
      {s.kind === 'lone' && <section><p className="hint">Mới biết máy này qua những gì máy khác thấy. Mở nó ra thì bản đồ nối tiếp tới những máy phía sau nó.</p></section>}
    </>
  );
}

type Props = Ways & {
  active: boolean; live: Machine[]; targets: Targets; /** Saved servers and others with a past scan, not open now. */ shut: { target: string; name: string; group: string }[];
  scanning: number; onRescan: () => void;
};
/** Every server on one desk, and who calls whom. */
export function MapView({ active, live, targets, shut, scanning, onRescan, ...ways }: Props) {
  const [old, setOld] = useState(() => recall('map-old') !== '0'), [strange, setStrange] = useState(() => recall('map-strange') !== '0'), [group, setGroup] = useState(''), [at, setAt] = useState<string | null>(null), [query, setQuery] = useState(''), [told, setTold] = useState(false);
  const [paper, setPaper] = useView(), [top, setTop] = useState(false), [playing, setPlaying] = useState(() => !calm()), [hovered, setHovered] = useState<string | null>(null), [near, setNear] = useState<string | null>(null), [labels, setLabels] = useState<HTMLDivElement | null>(null), [said, setSaid] = useState('');
  const palette = usePalette(), api = useRef<Api>(null), tipBox = useRef<HTMLDivElement>(null), box = useRef<HTMLInputElement>(null), [clock, setClock] = useState(() => Date.now() / 1000), seat = useRef<{ on: boolean; entry: Entry }>({ on: active, entry: START });
  // Only what is on screen holds the graphics card. Coming back, the map is seen from where it was left.
  if (seat.current.on !== active) { const pose = api.current?.pose(); seat.current = { on: active, entry: active ? seat.current.entry : pose ? { from: null, pose } : START }; }
  useEffect(() => { if (active) setClock(Date.now() / 1000); }, [active, targets]);

  // The same scans give the same map, however often the list beside it changes.
  const past = useOld(shut, targets, old), all = [...live, ...past.list], machines = useMemo(() => distinct(all), [all.map(m => [m.key, m.name, m.group, m.at, m.past, m.snapshot.taken_at].join('|')).join('\n')]); // eslint-disable-line
  const groups = useMemo(() => [...new Set(machines.map(m => m.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi', { numeric: true })), [machines]), team = groups.includes(group) ? group : '';
  const f = useMemo(() => {
    const all = fleet(machines), keep = new Set(all.spots.filter(s => (s.m ? !team || s.m.group === team : strange)).map(s => s.id));
    // Of other groups only those stay that this group really talks to.
    if (team) for (const c of all.calls) { const a = all.spots.find(s => s.id === c.from)!, b = all.spots.find(s => s.id === c.to)!; if (a.m && b.m && (a.m.group === team || b.m.group === team)) { keep.add(a.id); keep.add(b.id); } }
    const calls = all.calls.filter(c => keep.has(c.from) && keep.has(c.to) && (!team || [c.from, c.to].some(id => all.spots.find(s => s.id === id)!.m?.group === team))), used = new Set(calls.flatMap(c => [c.from, c.to]));
    return { spots: all.spots.filter(s => keep.has(s.id) && (s.m || used.has(s.id))), calls, ties: all.ties.filter(t => keep.has(spotOf(t.from))) };
  }, [machines, team, strange]);
  const world = useMemo(() => atlas(f), [f]), drawn = useMemo(() => (paper ? sheet(f) : null), [f, paper]);

  // Relations light up only once the mouse has settled, otherwise the scene flickers.
  useEffect(() => { const t = setTimeout(() => setNear(hovered), hovered ? 160 : 60); return () => clearTimeout(t); }, [hovered]);
  const chosen = at && (f.spots.some(s => s.id === spotOf(at))) ? at : null, words = plain(query).split(/\s+/).filter(Boolean);
  const hits = useMemo(() => {
    if (!words.length) return null;
    const fits = (t: string) => words.every(w => plain(t).includes(w));
    return f.spots.flatMap(s => [...(fits(`${s.name} ${s.sub} ${s.ips.slice(0, 50).join(' ')}`) ? [s.id] : []), ...s.doors.filter(d => fits(`port cổng ${d.port} ${s.name}`)).map(d => d.id), ...s.apps.filter(a => fits(`${a.label} ${s.name}`)).map(a => a.id)]);
  }, [f, query]); // eslint-disable-line
  /** What stands out, and the calls between: along the way to what it needs, and from what needs it. */
  const [lit, way] = useMemo((): [Set<string> | null, Set<string> | null] => {
    const over = near && f.spots.some(s => s.id === spotOf(near)) ? near : null, one = over ?? (hits ? null : chosen), steps = [...f.ties.map(t => [t.from, t.to]), ...f.calls.flatMap(c => (c.by.length ? c.by : [c.from]).map(b => [b, c.door]))];
    if (!one && !hits) return [null, null];
    const all = (id: string) => { const s = f.spots.find(x => x.id === id); return s ? [id, ...s.doors.map(d => d.id), ...s.apps.map(a => a.id)] : [id]; }, own = new Set((one ? [one] : hits!).flatMap(all)), r = one ? reach(f, one) : { needs: new Set<string>(), users: new Set<string>() };
    const has = (a: Set<string>, id: string) => own.has(id) || a.has(id) || (id === spotOf(id) && [...a].some(x => spotOf(x) === id));
    const ways = steps.filter(([a, b]) => (one ? (has(r.needs, a) && has(r.needs, b)) || (has(r.users, a) && has(r.users, b)) : own.has(a) || own.has(b))), out = new Set([...own, ...r.needs, ...r.users, ...ways.flat()]);
    for (const id of [...out]) out.add(spotOf(id));
    return [out, new Set(ways.map(([a, b]) => `${a}>${b}`))];
  }, [f, near, chosen, hits]);

  const hover = (id: string | null, x: number, y: number) => {
    setHovered(id);
    const t = tipBox.current;
    if (t) t.style.transform = `translate(${Math.round(Math.min(x + 16, t.parentElement!.clientWidth - t.offsetWidth - 8))}px,${Math.round(Math.min(y + 18, t.parentElement!.clientHeight - t.offsetHeight - 8))}px)`;
  };
  const go = (id: string | null) => { setAt(id); if (id) setTold(false); };
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = e => {
    if (!active || document.querySelector('dialog')) return;
    const typing = /INPUT|TEXTAREA|SELECT/.test((e.target as HTMLElement).tagName);
    if (e.key === 'Escape') { if (typing) (e.target as HTMLElement).blur(); else if (query) setQuery(''); else if (at) setAt(null); else setTold(false); }
    if ((e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'k') || (e.key === '/' && !typing)) { e.preventDefault(); box.current?.focus(); box.current?.select(); }
    if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'v') setPaper(!paper);
    if (e.key === 't' && !paper) above(!top);
  };
  useEffect(() => { const h = (e: KeyboardEvent) => keys.current(e); addEventListener('keydown', h); return () => removeEventListener('keydown', h); }, []);
  const above = (on: boolean) => { setTop(on); api.current?.go('all', on); };
  useEffect(() => { if (active) document.title = 'Bản đồ server - server-xray'; }, [active]);

  const save = async (kind: 'scene' | 'png' | 'svg') => {
    setSaid('');
    try {
      const d = new Date(), name = `ban-do-server-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`, x = still(sheet(f));
      const file = kind === 'scene' ? await saveAs(`${name}-3d.png`, await png(api.current!.shot(labels!))) : kind === 'png' ? await saveAs(`${name}.png`, await rasterize(x.svg, x.w, x.h)) : await saveAs(`${name}.svg`, new Blob([x.svg], { type: 'image/svg+xml' }));
      if (file) setSaid(`Đã lưu ${file}`);
    } catch (e) { setSaid(why(e)); }
  };
  const open = f.spots.filter(s => s.m && !s.m.past).length, kept = f.spots.filter(s => s.m?.past).length, stuck = f.calls.filter(c => c.stuck), pairs = new Set(f.calls.filter(c => f.spots.find(s => s.id === c.from)!.m && f.spots.find(s => s.id === c.to)!.m).map(c => [c.from, c.to].sort().join('>'))).size, stand = f.spots.filter(s => s.kind === 'lone' && f.calls.some(c => c.to === s.id));
  const loved = f.spots.map(s => ({ s, n: new Set([...reach(f, s.id).users].map(spotOf).filter(id => id !== s.id)).size })).filter(x => x.n > 0 && x.s.kind !== 'out').sort((a, b) => b.n - a.n).slice(0, 6);
  const tip = hovered && world.tips.get(hovered), panel = !!chosen || told, toggle = (k: string, on: boolean, set: (v: boolean) => void) => { set(on); remember(k, on ? '1' : '0'); };

  return (
    <div className={`app${panel ? ' sided' : ''}`}>
      <header className="head">
        <h1>Bản đồ server</h1>
        <i className="gap" />
        <span className="seek"><Icon is="search" /><input ref={box} type="search" value={query} placeholder="Tìm máy, port, chương trình" aria-label="Tìm trên bản đồ" onChange={e => setQuery(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && hits?.length) { go(hits[0]); setQuery(''); } }} /><kbd>/</kbd></span>
        {groups.length > 1 && <Menu end label={<>{team || 'Mọi nhóm'}<Icon is="down" /></>} name="Chọn nhóm"><button className="check" aria-pressed={!team} onClick={() => setGroup('')}>Mọi nhóm</button>{groups.map(g => <button key={g} className="check" aria-pressed={team === g} onClick={() => setGroup(g)}>{g}</button>)}</Menu>}
        {live.some(m => !m.past) && <button disabled={scanning > 0} onClick={onRescan}>{scanning ? `Đang quét ${scanning} máy...` : 'Quét lại tất cả'}</button>}
        <Menu end label={<Icon is="dots" />} name="Việc khác">{!paper && <button onClick={() => void save('scene')}>Lưu ảnh cảnh 3D<small>PNG</small></button>}<button onClick={() => void save('png')}>Lưu bản vẽ 2D<small>PNG</small></button><button onClick={() => void save('svg')}>Lưu bản vẽ 2D<small>SVG</small></button></Menu>
      </header>
      <main>
        <div className={`stage${drawn ? ' paper' : ''}`}>
          <div className="view">
            <div className="plate" data-keep>
              <p>{[open && `${open} máy đang mở`, kept && `${kept} máy theo lần quét cũ`].filter(Boolean).join(', ') || 'Chưa có máy nào'}{past.left > 0 && `, đang nạp ${past.left} máy`}</p>
              {f.spots.length > 0 && <button className={`verdict ${stuck.length ? 'warn' : ''}`} aria-expanded={told} onClick={() => { setTold(!told || !!chosen); setAt(null); }}><b>{stuck.length ? `${stuck.length} chỗ gọi mà không ai trả lời` : pairs ? `${pairs} cặp máy đang nối với nhau` : 'Chưa thấy máy nào gọi nhau'}</b><span>{stand.length ? `${stand.length} địa chỉ được gọi tới mà chưa mở` : f.calls.length ? 'bấm để xem máy nào nhiều nơi cần nhất' : 'mở thêm server thì đường nối tự hiện'}</span></button>}
            </div>
            {f.spots.length === 0 && !past.left && <div className="cover"><p>Mở vài server ở danh sách bên trái, bản đồ sẽ tự nối những máy đang gọi nhau.</p></div>}
            {f.spots.length > 0 && <Guard on={drawn ?? world} more={!paper && <button onClick={() => setPaper(true)}>Dùng bản vẽ 2D</button>}>{drawn ? <Blueprint plan={drawn} paper={palette} lit={lit} way={way} near={near} focus={chosen} onPick={go} onHover={hover} />
              : active && <Scene world={world} palette={palette} lit={lit} way={way} selected={near} hovered={hovered} chapter="all" above={top} playing={playing} focus={null} entry={seat.current.entry} tag="map" onPick={go} onHover={hover} api={api} labels={labels} onLost={() => setPaper(true, true)} onSlow={() => {}} />}</Guard>}
            <div className="labels" ref={setLabels} />
            <div className="tip" ref={tipBox} style={tip ? undefined : { visibility: 'hidden' }} aria-hidden>{tip && tip.split('\n').map((t, i) => (i ? <span key={i}>{t}</span> : <b key={i}>{t}</b>))}</div>
          </div>
          <div className="under">
            <div className="ways" />
            <div className="states">
              <Menu up end label={<>Hiển thị<Icon is="down" /></>} className="looks">
                <div className="switch" role="group" aria-label="Cách vẽ">
                  <button aria-pressed={!paper} disabled={!WEBGL} onClick={() => setPaper(false)}>3D</button>
                  <button aria-pressed={paper} onClick={() => setPaper(true)}>2D</button>
                </div>
                {!paper && <button className="check" aria-pressed={top} onClick={() => above(!top)}>Nhìn từ trên</button>}
                {!paper && <button className="check" aria-pressed={!playing} onClick={() => setPlaying(!playing)}>Đứng yên</button>}
                <h4>Có trên bản đồ</h4>
                <button className="check" aria-pressed={old} onClick={() => toggle('map-old', !old, setOld)}>Máy chưa mở, theo lần quét cũ<small>{shut.length}</small></button>
                <button className="check" aria-pressed={strange} onClick={() => toggle('map-strange', !strange, setStrange)}>Địa chỉ chưa biết là máy nào</button>
                <h4>Đọc bản đồ thế nào</h4>
                <p>Đọc từ trái sang phải: bên trái gọi, bên phải được gọi. Ô tối là port, ô sáng là chương trình. Dây xanh đang có kết nối, dây xám vừa ngắt trong một phút, dây cam gọi mà không ai trả lời. Máy mỏng là theo lần quét cũ.</p>
              </Menu>
            </div>
          </div>
        </div>
        {(past.error || said) && <p className={`toast${past.error ? ' bad' : ''}`} role="status">{past.error || said} <button className="mini" onClick={() => setSaid('')}>Đóng</button></p>}
      </main>
      {panel && <aside>
        <button className="shut" aria-label="Đóng khung này" title="Đóng khung này (Esc)" onClick={() => { setAt(null); setTold(false); }}><Icon is="close" /></button>
        <Guard on={`${chosen}|${machines.length}`}>{chosen ? <Chosen key={chosen} f={f} at={chosen} go={go} clock={clock} {...ways} /> : <>
          <section className="first"><h2>Tình trạng</h2>{!stuck.length && <p className="note ok">Không có cuộc gọi nào đang treo.</p>}
            <ul className="rows lead">{stuck.map(c => <li key={c.id}><button onClick={() => go(c.door)}><span><i className="warn" />{f.spots.find(s => s.id === c.from)!.name} gọi {f.spots.find(s => s.id === c.to)!.name}:{c.port}</span><small>không ai trả lời</small></button></li>)}</ul></section>
          {loved.length > 0 && <section><h3>Nhiều nơi cần nhất</h3><ul className="rows">{loved.map(({ s, n }) => <li key={s.id}><button onClick={() => go(s.id)}><span>{s.name}</span><small>{n} nơi cần</small></button></li>)}</ul></section>}
          {stand.length > 0 && <section><h3>Được gọi tới mà chưa mở</h3><ul className="rows">{stand.map(s => <li key={s.id}><button onClick={() => go(s.id)}><span>{s.name}<em> port {s.doors.map(d => d.port).join(', ')}</em></span></button></li>)}</ul></section>}
        </>}</Guard>
      </aside>}
    </div>
  );
}
