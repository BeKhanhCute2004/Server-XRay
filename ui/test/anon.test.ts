import { expect, test } from 'vitest';
import { masker } from '../src/anon';
import { isSnapshot } from '../src/source';
import type { Snapshot } from '../src/types';
import { build } from '../src/world';
import { session } from './sample';

const s = session.snapshot, anonymise = (x: Snapshot, names = false) => masker(x, names).snapshot;
const node = (id: string, kind: Snapshot['nodes'][0]['kind'], label: string, detail: Record<string, string> = {}) => ({ id, kind, label, severity: 'ok' as const, detail, load: null, members: [] });
const secret: Snapshot = {
  ...s,
  host: { ...s.host, hostname: 'vnpay-db01', addresses: ['10.20.30.4', 'fd12:3456::9', '113.160.1.2'], nics: [{ name: 'eth0', addresses: ['10.20.30.4'], rx_bps: 0, tx_bps: 0 }] },
  nodes: [
    node('peer:10.20.30.77', 'peer', '10.20.30.77'), node('peer:8.8.4.4', 'peer', '8.8.4.4'),
    node('port:tcp:fd12:3456::9:443', 'port', '443/tcp', { address: 'fd12:3456::9' }), node('port:tcp:public:22', 'port', '22/tcp', { address: 'mọi địa chỉ' }),
    node('svc:thanh-toan.service', 'service', 'thanh-toan', { user: 'khoa', command: '/home/khoa/run --host=db.vnpay.vn --mail khoa@vnpay.vn --peer 10.20.30.77' }),
    node('svc:nginx.service', 'service', 'nginx', { user: 'www-data', command: 'nginx: master process' }),
    node('mnt:/mnt/kho', 'mount', '/mnt/kho', { device: 'minhtu@nas-ketoan:/kho', server: 'nas-ketoan, 10.20.30.8', filesystem: 'fuse.sshfs' }),
  ],
  edges: [{ from: 'peer:10.20.30.77', to: 'port:tcp:public:22', kind: 'connects', count: 2 }, { from: 'port:tcp:public:22', to: 'svc:thanh-toan.service', kind: 'listens', count: 0 }],
  health: { score: 90, not_assessed: [], findings: [{ severity: 'warn', penalty: 5, title: 'vnpay-db01 gọi 10.20.30.77', node: 'svc:thanh-toan.service' }] },
  marks: { files: { '/etc/shadow': { mtime: 1, size: 2, mode: '640', owner: 'root', sum: 3 } }, users: { khoa: '1000 /bin/bash' }, groups: { sudo: ['khoa'] } },
};

test('nothing that names a company, a person or a network is left', () => {
  const a = anonymise(secret, true), t = JSON.stringify(a);
  for (const x of ['vnpay', 'khoa', '10.20.30', '113.160', 'fd12', '8.8.4.4', 'thanh-toan', 'minhtu', 'ketoan', '/etc/shadow', '"sum"']) expect(t).not.toContain(x);
  expect(isSnapshot(a)).toBe(true);
});
test('well known names stay, own ones only when asked', () => {
  const t = JSON.stringify(anonymise(secret));
  expect(t).toContain('nginx');
  expect(t).toContain('thanh-toan');
  expect(t).toContain('www-data');
});
test('relations survive: one thing has one name everywhere', () => {
  const a = anonymise(secret, true), ids = new Set(a.nodes.map(n => n.id));
  expect(ids.size).toBe(secret.nodes.length);
  for (const e of a.edges) { expect(ids.has(e.from)).toBe(true); expect(ids.has(e.to)).toBe(true); }
  expect(ids.has(a.health.findings[0].node!)).toBe(true);
  // Two machines of one network are still neighbours.
  const peer = a.nodes.find(n => n.kind === 'peer')!.label, own = a.host.addresses[0];
  expect(peer.replace(/\.\d+$/, '')).toBe(own.replace(/\.\d+$/, ''));
  expect(peer).not.toBe(own);
  expect(a.nodes.find(n => n.label.startsWith('service-'))!.detail.command).toContain(`--peer ${peer}`);
});
test('the whole sample can be hidden and still be drawn', () => {
  const a = anonymise(s, true), t = JSON.stringify(a);
  expect(t).not.toContain(s.host.hostname);
  for (const i of s.host.addresses.filter(i => !i.includes(':'))) expect(t).not.toContain(`"${i}"`);
  expect(a.nodes).toHaveLength(s.nodes.length);
  // Other names have other lengths, so sizes may change a little, but every item is still there.
  const things = (x: Snapshot) => new Set(build(x).boxes.map(b => b.id)).size;
  expect(things(a)).toBe(things(s));
  expect(t).toContain('getty@tty1.service');
});
