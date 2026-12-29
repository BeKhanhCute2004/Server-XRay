/** What the groups of a scan are called, and how reading one of them can end. */
export const GROUP: Record<string, string> = { host: 'Thông tin máy', network: 'Port', connections: 'Kết nối', processes: 'Tiến trình', services: 'Service', storage: 'Ổ đĩa', containers: 'Container', logs: 'Log' };
export const STATUS: Record<string, string> = { partial: 'Thiếu quyền đọc chi tiết', denied: 'Không có quyền đọc', missing: 'Server không có lệnh để đọc phần này', timeout: 'Quá giờ', failed: 'Không đọc được' };
/** The same as a sentence, with what helps. Root lacks no rights, so for root it is something else that stands in the way. */
export const lack = (status: string, root?: boolean) => status === 'partial' && root ? 'Chỉ đọc được một phần.' : `${STATUS[status] ?? status}${(status === 'partial' || status === 'denied') && !root ? ': dùng tài khoản có sudo thì thấy đủ hơn.' : '.'}`;
