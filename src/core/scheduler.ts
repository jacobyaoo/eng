import { hasCloze } from './questions';
import {
  createEmptyCard,
  fsrs,
  generatorParameters,
  Rating,
  State,
  type FSRS,
  type Grade,
} from 'ts-fsrs';
import type {
  AllowedFsrsRating,
  Card,
  DelayedNewQueueItem,
  Profile,
  QuestionMode,
  QueueItem,
  QueueOptions,
  Review,
  ReviewMode,
  TodayQueueResult,
  Word,
} from '../types';
import { calcNewPerDay, countUnlearnedCards, getDaysUntilSprint, isCardUnlearned, isSprintPeriod } from './countdown';
import { getLogicalDay, getLogicalDayEnd } from './date';
import { getAllowedModes, getMasteryLevel } from './mastery';

/** Fixed FSRS maximum interval (40 days). Never bind to daysUntilExam to avoid pre-exam review avalanches. */
export const FIXED_MAXIMUM_INTERVAL = 40;
export const DEFAULT_REQUEST_RETENTION = 0.88;
export const MIN_REQUEST_RETENTION = 0.85;
export const MAX_REQUEST_RETENTION = 0.9;
export const DEFAULT_DAILY_REVIEW_CAP = 120;
export const DEFAULT_DELAYED_RECALL_MIN_GAP = 5;
export const DEFAULT_DELAYED_RECALL_MAX_GAP = 10;

export function clampRequestRetention(retention?: number): number {
  if (typeof retention !== 'number' || Number.isNaN(retention)) {
    return DEFAULT_REQUEST_RETENTION;
  }
  return Math.min(MAX_REQUEST_RETENTION, Math.max(MIN_REQUEST_RETENTION, retention));
}

/**
 * Creates a ts-fsrs scheduler instance with fixed maximum_interval = 40
 * and request_retention clamped to [0.85, 0.90] (default 0.88).
 */
export function createFsrsScheduler(requestRetention?: number): FSRS {
  const params = generatorParameters({
    request_retention: clampRequestRetention(requestRetention),
    maximum_interval: FIXED_MAXIMUM_INTERVAL,
    enable_fuzz: false,
  });
  return fsrs(params);
}

/**
 * Creates a fresh Card record for a wordId.
 */
export function createInitialCard(wordId: string, now: Date = new Date()): Card {
  return {
    wordId,
    fsrs: createEmptyCard(now),
    lastLoggedDay: null,
    knownSkipped: false,
    shiny: false,
    rarity: 'common',
  };
}

/**
 * Maps answer correctness + hint usage to allowed FSRS ratings (Easy is never used):
 * - wrong -> Rating.Again (1)
 * - correct with hint -> Rating.Hard (2)
 * - direct correct -> Rating.Good (3)
 */
export function mapAnswerToFsrsRating(correct: boolean, usedHint = false): AllowedFsrsRating {
  if (!correct) {
    return Rating.Again as AllowedFsrsRating;
  }
  if (usedHint) {
    return Rating.Hard as AllowedFsrsRating;
  }
  return Rating.Good as AllowedFsrsRating;
}

/**
 * Marks a card as already known (excluded from unlearned count and daily queue; mastery returns Crown).
 * Preserves underlying FSRS fields so restoreKnownCard can cleanly undo.
 */
export function markCardAsKnown(card: Card): Card {
  return {
    ...card,
    knownSkipped: true,
  };
}

/**
 * Restores a previously knownSkipped card back into the active learning pool.
 */
export function restoreKnownCard(card: Card): Card {
  return {
    ...card,
    knownSkipped: false,
  };
}

/**
 * Checks whether a card is due for review on the given logical day.
 */
export function isCardDue(card: Card, now: Date = new Date()): boolean {
  const day = getLogicalDay(now);
  return isDueBy(card, day, getLogicalDayEnd(day).getTime());
}

function isDueBy(card: Card, day: string, endMs: number): boolean {
  if (card.knownSkipped || isCardUnlearned(card) || card.lastLoggedDay === day) return false;
  const due = card.fsrs.due;
  return (due instanceof Date ? due.getTime() : new Date(due).getTime()) <= endMs;
}

/**
 * Weakness-first comparator used when due cards exceed dailyReviewCap:
 * 1. Lower stability first
 * 2. Higher lapses first
 * 3. Earlier due timestamp first
 */
export function compareCardWeakness(a: Card, b: Card): number {
  if (a.fsrs.stability !== b.fsrs.stability) {
    return a.fsrs.stability - b.fsrs.stability;
  }
  if (a.fsrs.lapses !== b.fsrs.lapses) {
    return b.fsrs.lapses - a.fsrs.lapses;
  }
  const dueA = a.fsrs.due instanceof Date ? a.fsrs.due.getTime() : new Date(a.fsrs.due).getTime();
  const dueB = b.fsrs.due instanceof Date ? b.fsrs.due.getTime() : new Date(b.fsrs.due).getTime();
  return dueA - dueB;
}

/**
 * Selects a default review mode for a due card based on its mastery level and word capabilities.
 */
export function pickDefaultModeForCard(card: Card, word?: Word): QuestionMode {
  const level = getMasteryLevel(card);
  const allowed = getAllowedModes(level);
  if (level === 'Egg') {
    return 'preview';
  }
  // Prefer highest unlocked mode that the word supports
  if (allowed.includes('cloze') && word && hasCloze(word)) {
    return 'cloze';
  }
  if (allowed.includes('dictation')) {
    return 'dictation';
  }
  return 'mcq';
}

/**
 * Builds today's study queue (pure function, no DB dependency):
 * - Applies optional `options.tags` filter
 * - Excludes `knownSkipped === true` cards
 * - Caps due reviews to `profile.dailyReviewCap` (default 120), sorting weakest-first when over cap
 * - Calculates new word quota via `calcNewPerDay` (excluding knownSkipped cards)
 * - Emits new words as `'preview'` items (unscored first sight; delayed MCQ managed by delayedNewQueue)
 */
export function buildTodayQueue(params: {
  words: Word[];
  cards: Card[];
  profile: Profile;
  options?: QueueOptions;
}): TodayQueueResult {
  const { words, cards, profile, options } = params;
  const now = options?.now ?? new Date();
  const logicalDay = getLogicalDay(now);
  const cap = profile.dailyReviewCap > 0 ? profile.dailyReviewCap : DEFAULT_DAILY_REVIEW_CAP;

  const endMs = getLogicalDayEnd(logicalDay).getTime();
  const filter = new Set((options?.tags ?? []).map((tag) => tag.trim().toLowerCase()).filter(Boolean));
  const cardByWordId = new Map<string, Card>();
  let alreadyReviewed = 0;
  for (const card of cards) {
    cardByWordId.set(card.wordId, card);
    // Only repeat reviews consume the daily cap. A first recall has reps = 1.
    if (card.lastLoggedDay === logicalDay && card.fsrs.reps > 1) alreadyReviewed++;
  }

  const wordById = new Map<string, Word>();
  const filteredWords: Word[] = [];
  for (const word of words) {
    wordById.set(word.id, word);
    if (!filter.size || word.tags.some((tag) => filter.has(tag.trim().toLowerCase()))) {
      filteredWords.push(word);
    }
  }

  // Ensure every filtered word has a virtual or existing card view
  const filteredCards: Card[] = filteredWords.map(
    (w) => cardByWordId.get(w.id) ?? createInitialCard(w.id, now),
  );

  // 1. Collect due cards and sort weakest-first
  const allDueCards = filteredCards.filter((card) => isDueBy(card, logicalDay, endMs));
  allDueCards.sort(compareCardWeakness);

  const remainingCap = Math.max(0, cap - alreadyReviewed);
  const cappedDueCards = allDueCards.slice(0, remainingCap);
  const dueQueue: QueueItem[] = cappedDueCards.map((card) => ({
    wordId: card.wordId,
    kind: 'due',
    mode: pickDefaultModeForCard(card, wordById.get(card.wordId)),
  }));

  // 2. Collect unlearned cards (knownSkipped excluded), ordered by freqRank ascending
  const unlearnedPairs = filteredWords
    .map((word, index) => ({ word, card: filteredCards[index] }))
    .filter(({ card }) => isCardUnlearned(card))
    .sort((a, b) => a.word.freqRank - b.word.freqRank);

  const unlearnedCount = countUnlearnedCards(filteredCards);
  const newWordsLearnedToday = filteredCards.filter(
    (c) => c.knownSkipped !== true && c.lastLoggedDay === logicalDay && c.fsrs.reps === 1,
  ).length;
  const daysUntilSprint = getDaysUntilSprint(profile.sprintStart, now);
  const newPerDay = calcNewPerDay(unlearnedCount + newWordsLearnedToday, daysUntilSprint);
  const remainingNewQuota = Math.max(0, newPerDay - newWordsLearnedToday);
  const selectedNew = unlearnedPairs.slice(0, remainingNewQuota);

  const newQueue: QueueItem[] = selectedNew.map(({ word }) => ({
    wordId: word.id,
    kind: 'new_preview',
    mode: 'preview',
  }));

  // Interleave or append new previews after due queue; delayed recall handles spacing without deadlocks
  const batchQueue: QueueItem[] = [...dueQueue, ...newQueue];

  return {
    logicalDay,
    dueQueue,
    newQueue,
    batchQueue,
    delayedNewQueue: [],
    totalDueAvailable: allDueCards.length,
    reviewCapReached: remainingCap === 0 && allDueCards.length > 0,
    cappedDueCount: cappedDueCards.length,
    newPerDay,
    unlearnedCount,
    isSprint: isSprintPeriod(profile.sprintStart, profile.examDate, now),
    activeTagFilter: options?.tags && options.tags.length > 0 ? [...options.tags] : undefined,
  };
}

/**
 * Enqueues a previewed new word into `delayedNewQueue` with anti-deadlock trigger spacing:
 * `triggerAfter = min(gap, remainingRegularCount)` where gap is clamped to [5, 10].
 */
export function enqueueDelayedNewWord(
  delayedNewQueue: ReadonlyArray<DelayedNewQueueItem>,
  wordId: string,
  remainingRegularCount: number,
  preferredGap = 6,
): DelayedNewQueueItem[] {
  // Avoid duplicating the same wordId in delayedNewQueue
  if (delayedNewQueue.some((item) => item.wordId === wordId)) {
    return [...delayedNewQueue];
  }
  const clampedGap = Math.min(
    DEFAULT_DELAYED_RECALL_MAX_GAP,
    Math.max(DEFAULT_DELAYED_RECALL_MIN_GAP, preferredGap),
  );
  const triggerAfter = Math.max(0, Math.min(clampedGap, Math.max(0, remainingRegularCount)));
  return [...delayedNewQueue, { wordId, triggerAfter }];
}

/**
 * Advances countdown timers on delayedNewQueue items by 1 regular question step.
 */
export function tickDelayedNewQueue(
  delayedNewQueue: ReadonlyArray<DelayedNewQueueItem>,
): DelayedNewQueueItem[] {
  return delayedNewQueue.map((item) => ({
    ...item,
    triggerAfter: Math.max(0, item.triggerAfter - 1),
  }));
}

export interface PopNextQueueItemResult {
  item: QueueItem | null;
  batchQueue: QueueItem[];
  delayedNewQueue: DelayedNewQueueItem[];
}

/**
 * Anti-deadlock queue stepper:
 * 1. If any item in `delayedNewQueue` has `triggerAfter <= 0`, pop the earliest ready item as a delayed MCQ.
 * 2. Otherwise, if `batchQueue` has items, pop the next regular/preview item (ticking delayed timers).
 *    If that item is a `new_preview`, caller should call `enqueueDelayedNewWord` after showing the preview,
 *    or use `advanceQueueAfterPreview`.
 * 3. Once `batchQueue` is empty, automatically flush remaining `delayedNewQueue` items sequentially
 *    so short queues (3 or 6 words) and tail new words never deadlock.
 */
export function popNextQueueItem(
  batchQueue: ReadonlyArray<QueueItem>,
  delayedNewQueue: ReadonlyArray<DelayedNewQueueItem>,
): PopNextQueueItemResult {
  const readyIdx = delayedNewQueue.findIndex((item) => item.triggerAfter <= 0);
  if (readyIdx !== -1) {
    const ready = delayedNewQueue[readyIdx];
    const nextDelayed = [
      ...delayedNewQueue.slice(0, readyIdx),
      ...delayedNewQueue.slice(readyIdx + 1),
    ];
    return {
      item: {
        wordId: ready.wordId,
        kind: 'new_delayed',
        mode: 'mcq',
      },
      batchQueue: [...batchQueue],
      delayedNewQueue: nextDelayed,
    };
  }

  if (batchQueue.length > 0) {
    const [nextItem, ...restBatch] = batchQueue;
    const tickedDelayed = tickDelayedNewQueue(delayedNewQueue);
    return {
      item: nextItem,
      batchQueue: restBatch,
      delayedNewQueue: tickedDelayed,
    };
  }

  // Main queue exhausted: flush remaining delayedNewQueue sequentially (anti-deadlock)
  if (delayedNewQueue.length > 0) {
    const [nextDelayedItem, ...restDelayed] = delayedNewQueue;
    return {
      item: {
        wordId: nextDelayedItem.wordId,
        kind: 'new_delayed',
        mode: 'mcq',
      },
      batchQueue: [],
      delayedNewQueue: restDelayed,
    };
  }

  return {
    item: null,
    batchQueue: [],
    delayedNewQueue: [],
  };
}

export interface ScheduleReviewResult {
  card: Card;
  review: Review | null;
  fsrsRecorded: boolean;
  rating: AllowedFsrsRating | null;
}

/**
 * Applies an answer outcome to a card using ts-fsrs:
 * - Preview mode is unscored (never records FSRS).
 * - Post-queue practice does not record FSRS.
 * - Same logicalDay + same wordId only records the FIRST valid FSRS rating.
 * - Never uses Rating.Easy.
 */
export function applyFsrsReview(params: {
  card: Card;
  mode: QuestionMode;
  correct: boolean;
  usedHint?: boolean;
  isPostQueuePractice?: boolean;
  requestRetention?: number;
  now?: Date;
  reviewId?: string;
}): ScheduleReviewResult {
  const {
    card,
    mode,
    correct,
    usedHint = false,
    isPostQueuePractice = false,
    requestRetention,
    now = new Date(),
    reviewId,
  } = params;

  const logicalDay = getLogicalDay(now);

  // Preview and post-queue practice never log to FSRS
  if (mode === 'preview' || isPostQueuePractice) {
    return {
      card,
      review: null,
      fsrsRecorded: false,
      rating: null,
    };
  }

  // Idempotent per logical day: only the first valid rating on a logical day is recorded
  if (card.lastLoggedDay === logicalDay) {
    return {
      card,
      review: null,
      fsrsRecorded: false,
      rating: null,
    };
  }

  const rating = mapAnswerToFsrsRating(correct, usedHint);
  const scheduler = createFsrsScheduler(requestRetention);
  const recordLog = scheduler.next(card.fsrs, now, rating as Grade);

  let nextFsrsCard = recordLog.card;
  if (nextFsrsCard.scheduled_days > FIXED_MAXIMUM_INTERVAL) {
    const MS_PER_DAY = 24 * 60 * 60 * 1000;
    nextFsrsCard = {
      ...nextFsrsCard,
      scheduled_days: FIXED_MAXIMUM_INTERVAL,
      due: new Date(now.getTime() + FIXED_MAXIMUM_INTERVAL * MS_PER_DAY),
    };
  }

  const updatedCard: Card = {
    ...card,
    fsrs: nextFsrsCard,
    lastLoggedDay: logicalDay,
    knownSkipped: false,
  };

  const review: Review = {
    id: reviewId ?? `${card.wordId}_${logicalDay}_${now.getTime()}`,
    wordId: card.wordId,
    day: logicalDay,
    mode: mode as ReviewMode,
    rating,
    ts: now.getTime(),
  };

  return {
    card: updatedCard,
    review,
    fsrsRecorded: true,
    rating,
  };
}

export { State as FsrsState, Rating as FsrsRating };
