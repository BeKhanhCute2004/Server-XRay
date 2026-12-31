import { gb, span } from './format';
import { type Line as Step, compare } from './lines';
import { anyCopy, inPod, roams } from './pods';
import type { Detail, Fact, Part, Row, Snapshot, Table, XNode } from './types';

/**
 * Two servers side by side. What is read comes as tables whose first cell names the thing (see look/cmp.rs), so the lines of both can stand
 * next to each other. Nothing is read before somebody opens its topic.
 */

export type Topic = { id: string; title: string; hint: string; team: string; /** What to say of a server that has nothing of the kind */ without?: string };
export const TOPICS: Topic[] = [
  { id: 'os', title: 'Hệ điều hành', hint: 'bản, kernel, múi giờ, đồng bộ giờ, tham số khởi động', team: 'Máy' },
  { id: 'hw', title: 'Phần cứng và ổ đĩa', hint: 'CPU, RAM, phân vùng và tùy chọn mount', team: 'Máy' },
  { id: 'kernel', title: 'Tham số kernel', hint: 'sysctl, giới hạn, THP, module', team: 'Máy' },
  { id: 'pkgs', title: 'Phần mềm đã cài', hint: 'gói, snap, nguồn cài đặt, đồ cài tay', team: 'Phần mềm' },
  { id: 'units', title: 'Service', hint: 'có tự chạy không, đang chạy không', team: 'Phần mềm' },
  { id: 'ctrs', title: 'Container', hint: 'image, biến môi trường, volume, giới hạn', team: 'Phần mềm', without: 'không có Docker hay Podman' },
  { id: 'kube', title: 'Kubernetes', hint: 'kubelet, nhãn và taint, pod trên node, image', team: 'Phần mềm', without: 'không phải node Kubernetes' },
  { id: 'cron', title: 'Lịch chạy', hint: 'cron và systemd timer', team: 'Phần mềm' },
  { id: 'ports', title: 'Port đang mở', hint: 'mở cho ai, chương trình nào', team: 'Mạng' },
  { id: 'net', title: 'Mạng và DNS', hint: 'đường đi, DNS, /etc/hosts, MTU', team: 'Mạng' },
  { id: 'fw', title: 'Tường lửa', hint: 'nft, iptables, ufw', team: 'Mạng', without: 'không có nftables, iptables hay ufw' },
  { id: 'users', title: 'Người dùng và quyền', hint: 'tài khoản, nhóm, sudo, khóa SSH', team: 'Ai vào được' },
  { id: 'ssh', title: 'Cách đăng nhập SSH', hint: 'cấu hình đang có hiệu lực của sshd', team: 'Ai vào được' },
  { id: 'tree', title: 'File và thư mục', hint: 'so từng file trong một thư mục', team: 'File' },
];
export const topicOf = (id: string) => TOPICS.find(t => t.id === id);
/** Nobody has to see the topic of Kubernetes between two machines that have nothing to do with it. */
export const fits = (id: string, both: (Snapshot | null | undefined)[]) => id !== 'kube' || both.some(s => s?.nodes.some(inPod));

/** Which topics answer one question, in the order they are worth looking at. */
export type Kit = { id: string; title: string; hint: string; topics: string[]; folders: string[]; mine?: boolean };
export const KITS: Kit[] = [
  { id: 'all', title: 'Mọi chủ đề', hint: 'tự chọn, mở tới đâu đọc tới đó', topics: TOPICS.map(t => t.id), folders: ['/etc'] },
  { id: 'sick', title: 'Một máy chạy, một máy lỗi', hint: 'tìm chỗ khác nhau gây ra lỗi', topics: ['units', 'ports', 'ctrs', 'kube', 'pkgs', 'tree', 'net', 'fw', 'os', 'kernel', 'hw'], folders: ['/etc'] },
  { id: 'move', title: 'Chuyển sang máy mới', hint: 'máy mới còn thiếu gì so với máy cũ', topics: ['pkgs', 'units', 'ctrs', 'cron', 'users', 'hw', 'ports', 'net', 'fw', 'tree'], folders: ['/etc', '/usr/local', '/opt'] },
  { id: 'twins', title: 'Hai máy phải giống nhau', hint: 'các node trong một cụm', topics: ['os', 'pkgs', 'units', 'ctrs', 'kube', 'kernel', 'cron', 'ports', 'fw', 'users', 'ssh', 'tree', 'hw'], folders: ['/etc'] },
  { id: 'safe', title: 'Bảo mật', hint: 'ai vào được, qua đâu, bằng cách nào', topics: ['users', 'ssh', 'fw', 'ports', 'cron', 'tree', 'pkgs'], folders: ['/etc/ssh', '/etc/sudoers.d'] },
];

/** `calm`: different, but by nature or from one minute to the next, so nobody has to look. `veiled`: a secret, or something that one side may not read, so nobody can tell. */
export type How = 'same' | 'diff' | 'a' | 'b' | 'calm' | 'veiled';
/** One line over both panes. `cols`: the cells that differ. */
export type Line = { key: string; a?: Row; b?: Row; how: How; cols: number[]; /** A folder that only one side has: how much is in it. */ inner?: number };
/** Lines of two texts that stand opposite each other */
export type Text = { how: How; a?: string; b?: string; na?: number; nb?: number };
export type Group = {
  id: string; title: string; columns: string[]; lines: Line[]; text?: Text[]; command: string;
  /** A text that only this side has: one difference, however long it is. */ solo?: 'a' | 'b';
  /** How reading went on each side; "ok" when everything was seen. */ lack: [string, string];
  /** Too many files for one look: only names up to this one are compared. */ upto?: string;
  /** What the server said about reading it. */ notes: [string[], string[]]; /** The whole thing is not there, like a folder that only one of them has. */ gone: [boolean, boolean];
};

/** What the server's reader writes where something could not be read (HIDDEN in cmp.rs) */
export const UNREAD = '?';
const MASK = '***', MOST_FILES = 12_000;
/** Marks of the server's reader that make a difference of no interest */
const CALM = new Set(['own', 'live', 'auto']);
/** `idle`: a unit that only waits for others. Whether it is there depends on the release, so it counts only where both have it. */
const alone = (r: Row): boolean => CALM.has(r.tag ?? '') || r.tag === 'idle';

/** How each of the two is called: by its name and its addresses. A setting in which each machine names itself says the same on both. */
export type Selves = [RegExp | null, RegExp | null];
export const selves = (a: Snapshot, b: Snapshot): Selves => [a, b].map(({ host: h }) => {
  const all = [...new Set([h.hostname, h.hostname.split('.')[0], ...(h.addresses ?? [])])].filter(x => x.length > 1 && !/^(127\.|::1$|localhost$)/.test(x)).sort((x, y) => y.length - x.length);
  return all.length ? new RegExp(`(?<![\\w.-])(?:${all.map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\w-]|\\.\\w)`, 'gi') : null;
}) as Selves;
const itself = (x: string, y: string, me?: Selves) => !!me?.[0] && !!me[1] && x.replace(me[0], '\0') === y.replace(me[1], '\0');

function weigh(key: string, a: Row, b: Row, me?: Selves): Line {
  const n = Math.max(a.cells.length, b.cells.length), cols: number[] = [];
  let veiled = false;
  for (let i = 1; i < n; i++) {
    const x = a.cells[i] ?? '', y = b.cells[i] ?? '';
    if (x === UNREAD || y === UNREAD) veiled = true; else if (x !== y) cols.push(i); else if (x.includes(MASK)) veiled = true;
  }
  const calm = CALM.has(a.tag ?? '') || CALM.has(b.tag ?? '') || cols.every(i => itself(a.cells[i] ?? '', b.cells[i] ?? '', me));
  return { key, a, b, cols, how: cols.length ? (calm ? 'calm' : 'diff') : veiled ? 'veiled' : 'same' };
}

/** Puts the rows of two tables next to each other by their first cell. The order is that of the first, with the others in between where they stood. */
export function pairs(a: Table, b: Table, me?: Selves): Line[] {
  const by = (t: Table) => { const m = new Map<string, Row[]>(); for (const r of t.rows) { const k = r.cells[0] ?? '', l = m.get(k); if (l) l.push(r); else m.set(k, [r]); } return m; };
  const x = by(a), y = by(b), after = new Map<string | null, string[]>();
  let last: string | null = null;
  for (const k of y.keys()) { if (x.has(k)) last = k; else { const l = after.get(last); if (l) l.push(k); else after.set(last, [k]); } }
  const out: Line[] = [];
  const add = (k: string) => {
    let p = x.get(k) ?? [], q = y.get(k) ?? [];
    if (p.length > 1 || q.length > 1) {
      // The same name several times: what is the same on both sides belongs together, the rest in the order it came.
      const rest: Row[] = [], left = [...q];
      for (const r of p) { const i = left.findIndex(s => s.cells.join('\0') === r.cells.join('\0')); if (i >= 0) out.push(weigh(k, r, left.splice(i, 1)[0], me)); else rest.push(r); }
      p = rest; q = left;
    }
    for (let i = 0; i < Math.max(p.length, q.length); i++) out.push(p[i] && q[i] ? weigh(k, p[i], q[i], me) : { key: k, a: p[i], b: q[i], cols: [], how: alone(p[i] ?? q[i]) ? 'calm' : p[i] ? 'a' : 'b' });
  };
  (after.get(null) ?? []).forEach(add);
  for (const k of x.keys()) { add(k); (after.get(k) ?? []).forEach(add); }
  return out;
}

/** Two texts line by line. A line that was changed stands opposite what it was changed to. */
export function texts(a: string, b: string): Text[] {
  if (!a) return b ? b.split('\n').map((t, i) => ({ how: 'b', b: t, nb: i + 1 })) : [];
  if (!b) return a.split('\n').map((t, i) => ({ how: 'a', a: t, na: i + 1 }));
  const out: Text[] = [];
  let gone: Step[] = [], come: Step[] = [];
  const flush = () => {
    for (let i = 0; i < Math.max(gone.length, come.length); i++) out.push({ how: gone[i] && come[i] ? 'diff' : gone[i] ? 'a' : 'b', a: gone[i]?.text, na: gone[i]?.a, b: come[i]?.text, nb: come[i]?.b });
    gone = []; come = [];
  };
  for (const l of compare(a, b)) {
    if (l.how === '-') gone.push(l); else if (l.how === '+') come.push(l); else { flush(); out.push({ how: l.text.includes(MASK) ? 'veiled' : 'same', a: l.text, b: l.text, na: l.a, nb: l.b }); }
  }
  flush();
  return out;
}

/** What the two sides have in common at the start and at the end, so that only the middle has to stand out. Numbers and words are not cut in half. */
export function middle(a: string, b: string): [string, string, string, string] {
  let i = 0, j = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const word = /[\p{L}\p{N}]/u, joins = (s: string, k: number) => k > 0 && k < s.length && word.test(s[k - 1]) && word.test(s[k]);
  while (i > 0 && (joins(a, i) || joins(b, i))) i--;
  while (j > 0 && (joins(a, a.length - j) || joins(b, b.length - j))) j--;
  return [a.slice(0, i), a.slice(i, a.length - j), b.slice(i, b.length - j), a.slice(a.length - j)];
}

/** Which of two versions is newer, the way Debian counts them: 1 when it is the first, -1 when the second. "~" comes before everything, even the end. */
export function newer(a: string, b: string): number {
  const cut = (v: string): [number, string, string] => { const e = /^(\d+):/.exec(v), r = e ? v.slice(e[0].length) : v, i = r.lastIndexOf('-'); return [e ? Number(e[1]) : 0, i < 0 ? r : r.slice(0, i), i < 0 ? '' : r.slice(i + 1)]; };
  const rank = (c: string | undefined) => (c === '~' ? -1 : c === undefined || /\d/.test(c) ? 0 : /[a-z]/i.test(c) ? c.charCodeAt(0) : c.charCodeAt(0) + 256);
  const part = (x: string, y: string): number => {
    let i = 0, j = 0;
    while (i < x.length || j < y.length) {
      while ((i < x.length && !/\d/.test(x[i])) || (j < y.length && !/\d/.test(y[j]))) { const d = rank(x[i]) - rank(y[j]); if (d) return Math.sign(d); i++; j++; }
      const m = /^\d*/.exec(x.slice(i))![0], n = /^\d*/.exec(y.slice(j))![0], d = Number(m) - Number(n);
      if (d) return Math.sign(d);
      i += m.length; j += n.length;
    }
    return 0;
  };
  const p = cut(a), q = cut(b);
  return Math.sign(p[0] - q[0]) || part(p[1], q[1]) || part(p[2], q[2]);
}

/** Files that every machine writes for itself */
const OWN_FILE = /^\/etc\/(machine-id|hostname|mtab|ld\.so\.cache|\.pwd\.lock|\.updated|(passwd|shadow|group|gshadow|subuid|subgid)-|ssh\/ssh_host_.*|ssl\/(private|certs)\/ssl-cert-snakeoil\..*)$/;
/** What a folder holds that only one side has says nothing new, so the folder speaks for it. Everything stands right below its folder. */
function folded(base: string, lines: Line[]): Line[] {
  const out: Line[] = [], tops = new Map<string, Line>(), order = (l: Line) => l.key.replaceAll('/', '\0'), sorted = lines.map(l => [order(l), l] as const).sort((x, y) => (x[0] < y[0] ? -1 : x[0] > y[0] ? 1 : 0)).map(x => x[1]);
  next: for (const l of sorted) {
    for (let i = l.key.indexOf('/', 1); i > 0 && tops.size; i = l.key.indexOf('/', i + 1)) { const top = tops.get(l.key.slice(0, i)); if (top) { top.inner = (top.inner ?? 0) + 1; continue next; } }
    const n = differs(l) && OWN_FILE.test(`${base === '/' ? '' : base}/${l.key}`) ? { ...l, how: 'calm' as const } : { ...l };
    if ((n.how === 'a' || n.how === 'b') && (n.a ?? n.b)!.tag === 'd') tops.set(n.key, n);
    out.push(n);
  }
  return out;
}

const NONE: Part = { id: '', title: '', status: 'missing', command: '' };
/** Everything that was read on both sides, part by part. What only one side could read says so instead of looking like a difference. */
export function groups(a: Detail | null, b: Detail | null, me?: Selves): Group[] {
  // What is not there at all has nothing in it, which is not the same as not being readable.
  const bare = (d: Detail | null) => (d && !d.found ? { ...d, parts: d.parts.map(p => ({ ...p, status: 'missing', table: p.table && { ...p.table, rows: [] }, text: undefined })) } : d), gone: [boolean, boolean] = [!!a && !a.found, !!b && !b.found];
  a = bare(a); b = bare(b);
  const ids = [...new Set([...(a?.parts ?? []), ...(b?.parts ?? [])].map(p => p.id))];
  const out = ids.map((id): Group => {
    const p = a?.parts.find(x => x.id === id) ?? NONE, q = b?.parts.find(x => x.id === id) ?? NONE, any = [q, p].find(x => x.text?.body || x.table?.rows.length) ?? [q, p].find(x => x.text || x.table) ?? (p.id ? p : q), shut = (s: Part) => ['denied', 'failed', 'timeout'].includes(s.status) && !s.table?.rows.length && !s.text?.body;
    const g: Group = { id: any.id, title: any.title, columns: any.table?.columns ?? [], lines: [], command: any.command, lack: [p.status, q.status], notes: [a, b].map(d => (d?.notes ?? []).filter(n => n.part === any.id).map(n => n.text)) as [string[], string[]], gone };
    // Nothing is known of one side, so nothing can be said about the other.
    if (shut(p) || shut(q)) return any.text ? { ...g, text: [] } : g;
    if (any.text) { const x = p.text?.body ?? '', y = q.text?.body ?? ''; return { ...g, text: texts(x, y), solo: x && !y ? 'a' : y && !x ? 'b' : undefined }; }
    let s = p.table ?? { columns: [], rows: [] }, t = q.table ?? { columns: [], rows: [] };
    if (any.id === 'tree' && Math.max(s.rows.length, t.rows.length) >= MOST_FILES) {
      const end = [s, t].filter(x => x.rows.length >= MOST_FILES).map(x => x.rows.at(-1)!.cells[0]).sort()[0];
      s = { ...s, rows: s.rows.filter(r => r.cells[0] <= end) }; t = { ...t, rows: t.rows.filter(r => r.cells[0] <= end) };
      g.upto = end;
    }
    return { ...g, lines: any.id === 'tree' ? folded((a ?? b)!.id.slice(5), pairs(s, t)) : pairs(s, t, me) };
  });
  // A container that only one of them has says so once, not again with each of its settings.
  const alone = new Set(out.find(g => g.id === 'ctrs')?.lines.filter(l => l.how === 'a' || l.how === 'b').map(l => l.key));
  return alone.size ? out.map(g => (g.id === 'setup' ? { ...g, lines: g.lines.filter(l => !alone.has(l.key.split(': ')[0])) } : g)) : out;
}

export const differs = (x: { how: How }) => x.how === 'diff' || x.how === 'a' || x.how === 'b';
export const count = (list: Group[]) => list.reduce((n, g) => n + (g.solo ? 1 : (g.text ?? g.lines).filter(differs).length), 0);

/** What must differ between two machines, but does not: a copy of a machine that never got a name and keys of its own. */
export function copies(list: Group[]): string[] {
  const own = list.flatMap(g => g.lines).filter(l => l.how === 'same' && l.a?.tag === 'own' && l.a.cells[1]), has = (k: RegExp) => own.some(l => k.test(l.key));
  return [
    has(/^machine-id$/) && 'Hai máy trùng machine-id, thường do nhân bản máy ảo mà chưa tạo lại. DHCP có thể cấp trùng địa chỉ, log gom về một chỗ thì lẫn vào nhau.',
    has(/^Khóa /) && 'Hai máy dùng chung khóa SSH của máy chủ, thường do nhân bản máy ảo. Ai lấy được khóa của máy này thì giả được máy kia.',
    has(/^Tên máy$/) && 'Hai máy cùng một tên.',
  ].filter(x => typeof x === 'string');
}

/** Clocks that do not agree. A scan knows the time of the server and that of this computer, so the way between them does not count much. */
export function clocks(a: Snapshot, b: Snapshot): string | null {
  const off = (s: Snapshot) => s.host.now - s.taken_at, gap = Math.abs(off(a) - off(b));
  return a.host.now && b.host.now && gap > 10 ? `Đồng hồ hai máy lệch nhau khoảng ${span(gap)}. So log theo giờ sẽ nhầm, đăng nhập tập trung (Kerberos) và cụm database cũng dễ trục trặc.` : null;
}

// ---- What a scan already knows, without asking a server again

const row = (cells: (string | number | undefined)[], link?: string, x: Partial<Row> = {}): Row => ({ cells: cells.map(c => String(c ?? '')), link, ...x });
const part = (id: string, title: string, columns: string[], rows: Row[], status = 'ok', command = ''): Part => ({ id, title, status, command, table: { columns, rows: rows.sort((a, b) => (a.cells[0] < b.cells[0] ? -1 : a.cells[0] > b.cells[0] ? 1 : 0)) } });
const bad = (n: XNode) => (n.severity === 'crit' ? { severity: 'crit' as const } : {});
/** "port:tcp:public:443" said for people: who it is open for. */
const reach = (id: string) => { const s = id.split(':').slice(2, -1).join(':'); return s === 'public' ? 'mọi nơi' : s === 'local' ? 'chỉ trong máy' : `chỉ ở ${s}`; };

export function portsOf(s: Snapshot): Part {
  const by = new Map(s.nodes.map(n => [n.id, n])), told = new Map<string, { to: string[]; who: Set<string>; link: string; crit: boolean }>();
  for (const n of s.nodes) {
    if (n.kind !== 'port') continue;
    const [, proto] = n.id.split(':'), key = `${n.id.split(':').at(-1)}${proto === 'udp' ? ' udp' : ''}`, x = told.get(key) ?? { to: [], who: new Set<string>(), link: n.id, crit: false };
    x.to.push(reach(n.id)); x.crit ||= n.severity === 'crit';
    for (const e of s.edges) if (e.from === n.id && e.kind === 'listens') { const w = by.get(e.to); if (w) x.who.add(w.label.replace(/\.service$/, '')); }
    told.set(key, x);
  }
  // A high number that only this machine can reach was picked at random when the program started.
  const chance = (k: string, to: string[]) => parseInt(k) >= 32768 && to.every(t => t === 'chỉ trong máy');
  const p = part('ports', 'Port đang mở', ['Port', 'Mở cho ai', 'Chương trình'], [...told].map(([k, x]) => row([k, [...new Set(x.to)].sort().join(', '), [...x.who].sort().join(', ')], x.link, x.crit ? { severity: 'crit' } : chance(k, x.to) ? { tag: 'live' } : {})), s.groups.network === 'partial' ? 'ok' : s.groups.network, 'ss -tunlp');
  p.table!.rows.sort((a, b) => parseInt(a.cells[0]) - parseInt(b.cells[0]) || a.cells[0].localeCompare(b.cells[0]));
  return p;
}

const STATE: Record<string, string> = { running: 'đang chạy', exited: 'đã dừng', restarting: 'cứ chạy lên rồi chết', paused: 'bị tạm dừng', created: 'đã tạo, chưa chạy' };
/** The same topics from two scans. Coarser than what a server answers itself, but there at once, and it also works for a server that is not open. */
export function known(topic: string, s: Snapshot): Detail | null {
  const h = s.host, of = (k: XNode['kind']) => s.nodes.filter(n => n.kind === k), parts: Part[] = [];
  if (topic === 'os') parts.push({ ...part('sys', 'Hệ điều hành', ['Mục', 'Giá trị'], []), table: { columns: ['Mục', 'Giá trị'], rows: [row(['Bản hệ điều hành', h.os], 'os'), row(['Kernel', h.kernel], 'os'), row(['Lệch giờ so với UTC', h.tz])] } });
  if (topic === 'hw') {
    parts.push({ ...part('main', 'Máy', ['Mục', 'Giá trị'], []), table: { columns: ['Mục', 'Giá trị'], rows: [row(['Số nhân CPU', h.cores], 'cpu'), row(['RAM', gb(h.mem_total_kb)], 'mem'), row(['Swap', h.swap_total_kb ? gb(h.swap_total_kb) : 'không có'], 'mem')] } });
    parts.push(part('mounts', 'Phân vùng', ['Gắn ở', 'Dung lượng', 'Ghi được không'], of('mount').map(n => row([n.label, n.detail.size, n.detail.read_only ? 'chỉ đọc' : 'ghi được'], n.id, bad(n)))));
  }
  // Only what runs or has failed is in a scan, so a service that is missing may just not be running.
  if (topic === 'units') parts.push(part('units', 'Service đang chạy hoặc bị lỗi', ['Service', 'Bây giờ'], of('service').map(n => row([n.label, n.severity === 'crit' ? 'hỏng' : 'đang chạy'], n.id, bad(n))), s.groups.services === 'missing' ? 'missing' : 'ok'));
  if (topic === 'ctrs') parts.push(part('ctrs', 'Container', ['Container', 'Image', 'Trạng thái'], of('container').filter(n => !inPod(n)).map(n => row([n.label, n.detail.image, STATE[n.detail.state] ?? n.detail.state], n.id, bad(n))), s.groups.containers === 'partial' ? 'ok' : s.groups.containers));
  if (topic === 'kube') parts.push(part('load', 'Pod đang chạy trên node', ['Pod', 'Image', 'Trạng thái'], of('container').filter(inPod).map(n => row([`${n.detail.namespace}/${anyCopy(n)}`, n.detail.image || UNREAD, n.detail.state === 'waiting' ? 'chưa chạy được container nào' : n.detail.state ? STATE[n.detail.state] ?? n.detail.state : UNREAD], n.id, { ...bad(n), tag: roams(n) ? 'idle' : '' })), s.nodes.some(inPod) ? 'ok' : 'missing'));
  if (topic === 'ports') parts.push(portsOf(s));
  if (topic === 'users' && s.marks) {
    parts.push(part('users', 'Tài khoản đăng nhập được', ['User', 'UID', 'Shell'], Object.entries(s.marks.users).map(([u, v]) => row([u, ...v.split(' ')]))));
    parts.push(part('groups', 'Nhóm có quyền cao', ['Nhóm', 'Thành viên'], Object.entries(s.marks.groups).map(([g, m]) => row([g, [...m].sort().join(', ')]))));
  }
  if (topic === 'tree' && s.marks) parts.push(part('files', 'File quan trọng', ['File', 'Cỡ', 'Quyền', 'Chủ', 'Nội dung'], Object.entries(s.marks.files).filter(([, f]) => f.sum !== null).map(([p, f]) => row([p, `${f.size} byte`, f.mode, f.owner, f.sum!.toString(16)], `file:${p}`))));
  return parts.length ? { id: `scan:${topic}`, kind: 'scan', title: topicOf(topic)?.title ?? topic, taken_at: s.taken_at, took_ms: 0, found: true, facts: [], notes: [], parts } : null;
}

// ---- One thing closer: a service, a container or a file that both have

/** What a process does right now says nothing about how two servers are set up. */
const PASSING = new Set(['Pod', 'IP của pod', 'Tiến trình chính', 'RAM', 'RAM cao nhất', 'CPU đã dùng', 'Đã tự khởi động lại', 'Đã khởi động lại', 'Kết nối đang mở bên trong', 'File bên trong container', 'File log trên server', 'Lần lỗi gần nhất']);
const LEFT_OUT = new Set(['procs', 'log', 'diff', 'top', 'stuck', 'why', 'writers', 'near', 'prev', 'kubelet', 'mates']);
/** A view that was made for one server, as tables that two servers can be compared by. */
export function closer(d: Detail | null): Detail | null {
  if (!d) return null;
  const say = (f: Fact): Row => row([f.label, f.at ? new Date(f.at * 1000).toISOString().slice(0, 16).replace('T', ' ') : f.value], undefined, f.at || PASSING.has(f.label) ? { tag: 'live' } : {});
  const facts: Part = { id: 'facts', title: 'Tóm tắt', status: 'ok', command: '', table: { columns: ['Mục', 'Giá trị'], rows: d.facts.map(say) } };
  // Addresses inside a container are handed out anew at every start.
  const parts = d.parts.filter(p => !LEFT_OUT.has(p.id)).map(p => (d.kind === 'ctr' && p.id === 'nets' && p.table ? { ...p, table: { columns: p.table.columns, rows: p.table.rows.map(r => (r.tag === 'net' ? { ...r, tag: 'live' } : r)) } } : p));
  return { ...d, parts: [facts, ...(d.kind === 'file' ? parts.filter(p => p.text) : parts)] };
}
/** What can be opened on both sides to see the difference inside it, by its name on each. The copies of one pod go by names of their own. */
export const deeper = (l: Line): [string, string] | null => {
  const x = l.a?.link, y = l.b?.link, pod = /^ctr:[^/]+\/[^/]+\/./;
  if (!x || !y || !/^(svc|ctr|file):/.test(x) || (x !== y && !(pod.test(x) && pod.test(y)))) return null;
  // A folder, a pipe or a socket has no lines to compare.
  return l.a!.tag && 'dps'.includes(l.a!.tag) && l.a!.tag.length === 1 ? null : [x, y];
};

// ---- To take along: the differences as text for a ticket or a chat

export function report(title: string, names: [string, string], topics: { title: string; list: Group[] }[]): string {
  const out = [`# ${title}`, '', `A = ${names[0]}`, `B = ${names[1]}`];
  const one = (r: Row | undefined) => (r ? r.cells.slice(1).filter(Boolean).join(' | ') || 'có' : 'không có');
  for (const t of topics) {
    const some = t.list.map(g => ({ g, lines: g.lines.filter(differs), text: g.text?.filter(differs) ?? [] })).filter(x => x.lines.length || x.text.length);
    out.push('', `## ${t.title}`, ...(some.length ? [] : ['Giống nhau.']));
    for (const { g, lines, text } of some) {
      out.push('', `### ${g.title}`);
      for (const l of lines) out.push(`- ${l.key}`, `  - A: ${one(l.a)}`, `  - B: ${one(l.b)}`);
      if (g.solo) out.push(`- Chỉ ${g.solo === 'a' ? 'A' : 'B'} có, ${text.length} dòng`);
      else if (text.length) out.push('```diff', ...text.flatMap(x => [...(x.a === undefined ? [] : [`- ${x.a}`]), ...(x.b === undefined ? [] : [`+ ${x.b}`])]), '```');
    }
  }
  return `${out.join('\n')}\n`;
}
