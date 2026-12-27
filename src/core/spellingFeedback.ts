import { normalizeSpelling } from './questions';

interface Edit {
  typed: string;
  expected: string;
  same: boolean;
}

/** Align letters so one omitted character doesn't turn the whole suffix red.
 * Adjacent swaps are shown as a single change. Very long imports use a bounded fallback.
 */
export function spellingEdits(typed: string, expected: string): Edit[] {
  const a = Array.from(normalizeSpelling(typed));
  const b = Array.from(normalizeSpelling(expected));
  if (a.length > 160 || b.length > 160) return [{ typed, expected, same: false }];
  const costs = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = 0; i <= a.length; i++) costs[i][0] = i;
  for (let j = 0; j <= b.length; j++) costs[0][j] = j;
  const swap = (i: number, j: number) =>
    i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      costs[i][j] = Math.min(
        costs[i - 1][j] + 1,
        costs[i][j - 1] + 1,
        costs[i - 1][j - 1] + Number(a[i - 1] !== b[j - 1]),
        swap(i, j) ? costs[i - 2][j - 2] + 1 : Infinity,
      );
    }
  }
  const edits: Edit[] = [];
  let i = a.length,
    j = b.length;
  while (i || j) {
    const same = !!i && !!j && a[i - 1] === b[j - 1];
    let left = '',
      right = '';
    if (!same && swap(i, j) && costs[i][j] === costs[i - 2][j - 2] + 1) {
      left = a.slice(i - 2, i).join('');
      right = b.slice(j - 2, j).join('');
      i -= 2;
      j -= 2;
    } else if (!same && i && costs[i][j] === costs[i - 1][j] + 1) left = a[--i];
    else if (!same && j && costs[i][j] === costs[i][j - 1] + 1) right = b[--j];
    else {
      left = a[--i];
      right = b[--j];
    }
    const prev = edits.at(-1);
    if (prev?.same === same) {
      prev.typed = left + prev.typed;
      prev.expected = right + prev.expected;
    } else edits.push({ typed: left, expected: right, same });
  }
  return edits.reverse();
}

export function spellingHint(answer: string) {
  return answer
    .trim()
    .split(/\s+/)
    .map((part) => {
      const chars = Array.from(part);
      return chars.map((c, i) => (i === 0 || !/\p{L}/u.test(c) ? c : '·')).join('');
    })
    .join(' ');
}
