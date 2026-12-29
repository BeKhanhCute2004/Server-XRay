import { gb } from './format';
import type { Detail, Session, Snapshot, XNode } from './types';

/** Where details come from: a recorded session, or the xray program on this computer. */
export type Asked = { at?: string; raw?: boolean; fresh?: boolean };
export type Source = {
  live: boolean; sample: boolean; name: string; snapshot: Snapshot;
  look: (id: string, o?: Asked) => Promise<Detail>;
  /** What is already here, so it can be shown without asking the server. */
  peek: (id: string) => Detail | null;
  kept: Map<string, Detail>;
  /** Read a while ago on a server that keeps changing, so worth reading again when someone comes back to it. */
  stale: (id: string) => boolean;
  /** patient: give every command on the server more time. */
  rescan?: (patient?: boolean) => Promise<Source>;
};

const KINDS = ['port', 'peer', 'service', 'container', 'process', 'volume', 'mount'];
export function isSnapshot(x: any): x is Snapshot {
  return x?.schema === 3 && Array.isArray(x.nodes) && Array.isArray(x.edges) && x.host && x.health && x.groups
    && x.nodes.every((n: any) => typeof n.id === 'string' && KINDS.includes(n.kind) && typeof n.label === 'string' && n.detail && Array.isArray(n.members))
    && Array.isArray(x.host.core_pct) && Array.isArray(x.host.nics) && Array.isArray(x.host.disks);
}

export class Absent extends Error {}

/** Things the scan already knows completely, so nothing has to be read again. */
function local(id: string, s: Snapshot): Detail | null {
  const n = s.nodes.find(x => x.id === id);
  if (!n || (n.kind !== 'process' && id !== 'peer:others')) return null;
  const base = { id, kind: 'proc', title: n.label, taken_at: s.host.now || s.taken_at, took_ms: 0, found: true, notes: [] };
  if (id === 'peer:others') return { ...base, facts: [{ label: 'Kết nối', value: n.detail.connections ?? '' }], parts: [] };
  return {
    ...base,
    facts: [{ label: 'Số tiến trình', value: n.detail.processes ?? String(n.members.length) }, { label: 'RAM', value: n.detail.memory ?? '' }, { label: 'CPU', value: n.detail.cpu ?? '' }, { label: 'Lệnh', value: n.detail.command ?? '' }],
    parts: [{
      id: 'procs', title: 'Tiến trình', status: 'ok', command: `ps -C ${n.label} -o pid,user,rss,args`,
      table: { columns: ['Tên', 'PID', 'User', 'RAM', 'CPU'], rows: n.members.map(m => ({ cells: [m.name, String(m.pid), m.user, gb(m.rss_kb), `${m.cpu}%`], link: `pid:${m.pid}`, weight: m.rss_kb * 1024, tag: m.state })) },
    }],
  };
}

export function recorded(x: Session, sample: boolean): Source {
  const kept = new Map(Object.entries(x.details ?? {}));
  return {
    live: false, sample, name: x.target ?? x.snapshot.host.hostname, snapshot: x.snapshot, kept, stale: () => false,
    peek: id => kept.get(id) ?? local(id, x.snapshot),
    look: async (id, o) => {
      const d = kept.get(id) ?? local(id, x.snapshot);
      if (!d || o?.raw || (o?.at !== undefined && o.at !== String(d.parts.find(p => p.text)?.text?.page))) throw new Absent();
      return d;
    },
  };
}

/** xray open passes its key after the #, so it never appears in a request line or a log. */
export function liveKey(): string | null {
  if (!['127.0.0.1', 'localhost'].includes(location.hostname)) return null;
  const m = /[#&]k=([0-9a-f]{32})/.exec(location.hash);
  if (m) {
    sessionStorage.setItem('xray-key', m[1]);
    history.replaceState(null, '', location.pathname);
  }
  return m?.[1] ?? sessionStorage.getItem('xray-key');
}

export async function connect(key: string, patient = false, kept = new Map<string, Detail>()): Promise<Source> {
  const get = async (path: string) => {
    let r: Response;
    try { r = await fetch(path, { headers: { 'x-xray-key': key } }); } catch { throw new Error('Mất liên lạc với chương trình xray trên máy bạn. Nó còn đang chạy không?'); }
    const x = await r.json().catch(() => ({ error: `Lỗi ${r.status}` }));
    if (!r.ok) throw new Error(x.error);
    return x;
  };
  const x: Session = await get(`/api/scan${patient ? '?patient=true' : ''}`);
  const read = new Map<string, number>(), open = new Map<string, Promise<Detail>>();
  // Measuring and searching walk through many files, so those are repeated only when asked for.
  const stale = (id: string) => !/^(size|big|grep):/.test(id) && !local(id, x.snapshot) && Date.now() - (read.get(id) ?? 0) > 30_000;
  return {
    live: true, sample: false, name: x.target ?? x.snapshot.host.hostname, snapshot: x.snapshot, kept, stale,
    peek: id => kept.get(id) ?? local(id, x.snapshot),
    look: async (id, o = {}) => {
      const mine = local(id, x.snapshot), plain = o.at === undefined && !o.raw;
      if (mine) return mine;
      if (plain && !o.fresh && kept.has(id) && !stale(id)) return kept.get(id)!;
      const q = new URLSearchParams({ id });
      if (o.at !== undefined) q.set('at', o.at);
      if (o.raw) q.set('raw', 'true');
      const path = `/api/look?${q}`, wait = open.get(path) ?? get(path).finally(() => open.delete(path));
      open.set(path, wait);
      const d = await wait;
      if (plain) { kept.set(id, d); read.set(id, Date.now()); }
      return d;
    },
    // What was read before stays searchable and savable; it is read again on the next visit.
    rescan: more => connect(key, more, kept),
  };
}

// ---- Names

export const PLACE: Record<string, string> = {
  dir: 'Thư mục', file: 'File', mnt: 'Phân vùng', svc: 'Service', ctr: 'Container', pid: 'Tiến trình', proc: 'Nhóm tiến trình', port: 'Port', peer: 'Máy kết nối',
  grep: 'Tìm chữ', nic: 'Card mạng', net: 'Mạng', disk: 'Ổ đĩa', cpu: 'CPU', mem: 'RAM', os: 'Hệ điều hành', case: 'Điều tra',
};
export const split = (id: string): [string, string] => { const i = id.indexOf(':'); return i < 0 ? [id, ''] : [id.slice(0, i), id.slice(i + 1)]; };
/** A search is "grep:<path>\n<text>". */
export const needle = (a: string): [string, string] => { const i = a.lastIndexOf('\n'); return [a.slice(0, i), a.slice(i + 1)]; };
/** Bytes that are not valid text travel as private characters; people see a question mark. */
export const clean = (s: string) => s.replace(/[\u{10fe00}-\u{10feff}]/gu, '\ufffd');

/** The container whose files live under /proc/PID/root */
export const inside = (path: string, s: Snapshot): { box: XNode; path: string; top: string } | null => {
  const m = /^\/proc\/(\d+)\/root(\/.*)?$/.exec(path), box = m && s.nodes.find(n => n.kind === 'container' && n.members.some(x => x.pid === Number(m[1])));
  return m && box ? { box, path: m[2] || '/', top: `/proc/${m[1]}/root` } : null;
};

export function nameOf(id: string, s: Snapshot): string {
  const [k, a] = split(id);
  if (k === 'grep') { const [path, text] = needle(a); return `"${text}" trong ${nameOf(`dir:${path}`, s)}`; }
  if (k === 'dir' || k === 'file' || k === 'mnt') {
    const c = inside(a, s);
    return clean(c ? `${c.box.label}:${c.path}` : a);
  }
  if (k === 'pid') { const m = s.nodes.flatMap(n => n.members).find(m => String(m.pid) === a); return m ? `${m.name} (${a})` : `PID ${a}`; }
  if (k === 'port') { const [proto, , ...p] = a.split(':'); return `Port ${p.at(-1)}${proto === 'udp' ? ' udp' : ''}`; }
  if (k === 'svc') return a.replace(/\.service$/, '');
  return a || (PLACE[k] ?? id);
}

/** Turns an item of the scan into the place that shows it closely. */
export function placeOf(id: string, s: Snapshot): string {
  const n = s.nodes.find(x => x.id === id), path = n?.detail.path;
  if (n?.kind === 'volume' && path) return `${/\.\w+$/.test(path) ? 'file' : 'dir'}:${path}`;
  if (n?.kind === 'process' && n.members.length === 1) return `pid:${n.members[0].pid}`;
  return id;
}

/** What the scan said about a node, for the small box that follows the mouse. */
export function tip(n: XNode): string {
  const d = n.detail;
  const say: Record<string, (string | undefined)[]> = {
    port: [d.address && `nghe ở ${d.address}`, d.connections && `${d.connections} kết nối`],
    peer: [`${d.connections} kết nối`],
    service: [d.description, d.memory && `RAM ${d.memory}, CPU ${d.cpu}`],
    container: [d.image, d.status, d.memory && `RAM ${d.memory}, CPU ${d.cpu}`],
    process: [d.memory && `RAM ${d.memory}, CPU ${d.cpu}`],
    volume: [d.path],
    mount: [`đã dùng ${d.used} của ${d.size}`],
  };
  return [n.label, ...say[n.kind].filter(Boolean)].join('\n');
}
