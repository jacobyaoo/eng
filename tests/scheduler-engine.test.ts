import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createEmptyCard, State } from 'ts-fsrs';
import { createDatabase, ensureProfile, type WordDungeonDB } from '../src/db/database';
import { createLearningEngine } from '../src/core/engine';
import {
  applyFsrsReview,
  createInitialCard,
  enqueueDelayedNewWord,
  FIXED_MAXIMUM_INTERVAL,
  popNextQueueItem,
} from '../src/core/scheduler';
import { grantWeeklyFreezeCard, MAX_FREEZE_CARDS, updateStreak } from '../src/core/streak';
import type { Card, DelayedNewQueueItem, Profile, QueueItem, Word } from '../src/types';

const openDbs: WordDungeonDB[] = [];

function makeTestDb(suffix: string): WordDungeonDB {
  const db = createDatabase(`test_word_dungeon_${suffix}_${Math.random().toString(36).slice(2)}`);
  openDbs.push(db);
  return db;
}

function makeWord(id: string, headword: string, freqRank: number, tags: string[] = []): Word {
  return {
    id,
    headword,
    variants: [],
    posList: ['n.'],
    senses: [{ pos: 'n.', zh: `释义_${id}` }],
    zh: `n. 释义_${id}`,
    ipa: `/test_${id}/`,
    freqRank,
    tags,
  };
}

afterEach(async () => {
  while (openDbs.length > 0) {
    const db = openDbs.pop()!;
    await db.delete();
  }
});

describe('Case 2: New word preview unscored + anti-deadlock delayedNewQueue (3-word & 6-word queues)', () => {
  it('never logs FSRS on preview, flushes delayedNewQueue in 3-word and 6-word queues, and logs FSRS on delayed recall', async () => {
    const now = new Date('2026-12-26T10:00:00+08:00');

    for (const queueSize of [3, 6]) {
      const db = makeTestDb(`short_${queueSize}`);
      const profile = await ensureProfile(db);
      await db.profile.put({ ...profile, sprintStart: '2026-12-27' });
      const engine = createLearningEngine(db);
      const words = Array.from({ length: queueSize }, (_, i) =>
        makeWord(`w${i + 1}`, `word${i + 1}`, i + 1),
      );
      await db.words.bulkPut(words);
      await db.cards.bulkPut(words.map((w) => createInitialCard(w.id, now)));

      const today = await engine.getTodayQueue({ now });
      expect(today.newQueue.length).toBe(queueSize);
      expect(today.batchQueue.every((item) => item.mode === 'preview')).toBe(true);

      let batchQueue: QueueItem[] = [...today.batchQueue];
      let delayedQueue: DelayedNewQueueItem[] = [...today.delayedNewQueue];
      const previewedIds: string[] = [];
      const delayedRecalledIds: string[] = [];

      let safetySteps = 0;
      while (batchQueue.length > 0 || delayedQueue.length > 0) {
        safetySteps += 1;
        expect(safetySteps).toBeLessThanOrEqual(queueSize * 3);

        const popped = popNextQueueItem(batchQueue, delayedQueue);
        expect(popped.item).not.toBeNull();
        batchQueue = popped.batchQueue;
        delayedQueue = popped.delayedNewQueue;

        const item = popped.item!;
        if (item.mode === 'preview') {
          previewedIds.push(item.wordId);
          const previewRes = await engine.recordAnswer({
            wordId: item.wordId,
            mode: 'preview',
            correct: true,
            now,
          });
          expect(previewRes.fsrsRecorded).toBe(false);
          expect(previewRes.review).toBeNull();
          expect(previewRes.xpEarned).toBe(0);

          delayedQueue = enqueueDelayedNewWord(delayedQueue, item.wordId, batchQueue.length, 6);
        } else {
          expect(item.kind).toBe('new_delayed');
          expect(item.mode).toBe('mcq');
          delayedRecalledIds.push(item.wordId);

          const recallRes = await engine.recordAnswer({
            wordId: item.wordId,
            mode: 'mcq',
            correct: true,
            isDelayedNew: true,
            now,
          });
          expect(recallRes.fsrsRecorded).toBe(true);
          expect(recallRes.review).not.toBeNull();
          expect(recallRes.xpEarned).toBe(5);
        }
      }

      // Every single word was previewed and then recalled via delayed MCQ (no deadlock)
      expect(previewedIds.length).toBe(queueSize);
      expect(delayedRecalledIds.length).toBe(queueSize);
      expect(new Set(delayedRecalledIds)).toEqual(new Set(words.map((w) => w.id)));

      const reviews = await db.reviews.toArray();
      expect(reviews.length).toBe(queueSize);
    }
  });
});

describe('Case 3: Same logical day idempotency (no duplicate FSRS logs)', () => {
  it('records only the first valid FSRS rating per word per logical day', async () => {
    const db = makeTestDb('idempotent');
    const engine = createLearningEngine(db);
    const now1 = new Date('2026-12-26T09:00:00+08:00');
    const now2 = new Date('2026-12-26T22:00:00+08:00');

    await db.words.put(makeWord('w1', 'resilient', 1));
    await db.cards.put(createInitialCard('w1', now1));

    const first = await engine.recordAnswer({
      wordId: 'w1',
      mode: 'mcq',
      correct: true,
      isDelayedNew: true,
      now: now1,
    });
    expect(first.fsrsRecorded).toBe(true);
    expect(first.review).not.toBeNull();

    const second = await engine.recordAnswer({
      wordId: 'w1',
      mode: 'mcq',
      correct: false,
      now: now2,
    });
    expect(second.fsrsRecorded).toBe(false);
    expect(second.review).toBeNull();

    const reviews = await db.reviews.toArray();
    expect(reviews.length).toBe(1);
    expect(reviews[0].rating).toBe(3); // Good from first answer preserved
  });
});

describe('Case 4: Fixed maximum_interval = 40 & weakest-first dailyReviewCap sorting', () => {
  it('keeps maximum_interval = 40 even when examDate is 3 days away (never compresses Crown cards)', () => {
    const nearExamNow = new Date('2027-04-06T10:00:00+08:00'); // 3 days before 2027-04-09 examDate
    const crownCard: Card = {
      wordId: 'crown_1',
      fsrs: {
        ...createEmptyCard(new Date('2027-02-20T10:00:00+08:00')),
        state: State.Review,
        reps: 8,
        stability: 60,
        difficulty: 3.0,
        elapsed_days: 40,
        scheduled_days: 40,
        due: nearExamNow,
        last_review: new Date('2027-02-25T10:00:00+08:00'),
      },
      lastLoggedDay: '2027-02-25',
      shiny: true,
      rarity: 'legendary',
    };

    const res = applyFsrsReview({
      card: crownCard,
      mode: 'cloze',
      correct: true,
      usedHint: false,
      requestRetention: 0.88,
      now: nearExamNow,
    });

    expect(res.fsrsRecorded).toBe(true);
    expect(res.card.fsrs.scheduled_days).toBeLessThanOrEqual(FIXED_MAXIMUM_INTERVAL);
    expect(res.card.fsrs.scheduled_days).toBeGreaterThanOrEqual(30); // Not compressed to 3 days!
  });

  it('caps due reviews at dailyReviewCap and prioritizes weakest (lowest stability, highest lapses)', async () => {
    const db = makeTestDb('cap_weakness');
    const engine = createLearningEngine(db);
    const now = new Date('2026-12-26T10:00:00+08:00');

    const profile = await ensureProfile(db);
    await db.profile.put({ ...profile, dailyReviewCap: 3 });

    const specs = [
      { id: 'strong', stability: 25, lapses: 0 },
      { id: 'weakest_low_stab', stability: 1.2, lapses: 1 },
      { id: 'tie_more_lapses', stability: 3.0, lapses: 5 },
      { id: 'tie_fewer_lapses', stability: 3.0, lapses: 1 },
      { id: 'medium', stability: 12.0, lapses: 0 },
    ];

    for (let i = 0; i < specs.length; i += 1) {
      const s = specs[i];
      await db.words.put(makeWord(s.id, `word_${s.id}`, i + 1));
      await db.cards.put({
        wordId: s.id,
        fsrs: {
          ...createEmptyCard(new Date('2026-12-20T10:00:00+08:00')),
          state: State.Review,
          reps: 3,
          stability: s.stability,
          lapses: s.lapses,
          due: new Date('2026-12-25T10:00:00+08:00'),
        },
        lastLoggedDay: '2026-12-20',
        shiny: false,
        rarity: 'common',
      });
    }

    const queue = await engine.getTodayQueue({ now });
    expect(queue.totalDueAvailable).toBe(5);
    expect(queue.cappedDueCount).toBe(3);
    expect(queue.dueQueue.map((q) => q.wordId)).toEqual([
      'weakest_low_stab',
      'tie_more_lapses',
      'tie_fewer_lapses',
    ]);
  });
});

describe('Case 5: markAsKnown & restoreKnownWord lifecycle', () => {
  it('immediately removes marked word from unlearnedCount and queue, returns Crown, and fully restores', async () => {
    const db = makeTestDb('known_skipped');
    const engine = createLearningEngine(db);
    const now = new Date('2026-12-26T10:00:00+08:00');

    await db.words.bulkPut([makeWord('w1', 'ubiquitous', 1), makeWord('w2', 'ephemeral', 2)]);
    await db.cards.bulkPut([createInitialCard('w1', now), createInitialCard('w2', now)]);

    expect(await engine.getMastery('w1')).toBe('Egg');
    let q = await engine.getTodayQueue({ now });
    expect(q.unlearnedCount).toBe(2);
    expect(q.batchQueue.map((i) => i.wordId)).toContain('w1');

    // Mark w1 as known
    await engine.markAsKnown('w1');
    expect(await engine.getMastery('w1')).toBe('Crown');

    q = await engine.getTodayQueue({ now });
    expect(q.unlearnedCount).toBe(1);
    expect(q.batchQueue.map((i) => i.wordId)).not.toContain('w1');

    // Restore w1
    await engine.restoreKnownWord('w1');
    expect(await engine.getMastery('w1')).toBe('Egg');

    q = await engine.getTodayQueue({ now });
    expect(q.unlearnedCount).toBe(2);
    expect(q.batchQueue.map((i) => i.wordId)).toContain('w1');
  });
});

describe('Case 6: Tag filtering & Streak qualification + weekly freeze cards', () => {
  it('filters getTodayQueue by tags accurately', async () => {
    const db = makeTestDb('tag_filter');
    const engine = createLearningEngine(db);
    const now = new Date('2026-12-26T10:00:00+08:00');

    await db.words.bulkPut([
      makeWord('w1', 'articulate', 1, ['Speaking', 'Core']),
      makeWord('w2', 'persuasive', 2, ['Writing']),
      makeWord('w3', 'eloquent', 3, ['Speaking']),
    ]);
    await db.cards.bulkPut([
      createInitialCard('w1', now),
      createInitialCard('w2', now),
      createInitialCard('w3', now),
    ]);

    const speakingQueue = await engine.getTodayQueue({ tags: ['Speaking'], now });
    expect(speakingQueue.batchQueue.map((i) => i.wordId)).toEqual(['w1', 'w3']);
    expect(speakingQueue.activeTagFilter).toEqual(['Speaking']);
  });

  it('awards streak on full unfiltered queue OR >= 20 valid ratings, and caps weekly freeze cards at 2', async () => {
    const db = makeTestDb('streak_check');
    const profile: Profile = await ensureProfile(db);
    const day1 = new Date('2026-12-21T10:00:00+08:00'); // ISO Week 52
    const day2 = new Date('2026-12-22T10:00:00+08:00');
    const day4 = new Date('2026-12-24T10:00:00+08:00'); // Missed Dec 23 (1 day)

    // Not qualified when < 20 reviews and queue not completed
    const notQual = updateStreak(
      profile,
      { completedUnfilteredQueue: false, validFsrsReviewsToday: 19 },
      day1,
    );
    expect(notQual.qualified).toBe(false);
    expect(notQual.profile.streak).toBe(0);
    expect(notQual.profile.freezeCards).toBe(1); // Weekly grant on first week

    // Qualified via >= 20 valid ratings
    const via20 = updateStreak(
      notQual.profile,
      { completedUnfilteredQueue: false, validFsrsReviewsToday: 20 },
      day1,
    );
    expect(via20.qualified).toBe(true);
    expect(via20.streakUpdated).toBe(true);
    expect(via20.profile.streak).toBe(1);

    // Next day qualified via full unfiltered queue
    const viaFull = updateStreak(
      via20.profile,
      { completedUnfilteredQueue: true, validFsrsReviewsToday: 3 },
      day2,
    );
    expect(viaFull.profile.streak).toBe(2);

    // Missed 1 day (Dec 23), uses 1 freeze card to preserve streak!
    const afterMiss = updateStreak(
      viaFull.profile,
      { completedUnfilteredQueue: true, validFsrsReviewsToday: 5 },
      day4,
    );
    expect(afterMiss.freezeCardsUsed).toBe(1);
    expect(afterMiss.profile.streak).toBe(3);
    expect(afterMiss.profile.freezeCards).toBe(0);

    // Weekly freeze grant caps at MAX_FREEZE_CARDS (2)
    let p = { ...afterMiss.profile, freezeCards: 0, lastFreezeGrantWeek: null };
    p = grantWeeklyFreezeCard(p, new Date('2027-01-04T10:00:00+08:00')).profile;
    p = grantWeeklyFreezeCard(p, new Date('2027-01-11T10:00:00+08:00')).profile;
    p = grantWeeklyFreezeCard(p, new Date('2027-01-18T10:00:00+08:00')).profile;
    expect(p.freezeCards).toBe(MAX_FREEZE_CARDS);
  });
});
