import { keep } from './api';

/** Hands a finished file to the person and says where it went; a browser puts it where downloads go. Null when they changed their mind. */
export async function saveAs(name: string, data: Blob): Promise<string | null> {
  const path = await keep(name, data);
  if (path !== undefined) return path;
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(data), download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  return name;
}

/** The largest side and area every browser engine still draws. */
const SIDE = 16000, AREA = 120e6;
/** Turns a drawing into pixels, twice its size when it is not huge. */
export async function rasterize(svg: string, w: number, h: number): Promise<Blob> {
  const k = Math.min(2, SIDE / Math.max(w, h), Math.sqrt(AREA / (w * h))), url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })), img = new Image();
  try {
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = () => bad(new Error('Trình duyệt không vẽ được bản này ra ảnh. Hãy lưu dạng SVG.')); img.src = url; });
    const cv = document.createElement('canvas');
    cv.width = Math.round(w * k); cv.height = Math.round(h * k);
    cv.getContext('2d')!.drawImage(img, 0, 0, cv.width, cv.height);
    return await png(cv);
  } finally { URL.revokeObjectURL(url); }
}
export const png = (cv: HTMLCanvasElement) => new Promise<Blob>((ok, bad) => cv.toBlob(b => (b ? ok(b) : bad(new Error('Ảnh quá lớn nên trình duyệt không tạo được file.'))), 'image/png'));
