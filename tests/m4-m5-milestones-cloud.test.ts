import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmptyCard, State } from 'ts-fsrs';
import { createDatabase, ensureProfile, type WordDungeonDB } from '../src/db/database';
import { createBackupPayload, syncBackupToCloud } from '../src/db/backup';
import {
  createCloudflareKvAdapter,
  createGitHubGistAdapter,
  mergeBackupPayloads,
  restoreBackupFromCloud,
} from '../src/db/cloudSync';
import { createInitialCard } from '../src/core/scheduler';
import {
  applyHandToRunState,
  buildPaper4SpeakingSprint,
  buildSprintWeakestQueue,
  buildUltimateBossBlind,
  createUltimateBossRunState,
  getExamMilestoneState,
  popNextRunItem,
  rollShinyUpgrade,
} from '../src/core/game';
import { DEFAULT_PROFILE, type Card, type Word } from '../src/types';

const openDbs: WordDungeonDB[] = [];

function makeTestDb(suffix: string): WordDungeonDB {
  const db = createDatabase(`test_m4_m5_${suffix}_${Math.random().toString(36).slice(2)}`);
  openDbs.push(db);
  return db;
}

function makeWord(id: string, freqRank: number, tags: string[] = []): Word {
  return {
    id,
    headword: `word_${id}`,
    variants: [],
    posList: ['n.'],
    senses: [{ pos: 'n.', zh: `释义_${id}` }],
    zh: `n. 释义_${id}`,
    ipa: '/test/',
    freqRank,
    tags,
  };
}

function makeLearnedCard(wordId: string, stability: number, lapses = 0, knownSkipped = false): Card {
  return {
    wordId,
    fsrs: {
      ...createEmptyCard(new Date('2027-01-01T10:00:00+08:00')),
      state: State.Review,
      reps: 3,
      stability,
      lapses,
      scheduled_days: Math.round(stability),
      due: new Date('2027-03-01T10:00:00+08:00'),
    },
    lastLoggedDay: '2027-02-20',
    knownSkipped,
    shiny: false,
    rarity: 'common',
  };
}

afterEach(async () => {
  while (openDbs.length > 0) {
    const db = openDbs.pop()!;
    await db.delete();
  }
});

describe('M5 Exam Milestones: phase timeline & editable dates', () => {
  it('accurately resolves all 7 HKDSE 2027 milestone phases using 04:00 HKT logical day', () => {
    const profile = { ...DEFAULT_PROFILE };

    expect(getExamMilestoneState(profile, new Date('2027-02-15T10:00:00+08:00')).phase).toBe('regular');

    const p4 = getExamMilestoneState(profile, new Date('2027-03-09T04:00:00+08:00'));
    expect(p4.phase).toBe('paper4_speaking');
    expect(p4.isPaper4Period).toBe(true);
    expect(p4.recommendedTags).toEqual(['Speaking']);

    expect(getExamMilestoneState(profile, new Date('2027-03-20T10:00:00+08:00')).phase).toBe('pre_sprint');

    const sprint = getExamMilestoneState(profile, new Date('2027-03-22T04:00:00+08:00'));
    expect(sprint.phase).toBe('sprint');
    expect(sprint.isSprintPeriod).toBe(true);
    expect(sprint.isUltimateBossDay).toBe(false);

    const bossEve = getExamMilestoneState(profile, new Date('2027-04-08T10:00:00+08:00'));
    expect(bossEve.phase).toBe('ultimate_boss');
    expect(bossEve.isUltimateBossDay).toBe(true);
    expect(bossEve.ultimateBossDate).toBe('2027-04-08');

    expect(getExamMilestoneState(profile, new Date('2027-04-09T10:00:00+08:00')).phase).toBe('exam_day');
    expect(getExamMilestoneState(profile, new Date('2027-04-10T10:00:00+08:00')).phase).toBe('post_exam');
  });
});

describe('M5 Paper 4 Speaking Sprint, Sprint Weakness-First Queue & Ultimate Boss Blind', () => {
  it('builds Paper 4 Speaking tag sprint with readiness stats', () => {
    const now = new Date('2027-03-10T10:00:00+08:00');
    const words = [
      makeWord('s1', 1, ['Speaking']),
      makeWord('s2', 2, ['Speaking', 'Core']),
      makeWord('w1', 3, ['Writing']),
    ];
    const cards = [
      makeLearnedCard('s1', 35, 0), // Crown (mastered)
      makeLearnedCard('s2', 2, 2), // Hatchling (weak)
      makeLearnedCard('w1', 1, 3), // Writing (excluded)
    ];

    const sprint = buildPaper4SpeakingSprint({
      words,
      cards,
      profile: { ...DEFAULT_PROFILE },
      now,
    });
    expect(sprint.totalSpeakingWords).toBe(2);
    expect(sprint.masteredCount).toBe(1);
    expect(sprint.readinessPercent).toBe(50);
    expect(sprint.queue.batchQueue.map((i) => i.wordId)).toEqual(['s2', 's1']);
  });

  it('orders Sprint weakest queue by lowest stability / highest lapses and excludes knownSkipped', () => {
    const words = [
      makeWord('strong', 1),
      makeWord('weak_1', 2),
      makeWord('weak_2', 3),
      makeWord('skipped', 4),
    ];
    const cards = [
      makeLearnedCard('strong', 28, 0),
      makeLearnedCard('weak_1', 1.5, 4),
      makeLearnedCard('weak_2', 1.5, 1),
      makeLearnedCard('skipped', 0.5, 10, true),
    ];

    const queue = buildSprintWeakestQueue({ words, cards, limit: 10 });
    expect(queue.map((i) => i.wordId)).toEqual(['weak_1', 'weak_2', 'strong']);
  });

  it('builds Ultimate Boss Blind with weakest words and non-punitive no_hints_bonus (+2 Mult)', () => {
    const now = new Date('2027-04-08T10:00:00+08:00');
    const words = [makeWord('w1', 1), makeWord('w2', 2), makeWord('w3', 3)];
    const cards = [
      makeLearnedCard('w1', 15, 0),
      makeLearnedCard('w2', 1.2, 3),
      makeLearnedCard('w3', 5, 1),
    ];

    const plan = buildUltimateBossBlind({ words, cards, now });
    expect(plan.isUltimateBoss).toBe(true);
    expect(plan.blindType).toBe('boss');
    expect(plan.bossTwist).toBe('no_hints_bonus');
    expect(plan.items.map((i) => i.wordId)).toEqual(['w2', 'w3', 'w1']);

    let run = createUltimateBossRunState({ words, cards, now, seed: 'boss-eve' });
    expect(run.isUltimateBoss).toBe(true);
    expect(run.bossTwist).toBe('no_hints_bonus');

    // First question answered without hint -> gets +2 Mult boss twist bonus
    const p1 = popNextRunItem(run);
    const r1 = applyHandToRunState({
      runState: p1.runState,
      item: p1.item!,
      correct: true,
      usedHint: false,
    });
    expect(r1.scoreBreakdown.steps.some((s) => s.source === 'boss_twist:no_hints_bonus')).toBe(true);
    expect(r1.scoreBreakdown.finalMult).toBe(3); // 1 base + 2 no_hints_bonus

    // Second question answered with hint -> no boss twist bonus, but still earns full base score (non-punitive)
    const p2 = popNextRunItem(r1.runState);
    const r2 = applyHandToRunState({
      runState: p2.runState,
      item: p2.item!,
      correct: true,
      usedHint: true,
    });
    expect(r2.scoreBreakdown.steps.some((s) => s.source === 'boss_twist:no_hints_bonus')).toBe(false);
    expect(r2.scoreBreakdown.totalScore).toBeGreaterThan(0);
  });

  it('rolls 5% Shiny cosmetic upgrade only on correct reviews with interval >= 21 days', () => {
    const card = makeLearnedCard('w1', 25, 0);

    expect(rollShinyUpgrade({ card, correct: true, intervalDays: 20, rng: () => 0.01 }).becameShiny).toBe(false);
    expect(rollShinyUpgrade({ card, correct: false, intervalDays: 30, rng: () => 0.01 }).becameShiny).toBe(false);
    expect(rollShinyUpgrade({ card, correct: true, intervalDays: 21, rng: () => 0.06 }).becameShiny).toBe(false);

    const hit = rollShinyUpgrade({ card, correct: true, intervalDays: 21, rng: () => 0.049 });
    expect(hit.becameShiny).toBe(true);
    expect(hit.card.shiny).toBe(true);
  });
});

describe('M4 Cloud Sync Adapters: GitHub Gist & Cloudflare KV roundtrip', () => {
  it('uploads to private GitHub Gist (POST then PATCH) and restores atomically into Dexie', async () => {
    const db1 = makeTestDb('gist_src');
    const db2 = makeTestDb('gist_dst');
    const now = new Date('2026-12-26T10:00:00+08:00');
    await ensureProfile(db1);
    await db1.words.put(makeWord('w1', 1, ['Speaking']));
    await db1.cards.put(createInitialCard('w1', now));

    let storedContent = '';
    const methods: string[] = [];

    const mockFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      const method = init?.method ?? 'GET';
      methods.push(method);
      if (method === 'POST' || method === 'PATCH') {
        const parsed = JSON.parse(String(init?.body)) as {
          files: Record<string, { content: string }>;
        };
        storedContent = parsed.files['word-dungeon-backup.json'].content;
        return new Response(JSON.stringify({ id: 'gist_abc123' }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          id: 'gist_abc123',
          files: {
            'word-dungeon-backup.json': { content: storedContent, truncated: false },
          },
        }),
        { status: 200 },
      );
    }) as unknown as typeof fetch;

    const adapter = createGitHubGistAdapter({
      token: 'test-token',
      fetchImpl: mockFetch,
    });

    const firstSync = await syncBackupToCloud(adapter, db1, now);
    expect(firstSync.remoteId).toBe('gist_abc123');
    expect(adapter.getGistId()).toBe('gist_abc123');

    // Second sync uses PATCH on existing gistId
    await syncBackupToCloud(adapter, db1, now);
    expect(methods).toEqual(['POST', 'PATCH']);

    const profile1 = await ensureProfile(db1);
    expect(profile1.cloudBackup?.provider).toBe('gist');

    const restored = await restoreBackupFromCloud(adapter, db2);
    expect(restored.restored).toBe(true);
    expect(restored.wordsCount).toBe(1);
    expect((await db2.words.get('w1'))?.headword).toBe('word_w1');
  });

  it('uploads to Cloudflare KV adapter and restores into a fresh Dexie DB', async () => {
    const db1 = makeTestDb('kv_src');
    const db2 = makeTestDb('kv_dst');
    const now = new Date('2026-12-26T10:00:00+08:00');
    await ensureProfile(db1);
    await db1.words.put(makeWord('kv1', 1, ['Writing']));
    await db1.cards.put(createInitialCard('kv1', now));

    let kvValue = '';
    const mockFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'PUT') {
        kvValue = String(init.body);
        return new Response('OK', { status: 200 });
      }
      return new Response(kvValue, { status: 200 });
    }) as unknown as typeof fetch;

    const adapter = createCloudflareKvAdapter({
      endpointUrl: 'https://backup.example.workers.dev/kv',
      bearerToken: 'secret',
      fetchImpl: mockFetch,
    });

    await syncBackupToCloud(adapter, db1, now);
    const restored = await restoreBackupFromCloud(adapter, db2);
    expect(restored.restored).toBe(true);
    expect(restored.wordsCount).toBe(1);
    expect((await db2.words.get('kv1'))?.headword).toBe('word_kv1');
  });

  it('does not merge unrelated words when remote collides on local Word.id', async () => {
    const dbLocal = makeTestDb('collide_local');
    const dbRemote = makeTestDb('collide_remote');
    const now = new Date('2026-12-26T10:00:00+08:00');
    await ensureProfile(dbLocal);
    await ensureProfile(dbRemote);

    await dbLocal.words.put({
      ...makeWord('w1', 1),
      headword: 'apple',
      senses: [{ pos: 'n.', zh: '苹果' }],
      zh: 'n. 苹果',
    });
    await dbLocal.cards.put(createInitialCard('w1', now));

    await dbRemote.words.put({
      ...makeWord('w1', 2),
      headword: 'banana',
      senses: [{ pos: 'n.', zh: '香蕉' }],
      zh: 'n. 香蕉',
    });
    await dbRemote.cards.put({ ...createInitialCard('w1', now), shiny: true });
    await dbRemote.reviews.put({
      id: 'rev_banana',
      wordId: 'w1',
      ts: now.getTime(),
      rating: 3,
      mode: 'mcq',
      responseMs: 800,
    });

    const { payload: localPayload } = await createBackupPayload(dbLocal, now);
    const { payload: remotePayload } = await createBackupPayload(dbRemote, now);
    const merged = mergeBackupPayloads(localPayload, remotePayload, now);

    expect(merged.words).toHaveLength(2);
    const apple = merged.words.find((w) => w.headword === 'apple');
    const banana = merged.words.find((w) => w.headword === 'banana');
    expect(apple?.id).toBe('w1');
    expect(apple?.senses.map((s) => s.zh)).toEqual(['苹果']);
    expect(banana?.id).toBe('w1_remote_1');
    expect(banana?.senses.map((s) => s.zh)).toEqual(['香蕉']);

    expect(merged.cards.find((c) => c.wordId === 'w1')?.shiny).toBeFalsy();
    expect(merged.cards.find((c) => c.wordId === 'w1_remote_1')?.shiny).toBe(true);
    expect(merged.reviews.find((r) => r.id === 'rev_banana')?.wordId).toBe('w1_remote_1');
  });

  it('preserves bossClearedDay and starred cards when merging equal-progress payloads', async () => {
    const dbLocal = makeTestDb('star_local');
    const dbRemote = makeTestDb('star_remote');
    const now = new Date('2026-12-26T10:00:00+08:00');
    await ensureProfile(dbLocal);
    await ensureProfile(dbRemote);
    await dbRemote.profile.update('default', { bossClearedDay: '2027-04-08' });

    await dbLocal.words.put(makeWord('w1', 1));
    await dbLocal.cards.put(createInitialCard('w1', now));

    await dbRemote.words.put(makeWord('w1', 1));
    await dbRemote.cards.put({ ...createInitialCard('w1', now), starred: true });

    const { payload: localPayload } = await createBackupPayload(dbLocal, now);
    const { payload: remotePayload } = await createBackupPayload(dbRemote, now);
    const merged = mergeBackupPayloads(localPayload, remotePayload, now);

    expect(merged.profile.bossClearedDay).toBe('2027-04-08');
    expect(merged.cards.find((c) => c.wordId === 'w1')?.starred).toBe(true);
  });
});
