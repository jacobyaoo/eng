import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createDatabase, ensureProfile, type WordDungeonDB } from '../src/db/database';
import { createInitialCard } from '../src/core/scheduler';
import {
  advanceToNextBlind,
  applyHandToRunState,
  buyJoker,
  createInitialRunState,
  createRunManager,
  createShopState,
  enterOvertimeWave,
  getEligibleShopPool,
  popNextRunItem,
  rerollShop,
  sellJoker,
  softClearBlind,
} from '../src/core/game';
import type { QueueItem, TodayQueueResult, Word } from '../src/types';

const openDbs: WordDungeonDB[] = [];

function makeTestDb(suffix: string): WordDungeonDB {
  const db = createDatabase(`test_game_run_${suffix}_${Math.random().toString(36).slice(2)}`);
  openDbs.push(db);
  return db;
}

function makeWord(id: string, freqRank: number): Word {
  return {
    id,
    headword: `word_${id}`,
    variants: [],
    posList: ['n.'],
    senses: [{ pos: 'n.', zh: `释义_${id}` }],
    zh: `n. 释义_${id}`,
    ipa: '/test/',
    freqRank,
    tags: [],
  };
}

function makeMockTodayQueue(items: QueueItem[], logicalDay = '2026-12-26'): TodayQueueResult {
  return {
    logicalDay,
    dueQueue: items,
    newQueue: [],
    batchQueue: items,
    delayedNewQueue: [],
    totalDueAvailable: items.length,
    cappedDueCount: items.length,
    newPerDay: 0,
    unlearnedCount: 0,
    isSprint: false,
  };
}

afterEach(async () => {
  while (openDbs.length > 0) {
    const db = openDbs.pop()!;
    await db.delete();
  }
});

describe('M2-M3 Unmet blind loop: Overtime Wave & Soft Clear (no deduction, no forced grind)', () => {
  it('supports entering Overtime Wave on marked wrong words or taking Soft Clear for reduced gold', () => {
    const items: QueueItem[] = Array.from({ length: 10 }, (_, i) => ({
      wordId: `w${i + 1}`,
      kind: 'due',
      mode: 'mcq',
    }));
    // 10 items -> Small(3), Big(4), Boss(3)
    let run = createInitialRunState(makeMockTodayQueue(items), { seed: 'test-unmet' });
    expect(run.blindType).toBe('small');
    expect(run.batchQueue.length).toBe(3);

    // Answer 1 correct (+10) and 2 wrong (0, never deducts score) -> score 10 < targetScore (40)
    const answers = [true, false, false];
    for (const ans of answers) {
      const popped = popNextRunItem(run);
      const res = applyHandToRunState({
        runState: popped.runState,
        item: popped.item!,
        correct: ans,
      });
      run = res.runState;
    }

    expect(run.currentScore).toBe(10); // Never deducted on wrong answers
    expect(run.marked).toEqual(['w2', 'w3']);
    expect(run.phase).toBe('unmet');

    // Branch A: Soft Clear takes reduced gold and advances to Shop without forced grind
    const soft = softClearBlind(run);
    expect(soft.goldEarned).toBe(2); // Small Blind softClearGold = 2 (full = 4)
    expect(soft.runState.gold).toBe(2);
    expect(soft.runState.blindCleared).toBe(false);
    expect(soft.runState.phase).toBe('shop');
    expect(soft.runState.currentScore).toBe(10);

    // Branch B: Enter Overtime Wave replays marked words while preserving currentScore
    let overtimeRun = enterOvertimeWave(run);
    expect(overtimeRun.phase).toBe('overtime');
    expect(overtimeRun.batchQueue.map((i) => i.wordId)).toEqual(['w2', 'w3']);
    expect(overtimeRun.currentScore).toBe(10);

    // Answer both overtime words correctly -> clears targetScore and enters shop with full gold!
    overtimeRun = { ...overtimeRun, combo: 2 }; // ensures 10*3 + 10*4 = 70 + 10 = 80 >= targetScore
    while (overtimeRun.batchQueue.length > 0) {
      const popped = popNextRunItem(overtimeRun);
      overtimeRun = applyHandToRunState({
        runState: popped.runState,
        item: popped.item!,
        correct: true,
      }).runState;
    }
    expect(overtimeRun.blindCleared).toBe(true);
    expect(overtimeRun.phase).toBe('shop');
    expect(overtimeRun.gold).toBe(4); // Full Small Blind reward

    // Advancing to Big Blind resets per-blind score & marked
    const bigBlind = advanceToNextBlind(overtimeRun);
    expect(bigBlind.blindIndex).toBe(1);
    expect(bigBlind.blindType).toBe('big');
    expect(bigBlind.currentScore).toBe(0);
    expect(bigBlind.marked).toEqual([]);
    expect(bigBlind.phase).toBe('playing');
  });
});

describe('M2-M3 Shop: strict anti-dead-card filter, buy/sell (max 5 slots), and Reroll ($2)', () => {
  it('excludes mode-specific Jokers unless mode is unlocked AND (>= 20% OR >= 2 items) on both init and reroll', () => {
    // 10 remaining items: 9 MCQ, 1 Dictation (10% < 20% and 1 < 2), 0 Cloze
    const remaining10: QueueItem[] = [
      ...Array.from({ length: 9 }, (_, i) => ({ wordId: `m${i}`, kind: 'due' as const, mode: 'mcq' as const })),
      { wordId: 'd1', kind: 'due', mode: 'dictation' },
    ];

    // Even when dictation & cloze are unlocked, neither meets >= 20% or >= 2
    const poolTooFew = getEligibleShopPool({
      unlockedModes: ['mcq', 'dictation', 'cloze'],
      remainingRunQueue: remaining10,
      ownedJokers: [],
    });
    expect(poolTooFew).not.toContain('phonetic');
    expect(poolTooFew).not.toContain('etymology');
    expect(poolTooFew).toEqual(['scholar', 'safety_net', 'high_streak']);

    // With 2 Dictation items out of 12 (16.7% < 20%, but count === 2 >= 2):
    const remaining12: QueueItem[] = [
      ...remaining10,
      { wordId: 'd2', kind: 'due', mode: 'dictation' },
      { wordId: 'm10', kind: 'due', mode: 'mcq' },
    ];
    // Locked dictation -> still excluded!
    const poolLocked = getEligibleShopPool({
      unlockedModes: ['mcq'],
      remainingRunQueue: remaining12,
      ownedJokers: [],
    });
    expect(poolLocked).not.toContain('phonetic');

    // Unlocked dictation + 2 items -> included!
    const poolEligible = getEligibleShopPool({
      unlockedModes: ['mcq', 'dictation'],
      remainingRunQueue: remaining12,
      ownedJokers: [],
    });
    expect(poolEligible).toContain('phonetic');
    expect(poolEligible).not.toContain('etymology');

    // Verify Reroll ($2) enforces the exact same anti-dead-card filter
    const run = {
      ...createInitialRunState(makeMockTodayQueue(remaining10)),
      gold: 10,
    };
    const shop = createShopState({
      unlockedModes: ['mcq', 'dictation', 'cloze'],
      remainingRunQueue: remaining10,
      ownedJokers: [],
    });
    const rerolled = rerollShop(
      run,
      shop,
      { unlockedModes: ['mcq', 'dictation', 'cloze'], remainingRunQueue: remaining10 },
      { rng: () => 0.1 },
    );
    expect(rerolled.ok).toBe(true);
    expect(rerolled.runState.gold).toBe(8);
    expect(rerolled.shopState.rerollCount).toBe(1);
    expect(rerolled.shopState.offers).not.toContain('phonetic');
    expect(rerolled.shopState.offers).not.toContain('etymology');
  });

  it('enforces 5-slot cap, gold balance, and supports selling to free a slot', () => {
    let run = {
      ...createInitialRunState(makeMockTodayQueue([])),
      gold: 20,
      jokers: ['phonetic', 'etymology', 'scholar', 'safety_net', 'high_streak'],
    };
    const shop = { offers: ['scholar' as const], rerollCost: 2, rerollCount: 0 };

    // Already owned / full slots
    const fullAttempt = buyJoker(
      { ...run, jokers: ['a', 'b', 'c', 'd', 'e'] },
      shop,
      'scholar',
    );
    expect(fullAttempt.ok).toBe(false);
    expect(fullAttempt.error).toBe('SLOTS_FULL');

    // Sell scholar to free a slot and gain $2
    const sold = sellJoker(run, 'scholar');
    expect(sold.ok).toBe(true);
    expect(sold.goldGained).toBe(2);
    expect(sold.runState.jokers).not.toContain('scholar');
    expect(sold.runState.gold).toBe(22);

    // Insufficient gold reports exact shortfall
    const broke = buyJoker({ ...sold.runState, gold: 2 }, shop, 'scholar');
    expect(broke.ok).toBe(false);
    expect(broke.error).toBe('INSUFFICIENT_GOLD');
    expect(broke.goldShortfall).toBe(3);

    // Successful purchase
    const bought = buyJoker(sold.runState, shop, 'scholar');
    expect(bought.ok).toBe(true);
    expect(bought.runState.jokers).toContain('scholar');
    expect(bought.runState.gold).toBe(17);
    expect(bought.shopState.offers).not.toContain('scholar');
  });
});

describe('M2-M3 Cross-day protection & RunState persistence/recovery', () => {
  it('resumes saved RunState before 04:00 HKT and auto-settles + refreshes after 04:00 HKT rollover', async () => {
    const db = makeTestDb('cross_day_run');
    const profile = await ensureProfile(db);
    await db.profile.put({ ...profile, sprintStart: '2027-03-22' });

    const day1Start = new Date('2026-12-25T20:00:00+08:00'); // logicalDay = 2026-12-25
    const beforeRollover = new Date('2026-12-26T03:59:59+08:00'); // still logicalDay = 2026-12-25
    const afterRollover = new Date('2026-12-26T04:00:00+08:00'); // logicalDay = 2026-12-26

    const words = Array.from({ length: 5 }, (_, i) => makeWord(`w${i + 1}`, i + 1));
    await db.words.bulkPut(words);
    await db.cards.bulkPut(words.map((w) => createInitialCard(w.id, day1Start)));

    const runManager = createRunManager(db);
    const started = await runManager.startDailyRun({ now: day1Start, seed: 'day1-seed' });
    expect(started.logicalDay).toBe('2026-12-25');

    // Simulate mid-run progress persisted to Dexie
    await runManager.saveRunState({
      ...started,
      currentScore: 120,
      gold: 6,
      bestCombo: 4,
      jokers: ['scholar'],
      wordsAnswered: 3,
    });

    // At 03:59 HKT -> resumes exact saved run
    const resumed = await runManager.resumeOrRefreshRun({ now: beforeRollover });
    expect(resumed.resumed).toBe(true);
    expect(resumed.settledPreviousRun).toBeNull();
    expect(resumed.runState.currentScore).toBe(120);
    expect(resumed.runState.jokers).toEqual(['scholar']);

    // At 04:00 HKT -> automatically settles old run and creates today's fresh run
    const refreshed = await runManager.resumeOrRefreshRun({ now: afterRollover });
    expect(refreshed.resumed).toBe(false);
    expect(refreshed.settledPreviousRun).not.toBeNull();
    expect(refreshed.settledPreviousRun!.logicalDay).toBe('2026-12-25');
    expect(refreshed.settledPreviousRun!.currentScore).toBe(120);
    expect(refreshed.settledPreviousRun!.gold).toBe(6);
    expect(refreshed.settledPreviousRun!.bestCombo).toBe(4);
    expect(refreshed.runState.logicalDay).toBe('2026-12-26');
    expect(refreshed.runState.currentScore).toBe(0);
    expect(refreshed.runState.jokers).toEqual([]);
  });
});
