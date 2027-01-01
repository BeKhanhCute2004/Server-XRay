import type { ReactNode } from 'react';
import { gb, rate } from './format';
import { chat, diskName, mainIp, room, windows } from './names';
import { pods } from './pods';
import type { Chapter, Snapshot, XNode } from './types';
import { shortAlert } from './world';

const Bar = ({ v, tone = '' }: { v: number; tone?: string }) => <span className="bar"><i className={tone} style={{ width: `${Math.min(100, Math.max(1, v))}%` }} /></span>;
const level = (v: number, warn: number, crit: number) => (v >= crit ? 'crit' : v >= warn ? 'warn' : '');
const Row = ({ name, note, tone, onClick, children }: { name: string; note?: string; tone?: string; onClick?: () => void; children?: ReactNode }) => {
  const body = <><span>{name}{children}</span>{note && <small className={tone}>{note}</small>}</>;
  return <li>{onClick ? <button onClick={onClick}>{body}</button> : <p>{body}</p>}</li>;
};
const STATES: [string, string][] = [['R', 'Đang chạy trên CPU'], ['S', 'Đang ngủ, chờ việc'], ['I', 'Rảnh'], ['D', 'Kẹt chờ ổ đĩa'], ['T', 'Bị tạm dừng'], ['Z', 'Zombie, đã chết mà chưa được dọn']];

export const CHAPTERS: { id: Chapter; name: string; read: string }[] = [
  { id: 'all', name: 'Toàn cảnh', read: 'Đi từ trái sang phải: máy bên ngoài, port, phần mềm, rồi tới ổ đĩa. Phía trước là phần cứng.' },
  { id: 'net', name: 'Mạng', read: 'Port xanh mở ra ngoài, port xám chỉ dùng trong máy. Chấm chạy trên dây càng nhiều thì càng nhiều kết nối, còn tốc độ chạy chỉ để minh họa.' },
  { id: 'app', name: 'Phần mềm', read: 'Mỗi khối nhỏ là một tiến trình: càng cao càng tốn RAM, càng đỏ càng tốn CPU. Container là hộp kính vì tách biệt nhau, nhưng vẫn đứng chung một nhân hệ điều hành.' },
  { id: 'hw', name: 'CPU và RAM', read: 'Mỗi cột trên chip là một nhân CPU. Thanh RAM được cắt theo phần mềm đang giữ nó, phần trong suốt là còn trống.' },
  { id: 'disk', name: 'Lưu trữ', read: 'Mỗi bình kính là một phân vùng, mực bên trong là phần đã dùng. Thùng nhỏ là volume của container.' },
];

export function ChapterPanel({ id, s, jump }: { id: Chapter; s: Snapshot; jump: (id: string) => void }) {
  const h = s.host, of = (...k: string[]) => s.nodes.filter(n => k.includes(n.kind));
  const name = (x: string) => s.nodes.find(n => n.id === x)?.label ?? x, bad = (n: XNode) => (n.severity === 'crit' || n.severity === 'warn' ? n.severity : undefined);
  // What is wrong comes first, in the words and the colour the scene has for it.
  const worst = (a: XNode, b: XNode) => Number(!bad(a)) - Number(!bad(b));
  if (id === 'net') {
    const peers = of('peer').sort((a, b) => worst(a, b) || Number(b.detail.connections ?? 0) - Number(a.detail.connections ?? 0));
    return (
    <>
      <h3>Card mạng</h3>
      <ul className="rows">{h.nics.map(n => <Row key={n.name} name={`${n.name}  ${mainIp(n)}`} note={`vào ${rate(n.rx_bps)}, ra ${rate(n.tx_bps)}`} onClick={() => jump(`nic:${n.name}`)} />)}
        <Row name="Firewall, đường đi, DNS" note="toàn bộ mạng" onClick={() => jump('net')} />
      </ul>
      {peers.length > 0 && <><h3>Máy bên ngoài</h3>
      <ul className="rows">{peers.slice(0, 6).map(n => <Row key={n.id} name={n.label} tone={bad(n)} note={bad(n) ? shortAlert(n) : chat(n)} onClick={() => jump(n.id)} />)}</ul>
      {peers.length > 6 && <p className="hint">Còn {peers.length - 6} máy nữa trên cảnh. Gõ IP ở ô tìm để tới thẳng.</p>}</>}
      <h3>Port đang mở</h3>
      <ul className="rows">{of('port').sort((a, b) => worst(a, b) || parseInt(a.label) - parseInt(b.label)).map(p => {
        const who = s.edges.filter(e => e.from === p.id && e.kind === 'listens').map(e => name(e.to)).join(', ');
        return <Row key={p.id} name={`${p.label}  ${who || 'chưa rõ của ai'}`} tone={bad(p)} note={bad(p) ? shortAlert(p) : p.id.split(':')[2] === 'local' ? 'trong máy' : 'mở ra ngoài'} onClick={() => jump(p.id)} />;
      })}</ul>
    </>
    );
  }
  if (id === 'app') {
    const kb = (n: XNode) => n.members.reduce((a, m) => a + m.rss_kb, 0), apps = of('service', 'container', 'process').filter(n => n.members.length).sort((a, b) => kb(b) - kb(a)), nr = pods(s).length;
    return (
      <>
        <h3>Tốn RAM nhất</h3>
        <ul className="rows">{apps.slice(0, 10).map(n => <Row key={n.id} name={n.label} note={`${n.detail.memory}, CPU ${n.detail.cpu}`} onClick={() => jump(n.id)}><Bar v={(kb(n) / h.mem_total_kb) * 100} /></Row>)}</ul>
        <ul className="rows">{nr > 0 && <Row name="Cụm Kubernetes" note={`${nr} pod ở máy này`} onClick={() => jump('kube')} />}<Row name="Hệ điều hành và lịch sử" note="vừa đổi gì, ai đã vào" onClick={() => jump('os')} />{windows(s) && <Row name="Event Log" note="lỗi của cả máy" onClick={() => jump('evt:')} />}</ul>
        <h3>{h.process_count} tiến trình, {h.threads} luồng</h3>
        <ul className="rows">{STATES.filter(([k]) => h.states[k]).map(([k, t]) => <Row key={k} name={t} note={String(h.states[k])} />)}</ul>
      </>
    );
  }
  if (id === 'hw') {
    const used = h.mem_total_kb - h.mem_free_kb - h.mem_cache_kb, swap = h.swap_total_kb - h.swap_free_kb, pc = (x: number) => (x / Math.max(1, h.mem_total_kb)) * 100;
    return (
      <>
        <ul className="rows"><Row name="Ai đang dùng CPU" note="từng tiến trình" onClick={() => jump('cpu')} /><Row name="Ai đang giữ RAM" note="từng service, container" onClick={() => jump('mem')} /></ul>
        <h3>CPU, lúc quét {h.cpu_pct === null ? 'không đo được' : `bận ${h.cpu_pct}%`}</h3>
        <ul className="rows tight">{h.core_pct.slice(0, 32).map((p, i) => <Row key={i} name={`Nhân ${i}`} note={`${Math.round(p)}%`}><Bar v={p} tone={level(p, 70, 90)} /></Row>)}</ul>
        {!windows(s) && <p className="hint">Tải {h.load1} trên {h.cores} nhân. Tải lớn hơn số nhân nghĩa là có việc phải xếp hàng.</p>}
        <h3>RAM {gb(h.mem_total_kb)}</h3>
        <ul className="rows tight">
          <Row name="Phần mềm đang giữ" note={gb(used)}><Bar v={pc(used)} tone={level(pc(used), 80, 95)} /></Row>
          <Row name="Bộ nhớ đệm, lấy lại được" note={gb(h.mem_cache_kb)}><Bar v={pc(h.mem_cache_kb)} /></Row>
          <Row name="Trống hẳn" note={gb(h.mem_free_kb)}><Bar v={pc(h.mem_free_kb)} /></Row>
          {h.swap_total_kb > 0 && <Row name={windows(s) ? 'Pagefile đã dùng' : 'Swap đã dùng'} note={gb(swap)}><Bar v={(swap / h.swap_total_kb) * 100} tone={level((swap / h.swap_total_kb) * 100, 25, 75)} /></Row>}
        </ul>
        <p className="hint">Kích thước từng phần mềm trên thanh RAM là ước lượng, vì các tiến trình có dùng chung bộ nhớ.</p>
      </>
    );
  }
  const vols = of('volume');
  return (
    <>
      {h.disks.length > 0 && <><h3>Ổ đĩa</h3>
      <ul className="rows">{h.disks.map(d => <Row key={d.name} name={diskName(d.name)} note={`đọc ${rate(d.read_bps)}, ghi ${rate(d.write_bps)}`} onClick={() => jump(`disk:${d.name}`)}><Bar v={d.busy_pct} tone={level(d.busy_pct, 70, 90)} /></Row>)}</ul>
      <p className="hint">Thanh ở đây là độ bận của ổ, không phải mức đầy.</p></>}
      <h3>Phân vùng</h3>
      <ul className="rows">{of('mount').map(m => <Row key={m.id} name={m.label} note={room(m)} onClick={() => jump(m.id)}><Bar v={m.load ?? 0} tone={m.severity === 'crit' || m.severity === 'warn' ? m.severity : ''} /></Row>)}</ul>
      {vols.length > 0 && <><h3>Volume</h3>
      <ul className="rows">{vols.map(v => <Row key={v.id} name={v.label} note={s.edges.filter(e => e.to === v.id).map(e => name(e.from)).join(', ')} onClick={() => jump(v.id)} />)}</ul></>}
    </>
  );
}
