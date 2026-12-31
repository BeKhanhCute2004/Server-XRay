import { gb, moment, rate, span } from './format';
import { NET, byDrive, chat, diskName, drives, mainIp, room, windows } from './names';
import { inPod, spaces } from './pods';
import type { Severity, Snapshot, XNode } from './types';
import { shortAlert } from './world';

/**
 * The same scan as a flat drawing: who is outside, which ports they reach, what runs behind
 * them, and where that keeps its data. No drawing happens here; sizes are in pixels.
 */
export type Ink = 'chip' | 'service' | 'container' | 'process' | 'net' | 'local' | 'crate' | 'store' | 'metal' | 'none';
/** `sub` is the second line, `note` stands at its right end. */
export type Cell = { id?: string; x: number; y: number; w: number; h: number; label: string; sub?: string; note?: string; ink: Ink; severity: Severity; fill?: number; small?: boolean; /** A small sign in the corner, for what has nothing to do with the line around it. */ mark?: Severity; /** Not known first hand: from an old scan, or only through others. */ faint?: boolean };
export type Wire = { from: string; to: string; d: string; kind: 'listens' | 'calls' | 'connects' | 'uses' | 'stored_on'; count: number; severity?: Severity };
export type Word = { x: number; y: number; text: string; size: number; dim?: boolean; bold?: boolean; end?: boolean; severity?: Severity };
export type Frame = { x: number; y: number; w: number; h: number };
/** Pieces of one bar, 0 to 1. */
export type Gauge = { id: string; x: number; y: number; w: number; h: number; parts: { v: number; ink: Ink }[] };
export type Plan = { w: number; h: number; /** Lies below the wires. */ under?: Cell[]; cells: Cell[]; wires: Wire[]; words: Word[]; frames: Frame[]; gauges: Gauge[] };

/** About how wide a text is drawn, letter by letter, because the drawing is laid out before any font is loaded. */
export const wide = (t: string, size: number) => {
  let w = 0;
  for (const c of t.normalize('NFD').replace(/\p{M}/gu, '')) w += /[\s.,:;'|!iIljtfr()[\]/]/.test(c) ? 0.33 : /[mwMW%@]/.test(c) ? 0.9 : /[A-Z]/.test(c) ? 0.7 : /\d/.test(c) ? 0.64 : 0.59;
  return w * size;
};
/** Cuts a text to a width. Names differ mostly at their end, so the middle gives way. */
export const cut = (t: string, size: number, max: number) => {
  for (let n = t.length, x = t; ; n--, x = n < 6 ? `${t.slice(0, Math.max(1, n - 1))}…` : `${t.slice(0, Math.ceil(n * 0.6) - 1)}…${t.slice(-Math.floor(n * 0.4))}`) if (n < 2 || wide(x, size) <= max) return x;
};
const kb = (n: XNode) => n.members.reduce((a, m) => a + m.rss_kb, 0);
const number = (n: XNode) => parseInt(n.label) || 0;

const PEER = { x: 20, w: 150 }, PORT = { x: 226, w: 92 }, APP = { x: 378, w: 268 }, VOL = { x: 708, w: 186 }, DISK = { x: 948, w: 212 }, W = 1180, L = PEER.x, R = W - PEER.x;
/** Size 13 in the lighter weight, which runs a little narrower. */
const THIN = 12.2, CHIP = 28, STEP = 34, GAP = 14, MOUNT = 62;
type Team = [XNode['kind'], string, XNode[]];
const NAMES: [XNode['kind'], string][] = [['container', 'Container'], ['service', 'Service'], ['process', 'Tiến trình lẻ']];

export function plan(s: Snapshot, title = false): Plan {
  const cells: Cell[] = [], wires: Wire[] = [], words: Word[] = [], frames: Frame[] = [], gauges: Gauge[] = [], h = s.host;
  const at = new Map<string, Cell>(), put = (c: Cell) => { cells.push(c); if (c.id) at.set(c.id, c); return c; };
  const of = (k: XNode['kind']) => s.nodes.filter(n => n.kind === k);
  const push = <V,>(m: Map<string, V[]>, k: string, v: V) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };

  // Every port and volume stands beside the one that uses it, so most lines are short and straight.
  const node = new Map(s.nodes.map(n => [n.id, n])), loose = (id: string) => Number(node.get(id)?.kind === 'process'), portsOf = new Map<string, XNode[]>(), volsOf = new Map<string, XNode[]>(), homed = new Set<string>(), busy = new Set<string>();
  // systemd holds some ports for a service, and then the service is the better place.
  for (const e of [...s.edges].sort((a, b) => loose(a.to) - loose(b.to))) {
    if (e.kind === 'listens' && node.has(e.from) && !homed.has(e.from)) { homed.add(e.from); push(portsOf, e.to, node.get(e.from)!); }
    if (e.kind === 'uses' && node.has(e.to) && !homed.has(e.to)) { homed.add(e.to); push(volsOf, e.from, node.get(e.to)!); }
    if (e.kind === 'calls' || e.kind === 'connects') { busy.add(e.from); busy.add(e.to); }
    if (e.kind === 'listens') busy.add(e.to);
    if (e.kind === 'uses') busy.add(e.from);
  }
  for (const l of portsOf.values()) l.sort((a, b) => number(a) - number(b));

  // ---- The machine itself, across the top
  let y = 20;
  if (title) {
    words.push({ x: L, y: y + 32, text: h.hostname, size: 36, bold: true }, { x: L, y: y + 60, text: `${h.os}, ${windows(s) ? 'bản dựng' : 'nhân Linux'} ${h.kernel}, chạy được ${span(h.uptime_s)}`, size: 15, dim: true });
    const right = [`Quét lúc ${moment(h.now || s.taken_at).slice(0, 16)}`, `Điểm sức khỏe ${s.health.score} trên 100`];
    right.forEach((t, i) => words.push({ x: R, y: y + 22 + i * 22, text: t, size: 15, bold: i === 1, end: true }));
    y += 82;
  }
  const used = Math.max(0, h.mem_total_kb - h.mem_free_kb - h.mem_cache_kb), total = Math.max(1, h.mem_total_kb), top = y;
  const card = (id: string, x: number, w: number, label: string, sub: string, parts: Gauge['parts']) => {
    put({ id, x, y: top, w, h: 74, label: cut(label, 15, w - 22), sub: cut(sub, THIN, w - 22), ink: 'none', severity: 'ok' });
    if (parts.length) gauges.push({ id, x: x + 12, y: top + 55, w: w - 24, h: 8, parts });
  };
  const nics = h.nics.slice(0, 3), wide3 = [236, 396], nx = L + wide3[0] + wide3[1] + 24, nw = (R - nx + 12) / Math.max(1, nics.length) - 12;
  card('cpu', L, wide3[0], `CPU ${h.cores} nhân${h.cpu_pct === null ? '' : `, đang dùng ${Math.round(h.cpu_pct)}%`}`, windows(s) ? '' : `tải ${h.load1}`, h.cpu_pct === null ? [] : [{ v: h.cpu_pct / 100, ink: 'chip' }]);
  card('mem', L + wide3[0] + 12, wide3[1], `RAM ${gb(h.mem_total_kb)}, còn dùng được ${gb(h.mem_available_kb)}`, `giữ ${gb(used)}, đệm ${gb(h.mem_cache_kb)}${h.swap_total_kb ? `, ${windows(s) ? 'pagefile' : 'swap'} ${gb(h.swap_total_kb - h.swap_free_kb)} trên ${gb(h.swap_total_kb)}` : ''}`, [{ v: used / total, ink: 'chip' }, { v: h.mem_cache_kb / total, ink: 'store' }]);
  nics.forEach((n, i) => card(`nic:${n.name}`, nx + i * (nw + 12), nw, `${n.name}  ${mainIp(n)}`, `vào ${rate(n.rx_bps)}, ra ${rate(n.tx_bps)}`, []));
  y += 74 + 32;

  // ---- What runs, one row each, with its ports on the left and its data on the right
  const heads: [number, string][] = [[PEER.x, 'Bên ngoài'], [PORT.x, 'Port'], [APP.x, 'Phần mềm'], ...(of('volume').length ? [[VOL.x, 'Volume'] as [number, string]] : []), [DISK.x, 'Phân vùng, ổ đĩa']];
  heads.forEach(([x, t]) => words.push({ x, y, text: t, size: 17, bold: true }));
  y += 14;
  const start = y, chip = (n: XNode, x: number, cy: number, w: number, ink: Ink, label = n.label) => put({ id: n.id, x, y: cy, w, h: CHIP, label: cut(label, 14, w - 20), ink, severity: n.severity, small: true });
  const portChip = (n: XNode, cy: number) => chip(n, PORT.x, cy, PORT.w, n.id.split(':')[2] === 'local' ? 'local' : 'chip', n.label.replace('/tcp', '').replace('/udp', ' udp'));
  const orphans = of('port').filter(p => !homed.has(p.id)).sort((a, b) => number(a) - number(b));
  if (orphans.length) {
    const rows = orphans.length;
    put({ x: APP.x, y, w: APP.w, h: Math.max(46, rows * STEP - 6), label: 'Chưa rõ chương trình nào', sub: s.groups.network === 'ok' ? windows(s) ? 'chương trình vừa thoát' : 'kernel giữ, hoặc nằm ngoài tầm nhìn' : windows(s) ? 'cần quyền quản trị để biết ai mở' : 'cần quyền root để biết ai mở', ink: 'none', severity: 'ok' });
    orphans.forEach((p, i) => portChip(p, y + i * STEP));
    y += Math.max(46, rows * STEP - 6) + GAP;
  }
  // The containers of pods stand together by namespace, the way people ask for them.
  const teams = NAMES.flatMap(([k, name]): Team[] => (k === 'container'
    ? [...spaces(s).map(x => [k, `namespace ${x.ns}`, x.pods.flatMap(p => p.list)] as Team), [k, name, of(k).filter(n => !inPod(n))]]
    : [[k, name, of(k)]]));
  for (const [k, name, team] of teams) {
    const all = [...team].sort((a, b) => a.id.localeCompare(b.id)), first = (n: XNode) => Math.min(...(portsOf.get(n.id) ?? []).map(number), 1e6);
    // Those that nobody talks to and that have no problem need no more than their name.
    const main = all.filter(n => busy.has(n.id) || n.severity === 'crit' || n.severity === 'warn').sort((a, b) => first(a) - first(b) || kb(b) - kb(a)), quiet = all.filter(n => !main.includes(n)).sort((a, b) => kb(b) - kb(a));
    if (!all.length) continue;
    words.push({ x: APP.x, y: y + 18, text: `${name} (${all.length})`, size: 14, dim: true });
    y += 28;
    for (const n of main) {
      const ps = portsOf.get(n.id) ?? [], vs = volsOf.get(n.id) ?? [], rows = Math.max(1, ps.length, vs.length), hh = Math.max(46, rows * STEP - 6), inset = (hh - 46) / 2;
      const d = n.detail, bad = n.severity === 'crit' || n.severity === 'warn', note = d.memory ? `${d.memory}, CPU ${d.cpu}` : '', sub = bad ? shortAlert(n).replace(/^./, c => c.toUpperCase()) : d.image ? d.image.split('/').pop()! : (n.members[0]?.name ?? '');
      put({ id: n.id, x: APP.x, y, w: APP.w, h: hh, label: cut(n.label, 15, APP.w - 24), sub: cut(sub, THIN, APP.w - 32 - wide(note, THIN)), note, ink: k as Ink, severity: n.severity });
      const off = (m: number) => (hh - (m * STEP - 6)) / 2;
      ps.forEach((p, i) => portChip(p, y + off(ps.length) + i * STEP));
      vs.forEach((v, i) => chip(v, VOL.x, y + off(vs.length) + i * STEP, VOL.w, 'crate'));
      y += hh + (inset ? GAP : 8);
    }
    let x = APP.x;
    for (const n of quiet) {
      const label = cut(n.label, 12.5, APP.w - 14), w = Math.min(APP.w, wide(label, 12.5) + 14);
      if (x + w > APP.x + APP.w) { x = APP.x; y += 28; }
      put({ id: n.id, x, y: y + 2, w, h: 23, label, ink: k as Ink, severity: n.severity, small: true });
      x += w + 5;
    }
    y += (quiet.length ? 32 : 0) + 10;
  }
  const loners = of('volume').filter(v => !homed.has(v.id));
  loners.forEach((v, i) => chip(v, VOL.x, y + i * STEP, VOL.w, 'crate'));
  if (loners.length) y += loners.length * STEP;

  // ---- Storage: file systems inside the drives that hold them
  let dy = start;
  const mounts = of('mount').sort((a, b) => a.id.localeCompare(b.id)), plates = [...new Set(mounts.map(m => drives(m)[0]))].sort(byDrive);
  for (const name of plates) {
    const own = mounts.filter(m => drives(m)[0] === name), away = name === NET, disk = h.disks.find(d => d.name === name), hh = 34 + own.length * (MOUNT + 8);
    put({ id: name && !away ? `disk:${name}` : undefined, x: DISK.x, y: dy, w: DISK.w, h: hh, label: away ? 'Ổ mạng' : name ? `${windows(s) ? diskName(name) : `Ổ ${name}`}${disk ? `, bận ${Math.round(disk.busy_pct)}%` : ''}` : 'Ổ khác', ink: 'none', severity: 'ok', small: true });
    own.forEach((m, i) => {
      put({ id: m.id, x: DISK.x + 10, y: dy + 32 + i * (MOUNT + 8), w: DISK.w - 20, h: MOUNT, label: cut(m.label, 15, DISK.w - 44), sub: cut(room(m), THIN, DISK.w - 38), ink: 'metal', severity: m.severity, fill: (m.load ?? 0) / 100 });
    });
    dy += hh + 14;
  }

  // ---- Machines outside, near the ports they use
  const peers = of('peer').map(n => {
    const ys = s.edges.filter(e => e.from === n.id || e.to === n.id).flatMap(e => { const c = at.get(e.from === n.id ? e.to : e.from); return c ? [c.y + c.h / 2] : []; });
    return { n, y: ys.length ? ys.reduce((a, b) => a + b, 0) / ys.length : 1e6 };
  }).sort((a, b) => a.y - b.y || a.n.id.localeCompare(b.n.id));
  let py = start;
  if (!peers.length) (s.groups.connections === 'ok' ? ['Không có kết nối', 'nào lúc quét'] : ['Chưa đọc được', 'các kết nối']).forEach((text, i) => words.push({ x: L, y: start + 22 + i * 20, text, size: 14, dim: true }));
  for (const p of peers) {
    const cy = Math.max(py, Math.min(p.y - 20, start + 2000));
    put({ id: p.n.id, x: PEER.x, y: Number.isFinite(cy) && p.y < 1e6 ? cy : py, w: PEER.w, h: 40, label: cut(p.n.label, 14, PEER.w - 20), sub: cut(chat(p.n), THIN, PEER.w - 20), ink: 'metal', severity: p.n.severity, small: true });
    py = (p.y < 1e6 ? cy : py) + 48;
  }

  // ---- Lines
  const curve = (x0: number, y0: number, x1: number, y1: number, bow = Math.max(26, Math.abs(x1 - x0) * 0.45)) => `M${x0} ${y0.toFixed(1)}C${x0 + (x1 >= x0 ? bow : -bow)} ${y0.toFixed(1)} ${x1 - (x1 >= x0 ? bow : -bow)} ${y1.toFixed(1)} ${x1} ${y1.toFixed(1)}`;
  const mid = (c: Cell) => c.y + c.h / 2, silent = new Set(s.nodes.filter(n => n.detail.unanswered).map(n => n.id)), mute = (e: Snapshot['edges'][number]) => e.kind === 'connects' && !e.count && silent.has(e.to);
  for (const e of s.edges) {
    const a = at.get(e.from), b = at.get(e.to);
    if (!a || !b) continue;
    let d = '';
    if (e.kind === 'listens') d = curve(a.x + a.w, mid(a), b.x, Math.min(b.y + b.h - 8, Math.max(b.y + 8, mid(a))));
    // Back from a program to a port of another one, along the gap between the two columns
    else if (e.kind === 'calls') { const x0 = a.x, x1 = b.x + b.w; d = `M${x0} ${(mid(a) + 8).toFixed(1)}C${x0 - 52} ${(mid(a) + 8).toFixed(1)} ${x1 + 52} ${(mid(b) + 4).toFixed(1)} ${x1} ${(mid(b) + 4).toFixed(1)}`; }
    else if (e.kind === 'connects') d = a.x < b.x ? curve(a.x + a.w, mid(a), b.x, mid(b)) : curve(a.x, mid(a) - 8, b.x + b.w, mid(b));
    else if (e.kind === 'uses') d = curve(a.x + a.w, Math.min(a.y + a.h - 8, Math.max(a.y + 8, mid(b))), b.x, mid(b));
    else if (e.kind === 'stored_on') d = curve(a.x + a.w, mid(a), b.x, mid(b));
    if (d) wires.push({ from: e.from, to: e.to, d, kind: e.kind as Wire['kind'], count: e.count, severity: mute(e) ? 'warn' : undefined });
  }

  y = Math.max(y, dy, py) + 16;
  if (title) {
    const list = s.health.findings.filter(f => f.severity !== 'info');
    frames.push({ x: L, y, w: R - L, h: 44 + Math.max(1, Math.ceil(list.length / 2)) * 24 });
    words.push({ x: L + 16, y: y + 27, text: list.length ? `Vấn đề (${list.length})` : 'Không thấy vấn đề nào trong những phần đã đọc được', size: 15, bold: true });
    list.forEach((f, i) => words.push({ x: L + 16 + (i % 2) * ((R - L) / 2), y: y + 52 + Math.floor(i / 2) * 24, text: cut(f.title, 14, (R - L) / 2 - 32), size: 14, severity: f.severity }));
    y += 44 + Math.max(1, Math.ceil(list.length / 2)) * 24 + 26;
    words.push({ x: L, y, text: 'Vẽ bằng server-xray từ một lần quét chỉ đọc qua SSH', size: 13, dim: true });
    y += 18;
  }
  return { w: W, h: Math.ceil(y), cells, wires, words, frames, gauges };
}
