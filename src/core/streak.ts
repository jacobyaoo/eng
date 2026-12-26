import type { Profile } from '../types';
import { diffLogicalDays, getIsoWeekKey, getLogicalDay } from './date';

export const STREAK_MIN_VALID_REVIEWS = 20;
export const MAX_FREEZE_CARDS = 2;

export interface StreakCheckInput {
  completedUnfilteredQueue: boolean;
  validFsrsReviewsToday: number;
}

/**
 * Determines whether today's activity qualifies for a daily streak check-in:
 * - Either the full unfiltered daily queue is completed,
 * - Or the user accumulated >= 20 valid FSRS ratings on the current logical day.
 */
export function isDailyStreakQualified(input: StreakCheckInput): boolean {
  return (
    input.completedUnfilteredQueue ||
    input.validFsrsReviewsToday >= STREAK_MIN_VALID_REVIEWS
  );
}

/**
 * Grants 1 weekly freeze card if the current ISO week has not yet granted one,
 * capped at MAX_FREEZE_CARDS (2).
 */
export function grantWeeklyFreezeCard(
  profile: Profile,
  now: Date = new Date(),
): { profile: Profile; granted: boolean } {
  const today = getLogicalDay(now);
  const currentWeek = getIsoWeekKey(today);

  if (profile.lastFreezeGrantWeek === currentWeek) {
    return { profile, granted: false };
  }

  const nextFreezeCards = Math.min(MAX_FREEZE_CARDS, profile.freezeCards + 1);
  const granted = nextFreezeCards > profile.freezeCards;

  return {
    profile: {
      ...profile,
      freezeCards: nextFreezeCards,
      lastFreezeGrantWeek: currentWeek,
    },
    granted,
  };
}

export interface UpdateStreakResult {
  profile: Profile;
  qualified: boolean;
  streakUpdated: boolean;
  freezeCardsUsed: number;
  freezeCardGranted: boolean;
}

/**
 * Updates profile streak and freeze cards when checking daily completion.
 * - First checks weekly freeze card grant (cap 2).
 * - If not qualified, returns profile (with any weekly freeze grant applied).
 * - If already completed today, no-op for streak.
 * - If missed days occurred since lastCompletedDay, consumes freeze cards if sufficient
 *   to preserve streak; otherwise resets streak to 1 for today's check-in.
 */
export function updateStreak(
  profile: Profile,
  input: StreakCheckInput,
  now: Date = new Date(),
): UpdateStreakResult {
  const { profile: afterGrant, granted: freezeCardGranted } = grantWeeklyFreezeCard(profile, now);
  const qualified = isDailyStreakQualified(input);

  if (!qualified) {
    return {
      profile: afterGrant,
      qualified: false,
      streakUpdated: false,
      freezeCardsUsed: 0,
      freezeCardGranted,
    };
  }

  const today = getLogicalDay(now);

  if (afterGrant.lastCompletedDay === today) {
    return {
      profile: afterGrant,
      qualified: true,
      streakUpdated: false,
      freezeCardsUsed: 0,
      freezeCardGranted,
    };
  }

  if (!afterGrant.lastCompletedDay) {
    return {
      profile: {
        ...afterGrant,
        streak: Math.max(1, afterGrant.streak + 1),
        lastCompletedDay: today,
      },
      qualified: true,
      streakUpdated: true,
      freezeCardsUsed: 0,
      freezeCardGranted,
    };
  }

  const gap = diffLogicalDays(afterGrant.lastCompletedDay, today);
  if (gap <= 0) {
    // Clock went backwards or same day; do not alter streak
    return {
      profile: afterGrant,
      qualified: true,
      streakUpdated: false,
      freezeCardsUsed: 0,
      freezeCardGranted,
    };
  }

  if (gap === 1) {
    return {
      profile: {
        ...afterGrant,
        streak: afterGrant.streak + 1,
        lastCompletedDay: today,
      },
      qualified: true,
      streakUpdated: true,
      freezeCardsUsed: 0,
      freezeCardGranted,
    };
  }

  // Missed `gap - 1` days
  const missedDays = gap - 1;
  if (afterGrant.freezeCards >= missedDays) {
    return {
      profile: {
        ...afterGrant,
        streak: afterGrant.streak + 1,
        freezeCards: afterGrant.freezeCards - missedDays,
        lastCompletedDay: today,
      },
      qualified: true,
      streakUpdated: true,
      freezeCardsUsed: missedDays,
      freezeCardGranted,
    };
  }

  // Insufficient freeze cards: reset streak to 1 for today
  return {
    profile: {
      ...afterGrant,
      streak: 1,
      lastCompletedDay: today,
    },
    qualified: true,
    streakUpdated: true,
    freezeCardsUsed: 0,
    freezeCardGranted,
  };
}
