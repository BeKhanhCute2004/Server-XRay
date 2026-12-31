/**
 * Files on their way and ports that lead to a server, of all servers together. This lives beside the page, not in a part of it:
 * nothing breaks off because someone looks at another server meanwhile.
 */
import { useSyncExternalStore } from 'react';
import { call, why } from './api';
import { hold } from './desktop';
import type { Flows, Gate, Move } from './types';

/** Where it goes: the connection, and what the server is called. */
export type Spot = { session: string; server: string };
/** `rate`: bytes in a second, lately. `again` tries it once more. */
export type Line = Move & { rate?: number; again?: () => void };
export type How = 'over' | 'both' | 'skip';
type Stat = { size: number; when: number };
/** A file with the same name is there already. `more`: how many still wait behind this one. */
export type Clash = { name: string; dir: string; server: string; mine: Stat; there: Stat; more: number; answer: (how: How, all: boolean) => void };
type State = { lines: Line[]; gates: Gate[]; clash: Clash | null };

let told: Flows = { moves: [], doors: [] }, state: State = { lines: [], gates: [], clash: null }, clashes: Clash[] = [];
/** What the engine does not know yet: files that wait for their turn here, and what could not even begin. */
let mine: Line[] = [];
const watchers = new Set<() => void>(), pace = new Map<string, { at: number; done: number; rate: number }>(), redo = new Map<string, () => void>();
export const under = (m: Move) => m.step === 'runs' || m.step === 'waits';

function show() {
  const again = (m: Line) => (m.step === 'failed' ? m.again ?? redo.get(m.id) ?? (m.down ? () => { clear(m); void take(m, m.path); } : undefined) : undefined);
  // A file that waits for the first word of the server is known on both sides.
  const twice = (m: Move) => !m.down && under(m) && mine.some(x => !x.down && x.session === m.session && x.path === m.path);
  state = { lines: [...told.moves.filter(m => !twice(m)), ...mine].map(m => ({ ...m, rate: pace.get(m.id)?.rate, again: again(m) })), gates: told.doors, clash: clashes[0] ?? null };
  const busy = state.lines.filter(under), down = busy.filter(m => m.down).length, up = busy.length - down;
  hold('flow', busy.length ? `Đang ${[down && `tải về ${down} file`, up && `tải lên ${up} file`].filter(Boolean).join(', ')}, đóng bây giờ là dừng giữa chừng.` : null);
  hold('gate', state.gates.some(g => g.open) ? 'Có chương trình đang nối vào server qua port mở ở đây.' : null);
  watchers.forEach(f => f());
}
export const useCarry = () => useSyncExternalStore(f => { watchers.add(f); return () => watchers.delete(f); }, () => state);

let timer = 0, asking = false;
/** Asks how far everything is, and goes on asking for as long as something moves. */
export async function poll() {
  clearTimeout(timer);
  if (asking) return;
  asking = true;
  try {
    told = await call('flows', {});
    const now = performance.now();
    for (const m of told.moves) {
      const was = pace.get(m.id);
      if (m.step !== 'runs') pace.delete(m.id);
      else if (!was) pace.set(m.id, { at: now, done: m.done, rate: 0 });
      else if (now - was.at > 400) { const r = ((m.done - was.done) * 1000) / (now - was.at); pace.set(m.id, { at: now, done: m.done, rate: was.rate ? was.rate * 0.6 + r * 0.4 : r }); }
    }
    show();
  } catch { /* it asks again */ }
  asking = false;
  if (told.moves.some(under) || mine.some(under)) timer = window.setTimeout(poll, 500);
  else if (told.doors.length) timer = window.setTimeout(poll, document.hidden ? 20_000 : 4000);
}

let count = 0;
const line = (at: Spot, path: string, down: boolean, more: Partial<Line>): Line => ({ id: `mine-${++count}`, ...at, path, down, step: 'waits', done: 0, size: null, text: '', file: null, ms: 0, ...more });
const drop = (id: string) => { mine = mine.filter(m => m.id !== id); };

/** Reads a file, or a folder as an archive, into the Downloads folder of this computer. */
export async function take({ session, server }: Spot, path: string) {
  try { await call('take', { session, path }); } catch (e) { mine = [...mine, line({ session, server }, path, true, { step: 'failed', text: why(e) })]; show(); }
  void poll();
}

// ---- Up to a server, one after the other
const STEP = 1 << 20;
const coded = (b: Blob) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok((r.result as string).split(',')[1] ?? ''); r.onerror = () => no(r.error); r.readAsDataURL(b); });
/** "a.txt", then "a (1).txt", then "a (2).txt" */
export const other = (name: string) => { const [, stem, n, end = ''] = /^(.+?)(?: \((\d+)\))?(\.tar\.\w+|\.[^.]+)?$/s.exec(name) ?? ['', name]; return `${stem} (${Number(n ?? 0) + 1})${end}`; };

type Batch = { how: How | null; left: number };
const lanes = new Map<string, Promise<void>>();
export function send(at: Spot & { dir: string }, files: File[]) {
  const batch: Batch = { how: null, left: files.length };
  for (const f of files) queue(at, f, f.name, false, batch);
}
/** Says of something that it cannot go up, and why. */
export function refuse({ session, server, dir }: Spot & { dir: string }, name: string, text: string) {
  mine = [...mine, line({ session, server }, join(dir, name), false, { step: 'failed', text })];
  show();
}
const join = (dir: string, name: string) => `${dir.replace(/\/$/, '')}/${name}`;
function queue(at: Spot & { dir: string }, file: File, name: string, over: boolean, batch: Batch) {
  const { session, server, dir } = at, l = line({ session, server }, join(dir, name), false, { size: file.size });
  mine = [...mine, l];
  show();
  lanes.set(session, (lanes.get(session) ?? Promise.resolve()).then(() => up(at, l, file, name, over, batch)));
}
async function up(at: Spot & { dir: string }, l: Line, file: File, name: string, over: boolean, batch: Batch) {
  batch.left--;
  // Taken off the list while it waited
  if (!mine.some(m => m.id === l.id)) return;
  let id: string | undefined, lost = false;
  const again = () => { mine = mine.filter(m => m.id !== l.id); if (id) void call('move_clear', { id }).catch(() => {}); queue(at, file, name, over, { how: null, left: 1 }); };
  try {
    while (!id) {
      const r = await call('send_open', { session: at.session, dir: at.dir, name, size: file.size, over });
      id = r.id;
      if (!mine.some(m => m.id === l.id)) { if (id) await call('move_stop', { id }).then(() => call('move_clear', { id })); return; }
      if (!r.there) continue;
      const how = batch.how ?? await ask(at, name, file, r.there, batch);
      if (how === 'skip') { drop(l.id); return show(); }
      if (how === 'over') over = true; else name = other(name);
    }
    redo.set(id, again);
    drop(l.id);
    void poll();
    for (let k = 0; k === 0 || k < file.size; k += STEP) {
      const data = await coded(file.slice(k, k + STEP)).catch(e => { lost = true; throw e; });
      await call('send_data', { id, at: k, data });
    }
  } catch (e) {
    // From its first byte on the engine keeps the account of it. What went wrong on this side only the page can tell.
    if (id && lost) await call('move_stop', { id }).then(() => call('move_clear', { id })).catch(() => {});
    if (!id || lost) { drop(l.id); mine = [...mine, { ...l, path: join(at.dir, name), step: 'failed', text: lost ? 'Không đọc được file này trên máy bạn nữa: nó vừa bị đổi, bị xóa, hoặc đang bị chương trình khác khóa.' : why(e), again }]; show(); }
  }
  void poll();
}
const ask = (at: Spot & { dir: string }, name: string, file: File, there: Stat, batch: Batch) => new Promise<How>(ok => {
  const c: Clash = { name, dir: at.dir, server: at.server, mine: { size: file.size, when: Math.floor(file.lastModified / 1000) }, there, more: batch.left, answer: (how, all) => { if (all) batch.how = how; clashes = clashes.filter(x => x !== c); show(); ok(how); } };
  clashes = [...clashes, c];
  show();
});

/** Stops what moves, and takes what is over off the list. */
export function clear(m: Move) {
  const here = mine.some(x => x.id === m.id);
  if (here) drop(m.id); else if (under(m)) void call('move_stop', { id: m.id }).then(poll, () => {}); else { told = { ...told, moves: told.moves.filter(x => x.id !== m.id) }; void call('move_clear', { id: m.id }).catch(() => {}); }
  show();
}
export function tidy() {
  mine = mine.filter(under); told = { ...told, moves: told.moves.filter(under) };
  void call('move_clear', {}).catch(() => {});
  show();
}

// ---- Ports
export async function open(at: { session: string }, host: string, port: number, local?: number): Promise<Gate> {
  const g = await call('door_open', { session: at.session, host, port, local });
  if (!told.doors.some(x => x.id === g.id)) told = { ...told, doors: [...told.doors, g] };
  show(); void poll();
  return g;
}
export function shut(id: string) {
  told = { ...told, doors: told.doors.filter(g => g.id !== id) };
  void call('door_close', { id }).catch(() => {});
  show();
}
/** Which program of this computer understands what is behind a port. Nothing for those no browser can talk to. */
export function reads(port: number): 'http' | 'https' | 'rdp' | null {
  if (port === 3389) return /Windows/.test(navigator.userAgent) ? 'rdp' : null;
  if ([21, 22, 23, 25, 53, 88, 110, 111, 135, 139, 143, 389, 445, 465, 587, 636, 993, 995, 1433, 1521, 2049, 2379, 2380, 3268, 3269, 3306, 5432, 5672, 5900, 6379, 9042, 9092, 11211, 27017].includes(port)) return null;
  return String(port).endsWith('443') || [5986, 10250, 2376].includes(port) ? 'https' : 'http';
}
