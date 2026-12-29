export type Severity = 'ok' | 'info' | 'warn' | 'crit';
export type Kind = 'port' | 'peer' | 'service' | 'container' | 'process' | 'volume' | 'mount';
export type Member = { pid: number; name: string; user: string; state: string; cpu: number; rss_kb: number; threads: number };
export type XNode = { id: string; kind: Kind; label: string; severity: Severity; detail: Record<string, string>; load: number | null; members: Member[] };
export type XEdge = { from: string; to: string; kind: string; count: number };
export type Finding = { severity: Severity; penalty: number; title: string; node: string | null };
export type Nic = { name: string; addresses: string[]; rx_bps: number; tx_bps: number };
export type Disk = { name: string; read_bps: number; write_bps: number; busy_pct: number; mounts: string[] };
export type Host = {
  hostname: string; os: string; kernel: string; uptime_s: number; cores: number; load1: number; cpu_pct: number | null; core_pct: number[];
  mem_total_kb: number; mem_available_kb: number; mem_free_kb: number; mem_cache_kb: number; swap_total_kb: number; swap_free_kb: number;
  nics: Nic[]; disks: Disk[]; states: Record<string, number>; threads: number;
  addresses: string[]; process_count: number; connection_count: number; now: number; tz: string;
};
export type Snapshot = {
  schema: number; taken_at: number; host: Host; groups: Record<string, string>; nodes: XNode[]; edges: XEdge[];
  health: { score: number; findings: Finding[]; not_assessed: string[] };
};
export type Chapter = 'all' | 'net' | 'app' | 'hw' | 'disk';

/** A closer look at one place. Ids are "kind:argument", for example "dir:/etc" or "pid:812". */
export type Fact = { label: string; value: string; at?: number; link?: string; severity?: Severity };
export type Note = { severity: Severity; text: string; part?: string };
export type Row = { cells: string[]; link?: string; weight?: number; at?: number; severity?: Severity; tag?: string };
export type Table = { columns: string[]; rows: Row[] };
export type Text = { body: string; lang: string; masked: number; page: number; pages: number };
export type Part = { id: string; title: string; status: string; command: string; table?: Table; text?: Text };
export type Detail = { id: string; kind: string; title: string; taken_at: number; took_ms: number; found: boolean; moved?: string; facts: Fact[]; notes: Note[]; parts: Part[] };
export type Session = { schema: number; target?: string; snapshot: Snapshot; details?: Record<string, Detail> };
