import { State } from 'ts-fsrs';
import type { Card, MasteryLevel, QuestionMode } from '../types';

/**
 * Maps a card to its mastery tier:
 * - knownSkipped === true -> immediately 'Crown'
 * - Unlearned (reps === 0 && state === New) -> 'Egg'
 * - stability < 3 days -> 'Hatchling'
 * - 3 <= stability < 10 days -> 'Chick'
 * - 10 <= stability < 30 days -> 'Eagle'
 * - stability >= 30 days -> 'Crown'
 */
export function getMasteryLevel(
  card: Pick<Card, 'fsrs' | 'knownSkipped'> | null | undefined,
): MasteryLevel {
  if (!card) {
    return 'Egg';
  }
  if (card.knownSkipped === true) {
    return 'Crown';
  }
  if (card.fsrs.reps === 0 && card.fsrs.state === State.New) {
    return 'Egg';
  }
  const stability = card.fsrs.stability;
  if (stability < 3) {
    return 'Hatchling';
  }
  if (stability < 10) {
    return 'Chick';
  }
  if (stability < 30) {
    return 'Eagle';
  }
  return 'Crown';
}

/**
 * Returns the allowed question modes for a mastery level:
 * - Egg: preview + delayed MCQ
 * - Hatchling: MCQ only
 * - Chick: MCQ + Dictation
 * - Eagle: Dictation + Cloze
 * - Crown: all review modes unlocked (MCQ, Dictation, Cloze)
 */
export function getAllowedModes(level: MasteryLevel): QuestionMode[] {
  switch (level) {
    case 'Egg':
      return ['preview', 'mcq'];
    case 'Hatchling':
      return ['mcq'];
    case 'Chick':
      return ['mcq', 'dictation'];
    case 'Eagle':
      return ['dictation', 'cloze'];
    case 'Crown':
      return ['mcq', 'dictation', 'cloze'];
  }
}

export interface CalcXpParams {
  correct: boolean;
  mode: QuestionMode;
  isDelayedNew?: boolean;
  isPostQueuePractice?: boolean;
  /** Interval in days (e.g. card.fsrs.scheduled_days or stability) for >= 21d bonus. */
  intervalDays?: number;
}

/**
 * Calculates XP for a single answer:
 * - Wrong answer: 0 (never deducts XP)
 * - Post-queue practice: 0 XP
 * - Preview: 0 XP
 * - New word delayed recall pass: +5 base
 * - Due review: +10 base
 * - Interval >= 21 days: +30 base
 * - Dictation / Cloze: x1.5 multiplier (rounded)
 */
export function calcXp(params: CalcXpParams): number {
  const {
    correct,
    mode,
    isDelayedNew = false,
    isPostQueuePractice = false,
    intervalDays = 0,
  } = params;

  if (!correct || isPostQueuePractice || mode === 'preview') {
    return 0;
  }

  let baseXp: number;
  if (isDelayedNew) {
    baseXp = 5;
  } else if (intervalDays >= 21) {
    baseXp = 30;
  } else {
    baseXp = 10;
  }

  const multiplier = mode === 'dictation' || mode === 'cloze' ? 1.5 : 1;
  return Math.round(baseXp * multiplier);
}

/**
 * Derives player level from total XP (100 XP per level floor curve, starting at Level 1).
 */
export function calcLevelFromXp(xp: number): number {
  return Math.max(1, Math.floor(Math.max(0, xp) / 100) + 1);
}
