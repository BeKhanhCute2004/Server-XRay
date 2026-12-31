import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { expect, test } from 'vitest';
import { topics } from '../src/topics';
import type { Session } from '../src/types';

const { snapshot: s, details } = JSON.parse(gunzipSync(readFileSync('../samples/session.json.gz')).toString()) as Session;
const find = (q: string) => topics(q, s, () => true), first = (q: string) => { const t = find(q)[0]; return t && [t.id, t.part].filter(Boolean).join(' '); };

test('a subject leads to the place that shows it, however it is called', () => {
  for (const [q, at] of Object.entries({
    ram: 'mem', RAM: 'mem', 'bộ nhớ': 'mem', 'bo nho': 'mem', cpu: 'cpu', cron: 'os jobs', firewall: 'net fw', 'tường lửa': 'net fw', 'tuong lua': 'net fw', iptables: 'net fw',
    user: 'os users', sudo: 'os sudo', sudoers: 'os sudoers', dns: 'net', hosts: 'net hosts', kernel: 'os kernel', sysctl: 'net sys', gateway: 'net routes', dmesg: 'os kernel', 'gói': 'os changed', apt: 'os changed', 'phần mềm': 'os changed', arp: 'net neigh', oom: 'mem oom', iostat: 'disk:vda io', top: 'cpu procs',
  })) expect(first(q), q).toBe(at);
});
test('investigations are found by what is wrong', () => {
  expect(find('chậm').map(t => t.id)).toContain('case:slow');
  expect(find('đầy').map(t => t.id)).toContain('case:full');
  expect(find('hack').map(t => t.id)).toEqual(['case:guest']);
});
test('names of things are left to the search by name', () => {
  for (const q of ['nginx', 'shop-api', '5432', '/etc', 'x', '', '  ']) expect(find(q), q).toEqual([]);
});
test('every subject leads to something the sample holds, or is left out', () => {
  const have = (id: string, part?: string) => { const d = details![id]; return !!d && (!part || d.parts.some(p => p.id === part)); };
  const all = 'ram cpu disk mạng os user cron firewall dns sudo log'.split(' ').flatMap(q => topics(q, s, have)).filter(t => !t.id.startsWith('case:'));
  expect(all.length).toBeGreaterThan(12);
  for (const t of all) expect(have(t.id, t.part), t.name).toBe(true);
});
