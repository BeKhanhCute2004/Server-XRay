/** One line of a comparison: `a` and `b` are its numbers in the old and the new text. */
export type Line = { how: ' ' | '-' | '+'; text: string; a?: number; b?: number };

/** More differences than anyone would read line by line: then the whole middle counts as replaced. */
const MOST = 2000;

/** Which lines went and which came, in as few steps as possible (Myers' method). */
export function compare(old: string, text: string): Line[] {
  const x = old.split('\n'), y = text.split('\n'), out: Line[] = [];
  let head = 0, tail = 0;
  while (head < x.length && head < y.length && x[head] === y[head]) head++;
  while (tail < x.length - head && tail < y.length - head && x[x.length - 1 - tail] === y[y.length - 1 - tail]) tail++;
  const a = x.slice(head, x.length - tail), b = y.slice(head, y.length - tail), n = a.length, m = b.length;
  for (let i = 0; i < head; i++) out.push({ how: ' ', text: x[i], a: i + 1, b: i + 1 });
  for (const [how, i, j] of steps(a, b, n, m)) out.push({ how, text: how === '+' ? b[j] : a[i], a: how === '+' ? undefined : head + i + 1, b: how === '-' ? undefined : head + j + 1 });
  for (let i = tail; i > 0; i--) out.push({ how: ' ', text: x[x.length - i], a: x.length - i + 1, b: y.length - i + 1 });
  return out;
}

function steps(a: string[], b: string[], n: number, m: number): [Line['how'], number, number][] {
  const all = (): [Line['how'], number, number][] => [...a.map((_, i): [Line['how'], number, number] => ['-', i, 0]), ...b.map((_, j): [Line['how'], number, number] => ['+', 0, j])];
  if (!n || !m) return all();
  // The furthest point reached on each diagonal, remembered after every step so that the way back can be found.
  const trace: Int32Array[] = [], most = Math.min(n + m, MOST);
  let v = new Int32Array(2 * most + 3);
  const mid = most + 1;
  for (let d = 0; d <= most; d++) {
    trace.push(v.slice(mid - d - 1, mid + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let i = k === -d || (k !== d && v[mid + k - 1] < v[mid + k + 1]) ? v[mid + k + 1] : v[mid + k - 1] + 1;
      while (i < n && i - k < m && a[i] === b[i - k]) i++;
      v[mid + k] = i;
      if (i >= n && i - k >= m) return back(trace, n, m, d);
    }
  }
  return all();
}
function back(trace: Int32Array[], n: number, m: number, end: number) {
  const out: [Line['how'], number, number][] = [];
  let i = n, j = m;
  for (let d = end; d > 0; d--) {
    // `v[k + d + 1]` is the value of diagonal k before step d.
    const v = trace[d], at = (k: number) => v[k + d + 1], k = i - j, down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const start = down ? at(k + 1) : at(k - 1) + 1;
    while (i > start) out.push([' ', --i, --j]);
    if (down) out.push(['+', i, --j]); else out.push(['-', --i, j]);
  }
  while (i > 0) out.push([' ', --i, --j]);
  return out.reverse();
}

/** Only the changes with a few lines around them; null stands for what was left out. */
export function around(lines: Line[], keep = 3): (Line | null)[] {
  const near = new Uint8Array(lines.length), out: (Line | null)[] = [];
  lines.forEach((l, i) => { if (l.how !== ' ') near.fill(1, Math.max(0, i - keep), i + keep + 1); });
  lines.forEach((l, i) => { if (near[i]) out.push(l); else if (out.at(-1) !== null) out.push(null); });
  return out;
}

/** Pasted text without hidden control codes. A web page can put the code that ends a paste into what it lets people copy, and whatever follows would run at once. */
export const harmless = (text: string) => text.replace(/(?![\t\r\n])\p{Cc}/gu, '');
