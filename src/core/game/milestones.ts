import type {
  BlindPlan,
  BossTwist,
  Card,
  ExamMilestonePhase,
  ExamMilestoneState,
  Profile,
  QueueItem,
  RunState,
  Word,
  TodayQueueResult,
} from '../../types';
import { addLogicalDays, diffLogicalDays, getLogicalDay } from '../date';
import { isCardUnlearned } from '../countdown';
import { getMasteryLevel } from '../mastery';
import {
  buildTodayQueue,
  compareCardWeakness,
  createInitialCard,
  pickDefaultModeForCard,
} from '../scheduler';
import { calcTargetScore } from './blinds';
import { createRunFromBlinds } from './planning';

export const SHINY_ELIGIBLE_MIN_INTERVAL_DAYS = 21;
export const SHINY_ROLL_CHANCE = 0.05;
export const ULTIMATE_BOSS_MAX_WORDS = 18;
export const ULTIMATE_BOSS_GOLD_REWARD = 15;
export const ULTIMATE_BOSS_SOFT_CLEAR_GOLD = 7;
export const PAPER4_DEFAULT_TAG = 'Speaking';

/**
 * Computes the exact HKDSE 2027 milestone phase and countdowns from editable Profile dates:
 * - paper4Start .. paper4End (default 2027-03-09 to 2027-03-18): Paper 4 Speaking tag sprint
 * - sprintStart .. examDate - 2 (default 2027-03-22 to 2027-04-07): Sprint Mode (newPerDay = 0, weakness-first)
 * - examDate - 1 (default 2027-04-08): Ultimate Boss Blind event
 * - examDate (default 2027-04-09): Written Exam Day (Paper 1 & Paper 2)
 */
export function getExamMilestoneState(
  profile: Pick<Profile, 'paper4Start' | 'paper4End' | 'sprintStart' | 'examDate'>,
  now: Date = new Date(),
): ExamMilestoneState {
  const logicalDay = getLogicalDay(now);
  const ultimateBossDate = addLogicalDays(profile.examDate, -1);

  const daysUntilPaper4 = diffLogicalDays(logicalDay, profile.paper4Start);
  const daysUntilSprint = diffLogicalDays(logicalDay, profile.sprintStart);
  const daysUntilUltimateBoss = diffLogicalDays(logicalDay, ultimateBossDate);
  const daysUntilExam = diffLogicalDays(logicalDay, profile.examDate);

  const isPaper4Period =
    diffLogicalDays(profile.paper4Start, logicalDay) >= 0 &&
    diffLogicalDays(logicalDay, profile.paper4End) >= 0;
  const isUltimateBossDay = logicalDay === ultimateBossDate;
  const isSprintPeriod =
    diffLogicalDays(profile.sprintStart, logicalDay) >= 0 &&
    diffLogicalDays(logicalDay, profile.examDate) >= 0;

  let phase: ExamMilestonePhase;
  let label: string;
  let recommendedTags: string[] = [];

  if (daysUntilExam < 0) {
    phase = 'post_exam';
    label = 'Post-Exam Maintenance';
  } else if (daysUntilExam === 0) {
    phase = 'exam_day';
    label = 'HKDSE Paper 1 & 2 Exam Day';
  } else if (isUltimateBossDay) {
    phase = 'ultimate_boss';
    label = 'Ultimate Boss Blind Eve';
  } else if (isSprintPeriod) {
    phase = 'sprint';
    label = 'Final Sprint (Weakness-First)';
  } else if (isPaper4Period) {
    phase = 'paper4_speaking';
    label = 'Paper 4 Speaking Sprint';
    recommendedTags = [PAPER4_DEFAULT_TAG];
  } else if (diffLogicalDays(profile.paper4End, logicalDay) > 0 && daysUntilSprint > 0) {
    phase = 'pre_sprint';
    label = 'Pre-Sprint Consolidation';
  } else {
    phase = 'regular';
    label = 'Daily DSE Training';
  }

  return {
    logicalDay,
    phase,
    daysUntilPaper4,
    daysUntilSprint,
    daysUntilUltimateBoss,
    daysUntilExam,
    ultimateBossDate,
    isPaper4Period,
    isSprintPeriod,
    isUltimateBossDay,
    recommendedTags,
    label,
  };
}

export interface Paper4SpeakingSummary {
  tag: string;
  totalSpeakingWords: number;
  masteredCount: number;
  readinessPercent: number;
  queue: ReturnType<typeof buildTodayQueue>;
}

/**
 * Builds the Paper 4 Speaking tag-filtered sprint queue (2027-03-09 to 2027-03-18)
 * along with Speaking vocabulary readiness stats.
 */
export function buildPaper4SpeakingSprint(params: {
  words: Word[];
  cards: Card[];
  profile: Profile;
  speakingTag?: string;
  now?: Date;
}): Paper4SpeakingSummary {
  const { words, cards, profile, speakingTag = PAPER4_DEFAULT_TAG, now = new Date() } = params;
  const tagLower = speakingTag.trim().toLowerCase();

  const speakingWords = words.filter((w) =>
    w.tags.some((t) => t.trim().toLowerCase() === tagLower),
  );
  const cardMap = new Map(cards.map((c) => [c.wordId, c]));

  let masteredCount = 0;
  for (const w of speakingWords) {
    const level = getMasteryLevel(cardMap.get(w.id));
    if (level === 'Eagle' || level === 'Crown') {
      masteredCount += 1;
    }
  }

  const queue = buildTodayQueue({
    words,
    cards,
    profile,
    options: { tags: [speakingTag], now },
  });

  const totalSpeakingWords = speakingWords.length;
  const readinessPercent =
    totalSpeakingWords === 0 ? 100 : Math.round((masteredCount / totalSpeakingWords) * 100);

  return {
    tag: speakingTag,
    totalSpeakingWords,
    masteredCount,
    readinessPercent,
    queue,
  };
}

/**
 * Builds a weakness-first reinforcement queue for Sprint Mode (from 2027-03-22 onward):
 * - Excludes `knownSkipped` cards
 * - Prioritizes learned cards with lowest stability / highest lapses
 * - Useful both for regular Sprint daily reviews (where newPerDay = 0) and optional weakest-word drills
 */
export function buildSprintWeakestQueue(params: {
  words: Word[];
  cards: Card[];
  limit?: number;
  now?: Date;
}): QueueItem[] {
  const { words, cards, limit = 20, now = new Date() } = params;
  const wordById = new Map(words.map((w) => [w.id, w]));
  const cardByWordId = new Map(cards.map((c) => [c.wordId, c]));

  const learnedCandidates: Card[] = [];
  for (const word of words) {
    const card = cardByWordId.get(word.id) ?? createInitialCard(word.id, now);
    if (card.knownSkipped === true) {
      continue;
    }
    if (!isCardUnlearned(card)) {
      learnedCandidates.push(card);
    }
  }

  learnedCandidates.sort(compareCardWeakness);

  return learnedCandidates.slice(0, Math.max(0, limit)).map((card) => ({
    wordId: card.wordId,
    kind: 'due',
    mode: pickDefaultModeForCard(card, wordById.get(card.wordId)),
  }));
}

/**
 * Builds the Ultimate Boss Blind (scheduled for examDate - 1, default 2027-04-08,
 * or triggerable anytime for rehearsal):
 * - Selects the weakest learned words (lowest stability / highest lapses), falling back to
 *   available non-skipped words if fewer learned words exist.
 * - Applies a fair, non-punitive Boss twist (default `'no_hints_bonus'`).
 */
export function buildUltimateBossBlind(params: {
  words: Word[];
  cards: Card[];
  maxWords?: number;
  bossTwist?: BossTwist;
  now?: Date;
}): BlindPlan {
  const {
    words,
    cards,
    maxWords = ULTIMATE_BOSS_MAX_WORDS,
    bossTwist = 'no_hints_bonus',
    now = new Date(),
  } = params;

  const wordById = new Map(words.map((w) => [w.id, w]));
  const cardByWordId = new Map(cards.map((c) => [c.wordId, c]));

  const learned: Card[] = [];
  const fallbackUnlearned: Card[] = [];

  for (const word of words) {
    const card = cardByWordId.get(word.id) ?? createInitialCard(word.id, now);
    if (card.knownSkipped === true) {
      continue;
    }
    if (isCardUnlearned(card)) {
      fallbackUnlearned.push(card);
    } else {
      learned.push(card);
    }
  }

  learned.sort(compareCardWeakness);
  const selectedCards = [...learned, ...fallbackUnlearned].slice(0, Math.max(0, maxWords));

  const items: QueueItem[] = selectedCards.map((card) => {
    const word = wordById.get(card.wordId);
    const defaultMode = pickDefaultModeForCard(card, word);
    // Ultimate Boss never shows unscored preview; unlearned fallback uses MCQ
    const mode = defaultMode === 'preview' ? 'mcq' : defaultMode;
    return {
      wordId: card.wordId,
      kind: 'due',
      mode,
    };
  });

  return makeUltimateBossPlan(items, bossTwist);
}

function makeUltimateBossPlan(items: QueueItem[], bossTwist: BossTwist): BlindPlan {
  const targetScore = calcTargetScore(items, 'boss');

  return {
    blindIndex: 0,
    blindType: 'boss',
    label: 'Ultimate Boss Blind',
    items,
    targetScore,
    baseRewardGold: ULTIMATE_BOSS_GOLD_REWARD,
    softClearGold: ULTIMATE_BOSS_SOFT_CLEAR_GOLD,
    isUltimateBoss: true,
    bossTwist,
  };
}

/**
 * Creates a standalone RunState for the Ultimate Boss Blind event (2027-04-08).
 */
export function createUltimateBossRunState(params: {
  words: Word[];
  cards: Card[];
  now?: Date;
  seed?: string;
  bossTwist?: BossTwist;
  maxWords?: number;
}): RunState {
  const now = params.now ?? new Date();
  const logicalDay = getLogicalDay(now);
  const bossPlan = buildUltimateBossBlind({
    words: params.words,
    cards: params.cards,
    maxWords: params.maxWords,
    bossTwist: params.bossTwist,
    now,
  });

  return createRunFromBlinds(logicalDay, bossPlan.items.length ? [bossPlan] : [], {
    seed: params.seed ?? `${logicalDay}-ultimate-boss`,
  });
}

/**
 * The scheduled event must respect tags, the daily cap, earlier answers and
 * the sprint freeze on new words. Unlike rehearsal, it never pads the round
 * with new or not-yet-due cards. buildTodayQueue already sorts by weakness.
 */
export function buildDailyQueue(params: Parameters<typeof buildTodayQueue>[0]): TodayQueueResult {
  const queue = buildTodayQueue(params);
  if (queue.logicalDay !== addLogicalDays(params.profile.examDate, -1)) return queue;
  const items = queue.dueQueue.slice(0, ULTIMATE_BOSS_MAX_WORDS);
  return {
    ...queue,
    isSprint: true,
    dueQueue: items,
    cappedDueCount: items.length,
    batchQueue: items,
    newQueue: [],
    newPerDay: 0,
    ultimateBoss: items.length ? makeUltimateBossPlan(items, 'no_hints_bonus') : undefined,
  };
}

/**
 * Rolls the 5% Shiny cosmetic upgrade on correct reviews with FSRS interval >= 21 days.
 * Pure helper with injectable RNG for deterministic unit testing.
 */
export function rollShinyUpgrade(params: {
  card: Card;
  correct: boolean;
  intervalDays: number;
  rng?: () => number;
}): { card: Card; becameShiny: boolean } {
  const { card, correct, intervalDays, rng = Math.random } = params;
  if (!correct || card.shiny || intervalDays < SHINY_ELIGIBLE_MIN_INTERVAL_DAYS) {
    return { card, becameShiny: false };
  }
  const hit = rng() < SHINY_ROLL_CHANCE;
  if (!hit) {
    return { card, becameShiny: false };
  }
  return {
    card: {
      ...card,
      shiny: true,
    },
    becameShiny: true,
  };
}
