import { describe, expect, it } from 'vitest';
import { type Machine, columnsOf, distinct, fleet, reach } from '../src/fleet';
import type { Snapshot, Talk, XEdge, XNode } from '../src/types';

const node = (id: string, kind: XNode['kind'], label: string, detail: Record<string, string> = {}): XNode => ({ id, kind, label, severity: 'ok', detail, load: null, members: [] });
/** `ports`: "443 svc:haproxy" is a port and who opened it. `calls`: "svc:haproxy ctr:api" */
export function machine(name: string, ip: string, x: { ports?: string[]; boxes?: Record<string, string>; apps?: string[]; calls?: string[]; talks?: Talk[]; visitor?: string } = {}): Machine {
  const ports = (x.ports ?? []).map(p => p.split(' ')), apps = new Set([...ports.map(p => p[1]), ...(x.apps ?? [])]);
  const nodes = [...ports.map(([p]) => node(`port:tcp:public:${p}`, 'port', `${p}/tcp`)), ...[...apps].map(a => node(a, a.startsWith('ctr:') ? 'container' : 'service', a.slice(4), x.boxes?.[a] ? { ip: x.boxes[a] } : {}))];
  const edges: XEdge[] = [...ports.map(([p, a]) => ({ from: `port:tcp:public:${p}`, to: a, kind: 'listens', count: 0 })), ...(x.calls ?? []).map(c => ({ from: c.split(' ')[0], to: c.split(' ')[1], kind: 'calls', count: 2 }))];
  const host = { hostname: name, nics: [{ name: 'eth0', addresses: [ip, 'fe80::1'], rx_bps: 0, tx_bps: 0 }], addresses: [ip, '172.17.0.1'], visitor: x.visitor ?? '' };
  return { key: name, name, group: '', at: [], snapshot: { schema: 3, taken_at: 1, host, groups: {}, nodes, edges, talks: x.talks ?? [], health: { score: 100, findings: [], not_assessed: [] } } as unknown as Snapshot };
}
const out = (ip: string, port: number, who: string, x: Partial<Talk> = { open: 1 }): Talk => ({ ip, port, out: true, who, ...x }), from = (ip: string, port: number, open = 1): Talk => ({ ip, port, out: false, who: `port:tcp:public:${port}`, open });

const shop = () => [
  machine('lb', '10.0.0.2', { ports: ['443 svc:haproxy', '22 svc:ssh.service'], visitor: '10.9.9.77', talks: [out('10.0.0.11', 8080, 'svc:haproxy', { open: 4 }), out('10.0.0.12', 8080, 'svc:haproxy', { open: 5 }), from('10.9.9.77', 22), ...[1, 2, 3, 4].map(i => from(`10.9.9.${i}`, 443)), from('203.0.113.7', 443, 9), from('203.0.113.8', 443)] }),
  machine('web-1', '10.0.0.11', { ports: ['8080 ctr:web'], boxes: { 'ctr:web': '172.17.0.2' }, apps: ['ctr:api', 'svc:cron'], calls: ['ctr:web ctr:api'], talks: [from('10.0.0.2', 8080, 6), out('10.0.0.20', 5432, 'ctr:api', { open: 3 }), out('10.0.0.30', 6379, 'ctr:api', { stuck: 2 }), out('198.51.100.4', 443, 'ctr:api')] }),
  machine('web-2', '10.0.0.12', { ports: ['8080 ctr:web'], boxes: { 'ctr:web': '172.17.0.2' }, apps: ['ctr:api'], calls: ['ctr:web ctr:api'], talks: [from('10.0.0.2', 8080, 5), out('10.0.0.20', 5432, 'ctr:api', { past: 7 })] }),
  machine('db', '10.0.0.20', { ports: ['5432 svc:postgresql'], talks: [from('10.0.0.11', 5432, 3), from('10.0.0.90', 5432)] }),
  machine('spare', '10.0.0.40'),
];
const say = (f: ReturnType<typeof fleet>) => f.calls.map(c => `${c.from} > ${c.door} ${c.open}/${c.past}/${c.stuck} ${c.told}${c.by.length ? ` by ${c.by.join(',')}` : ''}`).sort();

describe('several scans make one map', () => {
  it('knows who is behind an address, and says each call once', () => {
    expect(say(fleet(shop()))).toEqual([
      'in > m:lb|port:tcp:public:443 10/0/0 to',
      'ip:10.0.0.90 > m:db|port:tcp:public:5432 1/0/0 to',
      'm:lb > m:web-1|port:tcp:public:8080 6/0/0 both by m:lb|svc:haproxy',
      'm:lb > m:web-2|port:tcp:public:8080 5/0/0 both by m:lb|svc:haproxy',
      'm:web-1 > ip:10.0.0.30|6379 0/0/2 from by m:web-1|ctr:api',
      'm:web-1 > m:db|port:tcp:public:5432 3/0/0 both by m:web-1|ctr:api',
      'm:web-1 > out|443 1/0/0 from by m:web-1|ctr:api',
      'm:web-2 > m:db|port:tcp:public:5432 0/7/0 from by m:web-2|ctr:api',
      'net:10.9.9 > m:lb|port:tcp:public:443 4/0/0 to',
    ]);
  });
  it('shows inside a machine only what is on the way', () => {
    const f = fleet(shop()), web = f.spots.find(s => s.id === 'm:web-1')!;
    expect(web.apps.map(a => `${a.deep} ${a.label}`)).toEqual(['0 web', '1 api']);
    expect(f.ties.filter(t => t.from.startsWith('m:web-1')).map(t => `${t.from} > ${t.to}`)).toEqual(['m:web-1|port:tcp:public:8080 > m:web-1|ctr:web', 'm:web-1|ctr:web > m:web-1|ctr:api']);
    // The way in of this app itself is not on the map.
    expect(f.spots.find(s => s.id === 'm:lb')!.doors.map(d => d.port)).toEqual([443]);
  });
  it('follows what depends on what across machines', () => {
    const f = fleet(shop()), r = reach(f, 'm:db|port:tcp:public:5432');
    expect([...r.users].sort()).toEqual(['in', 'ip:10.0.0.90', 'm:lb|port:tcp:public:443', 'm:lb|svc:haproxy', 'm:web-1|ctr:api', 'm:web-1|ctr:web', 'm:web-1|port:tcp:public:8080', 'm:web-2|ctr:api', 'm:web-2|ctr:web', 'm:web-2|port:tcp:public:8080', 'net:10.9.9']);
    expect([...r.needs]).toEqual(['m:db|svc:postgresql']);
    expect([...reach(f, 'm:db').users]).toContain('m:lb|svc:haproxy');
    expect([...reach(f, 'm:lb').needs]).toEqual(expect.arrayContaining(['m:db|svc:postgresql', 'ip:10.0.0.30|6379']));
  });
  it('stands them from caller to called', () => {
    const { cols, idle } = columnsOf(fleet(shop())), at = (id: string) => cols.findIndex(c => c.includes(id));
    expect(idle).toEqual(['m:spare']);
    expect(at('in')).toBe(0);
    expect([at('m:lb'), at('m:web-1'), at('m:web-2'), at('m:db')]).toEqual([1, 2, 2, 3]);
    // Who is called by nobody stands right before the one it calls.
    expect(at('ip:10.0.0.90')).toBe(2);
  });
  it('does not lose its way in a circle', () => {
    const a = machine('a', '10.0.0.1', { ports: ['80 svc:x'], talks: [out('10.0.0.2', 80, 'svc:x')] }), b = machine('b', '10.0.0.2', { ports: ['80 svc:x'], talks: [out('10.0.0.1', 80, 'svc:x')] }), f = fleet([a, b]);
    expect(columnsOf(f).cols.flat().sort()).toEqual(['m:a', 'm:b']);
    expect(reach(f, 'm:a').users.size).toBeGreaterThan(0);
  });
  it('never takes one machine for another that has the same address', () => {
    // Two places that both use 192.168.1.10. Only one of them saw the call.
    const here = machine('here', '192.168.1.10', { ports: ['80 svc:x'], talks: [from('192.168.1.5', 80)] }), there = machine('there', '192.168.1.10', { ports: ['80 svc:x'] }), me = machine('me', '192.168.1.5', { apps: ['svc:y'], talks: [out('192.168.1.10', 80, 'svc:y')] });
    expect(say(fleet([here, there, me]))).toEqual(['m:me > m:here|port:tcp:public:80 1/0/0 both by m:me|svc:y']);
    here.snapshot.talks = [];
    expect(say(fleet([here, there, me]))).toEqual(['m:me > ip:192.168.1.10|80 1/0/0 from by m:me|svc:y']);
  });
  it('takes one server for one machine, however it was reached', () => {
    const now = { ...machine('db', '10.0.0.20'), key: 's:1', at: ['203.0.113.5'] }, then = { ...machine('db', '10.0.0.20'), key: 't:db', past: 50, at: ['10.0.0.20'] }, twin = machine('db', '10.0.0.21');
    expect(distinct([then, now, twin]).map(m => `${m.key} ${m.at}`)).toEqual(['s:1 203.0.113.5,10.0.0.20', 'db ']);
  });
  it('reads scans of version 1, which had no list of talks', () => {
    const m = machine('old', '10.0.0.1', { apps: ['svc:app'] });
    m.snapshot.nodes.push(node('peer:10.0.0.20', 'peer', '10.0.0.20', { remote_port: '5432' }));
    m.snapshot.edges.push({ from: 'svc:app', to: 'peer:10.0.0.20', kind: 'connects', count: 3 });
    expect(say(fleet([m, machine('db', '10.0.0.20', { ports: ['5432 svc:pg'] })]))).toEqual(['m:old > m:db|port:tcp:public:5432 3/0/0 from by m:old|svc:app']);
  });
});
