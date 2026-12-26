import { describe, expect, it } from 'vitest';
import {
  generateClozeQuestion,
  generateDictationQuestion,
  generateMcqQuestion,
  gradeQuestionAnswer,
  gradeSpelling,
} from '../src/core/questions';
import type { Word } from '../src/types';

function makeWord(partial: Partial<Word> & { id: string; headword: string; zh: string; posList: string[] }): Word {
  return {
    variants: [],
    senses: partial.posList.map((pos) => ({ pos, zh: partial.zh })),
    ipa: '/test/',
    freqRank: 1,
    tags: [],
    ...partial,
  };
}

describe('Case 7: Dictation POS/zh disambiguation & phrase/case/UK-US spelling grading', () => {
  it('carries posList and zh on Dictation prompt and accepts normalized phrases, case, and UK/US variants', () => {
    const phraseWord = makeWord({
      id: 'w_phrase',
      headword: 'take advantage of',
      posList: ['phr.'],
      zh: '利用',
    });

    const dictation = generateDictationQuestion(phraseWord);
    expect(dictation.posList).toEqual(['phr.']);
    expect(dictation.zh).toBe('利用');
    expect(gradeQuestionAnswer(dictation, '  TAKE   advantage   OF  ')).toBe(true);
    expect(gradeQuestionAnswer(dictation, 'take advantage')).toBe(false);

    const ukWord = makeWord({
      id: 'w_uk',
      headword: 'organisation',
      variants: ['organization'],
      posList: ['n.'],
      zh: '组织；机构',
    });
    const ukDict = generateDictationQuestion(ukWord);
    expect(gradeQuestionAnswer(ukDict, 'Organization')).toBe(true);
    expect(gradeQuestionAnswer(ukDict, 'ORGANISATION')).toBe(true);

    // Built-in UK/US equivalence even without explicit variants
    expect(gradeSpelling('color', ['colour'])).toBe(true);
    expect(gradeSpelling('travelling', ['traveling'])).toBe(true);
    expect(gradeSpelling('defence', ['defense'])).toBe(true);
  });
});

describe('Case 8: MCQ 3-tier distractor fallback in a 20-word small bank', () => {
  it('always returns 4 options, prioritizes same POS, and avoids zh meaning collisions', () => {
    const bank: Word[] = [
      // Target noun
      makeWord({ id: 'w1', headword: 'benefit', posList: ['n.'], zh: '好处；利益' }),
      // Same POS, colliding zh (must be avoided in tier 1 & 2)
      makeWord({ id: 'w2', headword: 'advantage', posList: ['n.'], zh: '好处；优势' }),
      // Same POS, distinct zh (Tier 1)
      makeWord({ id: 'w3', headword: 'challenge', posList: ['n.'], zh: '挑战' }),
      makeWord({ id: 'w4', headword: 'strategy', posList: ['n.'], zh: '策略' }),
      // Different POS, distinct zh (Tier 2)
      ...Array.from({ length: 16 }, (_, idx) =>
        makeWord({
          id: `w${idx + 5}`,
          headword: `verb_${idx + 5}`,
          posList: ['v.'],
          zh: `动词释义_${idx + 5}`,
        }),
      ),
    ];

    expect(bank.length).toBe(20);
    const mcq = generateMcqQuestion(bank[0], bank, () => 0.42);
    expect(mcq.options.length).toBe(4);
    expect(mcq.options.filter((o) => o.isCorrect).length).toBe(1);

    const distractorIds = mcq.options.filter((o) => !o.isCorrect).map((o) => o.wordId);
    // Both Tier 1 candidates (w3, w4) must be included before Tier 2 verbs
    expect(distractorIds).toContain('w3');
    expect(distractorIds).toContain('w4');
    // Colliding zh word (w2) must NOT be chosen when Tier 2 candidates exist
    expect(distractorIds).not.toContain('w2');
  });

  it('falls back to Tier 3 when all other words share zh meaning, still returning 4 options', () => {
    const tinyBank: Word[] = [
      makeWord({ id: 'a', headword: 'big', posList: ['adj.'], zh: '大的' }),
      makeWord({ id: 'b', headword: 'large', posList: ['adj.'], zh: '大的' }),
      makeWord({ id: 'c', headword: 'huge', posList: ['adj.'], zh: '大的' }),
      makeWord({ id: 'd', headword: 'vast', posList: ['adj.'], zh: '大的' }),
    ];
    const mcq = generateMcqQuestion(tinyBank[0], tinyBank, () => 0.5);
    expect(mcq.options.length).toBe(4);
  });
});

describe('Case 9: Cloze precomputed grading & automatic Dictation fallback', () => {
  it('grades inflected clozeAnswer and clozeVariants accurately', () => {
    const word = makeWord({
      id: 'w_cloze',
      headword: 'emphasise',
      posList: ['v.'],
      zh: '强调',
      clozeSentence: 'The report _____ the urgency of climate action.',
      clozeAnswer: 'emphasised',
      clozeVariants: ['emphasized'],
    });

    const q = generateClozeQuestion(word);
    expect(q.mode).toBe('cloze');
    expect(gradeQuestionAnswer(q, 'emphasised')).toBe(true);
    expect(gradeQuestionAnswer(q, '  EMPHASIZED ')).toBe(true);
    // Stem form should NOT match inflected clozeAnswer
    expect(gradeQuestionAnswer(q, 'emphasise')).toBe(false);
  });

  it('automatically falls back to Dictation when clozeSentence or clozeAnswer is missing', () => {
    const missingClozeWord = makeWord({
      id: 'w_no_cloze',
      headword: 'mitigate',
      posList: ['v.'],
      zh: '缓解',
    });

    const fallback = generateClozeQuestion(missingClozeWord);
    expect(fallback.mode).toBe('dictation');
    if (fallback.mode === 'dictation') {
      expect(fallback.fallbackFrom).toBe('cloze');
      expect(fallback.posList).toEqual(['v.']);
      expect(fallback.zh).toBe('缓解');
    }
  });
});
