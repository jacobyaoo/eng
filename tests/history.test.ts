import { describe, expect, it } from 'vitest';
import {
  accuracy,
  reviewForecast,
  studyHistory,
  nextReviewDay,
  recentMissIds,
} from '../src/core/history';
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

describe('study insights', () => {
  it('reports first grades, separates hints from misses and compares the correct week', () => {
    const today = '2027-03-03';
    const cards = new Map(['1', '2', '3', '4'].map((id) => [id, createInitialCard(id)]));
    const data = studyHistory(
      [
        { ...review(today, '1', 3), id: 'replay', ts: Date.parse(today) + 3000 },
        { ...review(today, '1', 1), xpEarned: 0, durationMs: 4000 },
        { ...review(today, '2', 2), xpEarned: 6, durationMs: 6500, mode: 'dictation' },
        { ...review('2027-02-25', '3', 3), xpEarned: 10, durationMs: 3200, mode: 'cloze' },
        review('2027-02-24', '4', 3),
        review('2027-02-17', '2', 1),
        review('2027-03-04', '2', 1),
      ],
      cards,
      today,
    );
    expect(data.week).toMatchObject({
      total: 3,
      missed: 1,
      direct: 1,
      helped: 1,
      xp: 16,
      durationMs: 13700,
    });
    expect(accuracy(data.week)).toBe(67);
    expect(data.activeDays).toBe(2);
    expect(data.previous.total).toBe(1);
    expect(data.previous.xp).toBeUndefined();
    expect(data.modes.dictation.helped).toBe(1);
    expect(data.days[6].total).toBe(2);
    expect(data.unresolved).toEqual(['1']);
  });
  it('groups overdue into today, handles the 04:00 boundary and omits new or skipped words', () => {
    const dates = [
      '2027-02-25',
      '2027-03-03',
      '2027-03-04',
      '2027-03-04',
      '2027-03-09',
      '2027-03-10',
    ];
    const cards = dates.map((day, i) => {
      const card = createInitialCard(String(i), new Date(day + 'T04:00:00+08:00'));
      card.fsrs.reps = 1;
      return card;
    });
    cards[1].lastLoggedDay = '2027-03-03';
    cards[2].fsrs.due = new Date('2027-03-04T03:59:59+08:00');
    cards[3].knownSkipped = true;
    const result = reviewForecast([...cards, createInitialCard('new')], '2027-03-03');
    expect(result.days.map((d) => d.total)).toEqual([2, 1, 0, 0, 0, 0, 1]);
    expect(result).toMatchObject({ overdue: 1, total: 4, later: '2027-03-10' });
  });
  it('has no accuracy for a blank week', () => {
    expect(accuracy(studyHistory([], new Map(), '2027-03-03').week)).toBeUndefined();
  });
});
