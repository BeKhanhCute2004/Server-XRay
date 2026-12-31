import { useCallback, useEffect, useState } from 'react';
import { MODE, call, why } from './api';
import type { Source } from './source';
import type { Change, Diff, Entry, Snapshot } from './types';
import type { Pin, World } from './world';

/** Stands for the older scan that came inside a file, which has no number of its own. */
export const INSIDE = 0;
export type Versus = { id: number; taken: number; diff: Diff; old: Snapshot };

/** Past scans of the server on screen, newest first, and what changed since the last one. */
export function useSince(src: Source) {
  const [list, setList] = useState<Entry[]>([]), [last, setLast] = useState<{ entry: Pick<Entry, 'id' | 'taken'>; diff: Diff } | null>(null);
  const load = useCallback(async () => {
    if (src.before) { setLast({ entry: { id: INSIDE, taken: src.before.snapshot.taken_at }, diff: src.before.diff }); return; }
    if (MODE === 'page' || !src.target || !src.scan) return;
    const all = await call('history', { target: src.target });
    setList(all);
    const i = all.findIndex(e => e.id === src.scan), old = i >= 0 ? all[i + 1] : undefined;
    setLast(old ? { entry: old, diff: await call('diff', { a: old.id, b: src.scan }) } : null);
  }, [src]);
  // History is a comfort: without it the server on screen is as useful as before.
  useEffect(() => { void load().catch(() => {}); }, [load]);
  return { list, last, reload: load };
}

/** The two scans being compared, and everything that differs. */
export function useVersus(src: Source, id: number | null) {
  const [got, set] = useState<{ key: string; v?: Versus; error?: string } | null>(null), key = `${src.scan} ${id}`;
  useEffect(() => {
    if (id === null || (id === INSIDE && !src.before)) return;
    let live = true;
    const say = (x: { v?: Versus; error?: string }) => { if (live) set({ key, ...x }); };
    if (src.before && id === INSIDE) say({ v: { id, taken: src.before.snapshot.taken_at, diff: src.before.diff, old: src.before.snapshot } });
    else Promise.all([call('snapshot', { id }), call('diff', { a: id, b: src.scan ?? src.snapshot })]).then(([o, diff]) => say({ v: { id, taken: o.entry.taken, diff, old: o.snapshot } }), e => say({ error: why(e) }));
    return () => { live = false; };
  }, [src, id, key]);
  // Scanned again, the comparison with the same older scan stays on screen until the new one is there.
  return id !== null && got && (got.key === key || got.v?.id === id) ? got : { v: undefined, error: undefined };
}

/** Both scans in one picture: what is gone comes back so that it can be shown as gone. */
export function merge(now: Snapshot, old: Snapshot, d: Diff): Snapshot {
  const have = new Set(now.nodes.map(n => n.id)), gone = new Set(d.changes.filter(c => c.how === 'removed').map(c => c.id));
  const ghosts = old.nodes.filter(n => gone.has(n.id) && !have.has(n.id)).map(n => ({ ...n, severity: 'ok' as const })), back = new Set(ghosts.map(n => n.id));
  if (!ghosts.length) return now;
  return { ...now, nodes: [...now.nodes, ...ghosts], edges: [...now.edges, ...old.edges.filter(e => back.has(e.from) || back.has(e.to))] };
}

const word = (c: Change) => {
  if (c.how === 'added') return 'mới có';
  if (c.how === 'removed') return 'không còn';
  if (/khởi động lại/.test(c.title)) return 'đã khởi động lại';
  if (/^Mức đầy/.test(c.title)) return `đầy ${c.before} → ${c.after.split(' ')[0]}`;
  return c.after.length < 22 ? c.after : 'đã đổi';
};
const NONE = new Set<string>();
/** The same marks for the flat drawing. */
export const signs = (d: Diff | undefined) => new Map((d?.changes ?? []).filter(c => c.id).map(c => [c.id!, { text: word(c), tone: c.severity === 'crit' || c.severity === 'warn' ? c.severity : ('mark' as const) }] as const).reverse());

/** Marks what changed in a finished scene. Things without a place of their own are counted on the kernel. */
export function mark(w: World, d: Diff | undefined): { world: World; ids: Set<string> } {
  if (!d?.changes.length) return { world: w, ids: NONE };
  const pins: Pin[] = [], ids = new Set<string>(), gone = new Set<string>();
  let rest = 0;
  for (const c of d.changes) {
    const at = c.id && !['os', 'net', 'mem', 'cpu'].includes(c.id) ? w.at.get(c.id) : undefined;
    if (!at) { rest++; continue; }
    if (ids.has(c.id!)) continue;
    ids.add(c.id!);
    if (c.how === 'removed') gone.add(c.id!);
    pins.push({ text: w.tips.get(c.id!)?.split('\n')[0] ?? c.title, sub: word(c), x: at[0], y: at[1], z: at[2], id: c.id!, tone: c.severity === 'crit' || c.severity === 'warn' ? c.severity : 'mark', rank: 100 + (c.severity === 'crit' ? 9 : c.severity === 'warn' ? 5 : 0) });
  }
  const floor = w.at.get('os');
  if (rest && floor) { pins.push({ text: `${rest} thay đổi khác`, sub: 'về máy, user, file cấu hình', x: floor[0], y: floor[1], z: floor[2], id: 'os', tone: 'mark', rank: 99 }); ids.add('os'); }
  return {
    // The usual alert of the same item would say it twice.
    world: { ...w, pins: [...w.pins.filter(p => !p.id || !ids.has(p.id)), ...pins], boxes: gone.size ? w.boxes.map(b => (b.id && gone.has(b.id) ? { ...b, glass: true, heat: undefined } : b)) : w.boxes },
    ids,
  };
}
