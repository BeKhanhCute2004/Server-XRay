import { useEffect, useState } from 'react';
import type { Palette } from './Scene';

const TONES = ['bg', 'panel', 'text', 'dim', 'rule', 'line', 'hot', 'hotter', 'ground', 'slab', 'kernel', 'deck', 'board', 'chip', 'metal', 'gold', 'service', 'container', 'process', 'net', 'local', 'store', 'crate', 'cache', 'dir', 'log', 'conf', 'data', 'ink', 'crit', 'warn', 'ram0', 'ram1', 'ram2', 'ram3', 'ram4', 'ram5'];

function read(): Palette {
  // The browser resolves light-dark() for us once the value sits in a real property.
  const probe = document.body.appendChild(document.createElement('i'));
  const get = (k: string) => { probe.style.color = `var(--${k})`; return getComputedStyle(probe).color; };
  const p = Object.fromEntries(TONES.map(k => [k, get(k)])) as Palette;
  probe.remove();
  return p;
}

/** The colours of the stylesheet for the scene and the drawing, as plain values; follows light and dark. */
export function usePalette(): Palette {
  const [palette, set] = useState(read);
  useEffect(() => {
    const f = () => set(read()), mq = matchMedia('(prefers-color-scheme: dark)'), mo = new MutationObserver(f);
    mq.addEventListener('change', f);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { mq.removeEventListener('change', f); mo.disconnect(); };
  }, []);
  return palette;
}
