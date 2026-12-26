import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createEmptyCard, State } from 'ts-fsrs';
import { createLearningEngine } from '../src/core/engine';
import {
  buildMistakeDrillQueueFromData,
  computeMistakeLeaderboard,
} from '../src/core/mistakes';
import { generateQuestion, gradeQuestionAnswer } from '../src/core/questions';
import { computeAccuracyBreakdown, computeLearningTrend } from '../src/core/stats';
import { createDatabase, type WordDungeonDB } from '../src/db/database';
import type { AllowedFsrsRating, Card, Review, ReviewMode, Word } from '../src/types';

const openDbs: WordDungeonDB[] = [];

function makeTestDb(suffix: string): WordDungeonDB {
  const db = createDatabase(`test_m9_${suffix}_${Math.random().toString(36).slice(2)}`);
  openDbs.push(db);
  return db;
}

function makeWord(
  id: string,
  headword: string,
  options: {
    tags?: string[];
    clozeSentence?: string;
    clozeAnswer?: string;
    example?: string;
  } = {},
): Word {
  return {
    id,
    headword,
    variants: [],
    posList: ['v.'],
    senses: [{ pos: 'v.', zh: `释义_${headword}` }],
    zh: `v. 释义_${headword}`,
    ipa: `/${headword}/`,
    example: options.example,
    clozeSentence: options.clozeSentence,
    clozeAnswer: options.clozeAnswer,
    freqRank: 1,
    tags: options.tags ?? ['Core'],
  };
}

function makeCard(
  wordId: string,
  options: { lapses?: number; stability?: number; knownSkipped?: boolean } = {},
): Card {
  const { lapses = 0, stability = 5, knownSkipped = false } = options;
  return {
    wordId,
    fsrs: {
      ...createEmptyCard(new Date('2027-02-01T10:00:00+08:00')),
      state: State.Review,
      reps: 4,
      stability,
      lapses,
      scheduled_days: Math.round(stability),
      due: new Date('2027-02-20T10:00:00+08:00'),
    },
    lastLoggedDay: '2027-02-10',
    knownSkipped,
    shiny: false,
    rarity: 'common',
  };
}

function makeReview(
  id: string,
  wordId: string,
  day: string,
  mode: ReviewMode,
  rating: AllowedFsrsRating,
  ts: number,
): Review {
  return { id, wordId, day, mode, rating, ts };
}

afterEach(async () => {
  while (openDbs.length > 0) {
    const db = openDbs.pop()!;
    await db.delete();
  }
});

describe('M9 Stats: 7d/30d Learning Trend & 04:00 HKT Logical Day Boundary', () => {
  it('zero-fills gap days for 7d and 30d trends and respects 03:59 HKT vs 04:00 HKT rollover', () => {
    const reviews: Review[] = [
      // 03:59 HKT on Feb 10 -> logical day 2027-02-09
      makeReview(
        'r1',
        'w1',
        '', // force derivation from ts to test 03:59 HKT boundary
        'mcq',
        3,
        new Date('2027-02-10T03:59:00+08:00').getTime(),
      ),
      // 04:00 HKT on Feb 10 -> logical day 2027-02-10
      makeReview(
        'r2',
        'w1',
        '',
        'dictation',
        2,
        new Date('2027-02-10T04:00:00+08:00').getTime(),
      ),
      makeReview(
        'r3',
        'w2',
        '2027-02-10',
        'cloze',
        1,
        new Date('2027-02-10T12:00:00+08:00').getTime(),
      ),
      // Unscored preview event must be excluded
      {
        id: 'r_preview',
        wordId: 'w3',
        day: '2027-02-10',
        mode: 'preview' as unknown as ReviewMode,
        rating: 3,
        ts: new Date('2027-02-10T12:05:00+08:00').getTime(),
      },
    ];

    // Query at 03:59 HKT on Feb 11 -> logical day is still 2027-02-10
    const nowBeforeRollover = new Date('2027-02-11T03:59:00+08:00');
    const trend7 = computeLearningTrend(reviews, 7, nowBeforeRollover);

    expect(trend7.endLogicalDay).toBe('2027-02-10');
    expect(trend7.points).toHaveLength(7);
    expect(trend7.points[0].day).toBe('2027-02-04');
    expect(trend7.points[6].day).toBe('2027-02-10');

    // Gap day has 0 reviews and null accuracy (never NaN)
    const gapDay = trend7.points.find((p) => p.day === '2027-02-07')!;
    expect(gapDay.totalReviews).toBe(0);
    expect(gapDay.accuracy).toBeNull();

    // 2027-02-09 has the 03:59 HKT Feb 10 review
    const feb09 = trend7.points.find((p) => p.day === '2027-02-09')!;
    expect(feb09.totalReviews).toBe(1);
    expect(feb09.directCorrectCount).toBe(1);
    expect(feb09.accuracy).toBe(1);

    // 2027-02-10 has 2 scored reviews (1 Hard + 1 Again, preview excluded)
    const feb10 = trend7.points.find((p) => p.day === '2027-02-10')!;
    expect(feb10.totalReviews).toBe(2);
    expect(feb10.uniqueWords).toBe(2);
    expect(feb10.correctCount).toBe(1);
    expect(feb10.hintCount).toBe(1);
    expect(feb10.wrongCount).toBe(1);
    expect(feb10.accuracy).toBeCloseTo(0.5);

    expect(trend7.summary.totalReviews).toBe(3);
    expect(trend7.summary.activeDays).toBe(2);
    expect(trend7.summary.avgPerActiveDay).toBeCloseTo(1.5);
    expect(trend7.summary.overallAccuracy).toBeCloseTo(2 / 3);

    // Query at 04:00 HKT on Feb 11 -> logical day rolls over to 2027-02-11
    const trend30 = computeLearningTrend(reviews, 30, new Date('2027-02-11T04:00:00+08:00'));
    expect(trend30.endLogicalDay).toBe('2027-02-11');
    expect(trend30.points).toHaveLength(30);
    expect(trend30.points[29].day).toBe('2027-02-11');
    expect(trend30.points[29].totalReviews).toBe(0);
    expect(trend30.points[29].accuracy).toBeNull();
  });
});

describe('M9 Stats: Accuracy Breakdown & Weakest Mode', () => {
  it('returns null (never NaN) on empty data and identifies weakestMode only when attempts >= 3', () => {
    const now = new Date('2027-02-10T10:00:00+08:00');
    const empty = computeAccuracyBreakdown([], 'all', now);
    expect(empty.overall.attempts).toBe(0);
    expect(empty.overall.accuracy).toBeNull();
    expect(empty.byMode.mcq.accuracy).toBeNull();
    expect(empty.byMode.dictation.accuracy).toBeNull();
    expect(empty.byMode.cloze.accuracy).toBeNull();
    expect(empty.weakestMode).toBeNull();

    // Cloze has 0% accuracy but only 2 attempts (< 3), so dictation (3 attempts, 1/3) is weakestMode
    const reviews: Review[] = [
      makeReview('m1', 'w1', '2027-02-10', 'mcq', 3, 1),
      makeReview('m2', 'w2', '2027-02-10', 'mcq', 3, 2),
      makeReview('m3', 'w3', '2027-02-10', 'mcq', 2, 3), // Hard counts as correct
      makeReview('d1', 'w1', '2027-02-10', 'dictation', 1, 4),
      makeReview('d2', 'w2', '2027-02-10', 'dictation', 1, 5),
      makeReview('d3', 'w3', '2027-02-10', 'dictation', 3, 6),
      makeReview('c1', 'w1', '2027-02-10', 'cloze', 1, 7),
      makeReview('c2', 'w2', '2027-02-10', 'cloze', 1, 8),
      {
        id: 'p1',
        wordId: 'w4',
        day: '2027-02-10',
        mode: 'preview' as unknown as ReviewMode,
        rating: 1,
        ts: 9,
      },
    ];

    const res = computeAccuracyBreakdown(reviews, '7d', now);
    expect(res.overall.attempts).toBe(8); // preview excluded
    expect(res.overall.correctCount).toBe(4);
    expect(res.overall.directCorrectCount).toBe(3);
    expect(res.overall.hintCount).toBe(1);
    expect(res.overall.wrongCount).toBe(4);
    expect(res.overall.accuracy).toBeCloseTo(0.5);

    expect(res.byMode.mcq.accuracy).toBe(1);
    expect(res.byMode.dictation.accuracy).toBeCloseTo(1 / 3);
    expect(res.byMode.cloze.accuracy).toBe(0);
    expect(res.weakestMode).toBe('dictation');
  });
});

describe('M9 Mistakes: Leaderboard Sorting, Leech Flagging & Filters', () => {
  it('sorts deterministically, tracks wrongByMode & isLeech, and supports tag/range/onlyLeech/excludeKnownSkipped', () => {
    const now = new Date('2027-02-20T10:00:00+08:00');
    const words = [
      makeWord('w1', 'zebra', { tags: ['Speaking'] }),
      makeWord('w2', 'alpha', { tags: ['Speaking'] }),
      makeWord('w3', 'beta', { tags: ['Writing'] }),
      makeWord('w4', 'skipped', { tags: ['Speaking'] }),
    ];
    const cards = [
      makeCard('w1', { lapses: 2 }),
      makeCard('w2', { lapses: 5 }), // leech via lapses >= 4
      makeCard('w3', { lapses: 1 }),
      makeCard('w4', { lapses: 6, knownSkipped: true }),
    ];

    const reviews: Review[] = [
      // w1: 3 wrongs (leech via wrongCount >= 3), 2 dictation + 1 mcq
      makeReview('r1', 'w1', '2027-02-19', 'dictation', 1, 100),
      makeReview('r2', 'w1', '2027-02-19', 'dictation', 1, 200),
      makeReview('r3', 'w1', '2027-02-20', 'mcq', 1, 300),
      makeReview('r4', 'w1', '2027-02-20', 'mcq', 3, 350),
      // w2: 2 wrongs (lapses = 5 -> leech), recent
      makeReview('r5', 'w2', '2027-02-18', 'cloze', 1, 400),
      makeReview('r6', 'w2', '2027-02-19', 'cloze', 1, 500),
      // w3: 2 wrongs (lapses = 1 -> not leech), older (outside 7d range)
      makeReview('r7', 'w3', '2027-02-01', 'mcq', 1, 50),
      makeReview('r8', 'w3', '2027-02-02', 'mcq', 1, 60),
      // w4: 4 wrongs but knownSkipped
      makeReview('r9', 'w4', '2027-02-20', 'mcq', 1, 600),
      makeReview('r10', 'w4', '2027-02-20', 'mcq', 1, 601),
      makeReview('r11', 'w4', '2027-02-20', 'mcq', 1, 602),
      makeReview('r12', 'w4', '2027-02-20', 'mcq', 1, 603),
    ];

    const allDefault = computeMistakeLeaderboard({
      words,
      cards,
      reviews,
      options: { range: 'all', now },
    });
    // w4 excluded by default (excludeKnownSkipped = true)
    expect(allDefault.map((e) => e.wordId)).toEqual(['w1', 'w2', 'w3']);
    expect(allDefault[0].wrongCount).toBe(3);
    expect(allDefault[0].wrongRate).toBeCloseTo(3 / 4);
    expect(allDefault[0].wrongByMode).toEqual({ mcq: 1, dictation: 2, cloze: 0 });
    expect(allDefault[0].isLeech).toBe(true);
    expect(allDefault[1].isLeech).toBe(true); // lapses = 5 >= 4
    expect(allDefault[2].isLeech).toBe(false);

    // Include knownSkipped
    const withSkipped = computeMistakeLeaderboard({
      words,
      cards,
      reviews,
      options: { range: 'all', excludeKnownSkipped: false, now },
    });
    expect(withSkipped[0].wordId).toBe('w4');

    // onlyLeech + tag filter
    const leechesSpeaking = computeMistakeLeaderboard({
      words,
      cards,
      reviews,
      options: { range: '7d', tag: 'speaking', onlyLeech: true, now },
    });
    expect(leechesSpeaking.map((e) => e.wordId)).toEqual(['w1', 'w2']);

    // 7d range excludes w3 (Feb 1-2)
    const recent7d = computeMistakeLeaderboard({
      words,
      cards,
      reviews,
      options: { range: '7d', now },
    });
    expect(recent7d.map((e) => e.wordId)).toEqual(['w1', 'w2']);
  });
});

describe('M9 Mistake Drill Queue & FSRS/XP Anti-Pollution', () => {
  it('targets highest-wrong mode in auto, falls back cloze->dictation when cloze missing, and handles empty mistakes gracefully', () => {
    const now = new Date('2027-02-20T10:00:00+08:00');
    const words = [
      makeWord('w_cloze_ok', 'implement', {
        clozeSentence: 'We must _____ this policy.',
        clozeAnswer: 'implement',
      }),
      makeWord('w_cloze_missing', 'alleviate'), // no clozeSentence / clozeAnswer
      makeWord('w_mcq', 'stationary'),
      makeWord('w_extra', 'stationery'),
    ];
    const cards = words.map((w) => makeCard(w.id));

    // Empty mistakes -> empty queue, no error
    const emptyDrill = buildMistakeDrillQueueFromData({ words, cards, reviews: [], options: { now } });
    expect(emptyDrill.items).toEqual([]);
    expect(emptyDrill.entries).toEqual([]);

    const reviews: Review[] = [
      // w_cloze_ok: 3 cloze wrongs -> stays cloze
      makeReview('r1', 'w_cloze_ok', '2027-02-20', 'cloze', 1, 100),
      makeReview('r2', 'w_cloze_ok', '2027-02-20', 'cloze', 1, 101),
      makeReview('r3', 'w_cloze_ok', '2027-02-20', 'cloze', 1, 102),
      // w_cloze_missing: 2 cloze wrongs -> falls back to dictation
      makeReview('r4', 'w_cloze_missing', '2027-02-20', 'cloze', 1, 200),
      makeReview('r5', 'w_cloze_missing', '2027-02-20', 'cloze', 1, 201),
      // w_mcq: 1 mcq wrong -> stays mcq
      makeReview('r6', 'w_mcq', '2027-02-20', 'mcq', 1, 300),
    ];

    const drill = buildMistakeDrillQueueFromData({
      words,
      cards,
      reviews,
      options: { mode: 'auto', now },
    });

    expect(drill.items).toHaveLength(3);
    expect(drill.items[0]).toEqual({ wordId: 'w_cloze_ok', kind: 'practice', mode: 'cloze' });
    expect(drill.items[1]).toEqual({
      wordId: 'w_cloze_missing',
      kind: 'practice',
      mode: 'dictation',
    });
    expect(drill.items[2]).toEqual({ wordId: 'w_mcq', kind: 'practice', mode: 'mcq' });

    // Verify seamless reuse of questions.ts generation & grading
    const q0 = generateQuestion(drill.items[0].mode, words[0], words);
    expect(q0.mode).toBe('cloze');
    expect(gradeQuestionAnswer(q0, 'implement')).toBe(true);

    const q1 = generateQuestion(drill.items[1].mode, words[1], words);
    expect(q1.mode).toBe('dictation');
    expect(gradeQuestionAnswer(q1, 'alleviate')).toBe(true);
  });

  it('prevents duplicate FSRS logs, interval distortion, and XP farming during mistake_drill sessions', async () => {
    const db = makeTestDb('drill_guard');
    const engine = createLearningEngine(db);
    const now = new Date('2027-02-20T10:00:00+08:00');

    await db.words.put(makeWord('w1', 'alleviate'));
    await db.cards.put(makeCard('w1', { stability: 12, lapses: 2 }));

    // First, a real daily wrong answer logs 1 FSRS review
    const dailyRes = await engine.recordAnswer({
      wordId: 'w1',
      mode: 'dictation',
      correct: false,
      now,
    });
    expect(dailyRes.fsrsRecorded).toBe(true);
    const reviewsAfterDaily = await db.reviews.count();
    const xpAfterDaily = dailyRes.profile.xp;
    const stabilityAfterDaily = dailyRes.card.fsrs.stability;

    // Repeated mistake_drill answers on the same logical day must NOT add FSRS logs, alter stability, or grant XP
    const drill1 = await engine.recordAnswer({
      wordId: 'w1',
      mode: 'dictation',
      correct: true,
      sessionType: 'mistake_drill',
      now,
    });
    const drill2 = await engine.recordMistakeDrillAnswer({
      wordId: 'w1',
      mode: 'dictation',
      correct: true,
      now,
    });

    expect(drill1.fsrsRecorded).toBe(false);
    expect(drill1.xpEarned).toBe(0);
    expect(drill1.review).toBeNull();
    expect(drill2.fsrsRecorded).toBe(false);
    expect(drill2.xpEarned).toBe(0);

    expect(await db.reviews.count()).toBe(reviewsAfterDaily);
    const cardAfterDrill = await db.cards.get('w1');
    expect(cardAfterDrill?.fsrs.stability).toBe(stabilityAfterDaily);
    expect(drill2.profile.xp).toBe(xpAfterDaily);
  });
});
