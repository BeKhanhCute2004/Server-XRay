import { type ReactNode, useMemo, useState } from 'react';
import type { Hello } from './api';
import { typedAs } from './Door';
import { Icon } from './icons';
import { Menu } from './Menu';
import type { Severity } from './types';
import { recall, remember } from './view';
import { plain } from './words';

/** One line of the list: a saved server, a name from ssh config, something opened without being saved, or a file. */
export type Item = {
  id: string; name: string; sub: string; group: string; production: boolean; profile?: number;
  /** Closed, being opened, open, or failed to open. */
  state: 'shut' | 'wait' | 'open' | 'bad';
  /** The view that shows it. */
  key?: string; crit: number; warn: number; operate?: boolean; terms?: number; kept: boolean;
};
export const LOOSE = 'Đang mở, chưa lưu', SAVED = 'Server đã lưu', CONFIG = 'Từ ~/.ssh/config', FILES = 'File và lần quét cũ';
const LAST = [CONFIG, FILES];

/** Everything that can be opened, whether it is open or not. */
export function items(hello: Hello | null, open: { key: string; id: string; name: string; sub: string; file: boolean; crit: number; warn: number; production: boolean; operate: boolean; terms: number }[], waits: { key: string; id: string; name: string; bad: boolean }[]): Item[] {
  const out: Item[] = [], add = (id: string, x: Omit<Item, 'id' | 'state' | 'key' | 'crit' | 'warn'>) => {
    const o = open.find(y => y.id === id), w = waits.find(y => y.id === id);
    out.push({ id, crit: 0, warn: 0, state: w ? (w.bad ? 'bad' : 'wait') : 'shut', key: w?.key, ...x, ...(o ? { state: 'open', key: o.key, crit: o.crit, warn: o.warn, production: o.production, operate: o.operate, terms: o.terms } : {}) });
  };
  for (const p of hello?.profiles ?? []) add(`p:${p.id}`, { name: p.name, sub: typedAs(p), group: p.group || SAVED, production: p.production, profile: p.id, kept: true });
  const taken = new Set((hello?.profiles ?? []).map(p => p.host));
  for (const h of hello?.hosts ?? []) if (!taken.has(h.name)) add(`h:${h.name}`, { name: h.name, sub: `${h.user}@${h.host}${h.port === 22 ? '' : `:${h.port}`}`, group: CONFIG, production: false, kept: true });
  const have = new Set(out.map(x => x.id));
  for (const o of open) if (!have.has(o.id)) add(o.id, { name: o.name, sub: o.sub, group: o.file ? FILES : LOOSE, production: o.production, kept: false });
  for (const w of waits) if (!have.has(w.id) && !open.some(o => o.id === w.id)) add(w.id, { name: w.name, sub: '', group: LOOSE, production: false, kept: false });
  return out;
}
/** In the order of the list: what is open but not saved, own groups by name, then the rest. */
export function grouped(all: Item[]) {
  const by = new Map<string, Item[]>();
  for (const x of all) by.set(x.group, [...(by.get(x.group) ?? []), x]);
  const rank = (g: string) => (g === LOOSE ? 0 : g === SAVED ? 1 : LAST.includes(g) ? 3 + LAST.indexOf(g) : 2);
  return [...by].map(([name, list]) => ({ name, list: list.sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true })) })).sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name, 'vi', { numeric: true }));
}
/** Names of groups that belong to the list itself and cannot be given to a server. */
export const own = (g: string) => [LOOSE, SAVED, CONFIG, FILES].includes(g);

const sign = (x: Item): Severity | '' => (x.crit ? 'crit' : x.warn ? 'warn' : '');

type Props = {
  all: Item[]; at: string; onPick: (x: Item) => void; onNew: () => void; onMap: () => void; onPair: () => void; onHide: () => void;
  menu: (x: Item) => ReactNode; onGroup: (name: string, act: 'open' | 'rename') => void;
  /** What stands below the list */
  foot?: ReactNode;
};
/** The servers of this person, always in reach: grouped, searchable, and one click apart. */
export function Rail({ all, at, onPick, onNew, onMap, onPair, onHide, menu, onGroup, foot }: Props) {
  const [q, setQ] = useState(''), [shut, setShut] = useState<Record<string, boolean>>(() => { try { return JSON.parse(recall('folds') ?? '{}'); } catch { return {}; } });
  const words = plain(q).split(/\s+/).filter(Boolean), groups = useMemo(() => grouped(all), [all]);
  const fits = (x: Item) => words.every(w => plain(`${x.name} ${x.sub} ${x.group}`).includes(w));
  // A long config file is folded until someone wants something from it.
  const folded = (g: { name: string; list: Item[] }) => !words.length && (shut[g.name] ?? (g.name === CONFIG && g.list.length > 12));
  const shown = groups.map(g => ({ ...g, some: g.list.filter(x => fits(x) || x.key === at && !words.length) })).filter(g => g.some.length), first = shown[0]?.some[0];
  const fold = (g: { name: string; list: Item[] }) => { const n = { ...shut, [g.name]: !folded(g) }; setShut(n); remember('folds', JSON.stringify(n)); };
  return (
    <div className="rail" role="navigation" aria-label="Các server">
      <div className="brand"><b>server-xray</b><button aria-label="Thu danh sách server" title="Thu danh sách server" onClick={onHide}><Icon is="rail" /></button></div>
      <div className="tops">
        <button aria-pressed={at === 'door'} onClick={onNew}><Icon is="plus" />Thêm server</button>
        <button aria-pressed={at === 'map'} onClick={onMap}><Icon is="map" />Bản đồ server</button>
        <button aria-pressed={at === 'pair'} onClick={onPair}><Icon is="pair" />So hai máy</button>
      </div>
      {all.length > 6 && <input id="find-server" type="search" value={q} placeholder="Tìm server, nhóm, IP" aria-label="Tìm server" onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && first) { onPick(first); setQ(''); e.currentTarget.blur(); } if (e.key === 'Escape') { setQ(''); e.currentTarget.blur(); } }} />}
      <div className="racks">
        {shown.map(g => (
          <section key={g.name}>
            <div className="team">
              <button aria-expanded={!folded(g)} onClick={() => fold(g)}><Icon is="down" />{g.name}<small>{g.list.length}</small></button>
              {!own(g.name) && <Menu end label={<Icon is="dots" />} name={`Việc với nhóm ${g.name}`}>
                {g.list.some(x => x.state === 'shut') && <button onClick={() => onGroup(g.name, 'open')}>Mở cả nhóm</button>}
                <button onClick={() => onGroup(g.name, 'rename')}>Đổi tên nhóm</button>
              </Menu>}
            </div>
            {!folded(g) && <ul>{g.some.map(x => (
              <li key={x.id} className={`${x.state}${x.key && x.key === at ? ' here' : ''}`}>
                <button className="go" title={x.sub || undefined} aria-current={x.key === at || undefined} onClick={() => onPick(x)}>
                  <i className={`block ${sign(x)}`} aria-hidden /><span>{x.name}{(x.production || x.operate) && <em className={x.production ? 'prod' : 'can'}>{[x.production && 'production', x.operate && 'đang thao tác'].filter(Boolean).join(', ')}</em>}</span>
                  {x.state === 'open' && x.crit + x.warn > 0 && <small className={sign(x)} title={`${x.crit} chỗ cần xử lý ngay, ${x.warn} chỗ nên xem`}>{x.crit + x.warn}</small>}
                </button>
                <Menu end label={<Icon is="dots" />} name={`Việc với ${x.name}`}>{menu(x)}</Menu>
              </li>
            ))}</ul>}
          </section>
        ))}
        {!all.length && <p className="hint">Server bạn mở hoặc lưu sẽ nằm ở đây, chia theo nhóm.</p>}
        {!!all.length && !shown.length && <p className="hint">Không có server nào khớp.</p>}
      </div>
      {foot}
    </div>
  );
}
