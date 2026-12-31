import { type ReactNode, useEffect, useRef, useState } from 'react';

/** What is not needed all the time waits behind one button. A choice closes it, a switch (aria-pressed) does not. */
export function Menu({ label, name, up, end, className = '', children }: { label: ReactNode; name?: string; up?: boolean; end?: boolean; className?: string; children: ReactNode }) {
  const [on, set] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!on) return;
    const e = box.current!, list = () => [...e.querySelectorAll<HTMLElement>('.pop button:not(:disabled)')];
    const away = (x: PointerEvent) => { if (!e.contains(x.target as Node)) set(false); };
    // Only once the click has been heard everywhere: closing at once takes the button away before the page learns that it was pressed.
    const chose = (x: MouseEvent) => { const b = (x.target as Element).closest('.pop button'); if (b && !b.hasAttribute('aria-pressed')) setTimeout(() => set(false)); };
    const keys = (x: KeyboardEvent) => {
      if (x.key === 'Escape') { x.stopPropagation(); set(false); e.querySelector('button')?.focus(); }
      if (x.key !== 'ArrowDown' && x.key !== 'ArrowUp') return;
      x.preventDefault(); x.stopPropagation();
      const l = list(), i = l.indexOf(document.activeElement as HTMLElement);
      l[(i + (x.key === 'ArrowDown' ? 1 : l.length - 1) + l.length) % l.length]?.focus();
    };
    // Before anything else hears of it, because Escape also leaves a place, and the arrows also turn the scene.
    addEventListener('pointerdown', away, true); addEventListener('keydown', keys, true); e.addEventListener('click', chose);
    return () => { removeEventListener('pointerdown', away, true); removeEventListener('keydown', keys, true); e.removeEventListener('click', chose); };
  }, [on]);
  return (
    <div className={`menu ${className}`} ref={box}>
      <button type="button" aria-haspopup="true" aria-expanded={on} aria-label={name} title={name} onClick={() => set(!on)}>{label}</button>
      {on && <div className={`pop${up ? ' up' : ''}${end ? ' end' : ''}`}>{children}</div>}
    </div>
  );
}
