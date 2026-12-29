import { gb, rate } from './format';
import { NET, byDrive, drives, tip } from './names';
import type { Chapter, Snapshot, XNode } from './types';

/**
 * Turns a snapshot into plain shapes. No drawing happens here, and the same snapshot
 * always gives the same world. Axes: x to the right, z towards the viewer, y up.
 *
 *   outside | ports | applications on the kernel | storage
 *                   | hardware board (CPU, RAM)  |
 */
export type Tone =
  | 'ground' | 'slab' | 'kernel' | 'deck' | 'board' | 'chip' | 'metal' | 'gold' | 'service' | 'container' | 'process'
  | 'net' | 'local' | 'store' | 'crate' | 'cache' | 'dir' | 'log' | 'conf' | 'data' | 'ink' | 'crit' | 'warn' | 'ram0' | 'ram1' | 'ram2' | 'ram3' | 'ram4' | 'ram5';
/** y is the bottom of the box; x and z are its centre. heat 0..1 overrides the tone. */
export type Box = { x: number; y: number; z: number; w: number; h: number; d: number; tone: Tone; id?: string; heat?: number; glass?: boolean; line?: Tone | false };
export type Cyl = { x: number; y: number; z: number; r: number; h: number; tone: Tone; id?: string };
/** "on" is the surface the text is printed on, so that the text gets a colour that can be read there. */
export type Decal = { text: string; x: number; y: number; z: number; size: number; face: 'top' | 'front'; max: number; on?: Tone; ink?: Tone; px?: number; id?: string };
export type Pin = { text: string; x: number; y: number; z: number; tone: 'plain' | 'warn' | 'crit' | 'name' | 'mark'; id?: string; rank: number; chapter?: Chapter };
export type V3 = [number, number, number];
export type Link = { a: V3; b: V3; from: string; to: string; flow: number; tone: Tone; flat?: boolean };
export type Zone = { x: number; y: number; z: number; w: number; d: number };
export type World = {
  boxes: Box[]; cyls: Cyl[]; decals: Decal[]; pins: Pin[]; links: Link[]; hiddenLinks: number;
  at: Map<string, V3>; members: Map<string, Pin[]>; zones: Partial<Record<Chapter, Zone>> & { all: Zone };
  /** What to say when the mouse rests on something. */
  tips: Map<string, string>;
};

export const MAX_LINKS = 120;
/** Fixed parts of the machine stay visible; things that do not relate to the selection fade. */
const fixed = (id?: string) => !id || /^(#|part:|nic:|disk:|os$|net$|cpu$|mem$)/.test(id);
export const faded = (lit: Set<string> | null | undefined, id?: string) => !!lit && !fixed(id) && !lit.has(id!);
/** From this many programs on, the quiet ones move together. */
const MANY = 40;
const CELL = 1.15;
const textWidth = (s: string, size: number) => s.length * size * 0.62;
export const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);

type Cell<T> = { item: T; w: number; d: number; x: number; z: number };
/** Left to right, then a new row in front. Positions are relative to the centre of the shelf. */
export function shelf<T>(items: { item: T; w: number; d: number }[], maxW: number, gap: number) {
  const rows: { cells: Cell<T>[]; w: number; d: number }[] = [];
  for (const it of items) {
    let r = rows.at(-1);
    if (!r || r.w + gap + it.w > maxW) rows.push((r = { cells: [], w: -gap, d: 0 }));
    r.cells.push({ ...it, x: r.w + gap, z: 0 });
    r.w += gap + it.w;
    r.d = Math.max(r.d, it.d);
  }
  const W = Math.max(0, ...rows.map(r => r.w)), D = sum(rows.map(r => r.d)) + gap * Math.max(0, rows.length - 1);
  let z = -D / 2;
  for (const r of rows) {
    for (const c of r.cells) { c.x += c.w / 2 - W / 2; c.z = z + r.d - c.d / 2; }
    z += r.d + gap;
  }
  return { cells: rows.flatMap(r => r.cells), w: W, d: D };
}

/** What is wrong with something, in a few words that can follow its name. */
export const shortAlert = (n: XNode): string => {
  const d = n.detail;
  if (n.kind === 'mount') return d.problem ? (d.problem.length < 16 ? d.problem : 'báo lỗi') : d.read_only === 'locked' ? 'bị khóa ghi' : `đầy ${d.used}`;
  if (n.kind === 'service') return 'bị lỗi';
  if (n.kind === 'port') return 'mở ra mọi địa chỉ';
  if (d.status?.includes('(unhealthy)')) return 'báo không khỏe';
  if (d.state === 'exited') return 'đã dừng vì lỗi';
  return Number(d.restarts) > 0 ? `khởi động lại ${d.restarts} lần` : 'cần xem';
};

export function build(s: Snapshot): World {
  const boxes: Box[] = [], cyls: Cyl[] = [], decals: Decal[] = [], pins: Pin[] = [], links: Link[] = [];
  const at = new Map<string, V3>(), members = new Map<string, Pin[]>(), tips = new Map(s.nodes.map(n => [n.id, tip(n)]));
  const h = s.host, cost = new Map((s.health.findings ?? []).map(f => [f.node, f.penalty]));
  const kind = (...k: string[]) => s.nodes.filter(n => k.includes(n.kind)).sort((a, b) => a.id.localeCompare(b.id));
  const alert = (n: XNode, x: number, y: number, z: number) => {
    if (n.severity === 'crit' || n.severity === 'warn') pins.push({ text: `${n.label.length > 24 ? `${n.label.slice(0, 23)}…` : n.label} ${shortAlert(n)}`, x, y, z, tone: n.severity, id: n.id, rank: (n.severity === 'crit' ? 90 : 80) + Math.min(9, (cost.get(n.id) ?? 0) / 3) });
  };

  // ---- Applications, on one shared kernel
  type Tray = { item: XNode | XNode[]; w: number; d: number };
  const tray = (n: XNode): Tray => {
    const count = Math.max(1, n.members.length), cols = Math.ceil(Math.sqrt(count)), rows = Math.ceil(count / cols);
    return { item: n, w: Math.max(cols * CELL + 0.5, Math.min(textWidth(n.label, 0.46) + 0.5, 4.8), 2.2), d: rows * CELL + 1.25 };
  };
  // A big server has many programs that nobody talks to and that do nothing wrong. They share one tray, a tile each.
  const linked = new Set(s.edges.flatMap(e => [e.from, e.to])), apps = kind('process', 'service', 'container'), heavy = h.mem_total_kb * 0.02;
  const still = (n: XNode) => apps.length > MANY && !linked.has(n.id) && (n.severity === 'ok' || n.severity === 'info') && sum(n.members.map(m => m.rss_kb)) < heavy && sum(n.members.map(m => m.cpu)) < 10;
  const row = (k: XNode['kind'], name: string) => {
    const all = kind(k), quiet = all.filter(still), loud = all.filter(n => !quiet.includes(n));
    // A tray for two or three of them would save nothing.
    if (quiet.length < 6) return { k, name, count: all.length, trays: all.map(tray) as Tray[] };
    const cols = Math.ceil(Math.sqrt(quiet.length * 2.2));
    return { k, name, count: all.length, trays: [...loud.map(tray), { item: quiet, w: Math.max(cols * CELL + 0.5, 6), d: Math.ceil(quiet.length / cols) * CELL + 1.25 }] as Tray[] };
  };
  const groups = [row('process', 'Tiến trình lẻ'), row('service', 'Service hệ thống'), row('container', 'Container')].filter(g => g.count > 0);
  const area = sum(groups.flatMap(g => g.trays.map(t => (t.w + 0.6) * (t.d + 0.6))));
  const target = Math.max(17, Math.sqrt(area * 2));
  const decks = groups.map(g => ({ ...g, ...shelf(g.trays, target, 0.6) }));
  // A big server is seen from further away, so the names of its areas grow with it, as far as they fit.
  const big = Math.min(3, Math.max(1, target / 26)), title = (text: string, room: number, size = 0.72) => Math.max(size, Math.min(size * big, room / (text.length * 0.62)));
  const deckW = Math.max(14, ...decks.map(d => d.w)) + 1.2;
  const deckD = decks.map(d => d.d + 1.38 + 0.72 * big);
  const W = deckW + 1.2, D = sum(deckD) + 0.6 * (decks.length + 1) + 0.9;
  const KY = Math.max(1, 0.8 * big), DY = KY + 0.35;
  boxes.push({ x: 0, y: 0, z: 0, w: W, h: KY, d: D, tone: 'kernel', id: 'os' });
  tips.set('os', `Nhân Linux ${h.kernel}\nbấm để xem hệ điều hành, đăng nhập, những gì vừa thay đổi`);
  decals.push({ text: `Nhân Linux ${h.kernel}`, x: -W / 2 + 0.7, y: KY / 2, z: D / 2, size: 0.66 * big, face: 'front', max: W - 1.5, on: 'kernel', id: 'os' });
  let z0 = -D / 2 + 0.6;
  decks.forEach((deck, i) => {
    const dz = z0 + deckD[i] / 2;
    z0 += deckD[i] + 0.6;
    boxes.push({ x: 0, y: KY, z: dz, w: deckW, h: 0.35, d: deckD[i], tone: 'deck', id: '#app' });
    decals.push({ text: `${deck.name} (${deck.count})`, x: -deckW / 2 + 0.6, y: DY, z: dz + deckD[i] / 2 - 0.34 - 0.36 * big, size: 0.72 * big, face: 'top', max: deckW - 1 });
    for (const c of deck.cells) {
      const x = c.x, z = dz + c.z - 0.29 - 0.36 * big, base = 0.32;
      if (Array.isArray(c.item)) {
        const tiles = c.item, cols = Math.floor((c.w - 0.5) / CELL + 1e-6);
        tips.set(`quiet:${deck.k}`, `${tiles.length} thứ yên ắng\nkhông ai nối tới, ít tốn CPU và RAM, không có vấn đề`);
        boxes.push({ x, y: DY, z, w: c.w, h: base, d: c.d, tone: deck.k as Tone, id: `quiet:${deck.k}` });
        decals.push({ text: `${tiles.length} thứ yên ắng`, x: x - c.w / 2 + 0.25, y: DY + base, z: z + c.d / 2 - 0.42, size: 0.46, face: 'top', max: c.w - 0.4, on: deck.k as Tone, id: `quiet:${deck.k}` });
        tiles.forEach((n, j) => {
          const tx = x + ((j % cols) - (cols - 1) / 2) * CELL, tz = z - 0.35 + (Math.floor(j / cols) - (Math.ceil(tiles.length / cols) - 1) / 2) * CELL, kb = sum(n.members.map(m => m.rss_kb)), th = 0.2 + Math.min(1.2, Math.sqrt(kb / 1048576));
          boxes.push({ x: tx, y: DY + base, z: tz, w: 0.8, h: th, d: 0.8, tone: 'metal', heat: Math.min(1, sum(n.members.map(m => m.cpu)) / 60), id: n.id });
          at.set(n.id, [tx, DY + base + th, tz]);
          members.set(n.id, [{ text: n.label, x: tx, y: DY + base + th, z: tz, tone: 'name', rank: 60 }]);
        });
        continue;
      }
      const n = c.item, dead = n.members.length === 0;
      boxes.push({ x, y: DY, z, w: c.w, h: base, d: c.d, tone: n.kind as Tone, id: n.id, line: n.severity === 'crit' ? 'crit' : undefined });
      decals.push({ text: n.label, x: x - c.w / 2 + 0.25, y: DY + base, z: z + c.d / 2 - 0.42, size: 0.46, face: 'top', max: c.w - 0.4, on: n.kind as Tone, id: n.id });
      const cols = Math.ceil(Math.sqrt(Math.max(1, n.members.length))), rows = Math.ceil(n.members.length / cols);
      let tall = 0.9;
      const pinsHere: Pin[] = [];
      n.members.forEach((m, j) => {
        const mx = x + ((j % cols) - (cols - 1) / 2) * CELL, mz = z - 0.35 + (Math.floor(j / cols) - (rows - 1) / 2) * CELL;
        const mh = 0.3 + Math.min(2.6, Math.sqrt(m.rss_kb / 1048576) * 1.1);
        tall = Math.max(tall, mh + 0.45);
        boxes.push({ x: mx, y: DY + base, z: mz, w: 0.8, h: mh, d: 0.8, tone: m.state === 'Z' ? 'crit' : 'metal', heat: m.state === 'Z' ? undefined : Math.min(1, m.cpu / 60), id: n.id, line: m.state === 'D' ? 'warn' : undefined });
        pinsHere.push({ text: `${m.name} ${gb(m.rss_kb)}`, x: mx, y: DY + base + mh, z: mz, tone: 'name', rank: 60 - j });
      });
      members.set(n.id, pinsHere);
      // Containers are glass: isolated from each other, yet standing on the same kernel.
      if (n.kind === 'container') boxes.push({ x, y: DY + base, z: z - 0.35, w: c.w - 0.12, h: tall, d: c.d - 0.85, tone: 'container', id: n.id, glass: true });
      else if (dead) boxes.push({ x, y: DY + base, z: z - 0.35, w: c.w - 0.5, h: 0.7, d: c.d - 1.2, tone: 'crit', id: n.id, glass: true });
      at.set(n.id, [x, DY + base + tall, z - 0.35]);
      alert(n, x, DY + base + tall, z - 0.35);
    }
  });

  // ---- Ports: the outer column faces the network, the inner one only this machine
  const ports = kind('port').sort((a, b) => parseInt(a.label) - parseInt(b.label));
  const isLocal = (n: XNode) => n.id.split(':')[2] === 'local';
  const outer = ports.filter(p => !isLocal(p)), inner = ports.filter(isLocal);
  const perCol = Math.max(8, Math.floor((D - 2.2) / 1.35));
  const oc = Math.max(1, Math.ceil(outer.length / perCol)), ic = Math.ceil(inner.length / perCol);
  const PW = (oc + ic) * 1.9 + (ic ? 1.1 : 0.5), PX = -W / 2 - 2.6 - PW / 2;
  const pt = title('Port', PW - 0.7), PD = Math.min(perCol, Math.max(outer.length, inner.length, 4)) * 1.35 + 0.98 + pt, PZ = D / 2 - PD / 2;
  boxes.push({ x: PX, y: 0, z: PZ, w: PW, h: KY, d: PD, tone: 'slab', id: 'net' });
  tips.set('net', 'Mạng của server\nbấm để xem firewall, đường đi, DNS, mạng của container');
  decals.push({ text: 'Port', x: PX - PW / 2 + 0.35, y: KY, z: PZ + PD / 2 - 0.19 - pt / 2, size: pt, face: 'top', max: PW - 0.4 });
  const placePort = (n: XNode, i: number, x0: number, local: boolean) => {
    const x = x0 + Math.floor(i / perCol) * 1.9, z = PZ - PD / 2 + 0.9 + (i % perCol) * 1.35;
    boxes.push({ x, y: KY, z, w: 1.6, h: 0.55, d: 1.05, tone: local ? 'local' : 'net', id: n.id });
    decals.push({ text: n.label.replace('/tcp', '').replace('/udp', ' udp'), x: x - 0.68, y: KY + 0.55, z, size: 0.46, face: 'top', max: 1.4, on: local ? 'local' : 'net', id: n.id });
    at.set(n.id, [x, KY + 0.6, z]);
    alert(n, x, KY + 0.6, z);
  };
  outer.forEach((n, i) => placePort(n, i, PX - PW / 2 + 1.15, false));
  inner.forEach((n, i) => placePort(n, i, PX - PW / 2 + 1.15 + oc * 1.9 + 0.5, true));

  // ---- Machines outside
  const peers = kind('peer'), perRow = Math.max(8, Math.floor((D - 1.6) / 2.15)), ec = Math.max(1, Math.ceil(peers.length / perRow)), EW = ec * 4.4 + 0.2;
  const EX = PX - PW / 2 - 3.9 - EW / 2, et = title('Máy bên ngoài', EW - 0.4, 0.55), ED = Math.min(perRow, Math.max(1, peers.length)) * 2.15 + 1 + et, EZ = D / 2 - ED / 2;
  boxes.push({ x: EX, y: 0, z: EZ, w: EW, h: 0.5, d: ED, tone: 'slab', id: 'net' });
  decals.push({ text: 'Máy bên ngoài', x: EX - EW / 2 + 0.2, y: 0.5, z: EZ + ED / 2 - 0.25 - et / 2, size: et, face: 'top', max: EW - 0.2 });
  peers.forEach((n, i) => {
    const x = EX - EW / 2 + 0.85 + Math.floor(i / perRow) * 4.4, z = EZ - ED / 2 + 1.05 + (i % perRow) * 2.15;
    boxes.push({ x, y: 0.5, z: z - 0.1, w: 0.7, h: 1.45, d: 1.25, tone: 'metal', id: n.id });
    boxes.push({ x: x + 0.36, y: 1.45, z: z - 0.1, w: 0.04, h: 0.12, d: 0.9, tone: 'net', id: n.id, line: false });
    decals.push({ text: n.label, x: x + 0.5, y: 0.5, z: z + 0.1, size: 0.46, face: 'top', max: 3.1, id: n.id });
    at.set(n.id, [x, 1.9, z - 0.1]);
  });

  // ---- Hardware board
  const nCores = Math.max(1, h.core_pct.length || h.cores), cs = nCores > 32 ? 0.75 : 1.15;
  const cc = Math.ceil(Math.sqrt(nCores * 1.5)), cr = Math.ceil(nCores / cc);
  const CW = cc * cs + 0.9, CD = Math.max(cr * cs + 0.9, 3);
  const BD = CD + 2.68 + 0.72 * big, BZ = D / 2 + 2.4 + BD / 2, BY = 0.5;
  const RW = Math.max(16, W - CW - 5), BW = CW + RW + 4.6, BX = -W / 2 + BW / 2;
  boxes.push({ x: BX, y: 0, z: BZ, w: BW, h: BY, d: BD, tone: 'board', id: '#hw' });
  const cx = BX - BW / 2 + 1.4 + CW / 2, cz = BZ - 0.14 - 0.36 * big, bt = BZ + BD / 2 - 0.24 - 0.36 * big;
  boxes.push({ x: cx, y: BY + 0.12, z: cz, w: CW, h: 0.5, d: CD, tone: 'chip', id: 'cpu' });
  tips.set('cpu', `CPU ${nCores} nhân${h.cpu_pct === null ? '' : `, đang dùng ${Math.round(h.cpu_pct)}%`}\nbấm để xem ai đang dùng`);
  for (let i = 0, n = Math.floor(CW / 0.55); i < n; i++) for (const side of [-1, 1])
    boxes.push({ x: cx - CW / 2 + 0.3 + i * ((CW - 0.6) / Math.max(1, n - 1)), y: BY, z: cz + side * (CD / 2 + 0.14), w: 0.2, h: 0.3, d: 0.28, tone: 'metal', line: false, id: 'cpu' });
  for (let i = 0; i < nCores; i++) {
    const p = h.core_pct[i] ?? 0, x = cx + ((i % cc) - (cc - 1) / 2) * cs, z = cz + (Math.floor(i / cc) - (cr - 1) / 2) * cs;
    boxes.push({ x, y: BY + 0.62, z, w: cs * 0.78, h: 0.12 + p * 0.026, d: cs * 0.78, tone: 'metal', heat: p / 100, id: 'cpu' });
    if (nCores <= 32) pins.push({ text: `${Math.round(p)}%`, x, y: BY + 0.75 + p * 0.026, z, tone: 'name', rank: 20 + p / 10, chapter: 'hw' });
  }
  decals.push({ text: `CPU ${nCores} nhân`, x: cx - CW / 2, y: BY, z: bt, size: title(`CPU ${nCores} nhân`, CW + 1.4), face: 'top', max: CW + 2, on: 'board', id: 'cpu' });
  if (h.cpu_pct !== null) pins.push({ text: `CPU ${Math.round(h.cpu_pct)}%`, id: 'cpu', x: cx, y: BY + 3.4, z: cz, tone: h.cpu_pct > 90 ? 'crit' : 'plain', rank: 70 });

  // RAM as one long module, cut into who holds it
  const rx0 = cx + CW / 2 + 1.7, rz = cz + 0.4, total = Math.max(1, h.mem_total_kb);
  const used = Math.max(0, total - h.mem_free_kb - h.mem_cache_kb);
  const owners = s.nodes.filter(n => n.members.length).map(n => ({ n, kb: sum(n.members.map(m => m.rss_kb)) })).sort((a, b) => b.kb - a.kb || a.n.id.localeCompare(b.n.id));
  // Processes share pages, so their sizes can add up to more than what is really in use.
  const fit = Math.min(1, used / Math.max(1, sum(owners.map(o => o.kb))));
  const top = owners.slice(0, 6).filter(o => o.kb * fit > total * 0.015);
  const rest = used - sum(top.map(o => o.kb * fit));
  boxes.push({ x: rx0 + RW / 2, y: BY, z: rz, w: RW + 0.5, h: 0.4, d: 2.7, tone: 'chip', id: 'mem' });
  tips.set('mem', `RAM ${gb(total)}, còn dùng được ${gb(h.mem_available_kb)}\nbấm để xem ai đang giữ`);
  for (let i = 0, n = Math.floor(RW / 0.42); i < n; i++) boxes.push({ x: rx0 + 0.2 + i * 0.42, y: BY + 0.08, z: rz + 1.42, w: 0.24, h: 0.24, d: 0.14, tone: 'gold', line: false, id: 'mem' });
  let rx = rx0;
  const slice = (label: string, kb: number, tone: Tone, id: string, glass = false) => {
    const w = (kb / total) * RW;
    if (w < 0.06) return;
    boxes.push({ x: rx + w / 2, y: BY + 0.4, z: rz, w: w - 0.05, h: 1, d: 2, tone, id, glass });
    const wide = textWidth(label, 0.42) + 0.2 < w;
    if (wide || w > 1.3) decals.push({ text: label, x: rx + 0.16, y: BY + (glass ? 0.42 : 1.4), z: rz - 0.3, size: 0.42, face: 'top', max: w - 0.25, on: glass ? 'chip' : tone, id });
    if (w > 1.5) decals.push({ text: gb(kb), x: rx + 0.16, y: BY + (glass ? 0.42 : 1.4), z: rz + 0.4, size: 0.4, face: 'top', max: w - 0.25, on: glass ? 'chip' : tone, id });
    rx += w;
  };
  top.forEach((o, i) => slice(o.n.label, o.kb * fit, `ram${i}` as Tone, o.n.id));
  slice('Còn lại', rest, 'metal', 'mem');
  slice('Bộ nhớ đệm', h.mem_cache_kb, 'cache', 'mem');
  slice('Trống', h.mem_free_kb, 'metal', 'mem', true);
  decals.push({ text: `RAM ${gb(total)}`, x: rx0, y: BY, z: bt, size: 0.72 * big, face: 'top', max: RW, on: 'board', id: 'mem' });
  const free = (h.mem_available_kb / total) * 100;
  at.set('mem', [rx0 + RW / 2, BY + 1.6, rz]);
  at.set('cpu', [cx, BY + 3, cz]);
  at.set('os', [0, KY, D / 2]);
  at.set('net', [PX, KY, PZ + PD / 2 - 0.6]);
  pins.push({ text: `RAM sẵn dùng ${Math.round(free)}%`, id: 'mem', x: rx0 + RW * 0.86, y: BY + 1.6, z: rz, tone: free < 5 ? 'crit' : free < 10 ? 'warn' : 'plain', rank: 72 });
  if (h.swap_total_kb > 0) {
    const sw = Math.min(RW, (h.swap_total_kb / total) * RW), su = sw * (1 - h.swap_free_kb / h.swap_total_kb), sz = rz - 2.1;
    boxes.push({ x: rx0 + sw / 2, y: BY, z: sz, w: sw, h: 0.55, d: 0.8, tone: 'metal', id: 'mem', glass: true });
    if (su > 0.05) boxes.push({ x: rx0 + su / 2, y: BY + 0.02, z: sz, w: su, h: 0.5, d: 0.74, tone: 'warn', id: 'mem' });
    decals.push({ text: `Swap ${gb(h.swap_total_kb - h.swap_free_kb)} trên ${gb(h.swap_total_kb)}`, x: rx0 + sw + 0.3, y: BY, z: sz, size: 0.46, face: 'top', max: RW - sw, on: 'board', id: 'mem' });
  }

  // Network cards sit where the board meets the outside
  h.nics.slice(0, 4).forEach((n, i) => {
    const x = PX, z = D / 2 + 3.4 + i * 2.7, id = `nic:${n.name}`;
    tips.set(id, `Card mạng ${n.name}\n${n.addresses.join(', ')}`);
    boxes.push({ x, y: 0, z, w: 4.4, h: 0.4, d: 2.1, tone: 'board', id });
    boxes.push({ x: x - 1.55, y: 0.4, z, w: 1.1, h: 0.85, d: 1.1, tone: 'metal', id });
    boxes.push({ x: x - 2.12, y: 0.55, z, w: 0.06, h: 0.5, d: 0.7, tone: 'chip', line: false, id });
    decals.push({ text: n.name, x: x - 0.75, y: 0.4, z: z - 0.3, size: 0.56, face: 'top', max: 2.8, on: 'board', id });
    decals.push({ text: n.addresses[0] ?? '', x: x - 0.75, y: 0.4, z: z + 0.45, size: 0.36, face: 'top', max: 2.8, on: 'board', id });
    at.set(id, [x, 1.4, z]);
    pins.push({ text: `Vào ${rate(n.rx_bps)}, ra ${rate(n.tx_bps)}`, x, y: 1.4, z, tone: 'plain', id, rank: 50 + Math.min(9, Math.log10(1 + n.rx_bps + n.tx_bps)) });
    const flow = (b: number) => (b > 0 ? Math.max(1, Math.log10(b) * 3 - 8) : 0);
    links.push({ a: [EX, 0.5, z], b: [x - 2.1, 0.7, z - 0.22], from: '#net', to: '#net', flow: flow(n.rx_bps), tone: 'net', flat: true });
    links.push({ a: [x - 2.1, 0.7, z + 0.22], b: [EX, 0.5, z + 0.44], from: '#net', to: '#net', flow: flow(n.tx_bps), tone: 'net', flat: true });
    links.push({ a: [x + 2.2, 0.3, z], b: [BX - BW / 2, 0.3, Math.min(z, BZ + BD / 2 - 0.5)], from: '#net', to: '#hw', flow: flow(n.rx_bps + n.tx_bps), tone: 'net', flat: true });
  });
  const nicEnd = D / 2 + 3.4 + Math.min(4, h.nics.length) * 2.7;
  boxes.push({ x: EX, y: 0, z: (D / 2 + 1 + nicEnd) / 2, w: 0.5, h: 0.5, d: nicEnd - D / 2 - 1, tone: 'metal', id: 'net' });

  // ---- Storage: one plate per drive, one tank per mounted file system
  const mounts = kind('mount'), vols = kind('volume');
  // LVM and RAID may spread one file system over several drives. It stands on the first, with a line to the others.
  const plates = [...new Set(mounts.flatMap(drives))].sort(byDrive)
    .map(name => ({ name, disk: h.disks.find(d => d.name === name), tanks: mounts.filter(m => drives(m)[0] === name), shared: mounts.filter(m => drives(m).indexOf(name) > 0) }));
  const pitch = (m: XNode) => Math.max(2.5, Math.min(4, textWidth(m.label, 0.42) + 0.5));
  const plateW = Math.max(7, ...plates.map(p => sum(p.tanks.slice(0, 5).map(pitch)) + 3.4));
  const vCols = Math.max(vols.length ? 1 : 0, Math.ceil(vols.length / Math.max(6, Math.floor((D - 2) / 1.7))));
  const VW = vCols * 4.2, SW = VW + plateW + 1.8, st = title('Lưu trữ', SW - 0.8), SD = Math.max(plates.length * 5 + 0.68 + st, Math.ceil(vols.length / Math.max(1, vCols)) * 1.7 + 1.08 + st);
  const SX = W / 2 + 3.4 + SW / 2, SZ = D / 2 - SD / 2;
  boxes.push({ x: SX, y: 0, z: SZ, w: SW, h: 0.6, d: SD, tone: 'slab', id: '#disk' });
  decals.push({ text: 'Lưu trữ', x: SX - SW / 2 + 0.4, y: 0.6, z: SZ + SD / 2 - 0.24 - st / 2, size: st, face: 'top', max: SW - 0.8 });
  vols.forEach((n, i) => {
    const rows = Math.ceil(vols.length / vCols), x = SX - SW / 2 + 0.9 + Math.floor(i / rows) * 4.2, z = SZ - SD / 2 + 1 + (i % rows) * 1.7;
    boxes.push({ x: x + 0.15, y: 0.6, z, w: 0.95, h: 0.75, d: 0.95, tone: 'crate', id: n.id });
    const name = n.label.length > 16 ? `…${n.label.slice(-15)}` : n.label;
    decals.push({ text: name, x: x + 0.8, y: 0.6, z, size: 0.4, face: 'top', max: 2.9, id: n.id });
    at.set(n.id, [x + 0.15, 1.4, z]);
  });
  plates.forEach((p, i) => {
    const x0 = SX - SW / 2 + VW + 0.9, z = SZ - SD / 2 + 3 + i * 5, y = 0.95, away = p.name === NET, id = p.name && !away ? `disk:${p.name}` : '#disk';
    if (p.disk) tips.set(id, `Ổ ${p.name}, bận ${Math.round(p.disk.busy_pct)}%\nđọc ${rate(p.disk.read_bps)}, ghi ${rate(p.disk.write_bps)}`);
    at.set(id, [x0 + 1.5, y + 1.7, z - 0.4]);
    boxes.push({ x: x0 + plateW / 2, y: 0.6, z, w: plateW, h: 0.35, d: 4.4, tone: 'deck', id });
    for (let k = 0; k < 3; k++) cyls.push({ x: x0 + 1.5, y: y + k * 0.52, z: z - 0.4, r: 1, h: 0.44, tone: k === 1 ? (away ? 'net' : 'store') : 'metal', id });
    decals.push({ text: away ? 'Ổ mạng' : p.name || 'Ổ khác', x: x0 + 0.35, y, z: z + 1.6, size: 0.52, face: 'top', max: 3, id });
    if (p.disk) {
      const d = p.disk;
      pins.push({ text: `Bận ${Math.round(d.busy_pct)}%`, x: x0 + 1.5, y: y + 1.7, z: z - 0.4, id, tone: d.busy_pct > 90 ? 'crit' : d.busy_pct > 70 ? 'warn' : 'plain', rank: 40 + d.busy_pct / 5 });
      const flow = (b: number) => (b > 1e3 ? Math.max(1, Math.log10(b) * 3 - 14) : 0);
      const lane = Math.min(D / 2 - 1.2, Math.max(-D / 2 + 1, z));
      links.push({ a: [x0 + 0.5, 1, z - 0.8], b: [W / 2, 0.6, lane - 0.4], from: '#disk', to: '#app', flow: flow(d.read_bps), tone: 'store', flat: true });
      links.push({ a: [W / 2, 0.6, lane + 0.4], b: [x0 + 0.5, 1, z], from: '#app', to: '#disk', flow: flow(d.write_bps), tone: 'store', flat: true });
    }
    let x = x0 + 3;
    p.tanks.slice(0, 5).forEach(m => {
      const w = pitch(m), pct = m.load ?? 0, H = 2.6, mx = x + w / 2 - 0.1, tone = m.severity === 'crit' || m.severity === 'warn' ? m.severity : 'store';
      boxes.push({ x: mx, y: y + 0.02, z: z - 0.4, w: 1.62, h: Math.max(0.05, (H * pct) / 100), d: 1.62, tone, id: m.id });
      boxes.push({ x: mx, y, z: z - 0.4, w: 1.75, h: H, d: 1.75, tone: m.detail.problem ? 'crit' : 'metal', id: m.id, glass: true });
      decals.push({ text: m.label, x: mx - 0.85, y, z: z + 1.05, size: 0.42, face: 'top', max: w - 0.2, id: m.id });
      at.set(m.id, [mx, y + H, z - 0.4]);
      if (m.severity === 'crit' || m.severity === 'warn') alert(m, mx, y + H, z - 0.4);
      else pins.push({ text: m.detail.read_only ? 'chỉ đọc' : m.detail.size ? `${pct}%` : 'không rõ', x: mx, y: y + H, z: z - 0.4, tone: 'plain', rank: 30, id: m.id });
      x += w;
    });
    if (!p.tanks.length && p.shared.length) decals.push({ text: `Cùng giữ ${p.shared.map(m => m.label).join(', ')}`, x: x0 + 3, y, z: z - 0.4, size: 0.42, face: 'top', max: plateW - 3.4, id });
  });
  for (const p of plates) for (const m of p.shared.filter(m => at.has(m.id))) links.push({ a: at.get(m.id)!, b: at.get(`disk:${p.name}`)!, from: m.id, to: `disk:${p.name}`, flow: 0, tone: 'store' });

  // ---- Who talks to whom
  const all = s.edges.filter(e => at.has(e.from) && at.has(e.to)).sort((a, b) => b.count - a.count || (a.from + a.to).localeCompare(b.from + b.to));
  for (const e of all) links.push({ a: at.get(e.from)!, b: at.get(e.to)!, from: e.from, to: e.to, flow: e.count ? Math.log2(e.count + 1) : 0, tone: e.count ? 'net' : e.kind === 'listens' ? 'local' : 'crate' });

  const left = EX - EW / 2, right = SX + SW / 2, back = Math.min(-D / 2, EZ - ED / 2, SZ - SD / 2, PZ - PD / 2), frontZ = Math.max(BZ + BD / 2, nicEnd);
  const box = (x0: number, x1: number, z0_: number, z1: number, y = 1): Zone => ({ x: (x0 + x1) / 2, y, z: (z0_ + z1) / 2, w: x1 - x0, d: z1 - z0_ });
  return {
    boxes, cyls, decals, pins, links, hiddenLinks: Math.max(0, all.length - MAX_LINKS), at, members, tips,
    zones: {
      all: box(left, Math.max(right, BX + BW / 2), back, frontZ),
      net: box(left, PX + PW / 2 + 2, Math.min(EZ - ED / 2, PZ - PD / 2), nicEnd),
      app: box(-W / 2, W / 2, -D / 2, D / 2, 2),
      hw: box(BX - BW / 2, BX + BW / 2, BZ - BD / 2, BZ + BD / 2),
      disk: box(SX - SW / 2, right, SZ - SD / 2, SZ + SD / 2),
    },
  };
}

/** A made-up big server with about `n` items, to see how a crowd looks and how smooth it runs. */
export function stress(base: Snapshot, n = 500): Snapshot {
  const nodes: XNode[] = [], edges: Snapshot['edges'] = [], names = ['api', 'worker', 'web', 'cache', 'queue', 'mailer', 'report', 'search', 'auth', 'cron'];
  const mk = (id: string, kind: XNode['kind'], label: string, x: Partial<XNode> = {}): XNode => ({ id, kind, label, severity: 'ok', detail: {}, load: null, members: [], ...x });
  const part = (share: number) => Math.round(n * share), boxes = part(0.3), services = part(0.12), loose = part(0.1), ports = part(0.2), vols = part(0.16), peers = part(0.12);
  const crew = (i: number, k: number, big: number) => Array.from({ length: k }, (_, j) => ({ pid: 1000 + i * 20 + j, name: `app-${j}`, user: 'demo', state: 'S', cpu: big ? (i * 7 + j * 13) % 70 : 0.1, rss_kb: (4 + ((i * 37 + j * 91) % 60) + big * ((i * 53 + j * 17) % 900)) * 1024, threads: 4 }));
  const own: string[] = [];
  for (let i = 0; i < boxes; i++) {
    const id = `ctr:${names[i % 10]}-${i}`, bad = i % 37 === 5, dead = i % 61 === 9;
    own.push(id);
    nodes.push(mk(id, 'container', `${names[i % 10]}-${i}`, { members: dead ? [] : crew(i, 1 + (i % 4), Number(i % 3 === 0)), severity: dead ? 'warn' : bad ? 'crit' : 'ok', detail: { image: `registry.local/${names[i % 10]}:1.${i}`, state: dead ? 'exited' : bad ? 'restarting' : 'running', restarts: String(i) } }));
  }
  for (let i = 0; i < services; i++) nodes.push(mk(`svc:unit-${i}.service`, 'service', `unit-${i}`, { members: crew(200 + i, 1, Number(i % 9 === 0)) }));
  for (let i = 0; i < loose; i++) nodes.push(mk(`proc:job-${i}`, 'process', `job-${i}`, { members: crew(300 + i, 1 + (i % 2), Number(i % 11 === 0)) }));
  for (let i = 0; i < ports; i++) {
    const id = `port:tcp:${i % 4 ? 'local' : 'public'}:${20000 + i}`;
    nodes.push(mk(id, 'port', `${20000 + i}/tcp`));
    edges.push({ from: id, to: own[(i * 3) % boxes], kind: 'listens', count: 0 }, { from: own[(i * 7 + 2) % Math.ceil(boxes / 2)], to: id, kind: 'calls', count: 1 + (i % 30) });
  }
  for (let i = 0; i < vols; i++) { nodes.push(mk(`vol:data-${i}`, 'volume', `data-${i}`)); edges.push({ from: own[(i * 2) % boxes], to: `vol:data-${i}`, kind: 'uses', count: 0 }); }
  for (let i = 0; i < peers; i++) { nodes.push(mk(`peer:10.1.${i >> 4}.${i + 1}`, 'peer', `10.1.${i >> 4}.${i + 1}`, { detail: { connections: String(1 + (i % 12)) } })); edges.push({ from: `peer:10.1.${i >> 4}.${i + 1}`, to: `port:tcp:public:${20000 + (i % Math.ceil(ports / 4)) * 4}`, kind: 'connects', count: 1 + (i % 12) }); }
  for (const m of base.nodes.filter(x => x.kind === 'mount')) nodes.push(m);
  return { ...base, host: { ...base.host, cores: 64, mem_total_kb: 256 * 1048576, mem_free_kb: 60 * 1048576, mem_cache_kb: 90 * 1048576, mem_available_kb: 140 * 1048576, core_pct: Array.from({ length: 64 }, (_, i) => (i * 29) % 100) }, nodes, edges };
}
