import type {
  AnswerOutcome,
  Card,
  MasteryLevel,
  QueueOptions,
  RecordAnswerResult,
  RunState,
  TodayQueueResult,
} from '../types';
import { db, ensureProfile, type WordDungeonDB } from '../db/database';
import { getLogicalDay, isRunStateStale } from './date';
import { calcLevelFromXp, calcXp, getMasteryLevel } from './mastery';
import {
  applyFsrsReview,
  buildTodayQueue,
  createInitialCard,
  markCardAsKnown,
  restoreKnownCard,
} from './scheduler';
import { updateStreak } from './streak';

export interface RunStateDayValidation {
  valid: boolean;
  isStale: boolean;
  expectedLogicalDay: string;
  actualLogicalDay: string;
}

/**
 * Validates whether a RunState belongs to the current logical day (04:00 HKT rollover).
 */
export function validateRunStateLogicalDay(
  runState: Pick<RunState, 'logicalDay'>,
  now: Date = new Date(),
): RunStateDayValidation {
  const expectedLogicalDay = getLogicalDay(now);
  const isStale = isRunStateStale(runState, now);
  return {
    valid: !isStale,
    isStale,
    expectedLogicalDay,
    actualLogicalDay: runState.logicalDay,
  };
}

export interface LearningEngine {
  getTodayQueue(options?: QueueOptions): Promise<TodayQueueResult>;
  recordAnswer(outcome: AnswerOutcome): Promise<RecordAnswerResult>;
  markAsKnown(wordId: string): Promise<Card>;
  restoreKnownWord(wordId: string): Promise<Card>;
  getMastery(wordId: string): Promise<MasteryLevel>;
  validateRunStateLogicalDay(
    runState: Pick<RunState, 'logicalDay'>,
    now?: Date,
  ): RunStateDayValidation;
}

/**
 * Creates a DOM-free learning engine facade bound to a Dexie database instance.
 */
export function createLearningEngine(database: WordDungeonDB = db): LearningEngine {
  async function getTodayQueue(options?: QueueOptions): Promise<TodayQueueResult> {
    const [words, cards, profile] = await Promise.all([
      database.words.toArray(),
      database.cards.toArray(),
      ensureProfile(database),
    ]);

    return buildTodayQueue({
      words,
      cards,
      profile,
      options,
    });
  }

  async function recordAnswer(outcome: AnswerOutcome): Promise<RecordAnswerResult> {
    const now = outcome.now ?? new Date();
    const logicalDay = getLogicalDay(now);

    return database.transaction(
      'rw',
      [database.words, database.cards, database.reviews, database.profile],
      async () => {
        const profile = await ensureProfile(database);
        const existingCard =
          (await database.cards.get(outcome.wordId)) ?? createInitialCard(outcome.wordId, now);

        const masteryBefore = getMasteryLevel(existingCard);
        const intervalBeforeDays = existingCard.fsrs.scheduled_days;

        const scheduleResult = applyFsrsReview({
          card: existingCard,
          mode: outcome.mode,
          correct: outcome.correct,
          usedHint: outcome.usedHint,
          isPostQueuePractice: outcome.isPostQueuePractice,
          requestRetention: profile.settings.requestRetention,
          now,
        });

        if (scheduleResult.fsrsRecorded) {
          await database.cards.put(scheduleResult.card);
          if (scheduleResult.review) {
            await database.reviews.put(scheduleResult.review);
          }
        } else if (!(await database.cards.get(outcome.wordId))) {
          await database.cards.put(existingCard);
        }

        const xpEarned = calcXp({
          correct: outcome.correct,
          mode: outcome.mode,
          isDelayedNew: outcome.isDelayedNew,
          isPostQueuePractice: outcome.isPostQueuePractice,
          intervalDays: Math.max(intervalBeforeDays, existingCard.fsrs.stability),
        });

        const nextXp = profile.xp + xpEarned;
        const nextLevel = calcLevelFromXp(nextXp);

        // Count valid FSRS reviews logged on this logical day + check unfiltered queue completion
        const todayReviewsCount = await database.reviews.where('day').equals(logicalDay).count();
        const [allWords, allCards] = await Promise.all([
          database.words.toArray(),
          database.cards.toArray(),
        ]);

        const unfilteredQueue = buildTodayQueue({
          words: allWords,
          cards: allCards,
          profile,
          options: { now },
        });
        const completedUnfilteredQueue =
          allWords.length > 0 && unfilteredQueue.batchQueue.length === 0;

        const streakResult = updateStreak(
          {
            ...profile,
            xp: nextXp,
            level: nextLevel,
          },
          {
            completedUnfilteredQueue,
            validFsrsReviewsToday: todayReviewsCount,
          },
          now,
        );

        await database.profile.put(streakResult.profile);

        return {
          wordId: outcome.wordId,
          logicalDay,
          fsrsRecorded: scheduleResult.fsrsRecorded,
          rating: scheduleResult.rating,
          xpEarned,
          masteryBefore,
          masteryAfter: getMasteryLevel(scheduleResult.card),
          card: scheduleResult.card,
          review: scheduleResult.review,
          streakUpdated: streakResult.streakUpdated,
          profile: streakResult.profile,
        };
      },
    );
  }

  async function markAsKnown(wordId: string): Promise<Card> {
    return database.transaction('rw', database.cards, async () => {
      const existing = (await database.cards.get(wordId)) ?? createInitialCard(wordId);
      const updated = markCardAsKnown(existing);
      await database.cards.put(updated);
      return updated;
    });
  }

  async function restoreKnownWord(wordId: string): Promise<Card> {
    return database.transaction('rw', database.cards, async () => {
      const existing = (await database.cards.get(wordId)) ?? createInitialCard(wordId);
      const updated = restoreKnownCard(existing);
      await database.cards.put(updated);
      return updated;
    });
  }

  async function getMastery(wordId: string): Promise<MasteryLevel> {
    const card = await database.cards.get(wordId);
    return getMasteryLevel(card);
  }

  return {
    getTodayQueue,
    recordAnswer,
    markAsKnown,
    restoreKnownWord,
    getMastery,
    validateRunStateLogicalDay,
  };
}

const defaultEngine = createLearningEngine(db);

export const getTodayQueue = defaultEngine.getTodayQueue;
export const recordAnswer = defaultEngine.recordAnswer;
export const markAsKnown = defaultEngine.markAsKnown;
export const restoreKnownWord = defaultEngine.restoreKnownWord;
export const getMastery = defaultEngine.getMastery;
export { isRunStateStale } from './date';
