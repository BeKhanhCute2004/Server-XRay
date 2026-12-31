import { call, type Scan } from './api';
import { gb } from './format';
import { chat, windows } from './names';
import type { Detail, Entry, Info, Session, Snapshot } from './types';

/** Where details come from: a recorded session, or the xray program on this computer. */
export type Asked = { at?: string; raw?: boolean; fresh?: boolean };
export type Source = {
  live: boolean; sample: boolean; name: string; snapshot: Snapshot;
  /** The open connection behind it. */
  info?: Info;
  /** Where past scans of the same server are, and which of them this is. */
  target?: string; scan?: number; entry?: Entry;
  /** An older scan that came along in the same file. */
  before?: Session['before'];
  /** What was on screen before someone looked back in time. */
  now?: Source;
  look: (id: string, o?: Asked) => Promise<Detail>;
  /** What is already here, so it can be shown without asking the server. */
  peek: (id: string) => Detail | null;
  kept: Map<string, Detail>;
  /** Read a while ago on a server that keeps changing, so worth reading again when someone comes back to it. */
  stale: (id: string) => boolean;
  /** patient: give every command on the server more time. auto: it follows something that was done, nobody asked for it. */
  rescan?: (o?: { patient?: boolean; auto?: boolean }) => Promise<Source>;
  /** The scan this one took the place of, because nothing had changed since. */
  replaced?: number | null;
  /** Something to tell the person as soon as it opens. */
  said?: string;
};

const KINDS = ['port', 'peer', 'service', 'container', 'process', 'volume', 'mount'];
export function isSnapshot(x: any): x is Snapshot {
  return x?.schema === 3 && Array.isArray(x.nodes) && Array.isArray(x.edges) && x.host && Array.isArray(x.health?.findings) && x.groups
    && x.nodes.every((n: any) => typeof n.id === 'string' && KINDS.includes(n.kind) && typeof n.label === 'string' && n.detail && Array.isArray(n.members))
    && Array.isArray(x.host.core_pct) && Array.isArray(x.host.nics) && Array.isArray(x.host.disks);
}

export async function unpack(url: string): Promise<Session> {
  const raw = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), c => c.charCodeAt(0));
  return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
}
/** A file made by "Lưu ra file", xray scan or xray record. */
export async function openFile(f: File): Promise<Source> {
  try {
    const b = await (f.name.endsWith('.gz') ? new Response(f.stream().pipeThrough(new DecompressionStream('gzip'))) : f).arrayBuffer(), [m, n] = new Uint8Array(b);
    // The ">" of PowerShell writes UTF-16.
    const x = JSON.parse(new TextDecoder(m === 0xff && n === 0xfe ? 'utf-16le' : 'utf-8').decode(b));
    const session: Session = isSnapshot(x) ? { schema: 3, snapshot: x } : x;
    if (isSnapshot(session.snapshot)) return recorded(session, false);
  } catch { /* said below */ }
  throw new Error('File này không phải kết quả của xray scan hay xray record, hoặc do bản xray cũ tạo ra. Hãy quét lại bằng bản mới.');
}

/** With what rights it was read, for saying what would help. */
export const rights = (x: Source) => ({ root: x.info?.root, windows: windows(x.snapshot) });

/** The place was not recorded. */
export class Absent extends Error {}

/** Things the scan already knows completely, so nothing has to be read again. */
function local(id: string, s: Snapshot): Detail | null {
  const n = s.nodes.find(x => x.id === id);
  if (!n || (n.kind !== 'process' && id !== 'peer:others')) return null;
  const base = { id, kind: 'proc', title: n.label, taken_at: s.host.now || s.taken_at, took_ms: 0, found: true, notes: [] };
  if (id === 'peer:others') return { ...base, facts: [{ label: 'Kết nối', value: chat(n) }], parts: [] };
  return {
    ...base,
    facts: [{ label: 'Số tiến trình', value: n.detail.processes ?? String(n.members.length) }, { label: 'RAM', value: n.detail.memory ?? '' }, { label: 'CPU', value: n.detail.cpu ?? '' }, { label: 'Lệnh', value: n.detail.command ?? '' }],
    parts: [{
      id: 'procs', title: 'Tiến trình', status: 'ok', command: windows(s) ? `Get-Process ${n.label.replace(/\.exe$/, '')}` : `ps -C ${n.label} -o pid,user,rss,args`,
      table: { columns: ['Tên', 'PID', 'User', 'RAM', 'CPU'], rows: n.members.map(m => ({ cells: [m.name, String(m.pid), m.user, gb(m.rss_kb), `${m.cpu}%`], link: `pid:${m.pid}`, weight: m.rss_kb * 1024, tag: m.state })) },
    }],
  };
}

export function recorded(x: Session, sample: boolean): Source {
  const kept = new Map(Object.entries(x.details ?? {}));
  return {
    live: false, sample, name: x.target ?? x.snapshot.host.hostname, snapshot: x.snapshot, before: x.before, kept, stale: () => false,
    peek: id => kept.get(id) ?? local(id, x.snapshot),
    look: async (id, o) => {
      const d = kept.get(id) ?? local(id, x.snapshot);
      if (!d || o?.raw || (o?.at !== undefined && o.at !== String(d.parts.find(p => p.text)?.text?.page))) throw new Absent();
      return d;
    },
  };
}

/** A server that is connected: reads each place when someone goes there. */
export function live(got: Scan, kept = new Map<string, Detail>()): Source {
  const s = got.snapshot, info = got.session, read = new Map<string, number>(), open = new Map<string, Promise<Detail>>();
  // Measuring and searching walk through many files, so those are repeated only when asked for.
  const stale = (id: string) => !/^(size|big|grep):/.test(id) && !local(id, s) && Date.now() - (read.get(id) ?? 0) > 30_000;
  return {
    live: true, sample: false, name: info.name, snapshot: s, info, target: got.target, scan: got.id ?? undefined, said: got.trouble ?? undefined, replaced: got.replaced, kept, stale,
    peek: id => kept.get(id) ?? local(id, s),
    look: async (id, o = {}) => {
      const mine = local(id, s), plain = o.at === undefined && !o.raw;
      if (mine) return mine;
      if (plain && !o.fresh && kept.has(id) && !stale(id)) return kept.get(id)!;
      const args = { session: info.id, id, at: o.at, raw: o.raw }, name = JSON.stringify(args);
      const wait = open.get(name) ?? call('look', args).finally(() => open.delete(name));
      open.set(name, wait);
      const d = await wait;
      if (plain) { kept.set(id, d); read.set(id, Date.now()); }
      return d;
    },
    // What was read before stays searchable and savable; it is read again on the next visit.
    rescan: async (o = {}) => live(await call('scan', { session: info.id, ...o }), kept),
  };
}

/** A past scan: the whole picture, but nothing that was read closely. */
export function past(entry: Entry, target: string, snapshot: Snapshot): Source {
  return { ...recorded({ schema: 3, target: entry.hostname, snapshot }, false), target, scan: entry.id, entry };
}
