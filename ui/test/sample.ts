import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { Detail, Session, Severity, Snapshot, XNode } from '../src/types';
export const session: Session = JSON.parse(gunzipSync(readFileSync(new URL('../../samples/session.json.gz', import.meta.url))).toString());

const share = (at: string, severity: Severity, load: number | null, more: Record<string, string>): XNode => ({ id: `mnt:${at}`, kind: 'mount', label: at, severity, load, members: [], detail: { device: `nas01:${at}`, filesystem: 'nfs4', server: 'nas01', ...more } });
/** The same server with four shares over the network: dead, in trouble, fine, and one that this account may not ask. */
export const shares: Snapshot = { ...session.snapshot, nodes: [...session.snapshot.nodes,
  share('/mnt/chet', 'crit', null, { problem: 'không trả lời' }), share('/mnt/loi', 'crit', null, { problem: 'Transport endpoint is not connected' }),
  share('/mnt/song', 'ok', 41, { size: '2.0 TB', used: '41%' }), share('/mnt/kin', 'ok', null, {})] };

/** Two nodes of a Kubernetes cluster, and what the first says when its cluster, a port and a Service are opened. */
export const cluster: { node: Snapshot; work: Snapshot; details: Record<string, Detail> } = JSON.parse(gunzipSync(readFileSync(new URL('../../samples/kube.json.gz', import.meta.url))).toString());

/** A Windows Server 2022, with what it says when its places are opened. Read from a real one, the names are invented. */
export const windows: Session = JSON.parse(gunzipSync(readFileSync(new URL('../../samples/windows.json.gz', import.meta.url))).toString());
