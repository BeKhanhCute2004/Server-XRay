/** What the window around the page does: in the desktop app through its shell, in a browser as far as that goes. */
import { Fail, ipc } from './api';

// ---- Before it closes
export const CLOSING = 'Lệnh nào đang chạy trong đó sẽ bị ngắt giữa chừng, trừ khi bạn chạy nó trong tmux hay screen.';
const reasons = new Map<string, string>(), stay = (e: BeforeUnloadEvent) => e.preventDefault();
export const losses = () => [...reasons.values(), ...([...reasons.keys()].some(k => k.startsWith('term')) ? [CLOSING] : [])].join(' ');

/** Says what would be lost if the window closed now, with null that nothing of `who` would. Names that start with "term" are about terminals. */
export function hold(who: string, why: string | null) {
  if (why) reasons.set(who, why); else if (!reasons.delete(who)) return;
  if (ipc) void ipc.invoke('hold', { why: losses() || null });
  // A browser has words of its own for the question. There Ctrl+W also closes the tab where a shell would only delete a word.
  else if (reasons.size) addEventListener('beforeunload', stay); else removeEventListener('beforeunload', stay);
}
/** The shell calls this when someone closes the window while something would be lost, and waits for `leave`. */
export const onClosing = (f: () => void) => { (globalThis as { xrayClosing?: () => void }).xrayClosing = f; };
export const leave = (yes: boolean) => ipc?.invoke('leave', { yes });

// ---- Files
const ask = async (cmd: string, args?: object) => {
  try { return (await ipc!.invoke(cmd, args)) as string | null; } catch (e) { throw new Fail('error', (e as { text?: string }).text ?? String(e)); }
};
/** Writes a file where the person wants it and gives back its place, or null when they changed their mind. */
export async function saveHere(name: string, data: Blob) {
  const url = await new Promise<string>((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result as string); r.onerror = () => bad(r.error); r.readAsDataURL(data); });
  return ask('save', { name, data: url.slice(url.indexOf(',') + 1) });
}
/** The place of a private key on this computer. A browser never tells the place of a file, so there it has to be typed. */
export const pickKey = ipc && (() => ask('pick'));

// ---- Keys and mouse
// A file dropped where nobody waits for it would be opened in the place of this page.
for (const k of ['dragover', 'drop'] as const) globalThis.addEventListener?.(k, e => { if (e.defaultPrevented || !e.dataTransfer?.types.includes('Files')) return; e.preventDefault(); e.dataTransfer.dropEffect = 'none'; });
if (ipc) {
  addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || !['+', '=', '-', '0'].includes(e.key)) return;
    e.preventDefault(); e.stopPropagation();
    void ipc!.invoke('zoom', { way: e.key === '0' ? 0 : e.key === '-' ? -1 : 1 });
  }, true);
  // The menu of a browser offers to go back, print and save the page. Only the part about copying and pasting makes sense here.
  addEventListener('contextmenu', e => { if (!(e.target as Element).closest('input,textarea,.cm-content') && !getSelection()?.toString()) e.preventDefault(); });
}
