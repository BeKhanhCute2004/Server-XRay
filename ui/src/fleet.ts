import type { Severity, Snapshot, Talk, XNode } from './types';

/**
 * Several servers seen together: who calls whom, on which port, and which programs are at both ends.
 * Each scan only knows addresses. Here they become machines, where one of the other scans has that address.
 */

/** One server known from the inside: open now, or as it was when it was last scanned. */
export type Machine = { key: string; name: string; group: string; /** The addresses it is reached at. */ at: string[]; snapshot: Snapshot; /** When it was scanned, if it is not open now. */ past?: number };

/** A port that others call. */
export type Door = { id: string; port: number; /** Its node in the scan of that machine. */ node?: string };
/** A program that calls, is called, or stands in between. `deep`: how many steps from the door. */
export type App = { id: string; node: string; label: string; kind: XNode['kind']; deep: number };
export type Spot = {
  id: string;
  /** A scanned machine, an address, many addresses of one network, a Service whose pods nobody has found yet, or the internet on either side. */
  kind: 'machine' | 'lone' | 'crowd' | 'service' | 'in' | 'out';
  name: string; sub: string; m?: Machine; ips: string[]; severity: Severity; doors: Door[]; apps: App[];
};
/** From one machine to one port of another. `by` are the programs that call, `told` which side it was seen from. */
export type Call = { id: string; from: string; to: string; door: string; port: number; by: string[]; open: number; past: number; stuck: number; told: 'both' | 'from' | 'to' };
/** Inside one machine: from the door to the program behind it, and from there to the next. */
export type Tie = { from: string; to: string; count: number };
export type Fleet = { spots: Spot[]; calls: Call[]; ties: Tie[] };

export const spotOf = (id: string) => id.split('|')[0];
/** Says nothing about which machine it is. */
const nowhere = (ip: string) => !ip || /^(127\.|169\.254\.|0\.|fe80:|::1?$)/i.test(ip);
export const isPrivate = (ip: string) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|169\.254\.|f[cd]|fe80)/i.test(ip);
const netOf = (ip: string) => (ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip.split('.').slice(0, 3).join('.'));

/** Who a machine talks to. Scans from before version 2 only kept the busiest, and only the last port of each. */
export function talksOf(s: Snapshot): Talk[] {
  if (s.talks?.length) return s.talks;
  const by = new Map(s.nodes.map(n => [n.id, n]));
  return s.edges.filter(e => e.kind === 'connects').flatMap((e): Talk[] => {
    const out = e.to.startsWith('peer:'), peer = out ? e.to : e.from, port = Number(out ? by.get(peer)?.detail.remote_port : e.to.split(':').at(-1));
    return peer === 'peer:others' || !port ? [] : [{ ip: peer.slice(5), port, out, who: out ? e.from : e.to, open: e.count }];
  });
}

const worst = (s: Snapshot): Severity => (['crit', 'warn'] as const).find(v => s.health.findings.some(f => f.severity === v)) ?? 'ok';
/** How many addresses of one network it takes until they stand together. */
const CROWD = 3, LONE = 16;

type Half = { open: number; past: number; stuck: number };
type Draft = { from: string; to: string; port: number; node?: string; by: Set<string>; out: Half; in: Half; told: Set<'from' | 'to'> };

export function fleet(machines: Machine[]): Fleet {
  const home = new Map<string, Machine[]>(), inner = new Map<string, [Machine, string][]>(), put = <V,>(m: Map<string, V[]>, k: string, v: V) => { const l = m.get(k); if (!l) m.set(k, [v]); else if (!l.includes(v)) l.push(v); };
  const own = new Map<Machine, Set<string>>(), bridges = new Map<string, Machine[]>();
  for (const m of machines) {
    // Only addresses of real cards: every Docker host has the same 172.17.0.1.
    const mine = new Set([...m.snapshot.host.nics.flatMap(n => n.addresses), ...m.at].filter(a => !nowhere(a)));
    own.set(m, mine);
    mine.forEach(a => put(home, a, m));
    for (const n of m.snapshot.nodes) if (n.kind === 'container') for (const a of (n.detail.ip ?? '').split(', ')) if (a) put(inner, a, [m, n.id]);
    // The side of a bridge that faces its containers. What a node hands on to a pod of another node comes from there.
    for (const a of new Set(m.snapshot.host.addresses)) if (!mine.has(a) && !nowhere(a)) put(bridges, a, m);
  }
  const holds = (m: Machine, ip: string) => own.get(m)!.has(ip) || !!inner.get(ip)?.some(x => x[0] === m) || !!bridges.get(ip)?.includes(m);
  /** The machine behind an address: null when it is this one, undefined when nobody knows. */
  const find = (t: Talk, me: Machine): { m: Machine; node?: string } | null | undefined => {
    const all = home.get(t.ip) ?? [];
    if (all.includes(me)) return null;
    if (all.length === 1) return { m: all[0] };
    // The same private address in two places. The right one is the one that says the same from its side.
    const sure = all.filter(m => talksOf(m.snapshot).some(x => x.out !== t.out && x.port === t.port && holds(me, x.ip)));
    if (all.length) return sure.length === 1 ? { m: sure[0] } : undefined;
    const pod = inner.get(t.ip)?.filter(x => x[0] !== me) ?? [];
    // The containers of one pod share its address, and only one of them answers on this port.
    if (pod.length > 1 && pod.every(x => x[0] === pod[0][0])) return { m: pod[0][0], node: (pod.find(x => talksOf(x[0].snapshot).some(y => !y.out && y.port === t.port && y.who === x[1])) ?? pod[0])[1] };
    if (pod.length) return pod.length === 1 ? { m: pod[0][0], node: pod[0][1] } : undefined;
    const gate = bridges.get(t.ip)?.filter(m => m !== me) ?? [];
    return gate.length === 1 && !bridges.get(t.ip)!.includes(me) ? { m: gate[0] } : undefined;
  };
  /** A Service is no machine, its calls end up at a pod behind it: the one that says the same from its side, or the only one there is. */
  const through = (t: Talk, me: Machine): { m: Machine; node?: string; t: Talk }[] => {
    const all = (t.to ?? []).flatMap(x => { const i = x.lastIndexOf(':'), half = { ...t, ip: x.slice(0, i).replace(/^\[|\]$/g, ''), port: Number(x.slice(i + 1)) }, far = find(half, me); return far ? [{ ...far, t: half }] : []; });
    const sure = all.flatMap(f => { const n = talksOf(f.m.snapshot).reduce((a, x) => a + (!x.out && x.port === f.t.port && holds(me, x.ip) && (!f.node || x.who === f.node) ? (x.open ?? 0) + (x.past ?? 0) : 0), 0); return n ? [{ ...f, n }] : []; });
    // Told by several, each gets its own part of the calls.
    if (sure.length) return sure.length === 1 ? sure : sure.map(f => ({ ...f, t: { ...f.t, open: Math.min(t.open ?? 0, f.n) } }));
    return all.length === t.to?.length && new Set(all.map(f => f.m)).size === 1 ? all.slice(0, 1) : [];
  };

  // ---- Every talk becomes half a call; both halves meet when both machines are known
  const drafts = new Map<string, Draft>(), strangers = new Map<string, { ips: Set<string>; called: boolean; n: number; via?: string }>();
  const note = (from: string, to: string, t: Talk, node: string | undefined, by: string | undefined) => {
    const k = `${from}>${to}|${t.port}`, d = drafts.get(k) ?? { from, to, port: t.port, by: new Set(), out: { open: 0, past: 0, stuck: 0 }, in: { open: 0, past: 0, stuck: 0 }, told: new Set() }, half = t.out ? d.out : d.in;
    drafts.set(k, d);
    half.open += t.open ?? 0; half.past += t.past ?? 0; half.stuck += t.stuck ?? 0;
    d.told.add(t.out ? 'from' : 'to');
    if (by) d.by.add(by);
    d.node ??= node;
  };
  const stranger = (id: string, ip: string, called: boolean, n: number) => { const s = strangers.get(id) ?? { ips: new Set(), called: false, n: 0 }; strangers.set(id, s); s.ips.add(ip); s.called ||= called; s.n += n; return id; };
  for (const m of machines) {
    const me = `m:${m.key}`, by = new Map(m.snapshot.nodes.map(n => [n.id, n])), ssh = (t: Talk) => t.port === 22 || m.snapshot.edges.some(e => e.kind === 'listens' && e.from === t.who && /^svc:sshd?[.@]/.test(e.to));
    for (const t of talksOf(m.snapshot)) {
      // The visit of this very app is no news.
      if (nowhere(t.ip) || (!t.out && t.ip === m.snapshot.host.visitor && ssh(t))) continue;
      const who = t.who && by.has(t.who) ? t.who : undefined, mine = who && `${me}|${who}`;
      if (t.via) {
        const ends = through(t, m);
        for (const e of ends) note(me, `m:${e.m.key}`, e.t, e.node, mine);
        if (!ends.length) { const it = stranger(`svc:${t.ip} ${t.via}`, t.ip, true, t.open ?? 0); strangers.get(it)!.via = t.via; note(me, it, t, undefined, mine); }
        continue;
      }
      const far = find(t, m);
      if (far === null) continue;
      const it = far ? `m:${far.m.key}` : isPrivate(t.ip) ? stranger(`ip:${t.ip}`, t.ip, t.out, t.open ?? 0) : stranger(t.out ? 'out' : 'in', t.ip, t.out, t.open ?? 0);
      if (t.out) note(me, it, t, far?.node, mine); else note(it, me, t, who, far?.node && `${it}|${far.node}`);
    }
  }

  // ---- Those who only come to visit stand together by network, or the map would be about them
  const nets = new Map<string, string[]>(), into = new Map<string, string>();
  for (const [id, s] of strangers) if (id.startsWith('ip:') && !s.called) put(nets, netOf(id.slice(3)), id);
  for (const [net, ids] of nets) if (ids.length > CROWD) ids.forEach(id => into.set(id, `net:${net}`));
  for (const called of [false, true]) {
    const left = [...strangers].filter(([id, s]) => id.startsWith('ip:') && s.called === called && !into.has(id)).sort((a, b) => b[1].n - a[1].n);
    if (left.length > LONE) left.slice(LONE).forEach(([id]) => into.set(id, called ? 'net:called' : 'net:others'));
  }
  const seat = (id: string) => into.get(id) ?? id, merged = new Map<string, Draft>();
  for (const d of drafts.values()) {
    const from = seat(d.from), to = seat(d.to), k = `${from}>${to}|${d.port}`, x = merged.get(k);
    if (!x) { merged.set(k, { ...d, from, to }); continue; }
    for (const side of ['out', 'in'] as const) for (const w of ['open', 'past', 'stuck'] as const) x[side][w] += d[side][w];
    d.by.forEach(b => x.by.add(b)); d.told.forEach(t => x.told.add(t));
    x.node ??= d.node;
  }

  const spots = new Map<string, Spot>(), ties: Tie[] = [];
  for (const m of machines) spots.set(`m:${m.key}`, { id: `m:${m.key}`, kind: 'machine', name: m.name, sub: [m.at[0] ?? [...own.get(m)!][0], m.past && 'lần quét cũ'].filter(Boolean).join(', '), m, ips: [...own.get(m)!], severity: worst(m.snapshot), doors: [], apps: [] });
  for (const [id, s] of strangers) {
    const at = seat(id), have = spots.get(at);
    if (have) { have.ips.push(...s.ips); continue; }
    const kind = at === 'in' || at === 'out' ? at : at.startsWith('net:') ? 'crowd' : s.via ? 'service' : 'lone';
    spots.set(at, { id: at, kind, name: s.via ?? '', sub: s.via ? 'Service trong cụm' : '', ips: [...s.ips], severity: 'ok', doors: [], apps: [] });
  }
  for (const s of spots.values()) {
    const n = new Set(s.ips).size;
    if (s.kind === 'lone') { s.name = s.ips[0]; s.sub = (home.get(s.name)?.length ?? 0) > 1 ? 'nhiều server có địa chỉ này' : 'chưa mở'; }
    if (s.kind === 'crowd') { s.name = s.id === 'net:called' ? `${n} địa chỉ khác` : s.id === 'net:others' ? `${n} máy khác` : `${n} máy`; s.sub = s.id === 'net:called' || s.id === 'net:others' ? 'chưa mở' : `mạng ${s.id.slice(4)}${s.id.includes(':', 4) ? '::' : '.x'}`; }
    if (s.kind === 'in') { s.name = 'Internet'; s.sub = `${n} địa chỉ đang vào`; }
    if (s.kind === 'out') { s.name = 'Internet'; s.sub = `gọi ra ${n} địa chỉ`; }
  }

  // ---- Doors and calls
  const calls: Call[] = [];
  for (const d of merged.values()) {
    const to = spots.get(d.to)!, m = to.m, listens = m?.snapshot.nodes.filter(n => n.kind === 'port' && n.id.startsWith('port:tcp:') && n.id.endsWith(`:${d.port}`) && n.id.split(':')[2] !== 'local') ?? [];
    const node = d.node && m?.snapshot.nodes.some(n => n.id === d.node) ? d.node : (listens.find(n => n.id.startsWith('port:tcp:public:')) ?? listens[0])?.id, id = `${d.to}|${node?.startsWith('port:') ? node : `${d.port}`}`;
    if (!to.doors.some(x => x.id === id)) to.doors.push({ id, port: d.port, node });
    // Both sides count the same connections, a little apart in time.
    const most = (k: keyof Half) => Math.max(d.out[k], d.in[k]);
    calls.push({ id: `${d.from}>${id}`, from: d.from, to: d.to, door: id, port: d.port, by: [...d.by].sort(), open: most('open'), past: most('past'), stuck: d.out.stuck, told: d.told.size > 1 ? 'both' : [...d.told][0] });
  }
  calls.sort((a, b) => b.stuck - a.stuck || b.open - a.open || b.past - a.past || a.id.localeCompare(b.id));

  // ---- Inside each machine only what lies on the way from a door to somebody who calls others
  for (const s of spots.values()) {
    s.doors.sort((a, b) => a.port - b.port);
    if (!s.m) continue;
    const snap = s.m.snapshot, node = new Map(snap.nodes.map(n => [n.id, n])), next = new Map<string, Map<string, number>>(), owner = new Map<string, string[]>();
    for (const e of snap.edges) if (e.kind === 'listens') put(owner, e.from, e.to);
    // A port between two programs of the same machine is left out: what counts is who calls whom.
    for (const e of snap.edges) if (e.kind === 'calls') for (const to of e.to.startsWith('port:') ? owner.get(e.to) ?? [] : [e.to]) if (to !== e.from) { const l = next.get(e.from) ?? new Map<string, number>(); next.set(e.from, l); l.set(to, (l.get(to) ?? 0) + e.count); }
    const behind = (d: Door) => (d.node?.startsWith('port:') ? owner.get(d.node) ?? [] : d.node ? [d.node] : []);
    const first = new Set(s.doors.flatMap(behind)), last = new Set(calls.filter(c => c.from === s.id).flatMap(c => c.by.map(b => b.slice(s.id.length + 1))));
    // Reachable from a door, with the number of steps; and those from which a caller can be reached
    const deep = new Map([...first].map(x => [x, 0])), todo = [...first];
    while (todo.length) { const x = todo.shift()!; for (const y of next.get(x)?.keys() ?? []) if (!deep.has(y)) { deep.set(y, deep.get(x)! + 1); todo.push(y); } }
    const leads = new Set(last), back = [...last];
    while (back.length) { const x = back.pop()!; for (const [y, l] of next) if (l.has(x) && !leads.has(y) && (deep.has(y))) { leads.add(y); back.push(y); } }
    const keep = [...new Set([...first, ...last, ...[...leads].filter(x => deep.has(x))])].filter(x => node.has(x));
    // In the order of their doors, so that the lines between do not cross.
    const rank = new Map<string, number>();
    s.doors.forEach((d, i) => behind(d).forEach(x => { if (!rank.has(x)) rank.set(x, i); }));
    s.apps = keep.map(x => ({ id: `${s.id}|${x}`, node: x, label: node.get(x)!.label, kind: node.get(x)!.kind, deep: deep.get(x) ?? 0 })).sort((a, b) => a.deep - b.deep || (rank.get(a.node) ?? 1e3) - (rank.get(b.node) ?? 1e3) || a.label.localeCompare(b.label));
    for (const d of s.doors) for (const x of behind(d)) if (node.has(x)) ties.push({ from: d.id, to: `${s.id}|${x}`, count: 0 });
    for (const x of keep) for (const [y, n] of next.get(x) ?? []) if (keep.includes(y)) ties.push({ from: `${s.id}|${x}`, to: `${s.id}|${y}`, count: n });
  }
  return { spots: [...spots.values()], calls, ties };
}

/** Everything one thing on the map needs, and everything that needs it, across all machines. */
export function reach(f: Fleet, id: string): { needs: Set<string>; users: Set<string> } {
  const all = (spot: string) => { const s = f.spots.find(x => x.id === spot)!; return [spot, ...s.doors.map(d => d.id), ...s.apps.map(a => a.id)]; };
  // When nobody knows which program calls, it may be any on that machine.
  const steps: [string, string][] = [...f.ties.map((t): [string, string] => [t.from, t.to]), ...f.calls.flatMap(c => (c.by.length ? c.by : all(c.from)).map((b): [string, string] => [b, c.door]))];
  const walk = (a: 0 | 1, b: 0 | 1) => {
    const next = new Map<string, string[]>(), seen = new Set<string>(), todo = f.spots.some(s => s.id === id) ? all(id) : [id], own = new Set(todo);
    for (const s of steps) next.set(s[a], [...(next.get(s[a]) ?? []), s[b]]);
    while (todo.length) for (const x of next.get(todo.pop()!) ?? []) if (!own.has(x) && !seen.has(x)) { seen.add(x); todo.push(x); }
    return seen;
  };
  return { needs: walk(0, 1), users: walk(1, 0) };
}

/** The same server reached in two ways, or once open and once in an old scan, is one machine. The one that is open counts, then the newest. */
export function distinct(list: Machine[]): Machine[] {
  const by = new Map<string, Machine>();
  for (const m of [...list].sort((a, b) => Number(!!a.past) - Number(!!b.past) || (b.past ?? 0) - (a.past ?? 0))) {
    const at = m.snapshot.host.nics.flatMap(n => n.addresses).filter(a => !nowhere(a)).sort(), k = at.length ? `${m.snapshot.host.hostname} ${at.join(' ')}` : m.key, have = by.get(k);
    if (have) have.at = [...new Set([...have.at, ...m.at])]; else by.set(k, { ...m });
  }
  return [...by.values()];
}

/** Left to right, callers first: the column of every spot, and those nobody talks to. */
export function columnsOf(f: Fleet): { cols: string[][]; idle: string[] } {
  const next = new Map<string, Set<string>>(), prev = new Map<string, Set<string>>(), link = (m: typeof next, a: string, b: string) => m.set(a, (m.get(a) ?? new Set()).add(b));
  for (const c of f.calls) if (c.from !== c.to) { link(next, c.from, c.to); link(prev, c.to, c.from); }
  const used = f.spots.filter(s => next.has(s.id) || prev.has(s.id)).map(s => s.id), name = new Map(f.spots.map(s => [s.id, `${s.m?.group ?? ''} ${s.name}`]));
  // Machines may call each other in a circle. The call that closes it does not count for the order.
  const state = new Map<string, 1 | 2>(), fwd = new Map<string, string[]>(), order: string[] = [];
  const visit = (id: string) => {
    state.set(id, 1);
    for (const x of [...(next.get(id) ?? [])].sort()) { if (state.get(x) === 1) continue; fwd.set(id, [...(fwd.get(id) ?? []), x]); if (!state.has(x)) visit(x); }
    state.set(id, 2); order.unshift(id);
  };
  for (const id of [...used].sort((a, b) => (prev.get(a)?.size ?? 0) - (prev.get(b)?.size ?? 0) || (next.get(b)?.size ?? 0) - (next.get(a)?.size ?? 0) || a.localeCompare(b))) if (!state.has(id)) visit(id);
  const col = new Map(used.map(id => [id, 0]));
  for (const id of order) for (const x of fwd.get(id) ?? []) col.set(x, Math.max(col.get(x)!, col.get(id)! + 1));
  // Who is called by nobody stands right before the first one it calls.
  for (const id of used) if (!prev.get(id)?.size) col.set(id, Math.max(0, Math.min(...(fwd.get(id) ?? []).map(x => col.get(x)!)) - 1));
  const last = Math.max(0, ...col.values());
  if (col.has('out')) col.set('out', Math.max(1, last));
  const cols: string[][] = Array.from({ length: last + 1 }, () => []);
  for (const id of [...used].sort((a, b) => name.get(a)!.localeCompare(name.get(b)!, 'vi', { numeric: true }))) cols[col.get(id)!].push(id);
  // Each stands near the middle of those it is tied to, so that few lines cross.
  const at = new Map<string, number>(), number = () => cols.forEach(c => c.forEach((id, i) => at.set(id, i - (c.length - 1) / 2)));
  number();
  for (let k = 0; k < 6; k++) {
    for (const c of k % 2 ? [...cols].reverse() : cols) {
      const pull = (id: string) => { const l = [...(k % 2 ? next : prev).get(id) ?? []].map(x => at.get(x)!); return l.length ? l.reduce((a, b) => a + b, 0) / l.length : at.get(id)!; }, want = new Map(c.map(id => [id, pull(id)]));
      c.sort((a, b) => want.get(a)! - want.get(b)!);
      c.forEach((id, i) => at.set(id, i - (c.length - 1) / 2));
    }
  }
  return { cols: cols.filter(c => c.length), idle: f.spots.filter(s => !used.includes(s.id) && s.kind === 'machine').map(s => s.id) };
}
