import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLearningEngine } from '../src/core/engine';
import { createInitialCard, FsrsState } from '../src/core/scheduler';
import {
  createRunManager,
  planBlinds,
  ULTIMATE_BOSS_MAX_WORDS,
  resolveCardEnhancement,
} from '../src/core/game';
import {
  createDatabase,
  ensureProfile,
  importRowsIntoDatabase,
  type WordDungeonDB,
} from '../src/db/database';
import type { Card } from '../src/types';

const eve = new Date('2027-04-08T04:00:00+08:00');
let db: WordDungeonDB;

beforeEach(async () => {
  db = createDatabase('daily-run-' + Math.random());
  await ensureProfile(db);
});
afterEach(async () => db.delete());

async function seed(count: number): Promise<Card[]> {
  const { createdWords } = await importRowsIntoDatabase(
    Array.from({ length: count }, (_, index) => ({
      headword: 'word' + index,
      zh: '詞' + index,
      tags: index % 2 === 0 ? ['Speaking'] : ['Core'],
    })),
    {},
    db,
    eve,
  );
  return createdWords.map((word, index) => {
    const card = createInitialCard(word.id, eve);
    Object.assign(card.fsrs, {
      reps: 4,
      stability: 1 + index,
      scheduled_days: 25,
      difficulty: 5,
      state: FsrsState.Review,
      last_review: new Date('2027-03-14T04:00:00+08:00'),
    });
    return card;
  });
}

describe('Exam eve and the daily run', () => {
  it('starts and resumes the same visible plan at 04:00 HKT, even when the daily queue originally spans three blinds', async () => {
    const cards = await seed(27);
    cards[0].knownSkipped = true;
    cards[1].lastLoggedDay = '2027-04-08';
    cards[2].fsrs.due = new Date('2027-04-09T04:00:00+08:00');
    cards[3] = createInitialCard(cards[3].wordId, eve);
    await db.cards.bulkPut(cards);
    const engine = createLearningEngine(db);
    const manager = createRunManager(db);
    const before = await manager.startDailyRun({ now: new Date(+eve - 1) });
    expect(before.isUltimateBoss).toBeFalsy();
    const preview = await engine.getTodayQueue({ now: eve });
    expect(preview.newQueue).toHaveLength(0);
    expect(preview.cappedDueCount).toBe(ULTIMATE_BOSS_MAX_WORDS);
    expect(preview.totalDueAvailable).toBe(23);
    const { runState: run } = await manager.resumeOrRefreshRun({ now: eve });
    expect(run.blinds).toEqual(planBlinds(preview));
    expect(run.blinds).toHaveLength(1);
    expect(run.isUltimateBoss).toBe(true);
    expect(run.bossTwist).toBe('no_hints_bonus');
    expect(run.batchQueue.map((item) => item.wordId)).toEqual(
      cards.slice(4, 22).map((c) => c.wordId),
    );
    expect((await manager.resumeOrRefreshRun({ now: eve })).runState).toEqual(run);
    const next = await manager.resumeOrRefreshRun({ now: new Date(+eve + 86400000) });
    expect(next.runState.isUltimateBoss).toBeFalsy();
    expect(next.runState.blinds).toHaveLength(3);
  });

  it('respects the selected deck, daily cap, custom exam date and no-new-word rule, even when sprint starts late', async () => {
    const cards = await seed(10);
    const now = new Date('2027-04-10T04:00:00+08:00');
    await db.profile.update('default', {
      dailyReviewCap: 2,
      examDate: '2027-04-11',
      sprintStart: '2027-04-11',
    });
    const manager = createRunManager(db);
    const options = { now, tags: ['Speaking'] };
    const empty = await manager.startDailyRun(options);
    expect(empty.batchQueue).toHaveLength(0);
    expect(empty.phase).toBe('completed');
    expect((await ensureProfile(db)).bossClearedDay).toBeUndefined();
    await db.cards.bulkPut(cards.slice(0, 7));
    const custom = await manager.startDailyRun(options);
    expect(custom.activeTagFilter).toEqual(['Speaking']);
    expect(custom.batchQueue.map((i) => i.wordId)).toEqual([cards[0].wordId, cards[2].wordId]);
    await manager.saveRunState({
      ...custom,
      phase: 'completed',
      wordsAnswered: 2,
      blindCleared: true,
    });
    await manager.startDailyRun({ now, tags: ['Core'] });
    expect((await ensureProfile(db)).bossClearedDay).toBe('2027-04-10');
  });
});

describe('One learning reward per card per logical day', () => {
  it('rolls on the interval before the review and commits the Shiny card only with a real rating', async () => {
    const cards = await seed(2);
    cards[0].fsrs.stability = 45;
    cards[0].fsrs.scheduled_days = 21;
    cards[1].fsrs.scheduled_days = 20;
    await db.cards.bulkPut(cards);
    const roll = vi.fn(() => 0.049);
    const engine = createLearningEngine(db, roll);
    const answer = { wordId: cards[0].wordId, mode: 'dictation' as const, correct: true, now: eve };
    const oldProfile = await ensureProfile(db);
    const practice = await engine.recordAnswer({ ...answer, isPostQueuePractice: true });
    expect(practice.profile).toEqual(oldProfile);
    expect(practice.xpEarned).toBe(0);
    expect(roll).not.toHaveBeenCalled();
    const first = await engine.recordAnswer(answer);
    expect(first.becameShiny).toBe(true);
    expect(first.xpEarned).toBe(45);
    const shiny = await db.cards.get(answer.wordId);
    expect(shiny?.shiny).toBe(true);
    expect(resolveCardEnhancement(shiny)).toBe('polychrome');
    const repeat = await engine.recordAnswer(answer);
    expect(repeat.becameShiny).toBe(false);
    expect(repeat.xpEarned).toBe(0);
    expect(repeat.profile).toEqual(first.profile);
    const short = await engine.recordAnswer({ ...answer, wordId: cards[1].wordId });
    expect(short.becameShiny).toBe(false);
    expect(roll).toHaveBeenCalledTimes(1);
    expect(await db.reviews.count()).toBe(2);
  });

  it('never rolls or grants extra XP after a wrong answer followed by a correct retry', async () => {
    const [card] = await seed(1);
    await db.cards.put(card);
    const roll = vi.fn(() => 0);
    const engine = createLearningEngine(db, roll);
    const answer = { wordId: card.wordId, mode: 'mcq' as const, now: eve };
    const first = await engine.recordAnswer({ ...answer, correct: false });
    const second = await engine.recordAnswer({ ...answer, correct: true });
    expect(first.rating).toBe(1);
    expect(second.profile.xp).toBe(0);
    expect(roll).not.toHaveBeenCalled();
    expect(await db.reviews.count()).toBe(1);
  });
});

describe('Daily study boundaries', () => {
  it('shares a review cap across tags and runs, then resets it the next logical day', async () => {
    const cards = await seed(8);
    await db.cards.bulkPut(cards);
    await db.profile.update('default', { dailyReviewCap: 2 });
    const engine = createLearningEngine(db);
    const submit = (wordId: string) =>
      engine.recordAnswer({ wordId, mode: 'mcq', now: eve, correct: true });
    await submit(cards[0].wordId);
    const core = await engine.getTodayQueue({ tags: ['Core'], now: eve });
    expect(core.totalDueAvailable).toBe(4);
    expect(core.cappedDueCount).toBe(1);
    await submit(core.dueQueue[0].wordId);
    const sameDay = await engine.getTodayQueue({ now: eve });
    expect(sameDay.reviewCapReached).toBe(true);
    expect(sameDay.batchQueue).toEqual([]);
    expect(sameDay.totalDueAvailable).toBe(6);
    expect((await ensureProfile(db)).streak).toBe(1);
    const nextDay = await engine.getTodayQueue({ now: new Date(+eve + 86400000) });
    expect(nextDay.reviewCapReached).toBe(false);
    expect(nextDay.cappedDueCount).toBe(2);
  });

  it('saves separate question times on preview and the first recorded answer only', async () => {
    const [card] = await seed(1);
    const engine = createLearningEngine(db);
    const base = { wordId: card.wordId, now: eve, correct: true };
    await engine.recordAnswer({ ...base, mode: 'preview', durationMs: 4500 });
    expect(await db.reviews.count()).toBe(0);
    const result = await engine.recordAnswer({
      ...base,
      mode: 'mcq',
      isDelayedNew: true,
      durationMs: 3000,
    });
    await engine.recordAnswer({ ...base, mode: 'mcq', durationMs: 6000 });
    await engine.recordAnswer({
      ...base,
      mode: 'dictation',
      durationMs: 6000,
      isPostQueuePractice: true,
    });
    expect((await ensureProfile(db)).timings).toEqual({ preview: [4500], mcq: [3000] });
    expect(result.review?.durationMs).toBe(3000);
    expect(result.review?.xpEarned).toBe(5);
    expect(result.review?.masteryBefore).toBe('Egg');
    expect(result.review?.masteryAfter).toBe(result.masteryAfter);
  });
});
