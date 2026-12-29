import { useEffect, useMemo, useState } from 'react';
import { why } from './api';
import { Absent, type Source } from './source';
import type { Detail } from './types';

type Got = { key: string; d?: Detail; error?: string };
/** Reads one place and keeps showing the old answer while it is read again. */
export function useLook(src: Source, id: string | null, round = 0) {
  const [got, set] = useState<Got | null>(null), key = `${round} ${id}`;
  // Decided once per visit, so that a text never changes under the eyes of someone reading it.
  const ready = useMemo(() => (id && !round && !src.stale(id) ? src.peek(id) : null), [src, id, round]);
  useEffect(() => {
    if (!id || ready) return;
    let live = true;
    src.look(id, { fresh: round > 0 }).then(d => { if (live) set({ key, d }); }, e => { if (live) set({ key, error: e instanceof Absent ? 'absent' : why(e) }); });
    return () => { live = false; };
  }, [src, id, key, ready, round]);
  const mine = got && got.key.slice(got.key.indexOf(' ') + 1) === id ? got : null;
  return { d: ready ?? mine?.d ?? (id ? src.peek(id) : null), error: got?.key === key ? got.error : undefined, busy: !!id && !ready && got?.key !== key };
}

export function Waiting({ what }: { what: string }) {
  const [s, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set(x => x + 1), 1000); return () => clearInterval(t); }, []);
  return <p className="wait" role="status">Đang đọc {what}{s > 1 ? `, ${s} giây` : ''}...</p>;
}

/** Why a place cannot be shown when there is no server behind the screen. */
export const absent = (src: Source, name: string) => (src.sample ? `Bản mẫu không ghi lại ${name}. Khi nối vào server thật thì bấm đâu cũng đọc được.` : `Lần quét này không giữ lại chi tiết của ${name}. Kết nối vào server để đọc.`);
