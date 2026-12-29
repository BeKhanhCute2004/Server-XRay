import { expect, test } from 'vitest';
import { ago, bytes, gb, moment, setZone, span, value } from '../src/format';
import { inside, nameOf, needle, placeOf, split } from '../src/names';
import { isSnapshot } from '../src/source';
import { session } from './sample';

test('numbers read the way people say them', () => {
  expect([gb(512 * 1024), gb(3 * 1048576), bytes(0), bytes(1536), bytes(5e9)]).toEqual(['512 MB', '3.0 GB', '0 B', '1.5 KB', '4.7 GB']);
  expect([span(5), span(125), span(7300), span(200000), ago(100, 400)]).toEqual(['5 giây', '2 phút', '2 giờ', '2 ngày', '5 phút trước']);
  expect(ago(1000, 10)).toBe('ở tương lai');
});
test('moments are shown in the time zone of the server', () => {
  setZone('+0700');
  expect(moment(0)).toBe('01/01/1970 07:00:00');
  setZone('-0330');
  expect(moment(0)).toBe('31/12/1969 20:30:00');
  setZone('');
});
test('sizes sort by what they mean', () => {
  expect([value('353 MB trên 1 GB'), value('1.5 GB'), value('12%'), value('nginx'), value('10.0.0.1')]).toEqual([353 * 1024 ** 2, 1.5 * 1024 ** 3, 12, null, null]);
});
test('ids and names', () => {
  const s = session.snapshot;
  expect(split('grep:/etc\nssl')).toEqual(['grep', '/etc\nssl']);
  expect(needle('/etc/a b\nssl on')).toEqual(['/etc/a b', 'ssl on']);
  expect([nameOf('svc:nginx.service', s), nameOf('port:tcp:public:80', s), nameOf('dir:/etc', s), nameOf('cpu', s)]).toEqual(['nginx', 'Port 80', '/etc', 'CPU']);
  const box = s.nodes.find(n => n.kind === 'container' && n.members.length)!;
  expect(inside(`/proc/${box.members[0].pid}/root/etc/hosts`, s)).toMatchObject({ box: { id: box.id }, path: '/etc/hosts' });
  expect(inside('/proc/1/status', s)).toBeNull();
  for (const n of s.nodes) expect(nameOf(placeOf(n.id, s), s)).not.toBe('');
});
test('files that are not a scan are refused', () => {
  expect(isSnapshot(session.snapshot)).toBe(true);
  for (const x of [null, 1, {}, { schema: 2 }, { ...session.snapshot, nodes: [{ id: 1 }] }, { ...session.snapshot, host: {} }]) expect(!!isSnapshot(x)).toBe(false);
});
