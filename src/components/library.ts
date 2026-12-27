import { db, ensureProfile } from '../db/database';
import { getMasteryLevel } from '../core/mastery';
import type { Profile, Word } from '../types';

// The contract exposes the singleton tables but no list or preferences facade.
export async function readLibrary() {
  const profile = await ensureProfile();
  return db.transaction('r', db.words, db.cards, async () => {
    const words = await db.words.orderBy('headword').toArray();
    const cards = new Map((await db.cards.toArray()).map((card) => [card.wordId, card]));
    const mastery = new Map(words.map((w) => [w.id, getMasteryLevel(cards.get(w.id))] as const));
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

export async function setStarred(wordId: string, starred: boolean) {
  // Read the latest grade inside the write transaction. IndexedDB's native
  // structured clone also preserves dates created in a different JS realm.
  await db.transaction('rw', db.cards, async () => {
    const current = await db.cards.get(wordId);
    if (!current) throw new Error('Missing word');
    await db.cards.put({ ...current, starred });
  });
}
export function reviewsBetween(start: string, end: string) {
  return db.reviews.where('day').between(start, end, true, true).toArray();
}
