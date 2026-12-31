import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Cell, Ink, Plan } from './plan';
import type { Severity } from './types';
import { faded } from './world';

/** Every colour is written into the drawing, so that a saved file looks the same without this page. */
export type Paper = Record<Exclude<Ink, 'none'> | 'bg' | 'panel' | 'text' | 'dim' | 'rule' | 'crit' | 'warn', string>;
/** What is printed or sent to others is always dark on white. */
export const WHITE: Paper = { bg: '#ffffff', panel: '#ffffff', text: '#10131a', dim: '#4c5463', rule: '#c3cad8', crit: '#d92316', warn: '#b56a00', chip: '#333a44', service: '#8b95a3', container: '#6d7a8a', process: '#a9b1bb', net: '#1f5fe0', local: '#c9cfd7', crate: '#a7b0bb', store: '#8b95a3', metal: '#8b95a3' };
export type Sign = { text: string; tone: 'mark' | 'warn' | 'crit' };

const FONT = '"IBM Plex Sans", "Segoe UI", system-ui, sans-serif';
const WIRE: Record<string, { ink: keyof Paper; w: number; dash?: string }> = { listens: { ink: 'dim', w: 1.4 }, calls: { ink: 'net', w: 1.6, dash: '6 4' }, connects: { ink: 'net', w: 1.8 }, uses: { ink: 'crate', w: 1.4 }, stored_on: { ink: 'store', w: 1.2, dash: '2 4' } };

type Props = { plan: Plan; paper: Paper; lit?: Set<string> | null; /** The wires to keep, as FROM>TO, where being lit at both ends is not enough. */ way?: Set<string> | null; signs?: Map<string, Sign>; onPick?: (id: string) => void; onHover?: (id: string | null, x: number, y: number) => void; near?: string | null; zoom?: number };

/** Black or white, whichever can be read on a colour written as #rrggbb or rgb(...). */
const over = (c: string) => {
  const v = c[0] === '#' ? [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)) : (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
  const [r, g, b] = v.map(x => (x / 255 <= 0.03928 ? x / 3294.6 : ((x / 255 + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.24 ? '#10131a' : '#fff';
};

/** Draws a plan. With no handlers it is a still picture, ready to be saved. */
export function Drawing({ plan: p, paper: c, lit, way, signs, onPick, onHover, near = null, zoom = 1 }: Props) {
  const line = (s: Severity) => (s === 'crit' ? c.crit : s === 'warn' ? c.warn : null);
  // Many calls between programs share one narrow lane; they only stand out when someone points at an end.
  const crowd = p.wires.filter(w => w.kind === 'calls').length > 14;
  const box = (k: Cell, i: number) => {
    const tint = k.ink === 'none' ? c.panel : c[k.ink], edge = line(k.severity), solid = k.ink === 'chip' || k.ink === 'local', sign = k.id ? signs?.get(k.id) : undefined;
    const text = solid ? over(tint) : c.text, size = k.small ? (k.h < 26 ? 12.5 : 14) : 15, two = !!k.sub, act = onPick && k.id;
    // One line stands in the middle, two lines around it; a drive carries its name at the top.
    const tall = k.fill !== undefined ? 40 : k.ink === 'none' ? (k.small ? 26 : 46) : k.h, left = k.x + (k.h < 26 ? 9 : 12), one = k.y + tall / 2 + (two ? -2 : size * 0.36);
    return (
      <g key={i} opacity={faded(lit, k.id) ? 0.22 : 1} role={act ? 'button' : undefined} tabIndex={act ? 0 : undefined} aria-label={act ? [k.label, k.sub, k.note].filter(Boolean).join(', ') : undefined} style={act ? { cursor: 'pointer' } : undefined}
        onClick={act ? () => onPick(k.id!) : undefined} onKeyDown={act ? e => { if (e.key === 'Enter') onPick(k.id!); } : undefined}
        onPointerMove={onHover && k.id ? e => { if (e.pointerType !== 'touch') onHover(k.id!, e.clientX, e.clientY); } : undefined} onPointerLeave={onHover ? () => onHover(null, 0, 0) : undefined}>
        <rect x={k.x} y={k.y} width={k.w} height={k.h} rx={4} fill={c.panel} />
        <rect x={k.x} y={k.y} width={k.w} height={k.h} rx={4} fill={tint} fillOpacity={k.ink === 'none' ? 0 : solid ? 1 : 0.14} stroke={edge ?? (k.ink === 'none' ? c.rule : tint)} strokeWidth={edge || (near && near === k.id) ? 2.5 : 1.3} strokeDasharray={k.faint ? '5 4' : undefined} />
        {k.mark && line(k.mark) && <rect x={k.x + k.w - 21} y={k.y + 12} width={9} height={9} rx={2} fill={line(k.mark)!} />}
        {k.fill !== undefined && <><rect x={left} y={k.y + k.h - 14} width={k.w - 24} height={6} rx={2} fill={c.rule} /><rect x={left} y={k.y + k.h - 14} width={(k.w - 24) * Math.min(1, k.fill)} height={6} rx={2} fill={edge ?? c.store} /></>}
        {!solid && k.ink !== 'none' && k.fill === undefined && <rect x={k.x} y={k.y} width={5} height={k.h} rx={2} fill={edge ?? tint} />}
        <text x={left} y={one} fontSize={size} fontWeight={600} fill={text}>{k.label}</text>
        {two && <text x={left} y={one + (k.small ? 15 : 18)} fontSize={k.small ? 12 : 13} fill={edge ? c[k.severity === 'crit' ? 'crit' : 'text'] : c.dim}>{k.sub}</text>}
        {k.note && <text x={k.x + k.w - 10} y={one + 18} fontSize={13} textAnchor="end" fill={c.dim}>{k.note}</text>}
        {sign && <><rect x={k.x + k.w - sign.text.length * 7 - 18} y={k.y - 10} width={sign.text.length * 7 + 14} height={20} rx={10} fill={c[sign.tone === 'mark' ? 'net' : sign.tone]} /><text x={k.x + k.w - sign.text.length * 3.5 - 11} y={k.y + 4} fontSize={12} fontWeight={600} textAnchor="middle" fill={over(c[sign.tone === 'mark' ? 'net' : sign.tone])}>{sign.text}</text></>}
      </g>
    );
  };
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox={`0 0 ${p.w} ${p.h}`} width={p.w * zoom} height={p.h * zoom} fontFamily={FONT} role={onPick ? 'group' : 'img'} aria-label="Bản vẽ server">
      <rect width={p.w} height={p.h} fill={c.bg} />
      {p.frames.map((f, i) => <rect key={i} x={f.x} y={f.y} width={f.w} height={f.h} rx={4} fill={c.panel} stroke={c.rule} />)}
      {p.under?.map(box)}
      {p.wires.map((w, i) => {
        const s = WIRE[w.kind], on = way ? way.has(`${w.from}>${w.to}`) : near !== null && (w.from === near || w.to === near), hide = way ? !on : (near !== null && !on) || faded(lit, w.from) || faded(lit, w.to);
        return <path key={i} d={w.d} fill="none" stroke={(w.severity && line(w.severity)) || c[s.ink]} strokeWidth={on ? s.w + 1.4 : s.w + Math.min(1.6, Math.log10(1 + w.count) * 0.7)} strokeDasharray={s.dash} opacity={on ? 1 : hide ? 0.12 : crowd && w.kind === 'calls' ? 0.16 : 0.62} />;
      })}
      {p.cells.map(box)}
      {p.gauges.map(g => {
        let x = g.x;
        return <g key={g.id}><rect x={g.x} y={g.y} width={g.w} height={g.h} rx={2} fill={c.rule} />{g.parts.map((q, i) => { const w = g.w * Math.min(1, Math.max(0, q.v)), r = <rect key={i} x={x} y={g.y} width={w} height={g.h} rx={2} fill={q.ink === 'none' ? c.rule : c[q.ink]} />; x += w; return r; })}</g>;
      })}
      {p.words.map((w, i) => <text key={i} x={w.x} y={w.y} fontSize={w.size} fontWeight={w.bold ? 650 : 400} textAnchor={w.end ? 'end' : undefined} fill={w.severity ? c[w.severity === 'crit' ? 'crit' : 'warn'] : w.dim ? c.dim : c.text}>{w.text}</text>)}
    </svg>
  );
}

/** The drawing on screen: as wide as the room allows, larger on request, and scrolled like any page. */
export default function Blueprint(p: Omit<Props, 'zoom'> & { focus?: string | null }) {
  const room = useRef<HTMLDivElement>(null), [fit, setFit] = useState(1), [own, setOwn] = useState<number | null>(null), zoom = own ?? fit;
  useLayoutEffect(() => {
    const e = room.current!, f = () => setFit(Math.max(0.7, Math.min(1.25, (e.clientWidth - 2) / p.plan.w)));
    f();
    const o = new ResizeObserver(f);
    o.observe(e);
    return () => o.disconnect();
  }, [p.plan.w]);
  useEffect(() => {
    const e = room.current!, f = (x: WheelEvent) => { if (!x.ctrlKey && !x.metaKey) return; x.preventDefault(); setOwn(z => Math.max(0.3, Math.min(3, (z ?? fit) * Math.exp(-x.deltaY / 300)))); };
    e.addEventListener('wheel', f, { passive: false });
    return () => e.removeEventListener('wheel', f);
  }, [fit]);
  // Brings the thing someone asked for into the middle.
  useEffect(() => {
    const e = room.current!, c = p.focus ? [...(p.plan.under ?? []), ...p.plan.cells].find(x => x.id === p.focus) : undefined;
    if (c) e.scrollTo({ left: (c.x + c.w / 2) * zoom - e.clientWidth / 2, top: (c.y + c.h / 2) * zoom - e.clientHeight / 2 });
  }, [p.focus, p.plan]); // eslint-disable-line
  const { onHover } = p, hover = useMemo(() => onHover && ((id: string | null, x: number, y: number) => { const r = room.current!.getBoundingClientRect(); onHover(id, x - r.left, y - r.top); }), [onHover]);
  return (
    <>
      <div className="sheet" ref={room} tabIndex={0} aria-label="Bản vẽ 2D"><Drawing {...p} onHover={hover} zoom={zoom} /></div>
      <div className="zoom"><button className="mini" aria-label="Thu nhỏ" onClick={() => setOwn(zoom / 1.25)}>−</button><button className="mini" onClick={() => setOwn(null)}>Vừa khung</button><button className="mini" aria-label="Phóng to" onClick={() => setOwn(zoom * 1.25)}>+</button></div>
    </>
  );
}
