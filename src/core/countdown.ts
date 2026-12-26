import { State } from 'ts-fsrs';
import type { Card } from '../types';
import { diffLogicalDays, getLogicalDay } from './date';

export const MIN_NEW_PER_DAY = 5;
export const MAX_NEW_PER_DAY = 40;

/**
 * Calculates daily new word quota:
 * clamp(ceil(unlearnedCount / daysUntilSprint), 5, 40)
 * Returns 0 when daysUntilSprint <= 0 or unlearnedCount <= 0 (safe against division by zero).
 */
export function calcNewPerDay(unlearnedCount: number, daysUntilSprint: number): number {
  if (unlearnedCount <= 0 || daysUntilSprint <= 0) {
    return 0;
  }
  const raw = Math.ceil(unlearnedCount / daysUntilSprint);
  return Math.min(MAX_NEW_PER_DAY, Math.max(MIN_NEW_PER_DAY, raw));
}

/**
 * Returns whether a card counts as unlearned (excludes knownSkipped === true).
 */
export function isCardUnlearned(card: Pick<Card, 'fsrs' | 'knownSkipped'>): boolean {
  if (card.knownSkipped === true) {
    return false;
  }
  return card.fsrs.reps === 0 && card.fsrs.state === State.New;
}

/**
 * Counts unlearned cards, strictly excluding any card with knownSkipped === true.
 */
export function countUnlearnedCards(cards: ReadonlyArray<Pick<Card, 'fsrs' | 'knownSkipped'>>): number {
  let count = 0;
  for (const card of cards) {
    if (isCardUnlearned(card)) {
      count += 1;
    }
  }
  return count;
}

/**
 * Number of logical days from today (HKT 04:00 rollover) until sprintStart.
 */
export function getDaysUntilSprint(sprintStart: string, now: Date = new Date()): number {
  return diffLogicalDays(getLogicalDay(now), sprintStart);
}

/**
 * Number of logical days from today (HKT 04:00 rollover) until examDate.
 */
export function getDaysUntilExam(examDate: string, now: Date = new Date()): number {
  return diffLogicalDays(getLogicalDay(now), examDate);
}

/**
 * Returns true if today (logical day) is within the sprint period [sprintStart, examDate].
 */
export function isSprintPeriod(
  sprintStart: string,
  examDate: string,
  now: Date = new Date(),
): boolean {
  const today = getLogicalDay(now);
  return diffLogicalDays(sprintStart, today) >= 0 && diffLogicalDays(today, examDate) >= 0;
}

/**
 * Computes the ideal cumulative number of learned words by today along a linear pace
 * from `startDay` to `sprintStart`.
 */
export function getIdealLearnedCount(params: {
  totalWords: number;
  startDay: string;
  sprintStart: string;
  now?: Date;
}): number {
  const { totalWords, startDay, sprintStart, now = new Date() } = params;
  if (totalWords <= 0) {
    return 0;
  }
  const today = getLogicalDay(now);
  const totalSpan = diffLogicalDays(startDay, sprintStart);
  if (totalSpan <= 0) {
    return diffLogicalDays(startDay, today) >= 0 ? totalWords : 0;
  }
  const elapsed = diffLogicalDays(startDay, today);
  if (elapsed <= 0) {
    return 0;
  }
  if (elapsed >= totalSpan) {
    return totalWords;
  }
  return Math.min(totalWords, Math.round((totalWords * elapsed) / totalSpan));
}
