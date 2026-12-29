import { Fail, call } from './api';
import type { News } from './types';

/** A terminal the way the page knows it. */
export type Tab = { id: string; title: string; over: string | null; folder: string | null; /** A command is running, as far as the shell tells. */ busy: boolean };
type Sink = (b: Uint8Array) => Promise<void>;

const bytes = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

/**
 * The terminals of one server. A single request at a time waits for news of all of them, and the next one leaves when
 * everything has been drawn, so a flood of output can never pile up in the page.
 */
export class Shells {
  tabs: Tab[] = [];
  private have: Record<string, number> = {};
  private sinks = new Map<string, Sink>();
  /** What arrived before there was a screen to draw it on */
  private early = new Map<string, Uint8Array[]>();
  private keys = new Map<string, { text: string; busy: boolean }>();
  private running = false;
  private gone = false;
  constructor(private session: string, private onTabs: () => void) {}

  private put(id: string, x: Partial<Tab>) {
    const old = this.tabs.find(t => t.id === id);
    this.tabs = old ? this.tabs.map(t => (t.id === id ? { ...t, ...x } : t)) : [...this.tabs, { id, title: '', over: null, folder: null, busy: false, ...x }];
    this.onTabs();
  }
  /** What a shell says about itself. */
  note(id: string, x: Partial<Pick<Tab, 'folder' | 'busy'>>) { const t = this.tabs.find(t => t.id === id); if (t && Object.entries(x).some(([k, v]) => t[k as 'busy'] !== v)) this.put(id, x); }

  async open(size: { cols: number; rows: number }, wish: { folder?: string; inside?: string }) {
    const { id } = await call('shell_open', { session: this.session, ...size, ...wish });
    if (!this.tabs.some(t => t.id === id)) this.put(id, {});
    void this.listen();
    return id;
  }
  close(id: string) {
    this.tabs = this.tabs.filter(t => t.id !== id);
    this.early.delete(id);
    this.onTabs();
    void call('shell_close', { session: this.session, id }).catch(() => {});
  }
  /** The page is done with this server; the terminals themselves stay. */
  leave() { this.gone = true; }

  attach(id: string, sink: Sink) {
    this.sinks.set(id, sink);
    for (const b of this.early.get(id) ?? []) void sink(b);
    this.early.delete(id);
    return () => { this.sinks.delete(id); };
  }

  /** Keys go out one request at a time, or they might arrive in another order than they were typed in. */
  type(id: string, text: string) {
    const k = this.keys.get(id) ?? { text: '', busy: false };
    this.keys.set(id, k);
    k.text += text;
    if (!k.busy) void this.send(id, k);
  }
  private async send(id: string, k: { text: string; busy: boolean }) {
    k.busy = true;
    while (k.text) {
      const text = k.text;
      k.text = '';
      try { await call('shell_send', { session: this.session, id, text }); } catch { k.text = ''; }
    }
    k.busy = false;
  }
  size(id: string, cols: number, rows: number) { void call('shell_size', { session: this.session, id, cols, rows }).catch(() => {}); }

  private async take(news: News) {
    const drawn: Promise<void>[] = [];
    for (const x of news.got) {
      if (!this.tabs.some(t => t.id === x.id)) this.put(x.id, { title: x.title });
      else if (this.tabs.some(t => t.id === x.id && !t.title)) this.put(x.id, { title: x.title });
      const parts = [...(x.skipped ? [new TextEncoder().encode(`\x1b[0m\r\n\x1b[2m[bỏ qua ${Math.max(1, Math.round(x.skipped / 1024))} KB trôi qua quá nhanh]\x1b[0m\r\n`)] : []), ...(x.data ? [bytes(x.data)] : [])];
      const sink = this.sinks.get(x.id);
      for (const p of parts) if (sink) drawn.push(sink(p)); else this.early.set(x.id, [...(this.early.get(x.id) ?? []), p]);
      this.have[x.id] = x.next;
      if (x.over) this.put(x.id, { over: x.over });
    }
    for (const id of Object.keys(this.have)) if (!news.all.includes(id)) {
      delete this.have[id];
      if (this.tabs.some(t => t.id === id && !t.over)) this.put(id, { over: 'Terminal đã đóng.' });
    }
    await Promise.all(drawn);
  }

  /** Runs as long as there is a terminal that may still say something. */
  async listen() {
    this.gone = false;
    if (this.running) return;
    this.running = true;
    let trouble = 0;
    try {
      do {
        try { await this.take(await call('shell_read', { session: this.session, have: this.have })); trouble = 0; } catch (e) {
          if ((e instanceof Fail && e.code === 'gone') || ++trouble > 5) { for (const t of this.tabs) if (!t.over) this.put(t.id, { over: 'Mất kết nối.' }); break; }
          await new Promise(r => setTimeout(r, 400 * trouble));
        }
      } while (!this.gone && this.tabs.some(t => !t.over));
    } finally { this.running = false; }
  }
}
