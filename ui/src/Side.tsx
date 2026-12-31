import { useEffect, useMemo, useRef, useState } from 'react';
import { send, take, under, useCarry } from './carry';
import { type Case, type Clue, caseName, judge, stepsOf } from './cases';
import { ago, moment, span } from './format';
import { Copy } from './Reader';
import { PLACE, above, clean, folderOf, inside, isShare, dead, last, nameOf, needle, placeOf, split, windows } from './names';
import { useOps } from './ops';
import { Absent, rights, type Source } from './source';
import { Doors, doorsOf } from './Traffic';
import type { Detail, Snapshot, XNode } from './types';
import { lack } from './words';

export type Go = (id: string, part?: string) => void;
const KIND: Record<XNode['kind'], string> = { port: 'Port', peer: 'Máy kết nối', service: 'Service', container: 'Container', process: 'Tiến trình', volume: 'Volume', mount: 'Phân vùng' };
const LINK: Record<string, [string, string]> = {
  listens: ['do', 'mở'], calls: ['gọi tới', 'được gọi bởi'], connects: ['kết nối tới', 'nhận kết nối từ'], uses: ['dùng', 'được dùng bởi'], stored_on: ['nằm trên', 'chứa'],
};
export const kindName = (n: XNode) => (isShare(n) ? 'Ổ mạng' : KIND[n.kind]);

/** "/var/log/nginx" with every folder of it as its own link. */
export function Path({ id, s, go, can }: { id: string; s: Snapshot; go: Go; can: (id: string) => boolean }) {
  const [, path] = split(id), box = inside(path, s), top = box?.top ?? '', bits = path.slice(top.length).split('/').filter(Boolean), win = windows(s);
  // "C:\" is the first part of a path there, as "/" is on Linux.
  const root = win ? `${bits.shift()}/` : `${top}/`;
  const crumbs = [{ t: box ? `${box.box.label}:/` : win ? root.replace('/', '\\') : '/', id: `dir:${win ? root : top || '/'}` }, ...bits.map((t, i) => ({ t: clean(t), id: `dir:${root}${bits.slice(0, i + 1).join('/')}` }))];
  return (
    <p className="path">{crumbs.map((c, i) => (
      <span key={c.id}>{i > 1 && (win ? '\\' : '/')}{i < crumbs.length - 1 && can(c.id) ? <button onClick={() => go(c.id)}>{c.t}</button> : c.t}</span>
    ))}</p>
  );
}

/** What the scan knows about who uses whom. */
function Related({ id, s, go }: { id: string; s: Snapshot; go: Go }) {
  const by = useMemo(() => new Map(s.nodes.map(n => [n.id, n])), [s]);
  const mine = [id, ...s.nodes.filter(n => placeOf(n.id, s) === id).map(n => n.id)], links = s.edges.filter(e => mine.includes(e.from) || mine.includes(e.to));
  if (!links.length) return null;
  return (
    <>
      <h3>Liên quan</h3>
      <ul className="rows">{links.slice(0, 30).map(e => {
        const out = mine.includes(e.from), to = out ? e.to : e.from, n = by.get(to);
        return <li key={e.from + e.to + e.kind}><button onClick={() => go(to)}><span><em>{LINK[e.kind]?.[out ? 0 : 1] ?? e.kind}</em> {n?.label}{e.kind === 'listens' && out ? ' mở' : ''}</span><small>{e.count ? `${e.count} kết nối` : n && KIND[n.kind]}</small></button></li>;
      })}</ul>
    </>
  );
}

/** What can be done here. Looking around never needs any of it. */
function Doing({ d }: { d: Detail }) {
  const ops = useOps(), files = useRef<HTMLInputElement>(null), [kind, arg] = split(d.id), text = d.parts.find(p => p.id === 'body')?.text;
  if (!ops || !d.found) return null;
  const edit = kind === 'file' && !!text && !/^(hex|log)$/.test(text.lang) && text.pages <= 16 && !/\.(gz|xz|bz2|zst)$/.test(arg);
  const folder = folderOf(d, ops.info.windows), into = kind !== 'file' && folder, enter = kind === 'ctr' && d.facts.some(f => f.label === 'Tiến trình chính');
  if (!d.acts?.length && !edit && !folder && !enter) return null;
  return (
    <>
      <h3>Thao tác</h3>
      <div className="btns">
        {edit && <button onClick={() => ops.edit(arg)}>Sửa file</button>}
        {d.acts?.map(a => <button key={a.verb} className={a.danger ? 'risky' : undefined} title={a.command} onClick={() => ops.press(d.id, a)}>{a.label}</button>)}
        {enter && <button onClick={() => ops.shell({ inside: arg })}>Vào trong container</button>}
        {into && <button title="Hoặc kéo file từ máy bạn thả vào cửa sổ này" onClick={() => ops.need(() => files.current?.click())}>Tải file lên đây</button>}
        {folder && <button onClick={() => ops.shell({ folder })}>Terminal ở đây</button>}
      </div>
      {into && <input ref={files} type="file" multiple hidden aria-label="File để tải lên" onChange={e => { send({ session: ops.info.id, server: ops.info.name, dir: into }, [...e.target.files ?? []]); e.target.value = ''; }} />}
      {!ops.info.operate && <p className="hint">Đang Chỉ xem, bấm một nút thì app hỏi trước đã.</p>}
    </>
  );
}

/** Brings a file, or a whole folder, to this computer. Nothing changes on the server, so nobody is asked first. */
function Take({ d, src }: { d: Detail; src: Source }) {
  const { lines } = useCarry(), [kind, arg] = split(d.id), info = src.info;
  // Nobody means everything there is.
  if (!src.live || !info || !d.found || dead(d) || !(kind === 'file' || (kind === 'dir' && !/^(\/|\/proc|\/sys|\/dev|.:\/)$/.test(arg)))) return null;
  const on = lines.find(m => m.down && m.session === info.id && m.path === arg && under(m));
  return <button disabled={!!on} title={kind === 'dir' ? 'Cả thư mục thành một file nén' : 'Bản gốc, không che mật khẩu bên trong'} onClick={() => void take({ session: info.id, server: info.name }, arg)}>{on ? on.step === 'waits' ? 'Chờ tới lượt tải về' : `Đang tải về${on.size ? ` ${Math.floor((on.done / on.size) * 100)}%` : '...'}` : kind === 'dir' ? 'Tải cả thư mục về' : 'Tải về máy bạn'}</button>;
}

/** The command line of a Java program can fill the whole panel, so only its beginning stands there. */
function Long({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  return text.length <= 220 ? <>{text}</> : <>{all ? text : `${text.slice(0, 150).trimEnd()}…`} <button onClick={() => setAll(!all)}>{all ? 'thu gọn' : 'hiện đủ'}</button></>;
}

/** The panel beside a place: what is wrong, what it is, and where it leads. */
export function PlaceSide({ d, src, go, can, again, follow, onShow }: { d: Detail; src: Source; go: Go; can: (id: string) => boolean; again?: () => void; follow?: boolean; onShow?: () => void }) {
  const [auto, setAuto] = useState(false), [word, setWord] = useState('');
  // Waits for each answer before asking again, so a slow server is never asked twice at once.
  useEffect(() => { if (!auto || !again) return; const t = setTimeout(() => { if (!document.hidden) again(); }, 5000); return () => clearTimeout(t); }, [auto, d]); // eslint-disable-line
  const [kind, arg] = split(d.id), s = src.snapshot, path = ['dir', 'file', 'mnt'].includes(kind);
  const past = path ? [...src.kept.keys()].filter(k => k.startsWith(`grep:${arg}\n`)) : [], search = path && arg !== '/' && !dead(d) && (src.live || past.length > 0), type = (kind === 'mnt' || dead(d)) && isShare(s.nodes.find(n => n.id === `mnt:${arg}`)) ? 'Ổ mạng' : path && dead(d) ? 'Đường dẫn' : kind === 'peer' && d.parts.some(p => p.id === 'behind') ? 'Service trong cụm' : windows(s) && arg === '/' ? 'Lưu trữ' : PLACE[kind] ?? kind;
  const ports = useMemo(() => doorsOf(d.id, s), [d.id, s]);
  const up = path && kind !== 'mnt' && arg !== '/' && arg !== inside(arg, s)?.top ? `dir:${above(arg)}` : null, drive = windows(s) && /^.:\/?$/.test(arg);
  return (
    <section className="first">
      {type !== d.title && <p className="kind">{type}</p>}
      <h2>{path ? last(arg) || nameOf(d.id, s) : clean(d.title)}</h2>
      {path && arg !== '/' && !drive && <Path id={d.id} s={s} go={go} can={can} />}
      {(up || again || onShow) && <div className="btns"><Take d={d} src={src} />{up && can(up) && <button onClick={() => go(up)}>Thư mục chứa nó</button>}{onShow && <button onClick={onShow}>Ai cần nó, nó cần ai</button>}{again && <button onClick={again}>Đọc lại</button>}{again && follow && <button aria-pressed={auto} onClick={() => setAuto(!auto)}>{auto ? 'Đang tự đọc lại' : 'Tự đọc mỗi 5 giây'}</button>}</div>}
      {src.live && src.info && d.found && ports.length > 0 && <Doors list={ports} info={src.info} />}
      {!d.found && <p className="note warn">Không thấy trên server. Có thể đã bị xóa, đã dừng, hoặc tên gõ chưa đúng.</p>}
      {d.notes.map(n => n.part
        ? <button key={n.text} className={`note ${n.severity}`} onClick={() => go(d.id, n.part)}>{n.text}</button>
        : <p key={n.text} className={`note ${n.severity}`}>{n.text}</p>)}
      <Doing d={d} />
      <dl>{d.facts.map(f => (
        <div key={f.label + f.value} className={f.severity ?? ''}>
          <dt>{f.label}</dt>
          <dd>{f.link && can(f.link) ? <button onClick={() => go(f.link!)}>{clean(f.value)}</button> : <Long text={clean(f.value)} />}{f.at ? <>{moment(f.at)} <small>{f.at > d.taken_at + 90 ? `còn ${span(f.at - d.taken_at)}` : ago(f.at, d.taken_at)}</small></> : ''}</dd>
        </div>
      ))}</dl>
      {search && <>
        <h3>Tìm chữ {kind === 'file' ? 'trong cả file' : 'trong mọi file ở đây'}</h3>
        {src.live && <form className="find" onSubmit={e => { e.preventDefault(); if (word.trim()) go(`grep:${arg}\n${word.trim()}`); }}><input type="search" value={word} aria-label="Chữ cần tìm" placeholder="6379, timeout, tên miền" onChange={e => setWord(e.target.value)} /><button>Tìm</button></form>}
        {past.length > 0 && <ul className="rows tight">{past.map(k => <li key={k}><button onClick={() => go(k)}><span>{needle(k)[1]}</span><small>{src.peek(k)?.facts[0]?.value}</small></button></li>)}</ul>}
      </>}
      <Related id={d.id} s={s} go={go} />
      <p className="hint">Đọc lúc {moment(d.taken_at)} giờ server{d.took_ms > 0 && `, mất ${(d.took_ms / 1000).toFixed(1)} giây`}.</p>
    </section>
  );
}

type Got = Detail | { error: string };
const isDetail = (x: Got | undefined): x is Detail => !!x && 'facts' in x;

/** Walks through the questions of one investigation, reading each place as it goes. */
export function CaseSide({ c, src, go, can, onLit }: { c: Case; src: Source; go: Go; can: (id: string) => boolean; onLit: (ids: Set<string>) => void }) {
  const s = src.snapshot, [got, set] = useState<Record<string, Got>>({}), [asked, setAsked] = useState<number[]>([]);
  useEffect(() => {
    let live = true;
    (async () => {
      for (const [i, st] of stepsOf(c, s).entries()) {
        if (st.heavy && src.live && !asked.includes(i)) continue;
        await Promise.all(st.at(s).map(async id => {
          let x: Got;
          try { x = await src.look(id); } catch (e) { x = { error: e instanceof Absent ? 'Bản mẫu không ghi lại chỗ này.' : (e as Error).message }; }
          if (live) set(g => ({ ...g, [id]: x }));
        }));
        if (!live) return;
      }
    })();
    return () => { live = false; };
  }, [c, src, s, asked]);

  const steps = stepsOf(c, s).map((st, i) => {
    const ids = st.at(s), have = ids.map(id => got[id]), wait = !!st.heavy && src.live && !asked.includes(i) && have.some(x => !x);
    const v = judge(st, have.filter(isDetail), s), lost = have.some(x => x && !isDetail(x)), some = v.notes.length + v.clues.length > 0, gap = v.gap ?? (lost && 'failed');
    const error = have.length > 0 && have.every(x => x && !isDetail(x)) ? (have[0] as { error: string }).error : '';
    // Never "there is none" when nobody could look.
    return { st, i, ids, wait, busy: !wait && have.some(x => !x), v, gap, tail: error || (gap ? `${some ? 'Có thể còn nữa' : 'Chưa biết chắc'}. ${v.why ?? lack(gap, rights(src))}` : some ? '' : st.none) };
  });
  const seen = steps.flatMap(x => [...x.v.notes, ...x.v.clues.filter(k => k.severity === 'warn' || k.severity === 'crit')]).flatMap(k => (k.link ? [k.link] : [])).join('\n');
  useEffect(() => { onLit(new Set(seen.split('\n').filter(Boolean))); }, [seen]); // eslint-disable-line
  // Places are read after the scan, so the latest of those clocks is "now".
  const clock = Math.max(s.host.now || s.taken_at, ...Object.values(got).filter(isDetail).map(d => d.taken_at));
  const done = steps.every(x => !x.busy), all = steps.flatMap(x => x.v.notes), first = all.find(n => n.severity === 'crit') ?? all[0];
  const line = (k: Clue) => `${k.text}${k.note ? `: ${k.note}` : ''}${k.at ? ` (${moment(k.at)})` : ''}`;
  const text = [`${s.host.hostname}, ${moment(s.host.now || s.taken_at)} giờ server. ${caseName(c, s)}`, ...steps.filter(x => !x.wait).flatMap(x => [`${x.i + 1}. ${x.st.ask}`, ...[...x.v.notes, ...x.v.clues].map(k => `   ${k.severity === 'crit' || k.severity === 'warn' ? '! ' : '- '}${line(k)}`), ...(x.tail ? [`   ${x.tail}`] : [])])].join('\n');
  const Item = ({ k }: { k: Clue }) => {
    const body = <><span>{k.severity && k.severity !== 'ok' && <i className={k.severity} />}{k.text}</span>{(k.note || k.at) && <small>{k.note}{k.at ? <>{k.note && <br />}{ago(k.at, clock)}</> : ''}</small>}</>;
    return <li>{k.link && can(k.link) ? <button onClick={() => go(k.link!, k.part)}>{body}</button> : <p>{body}</p>}</li>;
  };
  return (
    <section className="first case">
      <p className="kind">Điều tra</p>
      <h2>{caseName(c, s)}</h2>
      <p className="read">{c.lead}</p>
      <p role="status" className={`note ${done ? (first?.severity ?? 'ok') : 'info'}`}>{!done ? 'Đang đọc từng chỗ...' : first ? <><b>Đáng nghi nhất:</b> {first.text}</> : steps.some(x => x.gap && !x.wait) ? 'Chưa thấy gì bất thường, nhưng có bước chưa đọc được hết.' : 'Chưa thấy gì bất thường ở các bước này.'}</p>
      <ol>{steps.map(x => (
        <li key={x.st.ask} className={x.busy || x.wait ? 'wait' : x.v.severity}>
          <h3>{x.st.ask}</h3>
          {x.wait ? <button onClick={() => setAsked(a => [...a, x.i])}>Đo {x.ids[0].split(':')[1]}</button>
            : <>
              {(x.v.notes.length > 0 || x.v.clues.length > 0) && <ul className="rows tight">{x.v.notes.map(k => <Item key={k.text} k={k} />)}{x.v.clues.map((k, i) => <Item key={k.text + i} k={k} />)}</ul>}
              {(x.busy || x.tail) && <p className="hint">{x.busy ? 'Đang đọc...' : x.tail}</p>}
            </>}
        </li>
      ))}</ol>
      {steps.some(x => x.wait) && <p className="hint">Phép đo dung lượng phải đi qua mọi file bên dưới, nên chỉ chạy khi bạn bấm.</p>}
      <div className="btns"><Copy text={text} label="Chép kết quả" /></div>
    </section>
  );
}
