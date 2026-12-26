import { db, ensureProfile } from '../db/database';
import { getMastery } from '../core/engine';
import type { Profile, QuestionMode, TodayQueueResult, Word } from '../types';

// The contract exposes the singleton tables but no list or preferences facade.
export async function readLibrary() {
  const profile = await ensureProfile();
  return db.transaction('r', db.words, db.cards, async () => {
    const words = await db.words.orderBy('headword').toArray();
    const cards = new Map((await db.cards.toArray()).map((card) => [card.wordId, card]));
    const mastery = new Map(
      await Promise.all(words.map(async (w) => [w.id, await getMastery(w.id)] as const)),
    );
    const available = new Set(words.flatMap((w) => w.tags));
    const priority = ['Speaking', 'Writing-HighFreq'].filter((t) => available.delete(t));
    const tags = [...priority, ...Array.from(available).sort()];
    return { profile, words, cards, mastery, tags };
  });
}
export type Library = Awaited<ReturnType<typeof readLibrary>>;
type Preferences = Pick<
  Profile,
  'settings' | 'paper4Start' | 'paper4End' | 'examDate' | 'sprintStart' | 'dailyReviewCap'
>;
export function saveStudySettings(id: string, settings: Profile['settings']) {
  return db.profile.update(id, { settings });
}
export async function savePreferences(profile: Profile) {
  const { settings, paper4Start, paper4End, examDate, sprintStart, dailyReviewCap } = profile;
  const changes: Preferences = {
    settings,
    paper4Start,
    paper4End,
    examDate,
    sprintStart,
    dailyReviewCap,
  };
  await db.profile.update(profile.id, changes);
}
export function hasTag(word: Word, tag: string) {
  return !tag || word.tags.some((t) => t.trim().toLowerCase() === tag.trim().toLowerCase());
}
const timings: Record<QuestionMode, number[]> = { preview: [], mcq: [], dictation: [], cloze: [] };
const defaults = { preview: 7, mcq: 10, dictation: 20, cloze: 23 };
export function noteTime(mode: QuestionMode, started: number) {
  const seconds = (performance.now() - started) / 1000;
  if (seconds < 0.25 || seconds > 120) return;
  timings[mode] = [...timings[mode].slice(-19), seconds];
}
function seconds(mode: QuestionMode) {
  const values = [...timings[mode]].sort((a, b) => a - b);
  if (!values.length) return defaults[mode];
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle] + values[middle - 1]) / 2;
}
export function minutes(queue: TodayQueueResult) {
  const estimates = queue.batchQueue.map(
    ({ mode }) => seconds(mode) + 1 + (mode === 'preview' ? seconds('mcq') + 1 : 0),
  );
  return Math.ceil(estimates.reduce((a, b) => a + b, 0) / 60);
}
