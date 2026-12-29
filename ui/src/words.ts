/** What the groups of a scan are called, and how reading one of them can end. */
export const GROUP: Record<string, string> = { host: 'Thông tin máy', network: 'Port', connections: 'Kết nối', processes: 'Tiến trình', services: 'Service', storage: 'Ổ đĩa', containers: 'Container', logs: 'Log' };
export const STATUS: Record<string, string> = { partial: 'Thiếu quyền đọc chi tiết', denied: 'Không có quyền đọc', missing: 'Server không có lệnh này', timeout: 'Quá giờ', failed: 'Không đọc được' };
