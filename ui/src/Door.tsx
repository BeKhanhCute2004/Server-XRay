import { useState } from 'react';
import { type Hello, call, why } from './api';
import { pickKey } from './desktop';
import { ago } from './format';
import { Confirm } from './Modal';
import type { Info, Profile } from './types';

export type Form = { id: number; to: string; key: string; jump: string; sudo: boolean; production: boolean; name: string; group: string; note: string };
export const BLANK: Form = { id: 0, to: '', key: '', jump: '', sudo: false, production: false, name: '', group: '', note: '' };
/** The address of a saved server the way people type it. */
export const typedAs = (p: Pick<Profile, 'host' | 'user' | 'port'>) => `${p.user ? `${p.user}@` : ''}${p.host.includes(':') && p.port ? `[${p.host}]` : p.host}${p.port ? `:${p.port}` : ''}`;
export const formOf = (p: Profile): Form => ({ id: p.id, to: typedAs(p), key: p.key ?? '', jump: p.jump ?? '', sudo: p.sudo, production: p.production, name: p.name, group: p.group, note: p.note });
/** A server that is open but was never saved, ready to be. */
export const formFrom = (i: Info): Form => ({ ...BLANK, to: i.address, name: i.name === i.address ? '' : i.name, sudo: i.root && i.user !== 'root', production: i.production });
/** What to call a server before it has said its own name: people also paste a whole ssh command. */
export const called = (typed: string) => typed.split(/\s+/).find(w => /^[^-"'].*@/.test(w)) ?? typed;
export type Targets = Awaited<ReturnType<typeof call<'targets'>>>;

type Props = {
  hello: Hello; targets: Targets; groups: string[]; form: Form; setForm: (f: Form) => void;
  onConnect: (who: { id: string; name: string }, args: object) => void; onSaved: () => Promise<void>;
  onFile: (f: File) => Promise<void>; onSample: () => Promise<void>; onPast: (id: number) => Promise<void>;
};
/** Where a server is named for the first time, or changed later. Files and old scans are opened here too. */
export function Door({ hello, targets, groups, form, setForm, onConnect, onSaved, onFile, onSample, onPast }: Props) {
  const [more, setMore] = useState(() => !!(form.id || form.key || form.jump)), [error, setError] = useState(''), [gone, setGone] = useState<Targets[number] | null>(null), [some, setSome] = useState(8), [clock] = useState(() => Date.now() / 1000);
  const typed = form.to.trim(), spec = { key: form.key.trim() || null, jump: form.jump.trim() || null }, keep = !!(form.id || form.name.trim() || form.group.trim());
  const tryTo = (job: Promise<unknown>) => { setError(''); void job.catch(e => setError(why(e))); };
  const submit = async (then: 'connect' | 'save') => {
    if (!keep) return onConnect({ id: hello.hosts.some(h => h.name === typed) ? `h:${typed}` : `t:${typed}`, name: called(typed) }, { to: typed, ...spec, sudo: form.sudo, production: form.production });
    const { id } = await call('profile_save', { id: form.id, to: typed, ...spec, name: form.name, group: form.group, sudo: form.sudo, production: form.production, note: form.note });
    await onSaved();
    setForm(BLANK); setMore(false);
    if (then === 'connect') onConnect({ id: `p:${id}`, name: form.name.trim() || called(typed) }, { profile: id });
  };
  return (
    <div className="door">
      <div className="inner">
        <h1>{form.id ? `Sửa ${form.name}` : 'Thêm server'}</h1>
        <p className="lead">Soi server Linux và Windows Server qua SSH, không cài gì lên đó, mặc định chỉ xem.</p>
        <form onSubmit={e => { e.preventDefault(); if (typed) tryTo(submit('connect')); }}>
          <label htmlFor="to">Server cần soi</label>
          <div className="find big"><input id="to" type="text" value={form.to} placeholder="user@10.0.0.5 hoặc tên trong ssh config" autoComplete="off" autoCapitalize="off" spellCheck={false} autoFocus onChange={e => setForm({ ...form, to: e.target.value })} /><button className="main" disabled={!typed}>Kết nối</button></div>
          <div className="ticks">
            <label className="tick"><input type="checkbox" checked={form.sudo} onChange={e => setForm({ ...form, sudo: e.target.checked })} /><span>Đọc bằng sudo<small>Thấy đủ log, port của ai, file của root. Windows không cần</small></span></label>
            <label className="tick"><input type="checkbox" checked={form.production} onChange={e => setForm({ ...form, production: e.target.checked })} /><span>Server production<small>Muốn thao tác phải gõ lại tên server</small></span></label>
          </div>
          <button type="button" className="fold" aria-expanded={more} onClick={() => setMore(!more)}>Khóa riêng, bastion</button>
          {more && <div className="fields">
            <label>File khóa riêng<span className="with"><input type="text" value={form.key} placeholder="để trống thì tự tìm như lệnh ssh" autoComplete="off" spellCheck={false} onChange={e => setForm({ ...form, key: e.target.value })} />{pickKey && <button type="button" onClick={() => tryTo(pickKey!().then(key => { if (key) setForm({ ...form, key }); }))}>Chọn...</button>}</span></label>
            <label>Đi qua bastion<input type="text" value={form.jump} placeholder="user@bastion:22" autoComplete="off" spellCheck={false} onChange={e => setForm({ ...form, jump: e.target.value })} /></label>
          </div>}
          <fieldset>
            <legend>Lưu vào danh sách, nếu còn quay lại</legend>
            <div className="fields">
              <label>Lưu với tên<input type="text" value={form.name} placeholder={form.id ? typed : 'để trống thì không lưu'} autoComplete="off" onChange={e => setForm({ ...form, name: e.target.value })} /></label>
              <label>Nhóm<input type="text" value={form.group} list="groups" placeholder="công ty A, kho, lab..." autoComplete="off" onChange={e => setForm({ ...form, group: e.target.value })} /></label>
              <label className="all">Ghi chú<input type="text" value={form.note} autoComplete="off" placeholder="đừng ghi mật khẩu ở đây" onChange={e => setForm({ ...form, note: e.target.value })} /></label>
            </div>
            <datalist id="groups">{groups.map(g => <option key={g} value={g}>{g}</option>)}</datalist>
            {keep && <div className="btns"><button type="button" disabled={!typed} onClick={() => tryTo(submit('save'))}>Chỉ lưu</button>{form.id > 0 && <button type="button" onClick={() => { setForm(BLANK); setMore(false); }}>Thôi sửa</button>}</div>}
          </fieldset>
          {error && <p className="note crit" role="alert">{error}</p>}
          <p className="hint">Mật khẩu không bao giờ được lưu lại.</p>
        </form>

        <section>
          <h2>Không có server trong tay?</h2>
          <div className="btns">
            <button onClick={() => tryTo(onSample())}>Xem máy mẫu</button>
            <label className="button">Mở file đã lưu<input type="file" accept=".json,.gz,application/json" onChange={e => { const f = e.target.files?.[0]; if (f) tryTo(onFile(f)); e.target.value = ''; }} /></label>
          </div>
        </section>
        {targets.length > 0 && <section>
          <h2>Lần quét cũ, xem được khi không có mạng</h2>
          <ul className="hosts">{targets.slice(0, some).map(t => (
            <li key={t.target}><button className="go" onClick={() => tryTo(onPast(t.last.id))}><b>{t.last.hostname || t.target}</b><small>{t.target}, {t.count} lần quét, gần nhất {ago(t.last.taken, clock)}</small></button>
              <button className="mini" onClick={() => setGone(t)}>Xóa</button></li>
          ))}</ul>
          {targets.length > some && <button onClick={() => setSome(some + 40)}>Xem thêm {targets.length - some} server</button>}
        </section>}
        <p className="hint end">{hello.store ? <>Bản {hello.version}. Lịch sử chỉ nằm trên máy này: <code>{hello.store}</code></> : `Bản ${hello.version}. Lịch sử sẽ mất khi đóng chương trình${hello.store_trouble ? `, vì ${hello.store_trouble}` : ''}.`}</p>
      </div>
      {gone && <Confirm title={`Xóa mọi lần quét của ${gone.last.hostname || gone.target}?`} yes="Xóa" danger onYes={async () => { await call('forget', { target: gone.target }); await onSaved(); }} onClose={() => setGone(null)}><p>{gone.count} lần quét và nhật ký thao tác của server này sẽ bị xóa khỏi máy bạn, không lấy lại được. Server không bị đụng tới.</p></Confirm>}
    </div>
  );
}
