import type { Review, ReviewMode, StatsRange, TrendDays } from '../types';
import { db, type WordDungeonDB } from '../db/database';
import { addLogicalDays, getLogicalDay } from './date';

export const WEAKEST_MODE_MIN_ATTEMPTS = 3;
const REVIEW_MODES: ReadonlyArray<ReviewMode> = ['mcq', 'dictation', 'cloze'];

export interface DailyTrendPoint {
  day: string;
  totalReviews: number;
  uniqueWords: number;
  correctCount: number;
  directCorrectCount: number;
  hintCount: number;
  wrongCount: number;
  accuracy: number | null;
}

export interface LearningTrendSummary {
  totalReviews: number;
  activeDays: number;
  avgPerActiveDay: number;
  overallAccuracy: number | null;
}

export interface LearningTrendResult {
  days: TrendDays;
  endLogicalDay: string;
  points: DailyTrendPoint[];
  summary: LearningTrendSummary;
}

export interface ModeAccuracyStats {
  attempts: number;
  correctCount: number;
  directCorrectCount: number;
  hintCount: number;
  wrongCount: number;
  accuracy: number | null;
}

export interface AccuracyBreakdownResult {
  range: StatsRange;
  endLogicalDay: string;
  overall: ModeAccuracyStats;
  byMode: Record<ReviewMode, ModeAccuracyStats>;
  weakestMode: ReviewMode | null;
}

export function isScoredReview(review: Review): boolean {
  return (review.mode as string) !== 'preview';
}

export function resolveReviewLogicalDay(review: Review): string {
  if (review.day && /^\d{4}-\d{2}-\d{2}$/.test(review.day)) {
    return review.day;
  }
  return getLogicalDay(new Date(review.ts));
}

export function isDayInRange(day: string, range: StatsRange, endLogicalDay: string): boolean {
  if (range === 'all') {
    return true;
  }
  const span = range === '7d' ? 7 : 30;
  const startDay = addLogicalDays(endLogicalDay, -(span - 1));
  return day >= startDay && day <= endLogicalDay;
}

function createEmptyModeStats(): ModeAccuracyStats {
  return {
    attempts: 0,
    correctCount: 0,
    directCorrectCount: 0,
    hintCount: 0,
    wrongCount: 0,
    accuracy: null,
  };
}

function finalizeModeStats(stats: ModeAccuracyStats): ModeAccuracyStats {
  return {
    ...stats,
    accuracy: stats.attempts === 0 ? null : stats.correctCount / stats.attempts,
  };
}

/**
 * Pure computation of the 7-day or 30-day learning trend strictly aligned to 04:00 HKT logical days.
 * - Zero-fills inactive days so `points.length === days` in ascending chronological order.
 * - Excludes unscored `preview` events.
 * - Returns `accuracy: null` (never `NaN`) on days with zero reviews.
 */
export function computeLearningTrend(
  reviews: ReadonlyArray<Review>,
  days: TrendDays,
  now: Date = new Date(),
): LearningTrendResult {
  const endLogicalDay = getLogicalDay(now);
  const startLogicalDay = addLogicalDays(endLogicalDay, -(days - 1));

  const dayOrder: string[] = [];
  const buckets = new Map<
    string,
    {
      totalReviews: number;
      uniqueWordIds: Set<string>;
      correctCount: number;
      directCorrectCount: number;
      hintCount: number;
      wrongCount: number;
    }
  >();

  for (let i = 0; i < days; i += 1) {
    const day = addLogicalDays(startLogicalDay, i);
    dayOrder.push(day);
    buckets.set(day, {
      totalReviews: 0,
      uniqueWordIds: new Set<string>(),
      correctCount: 0,
      directCorrectCount: 0,
      hintCount: 0,
      wrongCount: 0,
    });
  }

  for (const review of reviews) {
    if (!isScoredReview(review)) {
      continue;
    }
    const day = resolveReviewLogicalDay(review);
    const bucket = buckets.get(day);
    if (!bucket) {
      continue;
    }
    bucket.totalReviews += 1;
    bucket.uniqueWordIds.add(review.wordId);
    if (review.rating === 3) {
      bucket.directCorrectCount += 1;
      bucket.correctCount += 1;
    } else if (review.rating === 2) {
      bucket.hintCount += 1;
      bucket.correctCount += 1;
    } else {
      bucket.wrongCount += 1;
    }
  }

  let totalReviews = 0;
  let totalCorrect = 0;
  let activeDays = 0;

  const points: DailyTrendPoint[] = dayOrder.map((day) => {
    const b = buckets.get(day)!;
    totalReviews += b.totalReviews;
    totalCorrect += b.correctCount;
    if (b.totalReviews > 0) {
      activeDays += 1;
    }
    return {
      day,
      totalReviews: b.totalReviews,
      uniqueWords: b.uniqueWordIds.size,
      correctCount: b.correctCount,
      directCorrectCount: b.directCorrectCount,
      hintCount: b.hintCount,
      wrongCount: b.wrongCount,
      accuracy: b.totalReviews === 0 ? null : b.correctCount / b.totalReviews,
    };
  });

  return {
    days,
    endLogicalDay,
    points,
    summary: {
      totalReviews,
      activeDays,
      avgPerActiveDay: activeDays === 0 ? 0 : totalReviews / activeDays,
      overallAccuracy: totalReviews === 0 ? null : totalCorrect / totalReviews,
    },
  };
}

/**
 * Pure computation of overall and per-mode (`mcq`, `dictation`, `cloze`) accuracy breakdown.
 * - Excludes unscored `preview` events.
 * - Identifies `weakestMode` as the lowest-accuracy mode among modes with `attempts >= 3`
 *   (returns `null` if no mode meets the threshold).
 */
export function computeAccuracyBreakdown(
  reviews: ReadonlyArray<Review>,
  range: StatsRange,
  now: Date = new Date(),
): AccuracyBreakdownResult {
  const endLogicalDay = getLogicalDay(now);
  const overall = createEmptyModeStats();
  const byMode: Record<ReviewMode, ModeAccuracyStats> = {
    mcq: createEmptyModeStats(),
    dictation: createEmptyModeStats(),
    cloze: createEmptyModeStats(),
  };

  for (const review of reviews) {
    if (!isScoredReview(review)) {
      continue;
    }
    const day = resolveReviewLogicalDay(review);
    if (!isDayInRange(day, range, endLogicalDay)) {
      continue;
    }
    const modeStats = byMode[review.mode];
    if (!modeStats) {
      continue;
    }

    overall.attempts += 1;
    modeStats.attempts += 1;

    if (review.rating === 3) {
      overall.directCorrectCount += 1;
      overall.correctCount += 1;
      modeStats.directCorrectCount += 1;
      modeStats.correctCount += 1;
    } else if (review.rating === 2) {
      overall.hintCount += 1;
      overall.correctCount += 1;
      modeStats.hintCount += 1;
      modeStats.correctCount += 1;
    } else {
      overall.wrongCount += 1;
      modeStats.wrongCount += 1;
    }
  }

  const finalOverall = finalizeModeStats(overall);
  const finalByMode: Record<ReviewMode, ModeAccuracyStats> = {
    mcq: finalizeModeStats(byMode.mcq),
    dictation: finalizeModeStats(byMode.dictation),
    cloze: finalizeModeStats(byMode.cloze),
  };

  let weakestMode: ReviewMode | null = null;
  let lowestAccuracy = Number.POSITIVE_INFINITY;
  let highestWrongForTie = -1;

  for (const mode of REVIEW_MODES) {
    const stats = finalByMode[mode];
    if (stats.attempts < WEAKEST_MODE_MIN_ATTEMPTS || stats.accuracy === null) {
      continue;
    }
    if (
      stats.accuracy < lowestAccuracy ||
      (stats.accuracy === lowestAccuracy && stats.wrongCount > highestWrongForTie)
    ) {
      lowestAccuracy = stats.accuracy;
      highestWrongForTie = stats.wrongCount;
      weakestMode = mode;
    }
  }

  return {
    range,
    endLogicalDay,
    overall: finalOverall,
    byMode: finalByMode,
    weakestMode,
  };
}

/**
 * Queries Dexie reviews and returns the 7-day or 30-day learning trend.
 */
export async function getLearningTrend(
  days: TrendDays,
  now: Date = new Date(),
  database: WordDungeonDB = db,
): Promise<LearningTrendResult> {
  const reviews = await database.reviews.toArray();
  return computeLearningTrend(reviews, days, now);
}

/**
 * Queries Dexie reviews and returns overall & per-mode accuracy breakdown.
 */
export async function getAccuracyBreakdown(
  range: StatsRange,
  now: Date = new Date(),
  database: WordDungeonDB = db,
): Promise<AccuracyBreakdownResult> {
  const reviews = await database.reviews.toArray();
  return computeAccuracyBreakdown(reviews, range, now);
}
