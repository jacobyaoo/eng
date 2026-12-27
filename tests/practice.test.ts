import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { createInitialCard } from '../src/core/scheduler';
import {
  applyHandToRunState,
  createPracticeRun,
  createRunManager,
  practiceFromItems,
  popNextRunItem,
  splitQueueIntoBlinds,
  enterOvertimeWave,
} from '../src/core/game';
import { createRunFromBlinds } from '../src/core/game/planning';
import { playHand } from '../src/components/runSession';
import { createDatabase } from '../src/db/database';
import type { QueueItem, Word } from '../src/types';

const now = new Date('2027-02-01T04:00:00+08:00');
const words: Word[] = Array.from({ length: 22 }, (_, i) => ({
  id: String(i),
  headword: 'word' + i,
  variants: [],
  posList: ['n'],
  senses: [],
  ipa: '',
  zh: '詞' + i,
  tags: [],
  freqRank: i,
  ...(i === 1 ? { clozeAnswer: 'word1', clozeSentence: 'It is ___.' } : {}),
}));
const cards = new Map(words.map((word) => [word.id, createInitialCard(word.id, now)]));
cards.get('0')!.knownSkipped = true;
Object.assign(cards.get('5')!.fsrs, { reps: 4, stability: 2, state: 2 });
const pool = { words, cards, now, limit: 5 };
const review: QueueItem = { wordId: '1', mode: 'mcq', kind: 'due' };

describe('free practice', () => {
  it('prioritises learned cards, skips known words, and only offers usable cloze cards', () => {
    const mixed = createPracticeRun({ ...pool, mode: 'mixed' });
    expect(mixed.batchQueue.map((item) => item.wordId)).toEqual(['5', '1', '2', '3', '4']);
    expect(mixed.batchQueue.every((i) => i.mode !== 'preview' && i.kind === 'practice')).toBe(true);
    expect(createPracticeRun({ ...pool, mode: 'cloze' }).batchQueue).toEqual([
      { wordId: '1', mode: 'cloze', kind: 'practice' },
    ]);
    expect(
      createPracticeRun({ ...pool, mode: 'dictation', shuffle: true, rng: () => 0 }).batchQueue[0],
    ).toEqual({ wordId: '2', mode: 'dictation', kind: 'practice' });
  });
  it('caps a boss trial and keeps the twist without any rewards', () => {
    const trial = createPracticeRun({ ...pool, mode: 'boss', limit: 100 });
    expect(trial.isUltimateBoss).toBe(true);
    expect(trial.blinds?.[0].baseRewardGold).toBe(0);
    expect(trial.batchQueue).toHaveLength(18);
    expect(trial.batchQueue.some((i) => i.wordId === '0')).toBe(false);
    expect(trial.bossTwist).toBe('no_hints_bonus');
  });
  it('scores a practice round, keeps misses and offers a retry without saving over the daily run', async () => {
    const db = createDatabase('practice-' + Math.random());
    try {
      const manager = createRunManager(db);
      const daily = createRunFromBlinds('2027-02-01', splitQueueIntoBlinds([review]));
      await manager.saveRunState(daily);
      const run = practiceFromItems([review, { ...review, wordId: '3' }], 'mcq', now);
      const miss = await playHand(
        run,
        { wordId: '1', mode: 'mcq', correct: false, usedHint: true },
        false,
      );
      const win = await playHand(miss.next, { wordId: '3', mode: 'mcq', correct: true }, false);
      expect(win.next).toMatchObject({
        phase: 'completed',
        gold: 0,
        shop: null,
        report: { answered: 2, correct: 1, hinted: 1, xp: 0 },
      });
      expect(win.next.totalScore).toBeGreaterThan(0);
      expect(win.feedback?.result).toBeUndefined();
      const retry = practiceFromItems(win.next.report!.misses);
      expect(retry.batchQueue).toEqual([{ ...review, kind: 'practice' }]);
      await expect(manager.saveRunState(retry)).rejects.toThrow(/daily/);
      expect(await manager.loadRunState()).toEqual(daily);
    } finally {
      await db.delete();
    }
  });
  it('keeps first grades across overtime', () => {
    const base = createRunFromBlinds('2027-02-01', splitQueueIntoBlinds([review]));
    const popped = popNextRunItem(base);
    const miss = applyHandToRunState({
      runState: popped.runState,
      item: review,
      correct: false,
    }).runState;
    expect(miss.report?.misses).toEqual([review]);
    const extra = popNextRunItem(enterOvertimeWave(miss));
    const retry = applyHandToRunState({
      runState: extra.runState,
      item: extra.item!,
      correct: true,
    }).runState;
    expect(retry.report).toEqual(miss.report);
  });
});
