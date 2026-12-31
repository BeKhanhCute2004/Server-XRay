import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Fail, call, talk, why } from './api';
import { moment } from './format';
import { CLOSING, hold } from './desktop';
import { Confirm, Modal } from './Modal';
import { Copy } from './Reader';
import { podName, split } from './names';
import type { Act, Action, Done, Info } from './types';

/** What can be done to the server on screen. Null when there is none behind it. */
export type Ops = {
  info: Info;
  /** Goes on once changes are allowed, after asking for it when they are not yet. */
  need: (go: () => void) => void;
  press: (id: string, a: Act) => void;
  shell: (o?: Wish) => void;
  edit: (path: string) => void;
};
export type Wish = { folder?: string; inside?: string };
const Context = createContext<Ops | null>(null);
export const useOps = () => useContext(Context);

/** The command the way it runs, sudo included. */
export const typed = (info: Info, command: string) => `${info.root && !info.windows && info.user !== 'root' ? 'sudo ' : ''}${command}`;
/** Whether sudo could open what is closed now. */
export const rises = (info: Info) => !info.root && !info.windows;
const nameOf = (id: string) => { const a = split(id)[1]; return id.startsWith('ctr:') && a.includes('/') ? podName(a) : a.replace(/\.service$/, ''); };

function Clock() {
  const [s, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set(x => x + 1), 1000); return () => clearInterval(t); }, []);
  return s > 1 ? <> {s} giây</> : null;
}

/** The one question before anything can be changed. */
function Allow({ info, onYes, onClose }: { info: Info; onYes: (i: Info) => void; onClose: () => void }) {
  const [word, setWord] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), wrong = info.production && word.trim() !== info.word;
  const go = async () => {
    setBusy(true); setError('');
    try { onYes((await call('operate', { session: info.id, on: true, name: word.trim() })).session); } catch (e) { setError(why(e)); setBusy(false); }
  };
  return (
    <Modal title={`Cho phép thao tác trên ${info.word}?`} onClose={onClose}>
      <form onSubmit={e => { e.preventDefault(); if (!busy && !wrong) void go(); }}>
        <p>Sau khi bật, bạn mở được terminal, sửa file, khởi động lại hoặc dừng service, container, tiến trình. Mỗi việc vẫn hiện đúng lệnh sẽ chạy và hỏi lại trước khi làm.</p>
        <p className="hint">Mọi thao tác được ghi vào nhật ký trên máy bạn. Để yên 30 phút thì tự về Chỉ xem.</p>
        {info.production && <label>Đây là server production. Gõ <b>{info.word}</b> để bật<input type="text" value={word} autoComplete="off" autoCapitalize="off" spellCheck={false} data-first onChange={e => setWord(e.target.value)} /></label>}
        {error && <p className="note crit" role="alert">{error}</p>}
        <div className="btns"><button className="main" disabled={busy || wrong}>Bật Thao tác</button><button type="button" onClick={onClose} {...(info.production ? {} : { 'data-first': true })}>Cứ Chỉ xem</button></div>
      </form>
    </Modal>
  );
}

/** Shows what will run, runs it, and stays open only when it went wrong. */
function Press({ info, id, a, onInfo, onLocked, onDone, onClose }: { info: Info; id: string; a: Act; onInfo: (i: Info) => void; onLocked: () => void; onDone: (d: Done) => void; onClose: () => void }) {
  const [word, setWord] = useState(''), [busy, setBusy] = useState(false), [got, setGot] = useState<Done | null>(null);
  const name = nameOf(id), type = a.danger > (info.production ? 0 : 1) ? name : null, wrong = type !== null && word.trim() !== type;
  const go = async () => {
    setBusy(true); setGot(null);
    try {
      const d = await call('act', { session: info.id, id, verb: a.verb, command: a.command, guard: a.guard });
      onDone(d);
      if (d.ok) return onClose();
      setGot(d);
    } catch (e) {
      if (e instanceof Fail && e.code === 'read_only') return onLocked();
      setGot({ ok: false, denied: false, said: '', text: why(e) });
    }
    setBusy(false);
  };
  const running = busy ? `Lệnh ${typed(info, a.command)} đang chạy trên ${info.word}.` : null;
  useEffect(() => { hold('act', running); return () => hold('act', null); }, [running]);
  const raise = async () => {
    try { onInfo((await talk<{ session: Info }>('elevate', { session: info.id })).session); setGot(null); } catch (e) { setGot({ ok: false, denied: true, said: '', text: why(e) }); }
  };
  return (
    <Modal title={`${a.label}: ${name}`} onClose={() => { if (!busy) onClose(); }}>
      <form onSubmit={e => { e.preventDefault(); if (!busy && !wrong) void go(); }}>
        <p>Lệnh sẽ chạy trên <b>{info.word}</b>{info.production && <em className="tag prod">production</em>}</p>
        <p className="finger"><code>{typed(info, a.command)}</code><Copy text={typed(info, a.command)} /></p>
        {a.check && <p className="hint">Chạy <code>{a.check}</code> trước. Nếu cấu hình sai thì dừng lại ở đó, không đụng tới {name}.</p>}
        {a.warn && <p className={`note ${a.danger > 1 ? 'crit' : 'warn'}`}>{a.warn}</p>}
        {type && !got && <label>Gõ <b>{type}</b> để xác nhận<input type="text" value={word} autoComplete="off" autoCapitalize="off" spellCheck={false} data-first onChange={e => setWord(e.target.value)} /></label>}
        {got && <><p className="note crit" role="alert">{got.text}</p>{got.said && <pre className="said">{got.said}</pre>}</>}
        <div className="btns">
          {got?.denied && rises(info) && <button type="button" className="main" onClick={() => void raise()}>Dùng sudo</button>}
          <button className={a.danger ? 'danger' : 'main'} disabled={busy || wrong}>{busy ? <>Đang làm<Clock /></> : got ? 'Thử lại' : a.label}</button>
          <button type="button" disabled={busy} onClick={onClose} {...(type ? {} : { 'data-first': true })}>{got ? 'Đóng' : 'Thôi'}</button>
        </div>
      </form>
    </Modal>
  );
}

/** What has been done to this server from here, newest first. */
export function Journal({ target, name, onClose }: { target: string; name: string; onClose: () => void }) {
  const [list, set] = useState<Action[] | null>(null), [error, setError] = useState('');
  useEffect(() => { call('journal', { target }).then(set, e => setError(why(e))); }, [target]);
  const text = (list ?? []).toReversed().map(a => `${moment(a.at)}  ${a.user}  ${a.ok ? '' : '[không thành] '}${a.what}${a.command ? `: ${a.command}` : ''}${a.result ? `\n    ${a.result.split('\n').join('\n    ')}` : ''}`).join('\n');
  return (
    <Modal title={`Nhật ký thao tác trên ${name}`} wide onClose={onClose}>
      {error && <p className="note crit" role="alert">{error}</p>}
      {list?.length === 0 && <p>Chưa có thao tác nào từ máy này.</p>}
      {list && list.length > 0 && <ol className="journal">{list.map(a => (
        <li key={a.id} className={a.ok ? '' : 'crit'}>
          <time>{moment(a.at)}</time>
          <div><b>{a.what}</b>{!a.ok && <em className="tag prod">không thành</em>}{a.command && <code>{a.command}</code>}{a.result && <pre className="said">{a.result}</pre>}</div>
        </li>
      ))}</ol>}
      <p className="hint">Nhật ký chỉ nằm trên máy bạn. Chữ gõ trong terminal không được ghi lại; nội dung file cũng vậy, trừ dòng mà lệnh kiểm tra báo sai.</p>
      <div className="btns">{list && list.length > 0 && <Copy text={text} label="Chép cho báo cáo" />}<button data-first onClick={onClose}>Đóng</button></div>
    </Modal>
  );
}

type Props = { info: Info; onInfo: (i: Info) => void; onDone: (text: string) => void; shell: (o?: Wish) => void; edit: (path: string) => void; children: (ops: Ops) => ReactNode };
/** Lets everything below it change the server, one question at a time. */
export function Operator({ info, onInfo, onDone, shell, edit, children }: Props) {
  const [ask, setAsk] = useState<{ go: () => void } | null>(null), [act, setAct] = useState<{ id: string; a: Act } | null>(null);
  const now = useRef({ info, shell, edit });
  now.current = { info, shell, edit };
  const need = useCallback((go: () => void) => { if (now.current.info.operate) go(); else setAsk({ go }); }, []);
  const ops = useMemo((): Ops => ({ info, need, press: (id, a) => need(() => setAct({ id, a })), shell: o => need(() => now.current.shell(o)), edit: path => need(() => now.current.edit(path)) }), [info, need]);
  return (
    <Context.Provider value={ops}>
      {children(ops)}
      {ask && <Allow info={info} onClose={() => setAsk(null)} onYes={i => { onInfo(i); setAsk(null); ask.go(); }} />}
      {act && !ask && <Press info={info} id={act.id} a={act.a} onInfo={onInfo} onClose={() => setAct(null)} onLocked={() => { onInfo({ ...info, operate: false }); setAsk({ go: () => {} }); }} onDone={d => onDone(d.ok ? d.text : '')} />}
    </Context.Provider>
  );
}

/** What closing terminals costs, said the same way everywhere. */

/** Which of the two ways this server is open in. Every server opens in the first. */
export function Mode({ ops, onInfo, terms }: { ops: Ops; onInfo: (i: Info) => void; terms: number }) {
  const { info } = ops, [ask, setAsk] = useState(false), off = async () => onInfo((await call('operate', { session: info.id, on: false })).session);
  return (
    <div className="switch mode" role="group" aria-label="Chế độ">
      <button aria-pressed={!info.operate} onClick={() => { if (terms) setAsk(true); else if (info.operate) void off().catch(() => {}); }}>Chỉ xem</button>
      <button aria-pressed={info.operate} onClick={() => ops.need(() => {})}>Thao tác</button>
      {ask && <Confirm title="Về Chỉ xem và đóng hết terminal?" yes="Đóng terminal, về Chỉ xem" danger onYes={off} onClose={() => setAsk(false)}><p>Đang mở {terms} terminal. {CLOSING}</p></Confirm>}
    </div>
  );
}
