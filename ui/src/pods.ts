import type { Snapshot, XNode } from './types';

/** The containers of one pod share an address, and live and die together, so they are shown together. */
export type Pod = { id: string; ns: string; label: string; list: XNode[] };
export const inPod = (n: XNode) => n.kind === 'container' && !!n.detail.pod;
/** Is this what runs the cluster, or what the cluster is there for? */
export const inner = (ns: string) => /^(kube-|calico-|tigera-|cattle-|local-path-|metallb|cilium|istio-system$|openshift-)/.test(ns);
// The same rules as in the Rust core: the letters Kubernetes makes up endings from have no vowels.
const MADE = '[bcdfghjklmnpqrstvwxz2456789]', VERSION = `-(?:${MADE}{7,10}|\\d{8,})`, COPY = new RegExp(`^(.+?)(?:${VERSION})?-${MADE}{5}$`), PLACED = new RegExp(`^(?:${VERSION}-${MADE}{5})?$`);
/** "web-7dc654f49b-2xqnw" is one of the copies of "web". */
export function shortPod(pod: string, node = ''): string {
  if (node && pod.length > node.length + 1 && pod.endsWith(`-${node}`)) return pod.slice(0, -node.length - 1);
  return pod.replace(COPY, '$1');
}
/** Whether it is up to the scheduler on which node this pod runs. A DaemonSet runs on every node, and a pod made by a file on the node never leaves it. */
export const roams = (n: XNode) => inPod(n) && PLACED.test(n.detail.pod.slice(n.detail.app?.length ?? 0));
/** What a container is called wherever its pod runs: without the ending that tells the copies on one node apart. */
export const anyCopy = (n: XNode) => { const end = ` ${n.detail.pod?.split('-').pop()}`; return inPod(n) && n.label.endsWith(end) ? n.label.slice(0, -end.length) : n.label; };
const weight = (n: XNode) => n.members.reduce((a, m) => a + m.rss_kb, 0);

/** Every pod of this node, those of people first and those of the cluster itself last. */
export function pods(s: Snapshot): Pod[] {
  const by = new Map<string, XNode[]>(), copies = new Map<string, number>(), app = (n: XNode) => `${n.detail.namespace}/${n.detail.app}`;
  for (const n of s.nodes) if (inPod(n)) { const k = `${n.detail.namespace}/${n.detail.pod}`, l = by.get(k); if (l) l.push(n); else by.set(k, [n]); }
  for (const [n] of by.values()) copies.set(app(n), (copies.get(app(n)) ?? 0) + 1);
  return [...by].map(([id, list]) => {
    const d = list[0].detail, name = d.app || d.pod;
    // The one that the pod is named after stands first.
    list.sort((a, b) => Number(b.detail.container === name) - Number(a.detail.container === name) || weight(b) - weight(a) || a.id.localeCompare(b.id));
    return { id, ns: d.namespace ?? '', label: copies.get(app(list[0]))! > 1 ? `${name} ${d.pod.split(/[-#]/).pop()}` : name, list };
  }).sort((a, b) => Number(inner(a.ns)) - Number(inner(b.ns)) || a.id.localeCompare(b.id));
}
/** The same, one entry for each namespace. */
export function spaces(s: Snapshot): { ns: string; pods: Pod[] }[] {
  const out: { ns: string; pods: Pod[] }[] = [];
  for (const p of pods(s)) { const l = out.at(-1); if (l?.ns === p.ns) l.pods.push(p); else out.push({ ns: p.ns, pods: [p] }); }
  return out;
}

/**
 * What the pods of two nodes are called is chance. So each copy is called by its number among those of its kind, and the second "web" of one node
 * stands next to the second "web" of the other. No real name has a "#" in it. `real`: what it is called on either side.
 */
export function numbered(both: [Snapshot, Snapshot]): { list: [Snapshot, Snapshot]; real: [Map<string, string>, Map<string, string>] } {
  const real: [Map<string, string>, Map<string, string>] = [new Map(), new Map()];
  if (!both.some(s => s.nodes.some(inPod))) return { list: both, real };
  const kinds = both.map(s => {
    const m = new Map<string, Map<string, number>>();
    for (const n of s.nodes) if (inPod(n)) { const k = `${n.detail.namespace}/${n.detail.app}`, l = m.get(k) ?? new Map<string, number>(); m.set(k, l); l.set(n.detail.pod, Math.max(l.get(n.detail.pod) ?? 0, n.severity === 'crit' ? 2 : n.severity === 'warn' ? 1 : 0)); }
    // Healthy ones first, so that they stand next to each other.
    return new Map([...m].map(([k, l]) => [k, [...l].sort((x, y) => x[1] - y[1] || (x[0] < y[0] ? -1 : 1)).map(x => x[0])] as const));
  });
  const list = both.map((s, i) => {
    const to = new Map<string, string>();
    for (const n of s.nodes) if (inPod(n)) {
      const k = `${n.detail.namespace}/${n.detail.app}`, nr = kinds[i].get(k)!.indexOf(n.detail.pod) + 1, id = `ctr:${k}#${nr}/${n.id.split('/').slice(2).join('/')}`;
      to.set(n.id, id); real[i].set(id, n.id);
    }
    const call = (id: string) => to.get(id) ?? id;
    return {
      ...s, edges: s.edges.map(e => ({ ...e, from: call(e.from), to: call(e.to) })),
      nodes: s.nodes.map(n => {
        if (!inPod(n)) return n;
        const k = `${n.detail.namespace}/${n.detail.app}`, id = call(n.id), nr = /#(\d+)\//.exec(id)![1];
        return { ...n, id, label: kinds.some(m => (m.get(k)?.length ?? 0) > 1) ? `${anyCopy(n)} ${nr}` : anyCopy(n), detail: { ...n.detail, pod: `${n.detail.app}#${nr}`, ...(roams(n) && { anywhere: 'yes' }) } };
      }),
    };
  }) as [Snapshot, Snapshot];
  return { list, real };
}
/** "ctr:shop/web#1/log-tail" for people */
export const spoken = (id: string) => { const f = /^ctr:([^/]+)\/([^/#]+)#\d+\/(.*)$/.exec(id); return f ? `${f[1]}/${f[2]}${f[3] && f[3] !== f[2] ? `/${f[3]}` : ''}` : undefined; };
