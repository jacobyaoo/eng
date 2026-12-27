import { expect, it } from 'vitest';
import { generateQuestion, gradeSpelling } from '../src/core/questions';
import { spellingEdits, spellingHint } from '../src/core/spellingFeedback';
import { mergeImportedWords } from '../src/core/wordImport';

it('switches to spelling when no distractor is distinguishable', () => {
  const { createdWords: words } = mergeImportedWords(
    [],
    [
      { headword: 'big', zh: '大的' },
      { headword: 'large', zh: '大的' },
    ],
  );
  expect(generateQuestion('mcq', words[0], words)).toMatchObject({
    mode: 'dictation',
    fallbackFrom: 'mcq',
  });
});

it('isolates omissions and adjacent transpositions', () => {
  expect(spellingEdits('stedy', 'steady').filter((edit) => !edit.same)).toEqual([
    { typed: '', expected: 'a', same: false },
  ]);
  expect(spellingEdits('form', 'from').filter((edit) => !edit.same)).toEqual([
    { typed: 'or', expected: 'ro', same: false },
  ]);
  expect(spellingHint('in time')).toBe('i· t···');
  expect(gradeSpelling('don’t', ["don't"])).toBe(true);
});
