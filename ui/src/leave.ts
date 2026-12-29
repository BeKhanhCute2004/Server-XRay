/** What would be lost if the window closed now, and the question about it. */
import { ipc } from './api';

export const CLOSING = 'Lệnh nào đang chạy trong đó sẽ bị ngắt giữa chừng, trừ khi bạn chạy nó trong tmux hay screen.';
const reasons = new Map<string, string>(), stay = (e: BeforeUnloadEvent) => e.preventDefault();
export const losses = () => [...reasons.values(), ...([...reasons.keys()].some(k => k.startsWith('term')) ? [CLOSING] : [])].join(' ');

/** With null nothing of `who` would be lost any more. Names that start with "term" are about terminals. */
export function hold(who: string, why: string | null) {
  if (why) reasons.set(who, why); else if (!reasons.delete(who)) return;
  if (ipc) void ipc.invoke('hold', { why: losses() || null });
  // A browser has words of its own for the question. There Ctrl+W also closes the tab where a shell would only delete a word.
  else if (reasons.size) addEventListener('beforeunload', stay); else removeEventListener('beforeunload', stay);
}
/** The desktop window calls this when someone closes it while something would be lost, and waits for `leave`. */
export const onClosing = (f: () => void) => { (globalThis as { xrayClosing?: () => void }).xrayClosing = f; };
export const leave = (yes: boolean) => ipc?.invoke('leave', { yes });

/** The page may be made larger or smaller, as in a browser. */
if (ipc) addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || !['+', '=', '-', '0'].includes(e.key)) return;
  e.preventDefault(); e.stopPropagation();
  void ipc!.invoke('zoom', { way: e.key === '0' ? 0 : e.key === '-' ? -1 : 1 });
}, true);
