import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import type { Session } from '../src/types';
export const session: Session = JSON.parse(gunzipSync(readFileSync(new URL('../../samples/session.json.gz', import.meta.url))).toString());
