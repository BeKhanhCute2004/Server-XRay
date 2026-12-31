import { describe, expect, it } from 'vitest';
import { fleet } from '../src/fleet';
import { count, differs, fits, groups, known, selves } from '../src/pair';
import { buildPlace } from '../src/place';
import { plan } from '../src/plan';
import { anyCopy, inPod, numbered, pods, roams, shortPod, spaces, spoken } from '../src/pods';
import { marksOf, twin } from '../src/twin';
import type { Snapshot } from '../src/types';
import { build } from '../src/world';
import { cluster, session } from './sample';

const { node, work, details } = cluster, by = (s: Snapshot, app: string) => s.nodes.filter(n => n.detail.app === app);

describe('pods have names that say what they do', () => {
  it('finds the name without its made-up ending', () => {
    const say = (l: [string, string?][]) => l.map(([p, n]) => shortPod(p, n));
    expect(say([['web-7dc654f49b-2xqnw'], ['backup-29978672-p5pfs'], ['kube-proxy-qwdkb'], ['cache-0'], ['etcd-node-a', 'node-a'], ['node-agent-green']])).toEqual(['web', 'backup', 'kube-proxy', 'cache-0', 'etcd', 'node-agent-green']);
  });
  it('shows every pod once, those of the cluster itself last', () => {
    const all = pods(node);
    expect(all.flatMap(p => p.list)).toHaveLength(node.nodes.filter(inPod).length);
    expect(spaces(node).map(x => x.ns)).toEqual(['shop', 'kube-system', 'local-path-storage']);
    const web = all.find(p => p.label === 'web')!;
    expect(web.list.map(n => n.label)).toEqual(['web', 'web/log-tail']);
    expect(all.filter(p => p.label.startsWith('coredns ')).length).toBe(2);
  });
  it('knows which of them the scheduler could have put elsewhere', () => {
    expect(['web', 'coredns', 'kube-proxy', 'etcd', 'pay'].map(a => roams(by(node, a)[0]))).toEqual([true, true, false, false, true]);
    expect(by(work, 'web').map(anyCopy).sort()).toEqual(['web', 'web', 'web/log-tail', 'web/log-tail']);
  });
});

describe('a node is drawn with its pods', () => {
  it('gives every pod a place in the scene and in the drawing', () => {
    for (const s of [node, work]) {
      const w = build(s), p = plan(s), deck = w.decals.map(d => d.text).find(t => /^Kubernetes/.test(t));
      expect(deck).toBe(`Kubernetes ${pods(s).length} pod`);
      expect(w.at.has('kube')).toBe(true);
      for (const n of s.nodes.filter(inPod)) { expect(w.at.has(n.id), n.id).toBe(true); expect(p.cells.filter(c => c.id === n.id), n.id).toHaveLength(1); }
      expect(p.words.map(x => x.text).filter(t => t.startsWith('namespace '))).toEqual(spaces(s).map(x => expect.stringContaining(`namespace ${x.ns}`)));
    }
  });
  it('shows the whole cluster, sick pods with a pin of their own', () => {
    const w = buildPlace(details.kube, {}, node)!, pins = w.pins.map(p => `${p.text}: ${p.sub}`);
    expect(pins.filter(p => p.startsWith('api: '))).toEqual(['api: chương trình dừng vì lỗi']);
    expect(w.pins.filter(p => p.tone === 'crit').map(p => p.text).sort()).toEqual(['api', 'pay', 'report']);
    expect(w.decals.map(d => d.text)).toEqual(expect.arrayContaining(['xk-node', 'xk-work', 'Cụm có 2 node', 'Chưa node nào nhận']));
    for (const b of w.boxes) expect([b.x, b.y, b.z, b.w, b.h, b.d].every(Number.isFinite)).toBe(true);
  });
  it('puts the pods behind a port and behind a Service beside it', () => {
    for (const id of ['port:tcp:public:30080', 'peer:10.102.36.87']) {
      const d = details[id], w = buildPlace(d, {}, node)!, rows = d.parts.find(p => p.id === 'behind')!.table!.rows;
      expect(rows.length).toBeGreaterThan(0);
      for (const r of rows) expect(w.at.has(r.link!), `${id} ${r.link}`).toBe(true);
    }
  });
});

describe('a call to a Service ends at a pod', () => {
  const m = (key: string, snapshot: Snapshot) => ({ key, name: key, group: '', at: [], snapshot });
  it('on another node, when that one was scanned too', () => {
    const f = fleet([m('node', node), m('work', work)]), call = f.calls.find(c => c.port === 6379 && c.by.some(b => b.includes('/web')))!;
    expect([call.from, call.to]).toEqual(['m:node', 'm:work']);
    expect(f.spots.some(s => s.id.startsWith('svc:'))).toBe(false);
  });
  it('and nowhere anybody knows, when it was not', () => {
    const f = fleet([m('node', node)]), call = f.calls.find(c => c.port === 6379 && c.by.some(b => b.includes('/web')))!, spot = f.spots.find(s => s.id === call.to)!;
    expect([spot.kind, spot.name]).toEqual(['service', 'shop/cache']);
  });
});

describe('two nodes side by side', () => {
  it('gives the same name to what is a copy of the same pod', () => {
    const { list: [a, b], real } = numbered([node, work]), ids = (s: Snapshot) => s.nodes.filter(inPod).map(n => n.id);
    expect(ids(a)).toContain('ctr:kube-system/kube-proxy#1/kube-proxy');
    expect(ids(b)).toContain('ctr:kube-system/kube-proxy#1/kube-proxy');
    expect(real[1].get('ctr:kube-system/kube-proxy#1/kube-proxy')).toBe(by(work, 'kube-proxy')[0].id);
    expect(ids(b).filter(i => i.startsWith('ctr:shop/web#'))).toHaveLength(4);
    // Every line between two things still has both its ends, also under the new names.
    const known = new Set(b.nodes.map(n => n.id));
    for (const e of b.edges) expect(known.has(e.from) && known.has(e.to), `${e.from} ${e.to}`).toBe(true);
    expect(numbered([session.snapshot, session.snapshot]).list[0]).toBe(session.snapshot);
    expect(spoken('ctr:shop/web#1/log-tail')).toBe('shop/web/log-tail');
    expect(spoken('ctr:shop/web#1/web')).toBe('shop/web');
  });
  it('does not call a pod different because of its name', () => {
    const marks = marksOf(node, work), names = marks.map(m => m.label);
    expect(names).not.toContain('kube-proxy'); expect(names).not.toContain('kindnet');
    expect(marks.find(m => m.label === 'etcd')?.on).toBe('a');
    expect(marks.find(m => m.label === 'web 2')?.on).toBe('b');
    // What the scheduler put somewhere by chance comes after what was set up differently.
    expect(names.indexOf('web 2')).toBeGreaterThan(names.indexOf('etcd'));
    expect(marksOf(node, node)).toEqual([]);
    const t = twin(node, work), at = (w: typeof t.a) => [...w.at].filter(([id]) => id.startsWith('ctr:')).map(([id, p]) => `${id} ${p.map(v => v.toFixed(2))}`).sort();
    expect(at(t.a)).toEqual(at(t.b));
  });
  it('knows from two scans which pods should have been on both', () => {
    const [g] = groups(known('kube', node), known('kube', work)), how = (k: string) => g.lines.filter(l => l.key === k).map(l => l.how);
    expect([how('kube-system/kube-proxy'), how('kube-system/etcd'), how('shop/web'), how('kube-system/coredns')]).toEqual([['same'], ['a'], ['same', 'calm'], ['calm', 'calm']]);
    expect(count(groups(known('kube', node), known('kube', node)))).toBe(0);
    expect(known('ctrs', node)!.parts[0].table!.rows).toEqual([]);
    expect([fits('kube', [node, null]), fits('kube', [session.snapshot, null]), fits('os', [null, null])]).toEqual([true, false, true]);
  });
  it('takes no notice of a machine that only names itself', () => {
    const table = (v: string) => ({ ...known('kube', node)!, parts: [{ id: 'x', title: 'X', status: 'ok', command: '', table: { columns: ['Mục', 'Giá trị'], rows: [{ cells: ['--hostname-override', v] }, { cells: ['listen', '0.0.0.0'] }] } }] });
    const how = (a: string, b: string, me = selves(node, work)) => groups(table(a), table(b), me)[0].lines[0].how;
    expect(how('xk-node', 'xk-work')).toBe('calm');
    expect(how('https://10.77.0.60:6443', 'https://10.77.0.61:6443')).toBe('calm');
    expect(how('xk-node2', 'xk-work2')).toBe('diff');
    expect(how('xk-work', 'xk-work')).toBe('same');
    expect(how('xk-node a', 'xk-work b')).toBe('diff');
    expect(groups(table('xk-node'), table('xk-work'))[0].lines.filter(differs)).toHaveLength(1);
  });
});
