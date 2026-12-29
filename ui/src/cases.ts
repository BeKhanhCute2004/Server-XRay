import { clean } from './names';
import type { Detail, Kind, Row, Severity, Snapshot } from './types';

/**
 * Where to look when something is wrong, in the order an experienced engineer would go.
 * Each step reads real places; what it says comes from what was found there.
 */
export type Clue = { text: string; note?: string; link?: string; part?: string; at?: number; severity?: Severity };
export type Step = {
  ask: string; none: string;
  /** The places to read. The scan already knows which ones exist. */
  at: (s: Snapshot) => string[];
  /** Only warnings about these parts count here; '' is a warning about the place as a whole. */
  parts?: string[];
  /**
   * The parts the answer rests on, or a group of the scan as "@containers". Where one could not be read, finding nothing proves nothing.
   * "fw?" is fine without: a server that has no firewall command has nothing to say about it.
   */
  on?: string[];
  show?: (d: Detail, s: Snapshot) => Clue[];
  /** Walks through every file below a folder, so on a real server it waits for a click. */
  heavy?: boolean;
};
export type Case = { id: string; name: string; lead: string; steps: Step[] };

const of = (s: Snapshot, ...k: Kind[]) => s.nodes.filter(n => k.includes(n.kind));
const rows = (d: Detail, part: string): Row[] => d.parts.find(p => p.id === part)?.table?.rows ?? [];
const top = (d: Detail, part: string, n: number, f: (r: Row) => Partial<Clue>, keep: (r: Row) => boolean = () => true): Clue[] =>
  rows(d, part).filter(keep).slice(0, n).map(r => ({ text: clean(r.cells[0]).trim(), link: r.link, at: r.at, part, ...f(r) }));
const facts = (d: Detail, ...labels: string[]): Clue[] => labels.flatMap(l => { const f = d.facts.find(x => x.label === l); return f?.value ? [{ text: l, note: f.value, link: f.link, severity: f.severity }] : []; });
/** Whoever can act as root: root itself, members of groups such as docker, and everybody a rule of sudo speaks of. */
const powerful = (d: Detail) => {
  const rules = rows(d, 'sudoers').some(r => r.tag);
  return [
    ...top(d, 'users', 6, r => ({ note: [r.cells[2] && `quyền ${r.cells[2]}`, r.cells[3]].filter(Boolean).join(', ') }), r => r.tag === 'admin' && !(rules && r.cells[2] === 'sudo')),
    ...top(d, 'sudoers', 6, r => ({ note: `sudo ${r.cells[1]}${r.cells[2] === 'không hỏi' ? ', không hỏi mật khẩu' : ''}`, severity: r.tag === 'any' ? 'crit' : undefined }), r => !!r.tag),
  ];
};
/** The fullest first. What can only be read is always full, and that is fine. */
const mounts = (s: Snapshot) => of(s, 'mount').filter(m => m.detail.read_only !== 'yes').sort((a, b) => (b.load ?? 0) - (a.load ?? 0)).map(n => n.id);
const fullest = (s: Snapshot) => (mounts(s)[0] ?? 'mnt:/').slice(4);
const disks = (s: Snapshot) => s.host.disks.map(d => `disk:${d.name}`);
const open = (s: Snapshot) => of(s, 'port').filter(p => p.id.split(':')[2] !== 'local').map(p => p.id);
const kb = (s: Snapshot, id: string) => (s.nodes.find(n => n.id === id)?.members ?? []).reduce((a, m) => a + m.rss_kb, 0);
const apps = (s: Snapshot) => of(s, 'service', 'container').map(n => n.id).sort((a, b) => kb(s, b) - kb(s, a));
const broken = (s: Snapshot) => of(s, 'service', 'container').filter(n => n.severity === 'crit' || n.severity === 'warn').sort((a, b) => Number(b.severity === 'crit') - Number(a.severity === 'crit')).map(n => n.id);
const tail = (d: Detail, n: number): Clue[] => {
  const body = d.parts.find(p => p.id === 'log')?.text?.body.trim().split('\n') ?? [];
  const bad = body.filter(l => /error|fatal|panic|exception|failed|killed|denied|no such/i.test(l)).slice(-n);
  return bad.map(l => ({ text: clean(l).replace(/^\S+\s+(?:\S+ \S+\[\d+\]: )?/, '').slice(0, 160), link: d.id, part: 'log' }));
};

export const CASES: Case[] = [
  {
    id: 'full', name: 'Ổ đĩa đầy', lead: 'Từ phân vùng đầy nhất đi dần xuống thư mục và file đang chiếm chỗ.',
    steps: [
      { ask: 'Phân vùng nào đầy?', none: 'Không phân vùng nào gần đầy.', at: s => mounts(s).slice(0, 4), parts: [''], show: d => [{ text: d.title, note: d.facts.find(f => f.label === 'Đã dùng')?.value, link: d.id }] },
      { ask: 'Có file đã xóa mà chương trình chưa nhả chỗ không?', none: 'Không có.', at: s => [`mnt:${fullest(s)}`], parts: ['deleted'], on: ['deleted'], show: d => top(d, 'deleted', 3, r => ({ note: `${r.cells[1]}, ${r.cells[2]} giữ` })) },
      { ask: 'Thư mục nào nặng nhất?', none: 'Không có gì nặng.', at: s => [`size:${fullest(s)}`], on: ['sizes'], heavy: true, show: d => top(d, 'sizes', 6, r => ({ note: r.cells[1] }), r => r.tag !== 'all') },
      { ask: 'File nào nặng nhất?', none: 'Không file nào quá 20 MB.', at: s => [`big:${fullest(s)}`], on: ['big'], heavy: true, show: d => top(d, 'big', 6, r => ({ note: r.cells[1] })) },
      { ask: 'Docker chiếm bao nhiêu?', none: 'Server không có Docker.', at: () => ['mnt:/'], parts: ['docker'], on: ['@containers', 'docker'], show: (d, s) => (d.parts.some(p => p.id === 'docker') || !of(s, 'container').length ? top(d, 'docker', 4, r => ({ note: `${r.cells[1]}${r.cells[2] && `, lấy lại được ${r.cells[2]}`}` })) : [{ text: 'Có container, nhưng lần này không đo được chúng chiếm bao nhiêu.' }]) },
      { ask: 'Ai đang ghi nhiều?', none: 'Lúc này gần như không ai ghi.', at: s => disks(s).slice(0, 1), parts: ['io'], on: ['io'], show: d => top(d, 'io', 4, r => ({ note: `ghi ${r.cells[3]}` }), r => r.tag === 'now') },
    ],
  },
  {
    id: 'slow', name: 'Máy chạy chậm', lead: 'Lần lượt hỏi CPU, RAM, ổ đĩa, mạng: có bận không, có phải xếp hàng không, có lỗi không.',
    steps: [
      { ask: 'CPU có nghẽn không?', none: 'CPU còn thoải mái.', at: () => ['cpu'], parts: ['', 'procs', 'blocked'], show: d => [...facts(d, 'Đang dùng', 'Tải 1, 5, 15 phút'), ...top(d, 'procs', 3, r => ({ text: `${r.cells[4] || r.cells[0].slice(0, 60)}`, note: `${r.cells[1]} một nhân` }))] },
      { ask: 'RAM có thiếu không?', none: 'RAM còn đủ.', at: () => ['mem'], show: d => facts(d, 'Còn dùng được', 'Swap', 'Có việc phải chờ RAM') },
      { ask: 'Ổ đĩa có nghẽn không?', none: 'Không ổ nào phải chờ.', at: s => disks(s).slice(0, 4), parts: ['', 'io', 'smart', 'raid', 'kernel'], show: d => [{ text: d.title, note: `bận ${d.facts.find(f => f.label === 'Bận')?.value.replace(' thời gian', '') ?? '?'}`, link: d.id }] },
      { ask: 'Có ổ mạng nào không trả lời không?', none: 'Không có ổ nào như vậy.', at: s => of(s, 'mount').filter(m => m.detail.problem).slice(0, 4).map(n => n.id), show: d => top(d, 'stuck', 5, r => ({ text: r.cells[0].slice(0, 60), note: `đang kẹt, PID ${r.cells[1]}` })) },
      { ask: 'Đường mạng có rớt gói không?', none: 'Không thấy rớt gói.', at: s => ['net', ...s.host.nics.slice(0, 2).map(n => `nic:${n.name}`)], parts: ['', 'raw'], show: d => facts(d, 'Phải gửi lại', 'Gói lỗi, gói bị bỏ') },
      { ask: 'Có cái nào bị bóp CPU vì giới hạn không?', none: 'Không có.', at: () => ['cpu'], parts: ['throttle'], on: ['throttle'], show: d => top(d, 'throttle', 3, r => ({ note: `bị bóp ${r.cells[1]} số lần` })) },
    ],
  },
  {
    id: 'web', name: 'Không vào được web, port', lead: 'Đi từ cửa vào trở ra: có ai nghe không, chương trình phía sau sống không, firewall có chặn không.',
    steps: [
      { ask: 'Port nào mở ra ngoài, ai đang nghe?', none: 'Các port đều nhận kết nối bình thường.', at: s => open(s).slice(0, 8), parts: ['', 'conns', 'states', 'tls'], show: d => [{ text: d.title, note: [d.facts.find(f => f.label === 'Thuộc về')?.value, d.facts.find(f => f.label === 'Đang nối')?.value].filter(Boolean).join(', '), link: d.id }] },
      { ask: 'Chương trình phía sau có khỏe không?', none: 'Đều đang chạy bình thường.', at: s => [...new Set(open(s).flatMap(p => s.edges.filter(e => e.from === p && e.kind === 'listens').map(e => e.to)))].filter(id => /^(svc|ctr):/.test(id)).slice(0, 6) },
      { ask: 'Firewall có chặn không?', none: 'Không có luật nào chặn.', at: () => ['net'], parts: ['fw'], on: ['fw'], show: d => [...facts(d, 'Firewall'), ...top(d, 'ufw', 6, r => ({ note: `${r.cells[1]} từ ${r.cells[2]}`, severity: 'warn' }), r => r.tag === 'drop')] },
      { ask: 'Server có đường ra ngoài và hỏi được tên miền không?', none: 'Có đường ra và có DNS.', at: () => ['net'], parts: ['', 'routes'], show: d => facts(d, 'Cổng ra ngoài', 'Hỏi tên miền ở') },
    ],
  },
  {
    id: 'down', name: 'Service, container bị chết', lead: 'Tìm cái đang hỏng, đọc log của nó, rồi xem có phải do RAM, ổ đĩa hay ai vừa sửa gì.',
    steps: [
      { ask: 'Cái nào đang hỏng, log nói gì?', none: 'Không service hay container nào báo lỗi.', at: s => broken(s).slice(0, 6), on: ['@services', '@containers', 'log'], show: d => tail(d, 2) },
      { ask: 'Có bị kill vì hết RAM không?', none: 'Không ai bị kill vì hết RAM.', at: () => ['mem'], parts: ['oom'], on: ['oom'], show: d => top(d, 'oom', 3, r => ({ note: `${r.cells[1]}, ${r.cells[2]}` })) },
      { ask: 'Ổ đĩa có đầy không?', none: 'Còn chỗ trống.', at: s => mounts(s).slice(0, 3), parts: [''], show: d => [{ text: d.title, note: d.facts.find(f => f.label === 'Đã dùng')?.value, link: d.id }] },
      { ask: 'Trước đó có ai sửa gì không?', none: 'Không thấy file cấu hình nào vừa đổi.', at: () => ['os'], parts: ['units'], on: ['changed', 'sudo'], show: d => [...top(d, 'changed', 4, r => ({ note: `sửa bởi ${r.cells[2] || '?'}` }), r => r.tag === 'file'), ...top(d, 'sudo', 3, r => ({ note: `${r.cells[1]} gõ sudo` }))] },
    ],
  },
  {
    id: 'ram', name: 'Hết RAM, bị kill', lead: 'Xem RAM đang nằm ở đâu, ai giữ nhiều, ai đã bị kernel kill và vì giới hạn nào.',
    steps: [
      { ask: 'Còn bao nhiêu RAM?', none: 'RAM còn đủ dùng.', at: () => ['mem'], parts: ['', 'procs'], show: d => facts(d, 'Tổng', 'Còn dùng được', 'Swap') },
      { ask: 'Ai giữ nhiều nhất?', none: '', at: () => ['mem'], parts: ['owners'], show: d => top(d, 'owners', 5, r => ({ note: r.cells[1] })) },
      { ask: 'Ai đã bị kill?', none: 'Không ai bị kill trong 7 ngày qua.', at: () => ['mem'], parts: ['oom'], on: ['oom'], show: d => top(d, 'oom', 5, r => ({ note: `${r.cells[1]}, ${r.cells[2]}` })) },
      { ask: 'Cái nào đang chạm giới hạn riêng?', none: 'Không cái nào gần chạm giới hạn.', at: s => apps(s).slice(0, 5), parts: ['limits'], on: ['@containers', 'limits'], show: d => { const f = d.facts.find(x => x.label === 'RAM'); return f ? [{ text: d.title, note: f.value, link: d.id }] : []; } },
    ],
  },
  {
    id: 'change', name: 'Vừa thay đổi gì?', lead: 'Phần lớn sự cố đến sau một thay đổi. Đây là những gì vừa đổi, mới nhất ở trên.',
    steps: [
      { ask: 'File cấu hình nào vừa sửa?', none: 'Không có file nào trong /etc đổi 14 ngày qua.', at: () => ['os'], parts: [], on: ['changed'], show: d => top(d, 'changed', 8, r => ({ note: r.cells[2] ? `chủ là ${r.cells[2]}` : '' }), r => r.tag === 'file') },
      { ask: 'Phần mềm nào vừa cài hoặc nâng cấp?', none: 'Không có gói nào.', at: () => ['os'], parts: ['changed'], on: ['changed'], show: d => top(d, 'changed', 6, r => ({ note: r.cells[1] }), r => r.tag === 'pkg') },
      { ask: 'Ai đã vào và dùng quyền cao?', none: 'Không thấy lần đăng nhập nào.', at: () => ['os'], parts: [], on: ['logins', 'sudo'], show: d => [...top(d, 'logins', 4, r => ({ note: [r.cells[1] && `từ ${r.cells[1]}`, r.cells[3]].filter(Boolean).join(', ') }), r => r.tag !== 'boot'), ...top(d, 'sudo', 5, r => ({ note: `${r.cells[1]} gõ sudo` }))] },
      { ask: 'Sau đó có gì hỏng không?', none: 'Không unit nào hỏng.', at: () => ['os'], parts: ['units'], on: ['units'], show: d => top(d, 'units', 5, r => ({ note: r.cells[1] })) },
    ],
  },
  {
    id: 'guest', name: 'Nghi có người lạ', lead: 'Ai đang dò, ai đã vào, cửa nào mở quá rộng, thứ gì đang cầm quyền quá lớn.',
    steps: [
      { ask: 'Có ai đang dò mật khẩu không?', none: 'Không thấy ai dò.', at: () => ['os'], parts: ['failed'], on: ['failed'], show: d => top(d, 'failed', 4, r => ({ note: `${r.cells[1]} lần, thử user ${r.cells[2]}` })) },
      { ask: 'Ai đã đăng nhập được?', none: 'Không thấy lần đăng nhập nào.', at: () => ['os'], parts: [], on: ['logins'], show: d => top(d, 'logins', 6, r => ({ note: [r.cells[1] && `từ ${r.cells[1]}`, r.cells[3]].filter(Boolean).join(', ') }), r => r.tag !== 'boot') },
      { ask: 'Tài khoản nào có quyền cao?', none: '', at: () => ['os'], parts: ['users', 'sudoers'], on: ['sudoers'], show: powerful },
      { ask: 'Cửa nào mở cho mọi nơi?', none: 'Không có port nhạy cảm nào mở ra ngoài.', at: s => ['net', ...open(s).filter(p => s.nodes.find(n => n.id === p)?.severity !== 'ok').slice(0, 5)], parts: ['ufw', 'fw'], on: ['fw?'] },
      { ask: 'Container nào cầm quyền quá lớn?', none: 'Không có.', at: s => of(s, 'container').map(n => n.id).slice(0, 12), parts: ['', 'mounts'], on: ['@containers'] },
    ],
  },
];

const RANK: Severity[] = ['ok', 'info', 'warn', 'crit'];
export const worse = (a: Severity, b: Severity) => (RANK.indexOf(a) >= RANK.indexOf(b) ? a : b);

/** `gap` is how reading went wrong, when the answer may be missing something: "denied", "timeout"... `why` says more, when the server's answer does. */
export type Verdict = { severity: Severity; notes: Clue[]; clues: Clue[]; gap?: string; why?: string };
export function judge(step: Step, found: Detail[], s: Snapshot): Verdict {
  const many = found.length > 1;
  const notes = found.flatMap(d => d.notes.filter(n => (n.severity === 'warn' || n.severity === 'crit') && (!step.parts || step.parts.includes(n.part ?? ''))).map((n): Clue => ({ text: many ? `${d.title}: ${n.text}` : n.text, link: d.id, part: n.part || undefined, severity: n.severity })));
  const clues = found.flatMap(d => step.show?.(d, s) ?? []);
  notes.sort((a, b) => RANK.indexOf(b.severity!) - RANK.indexOf(a.severity!));
  // No Docker on the server means no containers, but a command that is missing means nobody looked.
  const ways = (step.on ?? []).flatMap((x): [string, string?][] => {
    if (x[0] === '@') return [[s.groups[x.slice(1)]] as [string]].filter(g => g[0] !== 'missing');
    const id = x.replace('?', ''), parts = found.flatMap(d => d.parts.filter(p => p.id === id).map((p): [string, string?] => [p.status, d.notes.find(n => n.part === id && n.severity === 'info')?.text]));
    return id === x ? parts : parts.filter(p => p[0] !== 'missing');
  });
  const gap = ['timeout', 'denied', 'partial', 'failed', 'missing'].find(g => ways.some(w => w[0] === g));
  return { severity: [...notes, ...clues].reduce<Severity>((a, n) => worse(a, n.severity ?? 'ok'), 'ok'), notes, clues, gap, why: gap === 'partial' ? ways.find(w => w[0] === gap)?.[1] : undefined };
}
