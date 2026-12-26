import { addLogicalDays, getLogicalDay } from './date';
import { isCardUnlearned } from './countdown';
import type { Card, Review } from '../types';

/** A correct graded review resolves an earlier miss. Free practice is deliberately ungraded. */
export function recentMissIds(reviews: readonly Review[], day: string): Set<string> {
  const start = addLogicalDays(day, -6);
  const latest = new Map<string, Review>();
  for (const review of reviews) {
    if (review.day < start || review.day > day) continue;
    const prev = latest.get(review.wordId);
    if (!prev || review.ts > prev.ts) latest.set(review.wordId, review);
  }
  return new Set([...latest].filter(([, r]) => r.rating === 1).map(([id]) => id));
}

/** A card already graded today can next be offered tomorrow, even on short FSRS intervals. */
export function nextReviewDay(card: Card | undefined): string | undefined {
  if (!card || card.knownSkipped || isCardUnlearned(card)) return;
  const due = getLogicalDay(new Date(card.fsrs.due));
  return card.lastLoggedDay && due <= card.lastLoggedDay
    ? addLogicalDays(card.lastLoggedDay, 1)
    : due;
}
