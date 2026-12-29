import { Fragment, useEffect, useState } from 'react';
import { MODE, call, why } from './api';
import { INSIDE, type Versus } from './compare';
import { ago, moment, span } from './format';
import { Confirm } from './Modal';
import type { Go } from './Side';
import type { Source } from './source';
import { type Action, type Change, type Diff, type Entry } from './types';

const GROUPS: Record<string, string> = { problem: 'Vấn đề', machine: 'Máy', access: 'Người dùng và quyền', service: 'Service', container: 'Container', port: 'Port', storage: 'Lưu trữ', config: 'File cấu hình', package: 'Phần mềm', process: 'Tiến trình lẻ', peer: 'Máy kết nối' };
const SIGN = { added: '+', removed: '−', changed: '~' };
const serious = (c: Change) => c.severity === 'crit' || c.severity === 'warn';

export function Changes({ list, go, can }: { list: Change[]; go: Go; can: (id: string) => boolean }) {
  return (
    <ul className="rows changes">{list.map(c => {
      const body = <span><i className={`sign ${c.severity}`} aria-label={{ added: 'thêm', removed: 'mất', changed: 'đổi' }[c.how]}>{SIGN[c.how]}</i>{c.title}<em>{c.before && <>{c.before}<b> → </b></>}{c.after}</em>{c.at && <small>{moment(c.at)}</small>}</span>;
      return <li key={c.group + c.title + c.how}>{c.id && c.how !== 'removed' && can(c.id) ? <button onClick={() => go(c.id!)}>{body}</button> : <p>{body}</p>}</li>;
    })}</ul>
  );
}

/** One line for the overview: did anything happen since last time? */
export function Since({ diff, taken, go, can, onAll }: { diff: Diff; taken: number; go: Go; can: (id: string) => boolean; onAll: () => void }) {
  const bad = diff.changes.filter(serious), rest = diff.changes.length - Math.min(4, bad.length);
  return (
    <section>
      <h3>So với lần quét trước đó {span(diff.to - taken)}</h3>
      {bad.length > 0 && <Changes list={bad.slice(0, 4)} go={go} can={can} />}
      {diff.changes.length ? <div className="btns"><button onClick={onAll}>{bad.length ? (rest ? `Xem thêm ${rest} thay đổi` : 'Xem trên cảnh 3D') : `Xem ${rest} thay đổi nhỏ`}</button></div> : <p className="hint">Không có gì thay đổi. <button className="link" onClick={onAll}>So với lần khác</button></p>}
    </section>
  );
}

/** The panel of a comparison: numbers, changes by weight, and the timeline to pick another scan from. */
export function CompareSide({ src, v, error, list, go, can, onPick, onLook, reload }: { src: Source; v?: Versus; error?: string; list: Entry[]; go: Go; can: (id: string) => boolean; onPick: (id: number) => void; onLook: (e: Entry) => void; reload: () => Promise<void> }) {
  const [more, setMore] = useState(12), [edit, setEdit] = useState<{ id: number; text: string } | null>(null), [drop, setDrop] = useState<Entry | null>(null), [bad, setBad] = useState(''), [did, setDid] = useState<Action[]>([]);
  useEffect(() => { if (MODE !== 'page' && src.target) call('journal', { target: src.target }).then(setDid, () => {}); }, [src]);
  const act = async (job: Promise<unknown>) => { try { setBad(''); await job; await reload(); } catch (e) { setBad(why(e)); } };
  const now = src.snapshot.taken_at, d = v?.diff, big = d?.changes.filter(serious) ?? [], small = d?.changes.filter(c => !serious(c)) ?? [];
  const groups = Object.keys(GROUPS).map(g => ({ g, of: small.filter(c => c.group === g) })).filter(x => x.of.length);
  return (
    <section className="first">
      <p className="kind">So sánh</p>
      <h2>{v ? `So với ${moment(v.taken).slice(0, 16)}` : error ? 'Không so được' : list.length > 1 || src.before ? 'Đang so sánh...' : 'Chưa có gì để so'}</h2>
      {error && <p className="note crit" role="alert">{error}</p>}
      {!v && !error && list.length <= 1 && !src.before && <p className="read">Đây là lần quét đầu tiên của server này. Sau khi đổi gì đó, bấm Quét lại là thấy ngay khác chỗ nào.</p>}
      {d && <>
        <p className="kind">Cách nhau {span(Math.abs(d.to - d.from))}</p>
        {d.notes.map(n => <p key={n} className="note info">{n}</p>)}
        <dl className="meters">{d.meters.map(m => <div key={m.label}><dt>{m.label}</dt><dd>{m.before === m.after ? m.after : <>{m.before} <small>→</small> <b>{m.after}</b></>}</dd></div>)}</dl>
        {!d.changes.length && <p className="note ok">Không có gì thay đổi giữa hai lần quét.</p>}
        {big.length > 0 && <><h3>Đáng chú ý ({big.length})</h3><Changes list={big} go={go} can={can} /></>}
        {groups.map(({ g, of }) => <details key={g} open={small.length < 12}><summary>{GROUPS[g]} ({of.length})</summary><Changes list={of} go={go} can={can} /></details>)}
      </>}
      {list.length > 0 && <>
        <h3>Dòng thời gian</h3>
        {bad && <p className="note crit" role="alert">{bad}</p>}
        <ol className="times">{list.slice(0, more).map((e, i) => (<Fragment key={e.id}>
          {/* What was done from here since this scan, and before the next one */}
          {did.filter(a => a.command && a.at > e.taken && a.at <= (i ? list[i - 1].taken : Infinity)).map(a => <li key={`a${a.id}`} className="did"><b>{a.what}</b><small>{moment(a.at).slice(0, 16)}{!a.ok && ', không thành'}</small></li>)}
          <li className={e.id === v?.id ? 'on' : e.id === src.scan ? 'now' : ''}>
            {edit?.id === e.id
              ? <form className="find" onSubmit={x => { x.preventDefault(); setEdit(null); void act(call('snapshot_label', { id: e.id, label: edit.text, pinned: true })); }}><input type="text" aria-label="Tên lần quét" placeholder="trước khi nâng cấp" value={edit.text} autoFocus onChange={x => setEdit({ id: e.id, text: x.target.value })} /><button>Lưu</button></form>
              : <button className="go" disabled={e.id === src.scan} aria-pressed={e.id === v?.id} onClick={() => onPick(e.id)}><b>{e.label || moment(e.taken).slice(0, 16)}</b><small>{e.id === src.scan ? 'đang xem' : ago(e.taken, now)}{e.label && `, ${moment(e.taken).slice(0, 16)}`}, {e.root ? 'quyền root' : e.user}{e.crit > 0 && `, ${e.crit} lỗi`}{e.warn > 0 && `, ${e.warn} cảnh báo`}</small></button>}
            <span className="acts">
              {e.id !== src.scan && <button className="mini" onClick={() => onLook(e)}>Xem</button>}
              <button className="mini" onClick={() => setEdit({ id: e.id, text: e.label })}>Đặt tên</button>
              <button className="mini" aria-pressed={e.pinned} title="Bản đã ghim không bị tỉa bớt khi có nhiều lần quét" onClick={() => void act(call('snapshot_label', { id: e.id, pinned: !e.pinned }))}>{e.pinned ? 'Đã ghim' : 'Ghim'}</button>
              {e.id !== src.scan && <button className="mini" onClick={() => setDrop(e)}>Xóa</button>}
            </span>
          </li>
        </Fragment>))}</ol>
        {list.length > more && <button onClick={() => setMore(more + 30)}>Xem thêm {list.length - more} lần cũ hơn</button>}
        <p className="hint">Máy bạn giữ 60 lần gần nhất, sau đó mỗi ngày một lần trong 3 tháng, rồi mỗi tháng một lần. Bản ghim hoặc có tên thì luôn được giữ.</p>
      </>}
      {drop && <Confirm title="Xóa lần quét này?" yes="Xóa" danger onClose={() => setDrop(null)} onYes={async () => { await call('snapshot_delete', { id: drop.id }); await reload(); if (drop.id === v?.id) onPick(INSIDE); }}><p>Lần quét lúc {moment(drop.taken)} sẽ mất khỏi máy bạn và không lấy lại được. Server không bị đụng tới.</p></Confirm>}
    </section>
  );
}
