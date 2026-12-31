import { expect, test } from 'vitest';
import { meant } from '../src/names';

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
test('a saved visit only offers what was read then', () => {
  expect(meant('/etc', [], false, id => id === 'dir:/etc')).toEqual(['dir:/etc']);
  expect(meant('22', ['port:tcp:public:22'], false, () => false)).toEqual(['port:tcp:public:22']);
});
