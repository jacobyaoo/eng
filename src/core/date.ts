import type { RunState } from '../types';

export const HKT_TIMEZONE = 'Asia/Hong_Kong';
export const LOGICAL_DAY_ROLLOVER_HOUR = 4;
const MS_PER_HOUR = 60 * 60 * 1000;
const MS_PER_DAY = 24 * MS_PER_HOUR;

const hktDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: HKT_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Returns the logical day string (YYYY-MM-DD) in Asia/Hong_Kong timezone,
 * with day rollover at 04:00 HKT (03:59 belongs to the previous day, 04:00 to the current day).
 */
export function getLogicalDay(now: Date = new Date()): string {
  const shifted = new Date(now.getTime() - LOGICAL_DAY_ROLLOVER_HOUR * MS_PER_HOUR);
  const parts = hktDateFormatter.formatToParts(shifted);
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

/**
 * Parses a YYYY-MM-DD string as UTC midnight timestamp for exact calendar-day arithmetic.
 */
function parseDayToUtcMs(day: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!match) {
    throw new Error(`Invalid logical day format (expected YYYY-MM-DD): ${day}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const date = Number(match[3]);
  return Date.UTC(year, month - 1, date);
}

/**
 * Returns the signed integer number of calendar days from `fromDay` to `toDay` (toDay - fromDay).
 */
export function diffLogicalDays(fromDay: string, toDay: string): number {
  return Math.round((parseDayToUtcMs(toDay) - parseDayToUtcMs(fromDay)) / MS_PER_DAY);
}

/**
 * Adds `deltaDays` to a YYYY-MM-DD logical day string.
 */
export function addLogicalDays(day: string, deltaDays: number): string {
  const target = new Date(parseDayToUtcMs(day) + deltaDays * MS_PER_DAY);
  const y = target.getUTCFullYear();
  const m = String(target.getUTCMonth() + 1).padStart(2, '0');
  const d = String(target.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Returns the exact Date representing 04:00:00.000 HKT (UTC+8) on the given logical day.
 */
export function getLogicalDayStart(day: string): Date {
  // 04:00 HKT (UTC+8) === previous day 20:00 UTC === day 00:00 UTC - 4 hours
  return new Date(parseDayToUtcMs(day) - 4 * MS_PER_HOUR);
}

/**
 * Returns the exact Date representing the last millisecond before the next logical day starts (03:59:59.999 HKT next day).
 */
export function getLogicalDayEnd(day: string): Date {
  return new Date(getLogicalDayStart(addLogicalDays(day, 1)).getTime() - 1);
}

/**
 * Returns ISO week identifier (e.g. "2026-W52") for a logical day string.
 */
export function getIsoWeekKey(day: string): string {
  const date = new Date(parseDayToUtcMs(day));
  // ISO week: Thursday determines the year
  const dayOfWeek = date.getUTCDay() || 7; // 1 (Mon) .. 7 (Sun)
  date.setUTCDate(date.getUTCDate() + 4 - dayOfWeek);
  const yearStart = Date.UTC(date.getUTCFullYear(), 0, 1);
  const weekNo = Math.ceil(((date.getTime() - yearStart) / MS_PER_DAY + 1) / 7);
  return `${date.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/**
 * Checks whether a persisted RunState belongs to a previous/different logical day.
 * Returns true if `runState.logicalDay !== getLogicalDay(now)`.
 */
export function isRunStateStale(
  runState: Pick<RunState, 'logicalDay'>,
  now: Date = new Date(),
): boolean {
  return runState.logicalDay !== getLogicalDay(now);
}
