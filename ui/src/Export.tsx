import { useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { masker } from './anon';
import { why } from './api';
import { Drawing, type Sign, WHITE } from './Blueprint';
import { moment } from './format';
import { Modal } from './Modal';
import { plan } from './plan';
import { png, rasterize, saveAs } from './save';
import type { Session, Snapshot } from './types';

/** The drawing as a file of its own, dark on white, with its name and date on it. */
function draw(s: Snapshot, signs?: Map<string, Sign>) {
  const p = plan(s, true), box = document.createElement('div'), root = createRoot(box);
  flushSync(() => root.render(<Drawing plan={p} paper={WHITE} signs={signs} />));
  const svg = `<?xml version="1.0" encoding="UTF-8"?>\n${new XMLSerializer().serializeToString(box.querySelector('svg')!)}`;
  root.unmount();
  return { svg, w: p.w, h: p.h };
}
/** Puts the name of the server and the time of the scan under a picture. */
function caption(pic: HTMLCanvasElement, s: Snapshot) {
  const cv = document.createElement('canvas'), g = cv.getContext('2d')!, k = 2, H = 56 * k, x = 24 * k;
  cv.width = pic.width; cv.height = pic.height + H;
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  g.drawImage(pic, 0, 0);
  g.fillStyle = '#10131a'; g.textBaseline = 'middle';
  g.font = `600 ${20 * k}px "IBM Plex Sans", "Segoe UI", system-ui, sans-serif`;
  g.fillText(s.host.hostname, x, pic.height + H / 2);
  const w = g.measureText(s.host.hostname).width;
  g.font = `${14 * k}px "IBM Plex Sans", "Segoe UI", system-ui, sans-serif`; g.fillStyle = '#4c5463';
  g.fillText(`${s.host.os}, quét lúc ${moment(s.host.now || s.taken_at).slice(0, 16)}, điểm sức khỏe ${s.health.score} trên 100`, x + w + 16 * k, pic.height + H / 2);
  return cv;
}

type Props = {
  /** What is on screen, and all of it as a file that can be opened again. */
  shown: Snapshot; session: () => Session; signs?: Map<string, Sign>;
  /** Takes a picture of the scene, showing `as` instead for that moment. */
  shoot?: (as: Snapshot | null) => Promise<HTMLCanvasElement>;
  onClose: () => void;
};
export function Export({ shown, session, signs, shoot, onClose }: Props) {
  const [hide, setHide] = useState(false), [names, setNames] = useState(false), [busy, setBusy] = useState(false), [done, setDone] = useState(''), [error, setError] = useState('');
  const act = async (job: (s: Snapshot, m: ReturnType<typeof masker> | null, name: string) => Promise<string | null>) => {
    setBusy(true); setDone(''); setError('');
    try {
      const m = hide ? masker(shown, names) : null, s = m?.snapshot ?? shown;
      setDone((await job(s, m, `${s.host.hostname.replace(/[^\w.-]+/g, '_')}-${moment(s.host.now || s.taken_at).slice(0, 16).replace(/(\d+)\/(\d+)\/(\d+) (\d+):(\d+)/, '$3$2$1-$4$5')}`)) ?? '');
    } catch (e) { setError(why(e)); }
    setBusy(false);
  };
  const flat = (s: Snapshot, m: ReturnType<typeof masker> | null) => draw(s, signs && m ? new Map([...signs].map(([id, v]) => [m.text(id), v])) : signs);
  return (
    <Modal title="Xuất ra file" onClose={onClose}>
      <p>Mật khẩu và token đã được che từ lúc đọc. Tên server, người dùng và IP thì vẫn còn, nên bật ẩn danh trước khi gửi cho người ngoài.</p>
      <label className="tick"><input type="checkbox" checked={hide} onChange={e => setHide(e.target.checked)} /><span>Ẩn danh<small>Tên server, người dùng, IP, tên miền đổi thành tên giả. Cùng một thứ luôn mang cùng một tên nên vẫn thấy ai nối với ai.</small></span></label>
      <label className="tick"><input type="checkbox" checked={hide && names} disabled={!hide} onChange={e => setNames(e.target.checked)} /><span>Đổi luôn tên service, container, volume riêng<small>Tên phần mềm phổ biến như nginx hay postgres được giữ lại.</small></span></label>
      <ul className="rows choices">
        {shoot && <li><button data-first disabled={busy} onClick={() => void act(async (s, m, name) => saveAs(`${name}-3d.png`, await png(caption(await shoot(m ? s : null), s))))}><span>Ảnh cảnh 3D đang xem</span><small>PNG</small></button></li>}
        <li><button disabled={busy} onClick={() => void act(async (s, m, name) => { const d = flat(s, m); return saveAs(`${name}.png`, await rasterize(d.svg, d.w, d.h)); })}><span>Bản vẽ 2D, để dán vào tài liệu</span><small>PNG</small></button></li>
        <li><button disabled={busy} onClick={() => void act(async (s, m, name) => saveAs(`${name}.svg`, new Blob([flat(s, m).svg], { type: 'image/svg+xml' })))}><span>Bản vẽ 2D, để sửa tiếp hoặc in khổ lớn</span><small>SVG</small></button></li>
        <li><button disabled={busy} onClick={() => void act(async (s, m, name) => saveAs(`${name}.xray.json`, new Blob([JSON.stringify(m ? { schema: 3, target: s.host.hostname, snapshot: s } : session())], { type: 'application/json' })))}><span>Dữ liệu, mở lại được bằng server-xray{!hide && session().details && <em>gồm {Object.keys(session().details!).length} chỗ đã đọc</em>}</span><small>JSON</small></button></li>
      </ul>
      {error && <p className="note crit" role="alert">{error}</p>}
      {done && <p className="note ok" role="status">Đã lưu {done}</p>}
      <div className="btns"><button onClick={onClose}>Đóng</button></div>
    </Modal>
  );
}
