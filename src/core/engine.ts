import type {
  AchievementDefinition,
  AchievementId,
  AnswerOutcome,
  Card,
  MasteryLevel,
  QueueOptions,
  RecordAnswerResult,
  RunState,
  StatsRange,
  TodayQueueResult,
  TrendDays,
} from '../types';
import { db, ensureProfile, type WordDungeonDB } from '../db/database';
import {
  backfillAchievementsFromHistory as backfillAchievementsInDb,
  checkAndUnlockAchievements,
  computeAchievementSnapshot,
  equipTitle as equipTitleInDb,
  recordAchievementProgress as recordAchievementProgressInDb,
  type BackfillAchievementsResult,
  type EquipTitleResult,
} from './achievements';
import {
  getCollectionSummary as getCollectionSummaryInDb,
  type CollectionSummary,
} from './collection';
import { getLogicalDay, isRunStateStale } from './date';
import { calcLevelFromXp, calcXp, getMasteryLevel } from './mastery';
import {
  buildMistakeDrillQueue as buildMistakeDrillQueueInDb,
  getMistakeLeaderboard as getMistakeLeaderboardInDb,
  type MistakeDrillOptions,
  type MistakeDrillQueueResult,
  type MistakeEntry,
  type MistakeLeaderboardOptions,
} from './mistakes';
import {
  applyFsrsReview,
  buildTodayQueue,
  createInitialCard,
  markCardAsKnown,
  restoreKnownCard,
} from './scheduler';
import {
  getAccuracyBreakdown as getAccuracyBreakdownInDb,
  getLearningTrend as getLearningTrendInDb,
  type AccuracyBreakdownResult,
  type LearningTrendResult,
} from './stats';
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
  recordMistakeDrillAnswer(
    outcome: Omit<AnswerOutcome, 'sessionType'>,
  ): Promise<RecordAnswerResult>;
  markAsKnown(wordId: string): Promise<Card>;
  restoreKnownWord(wordId: string): Promise<Card>;
  getMastery(wordId: string): Promise<MasteryLevel>;
  validateRunStateLogicalDay(
    runState: Pick<RunState, 'logicalDay'>,
    now?: Date,
  ): RunStateDayValidation;
  /** M8 Achievements, Titles & Collection */
  equipTitle(titleId: AchievementId | string | null, now?: Date): Promise<EquipTitleResult>;
  backfillAchievementsFromHistory(now?: Date): Promise<BackfillAchievementsResult>;
  getCollectionSummary(): Promise<CollectionSummary>;
  recordAchievementProgress(params?: {
    bestCombo?: number;
    ultimateBossCleared?: boolean;
    seenJokers?: ReadonlyArray<string>;
    ownedJokers?: ReadonlyArray<string>;
    now?: Date;
  }): Promise<{ newlyUnlocked: AchievementDefinition[]; profile: RecordAnswerResult['profile'] }>;
  /** M9 Stats & Mistakes */
  getLearningTrend(days: TrendDays, now?: Date): Promise<LearningTrendResult>;
  getAccuracyBreakdown(range: StatsRange, now?: Date): Promise<AccuracyBreakdownResult>;
  getMistakeLeaderboard(options?: MistakeLeaderboardOptions): Promise<MistakeEntry[]>;
  buildMistakeDrillQueue(options?: MistakeDrillOptions): Promise<MistakeDrillQueueResult>;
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
    const isMistakeDrill = outcome.sessionType === 'mistake_drill';

    // Mistake drill anti-pollution guardrail:
    // Never opens a 5-table write lock, never logs duplicate FSRS reviews,
    // never distorts FSRS intervals, awards 0 XP, and never penalizes XP or streak.
    if (isMistakeDrill) {
      const [profile, storedCard] = await Promise.all([
        ensureProfile(database),
        database.cards.get(outcome.wordId),
      ]);
      const existingCard = storedCard ?? createInitialCard(outcome.wordId, now);
      const masteryBefore = getMasteryLevel(existingCard);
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
        streakUpdated: false,
        profile,
        newlyUnlockedAchievements: [],
      };
    }

    return database.transaction(
      'rw',
      [database.words, database.cards, database.reviews, database.profile, database.runState],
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
        const [todayReviewsCount, totalReviewsCount, allWords, allCards, runStates] =
          await Promise.all([
            database.reviews.where('day').equals(logicalDay).count(),
            database.reviews.count(),
            database.words.toArray(),
            database.cards.toArray(),
            database.runState.toArray(),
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

        // Evaluate incremental M8 achievements (strictly cosmetic: never alters XP or FSRS)
        const snapshot = computeAchievementSnapshot({
          totalReviews: totalReviewsCount,
          cards: allCards,
          profile: streakResult.profile,
          runState: runStates[0] ?? null,
        });
        const achievementCheck = checkAndUnlockAchievements({
          snapshot,
          existing: streakResult.profile.achievements,
          now,
        });

        const finalProfile =
          achievementCheck.newlyUnlocked.length > 0
            ? {
                ...streakResult.profile,
                achievements: achievementCheck.achievements,
              }
            : streakResult.profile;

        await database.profile.put(finalProfile);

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
          profile: finalProfile,
          newlyUnlockedAchievements: achievementCheck.newlyUnlocked,
        };
      },
    );
  }

  async function recordMistakeDrillAnswer(
    outcome: Omit<AnswerOutcome, 'sessionType'>,
  ): Promise<RecordAnswerResult> {
    return recordAnswer({
      ...outcome,
      sessionType: 'mistake_drill',
    });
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

  async function equipTitle(
    titleId: AchievementId | string | null,
    now?: Date,
  ): Promise<EquipTitleResult> {
    return equipTitleInDb(titleId, database, now);
  }

  async function backfillAchievementsFromHistory(now?: Date): Promise<BackfillAchievementsResult> {
    return backfillAchievementsInDb(database, now);
  }

  async function getCollectionSummary(): Promise<CollectionSummary> {
    return getCollectionSummaryInDb(database);
  }

  async function recordAchievementProgress(params?: {
    bestCombo?: number;
    ultimateBossCleared?: boolean;
    seenJokers?: ReadonlyArray<string>;
    ownedJokers?: ReadonlyArray<string>;
    now?: Date;
  }) {
    return recordAchievementProgressInDb(params, database);
  }

  async function getLearningTrend(days: TrendDays, now?: Date): Promise<LearningTrendResult> {
    return getLearningTrendInDb(days, now, database);
  }

  async function getAccuracyBreakdown(
    range: StatsRange,
    now?: Date,
  ): Promise<AccuracyBreakdownResult> {
    return getAccuracyBreakdownInDb(range, now, database);
  }

  async function getMistakeLeaderboard(
    options?: MistakeLeaderboardOptions,
  ): Promise<MistakeEntry[]> {
    return getMistakeLeaderboardInDb(options, database);
  }

  async function buildMistakeDrillQueue(
    options?: MistakeDrillOptions,
  ): Promise<MistakeDrillQueueResult> {
    return buildMistakeDrillQueueInDb(options, database);
  }

  return {
    getTodayQueue,
    recordAnswer,
    recordMistakeDrillAnswer,
    markAsKnown,
    restoreKnownWord,
    getMastery,
    validateRunStateLogicalDay,
    equipTitle,
    backfillAchievementsFromHistory,
    getCollectionSummary,
    recordAchievementProgress,
    getLearningTrend,
    getAccuracyBreakdown,
    getMistakeLeaderboard,
    buildMistakeDrillQueue,
  };
}

const defaultEngine = createLearningEngine(db);

export const getTodayQueue = defaultEngine.getTodayQueue;
export const recordAnswer = defaultEngine.recordAnswer;
export const recordMistakeDrillAnswer = defaultEngine.recordMistakeDrillAnswer;
export const markAsKnown = defaultEngine.markAsKnown;
export const restoreKnownWord = defaultEngine.restoreKnownWord;
export const getMastery = defaultEngine.getMastery;
export const equipTitle = defaultEngine.equipTitle;
export const backfillAchievementsFromHistory = defaultEngine.backfillAchievementsFromHistory;
export const getCollectionSummary = defaultEngine.getCollectionSummary;
export const recordAchievementProgress = defaultEngine.recordAchievementProgress;
export const getLearningTrend = defaultEngine.getLearningTrend;
export const getAccuracyBreakdown = defaultEngine.getAccuracyBreakdown;
export const getMistakeLeaderboard = defaultEngine.getMistakeLeaderboard;
export const buildMistakeDrillQueue = defaultEngine.buildMistakeDrillQueue;
export { isRunStateStale } from './date';
