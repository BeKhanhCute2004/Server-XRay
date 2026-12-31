import { FitAddon } from '@xterm/addon-fit';
import { type ILink, Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { type PointerEvent as Drag, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ipc, why } from './api';
import { Confirm } from './Modal';
import { CLOSING, hold } from './desktop';
import { harmless } from './lines';
import { PLACES, pointed, written } from './names';
import type { Wish } from './ops';
import { copy } from './Reader';
import { Shells } from './shell';
import type { Info } from './types';
import { recall, remember } from './view';

// Most programs choose their colours for a dark screen, so this one is dark in a light page too.
const THEME = {
  background: '#12151c', foreground: '#e6e9f0', cursor: '#ffd84d', cursorAccent: '#12151c', selectionBackground: '#3a5a8c', black: '#2b303b', brightBlack: '#8a93a6', red: '#ff6b60', brightRed: '#ff8f86',
  green: '#6fd08c', brightGreen: '#8fe3a7', yellow: '#f2c14e', brightYellow: '#ffd97a', blue: '#7fb0ff', brightBlue: '#a5c8ff', magenta: '#d59bf6', brightMagenta: '#e4bcfa', cyan: '#5fd0dc', brightCyan: '#8ce2ea', white: '#d5dae4', brightWhite: '#ffffff',
};
type Screen = { id: string; shells: Shells; /** The build of Windows that draws this terminal at the other end */ build?: number; shown: boolean; over: string | null; onEnd: () => void; go: (id: string) => void; onHide: () => void; say: (t: string) => void };
function One({ id, shells, build, shown, over, onEnd, go, onHide, say }: Screen) {
  const box = useRef<HTMLDivElement>(null), term = useRef<Terminal>(null), fit = useRef<FitAddon>(null), [paste, setPaste] = useState<string | null>(null);
  const now = useRef({ onEnd, go, onHide, say });
  now.current = { onEnd, go, onHide, say };
  useEffect(() => {
    const el = box.current!, t = new Terminal({ theme: THEME, fontFamily: getComputedStyle(el).fontFamily, fontSize: 14, lineHeight: 1.2, scrollback: 5000, cursorBlink: true, macOptionIsMeta: true, rightClickSelectsWord: false,
      // The console of Windows lays out its lines by itself and paints them again when the size changes.
      ...(build ? { windowsPty: { backend: 'conpty' as const, buildNumber: build } } : {}),
      // A program may print a link that shows one address and leads to another. Here it is copied, where it can be read first.
      linkHandler: { activate: (_, url) => { void copy(url).then(() => now.current.say(`Đã chép liên kết: ${url}`)); } } }), f = new FitAddon();
    t.loadAddon(f); t.open(el); f.fit();
    term.current = t; fit.current = f;
    const born = performance.now(), drawing = new Set<() => void>();
    // Shells that mark their commands say when one has ended. For the others, silence after Enter has to do.
    let marks = false, entered = false, quiet = 0, closed = false;
    const ended = () => { entered = false; if (performance.now() - born > 1500) now.current.onEnd(); };
    t.parser.registerOscHandler(133, d => { marks = true; if (d[0] === 'C') { entered = true; shells.note(id, { busy: true }); } else if (d[0] === 'D') { if (entered) ended(); shells.note(id, { busy: false }); } return true; });
    t.parser.registerOscHandler(7, d => { const at = d.indexOf('/', 7); if (d.startsWith('file://') && at > 0) shells.note(id, { folder: d.slice(at).replace(/^\/(?=[A-Za-z]:)/, '') }); return true; });
    const detach = shells.attach(id, b => new Promise(done => {
      if (closed) return done();
      drawing.add(done);
      t.write(b, () => { drawing.delete(done); done(); });
      if (!marks && entered && t.buffer.active.type === 'normal') { clearTimeout(quiet); quiet = window.setTimeout(ended, 1200); }
    }));
    t.onData(x => { if (!marks && x.includes('\r')) entered = true; shells.type(id, x); });
    t.onResize(({ cols, rows }) => shells.size(id, cols, rows));
    shells.size(id, t.cols, t.rows);
    t.attachCustomKeyEventHandler(e => {
      if (e.type !== 'keydown') return true;
      // Left to Windows, which closes the window with it.
      if (e.altKey && e.key === 'F4') return false;
      if (e.ctrlKey && e.key === '`') { e.preventDefault(); now.current.onHide(); return false; }
      if ((e.ctrlKey && e.shiftKey && e.code === 'KeyC') || (e.ctrlKey && e.key === 'Insert')) { e.preventDefault(); if (t.hasSelection()) void copy(t.getSelection()).then(() => t.focus()); return false; }
      return !(e.ctrlKey && e.shiftKey && e.code === 'KeyV');
    });
    // A shell without bracketed paste runs each pasted line at once.
    const put = (text: string) => { const x = harmless(text); if (/[\r\n]./.test(x) && !t.modes.bracketedPasteMode) setPaste(x); else { t.paste(x); t.focus(); } };
    const guard = (e: ClipboardEvent) => { e.preventDefault(); e.stopPropagation(); put(e.clipboardData?.getData('text') ?? ''); };
    el.addEventListener('paste', guard, true);
    // The right button copies what is selected, and pastes when nothing is. A program that uses the mouse itself gets it instead, unless Shift is down.
    const right = (e: MouseEvent) => {
      if (!ipc) return;
      e.preventDefault(); e.stopPropagation();
      if (t.modes.mouseTrackingMode !== 'none' && !e.shiftKey) return;
      if (t.hasSelection()) { void copy(t.getSelection()).then(() => { t.clearSelection(); t.focus(); }); return; }
      void navigator.clipboard.readText().then(put, () => {});
    };
    el.addEventListener('contextmenu', right, true);
    const links = t.registerLinkProvider({
      provideLinks(y, give) {
        const line = t.buffer.active.getLine(y - 1)?.translateToString(true) ?? '';
        give([...line.matchAll(PLACES)].flatMap((m): ILink[] => {
          const at = m[1] && pointed(m[1], !!build);
          return m[1] && !at ? [] : [{ text: m[0], range: { start: { x: m.index + 1, y }, end: { x: m.index + m[0].length, y } }, activate: () => now.current.go(at ? `file:${at}` : `peer:${m[2]}`) }];
        }));
      },
    });
    const ro = new ResizeObserver(() => { if (el.clientHeight > 20) f.fit(); });
    ro.observe(el);
    return () => { closed = true; clearTimeout(quiet); detach(); drawing.forEach(d => d()); ro.disconnect(); links.dispose(); el.removeEventListener('paste', guard, true); el.removeEventListener('contextmenu', right, true); t.dispose(); };
  }, [id, shells, build]);
  useEffect(() => { if (shown) { fit.current?.fit(); term.current?.focus(); } }, [shown]);
  useEffect(() => { if (over) term.current?.write(`\r\n\x1b[2m[${over}]\x1b[0m\r\n`); }, [over]);
  const lines = paste?.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n') ?? [];
  return (
    <div className="screen" style={shown ? undefined : { display: 'none' }}>
      <div ref={box} />
      {paste !== null && <Confirm title={`Dán ${lines.length} dòng vào terminal?`} yes="Dán" onClose={() => { setPaste(null); term.current?.focus(); }} onYes={() => term.current?.paste(paste)}>
        <p>Shell này chạy từng dòng ngay khi dán, không đợi bạn bấm Enter.</p><pre className="said">{lines.slice(0, 12).join('\n')}{lines.length > 12 ? `\n... thêm ${lines.length - 12} dòng` : ''}</pre>
      </Confirm>}
    </div>
  );
}

const low = 150;
type Props = { info: Info; build?: number; wish: { n: number } & Wish; shown: boolean; onShow: (on: boolean) => void; onEnd: () => void; go: (id: string) => void; say: (t: string) => void; count: (n: number) => void };
/** The drawer below the scene. It stays when the person walks through the server, and so do its terminals. */
export function Term({ info, build, wish, shown, onShow, onEnd, go, say, count }: Props) {
  const [, redraw] = useState(0), shells = useMemo(() => new Shells(info.id, () => redraw(n => n + 1)), [info.id]);
  const [on, setOn] = useState<string | null>(null), [high, setHigh] = useState(() => Number(recall('term')) || Math.round(innerHeight * 0.4)), [follow, setFollow] = useState(() => recall('follow') !== '0'), [drop, setDrop] = useState<string | null>(null), opening = useRef(false);
  const tabs = shells.tabs, now = tabs.find(t => t.id === on) ?? tabs.at(-1), alive = tabs.filter(t => !t.over).length;
  const top = () => Math.max(low, Math.round(innerHeight * 0.75)), size = (h: number) => { const x = Math.min(top(), Math.max(low, Math.round(h))); setHigh(x); remember('term', String(x)); };
  const open = useCallback(async (w: Wish) => {
    if (opening.current) return;
    opening.current = true;
    try { setOn(await shells.open({ cols: 100, rows: 24 }, w)); onShow(true); } catch (e) { say(why(e)); }
    opening.current = false;
  }, [shells, onShow, say]);
  useEffect(() => { if (info.shells) { void shells.listen(); onShow(true); } return () => shells.leave(); }, [shells]); // eslint-disable-line
  useEffect(() => { if (wish.n) void open(wish); }, [wish.n]); // eslint-disable-line
  useEffect(() => { count(alive); }, [alive, count]);
  useEffect(() => { const who = `term-${info.id}`; hold(who, alive ? `Đang mở ${alive} terminal trên ${info.word}.` : null); return () => hold(who, null); }, [alive, info.id, info.word]);
  const drag = (e: Drag<HTMLDivElement>) => {
    e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId);
    const from = e.clientY, was = high, el = e.currentTarget, move = (m: PointerEvent) => size(was + from - m.clientY), end = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  };
  const close = (id: string) => { shells.close(id); if (!shells.tabs.length) onShow(false); };
  if (!tabs.length) return null;
  return (
    <div className={`term${info.production ? ' prod' : ''}`} style={shown ? { height: high } : { display: 'none' }} role="region" aria-label="Terminal">
      <div className="grip" role="separator" tabIndex={0} aria-orientation="horizontal" aria-label="Kéo để đổi độ cao" aria-valuenow={high} aria-valuemin={low} aria-valuemax={top()} onPointerDown={drag} onKeyDown={e => { if (e.key === 'ArrowUp') size(high + 30); if (e.key === 'ArrowDown') size(high - 30); }} />
      <div className="tabs">
        {tabs.map(t => <span key={t.id} className={t.id === now?.id ? 'on' : ''}><button aria-pressed={t.id === now?.id} onClick={() => setOn(t.id)}>{t.title || 'Đang mở...'}{t.over && <small>đã đóng</small>}</button><button aria-label={`Đóng ${t.title}`} onClick={() => { if (t.busy && !t.over) setDrop(t.id); else close(t.id); }}>✕</button></span>)}
        <button onClick={() => void open({})}>+ Terminal</button>
        <i className="gap" />
        {now?.folder && <button title="Mở thư mục này trong cảnh" onClick={() => go(`dir:${now.folder}`)}>Xem {written(now.folder)}</button>}
        <button aria-pressed={follow} title="Quét lại sau mỗi lệnh, cách nhau ít nhất 5 giây" onClick={() => { setFollow(!follow); remember('follow', follow ? '0' : '1'); }}>Cảnh tự cập nhật</button>
        <button onClick={() => onShow(false)}>Thu lại</button>
      </div>
      {tabs.map(t => <One key={t.id} id={t.id} shells={shells} build={build} shown={shown && t.id === now?.id} over={t.over} go={go} say={say} onHide={() => onShow(false)} onEnd={() => { if (follow) onEnd(); }} />)}
      {drop && <Confirm title="Đang có lệnh chạy trong terminal này" yes="Vẫn đóng" danger onYes={() => close(drop)} onClose={() => setDrop(null)}><p>{CLOSING}</p></Confirm>}
    </div>
  );
}
