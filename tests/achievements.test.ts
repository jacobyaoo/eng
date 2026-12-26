import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { createEmptyCard, State } from 'ts-fsrs';
import {
  ACHIEVEMENT_CATALOG,
  backfillAchievementsFromHistory,
  checkAndUnlockAchievements,
  computeAchievementSnapshot,
  equipTitle,
  evaluateAchievementProgress,
  getEquippedTitle,
  type AchievementProgressSnapshot,
} from '../src/core/achievements';
import { getCollectionSummary } from '../src/core/collection';
import { createLearningEngine } from '../src/core/engine';
import { createBackupPayload, importBackupJson, type CloudBackupAdapter } from '../src/db/backup';
import { bidirectionalSyncWithCloud, mergeProfileForSync } from '../src/db/cloudSync';
import { createDatabase, ensureProfile, type WordDungeonDB } from '../src/db/database';
import { DEFAULT_PROFILE, type Card, type Profile, type Review, type Word } from '../src/types';

const openDbs: WordDungeonDB[] = [];

function makeTestDb(suffix: string): WordDungeonDB {
  const db = createDatabase(`test_m8_${suffix}_${Math.random().toString(36).slice(2)}`);
  openDbs.push(db);
  return db;
}

function makeWord(id: string, headword = `word_${id}`): Word {
  return {
    id,
    headword,
    variants: [],
    posList: ['n.'],
    senses: [{ pos: 'n.', zh: `释义_${id}` }],
    zh: `n. 释义_${id}`,
    ipa: '/test/',
    freqRank: 1,
    tags: ['Core'],
  };
}

function makeCard(
  wordId: string,
  options: { stability?: number; shiny?: boolean; knownSkipped?: boolean; reps?: number } = {},
): Card {
  const { stability = 5, shiny = false, knownSkipped = false, reps = 3 } = options;
  return {
    wordId,
    fsrs: {
      ...createEmptyCard(new Date('2027-01-01T10:00:00+08:00')),
      state: reps > 0 ? State.Review : State.New,
      reps,
      stability,
      scheduled_days: Math.round(stability),
      due: new Date('2027-02-01T10:00:00+08:00'),
    },
    lastLoggedDay: reps > 0 ? '2027-01-10' : null,
    knownSkipped,
    shiny,
    rarity: shiny ? 'legendary' : 'common',
  };
}

function makeReview(id: string, wordId: string, day = '2027-01-10', ts = 1700000000000): Review {
  return {
    id,
    wordId,
    day,
    mode: 'mcq',
    rating: 3,
    ts,
  };
}

afterEach(async () => {
  while (openDbs.length > 0) {
    const db = openDbs.pop()!;
    await db.delete();
  }
});

describe('M8 Achievements: 9 definitions, boundary checks & non-interference with XP/FSRS', () => {
  it('defines exactly 9 Simplified Chinese achievements covering all 6 categories', () => {
    expect(ACHIEVEMENT_CATALOG).toHaveLength(9);
    const categories = new Set(ACHIEVEMENT_CATALOG.map((a) => a.category));
    expect(categories).toEqual(new Set(['review', 'streak', 'combo', 'crown', 'shiny', 'boss']));
    for (const def of ACHIEVEMENT_CATALOG) {
      expect(def.name.length).toBeGreaterThan(0);
      expect(def.description.length).toBeGreaterThan(0);
      expect(def.badgeId.length).toBeGreaterThan(0);
      expect(def.rewardTitle.length).toBeGreaterThan(0);
      expect(def.targetValue).toBeGreaterThan(0);
    }
  });

  it('triggers each of the 9 achievements accurately at boundary values and never re-triggers', () => {
    const zero: AchievementProgressSnapshot = {
      totalReviews: 0,
      maxStreak: 0,
      bestCombo: 0,
      crownCount: 0,
      shinyCount: 0,
      ultimateBossClears: 0,
    };

    const cases: Array<{
      id: (typeof ACHIEVEMENT_CATALOG)[number]['id'];
      below: Partial<AchievementProgressSnapshot>;
      at: Partial<AchievementProgressSnapshot>;
    }> = [
      { id: 'first_review', below: { totalReviews: 0 }, at: { totalReviews: 1 } },
      { id: 'review_100', below: { totalReviews: 99 }, at: { totalReviews: 100 } },
      { id: 'review_500', below: { totalReviews: 499 }, at: { totalReviews: 500 } },
      { id: 'streak_7', below: { maxStreak: 6 }, at: { maxStreak: 7 } },
      { id: 'streak_30', below: { maxStreak: 29 }, at: { maxStreak: 30 } },
      { id: 'combo_10', below: { bestCombo: 9 }, at: { bestCombo: 10 } },
      { id: 'crown_10', below: { crownCount: 9 }, at: { crownCount: 10 } },
      { id: 'shiny_1', below: { shinyCount: 0 }, at: { shinyCount: 1 } },
      {
        id: 'ultimate_boss_clear',
        below: { ultimateBossClears: 0 },
        at: { ultimateBossClears: 1 },
      },
    ];

    const t1 = new Date('2027-02-01T10:00:00+08:00');
    const t2 = new Date('2027-02-02T10:00:00+08:00');

    for (const c of cases) {
      const before = checkAndUnlockAchievements({
        snapshot: { ...zero, ...c.below },
        now: t1,
      });
      expect(before.newlyUnlocked.some((a) => a.id === c.id)).toBe(false);

      const exact = checkAndUnlockAchievements({
        snapshot: { ...zero, ...c.at },
        existing: before.achievements,
        now: t1,
      });
      expect(exact.newlyUnlocked.some((a) => a.id === c.id)).toBe(true);
      expect(exact.achievements[c.id]?.unlocked).toBe(true);
      expect(exact.achievements[c.id]?.unlockedAt).toBe(t1.getTime());

      // Repeated check must not re-trigger and must keep original timestamp
      const repeat = checkAndUnlockAchievements({
        snapshot: { ...zero, ...c.at },
        existing: exact.achievements,
        now: t2,
      });
      expect(repeat.newlyUnlocked).toHaveLength(0);
      expect(repeat.achievements[c.id]?.unlockedAt).toBe(t1.getTime());
    }
  });

  it('unlocks first_review via engine.recordAnswer without adding bonus XP or altering FSRS card state', async () => {
    const db = makeTestDb('xp_fsrs');
    const engine = createLearningEngine(db);
    await db.words.put(makeWord('w1', 'alleviate'));
    await db.cards.put(makeCard('w1', { stability: 0, reps: 0 }));

    const res = await engine.recordAnswer({
      wordId: 'w1',
      mode: 'mcq',
      correct: true,
      isDelayedNew: true,
      now: new Date('2027-02-01T10:00:00+08:00'),
    });

    // Delayed new MCQ gives exactly +5 XP (no achievement bonus XP)
    expect(res.xpEarned).toBe(5);
    expect(res.profile.xp).toBe(5);
    expect(res.newlyUnlockedAchievements?.map((a) => a.id)).toEqual(['first_review']);
    expect(res.card.fsrs.reps).toBe(1);

    // Calling backfill afterward must not touch XP or card FSRS
    const cardBefore = await db.cards.get('w1');
    const backfill = await engine.backfillAchievementsFromHistory();
    expect(backfill.backfilledCount).toBe(0);
    expect(backfill.profile.xp).toBe(5);
    const cardAfter = await db.cards.get('w1');
    expect(cardAfter?.fsrs.stability).toBe(cardBefore?.fsrs.stability);
  });
});

describe('M8 Silent Historical Backfill & Title Equipping', () => {
  it('silently backfills historical achievements from Review, Crown, Shiny, Streak, Combo, and Ultimate Boss and is idempotent', async () => {
    const db = makeTestDb('backfill');
    await ensureProfile(db);
    await db.profile.put({
      ...DEFAULT_PROFILE,
      streak: 7,
      bestCombo: 12,
      ultimateBossClears: 1,
      achievements: {},
    });

    // 10 Crown cards (1 of which is Shiny)
    const words: Word[] = [];
    const cards: Card[] = [];
    for (let i = 0; i < 10; i += 1) {
      words.push(makeWord(`c${i}`, `crown_${i}`));
      cards.push(makeCard(`c${i}`, { stability: 35, shiny: i === 0 }));
    }
    await db.words.bulkPut(words);
    await db.cards.bulkPut(cards);

    // 100 Reviews
    const reviews: Review[] = [];
    for (let i = 0; i < 100; i += 1) {
      reviews.push(makeReview(`r${i}`, `c${i % 10}`, '2027-02-01', 1700000000000 + i));
    }
    await db.reviews.bulkPut(reviews);

    const first = await backfillAchievementsFromHistory(db, new Date('2027-02-05T10:00:00+08:00'));
    expect(first.silent).toBe(true);
    expect(first.backfilledCount).toBe(7); // first_review, review_100, streak_7, combo_10, crown_10, shiny_1, ultimate_boss_clear
    expect(new Set(first.newlyUnlocked.map((a) => a.id))).toEqual(
      new Set([
        'first_review',
        'review_100',
        'streak_7',
        'combo_10',
        'crown_10',
        'shiny_1',
        'ultimate_boss_clear',
      ]),
    );

    // Second call must be completely idempotent
    const second = await backfillAchievementsFromHistory(db, new Date('2027-02-06T10:00:00+08:00'));
    expect(second.silent).toBe(true);
    expect(second.backfilledCount).toBe(0);
    expect(second.newlyUnlocked).toHaveLength(0);
  });

  it('rejects equipping locked titles and allows equipping, switching, and unequipping unlocked titles', async () => {
    const db = makeTestDb('titles');
    await ensureProfile(db);

    // Locked title must be rejected
    const lockedAttempt = await equipTitle('first_review', db);
    expect(lockedAttempt.equipped).toBe(false);
    expect(lockedAttempt.error).toBeTruthy();
    expect(lockedAttempt.equippedTitleId).toBeNull();

    // Unlock two achievements
    const now = new Date('2027-02-10T10:00:00+08:00');
    await db.profile.put({
      ...DEFAULT_PROFILE,
      achievements: {
        first_review: { unlocked: true, unlockedAt: now.getTime() },
        streak_7: { unlocked: true, unlockedAt: now.getTime() },
      },
    });

    const equip1 = await equipTitle('first_review', db, now);
    expect(equip1.equipped).toBe(true);
    expect(equip1.equippedTitleId).toBe('first_review');
    expect(getEquippedTitle(equip1.profile)?.title).toBe('见习词探');

    // Switch to another unlocked title
    const equip2 = await equipTitle('streak_7', db, new Date(now.getTime() + 1000));
    expect(equip2.equipped).toBe(true);
    expect(equip2.equippedTitleId).toBe('streak_7');
    expect(getEquippedTitle(equip2.profile)?.title).toBe('不灭行者');

    // Unequip
    const unequip = await equipTitle(null, db, new Date(now.getTime() + 2000));
    expect(unequip.equipped).toBe(true);
    expect(unequip.equippedTitleId).toBeNull();
    expect(getEquippedTitle(unequip.profile)).toBeNull();
  });

  it('summarizes achievements, Jokers codex, and Crown/Shiny card collection accurately', async () => {
    const db = makeTestDb('collection');
    await db.words.bulkPut([
      makeWord('w1', 'alleviate'),
      makeWord('w2', 'implement'),
      makeWord('w3', 'stationary'),
    ]);
    await db.cards.bulkPut([
      makeCard('w1', { stability: 35, shiny: true }), // Crown + Shiny
      makeCard('w2', { stability: 32, shiny: false }), // Crown
      makeCard('w3', { stability: 2, shiny: false }), // Hatchling
    ]);
    await db.profile.put({
      ...DEFAULT_PROFILE,
      unlockedJokers: ['scholar'],
      seenJokers: ['scholar', 'phonetic'],
      achievements: {
        shiny_1: { unlocked: true, unlockedAt: 1700000000000 },
      },
      equippedTitleId: 'shiny_1',
    });

    const summary = await getCollectionSummary(db);
    expect(summary.achievements.totalCount).toBe(9);
    expect(summary.achievements.unlockedCount).toBe(1);
    expect(summary.achievements.equippedTitle?.title).toBe('闪耀收藏家');

    expect(summary.jokers.totalCount).toBe(5);
    expect(summary.jokers.seenCount).toBe(2);
    expect(summary.jokers.ownedCount).toBe(1);

    expect(summary.cards.totalWords).toBe(3);
    expect(summary.cards.crownCount).toBe(2);
    expect(summary.cards.shinyCount).toBe(1);
    expect(summary.cards.crownRate).toBeCloseTo(2 / 3);
    expect(summary.cards.shinyRate).toBeCloseTo(1 / 3);
  });
});

describe('M8 Backup & CloudSync Compatibility', () => {
  it('imports legacy backup JSON lacking M8 achievement fields without error and auto-backfills achievements', async () => {
    const db = makeTestDb('legacy_backup');

    // Legacy profile without achievements / equippedTitleId / seenJokers / bestCombo
    const legacyProfile = {
      id: 'default',
      xp: 120,
      level: 2,
      streak: 7,
      freezeCards: 1,
      lastCompletedDay: '2027-02-01',
      lastBackupDay: '2027-02-01',
      paper4Start: '2027-03-09',
      paper4End: '2027-03-18',
      sprintStart: '2027-03-22',
      examDate: '2027-04-09',
      dailyReviewCap: 120,
      unlockedJokers: ['scholar'],
      settings: {
        requestRetention: 0.88,
        animationSpeed: 'normal',
        customKeyboardFallback: false,
        audioFallbackMode: false,
      },
    };

    const legacyPayload = {
      version: 1,
      exportedAt: '2027-02-01T10:00:00.000Z',
      logicalDay: '2027-02-01',
      words: [makeWord('w1', 'alleviate')],
      cards: [makeCard('w1', { stability: 35, shiny: true })],
      reviews: [makeReview('r1', 'w1', '2027-02-01')],
      profile: legacyProfile,
      runState: null,
    };

    const imported = await importBackupJson(
      JSON.stringify(legacyPayload),
      db,
      new Date('2027-02-02T10:00:00+08:00'),
    );
    expect(imported.wordsCount).toBe(1);
    expect(imported.backfilledAchievementsCount).toBe(3); // first_review, streak_7, shiny_1

    const profile = await ensureProfile(db);
    expect(profile.achievements?.first_review?.unlocked).toBe(true);
    expect(profile.achievements?.streak_7?.unlocked).toBe(true);
    expect(profile.achievements?.shiny_1?.unlocked).toBe(true);
    expect(profile.seenJokers).toContain('scholar');
  });

  it('merges achievements (union with earliest timestamps), seen Jokers, and newer equippedTitleId in cloudSync', async () => {
    const localProfile: Profile = {
      ...DEFAULT_PROFILE,
      achievements: {
        first_review: { unlocked: true, unlockedAt: 2000 },
        streak_7: { unlocked: true, unlockedAt: 3000 },
      },
      equippedTitleId: 'first_review',
      equippedTitleUpdatedAt: 4000,
      seenJokers: ['phonetic'],
      unlockedJokers: ['phonetic'],
    };

    const remoteProfile: Profile = {
      ...DEFAULT_PROFILE,
      achievements: {
        first_review: { unlocked: true, unlockedAt: 1000 }, // earlier timestamp
        shiny_1: { unlocked: true, unlockedAt: 2500 },
      },
      equippedTitleId: 'shiny_1',
      equippedTitleUpdatedAt: 5000, // newer title update
      seenJokers: ['scholar'],
      unlockedJokers: ['scholar'],
    };

    const merged = mergeProfileForSync(localProfile, remoteProfile);
    expect(merged.achievements?.first_review?.unlockedAt).toBe(1000);
    expect(merged.achievements?.streak_7?.unlocked).toBe(true);
    expect(merged.achievements?.shiny_1?.unlocked).toBe(true);
    expect(merged.equippedTitleId).toBe('shiny_1');
    expect(merged.equippedTitleUpdatedAt).toBe(5000);
    expect(new Set(merged.seenJokers)).toEqual(new Set(['phonetic', 'scholar']));
    expect(new Set(merged.unlockedJokers)).toEqual(new Set(['phonetic', 'scholar']));

    // Also test end-to-end bidirectionalSyncWithCloud with an in-memory adapter
    const localDb = makeTestDb('sync_local');
    const remoteDb = makeTestDb('sync_remote');
    await localDb.profile.put(localProfile);
    await remoteDb.profile.put(remoteProfile);
    const { json: remoteJson } = await createBackupPayload(remoteDb);

    let uploadedJson = '';
    const adapter: CloudBackupAdapter = {
      provider: 'gist',
      async download() {
        return remoteJson;
      },
      async upload(backupJson) {
        uploadedJson = backupJson;
        return { syncTs: 9999, remoteId: 'gist-1' };
      },
    };

    const syncRes = await bidirectionalSyncWithCloud(adapter, localDb);
    expect(syncRes.merged).toBe(true);
    expect(uploadedJson).toContain('"shiny_1"');
    expect(uploadedJson).toContain('"streak_7"');

    const finalLocalProfile = await ensureProfile(localDb);
    expect(finalLocalProfile.achievements?.streak_7?.unlocked).toBe(true);
    expect(finalLocalProfile.achievements?.shiny_1?.unlocked).toBe(true);
    expect(finalLocalProfile.achievements?.first_review?.unlockedAt).toBe(1000);
    expect(finalLocalProfile.equippedTitleId).toBe('shiny_1');
  });

  it('merges words (refreshing zh), unreviewed cards (preserving knownSkipped/shiny), reviews (deduped), and rejects malformed remote JSON', async () => {
    const localDb = makeTestDb('sync_merge_local');
    const remoteDb = makeTestDb('sync_merge_remote');

    const localWord: Word = {
      ...makeWord('w1', 'address'),
      posList: ['n.'],
      senses: [{ pos: 'n.', zh: '地址' }],
      zh: 'n. 地址',
    };
    const remoteWord: Word = {
      ...makeWord('w1', 'address'),
      posList: ['v.'],
      senses: [{ pos: 'v.', zh: '处理；演讲' }],
      zh: 'v. 处理；演讲',
    };

    await localDb.words.put(localWord);
    await localDb.cards.put(makeCard('w1', { reps: 0, stability: 0, knownSkipped: false, shiny: false }));
    await localDb.reviews.put(makeReview('r_shared', 'w1', '2027-02-01', 1000));
    await localDb.reviews.put(makeReview('r_local', 'w1', '2027-02-02', 2000));
    await ensureProfile(localDb);

    await remoteDb.words.put(remoteWord);
    await remoteDb.cards.put(makeCard('w1', { reps: 0, stability: 0, knownSkipped: true, shiny: true }));
    await remoteDb.reviews.put(makeReview('r_shared', 'w1', '2027-02-01', 1000));
    await remoteDb.reviews.put(makeReview('r_remote', 'w1', '2027-02-03', 3000));
    await ensureProfile(remoteDb);

    const { json: remoteJson } = await createBackupPayload(remoteDb);

    const adapter: CloudBackupAdapter = {
      provider: 'gist',
      async download() {
        return remoteJson;
      },
      async upload() {
        return { syncTs: 12345, remoteId: 'gist-merge' };
      },
    };

    const res = await bidirectionalSyncWithCloud(adapter, localDb);
    expect(res.merged).toBe(true);
    expect(res.wordsCount).toBe(1);
    expect(res.reviewsCount).toBe(3);

    const mergedWord = await localDb.words.get('w1');
    expect(mergedWord?.senses).toHaveLength(2);
    expect(mergedWord?.zh).toContain('地址');
    expect(mergedWord?.zh).toContain('处理；演讲');

    const mergedCard = await localDb.cards.get('w1');
    expect(mergedCard?.knownSkipped).toBe(true);
    expect(mergedCard?.shiny).toBe(true);

    // Malformed remote JSON must throw a clear validation error
    const badAdapter: CloudBackupAdapter = {
      provider: 'kv',
      async download() {
        return JSON.stringify({ broken: true });
      },
      async upload() {
        return { syncTs: 1 };
      },
    };
    await expect(bidirectionalSyncWithCloud(badAdapter, localDb)).rejects.toThrow(
      /Invalid backup JSON/,
    );
  });

  it('deduplicates same headword with different IDs across two devices and remaps cards & reviews', async () => {
    const localDb = makeTestDb('dedup_local');
    const remoteDb = makeTestDb('dedup_remote');

    await localDb.words.put({
      ...makeWord('local_word_1', 'Alleviate'),
      posList: ['v.'],
      senses: [{ pos: 'v.', zh: '减轻' }],
      zh: 'v. 减轻',
    });
    await localDb.cards.put(makeCard('local_word_1', { reps: 1, stability: 2 }));
    await localDb.reviews.put(makeReview('r_local_1', 'local_word_1', '2027-02-01', 1000));
    await ensureProfile(localDb);

    await remoteDb.words.put({
      ...makeWord('remote_word_999', 'alleviate'),
      posList: ['v.'],
      senses: [{ pos: 'v.', zh: '缓解' }],
      zh: 'v. 缓解',
      tags: ['Writing'],
    });
    await remoteDb.cards.put(makeCard('remote_word_999', { reps: 3, stability: 15, shiny: true }));
    await remoteDb.reviews.put(makeReview('r_remote_1', 'remote_word_999', '2027-02-02', 2000));
    await ensureProfile(remoteDb);

    const { json: remoteJson } = await createBackupPayload(remoteDb);
    const adapter: CloudBackupAdapter = {
      provider: 'gist',
      async download() {
        return remoteJson;
      },
      async upload() {
        return { syncTs: 5555 };
      },
    };

    const res = await bidirectionalSyncWithCloud(adapter, localDb);
    expect(res.wordsCount).toBe(1);
    expect(res.cardsCount).toBe(1);
    expect(res.reviewsCount).toBe(2);

    const words = await localDb.words.toArray();
    expect(words).toHaveLength(1);
    expect(words[0].id).toBe('local_word_1');
    expect(words[0].zh).toContain('减轻');
    expect(words[0].zh).toContain('缓解');

    const reviews = await localDb.reviews.toArray();
    expect(reviews.every((r) => r.wordId === 'local_word_1')).toBe(true);
    const card = await localDb.cards.get('local_word_1');
    expect(card?.shiny).toBe(true);
    expect(card?.fsrs.reps).toBe(3);
  });

  it('evaluateAchievementProgress is side-effect-free and caps progressRatio at 1', () => {
    const snap = computeAchievementSnapshot({
      reviews: [makeReview('r1', 'w1'), makeReview('r2', 'w1')],
      cards: [],
      profile: { streak: 3, bestCombo: 5, ultimateBossClears: 0 },
    });
    const items = evaluateAchievementProgress(snap, {
      first_review: { unlocked: true, unlockedAt: 1234 },
    });
    const first = items.find((i) => i.definition.id === 'first_review')!;
    expect(first.unlocked).toBe(true);
    expect(first.progressRatio).toBe(1);
    const hundred = items.find((i) => i.definition.id === 'review_100')!;
    expect(hundred.unlocked).toBe(false);
    expect(hundred.currentValue).toBe(2);
    expect(hundred.progressRatio).toBeCloseTo(0.02);
  });
});
