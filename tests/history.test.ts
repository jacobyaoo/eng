import { describe, expect, it } from 'vitest';
import { nextReviewDay, recentMissIds } from '../src/core/history';
import { createInitialCard } from '../src/core/scheduler';
import type { Review } from '../src/types';

function review(day: string, wordId: string, rating: Review['rating']): Review {
  return { id: day + wordId, wordId, day, ts: Date.parse(day), mode: 'mcq', rating };
}
describe('word bank history', () => {
  it('includes a full week and resolves misses by latest review regardless of array order', () => {
    const reviews = [
      review('2027-02-01', 'lost', 1),
      review('2027-02-06', 'fixed', 2),
      review('2027-02-05', 'fixed', 1),
      review('2027-02-07', 'new', 1),
      review('2027-01-31', 'expired', 1),
      review('2027-02-08', 'future', 1),
    ];
    expect(recentMissIds(reviews, '2027-02-07')).toEqual(new Set(['lost', 'new']));
  });
  it('never schedules a second graded review on the same study day', () => {
    const card = createInitialCard('word', new Date('2027-02-02T03:30:00+08:00'));
    expect(nextReviewDay(card)).toBeUndefined();
    card.fsrs.reps = 2;
    expect(nextReviewDay(card)).toBe('2027-02-01');
    card.lastLoggedDay = '2027-02-01';
    expect(nextReviewDay(card)).toBe('2027-02-02');
    card.knownSkipped = true;
    expect(nextReviewDay(card)).toBeUndefined();
  });
});
