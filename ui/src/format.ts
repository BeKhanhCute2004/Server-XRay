export const gb = (kb: number) => (kb >= 1048000 ? `${(kb / 1048576).toFixed(1)} GB` : `${Math.round(kb / 1024)} MB`);
export const rate = (bps: number) => (bps >= 1e6 ? `${(bps / 1e6).toFixed(bps >= 1e7 ? 0 : 1)} MB/s` : bps >= 1e3 ? `${Math.round(bps / 1e3)} KB/s` : `${Math.round(bps)} B/s`);
export const bytes = (b: number) => {
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (b >= 1024 && i < 4) { b /= 1024; i++; }
  return `${i && b < 100 ? b.toFixed(1) : Math.round(b)} ${u[i]}`;
};
export const span = (s: number) => {
  s = Math.max(0, Math.floor(s));
  return s < 60 ? `${s} giây` : s < 3600 ? `${Math.floor(s / 60)} phút` : s < 86400 ? `${Math.floor(s / 3600)} giờ` : `${Math.floor(s / 86400)} ngày`;
};

/** Every moment is shown in the server's own time zone, so it matches the logs. */
let shift = 0;
export const setZone = (tz: string) => {
  const m = /^([+-])(\d\d)(\d\d)$/.exec(tz);
  shift = m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) * 60 : 0;
};
/** Whether the clock of this computer shows the same time as that of the server. */
export const sameClock = () => shift === -new Date().getTimezoneOffset() * 60;
const two = (n: number) => String(n).padStart(2, '0');
export const moment = (at: number) => {
  const d = new Date((at + shift) * 1000);
  return `${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())}`;
};
export const day = (at: number) => { const d = new Date((at + shift) * 1000); return `${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}`; };
export const dayNumber = (at: number) => Math.floor((at + shift) / 86400);
export const ago = (at: number, now: number) => (at > now + 90 ? 'ở tương lai' : `${span(now - at)} trước`);

const UNIT: Record<string, number> = {
  B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4, PB: 1024 ** 5, kB: 1e3, 'B/s': 1, 'KB/s': 1024, 'MB/s': 1024 ** 2, 'GB/s': 1024 ** 3,
  ms: 0.001, giây: 1, phút: 60, giờ: 3600, ngày: 86400, '%': 1, '': 1,
};
/** "353 MB trên..." becomes a number that sorts correctly; text without a leading number gives null. */
export const value = (s: string): number | null => {
  const m = /^(-?\d+(?:\.\d+)?)\s*([^\s\d(,]*)/.exec(s.trim());
  return m && m[2] in UNIT ? Number(m[1]) * UNIT[m[2]] : null;
};
