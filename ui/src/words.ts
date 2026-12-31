/** What the groups of a scan are called, and how reading one of them can end. */
export const GROUP: Record<string, string> = { host: 'Thông tin máy', network: 'Port', connections: 'Kết nối', processes: 'Tiến trình', services: 'Service', storage: 'Ổ đĩa', containers: 'Container', logs: 'Log' };
export const STATUS: Record<string, string> = { partial: 'Thiếu quyền đọc chi tiết', denied: 'Không có quyền đọc', missing: 'Server không có lệnh để đọc phần này', timeout: 'Quá giờ', failed: 'Không đọc được' };
export type Rights = { root?: boolean; windows?: boolean };
/** The same as a sentence, with what helps. Root lacks no rights, so for root it is something else that stands in the way. */
export const lack = (status: string, { root, windows }: Rights = {}) => status === 'partial' && root ? 'Chỉ đọc được một phần.'
  : `${STATUS[status] ?? status}${(status === 'partial' || status === 'denied') && !root ? windows ? ': đăng nhập bằng tài khoản trong nhóm Administrators thì thấy đủ hơn.' : ': dùng tài khoản có sudo thì thấy đủ hơn.' : '.'}`;
/** What of a scan could not be read in full. A server without containers lacks nothing. */
export const lacking = (s: { groups: Record<string, string> }) => Object.entries(s.groups).filter(([k, v]) => v !== 'ok' && !(k === 'containers' && v === 'missing'));
/** For searching: small letters without the marks of Vietnamese, so "tuong lua" finds "tường lửa". */
export const plain = (t: string) => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd');
