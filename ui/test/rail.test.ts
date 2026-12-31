import { expect, test } from 'vitest';
import type { Hello } from '../src/api';
import { CONFIG, FILES, LOOSE, SAVED, grouped, items, own } from '../src/Rail';
import type { Profile } from '../src/types';

const saved = (id: number, name: string, group = '', x: Partial<Profile> = {}): Profile => ({ id, name, host: `10.0.0.${id}`, user: 'ops', port: null, key: null, jump: null, sudo: false, production: false, group, note: '', used: 0, ...x });
const hello = (profiles: Profile[], hosts: Hello['hosts'] = []): Hello => ({ version: '', user: '', profiles, hosts, sessions: [], store: null, store_trouble: null });
const open = (id: string, x = {}) => ({ key: `s:${id}`, id, name: id.slice(2), sub: '', file: false, crit: 0, warn: 0, production: false, operate: false, terms: 0, ...x });

test('a server stands in the list once, whether saved, named in ssh config or just opened', () => {
  const h = hello([saved(1, 'web-01', 'Công ty A'), saved(2, 'kho', '', { host: 'kho' })], [{ name: 'kho', host: '10.0.0.9', user: 'root', port: 22 }, { name: 'lab', host: '10.0.0.8', user: 'root', port: 2222 }]);
  const all = items(h, [open('p:1', { crit: 2, warn: 1 }), open('t:root@1.2.3.4'), open('file:a.json', { file: true, key: 'f:3' })], [{ key: 'w:1', id: 'h:lab', name: 'lab', bad: false }, { key: 'w:2', id: 't:sai', name: 'sai', bad: true }]);
  expect(all.map(x => [x.name, x.group, x.state, x.key])).toEqual([
    ['web-01', 'Công ty A', 'open', 's:p:1'], ['kho', SAVED, 'shut', undefined], ['lab', CONFIG, 'wait', 'w:1'],
    ['root@1.2.3.4', LOOSE, 'open', 's:t:root@1.2.3.4'], ['file:a.json'.slice(2), FILES, 'open', 'f:3'], ['sai', LOOSE, 'bad', 'w:2'],
  ]);
  expect(all[0]).toMatchObject({ crit: 2, warn: 1, sub: 'ops@10.0.0.1', profile: 1 });
  expect(all.find(x => x.name === 'lab')?.sub).toBe('root@10.0.0.8:2222');
});
test('the list keeps one order: unsaved first, then own groups by name, then what comes from elsewhere', () => {
  const h = hello([saved(1, 'web-10', 'B'), saved(2, 'web-2', 'B'), saved(3, 'x', 'A'), saved(4, 'lẻ')], [{ name: 'lab', host: '1.1.1.1', user: 'a', port: 22 }]);
  const g = grouped(items(h, [open('t:mới')], []));
  expect(g.map(x => x.name)).toEqual([LOOSE, SAVED, 'A', 'B', CONFIG]);
  expect(g[3].list.map(x => x.name)).toEqual(['web-2', 'web-10']);
  expect([SAVED, LOOSE, 'Công ty A'].map(own)).toEqual([true, true, false]);
});
