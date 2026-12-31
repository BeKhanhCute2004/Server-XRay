import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import packed from '../../samples/session.json.gz?inline';
import { Fail, type Hello, MODE, call, enter, ipc, talk, wanted, why } from './api';
import App, { type Order } from './App';
import { poll, under, useCarry } from './carry';
import { MapView } from './MapView';
import { BLANK, Door, type Form, type Targets, called, formFrom, formOf } from './Door';
import { CLOSING, hold } from './desktop';
import { Icon } from './icons';
import { Confirm, Modal, Questions } from './Modal';
import type { Machine } from './fleet';
import { PairView, type Stand } from './PairView';
import { type Item, Rail, grouped, items, own } from './Rail';
import { type Source, live, openFile, past, recorded, unpack } from './source';
import { Chip, Clashing, Traffic } from './Traffic';
import type { Info } from './types';
import { narrow, onNarrow, recall, remember } from './view';

/** One server on the desk. `id` is its line in the list, `n` changes when something else is shown in its place. */
type Open = { key: string; id: string; n: number; src: Source; order?: Order };
/** A server on its way: logging in, being read for the first time, or stuck on the way. */
type Wait = { key: string; id: string; name: string; args: object; scanning: boolean; windows?: boolean; error: string; off: AbortController };

function Arriving({ w, onStop, onAgain, onEdit }: { w: Wait; onStop: () => void; onAgain: () => void; onEdit?: () => void }) {
  const [s, set] = useState(0);
  // The time somebody needs to answer a question does not count.
  useEffect(() => { set(0); const t = setInterval(() => set(x => (document.querySelector('dialog') ? 0 : x + 1)), 1000); return () => clearInterval(t); }, [w.scanning, w.error]);
  return (
    <div className={`arrive${w.error ? ' stuck' : ''}`}>
      {/* Where the model will stand, before anything is known about it: its areas are there, and a light goes over them. */}
      <div className="sweep" aria-hidden><div><b /><b /><b /><b /><b />{!w.error && <i />}</div></div>
      <h1>{w.name}</h1>
      {w.error ? <>
        <p className="note crit" role="alert">{w.error}</p>
        <div className="btns"><button className="main" onClick={onAgain}>Thử lại</button>{onEdit && <button onClick={onEdit}>Sửa địa chỉ</button>}<button onClick={onStop}>Bỏ qua</button></div>
      </> : <>
        <p role="status">{w.scanning ? 'Đang quét' : 'Đang đăng nhập'}{s > 1 && `, ${s} giây`}...</p>
        {/* Windows lets nobody start anything before it has made a folder for an account it never saw. */}
        {s > 9 && <p className="hint">{w.scanning && w.windows ? 'Tài khoản này vào máy đó lần đầu thì Windows phải tạo thư mục người dùng cho nó trước, có khi mất hơn nửa phút. App vẫn đang chờ.' : 'Server trả lời rất chậm, app vẫn đang chờ. Thường là máy quá tải, hoặc DNS, domain, LDAP trên đó trục trặc.'}</p>}
        <div className="btns"><button onClick={onStop}>Hủy</button></div>
      </>}
    </div>
  );
}

/** Everything on one desk: the list of servers, and whatever is being looked at beside it. */
export default function Desk() {
  const [hello, setHello] = useState<Hello | null>(null), [targets, setTargets] = useState<Targets>([]), [fatal, setFatal] = useState('');
  const [opens, setOpens] = useState<Open[]>([]), [waits, setWaits] = useState<Wait[]>([]), [view, setView] = useState('door'), [form, setForm] = useState<Form>(BLANK);
  const [rail, setRail] = useState(() => recall('rail') !== '0' && !narrow()), [ask, setAsk] = useState<{ title: string; text: string; yes: string; act: () => Promise<unknown> } | null>(null), [team, setTeam] = useState<{ title: string; was: string; ids: number[] } | null>(null);
  const { lines, gates } = useCarry(), count = useRef(0), started = useRef(false), now = useRef({ opens, waits, view, hello });
  now.current = { opens, waits, view, hello };

  const go = useCallback((v: string) => { if (v !== now.current.view) history.pushState({ key: v, at: [] }, ''); setView(v); }, []);
  const refresh = useCallback(async () => {
    const [h, t] = await Promise.all([call('hello', {}), call('targets', {})]);
    setHello(h); setTargets(t);
    return h;
  }, []);

  /** Puts a server on the desk, in the place of the one it was opened from, or of what was waited for. */
  const place = useCallback((src: Source, id: string, instead?: string, to?: string) => {
    const key = src.info ? `s:${src.info.id}` : `f:${++count.current}`, n = ++count.current;
    setOpens(l => [...l.filter(o => o.key !== key), { key, id, n, src, order: to ? { n, to } : undefined }]);
    if (instead) setWaits(l => l.filter(w => w.key !== instead));
    if (!instead || now.current.view === instead) go(key);
  }, [go]);
  const connect = useCallback((who: { id: string; name: string }, args: object, back?: Info) => {
    const was = now.current.waits.find(w => w.id === who.id), key = was?.key ?? `w:${++count.current}`, off = new AbortController(), w: Wait = { key, ...who, args, scanning: !!back, windows: back?.windows, error: '', off };
    if (was && !was.error) return go(key);
    setWaits(l => (was ? l.map(x => (x.key === key ? w : x)) : [...l, w])); go(key);
    const put = (x: Partial<Wait>) => setWaits(l => l.map(y => (y.key === key ? { ...y, ...x } : y)));
    void (async () => {
      let session = back;
      const drop = () => { if (session) void call('disconnect', { session: session.id }).catch(() => {}); };
      try {
        let trouble: string | null = null;
        if (!session) ({ session, sudo_trouble: trouble } = await talk<{ session: Info; sudo_trouble: string | null }>('connect', args, off.signal));
        if (off.signal.aborted) return drop();
        put({ scanning: true, windows: session.windows });
        const s = live(await call('scan', { session: session.id }));
        if (off.signal.aborted) return drop();
        place(trouble ? { ...s, said: `Chưa dùng được sudo: ${trouble}` } : s, who.id, key);
      } catch (e) {
        if (off.signal.aborted) return;
        if (session) drop();
        if (e instanceof Fail && e.code === 'cancelled') { setWaits(l => l.filter(x => x.key !== key)); if (now.current.view === key) go('door'); } else put({ error: why(e) });
      }
      void refresh().catch(() => {});
    })();
  }, [go, place, refresh]);
  const stop = (w: Wait) => { w.off.abort(); setWaits(l => l.filter(x => x.key !== w.key)); if (view === w.key) go(opens.at(-1)?.key ?? 'door'); void refresh().catch(() => {}); };

  useEffect(() => {
    // The ticket works once, and React runs this twice while developing.
    if (started.current) return;
    started.current = true;
    if (MODE === 'page') { unpack(packed).then(x => place(recorded(x, true), 'sample'), e => setFatal(why(e))); return; }
    enter().then(refresh).then(h => {
      // What was on its way before the page was loaded again still is.
      void poll();
      const last = h.sessions.find(s => s.id === sessionStorage.getItem('xray-session'));
      // Loaded again, the page goes back to where it was, also when the app was started for one server.
      if (last) connect({ id: lineOf(last, h), name: last.name }, {}, last); else if (wanted) connect({ id: h.hosts.some(x => x.name === wanted) ? `h:${wanted}` : `t:${wanted}`, name: called(wanted) }, { to: wanted });
    }).catch(e => setFatal(why(e)));
  }, [refresh, connect, place]);
  useEffect(() => {
    const f = (e: PopStateEvent) => { const k = (e.state as { key?: string } | null)?.key; if (k && (k === 'door' || now.current.opens.some(o => o.key === k))) setView(k); };
    addEventListener('popstate', f);
    return () => removeEventListener('popstate', f);
  }, []);
  useEffect(() => { if (MODE !== 'page' && view.startsWith('s:')) sessionStorage.setItem('xray-session', view.slice(2)); }, [view]);

  // ---- The list
  const known = useMemo(() => {
    const on = opens.filter(o => o.id !== 'sample' || MODE !== 'page').map(o => {
      // Looking back in time, the line still speaks of the server as it is.
      const now = o.src.now ?? o.src, bad = now.snapshot.health.findings, i = now.info;
      return { key: o.key, id: o.id, name: (o.id.startsWith('t:') ? i?.address : i?.name) ?? (now.sample ? 'Máy mẫu' : now.snapshot.host.hostname), sub: i?.address ?? '', file: !i, crit: bad.filter(f => f.severity === 'crit').length, warn: bad.filter(f => f.severity === 'warn').length, production: !!i?.production, operate: !!i?.operate, terms: i?.shells ?? 0 };
    });
    // Open in the engine, but not on this page yet: it was loaded again.
    const idle = (hello?.sessions ?? []).filter(s => !opens.some(o => o.key === `s:${s.id}`)).map(s => ({ key: `i:${s.id}`, id: lineOf(s, hello), name: lineOf(s, hello).startsWith('t:') ? s.address : s.name, sub: s.address, file: false, crit: 0, warn: 0, production: s.production, operate: s.operate, terms: s.shells }));
    return items(hello, [...on, ...idle.filter(x => !on.some(o => o.id === x.id) && !waits.some(w => w.id === x.id))], waits.map(w => ({ key: w.key, id: w.id, name: w.name, bad: !!w.error })));
  }, [hello, opens, waits]);
  const teams = useMemo(() => [...new Set((hello?.profiles ?? []).map(p => p.group).filter(Boolean))].sort(), [hello]);
  const pick = useCallback((x: Item) => {
    if (x.key?.startsWith('i:')) { const s = now.current.hello?.sessions.find(y => `i:${y.id}` === x.key); if (s) connect({ id: x.id, name: x.name }, {}, s); return; }
    if (x.key && x.state !== 'bad') return go(x.key);
    if (x.state === 'bad') return go(x.key!);
    connect({ id: x.id, name: x.name }, x.profile ? { profile: x.profile } : { to: x.name });
  }, [connect, go]);
  const shut = (x: Item) => {
    const o = opens.find(y => y.key === x.key), act = async () => {
      setOpens(l => l.filter(y => y.key !== x.key));
      if (view === x.key) go(opens.filter(y => y.key !== x.key).at(-1)?.key ?? 'door');
      if (x.key && /^[si]:/.test(x.key)) { await call('disconnect', { session: x.key.slice(2) }); await refresh(); }
    }, terms = o?.src.info?.shells || x.terms, mine = (y: { session: string }) => y.session === x.key?.slice(2), files = lines.filter(m => mine(m) && under(m)).length, doors = gates.filter(mine).length;
    const what = [terms && `${terms} terminal`, files && `${files} file đang truyền`, doors && `${doors} port mở trên máy bạn`].filter(Boolean).join(', ');
    if (what) setAsk({ title: `Ngắt kết nối tới ${x.name}?`, text: `Sẽ đóng ${what}.${terms ? ` ${CLOSING}` : ''}`, yes: 'Ngắt kết nối', act }); else void act().catch(() => {});
  };
  const edit = (f: Form) => { setForm(f); go('door'); };
  const menu = (x: Item) => {
    const p = hello?.profiles.find(y => y.id === x.profile), w = waits.find(y => y.key === x.key), info = opens.find(o => o.key === x.key)?.src.info;
    return (
      <>
        {w && !w.error && <button onClick={() => stop(w)}>Hủy</button>}
        {p && <><button onClick={() => edit(formOf(p))}>Sửa</button><button onClick={() => setTeam({ title: `Chuyển ${p.name} sang nhóm`, was: p.group, ids: [p.id] })}>Chuyển nhóm</button></>}
        {!p && x.kept && <button onClick={() => edit({ ...BLANK, to: x.name, name: x.name })}>Lưu vào danh sách</button>}
        {!x.kept && info && <button onClick={() => edit(formFrom(info))}>Lưu vào danh sách</button>}
        {x.state === 'open' && <button onClick={() => shut(x)}>{x.key?.startsWith('f:') ? 'Đóng' : 'Ngắt kết nối'}</button>}
        {p && <button className="risky" onClick={() => setAsk({ title: `Bỏ ${p.name} khỏi danh sách?`, text: 'Chỉ xóa mục đã lưu trên máy bạn. Server và lịch sử quét vẫn còn.', yes: 'Bỏ khỏi danh sách', act: async () => { await call('profile_delete', { id: p.id }); await refresh(); } })}>Bỏ khỏi danh sách</button>}
      </>
    );
  };
  const group = (name: string, act: 'open' | 'rename') => {
    const list = known.filter(x => x.group === name);
    if (act === 'rename') return setTeam({ title: `Đổi tên nhóm ${name}`, was: name, ids: list.flatMap(x => (x.profile ? [x.profile] : [])) });
    const at = view;
    list.filter(x => x.state === 'shut').forEach(pick);
    // Opened together, they come in on their own; what was on screen stays there.
    if (at !== 'door') setView(at);
  };
  // Where there is little room the list lies over the page, so it goes away again once it has served.
  const railed = (on: boolean) => { setRail(on); if (!narrow()) remember('rail', on ? '1' : '0'); };
  useEffect(() => onNarrow(slim => setRail(!slim && recall('rail') !== '0')), []);
  const served = <A extends unknown[]>(f: (...a: A) => void) => (...a: A) => { if (narrow()) setRail(false); f(...a); };

  // ---- Ctrl+1 to Ctrl+9 for the servers that are open, in the order of the list
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = e => {
    // In a browser these belong to its own tabs, so there it is Alt.
    if (!(ipc ? e.ctrlKey && !e.altKey : e.altKey && !e.ctrlKey) || e.shiftKey || !/^Digit[1-9]$/.test(e.code) || document.querySelector('dialog')) return;
    const x = grouped(known).flatMap(g => g.list).filter(y => y.state === 'open')[Number(e.code[5]) - 1];
    if (x) { e.preventDefault(); e.stopPropagation(); pick(x); }
  };
  useEffect(() => { const f = (e: KeyboardEvent) => keys.current(e); addEventListener('keydown', f, true); return () => removeEventListener('keydown', f, true); }, []);

  // ---- The map: every server that is open, and the last scan of the others
  const [mapped, setMapped] = useState(false), [busy, setBusy] = useState<Record<string, boolean>>({});
  if (view === 'map' && !mapped) setMapped(true);
  const machines = useMemo(() => opens.map((o): Machine => {
    const s = o.src.now ?? o.src, x = known.find(y => y.key === o.key);
    return { key: o.key, name: x?.name ?? s.snapshot.host.hostname, group: x && !own(x.group) ? x.group : '', at: s.info?.ip ? [s.info.ip] : [], snapshot: s.snapshot, past: s.live ? undefined : s.snapshot.taken_at };
  }), [opens, known]);
  const closed = useMemo(() => {
    const on = new Set(opens.map(o => (o.src.now ?? o.src).info?.target));
    return targets.filter(t => !on.has(t.target)).map(t => { const p = hello?.profiles.find(x => x.target === t.target), h = hello?.hosts.find(x => x.target === t.target); return { target: t.target, name: p?.name ?? h?.name ?? (t.last.hostname || t.target), group: p?.group ?? '' }; });
  }, [opens, targets, hello]);
  const order = (key: string, x: Omit<Order, 'n'>) => setOpens(l => l.map(o => (o.key === key ? { ...o, order: { ...x, n: ++count.current } } : o)));
  const visit = (m: Pick<Machine, 'key'>, to?: string) => {
    if (!m.key.startsWith('t:')) { if (to) order(m.key, { to }); return go(m.key); }
    const target = m.key.slice(2), t = targets.find(x => x.target === target);
    if (t) void call('snapshot', { id: t.last.id }).then(x => place(past(x.entry, x.target, x.snapshot), `past:${target}`, undefined, to), e => setFatal(why(e)));
  };
  /** A server known from an old scan: straight in when it is on the list, otherwise its address is filled in. */
  const dial = (m: Pick<Machine, 'key'>) => {
    const target = m.key.startsWith('t:') ? m.key.slice(2) : opens.find(o => o.key === m.key)?.src.target ?? '', p = hello?.profiles.find(x => x.target === target), h = hello?.hosts.find(x => x.target === target), x = known.find(y => (p ? y.profile === p.id : h ? y.id === `h:${h.name}` : false));
    if (x) return pick(x);
    const [to, jump = ''] = target.split(/ qua (.*)/), user = targets.find(t => t.target === target)?.last.user;
    edit({ ...BLANK, to: user ? `${user}@${to}` : to, jump: jump.split(' qua ').reverse().join(',') });
  };

  // ---- Two of them side by side
  const [paired, setPaired] = useState(false), [wish, setWish] = useState<{ n: number; a?: string; b?: string }>({ n: 0 }), last = useRef<string | null>(null);
  if (view === 'pair' && !paired) setPaired(true);
  { const o = opens.find(x => x.key === view); if (o) last.current = o.id; }
  const compare = (a?: string, b?: string) => { if (a) setWish({ n: ++count.current, a, b }); go('pair'); };
  const stands = useMemo((): Stand[] => {
    const list = known.map((x): Stand => {
      const o = opens.find(y => y.key === x.key), src = o && (o.src.now ?? o.src);
      return { id: x.id, name: x.name, group: own(x.group) ? '' : x.group, state: src || x.state !== 'open' ? x.state : 'shut', key: x.key, src, busy: !!x.key && busy[x.key], error: waits.find(w => w.key === x.key)?.error || undefined, target: src?.target ?? hello?.profiles.find(p => p.id === x.profile)?.target ?? hello?.hosts.find(h => `h:${h.name}` === x.id)?.target ?? undefined };
    }), has = new Set(list.map(x => x.target));
    return [...list, ...closed.filter(c => !has.has(c.target)).map((c): Stand => ({ id: `old:${c.target}`, name: c.name, group: c.group, state: 'shut', target: c.target }))];
  }, [known, opens, waits, busy, hello, closed]);
  /** Opens a server while the comparison stays on screen, unless its address has to be looked at first. */
  const join = (s: Stand) => { const x = known.find(y => y.id === s.id), w = waits.find(y => y.id === s.id && y.error); if (w) connect(w, w.args); else if (x) pick(x); else dial({ key: `t:${s.target}` }); setView(v => (v === 'door' ? v : 'pair')); };

  // Terminals that no page shows any more still run something.
  const other = (hello?.sessions ?? []).filter(s => s.shells > 0 && !opens.some(o => o.key === `s:${s.id}` && o.src.live)), away = other.reduce((n, s) => n + s.shells, 0), where = other.map(s => s.name).join(', ');
  useEffect(() => hold('term-away', away ? `Đang mở ${away} terminal trên ${where}.` : null), [away, where]);

  if (fatal) return <div className="splash"><h1>server-xray</h1><p className="note crit" role="alert">{fatal}</p><div className="btns"><button onClick={() => location.reload()}>Thử lại</button></div></div>;
  if (MODE === 'page' ? !opens.length : !hello) return <div className="splash"><p>{MODE === 'page' ? 'Đang dựng cảnh 3D...' : 'Đang mở...'}</p></div>;
  const many = known.filter(x => x.state === 'open').length > 1;
  const waiting = waits.find(w => w.key === view), side = MODE !== 'page' && rail, change = (key: string, f: (o: Open) => Open) => setOpens(l => l.map(o => (o.key === key ? f(o) : o)));
  return (
    <div className={`desk${side ? '' : ' wide'}${MODE === 'page' ? ' alone' : ''}`}>
      <Questions />
      <Clashing />
      {ask && <Confirm title={ask.title} yes={ask.yes} danger onYes={ask.act} onClose={() => setAsk(null)}><p>{ask.text}</p></Confirm>}
      {team && <Team {...team} teams={teams} onClose={() => setTeam(null)} onYes={async name => { for (const p of (hello?.profiles ?? []).filter(x => team.ids.includes(x.id))) await call('profile_save', { ...p, group: name }); await refresh(); }} />}
      {side && <><Rail all={known} at={view} onPick={served(pick)} onNew={served(() => { setForm(BLANK); go('door'); })} onMap={served(() => go('map'))} onPair={served(() => compare())} onHide={() => railed(false)} menu={menu} onGroup={group} foot={<Traffic many={many} />} /><button className="veil" tabIndex={-1} aria-label="Đóng danh sách server" onClick={() => railed(false)} /></>}
      <div className="views">
        {!side && MODE !== 'page' && <button className="unrail" aria-label="Hiện danh sách server" title="Hiện danh sách server" onClick={() => railed(true)}><Icon is="rail" /></button>}
        {!side && MODE !== 'page' && <Chip many={many} />}
        {opens.map(o => (
          <div key={o.key} className="seat" hidden={view !== o.key}>
            <App key={o.n} own={o.key} active={view === o.key} first={o.src} order={o.order} onPair={MODE === 'page' ? undefined : () => compare(o.id)} onBusy={on => setBusy(b => (!!b[o.key] === on ? b : { ...b, [o.key]: on }))}
              onChange={src => change(o.key, x => ({ ...x, src }))} onInfo={info => change(o.key, x => ({ ...x, src: { ...x.src, info } }))}
              onOpen={src => { change(o.key, x => ({ ...x, src, order: undefined, n: ++count.current })); if (MODE !== 'page') void refresh().catch(() => {}); }} />
          </div>
        ))}
        {mapped && <div className="seat" hidden={view !== 'map'}>
          <MapView active={view === 'map'} live={machines} targets={targets} shut={closed} scanning={opens.filter(o => busy[o.key]).length} onRescan={() => opens.filter(o => o.src.live && !busy[o.key]).forEach(o => order(o.key, { scan: true }))}
            onOpen={visit} onConnect={dial} onAdd={ip => edit({ ...BLANK, to: ip })} onPair={(a, b) => { const of = (m?: Machine) => m && stands.find(s => (m.key.startsWith('t:') ? s.target === m.key.slice(2) : s.key === m.key))?.id; compare(of(a), of(b)); }} />
        </div>}
        {paired && <div className="seat" hidden={view !== 'pair'}>
          <PairView active={view === 'pair'} stands={stands} targets={targets} last={last.current} wish={wish} onConnect={join} onOpen={(s, to) => visit({ key: s.src && s.key ? s.key : `t:${s.target}` }, to)} onScan={l => l.forEach(s => { if (s.key && !s.busy) order(s.key, { scan: true }); })} />
        </div>}
        {waiting && <Arriving key={waiting.key} w={waiting} onStop={() => stop(waiting)} onAgain={() => connect(waiting, waiting.args)} onEdit={waiting.id.startsWith('p:') || waiting.id.startsWith('t:') ? () => { const p = hello?.profiles.find(y => `p:${y.id}` === waiting.id); setWaits(l => l.filter(x => x !== waiting)); edit(p ? formOf(p) : { ...BLANK, to: waiting.name }); } : undefined} />}
        {view === 'door' && hello && <Door key={form.id} hello={hello} targets={targets} groups={teams} form={form} setForm={setForm} onSaved={async () => { await refresh(); }}
          onConnect={(who, args) => { setForm(BLANK); connect(who, args); }}
          onFile={async f => place(await openFile(f), `file:${f.name}:${f.lastModified}`)} onSample={async () => place(recorded(await unpack(packed), true), 'sample')}
          onPast={async id => { const x = await call('snapshot', { id }); place(past(x.entry, x.target, x.snapshot), `past:${x.target}`); }} />}
      </div>
    </div>
  );
}
/** The line of the list a connection belongs to. */
const lineOf = (s: Info, hello: Hello | null) => (s.profile ? `p:${s.profile}` : hello?.hosts.some(h => h.name === s.name) ? `h:${s.name}` : `t:${s.name}`);

function Team({ title, was, teams, onYes, onClose }: { title: string; was: string; teams: string[]; onYes: (name: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(was), [error, setError] = useState(''), others = teams.filter(t => t !== was);
  const save = (n: string) => { if (own(n)) return setError('Tên này danh sách đang dùng rồi, chọn tên khác nha.'); void onYes(n.trim()).then(onClose, e => setError(why(e))); };
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); save(name); }}>
        <label>Tên nhóm<input type="text" value={name} autoComplete="off" data-first placeholder="để trống thì không thuộc nhóm nào" onChange={e => setName(e.target.value)} /></label>
        {others.length > 0 && <div className="btns">{others.map(t => <button key={t} type="button" onClick={() => save(t)}>{t}</button>)}</div>}
        {error && <p className="note crit" role="alert">{error}</p>}
        <div className="btns"><button className="main">Lưu</button><button type="button" onClick={onClose}>Thôi</button></div>
      </form>
    </Modal>
  );
}
