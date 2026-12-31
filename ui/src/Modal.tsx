import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { setAsker, why } from './api';
import { leave, losses, onClosing } from './desktop';
import { Copy } from './Reader';
import type { Question } from './types';

/** A question or a form on top of everything. Escape closes it. */
export function Modal({ title, onClose, children, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDialogElement>(null), name = useId();
  useEffect(() => {
    const d = box.current!, back = document.activeElement as HTMLElement | null;
    d.showModal();
    (d.querySelector<HTMLElement>('[data-first]') ?? d.querySelector<HTMLElement>('h2'))?.focus();
    return () => { d.close(); back?.focus?.(); };
  }, []);
  return (
    <dialog ref={box} className={wide ? 'wide' : undefined} aria-labelledby={name} onCancel={e => { e.preventDefault(); onClose(); }} onKeyDown={e => e.stopPropagation()}>
      <h2 id={name} tabIndex={-1}>{title}</h2>
      {children}
    </dialog>
  );
}

/** Asks before something that cannot be taken back. `word` has to be typed when it matters more. */
export function Confirm({ title, children, yes, danger, word, onYes, onClose }: { title: string; children?: ReactNode; yes: string; danger?: boolean; word?: string; onYes: () => unknown; onClose: () => void }) {
  const [typed, type] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const go = async () => {
    setBusy(true); setError('');
    try { await onYes(); onClose(); } catch (e) { setError(why(e)); setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); if (!busy && (!word || typed.trim() === word)) void go(); }}>
        {children}
        {word && <label>Gõ <b>{word}</b> để xác nhận<input type="text" value={typed} autoComplete="off" spellCheck={false} data-first onChange={e => type(e.target.value)} /></label>}
        {error && <p className="note crit" role="alert">{error}</p>}
        <div className="btns"><button className={danger ? 'danger' : 'main'} disabled={busy || (!!word && typed.trim() !== word)}>{busy ? 'Đang làm...' : yes}</button><button type="button" onClick={onClose} {...(word ? {} : { 'data-first': true })}>Thôi</button></div>
      </form>
    </Modal>
  );
}

/** One line of a login form. */
function Secret({ label, first, echo, value, set }: { label: string; first: boolean; echo?: boolean; value: string; set: (v: string) => void }) {
  const [caps, setCaps] = useState(false);
  return (
    <label>{label}
      <input type={echo ? 'text' : 'password'} value={value} autoComplete="off" autoCapitalize="off" spellCheck={false} {...(first ? { 'data-first': true } : {})}
        onChange={e => set(e.target.value)} onKeyUp={e => setCaps(e.getModifierState('CapsLock'))} />
      {caps && <small className="warned">Caps Lock đang bật</small>}
    </label>
  );
}

function Ask({ q, end }: { q: Question; end: (a: string[] | null) => void }) {
  const many = q.kind === 'prompts' ? q.prompts : [], [v, set] = useState<string[]>(() => (q.kind === 'prompts' ? many.map(() => '') : ['']));
  const put = (i: number) => (x: string) => set(o => o.map((y, j) => (j === i ? x : y)));
  if (q.kind === 'host_key') return (
    <Modal title={`Lần đầu nối tới ${q.host}`} onClose={() => end(null)}>
      <p>Máy này chưa có trong danh sách server bạn đã tin. So vân tay dưới đây với vân tay của server rồi hãy đi tiếp.</p>
      <p className="finger"><code>{q.fingerprint}</code><Copy text={q.fingerprint} /></p>
      <p className="hint">Khóa {q.algorithm}, port {q.port}. Muốn xem ngay trên server thì gõ <code>ssh-keygen -lf</code> với file <code>/etc/ssh/ssh_host_*_key.pub</code>, trên Windows là <code>C:\ProgramData\ssh\ssh_host_*_key.pub</code>.</p>
      <div className="btns"><button className="main" onClick={() => end(['save'])}>Đúng máy này, nhớ lại</button><button onClick={() => end(['once'])}>Chỉ tin lần này</button><button onClick={() => end(null)}>Hủy</button></div>
    </Modal>
  );
  if (q.kind === 'old_crypto') return (
    <Modal title="Server chỉ nói được thuật toán cũ" onClose={() => end(null)}>
      <p>{q.host} chỉ hỗ trợ {q.what}. Những thuật toán này không còn an toàn trước người nghe lén đủ mạnh. Chỉ nên đi tiếp khi server nằm trong mạng nội bộ hoặc VPN.</p>
      <div className="btns"><button className="main" onClick={() => end(['yes'])}>Vẫn nối lần này</button><button data-first onClick={() => end(null)}>Hủy</button></div>
    </Modal>
  );
  const text = {
    passphrase: { title: 'Khóa SSH này có mật khẩu', label: q.kind === 'passphrase' ? `Mật khẩu của ${q.path}` : '', yes: 'Mở khóa', no: 'Bỏ qua khóa này' },
    password: { title: `Đăng nhập ${q.host}`, label: 'user' in q ? `Mật khẩu của ${q.user}` : '', yes: 'Đăng nhập', no: 'Hủy' },
    sudo: { title: `Dùng sudo trên ${q.host}`, label: 'user' in q ? `Mật khẩu sudo của ${q.user}` : '', yes: 'Dùng sudo', no: 'Thôi, xem bằng quyền thường' },
    prompts: { title: (q.kind === 'prompts' && q.title) || `${q.host} hỏi thêm`, label: '', yes: 'Trả lời', no: 'Hủy' },
  }[q.kind];
  // An empty answer goes on without this key or without sudo; the other questions end the login.
  const skip = () => end(q.kind === 'passphrase' || q.kind === 'sudo' ? [''] : null);
  return (
    <Modal title={text.title} onClose={skip}>
      <form onSubmit={e => { e.preventDefault(); end(v); }}>
        {q.again && <p className="note crit" role="alert">Chưa đúng, bạn thử lại nha.</p>}
        {q.kind === 'prompts' && q.text && <p className="pre">{q.text}</p>}
        {q.kind === 'prompts' ? many.map((p, i) => <Secret key={i} first={!i} label={p.text.replace(/:\s*$/, '')} echo={p.echo} value={v[i]} set={put(i)} />) : <Secret first label={text.label} value={v[0]} set={put(0)} />}
        <p className="hint">{q.kind === 'sudo' ? 'Chỉ giữ trong RAM tới khi đóng kết nối. Server sẽ ghi lại lần dùng sudo này trong log của nó.' : 'Chỉ giữ trong RAM tới khi đóng chương trình, không ghi ra ổ đĩa.'}</p>
        <div className="btns"><button className="main">{text.yes}</button><button type="button" onClick={skip}>{text.no}</button></div>
      </form>
    </Modal>
  );
}

/** Every question from outside of the page lands here: those of the engine one at a time, and that of the window before it closes. */
export function Questions() {
  const [closing, setClosing] = useState(false);
  useEffect(() => onClosing(() => setClosing(true)), []);
  const [list, set] = useState<{ n: number; q: Question; done: (a: string[] | null) => void }[]>([]), count = useRef(0);
  useEffect(() => {
    // Leaving the screen is an answer too: whoever asked must not wait forever.
    const open = new Set<() => void>();
    setAsker(q => new Promise(ok => {
      const done = (a: string[] | null) => { open.delete(quit); ok(a); }, quit = () => done(null);
      open.add(quit); set(l => [...l, { n: ++count.current, q, done }]);
    }));
    return () => { setAsker(null); open.forEach(quit => quit()); };
  }, []);
  const now = list[0];
  if (closing) return <Confirm title="Đóng server-xray?" yes="Vẫn đóng" danger onYes={() => leave(true)} onClose={() => { setClosing(false); void leave(false); }}><p>{losses()}</p></Confirm>;
  return now ? <Ask key={now.n} q={now.q} end={a => { set(l => l.slice(1)); now.done(a); }} /> : null;
}
