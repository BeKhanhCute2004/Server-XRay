import { useCallback, useState } from 'react';
import { choices, ipc } from './api';

/** Small choices that outlive the window. A page opened from a file may not be allowed to keep any. */
export const recall = (k: string) => { if (ipc) return choices[k] ?? null; try { return localStorage.getItem(`xray-${k}`); } catch { return null; } };
export function remember(k: string, v: string) {
  if (ipc) { choices[k] = v; void ipc.invoke('keep', { key: k, value: v }); return; }
  try { localStorage.setItem(`xray-${k}`, v); } catch { /* it asks again next time */ }
}

/** The same width as in style.css: a phone, or a window beside others. */
const slim = () => matchMedia('(max-width: 820px)');
export const narrow = () => slim().matches;
/** Tells when the window becomes narrow, or wide again. */
export const onNarrow = (f: (on: boolean) => void) => { const m = slim(), g = () => f(m.matches); m.addEventListener('change', g); return () => m.removeEventListener('change', g); };

/** three.js needs WebGL 2. Asked once, on a canvas of its own that gives its place back at once. */
export const WEBGL = (() => {
  try {
    const g = document.createElement('canvas').getContext('webgl2');
    g?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!g;
  } catch { return false; }
})();

/** Whether the server is drawn as a scene or as a flat drawing. */
export function useView() {
  const [flat, set] = useState(() => !WEBGL || recall('view') === '2d');
  // Only what the person chose is remembered, not what the graphics card forced.
  const choose = useCallback((f: boolean, forced = false) => { if (!f && !WEBGL) return; set(f); if (!forced) remember('view', f ? '2d' : '3d'); }, []);
  return [flat, choose] as const;
}
