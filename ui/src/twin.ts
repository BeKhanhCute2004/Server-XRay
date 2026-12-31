import { gb } from './format';
import { diskName, drives, windows } from './names';
import { numbered } from './pods';
import type { Member, Snapshot, XNode } from './types';
import { MAT, type Beside, type Box, type Pin, type World, build } from './world';

/**
 * Two machines as two models of the same shape: a thing stands at the same place in both, and where only one machine has it, the other shows its
 * empty place. So the eye finds what differs without reading a word.
 */
export type Mark = { id: string; label: string; kind: 'service' | 'container' | 'port' | 'volume' | 'mount' | 'host'; /** Which of them has it. */ on: 'a' | 'b' | 'both'; /** What to say about it on each side. */ say: [string, string]; crit: [boolean, boolean] };
export type Twin = { a: World; b: World; marks: Mark[]; /** What a pod, or a port on an address of its own, is really called on either side: both show it under the same name. */ real: [Map<string, string>, Map<string, string>] };

/** Programs come and go with whoever is logged in, and other machines call when they like. Neither tells how a server is set up. */
const lasting = (n: XNode) => n.kind !== 'peer' && n.kind !== 'process' && !/^svc:(user@|user-runtime-dir@|run-|systemd-fsck@)/.test(n.id) && !(n.kind === 'port' && n.id.includes(':local:') && Number(n.id.split(':').at(-1)) >= 32768);
const RUN: Record<string, string> = { running: 'đang chạy', exited: 'đã dừng', restarting: 'cứ chạy lên rồi chết', paused: 'bị tạm dừng', created: 'chưa chạy' };

/** What of one thing is worth comparing, in the words it is shown with */
function traits(n: XNode, s: Snapshot): string[] {
  const d = n.detail;
  if (n.kind === 'service') return [n.severity === 'crit' ? 'bị lỗi' : d.state === 'stopped' ? 'đang dừng' : 'đang chạy'];
  if (n.kind === 'container') return [d.image ?? '', RUN[d.state] ?? d.state ?? ''];
  if (n.kind === 'mount') return [d.size ? `cỡ ${d.size}` : '', d.read_only ? 'chỉ đọc' : 'ghi được'];
  if (n.kind === 'port') return [s.edges.filter(e => e.from === n.id && e.kind === 'listens').map(e => s.nodes.find(x => x.id === e.to)?.label ?? '').filter(Boolean).sort().join(', ')];
  return [];
}
/** Sizes of partitions that were meant to be equal differ by a little. */
const near = (x: string, y: string) => { const n = (t: string) => { const m = /([\d.]+) (\w+)$/.exec(t); return m ? Number(m[1]) * ({ MB: 1, GB: 1024, TB: 1048576 }[m[2]] ?? 0) : 0; }, a = n(x), b = n(y); return a > 0 && b > 0 && Math.abs(a - b) / Math.max(a, b) < 0.03; };
const same = (x: string[], y: string[]) => x.every((v, i) => v === (y[i] ?? '') || (v.startsWith('cỡ ') && near(v, y[i] ?? '')));

/** A port that is open on the address of its own machine is the same port on a machine that has another address. An address that both have stays as it is. */
function homely(s: Snapshot, other: Snapshot): [Snapshot, Map<string, string>] {
  const at = (id: string) => id.split(':').slice(2, -1).join(':'), mine = s.host.addresses.filter(a => !other.host.addresses.includes(a)), nth = new Map<string, number>(), to = new Map<string, string>();
  for (const n of s.nodes.filter(n => n.kind === 'port' && mine.includes(at(n.id))).sort((a, b) => mine.indexOf(at(a.id)) - mine.indexOf(at(b.id)))) {
    const [, proto] = n.id.split(':'), port = n.id.split(':').at(-1), k = `${proto}:${port}`, i = (nth.get(k) ?? 0) + 1;
    nth.set(k, i); to.set(n.id, `port:${proto}:own${i}:${port}`);
  }
  if (!to.size) return [s, to];
  const call = (id: string) => to.get(id) ?? id;
  return [{ ...s, nodes: s.nodes.map(n => (to.has(n.id) ? { ...n, id: call(n.id) } : n)), edges: s.edges.map(e => ({ ...e, from: call(e.from), to: call(e.to) })) }, new Map([...to].map(([a, b]) => [b, a]))];
}
/** Both with common names for what is called differently only by chance */
function level(p: Snapshot, q: Snapshot): ReturnType<typeof numbered> {
  const [a, x] = homely(p, q), [b, y] = homely(q, p), { list, real } = numbered([a, b]);
  return { list, real: [new Map([...x, ...real[0]]), new Map([...y, ...real[1]])] };
}

export function marksOf(p: Snapshot, q: Snapshot): Mark[] { return marked(...level(p, q).list); }
function marked(a: Snapshot, b: Snapshot): Mark[] {
  const out: Mark[] = [], late = new Set<string>(), x = new Map(a.nodes.filter(lasting).map(n => [n.id, n])), y = new Map(b.nodes.filter(lasting).map(n => [n.id, n]));
  const name = (n: XNode) => (n.kind === 'port' ? `Port ${n.label.replace('/tcp', '').replace('/udp', ' udp')}` : n.label), kind = (n: XNode) => n.kind as Mark['kind'];
  for (const id of new Set([...x.keys(), ...y.keys()])) {
    const p = x.get(id), q = y.get(id), n = (p ?? q)!;
    // Where the scheduler puts a pod is chance, so it does not come before what was set up differently.
    if (n.detail.anywhere) late.add(id);
    if (p && q) {
      const v = traits(p, a), w = traits(q, b);
      if (!same(v, w)) { const say = (t: string[], u: string[]) => t.filter((z, i) => z !== u[i]).join(', ') || 'khác bên kia'; out.push({ id, label: name(n), kind: kind(n), on: 'both', say: [say(v, w), say(w, v)], crit: [p.severity === 'crit', q.severity === 'crit'] }); }
    } else {
      const what = traits(n, p ? a : b).filter(Boolean).join(', '), here = `chỉ có ở đây${n.severity === 'crit' ? ', bị lỗi' : n.kind === 'port' && what ? `, ${what}` : ''}`;
      out.push({ id, label: name(n), kind: kind(n), on: p ? 'a' : 'b', say: p ? [here, 'không có ở đây'] : ['không có ở đây', here], crit: [p?.severity === 'crit', q?.severity === 'crit'] });
    }
  }
  const h = a.host, k = b.host, host = (id: string, label: string, v: string, w: string) => { if (v !== w) out.push({ id, label, kind: 'host', on: 'both', say: [v, w], crit: [false, false] }); };
  const os = (x: Snapshot) => `${x.host.os}${h.os === k.os ? `, ${windows(x) ? 'bản dựng' : 'kernel'} ${x.host.kernel}` : ''}`;
  host('os', 'Hệ điều hành', os(a), os(b));
  host('cpu', 'CPU', `${h.cores} nhân`, `${k.cores} nhân`);
  if (Math.abs(h.mem_total_kb - k.mem_total_kb) / Math.max(1, h.mem_total_kb, k.mem_total_kb) > 0.03) host('mem', 'RAM', gb(h.mem_total_kb), gb(k.mem_total_kb));
  const worth = (m: Mark) => (m.kind === 'host' ? 5 : m.crit[0] || m.crit[1] ? 9 : m.on !== 'both' && late.has(m.id) ? 2 : m.kind === 'container' ? 8 : m.kind === 'service' ? 7 : m.kind === 'port' ? 6 : 3);
  return out.sort((p, q) => worth(q) - worth(p) || p.label.localeCompare(q.label));
}

export function twin(one: Snapshot, two: Snapshot): Twin {
  const { list: [a, b], real } = level(one, two), marks = marked(a, b), told = new Map(marks.map(m => [m.id, m]));
  const x = new Map(a.nodes.filter(lasting).map(n => [n.id, n])), y = new Map(b.nodes.filter(lasting).map(n => [n.id, n])), ids = [...new Set([...x.keys(), ...y.keys()])];
  const load = (n?: XNode) => (n?.members ?? []).reduce((t, m) => t + m.rss_kb, 0), least = Math.min(a.host.mem_total_kb, b.host.mem_total_kb) * 0.02;
  // What takes a lot of memory is what people know a server by, so it keeps its name also where nothing differs.
  const apart = new Set(ids.filter(id => told.has(id) || Math.max(load(x.get(id)), load(y.get(id))) > least));
  const beside: Beside = { cores: Math.max(a.host.cores, b.host.cores), nics: Math.max(a.host.nics.length, b.host.nics.length), mem_kb: Math.max(a.host.mem_total_kb, b.host.mem_total_kb), apart };
  const member = (kb: number): Member => ({ pid: 0, name: '', user: '', state: 'S', cpu: 0, rss_kb: kb, threads: 1 });
  const side = (s: Snapshot, mine: Map<string, XNode>, i: 0 | 1): World => {
    const nodes = ids.map((id): XNode => {
      const n = mine.get(id), any = (x.get(id) ?? y.get(id))!, m = told.get(id), kb = Math.max(load(x.get(id)), load(y.get(id)));
      // The first one's drives tell where a tank stands, or the same partition would stand elsewhere on a machine that calls its drive vda.
      const detail = any.kind === 'mount' ? { ...(n ?? any).detail, disks: drives(any).join(', ') } : any.detail;
      return { ...(n ?? any), severity: n && m?.crit[i] ? 'crit' : 'ok', detail, load: any.kind === 'mount' ? 40 : null, members: ['service', 'container'].includes(any.kind) && !(n && m?.crit[i] && any.kind === 'service') ? [member(kb)] : [] };
    });
    const calm = { ...s.host, core_pct: Array.from({ length: s.host.cores }, () => 0), cpu_pct: null, mem_available_kb: s.host.mem_total_kb, mem_free_kb: s.host.mem_total_kb, mem_cache_kb: 0, swap_free_kb: s.host.swap_total_kb, disks: [], nics: s.host.nics.map(n => ({ ...n, rx_bps: 0, tx_bps: 0 })) };
    const w = build({ ...s, host: calm, nodes, edges: [], health: { ...s.health, findings: [] } }, beside);
    // The label of a drive says how it is called here.
    const drive = new Map<string, string>(ids.flatMap(id => { const n = mine.get(id), any = (x.get(id) ?? y.get(id))!; return any.kind === 'mount' ? [[`disk:${drives(any)[0]}`, n ? drives(n)[0] : ''] as [string, string]] : []; }).reverse());
    const gone = new Set(ids.filter(id => !mine.has(id))), alone = new Set(marks.filter(m => m.on !== 'both' && !gone.has(m.id)).map(m => m.id)), other = new Set(marks.filter(m => m.on === 'both' && m.id !== 'os').map(m => m.id));
    const seen = new Set<string>(), boxes: Box[] = [];
    for (const o of w.boxes) {
      const id = o.id ?? '';
      if (gone.has(id)) {
        // An empty place: only its edge is drawn on the floor.
        if (seen.has(id)) continue;
        seen.add(id);
        const e = 0.09, line = { y: o.y, h: MAT, tone: 'net' as const, id };
        boxes.push({ ...line, x: o.x, z: o.z - o.d / 2 + e / 2, w: o.w, d: e }, { ...line, x: o.x, z: o.z + o.d / 2 - e / 2, w: o.w, d: e }, { ...line, x: o.x - o.w / 2 + e / 2, z: o.z, w: e, d: o.d }, { ...line, x: o.x + o.w / 2 - e / 2, z: o.z, w: e, d: o.d });
      } else if (alone.has(id) && !o.glass && !told.get(id)?.crit[i]) boxes.push({ ...o, tone: o.tone === 'metal' ? 'metal' : 'net', heat: undefined });
      else boxes.push(other.has(id) && !o.glass && !o.line ? { ...o, line: 'net' } : o);
    }
    const decals = w.decals.flatMap(d => {
      if (d.id && gone.has(d.id)) { const m = told.get(d.id)!; return m.kind === 'service' || m.kind === 'container' ? [{ ...d, y: d.y - 0.24, on: 'deck' as const }] : [{ ...d, y: d.y - (m.kind === 'port' ? 0.4 : 0), on: 'slab' as const }]; }
      const own = d.id && drive.get(d.id);
      if (own !== undefined && d.id && d.text === diskName(d.id.slice(5))) return own ? [{ ...d, text: diskName(own) }] : [];
      return d.id && alone.has(d.id) && !told.get(d.id)?.crit[i] && told.get(d.id)?.kind !== 'volume' ? [{ ...d, on: 'net' as const }] : [d];
    });
    const pins = marks.flatMap((m, j): Pin[] => { const p = w.at.get(m.id); return p ? [{ id: m.id, text: m.label, sub: m.say[i], x: p[0], y: gone.has(m.id) ? p[1] - 0.8 : p[1], z: p[2], tone: m.crit[i] ? 'crit' : 'mark', rank: 100 - Math.min(90, j) }] : []; });
    const tips = new Map([...w.tips].map(([id, t]) => { const m = told.get(id); return [id, m ? `${m.label}\n${m.say[i]}` : id.startsWith('quiet:') ? 'Giống nhau ở cả hai máy' : t] as const; }));
    // Side by side each has a narrow stage, so both are seen from a little higher.
    const zones = { ...w.zones, all: { ...w.zones.all, from: [0.85, 1.35, 0.8] as [number, number, number], fixed: true } };
    return { ...w, zones, boxes, decals: decals.map(d => (d.id?.startsWith('quiet:') ? { ...d, text: d.text.replace('yên ắng', 'giống nhau') } : d)), pins, links: [], tips };
  };
  return { a: side(a, x, 0), b: side(b, y, 1), marks, real };
}
