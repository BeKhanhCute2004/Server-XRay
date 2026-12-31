/**
 * The only way to the engine: HTTP from the page of `xray open`, IPC in the desktop app.
 * A page that was merely saved to disk has no engine and shows what was recorded in it.
 */
import type { Action, Diff, Done, Entry, Flows, Gate, Info, News, OpenFile, Profile, Question, Saved, Snapshot } from './types';

type Ipc = { invoke: (cmd: string, args?: unknown) => Promise<unknown> };
export const ipc = (globalThis as { __TAURI_INTERNALS__?: Ipc }).__TAURI_INTERNALS__;
export const MODE: 'desktop' | 'web' | 'page' = ipc ? 'desktop' : globalThis.document?.documentElement.dataset.xray === 'web' ? 'web' : 'page';

/** `code` says what can be done about it; the text is for people. */
export class Fail extends Error {
  code: string;
  constructor(code: string, text: string) { super(text); this.code = code; }
}
export const why = (e: unknown) => (e instanceof Error ? e.message : String(e));

let key = '';
/** The server named on the command line, for `xray open SERVER` and for the desktop app. */
export let wanted: string | null = null;
/** What the desktop app remembers for the page, whose own memory ends with the window. */
export let choices: Record<string, string> = {};

/** Trades the one-time ticket behind the # for the key of this run, kept until this tab closes. */
export async function enter(): Promise<void> {
  if (ipc) ({ to: wanted, choices } = (await ipc.invoke('wanted')) as { to: string | null; choices: Record<string, string> });
  if (MODE !== 'web') return;
  const said = new URLSearchParams(location.hash.slice(1)), ticket = said.get('t');
  if (ticket) {
    wanted = said.get('to');
    history.replaceState(null, '', location.pathname);
    const r = await fetch('/api/enter', { method: 'POST', headers: { 'x-xray-ticket': ticket } });
    if (r.ok) sessionStorage.setItem('xray-key', (await r.json()).key);
  }
  key = sessionStorage.getItem('xray-key') ?? '';
  if (!key) throw new Fail('key', 'Đường dẫn này đã được dùng rồi. Chạy lại xray open để có đường dẫn mới.');
}

async function send(method: string, args: object): Promise<unknown> {
  if (ipc) {
    try { return await ipc.invoke('call', { method, args }); } catch (e) {
      const f = e as { code?: string; text?: string };
      throw new Fail(f.code ?? 'error', f.text ?? String(e));
    }
  }
  let r: Response;
  try { r = await fetch(`/api/${method}`, { method: 'POST', headers: { 'x-xray-key': key, 'content-type': 'application/json' }, body: JSON.stringify(args) }); } catch { throw new Fail('offline', 'Mất liên lạc với chương trình xray trên máy bạn. Nó còn đang chạy không?'); }
  const x = await r.json().catch(() => ({ code: 'error', error: `Lỗi ${r.status}` }));
  if (!r.ok) throw new Fail(x.code, x.error);
  return x;
}

/** Shows a question and waits for the answer; null when the person gives up. Set by the screen. */
type Asker = (q: Question) => Promise<string[] | null>;
let asker: Asker | null = null, early: (() => void)[] = [];
/** With null no one is there to ask; a question then waits for the next screen, since a server can answer before the page is drawn. */
export const setAsker = (f: Asker | null) => { asker = f; if (f) { early.forEach(go => go()); early = []; } };

type Step<T> = { ticket: string; ask: Question } | (T & { ask?: undefined });
/** A call that may come back with questions first, such as a password or a host key. */
export async function talk<T>(method: string, args: object, off?: AbortSignal): Promise<T> {
  let r = (await send(method, args)) as Step<T>;
  while (r.ask) {
    while (!asker) await new Promise<void>(go => early.push(go));
    const values = off?.aborted ? null : await asker(r.ask);
    if (!values) {
      void send('cancel', { ticket: r.ticket });
      throw new Fail('cancelled', 'Đã hủy.');
    }
    r = (await send('answer', { ticket: r.ticket, values })) as Step<T>;
  }
  return r;
}

// Several readings may find the line dead at once; the person is asked for one login only.
const again = new Map<string, Promise<unknown>>();
/** The server wants a login again, with a new one-time code for example. */
const relogin = (session: string) => {
  const p = again.get(session) ?? talk('relogin', { session }).finally(() => again.delete(session));
  again.set(session, p);
  return p;
};

type Calls = {
  hello: [object, Hello];
  profile_save: [Partial<Profile> & { to?: string }, { id: number }];
  profile_delete: [{ id: number }, object];
  lower: [{ session: string }, { session: Info }];
  disconnect: [{ session: string }, object];
  scan: [{ session: string; patient?: boolean; auto?: boolean }, Scan];
  look: [{ session: string; id: string; at?: string; raw?: boolean }, import('./types').Detail];
  targets: [object, { target: string; count: number; last: Entry }[]];
  history: [{ target: string }, Entry[]];
  snapshot: [{ id: number }, { entry: Entry; target: string; snapshot: Snapshot }];
  diff: [{ a: number | Snapshot; b: number | Snapshot }, Diff];
  snapshot_label: [{ id: number; label?: string; pinned?: boolean }, object];
  snapshot_delete: [{ id: number }, object];
  forget: [{ target: string }, object];
  journal: [{ target?: string }, Action[]];
  operate: [{ session: string; on: boolean; name?: string }, { session: Info }];
  act: [{ session: string; id: string; verb: string; command: string; guard?: string }, Done];
  file_open: [{ session: string; path: string }, OpenFile];
  file_save: [{ session: string; path: string; sum: string; text: string; keep?: boolean; copy?: boolean }, Saved];
  file_undo: [{ session: string; path: string }, Saved];
  shell_open: [{ session: string; cols: number; rows: number; folder?: string; inside?: string }, { id: string }];
  shell_read: [{ session: string; have: Record<string, number> }, News];
  shell_send: [{ session: string; id: string; text: string }, object];
  shell_size: [{ session: string; id: string; cols: number; rows: number }, object];
  shell_close: [{ session: string; id: string }, object];
  take: [{ session: string; path: string }, { id: string }];
  /** `there`: something with that name is there already, and `over` was not set. */
  send_open: [{ session: string; dir: string; name: string; size: number; over?: boolean }, { id?: string; there?: { size: number; when: number } }];
  send_data: [{ id: string; at: number; data: string }, object];
  flows: [object, Flows];
  move_stop: [{ id: string }, object];
  move_show: [{ id: string }, object];
  move_clear: [{ id?: string }, Flows];
  door_open: [{ session: string; host: string; port: number; local?: number }, Gate];
  door_close: [{ id: string }, object];
  door_show: [{ id: string; with: 'http' | 'https' | 'rdp' }, object];
};
export type Hello = {
  version: string; user: string; /** `target`: what past scans of it are filed under. */ profiles: (Profile & { target: string | null })[]; hosts: { name: string; host: string; user: string; port: number; target: string | null }[]; sessions: Info[];
  store: string | null; store_trouble: string | null;
};
/** `replaced`: a scan that showed the same and made way for this one. */
export type Scan = { /** null when it could not be saved, `trouble` says why */ id: number | null; trouble: string | null; target: string; snapshot: Snapshot; replaced: number | null; session: Info };

export async function call<M extends keyof Calls>(method: M, args: Calls[M][0]): Promise<Calls[M][1]> {
  try { return (await send(method, args)) as Calls[M][1]; } catch (e) {
    const session = (args as { session?: string }).session;
    if (!(e instanceof Fail) || e.code !== 'login' || !session) throw e;
    await relogin(session);
    return (await send(method, args)) as Calls[M][1];
  }
}
