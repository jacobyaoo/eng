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
import { applyFsrsReview, createInitialCard, markCardAsKnown, restoreKnownCard } from './scheduler';
import { buildDailyQueue, rollShinyUpgrade } from './game/milestones';
import { STREAK_MIN_VALID_REVIEWS, updateStreak } from './streak';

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
export function createLearningEngine(
  database: WordDungeonDB = db,
  rng: () => number = Math.random,
): LearningEngine {
  async function getTodayQueue(options?: QueueOptions): Promise<TodayQueueResult> {
    const [words, cards, profile] = await Promise.all([
      database.words.toArray(),
      database.cards.toArray(),
      ensureProfile(database),
    ]);

    return buildDailyQueue({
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

        // A replay, a preview or a second tab answering the same card must
        // never mint XP, grant a freeze card or roll another Shiny upgrade.
        if (!scheduleResult.fsrsRecorded) {
          return {
            wordId: outcome.wordId,
            logicalDay,
            fsrsRecorded: false,
            rating: null,
            xpEarned: 0,
            masteryBefore,
            masteryAfter: masteryBefore,
            card: existingCard,
            review: null,
            becameShiny: false,
            streakUpdated: false,
            profile,
          };
        }

        const { card, becameShiny } = rollShinyUpgrade({
          card: scheduleResult.card,
          correct: outcome.correct,
          intervalDays: intervalBeforeDays,
          rng,
        });
        await database.cards.put(card);
        if (scheduleResult.review) await database.reviews.put(scheduleResult.review);

        const xpEarned = calcXp({
          correct: outcome.correct,
          mode: outcome.mode,
          isDelayedNew: outcome.isDelayedNew,
          isPostQueuePractice: outcome.isPostQueuePractice,
          intervalDays: Math.max(intervalBeforeDays, existingCard.fsrs.stability),
        });

        const nextXp = profile.xp + xpEarned;
        const nextLevel = calcLevelFromXp(nextXp);

        const todayReviewsCount = await database.reviews.where('day').equals(logicalDay).count();
        let completedUnfilteredQueue = false;
        if (
          profile.lastCompletedDay !== logicalDay &&
          todayReviewsCount < STREAK_MIN_VALID_REVIEWS
        ) {
          const [words, cards] = await Promise.all([
            database.words.toArray(),
            database.cards.toArray(),
          ]);
          completedUnfilteredQueue =
            words.length > 0 &&
            buildDailyQueue({ words, cards, profile, options: { now } }).batchQueue.length === 0;
        }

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
          masteryAfter: getMasteryLevel(card),
          card,
          becameShiny,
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
