import { ago, bytes, day, dayNumber, moment, value } from './format';
import { Stage, bar, board, city, columns, compose, layers, racks, tank, tiles, type Item, type Plot, type Rack, type Section, type Seg } from './kit';
import { clean, dead, inside, nameOf, rootOf, windows, written } from './names';
import { inner, shortPod } from './pods';
import type { Detail, Row, Severity, Snapshot } from './types';
import { sum, type Tone, type World } from './world';

/** The scene of one place, made from what was read about it. Files have none: they are for reading. */
export type Extra = { dir?: Detail; size?: Detail };

const TONE: Record<string, Tone> = {
  dir: 'dir', mount: 'dir', log: 'log', conf: 'conf', code: 'conf', key: 'conf', archive: 'data', db: 'data', media: 'data',
  file: 'metal', link: 'metal', broken: 'metal', sock: 'local', pipe: 'local', dev: 'local', net: 'net', deleted: 'warn', peer: 'net',
};
export const FAMILY: Record<string, string> = {
  dir: 'thư mục', mount: 'nơi gắn ổ khác', log: 'log', conf: 'cấu hình', code: 'mã nguồn', key: 'khóa, chứng chỉ', archive: 'file nén, bản sao lưu', db: 'dữ liệu', media: 'hình, video',
  file: 'file khác', link: 'liên kết', broken: 'liên kết hỏng', sock: 'socket', pipe: 'ống dẫn', dev: 'thiết bị',
};
/** The same families, gathered into the few colours that can be told apart. */
export const LEGEND: { tone: Tone; name: string; tags: string[] }[] = [
  { tone: 'dir', name: 'Thư mục', tags: ['dir', 'mount'] },
  { tone: 'log', name: 'Log', tags: ['log'] },
  { tone: 'conf', name: 'Cấu hình, mã, khóa', tags: ['conf', 'code', 'key'] },
  { tone: 'data', name: 'Dữ liệu, file nén', tags: ['archive', 'db', 'media'] },
  { tone: 'metal', name: 'File khác', tags: ['file', 'link', 'broken'] },
  { tone: 'local', name: 'Socket, thiết bị', tags: ['sock', 'pipe', 'dev'] },
];
/** One sentence on how to read each scene. */
export const READ: Record<string, string> = {
  dir: 'Ô càng rộng càng nặng, càng cao càng mới sửa. Ô nhỏ trên mái là thư mục con.',
  mnt: 'Bình bên trái là mức đầy. Ô càng rộng càng nặng, càng cao càng mới sửa.',
  ctr: 'Container đứng trên các lớp của image. Cột càng cao càng tốn RAM, càng đỏ càng tốn CPU.',
  svc: 'Cột càng cao càng tốn RAM, càng đỏ càng tốn CPU. Trái là port, phải là file, sau lưng là log.',
  proc: 'Cột càng cao càng tốn RAM, càng đỏ càng tốn CPU.',
  pid: 'Giữa là các luồng. Trái là kết nối mạng, phải là file đang mở, trước mặt là RAM.',
  port: 'Trái là máy đang nối vào, càng cao càng nhiều kết nối. Phải là chương trình nhận.',
  peer: 'Từ máy này đi vào port nào, do tiến trình nào nhận.',
  nic: 'Trái là máy đang nối qua card, phải là đường đi, trước mặt là máy cùng mạng.',
  net: 'Trái là đường ra ngoài, phải là mạng của container, trước mặt là firewall.',
  disk: 'Trước mặt là cách chia ổ, trái là ai đang đọc ghi, sau lưng là lời kernel.',
  cpu: 'Mỗi ống là một nhân. Từ dưới lên: chương trình, kernel, chờ ổ đĩa, ngắt.',
  mem: 'Thanh lớn là RAM chia theo việc dùng. Trước mặt là từng service và container.',
  os: 'Mỗi cột là một ngày, càng cao càng nhiều thay đổi.',
  evt: 'Mỗi cột là một loại lỗi hay cảnh báo, càng cao càng lặp lại nhiều. Sau lưng là những event mới nhất.',
  kube: 'Mỗi khay là một node, mỗi khối là một pod. Đỏ, vàng là pod cần xem, xanh là pod của bạn, trắng là của hệ thống. Trái là Service, phải là ổ đĩa và chứng chỉ, trước mặt là workload.',
  dead: 'Mỗi khối là một tiến trình đang kẹt ở đây. Bấm vào để xem nó là ai.',
};
const ON_WINDOWS: Record<string, string> = {
  drives: 'Mỗi bình là một ổ, mực bên trong là phần đã dùng.',
  svc: 'Cột càng cao càng tốn RAM, càng đỏ càng tốn CPU. Trái là port và file, phải là những gì nó phục vụ, sau lưng là log.',
  pid: 'Giữa là các luồng. Trái là kết nối mạng, phải là chương trình và thư viện, trước mặt là RAM.',
  net: 'Trái là đường ra ngoài, phải là thư mục đang chia sẻ, trước mặt là firewall.',
  disk: 'Trước mặt là cách chia ổ, trái là ai đang đọc ghi, sau lưng là lỗi Windows ghi lại về ổ đĩa.',
  cpu: 'Mỗi ống là một nhân. Từ dưới lên: chương trình, kernel, ngắt.',
  mem: 'Thanh lớn là RAM chia theo việc dùng. Trước mặt là từng service và chương trình.',
};
export const readOf = (kind: string, win: boolean): string | undefined => (win ? ON_WINDOWS[kind] : undefined) ?? READ[kind];
const rows = (d: Detail, id: string): Row[] => d.parts.find(p => p.id === id)?.table?.rows ?? [];
const fact = (d: Detail, label: string) => d.facts.find(f => f.label === label);
const worst = (d: Detail, part: string): Severity | undefined => d.notes.find(n => n.part === part)?.severity;
const short = (s: string, n = 26) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** The last name of a path. One without a single "/" is of Windows. */
const base = (p: string) => { const c = p.includes('\\') && !p.includes('/') ? '\\' : '/', t = p.endsWith(c) ? p.slice(0, -1) : p; return t.slice(t.lastIndexOf(c) + 1) || p; };
/** A cell by the name of its column: the same part has other columns on Linux and on Windows. */
const cell = (d: Detail, part: string, r: Row, ...names: string[]): string => { const c = d.parts.find(p => p.id === part)?.table?.columns ?? []; for (const n of names) { const i = c.indexOf(n); if (i >= 0) return r.cells[i] ?? ''; } return ''; };
const titleOf = (d: Detail, part: string, other: string) => d.parts.find(p => p.id === part)?.title ?? other;
/** "3 kết nối, 12 ms". Not every server tells how fast one is, or how much went through. */
const many = (r: Row, more?: string) => [`${r.cells[1]} kết nối`, more].filter(Boolean).join(', ');
/** What an empty plate says. That nobody could look is not the same as nobody being there. */
const none = (d: Detail, part: string, text = 'Không có tiến trình nào') => ((d.parts.find(p => p.id === part)?.status ?? 'ok') === 'ok' ? text : 'Chưa đọc được');
/** "/usr/bin/python3 /opt/a/worker.py --x" is best known as "worker.py". On Windows a program may lie in a folder with spaces, in quotes or not. */
export const program = (cmd: string) => {
  const win = /^"([^"]+)"\s*(.*)$/s.exec(cmd) ?? /^((?:\\\?\?\\)?(?:[A-Za-z]:|%\w+%|\\SystemRoot)\\.*?\.(?:exe|com|bat|cmd))(?=\s|$)\s*(.*)$/is.exec(cmd);
  const [first = '', ...rest] = win ? [win[1], ...win[2].split(/\s+/)] : cmd.replace(/^\[|\]$/g, '').split(/\s+/), name = base(first.replace(/:$/, ''));
  // Every application pool of IIS runs the same program, and says which one it is.
  const pool = /^w3wp\.exe$/i.test(name) ? /-ap\s+"([^"]+)"/.exec(cmd)?.[1] : undefined;
  if (pool) return `${name} ${pool}`;
  const script = /^(python|node|ruby|perl|php|java|bash|sh)[\d.]*$/.test(name) ? rest.find(r => !r.startsWith('-'))
    : /^(python|node|ruby|perl|php|javaw?|dotnet|powershell|pwsh|cmd|[cw]script)[\d.]*(\.exe)?$/i.test(name) ? rest.map(r => r.replace(/^"|"$/g, '')).find(r => /\.(ps1|bat|cmd|vbs|wsf|dll|jar|py|js)$/i.test(r)) : undefined;
  return script ? base(script) : name;
};

const scale = (v: number, max: number) => Math.sqrt(Math.max(0, v) / Math.max(1, max));
function procs(list: Row[], ram: number, cpu: number, pid = 1): Item[] {
  return list.map(r => {
    // Some tell how much CPU it takes now, some only how long it has used one.
    const mem = value(r.cells[ram] ?? '') ?? 0, pct = r.cells[cpu]?.includes('%') ? value(r.cells[cpu]) ?? 0 : 0;
    return { label: program(r.cells[0]), sub: `${r.cells[pid]}, ${r.cells[ram]}`, id: r.link, size: Math.min(1, scale(mem, 2 * 1024 ** 3)), heat: Math.min(1, pct / 100), severity: r.severity, tip: `${short(r.cells[0], 90)}\nPID ${r.cells[pid]}, RAM ${r.cells[ram]}, CPU ${r.cells[cpu] ?? '?'}` };
  });
}
const log = (d: Detail, id = 'log', title = 'Log gần nhất'): Section | null => {
  const body = d.parts.find(p => p.id === id)?.text?.body.trim();
  if (!body) return null;
  // The date is the same on every line of the board, so the hour is enough.
  const lines = body.split('\n').slice(-9).map(t => ({ text: short(clean(t).replace(/^\d{4}-\d\d-\d\dT(\d\d:\d\d:\d\d)\S*\s/, '$1 ').replace(/\t/g, ' '), 110), severity: level(t) }));
  return board(title, lines, id);
};
/** Same rule as the reader in the Rust core. */
export function level(l: string): Severity {
  const own = /(?:"level":|"severity":|level=|lvl=)[ "]*([a-z]{3})/i.exec(l)?.[1].toLowerCase() ?? /(?:^| )([IWEF])\d{4}(?= |$)/.exec(l)?.[1] ?? '';
  if (/^(inf|deb|tra|not|I)$/.test(own)) return 'ok';
  if (/^(war|W)$/.test(own)) return 'warn';
  if (/^(err|fat|pan|cri|eme|ale|dpa|E|F)$/.test(own)) return 'crit';
  return /\b(error|err|fatal|crit|critical|panic|failed|traceback|emerg|segfault)\b/i.test(l) || /[a-z](Error|Exception)\b/.test(l) ? 'crit' : /\b(warn|warning|deprecated|timeout)\b/i.test(l) ? 'warn' : 'ok';
}

/** Who gets what comes in through a port or an address that is nobody's own. */
const pods = (d: Detail, severity?: Severity): Section | null => tiles('Ai nhận ở phía sau', rows(d, 'behind').map(r => ({ label: r.link?.startsWith('ctr:') ? shortPod(r.cells[1]) : r.cells[0], sub: r.link?.startsWith('ctr:') ? r.cells[0] : r.cells[1], id: r.link ?? `behind:${r.cells[0]}`, tone: r.link?.startsWith('ctr:') ? 'container' : 'metal', size: 0.25 })), { part: 'behind', maxW: 11, cap: 12, severity });

function ram(d: Detail, whole: number): Section | null {
  const text = fact(d, 'RAM')?.value ?? '', now = value(text), limit = /giới hạn (.+)$/.exec(text)?.[1], max = limit ? value(limit) : null;
  if (!now) return null;
  // Without a limit of its own it may take whatever the machine has.
  const total = max ?? Math.max(now, whole), full = now / total;
  return bar(max ? `RAM trên giới hạn ${limit}` : `RAM, không đặt giới hạn, máy có ${bytes(total)}`, [
    { label: 'Đang dùng', sub: bytes(now), v: now, tone: full > 0.9 && max ? 'crit' : full > 0.75 && max ? 'warn' : 'ram0' },
    { label: 'Còn được dùng', sub: bytes(total - now), v: total - now, tone: 'metal', glass: true },
  ], total, { w: 15, part: 'limits' });
}

function plots(d: Detail, x: Extra, windows: boolean): { list: Plot[]; more: number } {
  const all = rows(d, 'entries'), here = d.id.slice(d.id.indexOf(':') + 1).replace(/\/$/, '');
  const size = new Map(rows(x.size ?? d, 'sizes').filter(r => r.tag !== 'all').map(r => [r.cells[0].replaceAll('\\', windows ? '/' : '\\'), r.weight ?? 0]));
  const known = [...all.map(r => r.weight ?? 0), ...size.values()].filter(v => v > 0).sort((a, b) => a - b);
  // Squeezed, so that a 4 KB file next to a 15 GB one can still be clicked.
  const ground = (b: number) => b ** 0.42, blank = size.size ? ground(known[Math.floor(known.length / 2)] ?? 1) : ground(known.at(-1) ?? 1) * 0.35;
  // In "shop-2026-12-01.dump, shop-2026-12-02.dump..." only the end of each name says something.
  const names = all.map(r => clean(r.cells[0].split(' → ')[0])).sort(), tail = new Map<string, string>();
  names.forEach((a, i) => {
    let n = 0;
    for (const b of [names[i - 1], names[i + 1]]) if (b) { let k = 0; while (k < a.length && a[k] === b[k]) k++; n = Math.max(n, k); }
    const cut = Math.max(...['-', '_', '.', ' '].map(c => a.lastIndexOf(c, n - 1))) + 1;
    if (a.length > 18 && cut >= 5 && cut < a.length) tail.set(a, `…${a.slice(cut)}`);
  });
  const list = all.map((r): Plot => {
    const name = r.cells[0].split(' → ')[0], dir = r.tag === 'dir' || r.tag === 'mount', w = dir ? size.get(name) : r.weight, age = Math.max(60, d.taken_at - (r.at ?? 0));
    const kids = dir && size.size ? [...size].filter(([k]) => k.startsWith(`${name}/`)).map(([k, v]) => ({ label: clean(k.slice(name.length + 1)), id: `dir:${here}/${k}`, v: v ** 0.6, tip: `${clean(k)}\n${bytes(v)}` })) : [];
    return {
      label: clean(name), short: tail.get(clean(name)), sub: r.tag === 'broken' ? 'trỏ tới chỗ không còn' : w ? bytes(w) : undefined, id: r.link ?? '', tone: TONE[r.tag ?? ''] ?? 'metal',
      v: w ? ground(w) : dir ? blank : 1, fresh: r.at ? Math.max(0, 1 - Math.log10(age / 3600 + 1) / Math.log10(24 * 120)) : 0, severity: r.severity, kids,
      tip: `${clean(r.cells[0])}\n${FAMILY[r.tag ?? ''] ?? ''}${w ? `, ${bytes(w)}` : ''}${r.at ? `\nsửa ${ago(r.at, d.taken_at)}` : ''}\n${[r.cells[2], r.cells[3]].filter(Boolean).join('  ')}`,
    };
  }).sort((a, b) => b.v - a.v || a.label.localeCompare(b.label));
  const cap = 230;
  return { list: list.slice(0, cap), more: Math.max(0, list.length - cap) };
}

export function buildPlace(d: Detail, x: Extra, snap: Snapshot): World | null {
  const s = new Stage(), arg = d.id.slice(d.id.indexOf(':') + 1), name = (id: string) => nameOf(id, snap), win = windows(snap);
  const known = (r: Row, tone: Tone, o: Partial<Item> = {}): Item => ({ label: clean(r.cells[0]), id: r.link, tone, severity: r.severity, ...o });

  if (dead(d)) {
    // Whoever went there and waits, in a red case. An error is better read than drawn.
    if (!d.parts.some(p => p.id === 'stuck')) return null;
    compose(s, { mid: columns(`Đang kẹt ở ${short(clean(d.title), 40)}`, rows(d, 'stuck').map(r => known(r, 'metal', { label: short(clean(r.cells[0]), 40), sub: `PID ${r.cells[1]}, ${r.cells[2]}`, size: 0.2 })), { part: 'stuck', glass: true, severity: 'crit' }) });
    return s.done();
  }
  if (win && d.id === 'dir:/') {
    // The drives of Windows lie in no folder, so each stands here as a tank of its own.
    const list = rows(d, 'entries').slice(0, 12), step = 7;
    compose(s, { mid: { w: Math.max(16, list.length * step + 1.6), d: 8, draw(st, px, pz, w, z) {
      const y = st.plate(d.title, px, pz, w, z, 'entries'), cz = pz - 0.6;
      list.forEach((r, i) => {
        const cx = px + (i - (list.length - 1) / 2) * step, used = value(r.cells[1]) ?? 0, total = value(/trên (.+)$/.exec(r.cells[1])?.[1] ?? '') ?? 0, full = total ? used / total : 0, how = full >= 0.9 ? 'crit' : full >= 0.8 ? 'warn' : 'plain';
        if (full > 0.004) st.boxes.push({ x: cx, y: y + 0.03, z: cz, w: 2.9, h: 5.4 * full, d: 2.9, tone: how === 'plain' ? 'store' : how, id: r.link });
        st.box({ x: cx, y, z: cz, w: 3.1, h: 5.4, d: 3.1, tone: 'store', glass: true, id: r.link }, `${r.cells[0]}\n${r.cells[1] || r.cells[2]}`);
        st.text(r.cells[0], cx - 1.6, y, cz + 2.3, 0.7, step - 0.6, { id: r.link });
        st.pin(`${r.cells[0].split(' ')[0]} ${total ? `đầy ${Math.round(full * 100)}%` : ''}`, r.cells[1] || r.cells[2], cx, y + 5.4, cz, how, 80 - i, r.link);
      });
    } } });
    return s.done();
  }
  if (d.kind === 'dir' || (d.kind === 'mnt' && x.dir)) {
    const f = d.kind === 'dir' ? d : x.dir!, { list, more } = plots(f, x, win), boxed = inside(arg, snap);
    const left: (Section | null)[] = [];
    if (d.kind === 'mnt') {
      const df = fact(d, 'Đã dùng')?.value ?? '', used = value(df) ?? 0, total = value(/trên (.+?) \(/.exec(df)?.[1] ?? '') ?? used, free = value(fact(d, 'Còn trống')?.value ?? '') ?? 0;
      const held = sum(rows(d, 'deleted').map(r => r.weight ?? 0)), kept = Math.max(0, total - used - free), pct = (used / Math.max(1, used + free)) * 100;
      left.push(tank('Đầy tới đâu', [
        { label: 'Đang dùng', sub: bytes(used - held), v: used - held, tone: pct >= 90 ? 'crit' : pct >= 80 ? 'warn' : 'store' },
        { label: 'File đã xóa còn giữ chỗ', sub: bytes(held), v: held, tone: 'warn', id: 'part:deleted' },
        ...(win ? [] : [{ label: 'Để dành cho root', sub: bytes(kept), v: kept, tone: 'metal' as Tone }]),
        { label: 'Trống', sub: bytes(free), v: free, tone: 'metal', glass: true },
      ], total));
      left.push(tiles('File đã xóa chưa nhả chỗ', rows(d, 'deleted').map(r => known(r, 'warn', { label: base(r.cells[0]), sub: r.cells[1] })), { cap: 5, part: 'deleted', maxW: 9, severity: worst(d, 'deleted') }));
      left.push(tiles(titleOf(d, 'eats', ''), rows(d, 'eats').map(r => known(r, TONE[r.tag ?? ''] ?? 'crate', { label: base(r.cells[0].replace(/ \(.*$/, '')), sub: r.cells[1], size: 0.15, tip: `${r.cells[0]}\n${r.cells[1]}` })), { cap: 6, part: 'eats', maxW: 9, severity: worst(d, 'eats') }));
      const disks = d.facts.filter(f => f.link?.startsWith('disk:'));
      if (disks.length) left.push(tiles('Nằm trên ổ', disks.map(f => ({ label: name(f.link!), sub: f.value, id: f.link, tone: 'store', size: 0.3 }))));
    }
    compose(s, { mid: city(d.kind === 'mnt' ? `Bên trong ${written(rootOf(arg))}` : boxed ? clean(`${boxed.box.label}:${boxed.path}`) : written(arg), list, more), left });
    return s.done();
  }

  if (d.kind === 'ctr' || d.kind === 'svc' || d.kind === 'proc') {
    const box = d.kind === 'ctr', list = rows(d, 'procs');
    // Every service that Windows brings along runs in the same program, so there it is the service that tells them apart.
    const people = procs(list, 3, 4).map((p, i) => (d.id === 'svc:@windows' && list[i].cells[2] ? { ...p, label: short(list[i].cells[2], 30), sub: `${p.label}, ${list[i].cells[3]}` } : p));
    const crew = (lift?: number) => columns(d.title, people, { part: 'procs', none: none(d, 'procs'), tray: box ? 'container' : d.kind === 'svc' ? 'service' : 'process', glass: box, maxW: 15, lift, severity: d.notes[0]?.severity });
    const image = rows(d, 'layers').filter(r => (r.weight ?? 0) > 1000).reverse().map(r => ({ label: short(r.cells[0], 60), sub: r.cells[1], v: r.weight ?? 0 }));
    const top = crew(0), pile = image.length ? layers(image, top.w + 0.7, top.d + 0.7) : null, held = pile ? crew(pile.h) : null;
    // The container stands on the layers of its image; its processes run inside the glass.
    const mid: Section = pile && held ? { w: held.w + 1.7, d: held.d + 1.7, draw: (st, px, pz, w, z) => { st.plate('', px, pz, w, z); pile.draw(st, px, pz); held.draw(st, px, pz, held.w, held.d); } } : crew();
    const ports = rows(d, box ? 'nets' : 'ports').map(r => known(r, r.tag === 'public' ? 'chip' : 'local', { sub: r.cells[1] || r.cells[2], size: r.tag === 'public' ? 0.15 : 0.05 }));
    const files = box
      ? rows(d, 'mounts').map(r => known(r, 'crate', { sub: short(r.cells[1], 30), size: 0.2 }))
      : [...d.facts.filter(f => /^(file|dir):/.test(f.link ?? '')).map(f => ({ label: win ? program(f.value) : base(f.value), sub: f.label, id: f.link, tone: 'conf' as Tone, size: 0.12 })), ...rows(d, 'conf').map(r => known(r, TONE[r.cells[0].includes('/log') ? 'log' : r.link?.startsWith('dir') ? 'dir' : 'conf'], { label: win ? base(r.cells[0]) : clean(r.cells[0]), size: 0.05 }))];
    const root = fact(d, 'File bên trong container')?.link;
    if (root) files.unshift({ label: 'Hệ thống file bên trong', sub: 'bấm để duyệt', id: root, tone: 'dir', size: 0.35 });
    const own = tiles(box ? 'File và volume' : 'File liên quan', files, { part: box ? 'mounts' : 'conf', maxW: 11, severity: worst(d, 'mounts') });
    // What it is there for gets a side of its own, so that it is not lost among the files.
    compose(s, {
      mid,
      left: [tiles(box ? 'Mạng và port' : 'Port đang mở', ports, { part: box ? 'nets' : 'ports', maxW: 10 }), win ? own : null],
      right: win ? serves(d, known) : [own],
      front: [ram(d, snap.host.mem_total_kb * 1024), tiles('Cùng pod với nó', rows(d, 'mates').filter(r => r.link).map(r => known(r, 'container', { sub: r.cells[1], size: 0.1 })), { part: 'mates', cap: 6, maxW: 16 }), tiles('Phụ thuộc', rows(d, 'deps').filter(r => r.link).map(r => known(r, 'service', { label: r.cells[0].replace('.service', ''), sub: r.cells[1], size: 0.1 })), { part: 'deps', cap: 6, maxW: 16 }), box && rows(d, 'diff').length ? tiles('Đã đổi so với image', rows(d, 'diff').filter(r => r.tag !== 'C').map(r => known(r, r.tag === 'D' ? 'warn' : 'conf', { sub: r.cells[1] })), { part: 'diff', cap: 5, maxW: 13 }) : null],
      back: [log(d) ?? log(d, 'prev', 'Log của lần chạy trước') ?? log(d, 'sqllog', titleOf(d, 'sqllog', ''))],
    });
    for (const p of ports.slice(0, 6)) if (p.id && list[0]?.link) s.link(p.id, list[0].link, 1);
    return s.done();
  }

  if (d.kind === 'pid') {
    const th = rows(d, 'threads'), top = Math.max(0.1, ...th.map(r => r.weight ?? 0));
    const mid = columns(`${d.title} (${arg}), ${th.length} luồng`, th.map(r => ({ label: r.cells[0], sub: cell(d, 'threads', r, 'CPU đã dùng'), tone: r.tag === 'D' ? 'warn' : 'metal', size: 0.12 + ((r.weight ?? 0) / top) * 0.6, heat: r.tag === 'R' ? 0.8 : 0, tip: `Luồng ${cell(d, 'threads', r, 'TID')}: ${cell(d, 'threads', r, 'Trạng thái')}\nCPU đã dùng ${cell(d, 'threads', r, 'CPU đã dùng')}` })), { part: 'threads', tray: 'process', maxW: 14 });
    const files = rows(d, 'fds').filter(r => ['deleted', 'file'].includes(r.tag ?? '')), nets = rows(d, 'net'), total = value(fact(d, 'RAM')?.value ?? '') ?? 0;
    const tint: Tone[] = ['ram0', 'ram4', 'ram2'], all = rows(d, 'memory'), whole = all.find(r => r.cells[0] === 'Đang nằm trong RAM')?.weight, mine = all.find(r => r.cells[0] === 'Trong đó của riêng nó')?.weight ?? 0;
    // Windows tells the whole and what of it belongs to this one alone, Linux the parts.
    const own: Row[] = whole ? [{ cells: ['Của riêng nó', bytes(mine)], weight: mine }, { cells: ['Dùng chung với chương trình khác', bytes(Math.max(0, whole - mine))], weight: Math.max(0, whole - mine) }] : all.slice(0, 3).filter(r => !/Đỉnh|Không ai/.test(r.cells[0]));
    const links: Item[] = ['Chương trình', 'Thư mục làm việc', 'Gốc hệ thống file'].flatMap(k => { const f = fact(d, k); return f?.link ? [{ label: base(f.value), sub: k, id: f.link, tone: (f.link.startsWith('dir') ? 'dir' : 'conf') as Tone, size: 0.1 }] : []; });
    const home = fact(d, 'Thuộc về');
    compose(s, {
      mid,
      left: [tiles('Kết nối mạng', nets.map(r => known(r, r.tag === 'listen' ? 'chip' : 'metal', { label: short(r.cells[0].replace(/^\S+ → /, '→ '), 34), sub: r.cells[2], size: 0.05 })), { part: 'net', maxW: 11, cap: 12 })],
      right: [tiles('Chạy từ đâu', links, { maxW: 11 }), tiles('File đang mở', files.map(r => known(r, r.tag === 'deleted' ? 'warn' : 'conf', { label: base(r.cells[0]), sub: r.tag === 'deleted' ? 'đã xóa, còn giữ chỗ' : `số ${r.cells[1]}`, size: 0.05, tip: r.cells[0] })), { part: 'fds', cap: 10, total: rows(d, 'fds').length, maxW: 11, severity: worst(d, 'fds') }), tiles('Thư viện của hãng khác', rows(d, 'libs').filter(r => r.tag !== 'own').map(r => known(r, 'conf', { label: base(r.cells[0]), sub: short(r.cells[1], 24), size: 0.05, tip: r.cells.join('\n') })), { part: 'libs', cap: 8, maxW: 11, severity: worst(d, 'libs') })],
      front: [total ? bar(`RAM ${fact(d, 'RAM')?.value}`, own.map((r, i): Seg => ({ label: r.cells[0], sub: r.cells[1], v: r.weight ?? 0, tone: tint[i] })), sum(own.map(r => r.weight ?? 0)), { w: 20, part: 'memory' }) : null],
      back: [
        home?.link ? tiles('Thuộc về', [{ label: home.value, id: home.link, tone: home.link.startsWith('ctr') ? 'container' : 'service', size: 0.2 }]) : null,
        tiles('Cha và con', rows(d, 'tree').map(r => known(r, r.tag === 'đang xem' ? 'process' : 'metal', { label: program(r.cells[0]), sub: r.cells[1], size: Math.min(1, scale(r.weight ?? 0, 2 * 1024 ** 3)) })), { part: 'tree', maxW: 26, cap: 14 }),
      ],
    });
    for (const n of nets) if (n.link && s.at.has('part:threads')) s.link(n.link, 'part:threads', n.tag === 'conn' ? 1 : 0);
    return s.done();
  }

  if (d.kind === 'port') {
    const peers = rows(d, 'peers'), most = Math.max(1, ...peers.map(r => r.weight ?? 0)), who = d.facts.filter(f => f.label === 'Chương trình đang nghe' || f.label === 'Thuộc về'), behind = rows(d, 'behind');
    const end = d.facts.find(f => f.label === 'Chứng chỉ hết hạn'), q = /(\d+) đang chờ, tối đa (\d+)/.exec(fact(d, 'Hàng chờ kết nối mới')?.value ?? '');
    const gate: Section = {
      w: 9, d: 8,
      draw(st, px, pz, w, z) {
        const y = st.plate(d.title, px, pz, w, z), tone: Tone = arg.includes(':local:') ? 'local' : 'chip', cz = pz - 0.5;
        st.box({ x: px, y, z: cz, w: 5.4, h: 1.5, d: 3.6, tone, id: 'gate', line: d.notes[0]?.severity === 'crit' ? 'crit' : undefined }, d.title);
        st.text(arg.split(':').pop()!, px - 2.3, y + 1.5, cz, 1.6, 5, { on: tone });
        if (q && Number(q[1])) st.pin(`Hàng chờ ${q[1]} trên ${q[2]}`, 'kết nối mới chưa ai nhận', px + 2.7, y + 0.8, cz + 1.8, 'plain', 60, 'gate');
      },
    };
    compose(s, {
      mid: gate,
      left: [columns('Ai đang nối vào', peers.map(r => ({ label: r.cells[0], sub: many(r, r.cells[3]), id: r.link, tone: 'metal', size: 0.1 + ((r.weight ?? 0) / most) * 0.7, tip: `${r.cells[0]}\n${many(r, r.cells[3] && `trễ ${r.cells[3]}`)}${r.cells[4] ? `\nnhận ${r.cells[4]}, gửi ${r.cells[5]}` : ''}` })), { part: 'peers', none: none(d, 'peers', arg.startsWith('udp') ? 'UDP không giữ kết nối' : 'Không có máy nào'), maxW: 16, cap: 15 })],
      right: [pods(d, worst(d, 'behind')), tiles('Chương trình nhận', who.map(f => ({ label: f.value, sub: f.label === 'Thuộc về' ? 'service hoặc container' : 'tiến trình', id: f.link, tone: f.link?.startsWith('ctr') ? 'container' : f.link?.startsWith('svc') ? 'service' : 'process', size: 0.2 })), { maxW: 10 })],
      front: [
        tiles('Địa chỉ web nhận ở port này', rows(d, 'urls').map(r => known(r, 'chip', { sub: r.cells[1], size: 0.15 })), { part: 'urls', cap: 6, maxW: 20, severity: worst(d, 'urls') }),
        tiles('Luật firewall nhắc tới port này', rows(d, 'fw').map(r => known(r, r.tag === 'drop' ? 'crit' : 'conf', { label: short(r.cells[0], 40), sub: win ? `${r.cells[1]}, từ ${r.cells[2]}` : `${r.cells[1]}, chuỗi ${r.cells[2]}`, size: 0.2 })), { part: 'fw', cap: 6, maxW: 24 }),
        end?.at ? tiles('Chứng chỉ TLS', [{ label: `Còn ${Math.floor((end.at - d.taken_at) / 86400)} ngày`, sub: `hết hạn ${day(end.at)}`, id: 'part:tls', tone: end.severity === 'crit' ? 'crit' : end.severity === 'warn' ? 'warn' : 'conf', size: 0.3 }], { part: 'tls' }) : null,
      ],
    });
    for (const r of peers) if (r.link) s.link(r.link, 'gate', Math.log2((r.weight ?? 0) + 1));
    for (const f of who) if (f.link) s.link('gate', f.link, 1);
    for (const r of behind.slice(0, 12)) s.link('gate', r.link ?? `behind:${r.cells[0]}`, 1);
    return s.done();
  }

  if (d.kind === 'peer') {
    const uses = rows(d, 'uses'), bad = rows(d, 'conns'), behind = rows(d, 'behind'), virtual = d.parts.some(p => p.id === 'behind');
    const tower: Section = {
      w: 9, d: 8,
      draw(st, px, pz, w, z) {
        const y = st.plate(d.title, px, pz, w, z, undefined, worst(d, 'behind')), cz = pz - 0.5;
        // The address of a Service is no machine, only a place where the ways part.
        if (virtual) { st.box({ x: px, y, z: cz, w: 5.4, h: 0.7, d: 3.6, tone: 'chip', id: 'tower' }, d.title); st.text('Service', px - 2.3, y + 0.7, cz, 1.1, 5, { on: 'chip' }); return; }
        st.box({ x: px, y, z: cz, w: 2.6, h: 4.6, d: 3.6, tone: 'metal', id: 'tower' }, d.title);
        for (let i = 0; i < 4; i++) st.boxes.push({ x: px, y: y + 0.7 + i * 0.95, z: cz + 1.82, w: 2, h: 0.16, d: 0.06, tone: 'store', line: false });
      },
    };
    const seen = new Map<string, Row>();
    for (const r of bad) if (r.link && !seen.has(r.link)) seen.set(r.link, r);
    compose(s, {
      mid: tower,
      right: [pods(d, worst(d, 'behind')), tiles('Dùng để làm gì', uses.map((r, i) => known(r, 'chip', { sub: many(r, r.cells[2]), id: `use:${i}`, size: 0.1 })), { part: 'uses', maxW: 14 }), tiles('Tiến trình bên server', [...seen.values()].map(r => known(r, 'process', { label: cell(d, 'conns', r, 'Tiến trình'), size: 0.1 })), { part: 'conns', maxW: 14, cap: 8 })],
      front: [tiles(titleOf(d, 'logins', ''), rows(d, 'logins').map(r => known(r, r.severity === 'warn' ? 'warn' : 'metal', { sub: [r.cells[1], r.cells[2], r.at && ago(r.at, d.taken_at)].filter(Boolean).join(', '), size: 0.1, severity: undefined })), { part: 'logins', cap: 8, maxW: 34, severity: worst(d, 'logins') })],
      back: [log(d, 'ssh', 'Log SSH từ máy này')],
    });
    uses.forEach((r, i) => s.link('tower', `use:${i}`, Math.log2((r.weight ?? 0) + 1)));
    for (const r of behind.slice(0, 12)) s.link('tower', r.link ?? `behind:${r.cells[0]}`, 1);
    return s.done();
  }

  if (d.kind === 'nic' || d.kind === 'net') {
    const near = (id: string, title: string, o = {}) => tiles(title, rows(d, id).map(r => known(r, r.severity === 'warn' ? 'warn' : 'metal', { sub: r.cells[2], size: 0.05 })), { part: id, cap: 8, maxW: 12, ...o });
    const routes = tiles('Đường đi', rows(d, 'routes').map(r => known(r, r.tag === 'default' ? 'chip' : 'local', { sub: r.cells[1] === 'trực tiếp' ? `thẳng ra ${r.cells[2]}` : `qua ${r.cells[1]}, ${r.cells[2]}`, size: 0.05 })), { part: 'routes', maxW: 12 });
    if (d.kind === 'nic') {
      const card: Section = {
        w: 11, d: 7.4,
        draw(st, px, pz, w, z) {
          const y = st.plate(`${arg}  ${fact(d, 'Địa chỉ')?.value ?? ''}`, px, pz, w, z, 'raw', d.notes[0]?.severity), cz = pz - 0.4;
          st.box({ x: px, y, z: cz, w: 9, h: 0.4, d: 4.2, tone: 'chip', id: 'card' }, `Đang nhận ${fact(d, 'Đang nhận')?.value ?? '?'}\nĐang gửi ${fact(d, 'Đang gửi')?.value ?? '?'}`);
          st.box({ x: px - 3, y: y + 0.4, z: cz, w: 2.2, h: 1.3, d: 2.2, tone: 'metal' });
          st.box({ x: px + 1.6, y: y + 0.4, z: cz, w: 2.2, h: 0.35, d: 2.2, tone: 'local' });
          st.pin(`Vào ${fact(d, 'Đang nhận')?.value ?? ''}`, 'tốc độ nhận lúc này', px - 3, y + 1.7, cz, 'plain', 70, 'card');
          st.pin(`Ra ${fact(d, 'Đang gửi')?.value ?? ''}`, 'tốc độ gửi lúc này', px + 1.6, y + 0.75, cz, 'plain', 69, 'card');
        },
      };
      const peers = rows(d, 'peers'), most = Math.max(1, ...peers.map(r => r.weight ?? 0));
      compose(s, { mid: card, left: [columns('Máy đang nối qua card này', peers.map(r => ({ label: r.cells[0], sub: r.cells[2], id: r.link, size: 0.1 + ((r.weight ?? 0) / most) * 0.6, tip: `${r.cells[0]}\n${r.cells[1]} kết nối: ${r.cells[2]}` })), { part: 'peers', none: none(d, 'peers', 'Không có máy nào'), maxW: 16, cap: 15 })], right: [routes], front: [near('neigh', 'Máy cùng mạng', { maxW: 26 })] });
      for (const r of peers) if (r.link) s.link(r.link, 'card', Math.log2((r.weight ?? 0) + 1));
      return s.done();
    }
    const cards = tiles('Card mạng của server', rows(d, 'addr').filter(r => !/^(lo$|Loopback )/.test(r.cells[0])).map(r => known(r, 'chip', { sub: r.cells[1], size: 0.05 })), { part: 'addr', maxW: 13 });
    const out = d.facts.filter(f => f.link?.startsWith('peer:')).map(f => ({ label: f.value, sub: f.label, id: f.link, tone: 'metal' as Tone, size: 0.3 }));
    compose(s, {
      mid: cards ?? tiles('Mạng', [{ label: snap.host.hostname }])!,
      left: [tiles('Ra ngoài qua', out, { maxW: 11 }), routes],
      right: [tiles('Mạng của container', rows(d, 'nets').map(r => known(r, r.tag === 'ctr' ? 'container' : 'local', { label: r.cells[0].trim(), sub: r.cells[1] || r.cells[2], size: r.tag === 'ctr' ? 0.15 : 0.02 })), { part: 'nets', maxW: 13 }), tiles('Thư mục đang chia sẻ', rows(d, 'shares').map(r => known(r, r.tag === 'own' ? 'local' : 'dir', { sub: r.cells[1], size: r.tag === 'own' ? 0.02 : 0.2 })), { part: 'shares', maxW: 13, severity: worst(d, 'shares') })],
      front: [tiles(win ? 'Windows Firewall, chiều vào' : 'Firewall ufw', rows(d, 'ufw').filter((r, i, all) => all.findIndex(x => x.cells.slice(0, 3).join() === r.cells.slice(0, 3).join()) === i).map(r => known(r, r.tag === 'drop' ? 'crit' : 'conf', { sub: `${r.cells[1]} từ ${r.cells[2]}`, size: r.tag === 'drop' ? 0.3 : 0.05 })), { part: 'ufw', maxW: 19, cap: 12, severity: worst(d, 'ufw') }), near('neigh', 'Máy cùng mạng')],
      back: [tiles('Kết nối theo trạng thái', rows(d, 'states').map(r => known(r, 'metal', { sub: r.cells[1], size: 0.1 + Math.min(1, Math.log10((r.weight ?? 0) + 1) / 4) })), { part: 'states', maxW: 30 })],
    });
    return s.done();
  }

  if (d.kind === 'disk') {
    const parts = rows(d, 'parts'), total = value(fact(d, 'Dung lượng')?.value ?? '') ?? 1, busy = fact(d, 'Bận')?.value ?? '';
    const platter: Section = {
      w: 10, d: 9,
      draw(st, px, pz, w, z) {
        const y = st.plate(`${win ? d.title : arg}  ${fact(d, 'Dung lượng')?.value ?? ''}`, px, pz, w, z, 'parts', d.notes[0]?.severity), cz = pz - 0.5, high = y + 3 * 0.95 + 0.8, how = fact(d, 'Bận')?.severity;
        for (let k = 0; k < 4; k++) st.cyls.push({ x: px, y: y + k * 0.95, z: cz, r: 2.9, h: 0.8, tone: k % 2 ? 'store' : 'metal', id: 'part:parts' });
        st.at.set('platter', [px, high, cz]);
        st.pin(`Bận ${busy.replace(' thời gian', '')}`, ['Đang đọc', 'Đang ghi'].flatMap(k => fact(d, k)?.value.replace(/ \(.*/, '').replace(/^/, `${k.slice(5)} `) ?? []).join(', '), px, high, cz, how === 'crit' || how === 'warn' ? how : 'plain', 80);
      },
    };
    const leaf = parts.filter((r, i) => r.cells[4] || !parts[i + 1]?.cells[0].startsWith(`${/^\s*/.exec(r.cells[0])![0]}  `));
    const io = rows(d, 'io'), now = io.filter(r => r.tag === 'now');
    compose(s, {
      mid: platter,
      left: [columns('Ai đang đọc ghi', (now.length ? now : io).slice(0, 12).map(r => ({ label: r.cells[0], sub: now.length ? `ghi ${r.cells[3]}` : `tổng ${r.cells[4]}`, id: r.link, size: 0.1 + (now.length ? scale(r.weight ?? 0, Math.max(...now.map(n => n.weight ?? 0))) * 0.6 : 0), tip: `${r.cells[0]} (${r.cells[1]})\nđọc ${r.cells[2]}, ghi ${r.cells[3]}\ntừ lúc chạy ${r.cells[4]}` })), { part: 'io', none: none(d, 'io'), maxW: 15, total: io.length })],
      front: [bar('Chia thành', leaf.map((r): Seg => ({ label: r.cells[4] || r.cells[0].trim(), sub: `${r.cells[2]}${r.cells[5] ? `, dùng ${r.cells[5]}` : ''}`, v: r.weight ?? 0, tone: r.severity === 'crit' ? 'crit' : r.severity === 'warn' ? 'warn' : 'store', id: r.link })), Math.max(total, sum(leaf.map(r => r.weight ?? 0))), { w: 30, part: 'parts', d: 3 })],
      back: [log(d, 'kernel', win ? titleOf(d, 'kernel', '') : 'Kernel nói gì về ổ này')],
    });
    for (const r of now) if (r.link) s.link(r.link, 'platter', 1, 'store');
    return s.done();
  }

  if (d.kind === 'cpu') {
    const cores = rows(d, 'cores'), k = Math.max(1, Math.ceil(Math.sqrt(cores.length * 1.4))), step = 3.1, W = Math.max(11, k * step + 1), D = Math.max(7, Math.ceil(cores.length / k) * step + 1);
    const chip: Section = {
      w: W + 1.4, d: D + 2.3,
      draw(st, px, pz, w, z) {
        const base = st.plate(`CPU ${cores.length} nhân, dùng ${fact(d, 'Đang dùng')?.value ?? '?'}`, px, pz, w, z, 'cores'), mid = pz - 0.45, foot = base + 0.42;
        st.box({ x: px, y: base, z: mid, w: W, h: 0.42, d: D, tone: 'chip', id: 'part:cores' });
        cores.forEach((r, i) => {
          const cx = px + ((i % k) - (k - 1) / 2) * step, cz = mid + (Math.floor(i / k) - (Math.ceil(cores.length / k) - 1) / 2) * step;
          let y = foot;
          // From the bottom: programs, kernel, waiting for disk, interrupts, taken by the hypervisor
          ([['Chương trình', 'ram4'], ['Kernel', 'ram2'], ['Chờ ổ đĩa', 'warn'], ['Ngắt', 'cache'], ['Steal', 'crit']] as [string, Tone][]).forEach(([what, tone]) => {
            const h = ((value(cell(d, 'cores', r, what)) ?? 0) / 100) * 5;
            if (h < 0.04) return;
            st.box({ x: cx, y, z: cz, w: 1.7, h, d: 1.7, tone, id: `core:${i}` }, `${r.cells[0]}: đang dùng ${r.cells[1]}\n${(d.parts.find(p => p.id === 'cores')?.table?.columns ?? []).slice(2).map((c, i) => `${c.toLowerCase()} ${r.cells[i + 2]}`).join(', ')}`);
            y += h;
          });
          st.boxes.push({ x: cx, y: foot, z: cz, w: 1.8, h: 5, d: 1.8, tone: 'store', glass: true, id: `core:${i}` });
          if (cores.length <= 16 || (r.weight ?? 0) > 90) st.pin(`${r.cells[0]} ${r.cells[1]}`, `app ${r.cells[2]}, kernel ${r.cells[3]}`, cx, y, cz, (r.weight ?? 0) > 90 ? 'crit' : 'plain', 40 + (r.weight ?? 0) / 10, `core:${i}`);
        });
      },
    };
    const list = rows(d, 'procs');
    compose(s, {
      mid: chip,
      right: [columns('Ai đang dùng CPU', list.slice(0, 20).map(r => ({ label: program(r.cells[0]), sub: `${r.cells[1]}, ${r.cells[4] || r.cells[3]}`, id: r.link, size: Math.min(1, (r.weight ?? 0) / 110), heat: Math.min(1, (r.weight ?? 0) / 100), tip: `${short(r.cells[0], 90)}\nCPU ${r.cells[1]} của một nhân, PID ${r.cells[2]}` })), { part: 'procs', maxW: 19, total: list.length })],
      left: [tiles('Bị bóp vì giới hạn', rows(d, 'throttle').map(r => known(r, 'warn', { sub: `${r.cells[1]} số lần`, size: Math.min(1, (r.weight ?? 0) / 100) })), { part: 'throttle', maxW: 10 }), tiles('Đang kẹt chờ ổ đĩa', rows(d, 'blocked').map(r => known(r, 'warn', { label: program(r.cells[0]), sub: r.cells[1] })), { part: 'blocked', maxW: 10, severity: 'warn' })],
    });
    return s.done();
  }

  if (d.kind === 'mem') {
    const parts = rows(d, 'split'), tone: Record<string, Tone> = { used: 'ram0', shared: 'ram4', kernel: 'ram2', cache: 'cache', free: 'metal' };
    const own = rows(d, 'owners'), all = sum(own.map(r => r.weight ?? 0));
    const swap = /^(.+?) trên (.+)$/.exec((fact(d, 'Swap') ?? fact(d, 'Pagefile'))?.value ?? ''), su = value(swap?.[1] ?? '') ?? 0, st = value(swap?.[2] ?? '') ?? 0;
    compose(s, {
      mid: bar(`RAM ${fact(d, 'Tổng')?.value ?? ''}, còn dùng được ${fact(d, 'Còn dùng được')?.value ?? ''}`, parts.map((r): Seg => ({ label: r.cells[0], sub: r.cells[1], v: r.weight ?? 0, tone: tone[r.tag ?? ''] ?? 'metal', glass: r.tag === 'free' })), sum(parts.map(r => r.weight ?? 0)), { w: 40, d: 4, part: 'split' }),
      front: [
        columns(titleOf(d, 'owners', 'Service và container nào dùng'), own.slice(0, 18).map(r => ({ label: r.cells[0], sub: r.cells[1], id: r.link, tone: r.link?.startsWith('ctr') ? 'container' : r.link ? 'service' : 'metal', size: scale(r.weight ?? 0, all), tip: `${r.cells[0]}\n${r.cells[1]}, ${r.cells[2]} tiến trình` })), { part: 'owners', maxW: 30, total: own.length }),
        st ? tank(win ? 'Pagefile' : 'Swap', [{ label: 'Đã dùng', sub: bytes(su), v: su, tone: su > st * 0.5 ? 'warn' : 'store' }, { label: 'Trống', sub: bytes(st - su), v: st - su, tone: 'metal', glass: true }], st, 'sys') : null,
      ],
      back: [tiles(win ? titleOf(d, 'oom', '') : 'Bị kill vì hết RAM', rows(d, 'oom').map(r => known(r, 'crit', { sub: `${r.cells[1]}${r.at ? `, ${ago(r.at, d.taken_at)}` : ''}`, size: 0.25 })), { part: 'oom', maxW: 34, cap: 8 })],
    });
    return s.done();
  }

  if (d.kind === 'kube') {
    const why = new Map(rows(d, 'sick').map(r => [r.cells[0], r])), all = rows(d, 'all'), here = rows(d, 'pods'), apart = (full: string): [string, string] => { const i = full.indexOf('/'); return [full.slice(0, i), full.slice(i + 1)]; };
    // Beside the scene there is room for a few words: neither the name Kubernetes has for it nor that of the image.
    const brief = (t: string) => t.replace(/^[A-Z]\w+: /, '').replace(/ registry\S+|( image) \S+(?=:)/, '$1').split(', Kubernetes')[0];
    const block = (r: Row): Item => {
      const [ns, pod] = apart(r.cells[0]), bad = why.get(r.cells[0]), done = r.tag === 'done';
      return { label: shortPod(pod, r.cells[3]), sub: bad ? brief(bad.cells[1]) : r.cells[1], id: r.link ?? `pod:${r.cells[0]}`, tone: done ? 'local' : inner(ns) ? 'metal' : 'container', size: done ? 0.08 : 0.8, severity: bad?.severity ?? r.severity, tip: `${pod}\nnamespace ${ns}\n${bad ? bad.cells[1] : r.cells[1]}${r.cells[2] && !r.cells[2].startsWith('0 ') ? `, khởi động lại ${r.cells[2]}` : ''}` };
    };
    // Those in trouble first, then those of people, then those of the cluster itself.
    const rank = (i: Item) => (i.severity === 'crit' ? 0 : i.severity === 'warn' ? 1 : i.tone === 'container' ? 2 : i.tone === 'metal' ? 3 : 4);
    const crew = (list: Row[]) => list.map(block).sort((a, b) => rank(a) - rank(b)), nodes = rows(d, 'nodes');
    const machines: Rack[] = nodes.length
      ? nodes.slice(0, 30).map(r => ({ label: r.cells[0], sub: [r.severity === 'crit' || r.severity === 'warn' ? r.cells[1] : r.cells[2], r.cells[5]].filter(Boolean).join(', '), severity: r.severity, cubes: crew(all.filter(p => p.cells[3] === r.cells[0])).slice(0, 126) }))
      : [{ label: snap.host.hostname, sub: `${here.length} pod trên máy này`, cubes: crew(here) }];
    const waiting = all.filter(p => !p.cells[3]), lines = rows(d, 'events').slice(0, 7).reverse().map(r => ({ text: short(`${r.at ? `${moment(r.at).slice(11, 16)}  ` : ''}${r.cells[1]}: ${r.cells[0]}`, 110), severity: 'warn' as Severity }));
    if (waiting.length) machines.push({ label: 'Chưa node nào nhận', sub: `${waiting.length} pod đang chờ`, bare: true, cubes: crew(waiting) });
    const soon = rows(d, 'certs').filter((r, i) => i < 2 || r.severity === 'warn' || r.severity === 'crit').slice(0, 5);
    compose(s, {
      mid: racks(nodes.length ? `Cụm có ${nodes.length} node` : 'Pod trên máy này', machines, { part: nodes.length ? 'nodes' : 'pods', maxW: machines.length > 6 ? 48 : 34 }),
      left: [
        tiles('Service', rows(d, 'svcs').map(r => known(r, r.tag === 'public' ? 'chip' : 'local', { label: apart(r.cells[0])[1], sub: [r.cells[2].split(' ').slice(1).join(' '), r.severity === 'warn' ? 'không có ai phía sau' : r.cells[3]].filter(Boolean).join(', '), size: r.tag === 'public' ? 0.15 : 0.05, tip: `${r.cells[0]}\n${r.cells[1]} ${r.cells[2]}\n${r.cells[3]}` })), { part: 'svcs', maxW: 11, cap: 10 }),
        tiles('Tên miền vào cụm', rows(d, 'ings').map(r => known(r, 'chip', { sub: r.cells[1], size: 0.1 })), { part: 'ings', maxW: 11, cap: 6 }),
      ],
      right: [
        tiles('Ổ đĩa của pod', rows(d, 'pvcs').map(r => known(r, 'crate', { label: apart(r.cells[0])[1], sub: [r.cells[2], r.cells[1]].filter(Boolean).join(', '), size: 0.2 })), { part: 'pvcs', maxW: 10, cap: 8 }),
        tiles('Chứng chỉ hết hạn sớm nhất', soon.map(r => known(r, 'conf', { label: base(r.cells[0]), sub: r.cells[1], size: 0.05, tip: `${r.cells[0]}\n${r.cells[1]}` })), { part: 'certs', maxW: 10 }),
      ],
      front: [
        // Which pod it is and why is said by the pod itself, so there is no pin here.
        tiles('Workload', rows(d, 'loads').map(r => ({ label: apart(r.cells[0])[1], sub: `${r.cells[1]} ${r.cells[2]}`, id: 'part:loads', tone: r.severity === 'crit' || r.severity === 'warn' ? 'warn' : 'service', size: Math.min(0.7, 0.06 + Math.log10((r.weight ?? 1) + 1) * 0.4), tip: 'Workload: bấm để xem đủ' })), { part: 'loads', maxW: 40, cap: 16 }),
        tiles('Việc hẹn giờ', rows(d, 'crons').map(r => known(r, r.tag === 'off' ? 'local' : 'conf', { label: apart(r.cells[0])[1], sub: `${r.cells[1]}${r.tag === 'off' ? ', đang tắt' : ''}`, size: 0.05 })), { part: 'crons', maxW: 12, cap: 6 }),
      ],
      back: [board('Cảnh báo gần đây của cụm', lines, 'events', 34)],
    });
    return s.done();
  }

  if (d.kind === 'os') {
    const log14 = rows(d, 'changed').filter(r => r.at), today = dayNumber(d.taken_at), days = Array.from({ length: 14 }, (_, i) => today - 13 + i);
    const kinds: [string, Tone, string][] = [['file', 'conf', 'file cấu hình'], ['pkg', 'data', win ? 'phần mềm, bản vá' : 'gói phần mềm'], ['svc', 'service', win ? 'service, driver mới' : 'service mới'], ['user', 'ram3', 'tài khoản']], said = new Map<number, string[]>();
    const time: Section = {
      w: 32, d: 7.6,
      draw(stg, px, pz, w, z) {
        const base = stg.plate('Vừa thay đổi, 14 ngày qua', px, pz, w, z, 'changed'), step = (w - 1.6) / days.length;
        days.forEach((n, i) => {
          const cx = px - w / 2 + 0.8 + (i + 0.5) * step, cz = pz + z / 2 - 4.4;
          let y = base, all = 0;
          for (const [tag, tone, label] of kinds) {
            const c = log14.filter(r => r.tag === tag && dayNumber(r.at!) === n).length;
            if (!c) continue;
            const h = Math.min(6, 0.4 + Math.sqrt(c) * 0.62);
            stg.box({ x: cx, y, z: cz, w: 1.6, h, d: 2.6, tone, id: 'part:changed' });
            said.set(n, [...(said.get(n) ?? []), `${c} ${label}`]);
            y += h; all += c;
          }
          if (all) stg.pin(day(n * 86400 + 43200), said.get(n)!.join(', '), cx, y, cz, 'plain', Math.min(60, all), 'part:changed');
          stg.boxes.push({ x: cx, y: base, z: cz, w: 1.8, h: 0.07, d: 2.8, tone: 'local', id: 'part:changed' });
          stg.text(day(n * 86400 + 43200), cx - 0.8, base, cz + 1.95, 0.56, 2);
        });
      },
    };
    const recent = log14.filter(r => r.tag === 'file').slice(0, 8);
    compose(s, {
      mid: time,
      left: [tiles(win ? 'Đăng nhập không được' : 'Đăng nhập SSH không được', rows(d, 'failed').map(r => known(r, 'warn', { sub: `${r.cells[1]} lần: ${short(r.cells[2], 24)}`, size: Math.min(1, (r.weight ?? 0) / 100) })), { part: 'failed', maxW: 12, cap: 6, severity: worst(d, 'failed') }), tiles('Tài khoản vào được', rows(d, 'users').filter(r => cell(d, 'users', r, 'Trạng thái') !== 'đang khóa').map(r => known(r, r.tag === 'admin' ? 'ram3' : 'metal', { sub: win ? [r.cells[2] ? `quyền ${r.cells[2]}` : 'quyền thường', r.severity && r.cells[3]].filter(Boolean).join(', ') : r.cells[2] ? `quyền ${r.cells[2]}` : r.cells[3] || 'không có khóa SSH', size: r.tag === 'admin' ? 0.2 : 0.05 })), { part: 'users', maxW: 12 })],
      right: [tiles('File cấu hình mới sửa', recent.map(r => known(r, 'conf', { label: base(r.cells[0]), sub: ago(r.at!, d.taken_at), size: 0.05, tip: `${r.cells[0]}\nsửa ${ago(r.at!, d.taken_at)}` })), { part: 'changed', maxW: 12, total: log14.length }), tiles(win ? 'Service không chạy được' : 'Unit đang hỏng', rows(d, 'units').map(r => known(r, 'crit', { label: r.cells[0].replace('.service', ''), sub: short(r.cells[win ? 2 : 1], 30), size: 0.15 })), { part: 'units', maxW: 12, severity: 'crit' })],
      front: [tiles('Việc chạy theo giờ', rows(d, 'jobs').map(r => known(r, r.tag === 'timer' ? 'service' : 'conf', { label: short(r.cells[0], 34), sub: short(r.cells[1], 30), size: 0.05 })), { part: 'jobs', maxW: 40, cap: 10 })],
      back: [log(d, 'kernel', 'Cảnh báo của kernel') ?? events(d)],
    });
    return s.done();
  }

  if (d.kind === 'evt') {
    const bad = rows(d, 'errors'), logs = rows(d, 'logs'), other = logs.map(r => known(r, r.severity ? 'warn' : 'log', { label: nameOf(r.link ?? '', snap).replace(/^Log /, ''), sub: r.cells[1], size: 0.05, tip: `${r.cells[0]}\n${r.cells[1]}` }));
    if (!arg) { compose(s, { mid: tiles(d.title, other, { part: 'logs', cap: 40, maxW: 44 }) ?? columns(d.title, [], { none: none(d, 'logs', 'Không có log nào') }) }); return s.done(); }
    const most = Math.max(10, ...bad.map(r => r.weight ?? 0));
    compose(s, {
      mid: columns(titleOf(d, 'errors', d.title), bad.map(r => ({ label: r.cells[0], sub: `${r.cells[2]} lần, mã ${r.cells[1]}`, id: 'part:errors', tone: r.severity === 'crit' ? 'crit' : 'warn', size: 0.1 + scale(r.weight ?? 1, most) * 0.8, tip: `${r.cells[0]}, mã ${r.cells[1]}\n${r.cells[2]} lần\n${short(r.cells[3], 160)}` })), { part: 'errors', none: none(d, 'errors', 'Không có lỗi hay cảnh báo nào'), maxW: 26, cap: 18, severity: worst(d, 'errors') }),
      right: [tiles('Các log khác', other, { part: 'logs', maxW: 12, cap: 10 })],
      back: [log(d, 'list', titleOf(d, 'list', ''))],
    });
    return s.done();
  }
  return null;
}

/** The errors that Windows gathered in its Event Log, as a board */
const events = (d: Detail): Section | null => board(titleOf(d, 'errors', ''), rows(d, 'errors').slice(0, 9).toReversed().map(r => ({ text: short(`${r.cells[2]} lần  ${r.cells[0]} ${r.cells[1]}: ${r.cells[3]}`, 110), severity: r.severity ?? 'warn' })), 'errors');
/** What a service of Windows is there for: the sites of IIS, the folders it shares, whoever is on its desktops... */
const SERVES: [part: string, tone: Tone, sub: number][] = [
  ['sites', 'chip', 2], ['pools', 'service', 3], ['shares', 'dir', 1], ['guests', 'metal', 1], ['now', 'ram3', 3], ['boxes', 'container', 1], ['vms', 'container', 1], ['zones', 'conf', 1], ['printers', 'metal', 2], ['caught', 'crit', 1], ['services', 'service', 1],
];
const serves = (d: Detail, known: (r: Row, tone: Tone, o?: Partial<Item>) => Item): (Section | null)[] => SERVES.map(([part, tone, sub]) => tiles(titleOf(d, part, ''), rows(d, part).map(r => known(r, r.severity === 'crit' ? 'crit' : r.severity === 'warn' ? 'warn' : tone, { sub: short(r.cells[sub] ?? '', 34), size: 0.15, tip: r.cells.filter(Boolean).slice(0, 4).join('\n') })), { part, cap: part === 'services' ? 30 : 8, maxW: 24, severity: worst(d, part) }));
