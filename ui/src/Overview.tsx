import type { ReactNode } from 'react';
import { CASES } from './cases';
import { CHAPTERS, ChapterPanel } from './Panels';
import type { Go } from './Side';
import type { Source } from './source';
import type { Chapter, Snapshot } from './types';
import { GROUP, STATUS } from './words';

/** The panel beside the whole server: what is wrong, where to start, and what could not be read. */
export function Overview({ src, shown, chapter, go, scanning, onPatient, onElevate, since }: { src: Source; shown: Snapshot; chapter: Chapter; go: Go; scanning: boolean; onPatient: () => void; onElevate: () => void; since: ReactNode }) {
  const lacking = Object.entries(shown.groups).filter(([, v]) => v !== 'ok'), late = lacking.some(([, v]) => v === 'timeout'), closed = lacking.some(([, v]) => v === 'denied' || v === 'partial');
  const about = <section><p className="read">{CHAPTERS.find(c => c.id === chapter)!.read}</p>{chapter !== 'all' && <ChapterPanel id={chapter} s={shown} jump={go} />}</section>;
  if (chapter !== 'all') return about;
  return (
    <>
      <section>
        <div className="score"><strong>{shown.health.score}</strong><span>điểm sức khỏe trên 100</span></div>
        {!shown.health.findings.length && <p className="note ok">Không thấy gì bất thường trong những phần đã đọc được.</p>}
        <ul className="rows">{shown.health.findings.map(f => (
          <li key={f.title}>{f.node
            ? <button onClick={() => go(f.node!)}><span><i className={f.severity} />{f.title}</span><small>{f.penalty ? `−${f.penalty}` : ''}</small></button>
            : <p><span><i className={f.severity} />{f.title}</span><small>{f.penalty ? `−${f.penalty}` : ''}</small></p>}</li>
        ))}</ul>
      </section>
      {since}
      <section>
        <h3>Đang gặp chuyện gì?</h3>
        <div className="cases">{CASES.map(c => <button key={c.id} onClick={() => go(`case:${c.id}`)}>{c.name}</button>)}</div>
      </section>
      {lacking.length > 0 && <section>
        <h3>Chưa đánh giá đủ</h3>
        <ul className="plain">{lacking.map(([k, v]) => <li key={k}><b>{GROUP[k] ?? k}</b>: {STATUS[v] ?? v}{shown.reasons?.[k] && <code>{shown.reasons[k]}</code>}</li>)}</ul>
        {src.live && (late || (closed && !src.info?.root)) && <div className="btns">
          {closed && !src.info?.root && <button className="main" disabled={scanning} onClick={onElevate}>Đọc bằng sudo</button>}
          {late && <button disabled={scanning} onClick={onPatient}>Quét lại, chờ lâu hơn</button>}
        </div>}
      </section>}
      {about}
    </>
  );
}
