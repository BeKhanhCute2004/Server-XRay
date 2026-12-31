import { type FormEvent, useState } from 'react';
import { call, why } from './api';
import { type Clash, type How, type Line, clear, open, reads, shut, tidy, under, useCarry } from './carry';
import { bytes, moment, sameClock, span } from './format';
import { Icon } from './icons';
import { Modal } from './Modal';
import { last, written } from './names';
import { Copy } from './Reader';
import type { Gate, Info, Snapshot } from './types';

const folder = (path: string) => written(path.replace(/\/[^/]*$/, '') || '/');

/** One file, or several that went the same way and are done. */
function Item({ m, more = [], where }: { m: Line; more?: Line[]; where: boolean }) {
  const [error, setError] = useState(''), all = [m, ...more], total = all.reduce((n, x) => n + x.done, 0), run = m.step === 'runs', left = m.size !== null && m.rate ? (m.size - m.done) / m.rate : 0;
  const name = more.length ? `${all.length} file` : m.file ?? last(m.path), pct = m.size ? Math.min(100, Math.floor((m.done / m.size) * 100)) : null;
  const place = where ? m.server : '';
  const text = m.step === 'waits' ? [place, 'đang chờ tới lượt'] : run ? [place, pct === null ? bytes(m.done) : `${pct}% của ${bytes(m.size!)}`, m.rate ? `${bytes(m.rate)} mỗi giây` : '', left > 2 ? `còn ${span(left)}` : '']
    : m.step === 'done' ? [place, bytes(total), m.down ? 'đã nằm trong Downloads' : `đã lên ${folder(m.path)}`] : [place, m.text];
  return (
    <li className={m.step}>
      <Icon is={m.down ? 'pull' : 'push'} />
      <div>
        <b title={more.length ? all.map(x => last(x.path)).join('\n') : `${m.server}: ${written(m.path)}`}>{name}</b>
        {run && <span className="bar">{pct === null ? <i className="any" /> : <i style={{ width: `${pct}%` }} />}</span>}
        <small>{text.filter(Boolean).join(', ')}</small>
        {m.step === 'done' && !more.length && m.down && m.text && <small className="warn">{m.text}</small>}
        {error && <small className="crit" role="alert">{error}</small>}
        {(m.again || (m.step === 'done' && m.down)) && <p>{m.again && <button className="link" onClick={m.again}>Thử lại</button>}{m.step === 'done' && m.down && <button className="link" onClick={() => void call('move_show', { id: m.id }).catch(e => setError(why(e)))}>Mở thư mục</button>}</p>}
      </div>
      <button aria-label={under(m) ? `Dừng ${name}` : `Bỏ ${name} khỏi danh sách`} title={under(m) ? 'Dừng' : 'Bỏ khỏi danh sách'} onClick={() => all.forEach(clear)}><Icon is="close" /></button>
    </li>
  );
}

/** A port of a server that is open on this computer, and what can be done with it. */
export function Way({ g, where }: { g: Gate; where?: boolean }) {
  const [error, setError] = useState(''), at = `127.0.0.1:${g.local}`, how = reads(g.port), home = g.host === '127.0.0.1' || g.host === '::1' || g.host === 'localhost', far = g.host.includes(':') ? `[${g.host}]` : g.host;
  return (
    <li className="way">
      <Icon is="gate" />
      <div>
        <b>{at}</b>
        <small>{home ? `là port ${g.port}${where ? ` của ${g.server}` : ''}` : `là ${far}:${g.port}${where ? `, đi qua ${g.server}` : ''}`}{g.used > 0 && `, ${g.used} lượt nối`}</small>
        {(error || g.trouble) && <small className="crit" role="alert">{error || g.trouble}</small>}
        <p>{how && <button className="link" onClick={() => { setError(''); void call('door_show', { id: g.id, with: how }).catch(e => setError(why(e))); }}>{how === 'rdp' ? 'Mở Remote Desktop' : 'Mở web'}</button>}<Copy text={how === 'http' || how === 'https' ? `${how}://${at}` : at} label="Chép địa chỉ" /></p>
      </div>
      <button aria-label={`Đóng port ${g.local}`} title="Đóng port này" onClick={() => shut(g.id)}><Icon is="close" /></button>
    </li>
  );
}

const RANK = { runs: 0, waits: 1, failed: 2, stopped: 2, done: 3 };
/** Everything between this computer and the servers, at the foot of their list for as long as there is something. `many`: which server has to be said. */
export function Traffic({ many }: { many: boolean }) {
  const { lines, gates } = useCarry();
  if (!lines.length && !gates.length) return null;
  const sorted = lines.map((m, i) => ({ m, i })).sort((a, b) => RANK[a.m.step] - RANK[b.m.step] || (a.m.step === 'done' ? b.i - a.i : a.i - b.i)).map(x => x.m);
  // Ten files that went up to one folder are one piece of news.
  const rows: Line[][] = [];
  for (const m of sorted) { const same = m.step === 'done' && !m.down ? rows.find(([x]) => x.step === 'done' && !x.down && x.session === m.session && folder(x.path) === folder(m.path)) : undefined; if (same) same.push(m); else rows.push([m]); }
  const over = lines.filter(m => !under(m)).length;
  return (
    <div className="traffic">
      {gates.length > 0 && <section aria-label="Port đang mở trên máy bạn"><h3>Port mở trên máy bạn</h3><ul>{gates.map(g => <Way key={g.id} g={g} where />)}</ul></section>}
      {lines.length > 0 && <section aria-label="Truyền file"><h3>Truyền file{over > 1 && <button className="link" onClick={tidy}>Dọn</button>}</h3><ul>{rows.map(([m, ...more]) => <Item key={m.id} m={m} more={more} where={many} />)}</ul></section>}
    </div>
  );
}

/** The same in one line, for while the list of servers is put away. A press shows the rest. */
export function Chip({ many }: { many: boolean }) {
  const { lines, gates } = useCarry(), [on, set] = useState(false);
  if (!lines.length && !gates.length) return null;
  const busy = lines.filter(under), bad = lines.filter(m => m.step === 'failed').length, done = lines.filter(m => m.step === 'done').length, size = busy.reduce((n, m) => n + (m.size ?? 0), 0);
  const pct = size && busy.every(m => m.size !== null) ? ` ${Math.floor((busy.reduce((n, m) => n + m.done, 0) / size) * 100)}%` : '';
  const text = [busy.length && `đang truyền ${busy.length} file${pct}`, bad && `${bad} file không truyền được`, !busy.length && !bad && done && `đã truyền xong ${done} file`, gates.length && `${gates.length} port mở trên máy bạn`].filter(Boolean).join(', ') || 'truyền file đã dừng';
  return (
    <div className="afloat">
      {on && <Traffic many={many} />}
      <button className={bad ? 'risky' : undefined} aria-expanded={on} onClick={() => set(!on)}>{text[0].toUpperCase() + text.slice(1)}<Icon is="down" /></button>
    </div>
  );
}

/** The ports that can be had from here: the one on screen, or those this server calls on another machine. */
export function doorsOf(id: string, s: Snapshot): { host: string; port: number }[] {
  const port = /^port:tcp:(.*):(\d+)$/.exec(id), peer = /^peer:(.+)$/.exec(id);
  if (port) return [{ host: port[1] === 'public' || port[1] === 'local' ? '127.0.0.1' : port[1], port: Number(port[2]) }];
  return peer ? [...new Set((s.talks ?? []).filter(t => t.out && t.ip === peer[1] && !t.stuck).map(t => t.port))].slice(0, 4).map(p => ({ host: peer[1], port: p })) : [];
}
/** Brings such ports to this computer. */
export function Doors({ list, info }: { list: { host: string; port: number }[]; info: Info }) {
  const { gates } = useCarry(), [busy, setBusy] = useState(0), [error, setError] = useState('');
  const mine = (x: { host: string; port: number }) => gates.find(g => g.session === info.id && g.port === x.port && (g.host === x.host || (x.host === '127.0.0.1' && g.host === '::1')));
  const go = async (x: { host: string; port: number }) => { setBusy(x.port); setError(''); try { await open({ session: info.id }, x.host, x.port); } catch (e) { setError(why(e)); } setBusy(0); };
  const closed = list.filter(x => !mine(x)), opened = list.flatMap(x => mine(x) ?? []);
  return (
    <>
      {closed.length > 0 && <div className="btns">{closed.map(x => <button key={x.port} disabled={!!busy} title={`Đi trong đường SSH, chỉ máy bạn vào được: ${x.host}:${x.port}`} onClick={() => void go(x)}>{busy === x.port ? 'Đang mở...' : list.length > 1 ? `Mở port ${x.port} trên máy bạn` : 'Mở port này trên máy bạn'}</button>)}</div>}
      {error && <p className="note crit" role="alert">{error}</p>}
      {opened.length > 0 && <ul className="traffic ways-in">{opened.map(g => <Way key={g.id} g={g} />)}</ul>}
    </>
  );
}

/** Any port this server can reach, also one that nothing was seen talking to. */
export function DoorForm({ info, onClose, onDone }: { info: Info; onClose: () => void; onDone: (text: string) => void }) {
  const [host, setHost] = useState('127.0.0.1'), [port, setPort] = useState(''), [local, setLocal] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const num = (t: string) => (/^\d{1,5}$/.test(t.trim()) && Number(t) > 0 && Number(t) < 65536 ? Number(t) : null), bad = !host.trim() || !num(port) || (!!local.trim() && !num(local));
  const go = async (e: FormEvent) => {
    e.preventDefault();
    if (bad || busy) return;
    setBusy(true); setError('');
    try { const g = await open({ session: info.id }, host.trim(), num(port)!, num(local) ?? undefined); onDone(`Đã mở ở 127.0.0.1:${g.local} trên máy bạn.`); onClose(); } catch (x) { setError(why(x)); setBusy(false); }
  };
  const box = (value: string, set: (v: string) => void, more: object) => <input type="text" value={value} autoComplete="off" autoCapitalize="off" spellCheck={false} onChange={e => set(e.target.value)} {...more} />;
  return (
    <Modal title={`Mở một port đi qua ${info.name}`} onClose={onClose}>
      <form onSubmit={e => void go(e)}>
        <p>Chương trình trên máy bạn nối vào 127.0.0.1, còn đường đi thật là từ {info.name} tới địa chỉ dưới đây. Chỉ máy bạn vào được, đóng app là hết.</p>
        <label>Địa chỉ, nhìn từ {info.name}{box(host, setHost, { placeholder: '127.0.0.1 là chính server này' })}</label>
        <div className="fields">
          <label>Port{box(port, setPort, { inputMode: 'numeric', placeholder: '5432', 'data-first': true })}</label>
          <label>Port trên máy bạn{box(local, setLocal, { inputMode: 'numeric', placeholder: 'để trống thì app tự chọn' })}</label>
        </div>
        {error && <p className="note crit" role="alert">{error}</p>}
        <div className="btns"><button className="main" disabled={busy || bad}>{busy ? 'Đang mở...' : 'Mở port'}</button><button type="button" onClick={onClose}>Thôi</button></div>
      </form>
    </Modal>
  );
}

/** What to do about a name that is taken. Nothing has been touched on the server until this is answered. */
export function Clashing() {
  const { clash } = useCarry();
  return clash && <Same key={`${clash.dir}/${clash.name}/${clash.more}`} c={clash} />;
}
const Stat = ({ title, s, newer }: { title: string; s: Clash['mine']; newer: boolean }) => <div><dt>{title}</dt><dd>{bytes(s.size)}, sửa {moment(s.when)} {newer && <small>mới hơn</small>}</dd></div>;
function Same({ c }: { c: Clash }) {
  const [all, setAll] = useState(false), go = (how: How) => () => c.answer(how, all), newer = c.mine.when - c.there.when;
  return (
    <Modal title={`${c.name} đã có trên ${c.server}`} onClose={go('skip')}>
      <p>Trong {written(c.dir)} đang có một file cùng tên. Ghi đè thì bản cũ mất hẳn, còn quyền và chủ của file giữ như cũ.</p>
      <dl><Stat title="Trên server" s={c.there} newer={newer < -60} /><Stat title="Của bạn" s={c.mine} newer={newer > 60} /></dl>
      {!sameClock() && <p className="hint">Giờ ở đây theo múi giờ của server.</p>}
      {c.more > 0 && <label className="tick"><input type="checkbox" checked={all} onChange={e => setAll(e.target.checked)} /><span>Làm vậy với {c.more} file còn lại, nếu cũng trùng tên</span></label>}
      <div className="btns"><button className="danger" onClick={go('over')}>Ghi đè</button><button onClick={go('both')}>Giữ cả hai</button><button data-first onClick={go('skip')}>Bỏ qua</button></div>
    </Modal>
  );
}
