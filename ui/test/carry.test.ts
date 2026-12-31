import { expect, test } from 'vitest';
import { other, reads } from '../src/carry';
import { folderOf } from '../src/names';
import { doorsOf } from '../src/Traffic';
import type { Detail, Snapshot } from '../src/types';

test('a name that is taken gets a number, and the next number when that is taken too', () => {
  expect(['a.txt', 'a (1).txt', 'a (9).txt', 'etc.tar.gz', 'etc (1).tar.gz', '.env', 'hosts', 'a.b.log', 'nhật ký (cũ).txt'].map(other))
    .toEqual(['a (1).txt', 'a (2).txt', 'a (10).txt', 'etc (1).tar.gz', 'etc (2).tar.gz', '.env (1)', 'hosts (1)', 'a.b (1).log', 'nhật ký (cũ) (1).txt']);
});

test('what opens a port depends on what usually answers there', () => {
  expect([80, 8080, 3000, 443, 8443, 6443, 5432, 22].map(reads)).toEqual(['http', 'http', 'http', 'https', 'https', 'https', null, null]);
});

test('the ports to be had: the one on screen, or those this server calls', () => {
  const s = { talks: [{ ip: '10.0.0.5', port: 5432, out: true }, { ip: '10.0.0.5', port: 5432, out: true }, { ip: '10.0.0.5', port: 6379, out: true }, { ip: '10.0.0.5', port: 22, out: false }, { ip: '10.0.0.5', port: 99, out: true, stuck: 2 }] } as Snapshot;
  expect(doorsOf('port:tcp:public:443', s)).toEqual([{ host: '127.0.0.1', port: 443 }]);
  expect(doorsOf('port:tcp:local:5432', s)).toEqual([{ host: '127.0.0.1', port: 5432 }]);
  expect(doorsOf('port:tcp:fe80::1:22', s)).toEqual([{ host: 'fe80::1', port: 22 }]);
  expect(doorsOf('port:udp:public:53', s)).toEqual([]);
  expect(doorsOf('peer:10.0.0.5', s)).toEqual([{ host: '10.0.0.5', port: 5432 }, { host: '10.0.0.5', port: 6379 }]);
  expect(doorsOf('peer:10.0.0.6', {} as Snapshot)).toEqual([]);
});

test('files go into the folder on screen, or the one the file on screen lies in', () => {
  const d = (id: string, more = {}) => ({ id, found: true, parts: [], ...more }) as unknown as Detail;
  expect([d('dir:/srv/app'), d('file:/etc/hosts'), d('mnt:/data'), d('svc:nginx'), d('dir:/gone', { found: false }), d('dir:/')].map(x => folderOf(x, false))).toEqual(['/srv/app', '/etc', '/data', null, null, '/']);
  expect([d('dir:C:/inetpub'), d('file:C:/a.txt'), d('mnt:D:'), d('dir:/')].map(x => folderOf(x, true))).toEqual(['C:/inetpub', 'C:/', 'D:/', null]);
});
