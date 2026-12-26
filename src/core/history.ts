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
    if (!prev || review.day > prev.day || (review.day === prev.day && review.ts < prev.ts))
      latest.set(review.wordId, review);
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

export interface StudyDay {
  day: string;
  total: number;
  direct: number;
  helped: number;
  missed: number;
  xp?: number;
  durationMs?: number;
}

function emptyDay(day: string): StudyDay {
  return { day, total: 0, direct: 0, helped: 0, missed: 0, xp: 0, durationMs: 0 };
}

/** Older exports can have grades but no XP or duration fields. Never infer missing measurements. */
function addGrade(bucket: StudyDay, grade: Review) {
  bucket.total++;
  if (grade.rating === 3) bucket.direct++;
  else if (grade.rating === 2) bucket.helped++;
  else bucket.missed++;
  bucket.xp =
    bucket.xp !== undefined && grade.xpEarned !== undefined
      ? bucket.xp + grade.xpEarned
      : undefined;
  bucket.durationMs =
    bucket.durationMs !== undefined && grade.durationMs !== undefined
      ? bucket.durationMs + grade.durationMs
      : undefined;
}

export function accuracy(bucket: StudyDay) {
  return bucket.total
    ? Math.round((100 * (bucket.total - bucket.missed)) / bucket.total)
    : undefined;
}

/** Compare completed grades on seven HKT study days, including today, to the preceding week. */
export function studyHistory(
  reviews: readonly Review[],
  cards: ReadonlyMap<string, Card>,
  day: string,
) {
  const days = Array.from({ length: 7 }, (_, i) => emptyDay(addLogicalDays(day, i - 6)));
  const byDay = new Map(days.map((d) => [d.day, d]));
  const week = emptyDay(day);
  const previous = emptyDay(addLogicalDays(day, -7));
  const earliest = addLogicalDays(day, -13);
  const modes = { mcq: emptyDay(day), dictation: emptyDay(day), cloze: emptyDay(day) };
  const firstGrades = new Map<string, Review>();
  for (const grade of reviews) {
    if (grade.day < earliest || grade.day > day || !cards.has(grade.wordId)) continue;
    const key = grade.day + '|' + grade.wordId;
    const prev = firstGrades.get(key);
    if (!prev || grade.ts < prev.ts) firstGrades.set(key, grade);
  }
  const grades = [...firstGrades.values()];
  for (const grade of grades) {
    const bucket = byDay.get(grade.day);
    if (bucket) {
      addGrade(bucket, grade);
      addGrade(week, grade);
      addGrade(modes[grade.mode], grade);
    } else addGrade(previous, grade);
  }
  const unresolved = [...recentMissIds(grades, day)].filter((id) => !cards.get(id)?.knownSkipped);
  return {
    days,
    week,
    previous,
    modes,
    unresolved,
    activeDays: days.filter((d) => d.total).length,
  };
}

/** Only include already scheduled reviews. A later answer may change this forecast. */
export function reviewForecast(cards: Iterable<Card>, day: string) {
  const days = Array.from({ length: 7 }, (_, i) => ({ day: addLogicalDays(day, i), total: 0 }));
  const byDay = new Map(days.map((d) => [d.day, d]));
  let overdue = 0;
  let total = 0;
  let later: string | undefined;
  for (const card of cards) {
    const due = nextReviewDay(card);
    if (!due) continue;
    if (due < day) overdue++;
    const bucket = due <= day ? days[0] : byDay.get(due);
    if (bucket) {
      bucket.total++;
      total++;
    } else if (!later || due < later) later = due;
  }
  return { days, overdue, total, later };
}
