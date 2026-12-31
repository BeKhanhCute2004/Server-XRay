import type { Detail, Snapshot, XNode } from './types';

/** What each kind of place is called. Ids are "kind:argument". */
export const PLACE: Record<string, string> = {
  dir: 'Thư mục', file: 'File', mnt: 'Phân vùng', svc: 'Service', ctr: 'Container', pid: 'Tiến trình', proc: 'Nhóm tiến trình', port: 'Port', peer: 'Máy kết nối',
  grep: 'Tìm chữ', nic: 'Card mạng', net: 'Mạng', disk: 'Ổ đĩa', cpu: 'CPU', mem: 'RAM', os: 'Hệ điều hành', kube: 'Kubernetes', case: 'Điều tra', diff: 'So sánh',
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
  // The address of a Service says little, its name says all.
  if (k === 'peer') return s.nodes.find(n => n.id === id)?.detail.service ?? a;
  if (k === 'ctr' && a.includes('/')) return s.nodes.find(n => n.id === id)?.label ?? podName(a);
  return a || (PLACE[k] ?? id);
}
/** "shop/web-7dc654f49b-2xqnw/web" is a container of a pod: its own name, or that of the pod when it has none yet. */
export const podName = (a: string) => { const [, pod, name] = a.split('/'); return name || pod; };

/** Everything that was typed may stand for, the likeliest first, because that is what Enter opens. `hits` are the items of the scan that mention it. */
export function meant(typed: string, hits: string[], live: boolean, read: (id: string) => boolean): string[] {
  const t = typed.trim(), whole: string[] = [], add = (id: string, fits = true) => { if (live ? fits : read(id)) whole.push(id); };
  if (t.startsWith('/')) { const folder = t.endsWith('/'); add(`dir:${t.length > 1 ? t.replace(/\/$/, '') : t}`, folder); add(`file:${t}`, !folder); }
  if (/^\d+$/.test(t)) add(`pid:${t}`);
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(t)) add(`peer:${t}`);
  // A bare number is a port before it is a process.
  return [...new Set([...hits.filter(id => id.startsWith('port:') && id.endsWith(`:${t}`)), ...whole, ...hits])];
}

/** Turns an item of the scan into the place that shows it closely. */
export function placeOf(id: string, s: Snapshot): string {
  const n = s.nodes.find(x => x.id === id), path = n?.detail.path;
  if (n?.kind === 'volume' && path) return `${/\.\w+$/.test(path) ? 'file' : 'dir'}:${path}`;
  if (n?.kind === 'process' && n.members.length === 1) return `pid:${n.members[0].pid}`;
  return id;
}

/** Nothing was read there, because it lies on a share over the network that gives no answer, or only an error. */
export const dead = (d: Detail) => d.parts.some(p => p.id === 'stuck' || p.id === 'why');
export const isShare = (m?: XNode) => m?.detail.server !== undefined;
/** How full a mount is, or why nobody knows. */
export const room = (m: XNode) => m.detail.problem ?? `${m.detail.size ? `${m.detail.used} của ${m.detail.size}` : 'không rõ dung lượng'}${m.detail.read_only === 'yes' ? ', chỉ đọc' : ''}`;
/** Shares over the network lie on no drive of this server, so they stand together. */
export const NET = '~';
export const drives = (m: XNode) => (m.detail.disks ?? m.detail.disk ?? (isShare(m) ? NET : '')).split(', ');
/** Drives by name, then the shares, then what lies on none that is known. */
export const byDrive = (a: string, b: string) => Number(a === '') - Number(b === '') || Number(a === NET) - Number(b === NET) || a.localeCompare(b);

/** What goes on with a machine at the other end. It may have hung up already, or never have answered. */
export const chat = (n: XNode) => {
  const d = n.detail;
  return [d.unanswered && `${d.unanswered} lần gọi không ai trả lời`, d.connections && `${d.connections} kết nối`, !d.connections && d.recent && `vừa gọi ${d.recent} lần`].filter(Boolean).join(', ') || 'vừa ghé qua';
};
/** What the scan said about a node, for the small box that follows the mouse. */
export function tip(n: XNode): string {
  const d = n.detail;
  const say: Record<string, (string | undefined | false)[]> = {
    port: [d.address && `nghe ở ${d.address}`, d.connections && `${d.connections} kết nối`, d.waiting && `hàng chờ ${d.waiting}`],
    peer: [chat(n)],
    service: [d.description, d.memory && `RAM ${d.memory}, CPU ${d.cpu}`],
    container: [d.namespace && `namespace ${d.namespace}`, d.image, d.status, d.memory && `RAM ${d.memory}, CPU ${d.cpu}`],
    process: [d.memory && `RAM ${d.memory}, CPU ${d.cpu}`],
    volume: [d.path],
    mount: [isShare(n) && `ổ mạng ${d.device}`, d.problem || !d.size ? room(n) : `đã dùng ${d.used} của ${d.size}`, d.read_only === 'locked' ? 'bị khóa ghi' : d.read_only ? 'chỉ đọc' : ''],
  };
  return [n.label, ...say[n.kind].filter(Boolean)].join('\n');
}
