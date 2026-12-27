import Dexie, { type EntityTable } from 'dexie';
import {
  DEFAULT_PROFILE,
  DEFAULT_PROFILE_ID,
  type Card,
  type Profile,
  type Review,
  type RunState,
  type Word,
} from '../types';
import {
  mergeImportedWords,
  type ImportMergeResult,
  type ImportOptions,
  type RawWordImportRow,
} from '../core/wordImport';
import { createInitialCard } from '../core/scheduler';

export const DEFAULT_DB_NAME = 'WordDungeonDB';

export class WordDungeonDB extends Dexie {
  words!: EntityTable<Word, 'id'>;
  cards!: EntityTable<Card, 'wordId'>;
  reviews!: EntityTable<Review, 'id'>;
  profile!: EntityTable<Profile, 'id'>;
  runState!: EntityTable<RunState, 'id'>;

  constructor(name: string = DEFAULT_DB_NAME) {
    super(name);
    this.version(1).stores({
      words: 'id, headword, freqRank, *tags',
      cards: 'wordId, lastLoggedDay, knownSkipped',
      reviews: 'id, wordId, day, ts',
      profile: 'id',
      runState: 'id, logicalDay',
    });
  }
}

export function createDatabase(name: string = DEFAULT_DB_NAME): WordDungeonDB {
  return new WordDungeonDB(name);
}

/** Default singleton database instance for application use. */
export const db = createDatabase(DEFAULT_DB_NAME);

/**
 * Ensures the singleton Profile row exists in Dexie and returns it.
 */
export async function ensureProfile(database: WordDungeonDB = db): Promise<Profile> {
  const existing = await database.profile.get(DEFAULT_PROFILE_ID);
  if (existing) {
    return existing;
  }
  const initial: Profile = {
    ...DEFAULT_PROFILE,
    cloudBackup: DEFAULT_PROFILE.cloudBackup ? { ...DEFAULT_PROFILE.cloudBackup } : undefined,
    unlockedJokers: [...DEFAULT_PROFILE.unlockedJokers],
    settings: { ...DEFAULT_PROFILE.settings },
    achievements: {},
    equippedTitleId: null,
    equippedTitleUpdatedAt: 0,
    bestCombo: 0,
    ultimateBossClears: 0,
    seenJokers: [],
  };
  return database.transaction('rw', database.profile, async () => {
    const concurrent = await database.profile.get(DEFAULT_PROFILE_ID);
    if (concurrent) return concurrent;
    await database.profile.add(initial);
    return initial;
  });
}

/**
 * Losslessly imports parsed word rows into Dexie:
 * - Merges polysemous duplicates without resetting existing Card FSRS progress
 * - Creates initial Card records only for newly created words
 */
export async function importRowsIntoDatabase(
  rows: ReadonlyArray<RawWordImportRow>,
  options: Pick<ImportOptions, 'batchTags' | 'generateId'> = {},
  database: WordDungeonDB = db,
  now: Date = new Date(),
): Promise<ImportMergeResult> {
  return database.transaction('rw', database.words, database.cards, async () => {
    const existingWords = await database.words.toArray();
    const mergeResult = mergeImportedWords(existingWords, rows, options);

    if (mergeResult.wordsToUpsert.length > 0) {
      await database.words.bulkPut(mergeResult.wordsToUpsert);
    }

    if (mergeResult.createdWords.length > 0) {
      const newCards = mergeResult.createdWords.map((w) => createInitialCard(w.id, now));
      await database.cards.bulkAdd(newCards);
    }

    return mergeResult;
  });
}
