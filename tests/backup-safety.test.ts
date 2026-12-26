import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDatabase,
  ensureProfile,
  importRowsIntoDatabase,
  type WordDungeonDB,
} from '../src/db/database';
import { createRunManager } from '../src/core/game';
import {
  createBackupPayload,
  importBackupJson,
  parseBackupJson,
  BackupValidationError,
  syncBackupToCloud,
  exportBackup,
  copyBackupJsonToClipboard,
  type BackupPayload,
} from '../src/db/backup';

const now = new Date('2027-02-14T09:01:01+08:00');
let db: WordDungeonDB;
let original: string;

beforeEach(async () => {
  db = createDatabase('backup-validation-' + Math.random());
  await ensureProfile(db);
  const { createdWords } = await importRowsIntoDatabase(
    [
      { headword: 'revise', zh: '複習' },
      { headword: 'improve', zh: '改善' },
    ],
    {},
    db,
    now,
  );
  await db.reviews.put({
    id: 'grade',
    wordId: createdWords[0].id,
    mode: 'mcq',
    day: '2027-02-12',
    rating: 2,
    ts: Date.parse('2027-02-12T00:00:00Z'),
  });
  await createRunManager(db).startDailyRun({ now });
  original = (await createBackupPayload(db, now)).json;
});
afterEach(async () => db.delete());

describe('backup safety', () => {
  it('restores the entire paused run and revives dates with summary confirmation', async () => {
    const confirm = vi.fn(() => true);
    const result = await importBackupJson('\uFEFF' + original, db, confirm);
    expect(result).toMatchObject({ wordsCount: 2, reviewsCount: 1, cardsCount: 2 });
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ hasRun: true, wordsCount: 2, logicalDay: '2027-02-14' }),
    );
    expect((await db.cards.toArray())[0].fsrs.due).toBeInstanceOf(Date);
    expect((await createBackupPayload(db, now)).json).toBe(original);
  });
  it('rejects malformed or conflicting tables before prompting or writing', async () => {
    const invalid: Array<(p: BackupPayload) => unknown> = [
      (p) => (p.version = 999),
      (p) => (p.logicalDay = '2027-02-30'),
      (p) => (p.words[0].senses = [null!]),
      (p) => p.words.push(p.words[0]),
      (p) => p.cards.pop(),
      (p) => (p.cards[0].fsrs.due = new Date('invalid')),
      (p) => (p.cards[0].fsrs.reps = -1),
      (p) => (p.cards[0].wordId = 'missing'),
      (p) => (p.cards[0].lastLoggedDay = '2026-13-01'),
      (p) => (p.cards[0].fsrs.stability = Infinity),
      (p) => (p.reviews[0].wordId = 'missing'),
      (p) => p.reviews.push(p.reviews[0]),
      (p) => (p.profile.settings.requestRetention = 0),
      (p) => (p.profile.timings = { cloze: [-999] }),
      (p) => (p.profile.id = 'another'),
      (p) => p.runState!.jokers.push('toString'),
      (p) => (p.runState!.batchQueue[0].wordId = 'missing'),
      (p) => (p.runState!.blindIndex = 99),
      (p) => (p.runState!.blinds![0].items[0].wordId = 'missing'),
      (p) => (p.runState!.practiceMode = 'retry'),
    ];
    const confirm = vi.fn(() => true);
    for (const modify of invalid) {
      const payload = parseBackupJson(original);
      modify(payload);
      await expect(importBackupJson(JSON.stringify(payload), db, confirm)).rejects.toBeInstanceOf(
        BackupValidationError,
      );
    }
    expect(confirm).not.toHaveBeenCalled();
    expect((await createBackupPayload(db, now)).json).toBe(original);
  });
  it('cancels a validated restore without touching any tables', async () => {
    await expect(importBackupJson(original, db, () => false)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect((await createBackupPayload(db, now)).json).toBe(original);
  });
  it('rolls back earlier writes if the last table fails during restore', async () => {
    const changed = parseBackupJson(original);
    changed.profile.xp = 999;
    changed.words[0].zh = 'This should not be stored';
    db.runState.hook('creating', () => {
      throw Error('Quota exhausted');
    });
    await expect(importBackupJson(JSON.stringify(changed), db)).rejects.toThrow();
    expect((await createBackupPayload(db, now)).json).toBe(original);
  });
  it('does not lose a concurrent grade while an upload or a share is outstanding', async () => {
    await syncBackupToCloud(
      {
        provider: 'kv',
        async upload(json) {
          expect(parseBackupJson(json).profile.xp).toBe(0);
          await db.profile.update('default', { xp: 37 });
          return { syncTs: now.getTime() };
        },
        async download() {
          return null;
        },
      },
      db,
      now,
    );
    expect((await ensureProfile(db)).xp).toBe(37);
    const result = await exportBackup(db, {
      now,
      env: {
        navigator: {
          async share() {
            await db.profile.update('default', { xp: 47 });
          },
        },
      },
    });
    expect(result.method).toBe('share-json');
    expect((await ensureProfile(db)).xp).toBe(47);
  });
  it('respects clipboard opt-out, maintains method context, and handles blocked downloads', async () => {
    const clipboard = {
      text: '',
      async writeText(value: string) {
        this.text = value;
      },
    };
    const env = {
      navigator: {
        clipboard,
        canShare: () => {
          throw Error('Blocked');
        },
        share: vi.fn(),
      },
      triggerBlobDownload: () => {
        throw Error('Blocked');
      },
    };
    const backup = await exportBackup(db, { now, env, copyToClipboardOnFallback: false });
    expect(backup.method).toBe('manual');
    expect(clipboard.text).toBe('');
    expect((await ensureProfile(db)).lastBackupDay).toBeNull();
    expect(await copyBackupJsonToClipboard('sample', env)).toBe(true);
    expect(clipboard.text).toBe('sample');
  });
});
