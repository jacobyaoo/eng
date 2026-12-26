import { describe, expect, it } from 'vitest';
import { createEmptyCard, State } from 'ts-fsrs';
import { getLogicalDay, isRunStateStale } from '../src/core/date';
import { validateRunStateLogicalDay } from '../src/core/engine';
import {
  calcNewPerDay,
  countUnlearnedCards,
  getIdealLearnedCount,
  isSprintPeriod,
} from '../src/core/countdown';
import { calcXp, getAllowedModes, getMasteryLevel } from '../src/core/mastery';
import type { Card } from '../src/types';

describe('Case 1: 03:59 / 04:00 HKT logical day boundary & RunState staleness', () => {
  it('rolls over at exactly 04:00 HKT (03:59 -> previous day, 04:00 -> current day)', () => {
    const beforeRollover = new Date('2026-12-26T03:59:59+08:00');
    const atRollover = new Date('2026-12-26T04:00:00+08:00');

    expect(getLogicalDay(beforeRollover)).toBe('2026-12-25');
    expect(getLogicalDay(atRollover)).toBe('2026-12-26');
  });

  it('detects stale RunState when logicalDay !== getLogicalDay(now)', () => {
    const beforeRollover = new Date('2026-12-26T03:59:59+08:00');
    const atRollover = new Date('2026-12-26T04:00:00+08:00');

    const runState = { logicalDay: '2026-12-25' };

    expect(isRunStateStale(runState, beforeRollover)).toBe(false);
    expect(isRunStateStale(runState, atRollover)).toBe(true);

    const validation = validateRunStateLogicalDay(runState, atRollover);
    expect(validation).toEqual({
      valid: false,
      isStale: true,
      expectedLogicalDay: '2026-12-26',
      actualLogicalDay: '2026-12-25',
    });
  });
});

describe('Case 10: countdown calcNewPerDay edge cases & sprint helpers', () => {
  it('returns 0 when daysUntilSprint <= 0 or unlearnedCount === 0 without division by zero', () => {
    expect(calcNewPerDay(500, 0)).toBe(0);
    expect(calcNewPerDay(500, -10)).toBe(0);
    expect(calcNewPerDay(0, 30)).toBe(0);
    expect(calcNewPerDay(-5, 30)).toBe(0);
  });

  it('clamps ceil(unlearnedCount / daysUntilSprint) to [5, 40]', () => {
    expect(calcNewPerDay(10, 100)).toBe(5);
    expect(calcNewPerDay(100, 10)).toBe(10);
    expect(calcNewPerDay(1000, 5)).toBe(40);
  });

  it('excludes knownSkipped === true cards from unlearnedCount', () => {
    const cards: Card[] = [
      { wordId: 'w1', fsrs: createEmptyCard(), lastLoggedDay: null, knownSkipped: false, shiny: false, rarity: 'common' },
      { wordId: 'w2', fsrs: createEmptyCard(), lastLoggedDay: null, knownSkipped: true, shiny: false, rarity: 'common' },
      { wordId: 'w3', fsrs: createEmptyCard(), lastLoggedDay: null, shiny: false, rarity: 'common' },
    ];
    expect(countUnlearnedCards(cards)).toBe(2);
  });

  it('computes sprint period and ideal learned count', () => {
    expect(isSprintPeriod('2027-03-22', '2027-04-09', new Date('2027-03-21T12:00:00+08:00'))).toBe(false);
    expect(isSprintPeriod('2027-03-22', '2027-04-09', new Date('2027-03-22T04:00:00+08:00'))).toBe(true);
    expect(
      getIdealLearnedCount({
        totalWords: 1000,
        startDay: '2027-01-01',
        sprintStart: '2027-01-11',
        now: new Date('2027-01-06T12:00:00+08:00'),
      }),
    ).toBe(500);
  });
});

describe('Mastery levels, allowed modes, and XP rules', () => {
  it('maps stability tiers and knownSkipped override accurately', () => {
    const makeCard = (stability: number, reps: number, knownSkipped = false): Card => ({
      wordId: 'w',
      fsrs: { ...createEmptyCard(), stability, reps, state: reps > 0 ? State.Review : State.New },
      lastLoggedDay: null,
      knownSkipped,
      shiny: false,
      rarity: 'common',
    });

    expect(getMasteryLevel(makeCard(0, 0, true))).toBe('Crown');
    expect(getMasteryLevel(makeCard(0, 0, false))).toBe('Egg');
    expect(getMasteryLevel(makeCard(2.9, 1))).toBe('Hatchling');
    expect(getMasteryLevel(makeCard(3.0, 2))).toBe('Chick');
    expect(getMasteryLevel(makeCard(9.9, 3))).toBe('Chick');
    expect(getMasteryLevel(makeCard(10.0, 4))).toBe('Eagle');
    expect(getMasteryLevel(makeCard(30.0, 5))).toBe('Crown');

    expect(getAllowedModes('Egg')).toEqual(['preview', 'mcq']);
    expect(getAllowedModes('Hatchling')).toEqual(['mcq']);
    expect(getAllowedModes('Chick')).toEqual(['mcq', 'dictation']);
    expect(getAllowedModes('Eagle')).toEqual(['dictation', 'cloze']);
    expect(getAllowedModes('Crown')).toEqual(['mcq', 'dictation', 'cloze']);
  });

  it('calculates XP with multipliers, post-queue zero, and no wrong penalty', () => {
    expect(calcXp({ correct: true, mode: 'mcq', isDelayedNew: true })).toBe(5);
    expect(calcXp({ correct: true, mode: 'mcq', intervalDays: 5 })).toBe(10);
    expect(calcXp({ correct: true, mode: 'dictation', intervalDays: 5 })).toBe(15);
    expect(calcXp({ correct: true, mode: 'cloze', intervalDays: 21 })).toBe(45);
    expect(calcXp({ correct: true, mode: 'cloze', intervalDays: 21, isPostQueuePractice: true })).toBe(0);
    expect(calcXp({ correct: false, mode: 'cloze', intervalDays: 30 })).toBe(0);
  });
});
