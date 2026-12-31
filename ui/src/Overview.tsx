import type { ReactNode } from 'react';
import { CHAPTERS, ChapterPanel } from './Panels';
import type { Go } from './Side';
import type { Source } from './source';
import type { Chapter, Snapshot } from './types';
import { rises } from './ops';
import { GROUP, STATUS, lacking } from './words';

/** Beside the whole server, once someone asks: what is wrong with it, or one part of it in numbers. */
export function Overview({ src, shown, chapter, go, scanning, onPatient, onElevate, since }: { src: Source; shown: Snapshot; chapter: Chapter; go: Go; scanning: boolean; onPatient: () => void; onElevate: () => void; since: ReactNode }) {
  const gaps = lacking(shown), late = gaps.some(([, v]) => v === 'timeout'), closed = gaps.some(([, v]) => v === 'denied' || v === 'partial'), more = closed && !!src.info && rises(src.info);
  if (chapter !== 'all') return <section className="first"><h2>{CHAPTERS.find(c => c.id === chapter)!.name}</h2><ChapterPanel id={chapter} s={shown} jump={go} /></section>;
  return (
    <>
      <section className="first">
        <h2>Tình trạng</h2>
        <p className="kind">Điểm sức khỏe {shown.health.score} trên 100</p>
        {!shown.health.findings.length && <p className="note ok">Không thấy gì bất thường trong những phần đã đọc được.</p>}
        <ul className="rows lead">{shown.health.findings.map(f => {
          const body = <span title={f.penalty ? `trừ ${f.penalty} điểm` : undefined}><i className={f.severity} />{f.title}</span>;
          return <li key={f.title}>{f.node ? <button onClick={() => go(f.node!)}>{body}</button> : <p>{body}</p>}</li>;
        })}</ul>
      </section>
      {since}
      {gaps.length > 0 && <section>
        <h3>Chưa đọc được hết</h3>
        <ul className="plain">{gaps.map(([k, v]) => <li key={k}><b>{GROUP[k] ?? k}</b>: {STATUS[v] ?? v}{shown.reasons?.[k] && <code>{shown.reasons[k]}</code>}</li>)}</ul>
        {closed && src.info?.windows && !src.info.root && <p className="hint">Đăng nhập bằng tài khoản trong nhóm Administrators thì thấy đủ hơn.</p>}
        {src.live && (late || more) && <div className="btns">
          {more && <button className="main" disabled={scanning} onClick={onElevate}>Đọc bằng sudo</button>}
          {late && <button disabled={scanning} onClick={onPatient}>Quét lại, chờ lâu hơn</button>}
        </div>}
      </section>}
    </>
  );
}
