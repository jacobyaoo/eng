import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';
import { State } from 'ts-fsrs';
import {
  parseDelimitedText,
  parseSpreadsheetBuffer,
} from '../src/core/import';
import {
  createDatabase,
  ensureProfile,
  importRowsIntoDatabase,
  type WordDungeonDB,
} from '../src/db/database';
import {
  exportBackup,
  importBackupJson,
  normalizeImportedProfile,
  requestPersistentStorage,
  shouldRemindBackup,
  type BackupEnvironment,
} from '../src/db/backup';
import { createInitialCard } from '../src/core/scheduler';
import { getExamMilestoneState } from '../src/core/game';
import { DEFAULT_PROFILE, DEFAULT_PROFILE_ID } from '../src/types';

const openDbs: WordDungeonDB[] = [];

function makeTestDb(suffix: string): WordDungeonDB {
  const db = createDatabase(`test_import_backup_${suffix}_${Math.random().toString(36).slice(2)}`);
  openDbs.push(db);
  return db;
}

afterEach(async () => {
  while (openDbs.length > 0) {
    const db = openDbs.pop()!;
    await db.delete();
  }
});

describe('Case 11: Polysemous lossless merge on re-import & preserving FSRS progress', () => {
  it('merges posList, senses, tags, extraExamples, backfills Cloze/audio, and preserves FSRS card', async () => {
    const db = makeTestDb('polysemy');
    const now = new Date('2026-12-26T10:00:00+08:00');

    // First import: Tab-delimited text with initial noun sense and no cloze/audio
    const tsv1 = [
      'headword\tpos\tzh\texample\ttags',
      'address\tn.\t地址\tPlease write down your address.\tUnit1',
    ].join('\n');
    const rows1 = parseDelimitedText(tsv1);
    const firstImport = await importRowsIntoDatabase(rows1, { batchTags: ['Core'] }, db, now);
    expect(firstImport.createdWords.length).toBe(1);

    const originalWordId = firstImport.createdWords[0].id;

    // Simulate existing FSRS progress on this card
    const existingCard = await db.cards.get(originalWordId);
    expect(existingCard).toBeDefined();
    await db.cards.put({
      ...existingCard!,
      fsrs: {
        ...existingCard!.fsrs,
        state: State.Review,
        reps: 5,
        stability: 18.5,
      },
      lastLoggedDay: '2026-12-25',
    });

    // Second import: XLSX buffer with same headword (different case & extra spaces) + verb sense + Cloze + audio
    const sheetData = [
      ['word', 'pos', 'zh', 'example', 'clozeSentence', 'clozeAnswer', 'clozeVariants', 'audioUrl', 'tags'],
      [
        '  ADDRESS  ',
        'v.',
        '解决；处理',
        'We must address the root cause.',
        'The policy _____ public concerns.',
        'addressed',
        'addresses',
        'https://audio.example/address.mp3',
        'Writing',
      ],
    ];
    const ws = XLSX.utils.aoa_to_sheet(sheetData);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sheet1');
    const xlsxBytes = XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;

    const rows2 = parseSpreadsheetBuffer(xlsxBytes);
    const secondImport = await importRowsIntoDatabase(rows2, { batchTags: ['HKDSE'] }, db, now);

    expect(secondImport.createdWords.length).toBe(0);
    expect(secondImport.mergedWords.length).toBe(1);

    const mergedWord = await db.words.get(originalWordId);
    expect(mergedWord).toBeDefined();
    expect(mergedWord!.posList).toEqual(['n.', 'v.']);
    expect(mergedWord!.senses.length).toBe(2);
    expect(mergedWord!.zh).toContain('地址');
    expect(mergedWord!.zh).toContain('解决；处理');
    expect(mergedWord!.tags).toEqual(['Unit1', 'Core', 'Writing', 'HKDSE']);
    expect(mergedWord!.example).toBe('Please write down your address.');
    expect(mergedWord!.extraExamples).toEqual(['We must address the root cause.']);
    expect(mergedWord!.clozeSentence).toBe('The policy _____ public concerns.');
    expect(mergedWord!.clozeAnswer).toBe('addressed');
    expect(mergedWord!.clozeVariants).toEqual(['addresses']);
    expect(mergedWord!.audioUrl).toBe('https://audio.example/address.mp3');

    // FSRS progress MUST be completely untouched
    const cardAfterMerge = await db.cards.get(originalWordId);
    expect(cardAfterMerge!.fsrs.reps).toBe(5);
    expect(cardAfterMerge!.fsrs.stability).toBe(18.5);
    expect(cardAfterMerge!.lastLoggedDay).toBe('2026-12-25');
  });
});

describe('Case 12: backup.ts iOS 3-tier fallback, persistence, 7-day reminder & JSON roundtrip', () => {
  it('gracefully falls back from JSON share -> text/plain share -> Blob download / clipboard', async () => {
    const db = makeTestDb('backup_fallback');
    const now = new Date('2026-12-26T10:00:00+08:00');
    await ensureProfile(db);
    await db.words.put({
      id: 'w1',
      headword: 'resilient',
      variants: [],
      posList: ['adj.'],
      senses: [{ pos: 'adj.', zh: '有韧性的' }],
      zh: 'adj. 有韧性的',
      ipa: '/rɪˈzɪliənt/',
      freqRank: 1,
      tags: ['Core'],
    });
    await db.cards.put(createInitialCard('w1', now));

    // Tier 1 rejected (application/json rejected) -> succeeds on Tier 2 (text/plain)
    const shareCalls: string[] = [];
    const envTier2: BackupEnvironment = {
      navigator: {
        canShare: ({ files }) => {
          const type = files?.[0]?.type ?? '';
          return type === 'text/plain';
        },
        share: async ({ files }) => {
          shareCalls.push(files?.[0]?.type ?? '');
        },
      },
    };
    const resTier2 = await exportBackup(db, { now, env: envTier2 });
    expect(resTier2.method).toBe('share-text');
    expect(resTier2.filename).toBe('word-dungeon-backup-2026-12-26.json.txt');
    expect(shareCalls).toEqual(['text/plain']);

    // Both Tier 1 and Tier 2 throw MIME/TypeError -> falls back to Tier 3 (Blob download + clipboard)
    const downloadSpy = vi.fn(() => true);
    const clipboardSpy = vi.fn(async () => {});
    const envTier3: BackupEnvironment = {
      navigator: {
        canShare: () => true,
        share: async () => {
          throw new TypeError('Unsupported MIME type');
        },
        clipboard: {
          writeText: clipboardSpy,
        },
      },
      triggerBlobDownload: downloadSpy,
    };

    const resTier3 = await exportBackup(db, { now, env: envTier3 });
    expect(resTier3.method).toBe('blob-download');
    expect(resTier3.copiedToClipboard).toBe(true);
    expect(downloadSpy).toHaveBeenCalledTimes(1);
    expect(clipboardSpy).toHaveBeenCalledTimes(1);

    // Import roundtrip into a fresh DB
    const db2 = makeTestDb('backup_restore');
    const restored = await importBackupJson(resTier3.json, db2);
    expect(restored.wordsCount).toBe(1);
    expect(restored.cardsCount).toBe(1);
    const restoredCard = await db2.cards.get('w1');
    expect(restoredCard?.fsrs.due).toBeInstanceOf(Date);
  });

  it('requests persistent storage and detects 7-day backup reminder', async () => {
    const db = makeTestDb('persist_remind');
    const persistResult = await requestPersistentStorage(db, {
      navigator: {
        storage: {
          persist: async () => true,
        },
      },
    });
    expect(persistResult).toEqual({ supported: true, persisted: true });

    const profile = await ensureProfile(db);
    expect(profile.storagePersisted).toBe(true);

    expect(shouldRemindBackup({ lastBackupDay: null }, new Date('2026-12-26T10:00:00+08:00'))).toBe(true);
    expect(
      shouldRemindBackup({ lastBackupDay: '2026-12-20' }, new Date('2026-12-26T10:00:00+08:00')),
    ).toBe(false);
    expect(
      shouldRemindBackup({ lastBackupDay: '2026-12-19' }, new Date('2026-12-26T10:00:00+08:00')),
    ).toBe(true);
  });

  it('normalizes malformed exam dates and enforces DEFAULT_PROFILE_ID on imported profiles', () => {
    const normalized = normalizeImportedProfile({
      id: 'wrong-id',
      paper4Start: '',
      paper4End: '2027/03/26',
      sprintStart: 'invalid',
      examDate: '',
    });

    expect(normalized.id).toBe(DEFAULT_PROFILE_ID);
    expect(normalized.paper4Start).toBe(DEFAULT_PROFILE.paper4Start);
    expect(normalized.paper4End).toBe(DEFAULT_PROFILE.paper4End);
    expect(normalized.sprintStart).toBe(DEFAULT_PROFILE.sprintStart);
    expect(normalized.examDate).toBe(DEFAULT_PROFILE.examDate);
    expect(() =>
      getExamMilestoneState(normalized, new Date('2026-12-26T10:00:00+08:00')),
    ).not.toThrow();
  });
});
