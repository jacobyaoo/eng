import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { pullGist, SyncError } from '../src/components/gist';
import {
  BACKUP_SCHEMA_VERSION,
  createBackupPayload,
  type BackupPayload,
  type CloudBackupAdapter,
} from '../src/db/backup';
import { db, ensureProfile } from '../src/db/database';
import { createInitialCard } from '../src/core/scheduler';
import { getLogicalDay } from '../src/core/date';
import { DEFAULT_PROFILE, type Card, type Review, type RunState, type Word } from '../src/types';

function makeWord(id: string, headword: string, zh: string, tags: string[] = []): Word {
  return {
    id,
    headword,
    variants: [],
    posList: ['n.'],
    senses: [{ pos: 'n.', zh }],
    zh: `n. ${zh}`,
    ipa: '/test/',
    freqRank: 1,
    tags,
  };
}

function makeAdapter(json: string | null): CloudBackupAdapter {
  return {
    provider: 'gist',
    async upload() {
      return { provider: 'gist', syncedAt: new Date().toISOString(), bytes: 0 };
    },
    async download() {
      return json;
    },
  };
}

function makeRemotePayload(overrides: Partial<BackupPayload> = {}): BackupPayload {
  const now = new Date('2026-12-26T10:00:00+08:00');
  return {
    version: BACKUP_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    logicalDay: getLogicalDay(now),
    words: [],
    cards: [],
    reviews: [],
    profile: { ...DEFAULT_PROFILE, xp: 100 },
    runState: null,
    ...overrides,
  };
}

async function clearDb() {
  await db.transaction('rw', db.tables, async () => {
    await Promise.all(db.tables.map((t) => t.clear()));
  });
}

describe('pullGist', () => {
  beforeEach(async () => {
    await clearDb();
  });

  afterEach(async () => {
    await clearDb();
  });

  it('merges valid remote backup, remaps same-headword cards/reviews, and records gist sync metadata', async () => {
    const now = new Date('2026-12-26T10:00:00+08:00');
    const later = new Date('2026-12-26T12:00:00+08:00');
    await ensureProfile(db);
    await db.words.put(makeWord('local_apple', 'apple', '苹果', ['Core']));
    await db.cards.put(createInitialCard('local_apple', now));

    const remoteApple = makeWord('remote_apple', 'Apple', '苹果', ['Reading']);
    const remoteBanana = makeWord('remote_banana', 'banana', '香蕉', ['Writing']);
    const remoteAppleCard: Card = {
      ...createInitialCard('remote_apple', later),
      lastLoggedDay: '2026-12-26',
      shiny: true,
      fsrs: {
        ...createInitialCard('remote_apple', later).fsrs,
        reps: 2,
        last_review: later,
      },
    };
    const remoteBananaCard = createInitialCard('remote_banana', later);
    const remoteReview: Review = {
      id: 'rev_remote_1',
      wordId: 'remote_apple',
      day: '2026-12-26',
      ts: later.getTime(),
      rating: 3,
      mode: 'mcq',
    };

    const incoming = makeRemotePayload({
      words: [remoteApple, remoteBanana],
      cards: [remoteAppleCard, remoteBananaCard],
      reviews: [remoteReview],
      profile: { ...DEFAULT_PROFILE, xp: 250 },
    });

    await pullGist(makeAdapter(JSON.stringify(incoming)));

    const words = await db.words.toArray();
    expect(words.map((w) => w.headword.toLowerCase()).sort()).toEqual(['apple', 'banana']);
    const apple = words.find((w) => w.headword.toLowerCase() === 'apple')!;
    expect(apple.id).toBe('local_apple');
    expect(apple.tags.sort()).toEqual(['Core', 'Reading']);

    const appleCard = await db.cards.get('local_apple');
    expect(appleCard?.shiny).toBe(true);
    expect(appleCard?.fsrs.reps).toBe(2);

    const review = await db.reviews.get('rev_remote_1');
    expect(review?.wordId).toBe('local_apple');

    const profile = await ensureProfile(db);
    expect(profile.xp).toBe(250);
    expect(profile.cloudBackup?.provider).toBe('gist');
  });

  it('rejects merge while a run is paused on the current logical day', async () => {
    const today = getLogicalDay(new Date());
    await ensureProfile(db);
    await db.words.put(makeWord('w1', 'apple', '苹果'));
    await db.cards.put(createInitialCard('w1'));
    const pausedRun: RunState = {
      id: 'active',
      logicalDay: today,
      blindIndex: 0,
      phase: 'playing',
      blindTargetScore: 100,
      blindScore: 20,
      handsLeft: 2,
      totalHands: 3,
      currentCombo: 1,
      bestCombo: 1,
      coins: 5,
      jokers: [],
      wordQueue: ['w1'],
      currentIndex: 0,
      wrongWordIds: [],
      wordScores: {},
      blindCleared: false,
      shop: null,
      updatedAt: Date.now(),
    };
    await db.runState.put(pausedRun);

    const incoming = makeRemotePayload({
      words: [makeWord('w2', 'banana', '香蕉')],
      cards: [createInitialCard('w2')],
    });

    await expect(pullGist(makeAdapter(JSON.stringify(incoming)))).rejects.toThrow(
      'Finish your paused run before merging.',
    );
    expect(await db.words.count()).toBe(1);
    expect(await db.words.get('w2')).toBeUndefined();
  });

  it('rejects conflicting Word.id pointing to a different headword without mutating local data', async () => {
    await ensureProfile(db);
    await db.words.put(makeWord('w1', 'apple', '苹果'));
    await db.cards.put(createInitialCard('w1'));

    const incoming = makeRemotePayload({
      words: [makeWord('w1', 'banana', '香蕉')],
      cards: [createInitialCard('w1')],
    });

    await expect(pullGist(makeAdapter(JSON.stringify(incoming)))).rejects.toThrow(
      'Invalid or conflicting backup. Local data is unchanged.',
    );
    expect((await db.words.get('w1'))?.headword).toBe('apple');
  });

  it('rejects conflicting Review.id with mismatched remapped wordId, ts, or rating', async () => {
    const ts = new Date('2026-12-26T10:00:00+08:00').getTime();
    await ensureProfile(db);
    await db.words.put(makeWord('local_apple', 'apple', '苹果'));
    await db.cards.put(createInitialCard('local_apple'));
    await db.reviews.put({
      id: 'rev_1',
      wordId: 'local_apple',
      day: '2026-12-26',
      ts,
      rating: 3,
      mode: 'mcq',
    });

    // Same review ID, same remapped word, but different rating
    const conflictingRating = makeRemotePayload({
      words: [makeWord('remote_apple', 'apple', '苹果')],
      cards: [createInitialCard('remote_apple')],
      reviews: [
        {
          id: 'rev_1',
          wordId: 'remote_apple',
          day: '2026-12-26',
          ts,
          rating: 1,
          mode: 'mcq',
        },
      ],
    });

    await expect(pullGist(makeAdapter(JSON.stringify(conflictingRating)))).rejects.toThrow(
      'Invalid or conflicting backup. Local data is unchanged.',
    );

    // Same review ID, same ts and rating, but points to a different word
    const conflictingWord = makeRemotePayload({
      words: [
        makeWord('remote_apple', 'apple', '苹果'),
        makeWord('remote_banana', 'banana', '香蕉'),
      ],
      cards: [createInitialCard('remote_apple'), createInitialCard('remote_banana')],
      reviews: [
        {
          id: 'rev_1',
          wordId: 'remote_banana',
          day: '2026-12-26',
          ts,
          rating: 3,
          mode: 'mcq',
        },
      ],
    });

    await expect(pullGist(makeAdapter(JSON.stringify(conflictingWord)))).rejects.toThrow(
      'Invalid or conflicting backup. Local data is unchanged.',
    );

    const { payload } = await createBackupPayload();
    expect(payload.words).toHaveLength(1);
    expect(payload.reviews).toHaveLength(1);
    expect(payload.reviews[0]?.rating).toBe(3);
  });

  it('rejects malformed JSON as SyncError with invalid backup message', async () => {
    await ensureProfile(db);
    await db.words.put(makeWord('w1', 'apple', '苹果'));
    await db.cards.put(createInitialCard('w1'));

    const err = await pullGist(makeAdapter('{not valid json')).catch((e) => e);
    expect(err).toBeInstanceOf(SyncError);
    expect((err as Error).message).toBe(
      'Invalid or conflicting backup. Local data is unchanged.',
    );
    expect(await db.words.count()).toBe(1);
  });
});
