import { expect, test } from 'vitest';
import { called, meant, parts } from '../src/names';
import { session, windows } from './sample';

const live = (t: string, hits: string[] = []) => meant(t, hits, true, () => false);

test('a number is a port before it is a process', () => {
  expect(live('22', ['port:tcp:public:2222', 'port:tcp:public:22', 'port:udp:local:22', 'svc:a22.service'])).toEqual(['port:tcp:public:22', 'port:udp:local:22', 'pid:22', 'port:tcp:public:2222', 'svc:a22.service']);
  expect(live(' 5432 ')).toEqual(['pid:5432']);
});
test('what is typed in full is opened as typed, once', () => {
  expect(live('/data', ['mnt:/data'])).toEqual(['file:/data', 'mnt:/data']);
  expect([live('/data/'), live('/')]).toEqual([['dir:/data'], ['dir:/']]);
  expect(live('10.0.0.5', ['peer:10.0.0.5', 'peer:10.0.0.50'])).toEqual(['peer:10.0.0.5', 'peer:10.0.0.50']);
  expect(live('nginx', ['svc:nginx.service'])).toEqual(['svc:nginx.service']);
});
test('the kind of thing may be said as well', () => {
  expect(['port 22', 'Cổng 22', 'cong 22', 'port:22'].map(t => called(t))).toEqual(Array(4).fill({ text: '22', kind: 'port' }));
  expect([called('pid 812'), called(' service  nginx '), called('dịch vụ sql server'), called('container shop-api')]).toEqual([{ text: '812', kind: 'process' }, { text: 'nginx', kind: 'service' }, { text: 'sql server', kind: 'service' }, { text: 'shop-api', kind: 'container' }]);
  // A word that only starts that way is a name like any other.
  expect(['port', 'portainer', 'container', 'services.msc', '/etc/service x', ''].map(t => called(t))).toEqual([{ text: 'port' }, { text: 'portainer' }, { text: 'container' }, { text: 'services.msc' }, { text: '/etc/service x' }, { text: '' }]);
});
test('drives and network cards go by their names', () => {
  const ids = (t: string, s = session.snapshot) => parts(t, s).map(x => x.id + (x.whole ? ' trọn' : ''));
  expect(ids('vda')).toEqual(['disk:vda trọn']); expect(ids('VD')).toEqual(['disk:vda', 'disk:vdb', 'disk:vdc']);
  expect(ids('eth1')).toEqual(['nic:eth1 trọn']); expect(ids('eth')).toEqual(['nic:eth0', 'nic:eth1']);
  expect(ids('o 0', windows.snapshot)).toEqual(['disk:disk0 trọn']); expect(ids('ethernet 3', windows.snapshot)).toEqual(['nic:Ethernet 3 trọn']);
  expect([ids('e'), ids(''), ids('nginx')]).toEqual([[], [], []]);
});
test('a saved visit only offers what was read then', () => {
  expect(meant('/etc', [], false, id => id === 'dir:/etc')).toEqual(['dir:/etc']);
  expect(meant('22', ['port:tcp:public:22'], false, () => false)).toEqual(['port:tcp:public:22']);
});
