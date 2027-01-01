import type { Detail, Nic, Snapshot, XNode } from './types';
import { plain } from './words';

/** What each kind of place is called. Ids are "kind:argument". */
export const PLACE: Record<string, string> = {
  dir: 'Thư mục', file: 'File', mnt: 'Phân vùng', svc: 'Service', ctr: 'Container', pid: 'Tiến trình', proc: 'Nhóm tiến trình', port: 'Port', peer: 'Máy kết nối',
  grep: 'Tìm chữ', evt: 'Event Log', nic: 'Card mạng', net: 'Mạng', disk: 'Ổ đĩa', cpu: 'CPU', mem: 'RAM', os: 'Hệ điều hành', kube: 'Kubernetes', case: 'Điều tra', diff: 'So sánh',
};
export const split = (id: string): [string, string] => { const i = id.indexOf(':'); return i < 0 ? [id, ''] : [id.slice(0, i), id.slice(i + 1)]; };
/** A search is "grep:<path>\n<text>". */
export const needle = (a: string): [string, string] => { const i = a.lastIndexOf('\n'); return [a.slice(0, i), a.slice(i + 1)]; };
/** Bytes that are not valid text travel as private characters; people see a question mark. */
export const clean = (s: string) => s.replace(/[\u{10fe00}-\u{10feff}]/gu, '\ufffd');

export const windows = (s: Snapshot) => s.host.system === 'windows';
/** Paths of Windows are kept as "C:/inetpub/logs" and written "C:\inetpub\logs" where people read them. */
const drive = (p: string) => /^[A-Za-z]:(\/|$)/.test(p);
/** A path cut down in its middle: how it ends is what tells it from its neighbours. */
export function brief(path: string, max: number): string {
  const sep = path.includes('\\') ? '\\' : '/', all = path.split(sep);
  if (path.length <= max || all.length < 4) return path;
  let end = all.at(-1)!;
  for (let i = all.length - 2; i > 0 && all[0].length + end.length + all[i].length + 4 <= max; i--) end = `${all[i]}${sep}${end}`;
  return `${all[0]}${sep}…${sep}${end}`;
}
/** The address a card of the network is known by: one of IPv4 before one that only counts on its own cable */
export const mainIp = (n: Nic) => (n.addresses.find(a => !a.includes(':')) ?? n.addresses.find(a => !a.startsWith('fe80')) ?? n.addresses[0] ?? '').replace(/\/\d+$/, '');
export const written = (p: string) => (drive(p) ? clean(p).replaceAll('/', '\\') : clean(p));
/** Windows counts its drives: "disk0" is "Ổ 0" there. Linux names them. */
export const diskName = (name: string) => name.replace(/^disk(\d+)$/, 'Ổ $1');
/** What was typed or found in a text, the way paths are kept: "/etc/hosts", "C:\inetpub" and "c:/inetpub" are whole paths, others are not. */
export const whole = (t: string): string | null => {
  if (!/^[A-Za-z]:([\\/]|$)/.test(t)) return t.startsWith('/') ? t : null;
  return `${t[0].toUpperCase()}:/${t.slice(2).replace(/[\\/]+/g, '/').slice(1)}`;
};
/** The folder a path lies in. On Windows the drives lie side by side in "/". */
export const above = (p: string): string => {
  const up = p.replace(/\/$/, '').replace(/\/[^/]*$/, '');
  return drive(p) ? (/^[A-Za-z]:\/?$/.test(p) ? '/' : up.length === 2 ? `${up}/` : up) : up || '/';
};
/** The folder a volume begins with: "C:/" for "C:", itself on Linux. */
export const rootOf = (mount: string) => (/^[A-Za-z]:$/.test(mount) ? `${mount}/` : mount);
/** Paths and addresses inside a text. Windows lets a path hold spaces, which shows only where it stands between quotes. */
export const PLACES = /((?<![\w./:~-])\/(?:[\w.@+~-]+\/)*[\w.@+~-]*[\w@+~-]\/?|(?<=")[A-Za-z]:\\[^"<>|*?\r\n]+(?=")|(?<![\w"])[A-Za-z]:\\(?:[^\s/:*?"'<>|,;()[\]]*[^\s/:*?"'<>|,;()[\].])?)|(?<![\d.])((?:\d{1,3}\.){3}\d{1,3})(?![\d.]*\d)/g;
/** A path found in a text of this server, the way it is kept. Null for what only looks like one there: a web address on Windows, for example. */
export const pointed = (found: string, win: boolean): string | null => {
  const p = whole(found);
  return p && drive(p) === win && p !== '/' ? p.replace(/([^:])\/$/, '$1') : null;
};
/** Of a path only its last name, of a drive the drive. */
export const last = (p: string) => written(p.replace(/\/$/, '').split('/').pop() ?? '');

/** The container whose files live under /proc/PID/root */
export const inside = (path: string, s: Snapshot): { box: XNode; path: string; top: string } | null => {
  const m = /^\/proc\/(\d+)\/root(\/.*)?$/.exec(path), box = m && s.nodes.find(n => n.kind === 'container' && n.members.some(x => x.pid === Number(m[1])));
  return m && box ? { box, path: m[2] || '/', top: `/proc/${m[1]}/root` } : null;
};

export function nameOf(id: string, s: Snapshot): string {
  const [k, a] = split(id);
  if (k === 'grep') { const [path, text] = needle(a); return `"${text}" trong ${nameOf(`dir:${path}`, s)}`; }
  if (k === 'dir' || k === 'file' || k === 'mnt') {
    if (a === '/' && windows(s)) return 'Các ổ đĩa';
    const c = inside(a, s);
    return c ? clean(`${c.box.label}:${c.path}`) : written(a);
  }
  if (k === 'pid') { const m = s.nodes.flatMap(n => n.members).find(m => String(m.pid) === a); return m ? `${m.name} (${a})` : `PID ${a}`; }
  if (k === 'port') { const [proto, , ...p] = a.split(':'); return `Port ${p.at(-1)}${proto === 'udp' ? ' udp' : ''}`; }
  if (k === 'svc') return s.nodes.find(n => n.id === id)?.label ?? a.replace(/\.service$/, '');
  if (k === 'disk') return diskName(a);
  if (k === 'evt') return a ? `Log ${a.replace(/^Microsoft-Windows-/, '')}` : 'Event Log';
  // The address of a Service says little, its name says all.
  if (k === 'peer') return s.nodes.find(n => n.id === id)?.detail.service ?? a;
  if (k === 'ctr' && a.includes('/')) return s.nodes.find(n => n.id === id)?.label ?? podName(a);
  return a || (PLACE[k] ?? id);
}
/** "shop/web-7dc654f49b-2xqnw/web" is a container of a pod: its own name, or that of the pod when it has none yet. */
export const podName = (a: string) => { const [, pod, name] = a.split('/'); return name || pod; };

const CALLED: [RegExp, XNode['kind']][] = [[/^(port|cổng|cong)[\s:]+(\S.*)$/i, 'port'], [/^(pid|process|tiến trình|tien trinh)[\s:]+(\S.*)$/i, 'process'], [/^(service|dịch vụ|dich vu)[\s:]+(\S.*)$/i, 'service'], [/^(container)[\s:]+(\S.*)$/i, 'container']];
/** Drives and network cards are known to the scan without being items of it. The name typed in full comes first, then what starts with it. */
export function parts(typed: string, s: Snapshot): { id: string; whole: boolean }[] {
  const t = plain(typed.trim());
  if (t.length < 2) return [];
  const all = [...s.host.disks.map(d => ({ id: `disk:${d.name}`, names: [d.name, diskName(d.name)] })), ...s.host.nics.map(n => ({ id: `nic:${n.name}`, names: [n.name] }))].map(x => ({ id: x.id, names: x.names.map(plain) }));
  return all.filter(x => x.names.some(n => n.startsWith(t))).map(x => ({ id: x.id, whole: x.names.includes(t) })).sort((a, b) => Number(b.whole) - Number(a.whole));
}
/** People also say what a thing is: "port 22", "service nginx". Then only things of that kind are meant, by the name that follows. */
export function called(typed: string): { text: string; kind?: XNode['kind'] } {
  const t = typed.trim();
  for (const [form, kind] of CALLED) { const m = t.match(form); if (m) return { text: m[2], kind }; }
  return { text: t };
}
/** Everything that was typed may stand for, the likeliest first, because that is what Enter opens. `hits` are the items of the scan that mention it. */
export function meant(typed: string, hits: string[], live: boolean, read: (id: string) => boolean): string[] {
  const t = typed.trim(), full: string[] = [], add = (id: string, fits = true) => { if (live ? fits : read(id)) full.push(id); }, path = whole(t);
  if (path) { const folder = path.endsWith('/'); add(`dir:${path.length > 1 && !/^.:\/$/.test(path) ? path.replace(/\/$/, '') : path}`, folder); add(`file:${path}`, !folder); }
  if (/^\d+$/.test(t)) add(`pid:${t}`);
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(t)) add(`peer:${t}`);
  // A bare number is a port before it is a process.
  return [...new Set([...hits.filter(id => id.startsWith('port:') && id.endsWith(`:${t}`)), ...full, ...hits])];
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
/** The folder somebody is in when looking at this place: where a terminal starts, and where a file goes. */
export const folderOf = (d: Detail, win: boolean): string | null => {
  const [kind, arg] = split(d.id);
  if (!d.found || dead(d) || (arg === '/' && win)) return null;
  return kind === 'dir' ? arg : kind === 'mnt' ? rootOf(arg) : kind === 'file' ? above(arg) : null;
};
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
    port: [d.address && `nghe ở ${d.address}`, d.firewall, d.connections && `${d.connections} kết nối`, d.waiting && `hàng chờ ${d.waiting}`],
    peer: [chat(n)],
    service: [d.description, d.memory && `RAM ${d.memory}, CPU ${d.cpu}`],
    container: [d.namespace && `namespace ${d.namespace}`, d.image, d.status, d.memory && `RAM ${d.memory}, CPU ${d.cpu}`],
    process: [d.memory && `RAM ${d.memory}, CPU ${d.cpu}`],
    volume: [d.path],
    mount: [isShare(n) && `ổ mạng ${d.device}`, d.problem || !d.size ? room(n) : `đã dùng ${d.used} của ${d.size}`, d.read_only === 'locked' ? 'bị khóa ghi' : d.read_only ? 'chỉ đọc' : ''],
  };
  return [n.label, ...say[n.kind].filter(Boolean)].join('\n');
}
