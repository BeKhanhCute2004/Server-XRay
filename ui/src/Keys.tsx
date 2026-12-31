import { ipc } from './api';
import { Modal } from './Modal';

/** What the keyboard can do, for whoever asks. */
export function Keys({ ops, onClose }: { ops: boolean; onClose: () => void }) {
  const list: [string[], string][] = [
    [['Ctrl', 'K'], 'tìm trong server này'], [['Esc'], 'lùi một bước'], [['1'], 'tới 5: chuyển phần khi đang ở toàn cảnh'], [['T'], 'nhìn từ trên'], [['V'], 'đổi 3D và 2D'],
    ...(ops ? [[['Ctrl', '`'], 'mở hoặc thu terminal'], [[ipc ? 'Ctrl' : 'Alt', '1'], 'tới 9: sang server khác đang mở']] as [string[], string][] : []), ...(ops && ipc ? [[['F5'], 'quét lại']] as [string[], string][] : []),
  ];
  return <Modal title="Phím tắt" onClose={onClose}><dl className="keys">{list.map(([k, t]) => <div key={t}><dt>{k.map(x => <kbd key={x}>{x}</kbd>)}</dt><dd>{t}</dd></div>)}</dl><div className="btns"><button data-first onClick={onClose}>Đóng</button></div></Modal>;
}
