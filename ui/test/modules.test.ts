import { expect, it } from 'vitest';

it('has no two files whose names differ only in capitals', () => {
  // On Windows "./Atlas" would find atlas.ts, and the app would be built from the wrong file there and only there.
  const names = Object.keys(import.meta.glob('../src/*')).map(f => f.replace(/^.*\/|\.\w+$/g, '').toLowerCase());
  expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
});
