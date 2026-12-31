export type Severity = 'ok' | 'info' | 'warn' | 'crit';
export type Kind = 'port' | 'peer' | 'service' | 'container' | 'process' | 'volume' | 'mount';
export type Member = { pid: number; name: string; user: string; state: string; cpu: number; rss_kb: number; threads: number };
export type XNode = { id: string; kind: Kind; label: string; severity: Severity; detail: Record<string, string>; load: number | null; members: Member[] };
export type XEdge = { from: string; to: string; kind: string; count: number };
export type Finding = { severity: Severity; penalty: number; title: string; node: string | null };
export type Nic = { name: string; addresses: string[]; rx_bps: number; tx_bps: number };
export type Disk = { name: string; read_bps: number; write_bps: number; busy_pct: number; mounts: string[] };
export type Host = {
  /** "windows", or nothing for Linux. */
  system?: string; /** The Windows domain it belongs to. */ domain?: string;
  hostname: string; os: string; kernel: string; uptime_s: number; cores: number; load1: number; cpu_pct: number | null; core_pct: number[];
  mem_total_kb: number; mem_available_kb: number; mem_free_kb: number; mem_cache_kb: number; swap_total_kb: number; swap_free_kb: number;
  nics: Nic[]; disks: Disk[]; states: Record<string, number>; threads: number;
  /** Where the visit that made this scan came from. */
  visitor?: string;
  addresses: string[]; process_count: number; connection_count: number; now: number; tz: string; boxed?: boolean;
};
export type FileMark = { mtime: number; size: number; mode: string; owner: string; sum: number | null };
export type Marks = { files: Record<string, FileMark>; users: Record<string, string>; groups: Record<string, string[]> };
/** Talks with one far address about one port, the one that answers. `out`: this machine called. */
export type Talk = { ip: string; port: number; out: boolean; /** The program that called, or what was called here. */ who?: string; open?: number; /** Ended within the last minute. */ past?: number; /** Asked for, and nobody answers. */ stuck?: number;
  /** The address is that of a Service of Kubernetes, "shop/cache", and leads to one of these: "10.244.2.3:6379". */ via?: string; to?: string[] };
export type Snapshot = {
  schema: number; taken_at: number; host: Host; groups: Record<string, string>; reasons?: Record<string, string>; nodes: XNode[]; edges: XEdge[]; talks?: Talk[];
  health: { score: number; findings: Finding[]; not_assessed: string[] }; marks?: Marks;
};
export type Chapter = 'all' | 'net' | 'app' | 'hw' | 'disk';

/** A closer look at one place. Ids are "kind:argument", for example "dir:/etc" or "pid:812". */
export type Fact = { label: string; value: string; at?: number; link?: string; severity?: Severity };
export type Note = { severity: Severity; text: string; part?: string };
export type Row = { cells: string[]; link?: string; weight?: number; at?: number; severity?: Severity; tag?: string };
export type Table = { columns: string[]; rows: Row[] };
export type Text = { body: string; lang: string; masked: number; page: number; pages: number };
export type Part = { id: string; title: string; status: string; command: string; table?: Table; text?: Text };
export type Detail = { id: string; kind: string; title: string; taken_at: number; took_ms: number; found: boolean; moved?: string; facts: Fact[]; notes: Note[]; parts: Part[]; acts?: Act[] };
/** Something a button can do to a place. `command` is what runs, letter for letter; `danger` 2 may lock people out. */
export type Act = { verb: string; label: string; command: string; check?: string; danger: number; warn?: string; guard?: string };
/** What `xray record` writes. `before` is an older scan of the same server, already compared. */
export type Session = { schema: number; target?: string; snapshot: Snapshot; details?: Record<string, Detail>; before?: { snapshot: Snapshot; diff: Diff } };

// ---- What the engine keeps on this computer

/** One open connection. */
export type Info = { id: string; name: string; /** The saved server it was opened from. */ profile: number | null; address: string; /** The address at the other end of the line, where that is known. */ ip: string | null; target: string; user: string; /** Root, or an administrator of Windows. */ root: boolean; windows: boolean; production: boolean; banner: string; via: string[];
  /** May things be changed right now, what has to be typed to allow it where that matters, and how many terminals are open. */
  operate: boolean; word: string; shells: number };
export type Profile = { id: number; name: string; host: string; user: string | null; port: number | null; key: string | null; jump: string | null; sudo: boolean; production: boolean; group: string; note: string; used: number };
/** One past scan. */
export type Entry = { id: number; taken: number; user: string; root: boolean; hostname: string; label: string; pinned: boolean; crit: number; warn: number };
export type Question =
  | { kind: 'host_key'; host: string; port: number; algorithm: string; fingerprint: string }
  | { kind: 'old_crypto'; host: string; what: string }
  | { kind: 'passphrase'; host: string; path: string; again: boolean }
  | { kind: 'password' | 'sudo'; host: string; user: string; again: boolean }
  | { kind: 'prompts'; host: string; user: string; title: string; text: string; prompts: { text: string; echo: boolean }[]; again: boolean };

// ---- What was changed, and how it went

export type Done = { ok: boolean; text: string; said: string; denied: boolean };
export type OpenFile = { path: string; text: string; sum: string; mode: string; owner: string; writable: boolean; check: string };
export type Saved = Done & { sum: string; back: boolean; checked: boolean; conflict: boolean; copy: string; next: [id: string, verb: string] | null };
/** One line of the journal. */
export type Action = { id: number; at: number; target: string; user: string; what: string; command: string; ok: boolean; result: string };
/** News from the terminals: `next` is where to go on reading, `over` why one has ended. */
export type News = { all: string[]; got: { id: string; title: string; at: number; next: number; skipped: number; data: string; over: string | null }[] };

// ---- Files on their way, and ports that lead to a server

/** `down`: to this computer. `file`: its name in the Downloads folder. */
export type Move = { id: string; session: string; server: string; down: boolean; path: string; step: 'waits' | 'runs' | 'done' | 'failed' | 'stopped'; done: number; size: number | null; text: string; file: string | null; ms: number };
/** A port of the server, or of a machine it can reach, at 127.0.0.1 of this computer. `trouble`: why the last connection got nowhere. */
export type Gate = { id: string; session: string; server: string; host: string; port: number; local: number; used: number; open: number; trouble: string };
export type Flows = { moves: Move[]; doors: Gate[] };

// ---- Two scans side by side

export type Change = { how: 'added' | 'removed' | 'changed'; group: string; id: string | null; title: string; before: string; after: string; at: number | null; severity: Severity };
export type Diff = { from: number; to: number; changes: Change[]; meters: { label: string; before: string; after: string }[]; notes: string[] };
