import { CASES } from './cases';
import { inPod } from './pods';
import type { Snapshot } from './types';
import { plain } from './words';

/** What people look for by subject instead of by name, with the commands they know it from: "cron", "tường lửa", "dmesg". */
export type Topic = { name: string; id: string; part?: string };

const fullest = (s: Snapshot) => s.nodes.filter(n => n.kind === 'mount' && n.detail.read_only !== 'yes').sort((a, b) => (b.load ?? 0) - (a.load ?? 0))[0]?.id;
const cluster = (s: Snapshot) => (s.nodes.some(inPod) ? 'kube' : undefined);
const drive = (s: Snapshot) => (s.host.disks[0] ? `disk:${s.host.disks[0].name}` : undefined);

/** Name, other words for it, the place, the part of it. The first of those that fit equally well comes first. */
const TOPICS: [string, string, string | ((s: Snapshot) => string | undefined), string?][] = [
  ['RAM', 'bộ nhớ memory mem free swap cache', 'mem'],
  ['Ai đang giữ RAM', 'bộ nhớ memory', 'mem', 'owners'],
  ['Bị kill vì hết RAM', 'oom killer killed', 'mem', 'oom'],
  ['CPU', 'tải nhân core load uptime mpstat', 'cpu'],
  ['Chương trình đang dùng CPU', 'tiến trình process top htop ps', 'cpu', 'procs'],
  ['Tiến trình đang kẹt', 'blocked treo hung trạng thái D', 'cpu', 'blocked'],
  ['Ổ đĩa', 'disk ssd nvme hdd smart raid lsblk', drive],
  ['Ai đang đọc ghi ổ đĩa', 'disk io iostat iotop', drive, 'io'],
  ['Phân vùng đầy nhất', 'dung lượng chỗ trống partition mount filesystem inode df du storage', fullest],
  ['Mạng', 'network net ip interface', 'net'],
  ['Firewall', 'tường lửa iptables nftables nft ufw firewalld rule', 'net', 'fw'],
  ['Định tuyến, cổng ra ngoài', 'route routing gateway đường đi', 'net', 'routes'],
  ['DNS, tên miền', 'resolv.conf resolver nameserver domain', 'net'],
  ['File hosts', 'dns tên miền', 'net', 'hosts'],
  ['Địa chỉ IP, card mạng', 'interface address nic eth mac ifconfig', 'net', 'addr'],
  ['Máy cùng mạng', 'arp neighbor hàng xóm', 'net', 'neigh'],
  ['Trạng thái các kết nối', 'tcp connection time_wait established ss netstat socket', 'net', 'states'],
  ['Hệ điều hành', 'os system uname version phiên bản linux ubuntu', 'os'],
  ['Vừa sửa, vừa cài gì', 'thay đổi change update package gói phần mềm apt dpkg rpm yum dnf config cấu hình', 'os', 'changed'],
  ['Ai đã đăng nhập', 'login last who ssh reboot', 'os', 'logins'],
  ['Đăng nhập sai', 'failed brute force dò mật khẩu fail2ban', 'os', 'failed'],
  ['Ai đã gõ sudo', 'lệnh command history', 'os', 'sudo'],
  ['Quyền sudo', 'sudoers root admin', 'os', 'sudoers'],
  ['User, group', 'tài khoản account passwd người dùng', 'os', 'users'],
  ['Việc chạy theo giờ', 'cron crontab timer schedule lịch định kỳ at', 'os', 'jobs'],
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
    ...TOPICS.flatMap(([name, more, at, part]) => { const id = typeof at === 'string' ? at : at(s); return id && can(id, part) ? [{ t: { name, id, part }, k: fit(name, more) }] : []; }),
    ...CASES.map(c => ({ t: { name: c.name, id: `case:${c.id}` } as Topic, k: fit(c.name, CASE_WORDS[c.id] ?? '') })),
  ];
  return all.filter(x => x.k < 9).sort((a, b) => a.k - b.k).slice(0, 7).map(x => x.t);
}
