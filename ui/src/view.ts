import { useCallback, useState } from 'react';

/** Small choices that outlive the tab. A page opened from a file may not be allowed to keep any. */
export const recall = (k: string) => { try { return localStorage.getItem(`xray-${k}`); } catch { return null; } };
export const remember = (k: string, v: string) => { try { localStorage.setItem(`xray-${k}`, v); } catch { /* it asks again next time */ } };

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
