import type {
  BossTwist,
  Card,
  CardEnhancement,
  JokerId,
  QuestionMode,
  ScoreBreakdown,
  ScoreStep,
} from '../../types';
import { getMasteryLevel } from '../mastery';
import {
  HIGH_STREAK_MIN_COMBO,
  isJokerId,
  JOKER_CATALOG,
  SCHOLAR_MIN_INTERVAL_DAYS,
} from './jokers';

export const BASE_CHIPS_BY_MODE: Readonly<Record<QuestionMode, number>> = {
  preview: 0,
  mcq: 10,
  dictation: 25,
  cloze: 40,
};

export const FOIL_BONUS_CHIPS = 50;
export const POLYCHROME_MULT_FACTOR = 1.5;
export const MAX_INTERVAL_BONUS_CHIPS = 30;
export const MAX_COMBO_BASE_MULT_BONUS = 5;
export const BOSS_NO_HINTS_MULT_BONUS = 2;

/**
 * Resolves the Crown card enhancement ('foil' | 'polychrome' | 'none').
 * Only cards with MasteryLevel === 'Crown' receive Foil or Polychrome enhancement:
 * - Crown + (rarity === 'legendary' || shiny) -> 'polychrome' (×1.5 Mult)
 * - Crown otherwise -> 'foil' (+50 Chips)
 * - Non-Crown -> 'none'
 */
export function resolveCardEnhancement(
  card: Pick<Card, 'fsrs' | 'knownSkipped' | 'shiny' | 'rarity'> | null | undefined,
): CardEnhancement {
  if (!card) {
    return 'none';
  }
  if (getMasteryLevel(card) !== 'Crown') {
    return 'none';
  }
  if (card.rarity === 'legendary' || card.shiny) {
    return 'polychrome';
  }
  return 'foil';
}

export interface EvaluateScoreInput {
  mode: QuestionMode;
  correct: boolean;
  /** Current combo count AFTER incrementing for a correct answer (or current combo before wrong answer). */
  combo: number;
  /** FSRS interval in days (e.g. scheduled_days or stability). */
  intervalDays?: number;
  /** Optional Card to derive Crown Foil/Polychrome enhancement automatically. */
  card?: Pick<Card, 'fsrs' | 'knownSkipped' | 'shiny' | 'rarity'> | null;
  /** Explicit enhancement override (takes precedence over `card` if provided). */
  enhancement?: CardEnhancement;
  /** Active Jokers in exact left-to-right slot order. */
  jokers: ReadonlyArray<string>;
  /** Whether Safety Net has already been consumed in the current blind. */
  safetyNetUsedInBlind?: boolean;
  /** Optional fair Boss Blind twist (e.g. 'no_hints_bonus' grants +2 Mult when no hint was used). */
  bossTwist?: BossTwist;
  /** Whether a hint was used on this question (relevant for 'no_hints_bonus' Boss Twist). */
  usedHint?: boolean;
}

/**
 * Evaluates Chips × Mult for a single hand/question with left-to-right Joker triggers
 * and produces an ordered `steps` array for frontend animation synchronization.
 *
 * Non-punitive guarantees:
 * - Wrong answers ALWAYS produce totalScore = 0 (never negative, never deducts score).
 * - Preview mode ALWAYS produces totalScore = 0.
 * - Safety Net preserves combo on the first wrong answer of a blind.
 */
export function evaluateHandScore(input: EvaluateScoreInput): ScoreBreakdown {
  const {
    mode,
    correct,
    combo,
    intervalDays = 0,
    card,
    jokers,
    safetyNetUsedInBlind = false,
    bossTwist = 'none',
    usedHint = false,
  } = input;

  const enhancement: CardEnhancement = input.enhancement ?? resolveCardEnhancement(card);
  const validJokers: JokerId[] = jokers.filter(isJokerId);

  if (mode === 'preview') {
    return {
      mode,
      correct,
      enhancement: 'none',
      baseChips: 0,
      intervalBonusChips: 0,
      finalChips: 0,
      finalMult: 1,
      totalScore: 0,
      steps: [],
      safetyNetTriggered: false,
    };
  }

  if (!correct) {
    const hasSafetyNet = validJokers.includes('safety_net') && !safetyNetUsedInBlind;
    const steps: ScoreStep[] = [];
    if (hasSafetyNet) {
      steps.push({
        source: 'safety_net',
        label: `${JOKER_CATALOG.safety_net.name}: Combo Preserved`,
        kind: 'joker',
        runningChips: 0,
        runningMult: 1,
      });
    }
    return {
      mode,
      correct: false,
      enhancement,
      baseChips: 0,
      intervalBonusChips: 0,
      finalChips: 0,
      finalMult: 1,
      totalScore: 0,
      steps,
      safetyNetTriggered: hasSafetyNet,
    };
  }

  const steps: ScoreStep[] = [];
  const baseChips = BASE_CHIPS_BY_MODE[mode];
  const intervalBonusChips = Math.min(
    MAX_INTERVAL_BONUS_CHIPS,
    Math.max(0, Math.floor(intervalDays)),
  );

  let runningChips = baseChips;
  let runningMult = 1;

  // 1. Base mode chips
  steps.push({
    source: `mode:${mode}`,
    label: `${mode.toUpperCase()} Base`,
    kind: 'base',
    chipsDelta: baseChips,
    runningChips,
    runningMult,
  });

  // 2. FSRS interval bonus chips
  if (intervalBonusChips > 0) {
    runningChips += intervalBonusChips;
    steps.push({
      source: 'fsrs:interval',
      label: `FSRS Interval (${Math.floor(intervalDays)}d)`,
      kind: 'interval',
      chipsDelta: intervalBonusChips,
      runningChips,
      runningMult,
    });
  }

  // 3. Crown card enhancement (Foil +50 Chips, Polychrome ×1.5 Mult)
  if (enhancement === 'foil') {
    runningChips += FOIL_BONUS_CHIPS;
    steps.push({
      source: 'enhancement:foil',
      label: 'Crown Foil',
      kind: 'enhancement',
      chipsDelta: FOIL_BONUS_CHIPS,
      runningChips,
      runningMult,
    });
  } else if (enhancement === 'polychrome') {
    runningMult = Number((runningMult * POLYCHROME_MULT_FACTOR).toFixed(2));
    steps.push({
      source: 'enhancement:polychrome',
      label: 'Crown Polychrome',
      kind: 'enhancement',
      multFactor: POLYCHROME_MULT_FACTOR,
      runningChips,
      runningMult,
    });
  }

  // 4. Combo Mult bonus (combo 2+ adds +1 Mult per streak step up to +5)
  const comboMultBonus = Math.min(MAX_COMBO_BASE_MULT_BONUS, Math.max(0, combo - 1));
  if (comboMultBonus > 0) {
    runningMult = Number((runningMult + comboMultBonus).toFixed(2));
    steps.push({
      source: 'combo',
      label: `${combo}x Combo`,
      kind: 'combo',
      multDelta: comboMultBonus,
      runningChips,
      runningMult,
    });
  }

  // 4b. Fair Boss Twist bonus (non-punitive: e.g. No Hints Bonus grants +2 Mult)
  if (bossTwist === 'no_hints_bonus' && !usedHint) {
    runningMult = Number((runningMult + BOSS_NO_HINTS_MULT_BONUS).toFixed(2));
    steps.push({
      source: 'boss_twist:no_hints_bonus',
      label: 'Boss Twist: No Hints Bonus',
      kind: 'enhancement',
      multDelta: BOSS_NO_HINTS_MULT_BONUS,
      runningChips,
      runningMult,
    });
  }

  // 5. Evaluate Jokers strictly left-to-right
  for (const jokerId of validJokers) {
    switch (jokerId) {
      case 'phonetic':
        if (mode === 'dictation') {
          runningMult = Number((runningMult + 3).toFixed(2));
          steps.push({
            source: 'phonetic',
            label: JOKER_CATALOG.phonetic.name,
            kind: 'joker',
            multDelta: 3,
            runningChips,
            runningMult,
          });
        }
        break;

      case 'etymology':
        if (mode === 'cloze') {
          runningMult = Number((runningMult * 1.5).toFixed(2));
          steps.push({
            source: 'etymology',
            label: JOKER_CATALOG.etymology.name,
            kind: 'joker',
            multFactor: 1.5,
            runningChips,
            runningMult,
          });
        }
        break;

      case 'scholar':
        if (intervalDays >= SCHOLAR_MIN_INTERVAL_DAYS) {
          runningChips += 40;
          steps.push({
            source: 'scholar',
            label: JOKER_CATALOG.scholar.name,
            kind: 'joker',
            chipsDelta: 40,
            runningChips,
            runningMult,
          });
        }
        break;

      case 'high_streak':
        if (combo >= HIGH_STREAK_MIN_COMBO) {
          runningMult = Number((runningMult * 2).toFixed(2));
          steps.push({
            source: 'high_streak',
            label: JOKER_CATALOG.high_streak.name,
            kind: 'joker',
            multFactor: 2,
            runningChips,
            runningMult,
          });
        }
        break;

      case 'safety_net':
        // Passive defensive joker; triggers on wrong answer, no-op on correct answer.
        break;
    }
  }

  const totalScore = Math.round(runningChips * runningMult);

  return {
    mode,
    correct: true,
    enhancement,
    baseChips,
    intervalBonusChips,
    finalChips: runningChips,
    finalMult: runningMult,
    totalScore,
    steps,
    safetyNetTriggered: false,
  };
}
