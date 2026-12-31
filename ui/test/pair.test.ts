import { expect, test } from 'vitest';
import { type Group, KITS, type Line, TOPICS, clocks, closer, copies, count, deeper, groups, known, middle, newer, pairs, portsOf, report, texts } from '../src/pair';
import type { Detail, Part, Row, Snapshot } from '../src/types';
import { session } from './sample';

const s = session.snapshot;
const r = (cells: string, x: Partial<Row> = {}): Row => ({ cells: cells.split('|'), ...x });
const table = (id: string, rows: Row[], x: Partial<Part> = {}): Part => ({ id, title: id, status: 'ok', command: '', table: { columns: ['Cái gì', 'Giá trị', 'Thêm'], rows }, ...x });
const answer = (id: string, parts: Part[]): Detail => ({ id, kind: id.split(':')[0], title: id, taken_at: 1, took_ms: 1, found: true, facts: [], notes: [], parts });
const say = (l: Line) => `${l.how} ${l.key}${l.cols.length ? ` @${l.cols}` : ''}${l.inner ? ` +${l.inner}` : ''}`;
const of = (a: Row[], b: Row[]) => pairs({ columns: [], rows: a }, { columns: [], rows: b }).map(say);

test('rows meet by their first cell, wherever they stand', () => {
  expect(of([r('bash|5.1'), r('curl|8'), r('nginx|1.24|x')], [r('apt|2'), r('bash|5.2'), r('curl|8'), r('htop|3'), r('nginx|1.24|y')])).toEqual(['b apt', 'diff bash @1', 'same curl', 'b htop', 'diff nginx @2']);
  // Another order alone is no difference.
  expect(of([r('b|1'), r('a|1')], [r('a|1'), r('b|1')])).toEqual(['same b', 'same a']);
  // A cell that only one of them has is one.
  expect(of([r('a|1')], [r('a|1|2')])).toEqual(['diff a @2']);
  expect(of([], [])).toEqual([]);
});

test('the same name several times: what is alike belongs together first', () => {
  const l = of([r('tick|* 1'), r('tick|* 2'), r('tick|* 3')], [r('tick|* 2'), r('tick|* 9'), r('tick|* 3'), r('tick|* 4')]);
  expect(l.sort()).toEqual(['b tick', 'diff tick @1', 'same tick', 'same tick'].sort());
});

test('what differs by nature, moves by itself or is a secret is set apart', () => {
  expect(of([r('Tên máy|a', { tag: 'own' }), r('Lần cuối|1', { tag: 'live' }), r('key|***', { tag: 'secret' })], [r('Tên máy|b', { tag: 'own' }), r('Lần cuối|2', { tag: 'live' }), r('key|***', { tag: 'secret' })])).toEqual(['calm Tên máy @1', 'calm Lần cuối @1', 'veiled key']);
  // One of a hundred units that only wait for others: not worth a word where the release has none, but it is where one of them runs it.
  expect(of([r('x.service|khi có unit khác cần|không chạy', { tag: 'idle' }), r('y.service|khi có unit khác cần|không chạy', { tag: 'idle' })], [r('y.service|khi có unit khác cần|đang chạy')])).toEqual(['calm x.service', 'diff y.service @2']);
});

test('lines of text stand opposite what they became', () => {
  const l = texts('user www\nworkers 2\nkeep\ngone\nend', 'user www\nworkers 8\nkeep\nend\nnew');
  expect(l.map(t => [t.how, t.na, t.nb].join())).toEqual(['same,1,1', 'diff,2,2', 'same,3,3', 'a,4,', 'same,5,4', 'b,,5']);
  expect(texts('', '')).toEqual([]);
  expect(texts('pass ***', 'pass ***')[0].how).toBe('veiled');
});

test('only the middle that differs stands out, and words and numbers stay whole', () => {
  expect(middle('listen 80 default', 'listen 8080 default')).toEqual(['listen ', '80', '8080', ' default']);
  expect(middle('defaults', 'defaults,noatime')).toEqual(['defaults', '', ',noatime', '']);
  expect(middle('shop-api:2.4.1', 'shop-api:2.14.3')).toEqual(['shop-api:2.', '4.1', '14.3', '']);
  expect(middle('a', 'a')).toEqual(['a', '', '', '']);
  for (const [a, b] of [['', 'x'], ['aa', 'aaa'], ['1.2.3', '1.2.33'], ['đang chạy', 'không chạy']]) { const [h, x, y, t] = middle(a, b); expect([h + x + t, h + y + t]).toEqual([a, b]); }
});

test('versions are ordered as dpkg does', () => {
  const up = ['1.0~rc1', '1.0', '1.0-1', '1.0-1ubuntu1', '1.0-1ubuntu1.1', '1.0-2', '1.0+dfsg-1', '1.1', '1.10', '1:0.9'];
  for (let i = 0; i < up.length; i++) for (let j = 0; j < up.length; j++) expect([up[i], up[j], newer(up[i], up[j])]).toEqual([up[i], up[j], Math.sign(i - j)]);
  expect(newer('2.8.4ubuntu0.1', '3.2.2ubuntu0.1')).toBe(-1);
  expect(newer('9.4-3ubuntu6.3', '9.5-1ubuntu2+0.0.0~ubuntu25')).toBe(-1);
  expect(newer('007', '7')).toBe(0);
});

test('what one side could not read is not called a difference', () => {
  const all = [r('root|0'), r('ops|1000')], [g] = groups(answer('cmp:x', [table('p', all)]), answer('cmp:x', [table('p', [], { status: 'denied' })]));
  expect([g.lines.length, g.lack]).toEqual([0, ['ok', 'denied']]);
  // Read in part, there is something to compare, and the page says that more may be there.
  const [h] = groups(answer('cmp:x', [table('p', all)]), answer('cmp:x', [table('p', all.slice(0, 1), { status: 'partial' })]));
  expect([h.lines.map(say), h.lack]).toEqual([['same root', 'a ops'], ['ok', 'partial']]);
  // A part that only one of them knows, like a Docker that only one of them has.
  expect(groups(answer('cmp:x', []), answer('cmp:x', [table('p', all)]))[0].lines.map(say)).toEqual(['b root', 'b ops']);
  expect(groups(null, null)).toEqual([]);
});

test('a folder that only one side has speaks for what is in it, and files of its own do not count', () => {
  const d = (p: string) => r(`${p}|thư mục`, { tag: 'd', link: `dir:/etc/${p}` }), f = (p: string, sum: string) => r(`${p}|file|${sum}`, { tag: 'f', link: `file:/etc/${p}` });
  // As the server sorts them, "app-old" comes between "app" and what is in it.
  const [g] = groups(answer('tree:/etc', [table('tree', [d('app'), f('app-old', '1'), f('app/a', '1'), d('app/b'), f('app/b/c', '1'), f('hosts', '1'), f('machine-id', '1'), f('ssh/ssh_host_rsa_key', '1')])]), answer('tree:/etc', [table('tree', [f('app-old', '1'), f('hosts', '2'), f('machine-id', '2'), f('ssh/ssh_host_rsa_key', '2')])]));
  expect(g.lines.map(say)).toEqual(['a app +3', 'same app-old', 'diff hosts @2', 'calm machine-id @2', 'calm ssh/ssh_host_rsa_key @2']);
  // In another folder a file of that name is like any other.
  expect(groups(answer('tree:/srv', [table('tree', [f('machine-id', '1')])]), answer('tree:/srv', [table('tree', [f('machine-id', '2')])]))[0].lines.map(say)).toEqual(['diff machine-id @2']);
});

test('a folder with too many files is compared as far as both lists reach', () => {
  const many = (n: number, from = 0) => Array.from({ length: n }, (_, i) => r(`f${String(i + from).padStart(6, '0')}|1`)), [g] = groups(answer('tree:/x', [table('tree', many(12_000))]), answer('tree:/x', [table('tree', many(50))]));
  expect([g.upto, g.lines.length, count([g])]).toEqual(['f011999', 12_000, 11_950]);
  const [h] = groups(answer('tree:/x', [table('tree', many(12_000))]), answer('tree:/x', [table('tree', many(12_000, 6000))]));
  expect([h.upto, h.lines.length]).toEqual(['f011999', 12_000]);
});

test('a machine that was copied is told apart from two that are only alike', () => {
  const os = (id: string, name: string) => groups(answer('cmp:os', [table('sys', [r(`machine-id|${id}`, { tag: 'own' }), r(`Tên máy|${name}`, { tag: 'own' })])]), answer('cmp:os', [table('sys', [r('machine-id|abc', { tag: 'own' }), r('Tên máy|web', { tag: 'own' })])]));
  expect(copies(os('abc', 'web2'))).toEqual([expect.stringContaining('machine-id')]);
  expect(copies(os('def', 'web2'))).toEqual([]);
  // Empty on both sides says nothing.
  expect(copies(groups(answer('cmp:os', [table('sys', [r('machine-id|', { tag: 'own' })])]), answer('cmp:os', [table('sys', [r('machine-id|', { tag: 'own' })])])))).toEqual([]);
});

test('clocks count by how far each is from this computer, not by when somebody looked', () => {
  const at = (taken_at: number, off: number): Snapshot => ({ ...s, taken_at, host: { ...s.host, now: taken_at + off } });
  expect(clocks(at(1000, 0), at(90_000, 2))).toBe(null);
  expect(clocks(at(1000, 0), at(1000, 95))).toContain('1 phút');
  expect(clocks({ ...s, host: { ...s.host, now: 0 } }, at(1000, 0))).toBe(null);
});

test('scans alone answer for a server that is not open', () => {
  for (const t of TOPICS) { const d = known(t.id, s); if (d) for (const p of d.parts) for (const x of p.table!.rows) expect(x.cells).toHaveLength(p.table!.columns.length); }
  expect(TOPICS.filter(t => known(t.id, s)).map(t => t.id)).toEqual(expect.arrayContaining(['os', 'hw', 'units', 'ctrs', 'ports']));
  expect(known('pkgs', s)).toBe(null);
  const ports = portsOf(s).table!.rows;
  expect(ports.find(p => p.cells[0] === '443')!.cells.slice(1)).toEqual(['mọi nơi', 'nginx']);
  expect(ports.map(p => parseInt(p.cells[0]))).toEqual(ports.map(p => parseInt(p.cells[0])).sort((a, b) => a - b));
  expect(count(groups(known('units', s), known('units', s)))).toBe(0);
});

test('a place made for one server becomes something two can be compared by', () => {
  const d = Object.values(session.details!).find(x => x.id === 'svc:nginx.service')!, c = closer(d)!;
  expect(c.parts[0].table!.rows.length).toBe(d.facts.length);
  expect(c.parts.some(p => ['procs', 'log'].includes(p.id))).toBe(false);
  // Nothing about the moment counts as a difference.
  const later = structuredClone(d);
  later.facts.forEach(f => { if (f.at) f.at += 5; if (f.label === 'RAM') f.value = '1 GB'; });
  expect(count(groups(c, closer(later)))).toBe(0);
  expect(closer(null)).toBe(null);
  const both = (link: string, tag = '') => deeper({ key: 'x', a: r('x', { link, tag }), b: r('x', { link, tag }), how: 'diff', cols: [1] });
  expect([both('svc:a'), both('file:/etc/a', 'f'), both('file:/etc/a', 's'), both('dir:/etc'), both('port:tcp:public:80')]).toEqual([['svc:a', 'svc:a'], ['file:/etc/a', 'file:/etc/a'], null, null, null]);
  // Two copies of one pod go by names of their own; two different services do not become one.
  const two = (x: string, y: string) => deeper({ key: 'x', a: r('x', { link: x }), b: r('x', { link: y }), how: 'diff', cols: [1] });
  expect([two('ctr:shop/web-a/web', 'ctr:shop/web-b/web'), two('svc:a', 'svc:b'), two('ctr:web', 'ctr:api')]).toEqual([['ctr:shop/web-a/web', 'ctr:shop/web-b/web'], null, null]);
});

test('the differences go into a ticket as text', () => {
  const g: Group[] = groups(answer('cmp:x', [table('Gói', [r('a|1'), r('b|1')]), { ...table('t', []), title: 'Luật', table: undefined, text: { body: 'x\ny', lang: '', masked: 0, page: 0, pages: 1 } }]), answer('cmp:x', [table('Gói', [r('a|2')]), { ...table('t', []), title: 'Luật', table: undefined, text: { body: 'x\nz', lang: '', masked: 0, page: 0, pages: 1 } }]));
  const t = report('So', ['web-01', 'web-02'], [{ title: 'Phần mềm', list: g }, { title: 'Service', list: [] }]);
  expect(t).toContain('- a\n  - A: 1\n  - B: 2'); expect(t).toContain('- b\n  - A: 1\n  - B: không có'); expect(t).toContain('```diff\n- y\n+ z\n```'); expect(t).toContain('## Service\nGiống nhau.');
});

test('every template asks for topics that exist', () => {
  for (const k of KITS) { expect(k.topics.length).toBeGreaterThan(0); for (const t of k.topics) expect(TOPICS.map(x => x.id)).toContain(t); expect(k.topics.includes('tree')).toBe(k.folders.length > 0); }
});

test('what could not be read is neither alike nor different', () => {
  // The state of a password needs root, the content of a file the right to read it.
  expect(of([r('ops|1000|khóa'), r('web|1001|khóa')], [r('ops|1000|?'), r('web|1002|?')])).toEqual(['veiled ops', 'diff web @1']);
  const gone = { ...answer('tree:/srv', [table('tree', [], { status: 'failed' })]), found: false }, [g] = groups(answer('tree:/srv', [table('tree', [r('a|file|1')])]), gone);
  expect([g.lines.map(say), g.lack, g.gone]).toEqual([['a a'], ['ok', 'missing'], [false, true]]);
  const [h] = groups({ ...answer('tree:/srv', [table('tree', [])]), notes: [{ severity: 'warn', part: 'tree', text: 'x' }, { severity: 'warn', text: 'y' }] }, gone);
  expect(h.notes).toEqual([['x'], []]);
});

test('a text that only one side has is one difference, not one for each line', () => {
  const rules = (body: string, status = 'ok'): Detail => answer('cmp:fw', [{ ...table('fw', []), title: 'Luật', table: undefined, status, text: body ? { body, lang: '', masked: 0, page: 0, pages: 1 } : undefined }]);
  const one = groups(rules('table ip f {\n\n}'), rules('', 'missing'));
  expect([one[0].solo, one[0].text!.map(t => `${t.how}${t.na}${t.b ?? ''}`), count(one)]).toEqual(['a', ['a1', 'a2', 'a3'], 1]);
  expect(groups(rules('', 'missing'), rules('x'))[0].solo).toBe('b');
  const both = groups(rules('x'), rules('y'));
  expect([both[0].solo, count(both)]).toEqual([undefined, 1]);
  expect(report('So', ['a', 'b'], [{ title: 'Tường lửa', list: one }])).toContain('- Chỉ A có, 3 dòng');
});

test('a container that only one side has says so once', () => {
  const box = (names: string[]): Detail => answer('cmp:ctrs', [table('ctrs', names.map(n => r(`${n}|img|chạy`))), table('setup', names.flatMap(n => [r(`${n}: lệnh chạy|x`), r(`${n}: biến A|${names.length}`)]))]);
  const g = groups(box(['web', 'api']), box(['web']));
  expect(g.map(x => x.lines.map(say))).toEqual([['same web', 'a api'], ['same web: lệnh chạy', 'diff web: biến A @1']]);
});
