import { gb, rate } from './format';
import { NET, byDrive, chat, diskName, drives, mainIp, tip, windows } from './names';
import { type Pod, inPod, spaces } from './pods';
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
  | 'net' | 'local' | 'store' | 'crate' | 'cache' | 'dir' | 'log' | 'conf' | 'data' | 'ink' | 'crit' | 'warn' | 'ram0' | 'ram1' | 'ram2' | 'ram3' | 'ram4' | 'ram5' | 'bg';
/** y is the bottom of the box; x and z are its centre. heat 0..1 overrides the tone. */
export type Box = { x: number; y: number; z: number; w: number; h: number; d: number; tone: Tone; id?: string; heat?: number; glass?: boolean; line?: Tone | false };
export type Cyl = { x: number; y: number; z: number; r: number; h: number; tone: Tone; id?: string };
/** "on" is the surface the text is printed on, so that the text gets a colour that can be read there. */
export type Decal = { text: string; x: number; y: number; z: number; size: number; face: 'top' | 'front'; max: number; on?: Tone; ink?: Tone; px?: number; id?: string };
export type Pin = { text: string; /** A second, quieter line. */ sub?: string; x: number; y: number; z: number; tone: 'plain' | 'warn' | 'crit' | 'name' | 'mark'; id?: string; rank: number; chapter?: Chapter; /** Only where there is no room for columns beside the scene. */ slim?: boolean };
export type V3 = [number, number, number];
/** `fade`: that end comes out of nowhere. */
export type Link = { a: V3; b: V3; from: string; to: string; flow: number; tone: Tone; flat?: boolean; fade?: 'a' | 'b' };
/** `from`: the side it is best seen from. */
export type Zone = { x: number; y: number; z: number; w: number; d: number; /** Where it is seen from; a window that is taller than wide has its own way, unless `fixed`. */ from?: V3; fixed?: boolean };
export type World = {
  boxes: Box[]; cyls: Cyl[]; decals: Decal[]; pins: Pin[]; links: Link[];
  at: Map<string, V3>; members: Map<string, Pin[]>; zones: Partial<Record<Chapter, Zone>> & { all: Zone };
  /** What to say when the mouse rests on something. */
  tips: Map<string, string>;
  /** The links are what this scene is about: all of them are drawn, and whatever is lit lights the way between. */
  web?: boolean;
  /** Which of the lit things get a reading beside the scene; all of them when nothing is said. */
  names?: Set<string>;
};

/** How many live connections are drawn when nothing is chosen. The rest come with what they belong to. */
export const MAX_LINKS = 10;
/** Fixed parts of the machine stay visible; things that do not relate to the selection fade. */
const fixed = (id?: string) => !id || /^(#|part:|nic:|disk:|os$|net$|cpu$|mem$|kube$)/.test(id);
export const faded = (lit: Set<string> | null | undefined, id?: string) => !!lit && !fixed(id) && !lit.has(id!);
/** From this many programs on, the quiet ones move together. */
const MANY = 12;
const CELL = 1.15;
/** Between areas, the thickness of what tells them apart, the base under all of them and how far it reaches beyond. */
export const GAP = 0.55, MAT = 0.09, SOLE = 0.5, EDGE_ = 0.75;
export const textWidth = (s: string, size: number) => s.length * size * 0.62;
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
  if (n.kind === 'service') return n.detail.state === 'stopped' ? 'đang dừng' : 'bị lỗi';
  if (n.kind === 'port') return d.waiting ? 'đầy hàng chờ' : 'mở ra mọi địa chỉ';
  if (n.kind === 'peer') return 'gọi mà không ai trả lời';
  if (d.status?.includes('(unhealthy)')) return 'báo không khỏe';
  if (d.state === 'waiting') return 'chưa chạy được';
  if (d.reason === 'OOMKilled') return 'chết vì vượt giới hạn RAM';
  if (d.state === 'exited') return 'đã dừng vì lỗi';
  return Number(d.restarts) > 0 ? `khởi động lại ${d.restarts} lần` : 'cần xem';
};

/** What the scene says about the machine as a whole: read by the callouts beside it. */
const share = (kb: number, total: number) => `${Math.round((kb / Math.max(1, total)) * 100)}%`;

/** `beside`: it stands next to the model of another machine, so both keep room for whatever either of them has, and `apart` are the programs that must not be lost among the quiet ones. */
export type Beside = { cores: number; nics: number; mem_kb: number; apart: Set<string> };
export function build(s: Snapshot, beside?: Beside): World {
  const boxes: Box[] = [], cyls: Cyl[] = [], decals: Decal[] = [], pins: Pin[] = [], links: Link[] = [];
  const at = new Map<string, V3>(), members = new Map<string, Pin[]>(), tips = new Map(s.nodes.map(n => [n.id, tip(n)]));
  const h = s.host, cost = new Map((s.health.findings ?? []).map(f => [f.node, f.penalty]));
  const kind = (...k: string[]) => s.nodes.filter(n => k.includes(n.kind)).sort((a, b) => a.id.localeCompare(b.id));
  const cut = (t: string, n = 30) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);
  const alert = (n: XNode, x: number, y: number, z: number) => {
    if (n.severity === 'crit' || n.severity === 'warn') pins.push({ text: cut(n.label), sub: shortAlert(n), x, y, z, tone: n.severity, id: n.id, rank: (n.severity === 'crit' ? 90 : 80) + Math.min(9, (cost.get(n.id) ?? 0) / 3) });
  };
  /** A thin sheet let into the base: it tells areas apart without another wall. */
  const mat = (x: number, z: number, w: number, d: number, tone: Tone, id: string, y = 0) => boxes.push({ x, y, z, w, h: MAT, d, tone, id });

  // ---- Programs, on one shared kernel
  /** `item`: one program, the quiet ones together, or a pod with several containers. */
  type Tray = { item: XNode | XNode[] | { pod: Pod; cells: { item: XNode; w: number; d: number; x: number; z: number }[]; d: number }; w: number; d: number; label?: string };
  const seat = (n: XNode, label: string, size: number, least: number) => {
    const count = Math.max(1, n.members.length), cols = Math.ceil(Math.sqrt(count)), rows = Math.ceil(count / cols);
    return { item: n, w: Math.max(cols * CELL + 0.5, Math.min(textWidth(label, size) + 0.5, 4.8), least), d: rows * CELL + size + 0.8 };
  };
  const tray = (n: XNode): Tray => seat(n, n.label, 0.5, 2.2);
  // What a pod has is one address for all its containers, so they stand in one case, each on a tray of its own.
  const rack = (p: Pod): Tray => {
    if (p.list.length === 1) return { ...seat(p.list[0], p.label, 0.5, 2.2), label: p.label };
    const inside = shelf(p.list.map(n => seat(n, n.detail.container, 0.42, 1.8)), 8, 0.2);
    return { item: { pod: p, cells: inside.cells, d: inside.d }, w: Math.max(inside.w + 0.4, Math.min(textWidth(p.label, 0.5) + 0.5, 4.8)), d: inside.d + 0.95 };
  };
  // Many programs do nothing wrong and nobody talks to them. They share one tray, a tile each, so that the others stand out.
  const linked = new Set(s.edges.flatMap(e => [e.from, e.to])), apps = kind('process', 'service', 'container'), heavy = h.mem_total_kb * 0.02;
  const still = (n: XNode) => apps.length > MANY && (beside ? !beside.apart.has(n.id) : !linked.has(n.id)) && (n.severity === 'ok' || n.severity === 'info') && sum(n.members.map(m => m.rss_kb)) < heavy && sum(n.members.map(m => m.cpu)) < 10;
  /** `quiet` share one tray, unless that would save nothing. */
  const calm = (quiet: XNode[]): Tray[] => {
    const cols = Math.ceil(Math.sqrt(quiet.length * 2.6));
    return quiet.length ? [{ item: quiet, w: Math.max(cols * CELL + 0.5, 6), d: Math.ceil(quiet.length / cols) * CELL + 1.3 }] : [];
  };
  const row = (all: XNode[]): Tray[] => { const quiet = all.filter(still); return quiet.length < 6 ? all.map(tray) : [...calm(quiet), ...all.filter(n => !quiet.includes(n)).map(tray)]; };
  const ground = (l: Tray[]) => sum(l.map(t => (t.w + 0.6) * (t.d + 0.6)));
  // Each namespace of Kubernetes is a plot of its own.
  const plots = spaces(s).map(({ ns, pods }) => {
    const quiet = pods.filter(p => p.list.every(still)), few = quiet.length < 6, trays = [...calm(few ? [] : quiet.flatMap(p => p.list)), ...pods.filter(p => few || !quiet.includes(p)).map(rack)];
    return { ns, count: pods.length, trays, area: ground(trays) };
  });
  const groups = ([['process', 'Tiến trình lẻ'], ['service', 'Service'], ['container', 'Container']] as const).map(([k, name]) => { const all = kind(k).filter(n => !inPod(n)); return { k: k as string, name: `${name} ${all.length}`, count: all.length, trays: row(all) }; }).filter(g => g.count > 0);
  const area = sum([...groups.map(g => ground(g.trays)), ...plots.map(p => p.area * 1.25)]), target = Math.max(17, Math.sqrt(area * 2.7));
  const PLOT = 0.95, field = shelf(plots.map(p => {
    const inside = shelf(p.trays.map(t => ({ ...t, item: t })), plots.length > 1 ? Math.min(target - 1.6, Math.max(7, Math.sqrt(p.area * 2.2))) : target - 0.8, 0.5);
    return { item: { ...p, cells: inside.cells }, w: Math.max(inside.w + 0.8, textWidth(`${p.ns} ${p.count} pod`, 0.62) + 0.8), d: inside.d + 0.4 + PLOT };
  }), target, 0.5);
  const decks = [
    ...groups.map(g => { const l = shelf(g.trays.map(t => ({ ...t, item: t })), target, 0.6); return { ...g, w: l.w, d: l.d, cells: l.cells, plots: [] as typeof field.cells }; }),
    ...(plots.length ? [{ k: 'kube', name: `Kubernetes ${sum(plots.map(p => p.count))} pod`, count: plots.length, cells: [] as Cell<Tray>[], plots: field.cells, w: field.w, d: field.d }] : []),
  ];
  // A big server is seen from further away, so the names of its areas grow with it, as far as they fit.
  const big = Math.min(3, Math.max(1, target / 26)), title = (text: string, room: number, size = 0.84) => Math.max(size, Math.min(size * big, room / (text.length * 0.56)));
  const head = 0.62 + 0.84 * big, need = decks.map(d => d.d + 0.5 + head), deckW = Math.max(14, ...decks.map(d => d.w)) + 1.2;

  // ---- Storage: one plate per drive, one tank per mounted file system
  const mounts = kind('mount'), vols = kind('volume');
  // LVM and RAID may spread one file system over several drives. It stands on the first, with a line to the others.
  const plates = [...new Set(mounts.flatMap(drives))].sort(byDrive)
    .map(name => ({ name, disk: h.disks.find(d => d.name === name), tanks: mounts.filter(m => drives(m)[0] === name), shared: mounts.filter(m => drives(m).indexOf(name) > 0) }));
  const pitch = (m: XNode) => Math.max(2.5, Math.min(4, textWidth(m.label, 0.46) + 0.5)), PLATE = 4.6;
  const plateW = Math.max(7, ...plates.map(p => sum(p.tanks.slice(0, 5).map(pitch)) + 3.4)), storeD = plates.length * PLATE + 0.6 + head;

  const D = Math.max(sum(need) + GAP * (decks.length + 1), storeD, 11), W = deckW + GAP * 2, slack = (D - sum(need) - GAP * (decks.length + 1)) / Math.max(1, decks.length), KY = 0.75, DY = KY + MAT;
  boxes.push({ x: 0, y: 0, z: 0, w: W, h: KY, d: D, tone: 'kernel', id: 'os' });
  tips.set('os', `${windows(s) ? `Windows, bản dựng ${h.kernel}` : `Nhân Linux ${h.kernel}`}\nbấm để xem hệ điều hành, đăng nhập, những gì vừa thay đổi`);
  /** The processes of one program on its tray, whose top is at `y`. Gives how high they reach. */
  const crowd = (n: XNode, x: number, y: number, z: number, w: number) => {
    const cols = Math.min(Math.ceil(Math.sqrt(Math.max(1, n.members.length))), Math.max(1, Math.floor((w - 0.3) / CELL))), rows = Math.ceil(n.members.length / cols), pinsHere: Pin[] = [];
    let tall = 0.9;
    n.members.forEach((m, j) => {
      const mx = x + ((j % cols) - (cols - 1) / 2) * CELL, mz = z + (Math.floor(j / cols) - (rows - 1) / 2) * CELL;
      const mh = 0.3 + Math.min(2.6, Math.sqrt(m.rss_kb / 1048576) * 1.1);
      tall = Math.max(tall, mh + 0.45);
      boxes.push({ x: mx, y, z: mz, w: 0.8, h: mh, d: 0.8, tone: m.state === 'Z' ? 'crit' : 'metal', heat: m.state === 'Z' ? undefined : Math.min(1, m.cpu / 60), id: n.id, line: m.state === 'D' ? 'warn' : undefined });
      pinsHere.push({ text: m.name, sub: gb(m.rss_kb), x: mx, y: y + mh, z: mz, tone: 'name', rank: 60 - j });
    });
    members.set(n.id, pinsHere);
    return tall;
  };
  const edge = (n: XNode): Tone | undefined => (n.severity === 'crit' || n.severity === 'warn' ? n.severity : undefined);
  /** Who the machine is working for: the larger, the sooner it is named. */
  const credit = (n: XNode, x: number, y: number, z: number) => {
    if (edge(n) || !n.members.length) return;
    const kb = sum(n.members.map(m => m.rss_kb)), cpu = sum(n.members.map(m => m.cpu)), weight = Math.max(kb / Math.max(1, h.mem_total_kb), cpu / 100 / Math.max(1, h.cores));
    pins.push({ text: cut(n.label), sub: `${gb(kb)}${cpu >= 1 ? `, CPU ${Math.round(cpu)}%` : ''}`, x, y, z, tone: 'plain', id: n.id, rank: 30 + Math.min(25, weight * 200) });
  };
  const stand = (c: Cell<Tray>, x: number, z: number, key: string) => {
    const base = 0.24, { item: what, label } = c.item;
    if (Array.isArray(what)) {
      const tiles = what, cols = Math.floor((c.w - 0.5) / CELL + 1e-6), id = `quiet:${key}`;
      tips.set(id, `${tiles.length} thứ yên ắng\nkhông ai nối tới, ít tốn CPU và RAM, không có vấn đề`);
      boxes.push({ x, y: DY, z, w: c.w, h: base, d: c.d, tone: 'slab', id });
      decals.push({ text: `${tiles.length} thứ yên ắng`, x: x - c.w / 2 + 0.25, y: DY + base, z: z + c.d / 2 - 0.42, size: 0.5, face: 'top', max: c.w - 0.4, on: 'slab', id });
      tiles.forEach((n, j) => {
        const tx = x + ((j % cols) - (cols - 1) / 2) * CELL, tz = z - 0.35 + (Math.floor(j / cols) - (Math.ceil(tiles.length / cols) - 1) / 2) * CELL, kb = sum(n.members.map(m => m.rss_kb)), th = 0.2 + Math.min(1.2, Math.sqrt(kb / 1048576));
        boxes.push({ x: tx, y: DY + base, z: tz, w: 0.8, h: th, d: 0.8, tone: 'metal', heat: Math.min(1, sum(n.members.map(m => m.cpu)) / 60), id: n.id });
        at.set(n.id, [tx, DY + base + th, tz]);
        members.set(n.id, [{ text: n.label, x: tx, y: DY + base + th, z: tz, tone: 'name', rank: 60 }]);
      });
      return;
    }
    if ('pod' in what) {
      const { pod, cells, d } = what, low = 0.1, top = DY + base + low, z1 = z - c.d / 2 + 0.2 + d / 2;
      let tall = 0;
      boxes.push({ x, y: DY, z, w: c.w, h: base, d: c.d, tone: 'container' });
      decals.push({ text: pod.label, x: x - c.w / 2 + 0.25, y: DY + base, z: z + c.d / 2 - 0.36, size: 0.5, face: 'top', max: c.w - 0.4, on: 'container' });
      for (const s of cells) {
        const n = s.item, sx = x + s.x, sz = z1 + s.z;
        boxes.push({ x: sx, y: DY + base, z: sz, w: s.w, h: low, d: s.d, tone: 'slab', id: n.id, line: edge(n) });
        decals.push({ text: n.detail.container, x: sx - s.w / 2 + 0.2, y: top, z: sz + s.d / 2 - 0.36, size: 0.42, face: 'top', max: s.w - 0.3, on: 'slab', id: n.id });
        const t = crowd(n, sx, top, sz - 0.3, s.w);
        if (!n.members.length) boxes.push({ x: sx, y: top, z: sz - 0.3, w: s.w - 0.4, h: 0.6, d: s.d - 1, tone: 'crit', id: n.id, glass: true });
        tall = Math.max(tall, t);
        at.set(n.id, [sx, top + t, sz - 0.3]);
        alert(n, sx, top + t, sz - 0.3);
        credit(n, sx, top + t, sz - 0.3);
      }
      boxes.push({ x, y: DY + base, z: z1, w: c.w - 0.12, h: tall + low, d: d + 0.14, tone: 'store', glass: true });
      return;
    }
    const n = what;
    boxes.push({ x, y: DY, z, w: c.w, h: base, d: c.d, tone: n.kind as Tone, id: n.id, line: edge(n) });
    decals.push({ text: label ?? n.label, x: x - c.w / 2 + 0.25, y: DY + base, z: z + c.d / 2 - 0.42, size: 0.5, face: 'top', max: c.w - 0.4, on: n.kind as Tone, id: n.id });
    const tall = crowd(n, x, DY + base, z - 0.35, c.w), y = DY + base + tall;
    // Containers are glass: isolated from each other, yet standing on the same kernel.
    if (n.kind === 'container') boxes.push({ x, y: DY + base, z: z - 0.35, w: c.w - 0.12, h: tall, d: c.d - 0.85, tone: n.detail.state === 'waiting' ? 'warn' : 'store', id: n.id, glass: true });
    else if (!n.members.length) boxes.push({ x, y: DY + base, z: z - 0.35, w: c.w - 0.5, h: 0.7, d: c.d - 1.2, tone: 'crit', id: n.id, glass: true });
    at.set(n.id, [x, y, z - 0.35]);
    alert(n, x, y, z - 0.35);
    credit(n, x, y, z - 0.35);
  };
  let z0 = -D / 2 + GAP;
  decks.forEach((deck, i) => {
    const deep = need[i] + slack, dz = z0 + deep / 2, kube = deck.k === 'kube', id = kube ? 'kube' : '#app';
    z0 += deep + GAP;
    mat(0, dz, deckW, deep, 'deck', id, KY);
    if (kube) { tips.set('kube', 'Kubernetes\nbấm để xem cả cụm: node, workload, Service, sự kiện, chứng chỉ'); at.set('kube', [0, DY, dz + deep / 2 - head]); }
    decals.push({ text: deck.name, x: -deckW / 2 + 0.6, y: DY, z: dz + deep / 2 - head / 2 + 0.04, size: 0.84 * big, face: 'top', max: deckW - 1, on: 'deck', ...(kube ? { id } : {}) });
    for (const c of deck.cells) stand(c, c.x, dz + c.z - head / 2 + 0.22, deck.k);
    for (const p of deck.plots) {
      const x = p.x, z = dz + p.z - head / 2 + 0.22;
      mat(x, z, p.w, p.d, 'slab', id, DY - MAT + 0.03);
      decals.push({ text: `${p.item.ns} ${p.item.count} pod`, x: x - p.w / 2 + 0.4, y: DY + 0.03, z: z + p.d / 2 - PLOT / 2 + 0.04, size: 0.62, face: 'top', max: p.w - 0.6, on: 'slab', id });
      for (const c of p.item.cells) stand(c, x + c.x, z + c.z - PLOT / 2 + 0.2, `kube-${p.item.ns}`);
    }
  });

  // ---- Ports: a strip of sockets on the left side. Dark ones face the world, light ones only this machine
  const ports = kind('port').sort((a, b) => parseInt(a.label) - parseInt(b.label));
  const isLocal = (n: XNode) => n.id.split(':')[2] === 'local';
  const outer = ports.filter(p => !isLocal(p)), inner = ports.filter(isLocal);
  const perCol = Math.max(5, Math.floor((D - head - 0.6) / 1.3)), oc = Math.max(1, Math.ceil(outer.length / perCol)), ic = Math.ceil(inner.length / perCol);
  const PW = Math.max(3.6, (oc + ic) * 1.9 + (ic ? 0.95 : 0.45)), PX = -W / 2 - GAP - PW / 2, pt = title('Port', PW - 0.7);
  mat(PX, 0, PW, D, 'slab', 'net');
  tips.set('net', 'Mạng của server\nbấm để xem firewall, đường đi, DNS, mạng của container');
  decals.push({ text: 'Port', x: PX - PW / 2 + 0.35, y: MAT, z: D / 2 - head / 2, size: pt, face: 'top', max: PW - 0.4, on: 'slab' });
  const placePort = (n: XNode, i: number, x0: number, local: boolean) => {
    const x = x0 + Math.floor(i / perCol) * 1.9, z = D / 2 - head - 0.55 - (i % perCol) * 1.3, tone: Tone = local ? 'local' : 'chip';
    boxes.push({ x, y: MAT, z, w: 1.6, h: 0.4, d: 1, tone, id: n.id, line: n.severity === 'crit' || n.severity === 'warn' ? n.severity : undefined });
    decals.push({ text: n.label.replace('/tcp', '').replace('/udp', ' udp'), x: x - 0.68, y: MAT + 0.4, z, size: 0.5, face: 'top', max: 1.4, on: tone, id: n.id });
    at.set(n.id, [x, MAT + 0.45, z]);
    alert(n, x, MAT + 0.45, z);
  };
  outer.forEach((n, i) => placePort(n, i, PX - PW / 2 + 1.12, false));
  inner.forEach((n, i) => placePort(n, i, PX - PW / 2 + 1.12 + oc * 1.9 + 0.4, true));
  if (outer.length) pins.push({ text: `${outer.length} port mở ra ngoài`, sub: cut(outer.map(p => p.label.replace('/tcp', '').replace('/udp', ' udp')).join(', '), 34), x: PX - PW / 2 + 1.12, y: MAT + 0.45, z: D / 2 - head - 0.55, tone: 'plain', id: 'net', rank: 66 });

  // ---- Machines outside: they stand on the desk, not on the model
  const peers = kind('peer'), perRow = Math.max(6, Math.floor((D - 1) / 2)), ec = Math.max(1, Math.ceil(peers.length / perRow)), EW = ec * 4.2, EX = PX - PW / 2 - EDGE_ - 3.4 - EW / 2;
  peers.forEach((n, i) => {
    const x = EX - EW / 2 + 0.7 + Math.floor(i / perRow) * 4.2, z = D / 2 - 1.2 - (i % perRow) * 2, y = -SOLE;
    boxes.push({ x, y, z, w: 0.7, h: 1.3, d: 1.15, tone: 'metal', id: n.id });
    decals.push({ text: n.label, x: x + 0.62, y, z: z + 0.28, size: 0.5, face: 'top', max: 3.2, on: 'bg', id: n.id });
    at.set(n.id, [x, y + 1.35, z]);
  });
  const guests = peers.filter(n => Number(n.detail.connections) > 0).sort((a, b) => Number(b.detail.connections) - Number(a.detail.connections)), busy = guests[0];
  if (busy) { const [x, y, z] = at.get(busy.id)!; pins.push({ text: guests.length > 1 ? `Đang nối với ${guests.length} máy` : busy.label, sub: guests.length > 1 ? `nhiều nhất là ${busy.label}` : chat(busy), x, y, z, tone: 'plain', id: busy.id, rank: 58 }); }
  peers.forEach(n => alert(n, ...at.get(n.id)!));

  // ---- Storage strip on the right side
  const vCols = Math.max(vols.length ? 1 : 0, Math.ceil(vols.length / Math.max(6, Math.floor((D - head) / 1.6)))), VW = vCols * 4, SW = VW + plateW + 1, SX = W / 2 + GAP + SW / 2, st = title('Lưu trữ', SW - 0.8);
  mat(SX, 0, SW, D, 'slab', '#disk');
  decals.push({ text: 'Lưu trữ', x: SX - SW / 2 + 0.5, y: MAT, z: D / 2 - head / 2, size: st, face: 'top', max: SW - 0.8, on: 'slab' });
  vols.forEach((n, i) => {
    const rows = Math.ceil(vols.length / vCols), x = SX - SW / 2 + 0.9 + Math.floor(i / rows) * 4, z = D / 2 - head - 0.7 - (i % rows) * 1.6;
    boxes.push({ x: x + 0.1, y: MAT, z, w: 0.9, h: 0.7, d: 0.9, tone: 'crate', id: n.id });
    const name = n.label.length > 16 ? `…${n.label.slice(-15)}` : n.label;
    decals.push({ text: name, x: x + 0.75, y: MAT, z, size: 0.44, face: 'top', max: 2.8, on: 'slab', id: n.id });
    at.set(n.id, [x + 0.1, MAT + 0.75, z]);
  });
  plates.forEach((p, i) => {
    const x0 = SX - SW / 2 + VW + 0.5, z = D / 2 - head - PLATE / 2 - i * PLATE, y = MAT * 2, away = p.name === NET, id = p.name && !away ? `disk:${p.name}` : '#disk', name = away ? 'Ổ mạng' : diskName(p.name) || 'Ổ khác', said = windows(s) ? name : `Ổ ${p.name}`;
    if (p.disk) tips.set(id, `${said}, bận ${Math.round(p.disk.busy_pct)}%\nđọc ${rate(p.disk.read_bps)}, ghi ${rate(p.disk.write_bps)}`);
    at.set(id, [x0 + 1.5, y + 1.7, z - 0.4]);
    mat(x0 + plateW / 2, z, plateW, PLATE - 0.5, 'deck', id, MAT);
    for (let k = 0; k < 3; k++) cyls.push({ x: x0 + 1.5, y: y + k * 0.5, z: z - 0.35, r: 0.95, h: 0.42, tone: k === 1 ? (away ? 'net' : 'store') : 'metal', id });
    decals.push({ text: name, x: x0 + 0.4, y, z: z + 1.45, size: 0.56, face: 'top', max: 3, on: 'deck', id });
    if (p.disk) {
      const d = p.disk;
      if (d.busy_pct >= 5) pins.push({ text: `${said} bận ${Math.round(d.busy_pct)}%`, sub: `đọc ${rate(d.read_bps)}, ghi ${rate(d.write_bps)}`, x: x0 + 1.5, y: y + 1.5, z: z - 0.35, id, tone: d.busy_pct > 90 ? 'crit' : d.busy_pct > 70 ? 'warn' : 'plain', rank: 40 + d.busy_pct / 5 });
      const flow = (b: number) => (b > 1e3 ? Math.max(1, Math.log10(b) * 3 - 14) : 0), up = KY - 0.2;
      links.push({ a: [x0, up, z - 0.7], b: [W / 2, up, z - 0.7], from: '#disk', to: '#app', flow: flow(d.read_bps), tone: 'store', flat: true });
      links.push({ a: [W / 2, up, z], b: [x0, up, z], from: '#app', to: '#disk', flow: flow(d.write_bps), tone: 'store', flat: true });
    }
    let x = x0 + 3;
    p.tanks.slice(0, 5).forEach(m => {
      const w = pitch(m), pct = m.load ?? 0, H = 2.6, mx = x + w / 2 - 0.1, bad = m.severity === 'crit' || m.severity === 'warn', tone: Tone = bad ? m.severity as Tone : 'store';
      boxes.push({ x: mx, y: y + 0.02, z: z - 0.35, w: 1.62, h: Math.max(0.05, (H * pct) / 100), d: 1.62, tone, id: m.id });
      boxes.push({ x: mx, y, z: z - 0.35, w: 1.75, h: H, d: 1.75, tone: m.detail.problem ? 'crit' : 'store', id: m.id, glass: true });
      decals.push({ text: m.label, x: mx - 0.85, y, z: z + 1.45, size: 0.46, face: 'top', max: w - 0.2, on: 'deck', id: m.id });
      at.set(m.id, [mx, y + H, z - 0.35]);
      if (bad) alert(m, mx, y + H, z - 0.35);
      else pins.push({ text: m.detail.read_only ? `${m.label} chỉ đọc` : m.detail.size ? `${m.label} đầy ${pct}%` : m.label, sub: m.detail.size ? `trên ${m.detail.size}` : 'không rõ dung lượng', x: mx, y: y + H, z: z - 0.35, tone: 'plain', rank: 28 + (m.label === '/' ? 20 : pct / 10), id: m.id });
      x += w;
    });
    if (!p.tanks.length && p.shared.length) decals.push({ text: `Cùng giữ ${p.shared.map(m => m.label).join(', ')}`, x: x0 + 3, y, z: z - 0.35, size: 0.46, face: 'top', max: plateW - 3.4, on: 'deck', id });
  });
  for (const p of plates) for (const m of p.shared.filter(m => at.has(m.id))) links.push({ a: at.get(m.id)!, b: at.get(`disk:${p.name}`)!, from: m.id, to: `disk:${p.name}`, flow: 0, tone: 'store' });

  // ---- In front: network cards, CPU and RAM, the parts one could take in the hand
  const nCores = Math.max(1, h.core_pct.length || h.cores), seats = Math.max(nCores, beside?.cores ?? 0), cs = seats > 32 ? 0.75 : 1.15;
  const cc = Math.ceil(Math.sqrt(seats * 1.5)), cr = Math.ceil(seats / cc), CW = cc * cs + 0.9, CD = Math.max(cr * cs + 0.9, 3);
  const nics = h.nics.slice(0, 4), BD = Math.max(CD + 0.9 + head, Math.max(nics.length, Math.min(4, beside?.nics ?? 0)) * 2.3 + 0.7), BZ = D / 2 + GAP + BD / 2, x1 = SX + SW / 2, BW = x1 + W / 2, BX = (x1 - W / 2) / 2, bt = BZ + BD / 2 - head / 2;
  mat(BX, BZ, BW, BD, 'slab', '#hw');
  const cx = BX - BW / 2 + 0.9 + CW / 2, cz = BZ - BD / 2 + 0.55 + CD / 2;
  boxes.push({ x: cx, y: MAT, z: cz, w: CW, h: 0.42, d: CD, tone: 'chip', id: 'cpu' });
  // The name of the system, on the edge of the kernel. Busy cores would stand in front of it, so it begins past them where there is room.
  const past = W - CW - 2 > 5 ? CW + 0.7 : 0;
  decals.push({ text: windows(s) ? h.os : `Linux ${h.kernel}`, x: -W / 2 + 0.6 + past, y: KY / 2 - 0.02, z: D / 2, size: 0.52, face: 'front', max: W - 1.3 - past, on: 'kernel', id: 'os' });
  tips.set('cpu', `CPU ${nCores} nhân${h.cpu_pct === null ? '' : `, đang dùng ${Math.round(h.cpu_pct)}%`}\nbấm để xem ai đang dùng`);
  for (let i = 0; i < nCores; i++) {
    const p = h.core_pct[i] ?? 0, x = cx + ((i % cc) - (cc - 1) / 2) * cs, z = cz + (Math.floor(i / cc) - (cr - 1) / 2) * cs;
    boxes.push({ x, y: MAT + 0.42, z, w: cs * 0.78, h: 0.14 + p * 0.022, d: cs * 0.78, tone: 'metal', heat: p / 100, id: 'cpu' });
  }
  decals.push({ text: 'CPU', x: cx - CW / 2, y: MAT, z: bt, size: title('CPU', CW + 0.6), face: 'top', max: CW + 1, on: 'slab', id: 'cpu' });
  if (h.cpu_pct !== null) pins.push({ text: `CPU ${Math.round(h.cpu_pct)}%`, sub: `${nCores} nhân${windows(s) ? '' : `, tải ${h.load1}`}`, id: 'cpu', x: cx, y: MAT + 0.6 + h.cpu_pct * 0.022, z: cz, tone: h.cpu_pct > 90 ? 'crit' : 'plain', rank: h.cpu_pct > 90 ? 94 : 72 });

  // RAM as one long module, cut into who holds it
  const rx0 = cx + CW / 2 + 1.3, rz = cz, total = Math.max(1, h.mem_total_kb), RW = (x1 - 0.9 - rx0) * Math.min(1, total / Math.max(1, beside?.mem_kb ?? 0));
  const used = Math.max(0, total - h.mem_free_kb - h.mem_cache_kb);
  const owners = s.nodes.filter(n => n.members.length).map(n => ({ n, kb: sum(n.members.map(m => m.rss_kb)) })).sort((a, b) => b.kb - a.kb || a.n.id.localeCompare(b.n.id));
  // Processes share pages, so their sizes can add up to more than what is really in use.
  const fit = Math.min(1, used / Math.max(1, sum(owners.map(o => o.kb))));
  const top = owners.slice(0, 6).filter(o => o.kb * fit > total * 0.015);
  const rest = used - sum(top.map(o => o.kb * fit));
  boxes.push({ x: rx0 + RW / 2, y: MAT, z: rz, w: RW + 0.5, h: 0.3, d: 2.7, tone: 'local', id: 'mem' });
  tips.set('mem', `RAM ${gb(total)}, còn dùng được ${gb(h.mem_available_kb)}\nbấm để xem ai đang giữ`);
  let rx = rx0;
  const slice = (label: string, kb: number, tone: Tone, id: string, glass = false) => {
    const w = (kb / total) * RW;
    if (w < 0.06) return;
    boxes.push({ x: rx + w / 2, y: MAT + 0.3, z: rz, w: Math.max(0.05, w - 0.1), h: glass ? 0.16 : 0.95, d: 2, tone, id, glass });
    const wide = textWidth(label, 0.48) + 0.2 < w, y = MAT + (glass ? 0.32 : 1.25);
    if (wide || w > 1.5) decals.push({ text: label, x: rx + 0.22, y, z: rz - 0.32, size: 0.48, face: 'top', max: w - 0.35, on: glass ? 'local' : tone, id });
    if (w > 1.7) decals.push({ text: gb(kb), x: rx + 0.22, y, z: rz + 0.42, size: 0.44, face: 'top', max: w - 0.35, on: glass ? 'local' : tone, id });
    rx += w;
  };
  top.forEach((o, i) => {
    if (i < 4) pins.push({ text: cut(o.n.label), sub: `đang giữ ${gb(o.kb)}`, x: rx + (o.kb * fit * RW) / total / 2, y: MAT + 1.25, z: rz, tone: 'plain', id: o.n.id, rank: 60 - i, chapter: 'hw' });
    slice(o.n.label, o.kb * fit, `ram${i}` as Tone, o.n.id);
  });
  slice('Còn lại', rest, 'ram5', 'mem');
  slice('Bộ nhớ đệm', h.mem_cache_kb, 'metal', 'mem');
  slice('Trống', h.mem_free_kb, 'metal', 'mem', true);
  decals.push({ text: 'RAM', x: rx0, y: MAT, z: bt, size: 0.84 * big, face: 'top', max: RW, on: 'slab', id: 'mem' });
  const free = (h.mem_available_kb / total) * 100;
  at.set('mem', [rx0 + RW / 2, MAT + 1.5, rz]);
  at.set('cpu', [cx, MAT + 2.6, cz]);
  at.set('os', [0, KY, D / 2]);
  at.set('net', [PX, MAT, D / 2 - head]);
  pins.push({ text: `RAM còn ${share(h.mem_available_kb, total)}`, sub: `${gb(h.mem_available_kb)} trên ${gb(total)}`, id: 'mem', x: rx0 + Math.max(0.6, (used / total) * RW - 0.4), y: MAT + 1.3, z: rz, tone: free < 5 ? 'crit' : free < 10 ? 'warn' : 'plain', rank: free < 10 ? 93 : 71 });
  if (h.swap_total_kb > 0) {
    const sw = Math.min(RW * 0.5, (h.swap_total_kb / total) * RW), su = sw * (1 - h.swap_free_kb / h.swap_total_kb), sz = bt, sx = rx0 + RW - sw;
    boxes.push({ x: sx + sw / 2, y: MAT, z: sz, w: sw, h: 0.14, d: 0.7, tone: 'local', id: 'mem' });
    if (su > 0.05) boxes.push({ x: sx + su / 2, y: MAT + 0.02, z: sz, w: su, h: 0.42, d: 0.62, tone: 'warn', id: 'mem' });
    decals.push({ text: `${windows(s) ? 'Pagefile' : 'Swap'} ${gb(h.swap_total_kb - h.swap_free_kb)} trên ${gb(h.swap_total_kb)}`, x: sx - 5.6, y: MAT, z: sz, size: 0.46, face: 'top', max: 5.3, on: 'slab', id: 'mem' });
  }

  // Network cards: below the ports, on the edge that faces the world
  const l0 = PX - PW / 2 - EDGE_;
  mat(PX, BZ, PW, BD, 'slab', 'net');
  nics.forEach((n, i) => {
    const z = BZ - BD / 2 + 1.25 + i * 2.3, id = `nic:${n.name}`, NW = PW - 0.7;
    tips.set(id, `Card mạng ${n.name}\n${n.addresses.join(', ')}`);
    boxes.push({ x: PX, y: MAT, z, w: NW, h: 0.34, d: 1.9, tone: 'chip', id });
    decals.push({ text: n.name, x: PX - NW / 2 + 0.3, y: MAT + 0.34, z: z - 0.32, size: 0.56, face: 'top', max: NW - 0.4, on: 'chip', id });
    decals.push({ text: mainIp(n), x: PX - NW / 2 + 0.3, y: MAT + 0.34, z: z + 0.42, size: 0.42, face: 'top', max: NW - 0.4, on: 'chip', id });
    at.set(id, [PX, MAT + 0.5, z]);
    pins.push({ text: n.name, sub: `vào ${rate(n.rx_bps)}, ra ${rate(n.tx_bps)}`, x: PX - NW / 2 + 0.4, y: MAT + 0.4, z, tone: 'plain', id, rank: 44 + Math.min(9, Math.log10(1 + n.rx_bps + n.tx_bps)) });
    const flow = (b: number) => (b > 0 ? Math.max(1, Math.log10(b) * 3 - 8) : 0), far = (peers.length ? EX - EW / 2 : l0 - 7) + 0.3;
    links.push({ a: [far, 0.3, z - 0.3], b: [PX - NW / 2, 0.3, z - 0.3], from: '#net', to: '#net', flow: flow(n.rx_bps), tone: 'net', flat: true, fade: 'a' });
    links.push({ a: [PX - NW / 2, 0.3, z + 0.3], b: [far, 0.3, z + 0.3], from: '#net', to: '#net', flow: flow(n.tx_bps), tone: 'net', flat: true, fade: 'b' });
  });

  // ---- The base: all that belongs to this machine lies on it
  const l = l0, r = x1 + EDGE_, back = -D / 2 - EDGE_, front = BZ + BD / 2 + EDGE_;
  boxes.unshift({ x: (l + r) / 2, y: -SOLE, z: (back + front) / 2, w: r - l, h: SOLE, d: front - back, tone: 'board', id: 'os' });

  // ---- Who talks to whom
  const all = s.edges.filter(e => at.has(e.from) && at.has(e.to)).sort((a, b) => b.count - a.count || (a.from + a.to).localeCompare(b.from + b.to));
  const silent = new Set(peers.filter(n => n.detail.unanswered).map(n => n.id));
  for (const e of all) links.push({ a: at.get(e.from)!, b: at.get(e.to)!, from: e.from, to: e.to, flow: e.count ? Math.log2(e.count + 1) : 0, tone: e.count ? 'net' : silent.has(e.to) ? 'warn' : e.kind === 'listens' ? 'store' : 'crate' });

  const left = peers.length ? EX - EW / 2 : l;
  const box = (x0: number, x1_: number, z0_: number, z1: number, y = 0.6): Zone => ({ x: (x0 + x1_) / 2, y, z: (z0_ + z1) / 2, w: x1_ - x0, d: z1 - z0_ });
  return {
    boxes, cyls, decals, pins, links, at, members, tips,
    zones: {
      all: box(left, r, back, front),
      net: box(left, PX + PW / 2 + 1, back, front),
      app: box(-W / 2, W / 2, -D / 2, D / 2, 1.4),
      hw: { ...box(BX - BW / 2, BX + BW / 2, BZ - BD / 2, BZ + BD / 2), from: [0.2, 0.82, 1] },
      disk: box(SX - SW / 2, x1, -D / 2, D / 2),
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
