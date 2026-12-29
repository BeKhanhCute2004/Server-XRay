import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import packed from '../../samples/session.json.gz?inline';
import { Fail, type Hello, MODE, call, enter, talk, wanted, why } from './api';
import App from './App';
import { Tags } from './bits';
import { ago } from './format';
import { Confirm, Questions } from './Modal';
import { CLOSING, hold, pickKey } from './desktop';
import { type Source, live, openFile, past, recorded, unpack } from './source';
import type { Info, Profile } from './types';

type Form = { id: number; to: string; key: string; jump: string; sudo: boolean; production: boolean; name: string; note: string };
const BLANK: Form = { id: 0, to: '', key: '', jump: '', sudo: false, production: false, name: '', note: '' };
/** The address of a saved server the way people type it. */
export const typedAs = (p: Pick<Profile, 'host' | 'user' | 'port'>) => `${p.user ? `${p.user}@` : ''}${p.host.includes(':') && p.port ? `[${p.host}]` : p.host}${p.port ? `:${p.port}` : ''}`;
type Busy = { name: string; scanning: boolean; off: AbortController };
type Targets = Awaited<ReturnType<typeof call<'targets'>>>;

const clock = () => Date.now() / 1000;
/** What the app is waiting for, and since when. The time somebody needs to answer a question does not count. */
const Waiting = ({ busy, onStop }: { busy: Busy; onStop: () => void }) => {
  const [s, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set(x => (document.querySelector('dialog') ? 0 : x + 1)), 1000); return () => clearInterval(t); }, []);
  return (
    <div className="note info" role="status">
      {busy.scanning ? 'Đang quét' : 'Đang đăng nhập'} {busy.name}{s > 1 && `, ${s} giây`}... <button className="mini" onClick={onStop}>Hủy</button>
      {s > 9 && <p>Server trả lời rất chậm, app vẫn đang chờ. Thường là máy quá tải, hoặc systemd-logind, DNS, LDAP trên đó trục trặc.</p>}
    </div>
  );
};

/** Chooses what to look at: a server over SSH, a past scan, a file, or the sample. */
export default function Start() {
  const [on, setOn] = useState<{ n: number; src: Source } | null>(null), [hello, setHello] = useState<Hello | null>(null), [targets, setTargets] = useState<Targets>([]);
  const [form, setForm] = useState<Form>(BLANK), [more, setMore] = useState(false), [busy, setBusy] = useState<Busy | null>(null), [error, setError] = useState(''), [fatal, setFatal] = useState(''), [gone, setGone] = useState<{ title: string; text: string; yes: string; act: () => Promise<unknown> } | null>(null);
  const open = useRef(new Map<string, Source>()), started = useRef(false);

  // Whatever is opened starts afresh, also when it is another file about the same server.
  const src = on?.src ?? null, show = useCallback((s: Source | null) => setOn(o => s && { n: (o?.n ?? 0) + 1, src: s }), []);
  const refresh = useCallback(async () => {
    const [h, t] = await Promise.all([call('hello', {}), call('targets', {})]);
    setHello(h); setTargets(t);
    return h;
  }, []);
  const enterServer = useCallback((s: Source) => {
    if (s.info) { open.current.set(s.info.id, s); sessionStorage.setItem('xray-session', s.info.id); }
    show(s);
  }, [show]);
  const work = useCallback(async (name: string, job: (off: AbortController, scanning: () => void) => Promise<Source | null>) => {
    const off = new AbortController();
    setError(''); setBusy({ name, scanning: false, off });
    try {
      const s = await job(off, () => setBusy({ name, scanning: true, off }));
      if (s && !off.signal.aborted) enterServer(s);
    } catch (e) {
      if (!off.signal.aborted && !(e instanceof Fail && e.code === 'cancelled')) setError(why(e));
    }
    if (!off.signal.aborted) { setBusy(null); void refresh().catch(() => {}); }
  }, [enterServer, refresh]);
  const connect = useCallback((name: string, args: object) => work(name, async (off, scanning) => {
    const { session, sudo_trouble } = await talk<{ session: Info; sudo_trouble: string | null }>('connect', args, off.signal);
    const drop = () => call('disconnect', { session: session.id });
    if (off.signal.aborted) { void drop(); return null; }
    scanning();
    try {
      const s = live(await call('scan', { session: session.id }));
      if (off.signal.aborted) { void drop(); return null; }
      return sudo_trouble ? { ...s, said: `Chưa dùng được sudo: ${sudo_trouble}` } : s;
    } catch (e) { void drop(); throw e; }
  }), [work]);
  const back = useCallback((i: Info) => {
    const s = open.current.get(i.id);
    // Rights, the gate and open terminals may be other ones by now.
    if (s) return enterServer({ ...s, info: i });
    void work(i.name, async (_, scanning) => { scanning(); return live(await call('scan', { session: i.id })); });
  }, [enterServer, work]);

  useEffect(() => {
    // The ticket works once, and React runs this twice while developing.
    if (started.current) return;
    started.current = true;
    if (MODE === 'page') { unpack(packed).then(x => show(recorded(x, true)), e => setFatal(why(e))); return; }
    enter().then(refresh).then(h => {
      const last = h.sessions.find(s => s.id === sessionStorage.getItem('xray-session'));
      // Loaded again, the page goes back to where it was, also when the app was started for one server.
      if (last) back(last); else if (wanted) { setForm({ ...BLANK, to: wanted }); void connect(wanted, { to: wanted }); }
    }).catch(e => setFatal(why(e)));
  }, [refresh, connect, back, show]);

  const other = (hello?.sessions ?? []).filter(s => s.shells > 0 && s.id !== src?.info?.id), away = other.reduce((n, s) => n + s.shells, 0), where = other.map(s => s.name).join(', ');
  useEffect(() => hold('term-away', away ? `Đang mở ${away} terminal trên ${where}.` : null), [away, where]);

  const typed = form.to.trim(), spec = { key: form.key.trim() || null, jump: form.jump.trim() || null };
  const save = async () => {
    const { id } = await call('profile_save', { id: form.id, to: typed, ...spec, name: form.name, sudo: form.sudo, production: form.production, note: form.note });
    await refresh();
    return id;
  };
  const edit = (p: Profile) => { setForm({ id: p.id, to: typedAs(p), key: p.key ?? '', jump: p.jump ?? '', sudo: p.sudo, production: p.production, name: p.name, note: p.note }); setMore(true); setError(''); };
  const submit = async (then: 'connect' | 'save') => {
    setError('');
    try {
      if (form.id || form.name.trim()) {
        const profile = await save();
        setForm(BLANK); setMore(false);
        if (then === 'connect') void connect(form.name.trim() || typed, { profile });
      } else void connect(typed, { to: typed, ...spec, sudo: form.sudo, production: form.production });
    } catch (e) { setError(why(e)); }
  };
  const words = form.id ? '' : typed.toLowerCase(), has = useCallback((...x: (string | null)[]) => !words || x.some(y => y?.toLowerCase().includes(words)), [words]);
  const profiles = useMemo(() => (hello?.profiles ?? []).filter(p => has(p.name, p.host, p.user, p.note, typedAs(p))), [hello, has]);
  const hosts = useMemo(() => (hello?.hosts ?? []).filter(h => has(h.name, h.host, h.user)), [hello, has]);
  const old = useMemo(() => targets.filter(t => has(t.target, t.last.hostname)), [targets, has]);
  const pick = async (f?: File) => { if (!f) return; try { setError(''); show(await openFile(f)); } catch (e) { setError(why(e)); } };

  if (src) return (
    <>
      <App key={on!.n} first={src} onChange={s => { if (s.info) open.current.set(s.info.id, s); }} onOpen={show}
        onLeave={MODE === 'page' ? undefined : () => { sessionStorage.removeItem('xray-session'); show(null); void refresh().catch(e => setError(why(e))); }} />
      <Questions />
    </>
  );
  if (fatal) return <div className="splash"><h1>server-xray</h1><p className="note crit" role="alert">{fatal}</p><div className="btns"><button onClick={() => location.reload()}>Thử lại</button></div></div>;
  if (!hello) return <div className="splash"><p>{MODE === 'page' ? 'Đang dựng cảnh 3D...' : 'Đang mở...'}</p></div>;
  return (
    <div className="start">
      <Questions />
      {gone && <Confirm title={gone.title} yes={gone.yes} danger onYes={async () => { await gone.act(); await refresh(); }} onClose={() => setGone(null)}><p>{gone.text}</p></Confirm>}
      <div className="door">
        <h1>server-xray</h1>
        <p className="read">Soi một server Linux qua SSH. Không cài gì lên server, mặc định chỉ xem.</p>
        <form onSubmit={e => { e.preventDefault(); if (typed && !busy) void submit('connect'); }}>
          <label htmlFor="to">{form.id ? `Sửa ${form.name}` : 'Server cần soi'}</label>
          <div className="find"><input id="to" type="text" value={form.to} placeholder="user@10.0.0.5 hoặc tên trong ssh config" autoComplete="off" autoCapitalize="off" spellCheck={false} autoFocus onChange={e => setForm({ ...form, to: e.target.value })} /><button className="main" disabled={!typed || !!busy}>Kết nối</button></div>
          <button type="button" className="mini fold" aria-expanded={more} onClick={() => setMore(!more)}>{more ? '▾' : '▸'} Khóa, bastion, sudo, lưu lại</button>
          {more && (
            <div className="fields">
              <label>File khóa riêng<span className="with"><input type="text" value={form.key} placeholder="để trống thì tự tìm như lệnh ssh" autoComplete="off" spellCheck={false} onChange={e => setForm({ ...form, key: e.target.value })} />{pickKey && <button type="button" onClick={() => void pickKey!().then(key => { if (key) setForm(f => ({ ...f, key })); }, e => setError(why(e)))}>Chọn...</button>}</span></label>
              <label>Đi qua bastion<input type="text" value={form.jump} placeholder="user@bastion:22" autoComplete="off" spellCheck={false} onChange={e => setForm({ ...form, jump: e.target.value })} /></label>
              <label className="tick"><input type="checkbox" checked={form.sudo} onChange={e => setForm({ ...form, sudo: e.target.checked })} /><span>Đọc bằng sudo<small>Thấy đủ log, port của ai, file của root</small></span></label>
              <label className="tick"><input type="checkbox" checked={form.production} onChange={e => setForm({ ...form, production: e.target.checked })} /><span>Server production<small>Muốn thao tác phải gõ lại tên server</small></span></label>
              <label>Lưu với tên<input type="text" value={form.name} placeholder={form.id ? typed : 'để trống thì không lưu'} autoComplete="off" onChange={e => setForm({ ...form, name: e.target.value })} /></label>
              <label>Ghi chú<input type="text" value={form.note} autoComplete="off" placeholder="đừng ghi mật khẩu ở đây" onChange={e => setForm({ ...form, note: e.target.value })} /></label>
              {(form.id > 0 || form.name.trim()) && <div className="btns"><button type="button" disabled={!typed} onClick={() => void submit('save')}>Chỉ lưu</button>{form.id > 0 && <button type="button" onClick={() => { setForm(BLANK); setMore(false); }}>Thôi sửa</button>}</div>}
              <p className="hint">Mật khẩu không bao giờ được lưu lại.</p>
            </div>
          )}
        </form>
        {busy && <Waiting key={String(busy.scanning)} busy={busy} onStop={() => { busy.off.abort(); setBusy(null); }} />}
        {error && <p className="note crit" role="alert">{error}</p>}
        <section>
          <h3>Không có server trong tay?</h3>
          <div className="btns">
            <button onClick={() => void unpack(packed).then(x => show(recorded(x, true)), e => setError(why(e)))}>Xem máy mẫu</button>
            <label className="button">Mở file đã lưu<input type="file" accept=".json,.gz,application/json" onChange={e => { void pick(e.target.files?.[0]); e.target.value = ''; }} /></label>
          </div>
        </section>
        <p className="hint">{hello.store ? <>Bản {hello.version}. Lịch sử chỉ nằm trên máy này: <code>{hello.store}</code></> : `Bản ${hello.version}. Lịch sử sẽ mất khi đóng chương trình${hello.store_trouble ? `, vì ${hello.store_trouble}` : ''}.`}</p>
      </div>
      <div className="list">
        {hello.sessions.length > 0 && <section>
          <h2>Đang mở</h2>
          <ul className="hosts">{hello.sessions.map(s => (
            <li key={s.id}><button className="go" disabled={!!busy} onClick={() => back(s)}><b>{open.current.get(s.id)?.snapshot.host.hostname || s.name}</b><Tags production={s.production} root={s.root} /><small>{s.address}{s.shells > 0 && `, đang mở ${s.shells} terminal`}</small></button>
              <button className="mini" onClick={() => {
                const act = async () => { open.current.delete(s.id); await call('disconnect', { session: s.id }); };
                if (s.shells) setGone({ title: `Đóng kết nối tới ${s.name}?`, text: `Đang mở ${s.shells} terminal. ${CLOSING}`, yes: 'Đóng kết nối', act });
                else void act().then(refresh).catch(e => setError(why(e)));
              }}>Đóng</button></li>
          ))}</ul>
        </section>}
        <section>
          <h2>Server đã lưu</h2>
          {profiles.length > 0 ? <ul className="hosts">{profiles.map(p => (
            <li key={p.id}><button className="go" disabled={!!busy} onClick={() => void connect(p.name, { profile: p.id })}><b>{p.name}</b><Tags production={p.production} sudo={p.sudo} /><small>{typedAs(p)}{p.jump && p.jump !== 'none' && `, qua ${p.jump}`}{p.used > 0 && `, ${ago(p.used, clock())}`}{p.note && ` · ${p.note}`}</small></button>
              <button className="mini" onClick={() => edit(p)}>Sửa</button>
              <button className="mini" onClick={() => setGone({ title: `Bỏ ${p.name} khỏi danh sách?`, text: 'Chỉ xóa mục đã lưu trên máy bạn. Server và lịch sử quét vẫn còn.', yes: 'Bỏ khỏi danh sách', act: () => call('profile_delete', { id: p.id }) })}>Xóa</button></li>
          ))}</ul> : <p className="none">{words && hello.profiles.length ? 'Không có server nào khớp.' : 'Chưa lưu server nào. Mở phần "Khóa, bastion, sudo, lưu lại" rồi đặt tên là lưu được.'}</p>}
        </section>
        {hosts.length > 0 && <section>
          <h2>Từ ~/.ssh/config</h2>
          <ul className="hosts">{hosts.slice(0, 60).map(h => (
            <li key={h.name}><button className="go" disabled={!!busy} onClick={() => void connect(h.name, { to: h.name })}><b>{h.name}</b><small>{h.user}@{h.host}{h.port !== 22 && `:${h.port}`}</small></button></li>
          ))}</ul>
          {hosts.length > 60 && <p className="hint">Còn {hosts.length - 60} tên nữa, gõ vào ô bên trái để tìm.</p>}
        </section>}
        {old.length > 0 && <section>
          <h2>Lần quét cũ, xem được khi không có mạng</h2>
          <ul className="hosts">{old.map(t => (
            <li key={t.target}><button className="go" onClick={() => void call('snapshot', { id: t.last.id }).then(x => show(past(x.entry, x.target, x.snapshot)), e => setError(why(e)))}><b>{t.last.hostname || t.target}</b><small>{t.target}, {t.count} lần quét, gần nhất {ago(t.last.taken, clock())}</small></button>
              <button className="mini" onClick={() => setGone({ title: `Xóa mọi lần quét của ${t.last.hostname || t.target}?`, text: `${t.count} lần quét và nhật ký thao tác của server này sẽ bị xóa khỏi máy bạn, không lấy lại được. Server không bị đụng tới.`, yes: 'Xóa', act: () => call('forget', { target: t.target }) })}>Xóa</button></li>
          ))}</ul>
        </section>}
      </div>
    </div>
  );
}
