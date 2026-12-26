import type { AnswerTimings, QuestionMode, QueueItem } from '../types';

const DEFAULT_MS: Record<QuestionMode, number> = {
  preview: 7000,
  mcq: 10000,
  dictation: 20000,
  cloze: 23000,
};
export const QUESTION_MODES = Object.keys(DEFAULT_MS) as QuestionMode[];
export const SAMPLE_COUNT = 20;
export const TRANSITION_MS = 1000;

export function isValidDuration(ms: unknown): ms is number {
  return typeof ms === 'number' && Number.isFinite(ms) && ms >= 250 && ms <= 120000;
}

export function recordDuration(
  timings: AnswerTimings = {},
  mode: QuestionMode,
  ms?: number,
): AnswerTimings {
  if (!isValidDuration(ms)) return timings;
  const samples = timings[mode] ?? [];
  return { ...timings, [mode]: [...samples.slice(1 - SAMPLE_COUNT), Math.round(ms)] };
}

function medianMs(samples: number[], mode: QuestionMode) {
  if (!samples.length) return DEFAULT_MS[mode];
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Each unseen card includes both its preview and delayed recall; a pending recall counts once. */
export function estimateStudyTime(items: readonly QueueItem[], timings: AnswerTimings = {}) {
  const counts = { preview: 0, mcq: 0, dictation: 0, cloze: 0 };
  for (const { mode } of items) {
    counts[mode]++;
    if (mode === 'preview') counts.mcq++;
  }
  const modes = QUESTION_MODES.filter((mode) => counts[mode]).map((mode) => {
    const samples = (timings[mode] ?? []).slice(-SAMPLE_COUNT).filter(isValidDuration);
    const typicalMs = medianMs(samples, mode);
    return { mode, count: counts[mode], typicalMs, sampleCount: samples.length };
  });
  const totalMs = modes.reduce((sum, row) => sum + row.count * (row.typicalMs + TRANSITION_MS), 0);
  return { modes, totalMs, minutes: Math.ceil(totalMs / 60000) };
}
