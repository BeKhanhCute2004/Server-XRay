import { CASES, caseName } from './cases';
import { windows } from './names';
import { inPod } from './pods';
import type { Snapshot } from './types';
import { plain } from './words';

/** What people look for by subject instead of by name, with the commands they know it from: "cron", "tường lửa", "dmesg". */
export type Topic = { name: string; id: string; part?: string };

const fullest = (s: Snapshot) => s.nodes.filter(n => n.kind === 'mount' && n.detail.read_only !== 'yes').sort((a, b) => (b.load ?? 0) - (a.load ?? 0))[0]?.id;
const cluster = (s: Snapshot) => (s.nodes.some(inPod) ? 'kube' : undefined);
/** The service of Windows whose id begins so, where it runs at all */
const one = (id: string) => (s: Snapshot) => s.nodes.find(n => n.id.startsWith(`svc:${id}`))?.id;
const drive = (s: Snapshot) => (s.host.disks[0] ? `disk:${s.host.disks[0].name}` : undefined);

/** Name, other words for it, the place, the part of it. The first of those that fit equally well comes first. */
type Line = [string, string, string | ((s: Snapshot) => string | undefined), string?];
/** What Linux and Windows both have */
const BOTH: Line[] = [
  ['RAM', 'bộ nhớ memory mem free swap cache', 'mem'],
  ['Ai đang giữ RAM', 'bộ nhớ memory', 'mem', 'owners'],
  ['CPU', 'tải nhân core load uptime mpstat', 'cpu'],
  ['Chương trình đang dùng CPU', 'tiến trình process top htop ps', 'cpu', 'procs'],
  ['Ổ đĩa', 'disk ssd nvme hdd smart raid lsblk', drive],
  ['Ai đang đọc ghi ổ đĩa', 'disk io iostat iotop', drive, 'io'],
  ['Phân vùng đầy nhất', 'dung lượng chỗ trống partition mount filesystem inode df du storage', fullest],
  ['Mạng', 'network net ip interface', 'net'],
  ['Định tuyến, cổng ra ngoài', 'route routing gateway đường đi', 'net', 'routes'],
  ['DNS, tên miền', 'resolv.conf resolver nameserver domain', 'net'],
  ['File hosts', 'dns tên miền', 'net', 'hosts'],
  ['Địa chỉ IP, card mạng', 'interface address nic eth mac ifconfig', 'net', 'addr'],
  ['Máy cùng mạng', 'arp neighbor hàng xóm', 'net', 'neigh'],
  ['Trạng thái các kết nối', 'tcp connection time_wait established ss netstat socket', 'net', 'states'],
  ['Hệ điều hành', 'os system uname winver version phiên bản linux ubuntu windows', 'os'],
  ['Vừa sửa, vừa cài gì', 'thay đổi change update package gói phần mềm apt dpkg rpm yum dnf config cấu hình', 'os', 'changed'],
  ['Ai đã đăng nhập', 'login last who ssh reboot', 'os', 'logins'],
  ['Đăng nhập sai', 'failed brute force dò mật khẩu fail2ban', 'os', 'failed'],
  ['User, group', 'tài khoản account passwd người dùng', 'os', 'users'],
  ['Việc chạy theo giờ', 'cron crontab timer schedule scheduler task taskschd lịch định kỳ at', 'os', 'jobs'],
];
const LINUX: Line[] = [
  ['Bị kill vì hết RAM', 'oom killer killed', 'mem', 'oom'],
  ['Tiến trình đang kẹt', 'blocked treo hung trạng thái D', 'cpu', 'blocked'],
  ['Firewall', 'tường lửa iptables nftables nft ufw firewalld rule', 'net', 'fw'],
  ['Ai đã gõ sudo', 'lệnh command history', 'os', 'sudo'],
  ['Quyền sudo', 'sudoers root admin', 'os', 'sudoers'],
  ['Service đang hỏng', 'unit systemd failed systemctl', 'os', 'units'],
  ['Log của kernel', 'dmesg journal lỗi error', 'os', 'kernel'],
  ['Module của kernel', 'driver lsmod modprobe', 'os', 'mods'],
  ['Thông số mạng của kernel', 'sysctl tham số tuning somaxconn', 'net', 'sys'],
  ['Kubernetes', 'k8s cụm cluster kubectl kubelet', cluster],
  ['Pod cần xem', 'k8s kubernetes hỏng lỗi crashloopbackoff imagepullbackoff pending oomkilled evicted', cluster, 'sick'],
  ['Mọi pod trong cụm', 'k8s kubernetes namespace kubectl get pods', cluster, 'all'],
  ['Pod trên máy này', 'k8s kubernetes crictl', cluster, 'pods'],
  ['Workload', 'k8s kubernetes deployment statefulset daemonset replica deploy sts ds', cluster, 'loads'],
  ['Service của Kubernetes', 'k8s svc clusterip nodeport loadbalancer endpoint', cluster, 'svcs'],
  ['Tên miền vào cụm', 'k8s kubernetes ingress', cluster, 'ings'],
  ['Các node của cụm', 'k8s kubernetes notready cordon drain', cluster, 'nodes'],
  ['Cảnh báo của cụm', 'k8s kubernetes event sự kiện', cluster, 'events'],
  ['Kubelet báo lỗi gì', 'k8s kubernetes log error', cluster, 'log'],
  ['Chứng chỉ của cụm', 'k8s kubernetes certificate tls hết hạn kubeadm certs', cluster, 'certs'],
  ['Ổ đĩa của pod', 'k8s kubernetes pvc persistentvolume volume storage', cluster, 'pvcs'],
  ['Việc hẹn giờ của cụm', 'k8s kubernetes cronjob job', cluster, 'crons'],
];
const WINDOWS: Line[] = [
  ['Pagefile', 'bộ nhớ ảo swap virtual memory', 'mem', 'sys'],
  ['Windows từng báo cạn bộ nhớ', 'oom ram memory', 'mem', 'oom'],
  ['Windows dùng chỗ vào việc gì', 'dung lượng ổ đĩa dọn winsxs pagefile log cleanup', fullest, 'eats'],
  ['Windows Firewall', 'tường lửa rule luật advfirewall wf.msc', 'net', 'ufw'],
  ['Thư mục đang chia sẻ', 'share smb lanman net share file server', 'net', 'shares'],
  ['Tên miền vừa hỏi', 'dns cache ipconfig displaydns', 'net', 'cache'],
  ['Event Log', 'log event viewer eventvwr lỗi error nhật ký', 'evt:'],
  ['Log System', 'event viewer eventvwr lỗi error', 'evt:System'],
  ['Log Application', 'event viewer eventvwr lỗi error chương trình', 'evt:Application'],
  ['Log Security', 'event viewer eventvwr audit đăng nhập bảo mật', 'evt:Security'],
  ['Lỗi trong 24 giờ qua', 'log event viewer error', 'os', 'errors'],
  ['Ai có quyền cao', 'administrators admin group nhóm local', 'os', 'sudoers'],
  ['Service không chạy được', 'services.msc dịch vụ hỏng dừng failed', 'os', 'units'],
  ['Tự chạy khi đăng nhập', 'startup autorun run registry msconfig', 'os', 'jobs'],
  ['Chứng chỉ của máy', 'certificate tls ssl certlm https hết hạn', 'os', 'certs'],
  ['Chương trình đã cài', 'phần mềm program software appwiz uninstall', 'os', 'programs'],
  ['Bản vá', 'hotfix update kb windows update wsus patch', 'os', 'fixes'],
  ['Vai trò và tính năng', 'role feature server manager', 'os', 'roles'],
  ['Website của IIS', 'web site w3svc inetmgr', one('W3SVC'), 'sites'],
  ['App pool', 'iis w3wp application pool inetmgr 503', one('W3SVC'), 'pools'],
  ['Log của SQL Server', 'mssql errorlog sql', one('MSSQL'), 'sqllog'],
  ['Ai đang mở file chia sẻ', 'smb session share', one('LanmanServer'), 'guests'],
  ['Ai đang vào bằng Remote Desktop', 'rdp mstsc quser session phiên', one('TermService'), 'now'],
  ['Ai đã vào bằng Remote Desktop', 'rdp mstsc session lịch sử history', one('TermService'), 'visits'],
  ['Máy ảo Hyper-V', 'vm hyperv virtual machine', one('vmms'), 'vms'],
  ['Virus, mã độc', 'defender antivirus malware diệt virus', one('WinDefend'), 'caught'],
  ['Zone DNS', 'tên miền domain dns server', one('DNS'), 'zones'],
  ['Máy in', 'printer print spooler in ấn', 'svc:Spooler', 'printers'],
  ['Đồng bộ giờ', 'ntp w32time time giờ lệch', 'svc:W32Time', 'time'],
];
const CASE_WORDS: Record<string, string> = {
  full: 'disk full hết chỗ no space left', slow: 'chậm lag slow treo load', web: 'không vào được port refused timeout website', down: 'chết down crash restart lỗi', ram: 'oom kill bộ nhớ memory', change: 'thay đổi change', guest: 'hack bảo mật security người lạ',
};

/** Every word that was typed has to start a word of the topic. */
export function topics(typed: string, s: Snapshot, can: (id: string, part?: string) => boolean): Topic[] {
  const words = plain(typed).split(/\s+/).filter(Boolean);
  if (plain(typed).trim().length < 2) return [];
  const fit = (name: string, more: string) => {
    const [a, b] = [name, more].map(t => plain(t).split(/[\s,]+/));
    if (words.every(w => a.some(x => x.startsWith(w)))) return a.some(x => x === words[0]) ? 0 : 1;
    return words.every(w => a.some(x => x.startsWith(w)) || b.some(x => x.startsWith(w))) ? 2 : 9;
  };
  const all = [
    ...[...BOTH, ...(windows(s) ? WINDOWS : LINUX)].flatMap(([name, more, at, part]) => { const id = typeof at === 'string' ? at : at(s); return id && can(id, part) ? [{ t: { name, id, part }, k: fit(name, more) }] : []; }),
    ...CASES.map(c => ({ t: { name: caseName(c, s), id: `case:${c.id}` } as Topic, k: fit(caseName(c, s), CASE_WORDS[c.id] ?? '') })),
  ];
  return all.filter(x => x.k < 9).sort((a, b) => a.k - b.k).slice(0, 7).map(x => x.t);
}
