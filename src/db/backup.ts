import type { Card, CloudBackupProvider, Profile, Review, RunState, Word } from '../types';
import { diffLogicalDays, getLogicalDay } from '../core/date';
import { db, ensureProfile, type WordDungeonDB } from './database';

export const BACKUP_SCHEMA_VERSION = 1;
export const BACKUP_REMINDER_DAYS = 7;

export interface BackupPayload {
  version: number;
  exportedAt: string;
  logicalDay: string;
  words: Word[];
  cards: Card[];
  reviews: Review[];
  profile: Profile;
  runState: RunState | null;
}

export interface PersistentStorageResult {
  supported: boolean;
  persisted: boolean;
}

export type BackupExportMethod =
  | 'share-json'
  | 'share-text'
  | 'blob-download'
  | 'clipboard'
  | 'manual';

export interface BackupExportResult {
  method: BackupExportMethod;
  filename: string;
  json: string;
  copiedToClipboard: boolean;
}

/**
 * Lightweight pluggable cloud sync adapter interface (e.g. GitHub Gist or Cloudflare KV).
 */
export interface CloudBackupAdapter {
  readonly provider: Exclude<CloudBackupProvider, 'none'>;
  upload(backupJson: string): Promise<{ syncTs: number; remoteId?: string }>;
  download(): Promise<string | null>;
}

export interface BackupEnvironment {
  navigator?: {
    storage?: {
      persist?: () => Promise<boolean>;
      persisted?: () => Promise<boolean>;
    };
    canShare?: (data: { files?: File[] }) => boolean;
    share?: (data: { files?: File[]; title?: string; text?: string }) => Promise<void>;
    clipboard?: {
      writeText?: (text: string) => Promise<void>;
    };
  };
  triggerBlobDownload?: (json: string, filename: string) => boolean;
}

function getDefaultEnvironment(): BackupEnvironment {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  return {
    navigator: nav,
    triggerBlobDownload: (json: string, filename: string): boolean => {
      if (typeof document === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) {
        return false;
      }
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      try {
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        return true;
      } finally {
        URL.revokeObjectURL(url);
      }
    },
  };
}

/**
 * Requests persistent IndexedDB storage via `navigator.storage.persist()` on app startup
 * and records the result on the user's Profile.
 */
export async function requestPersistentStorage(
  database: WordDungeonDB = db,
  env: BackupEnvironment = getDefaultEnvironment(),
): Promise<PersistentStorageResult> {
  const storage = env.navigator?.storage;
  if (!storage || typeof storage.persist !== 'function') {
    return { supported: false, persisted: false };
  }

  let persisted = false;
  try {
    persisted = await storage.persist();
  } catch {
    persisted = false;
  }

  const profile = await ensureProfile(database);
  await database.profile.put({
    ...profile,
    storagePersisted: persisted,
  });

  return { supported: true, persisted };
}

/**
 * Checks whether the user should be reminded to back up (never backed up, or >= 7 logical days ago).
 */
export function shouldRemindBackup(
  profile: Pick<Profile, 'lastBackupDay'>,
  now: Date = new Date(),
): boolean {
  if (!profile.lastBackupDay) {
    return true;
  }
  const today = getLogicalDay(now);
  return diffLogicalDays(profile.lastBackupDay, today) >= BACKUP_REMINDER_DAYS;
}

/**
 * Copies backup JSON text to the clipboard if available.
 */
export async function copyBackupJsonToClipboard(
  json: string,
  env: BackupEnvironment = getDefaultEnvironment(),
): Promise<boolean> {
  const writeText = env.navigator?.clipboard?.writeText;
  if (typeof writeText !== 'function') {
    return false;
  }
  try {
    await writeText(json);
    return true;
  } catch {
    return false;
  }
}

/**
 * Serializes all Dexie tables into a versioned BackupPayload + JSON string.
 */
export async function createBackupPayload(
  database: WordDungeonDB = db,
  now: Date = new Date(),
): Promise<{ payload: BackupPayload; json: string; filename: string }> {
  const logicalDay = getLogicalDay(now);
  const [words, cards, reviews, profile, runStates] = await Promise.all([
    database.words.toArray(),
    database.cards.toArray(),
    database.reviews.toArray(),
    ensureProfile(database),
    database.runState.toArray(),
  ]);

  const payload: BackupPayload = {
    version: BACKUP_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    logicalDay,
    words,
    cards,
    reviews,
    profile,
    runState: runStates[0] ?? null,
  };

  const json = JSON.stringify(payload, null, 2);
  const filename = `word-dungeon-backup-${logicalDay}.json`;
  return { payload, json, filename };
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

/**
 * Exports a full JSON backup with iOS Safari 3-tier graceful fallback:
 * 1. Tier 1: `navigator.share` with `application/json` File
 * 2. Tier 2: `navigator.share` with `text/plain` File (`.json.txt`)
 * 3. Tier 3: Blob download + optional clipboard copy helper
 */
export async function exportBackup(
  database: WordDungeonDB = db,
  options: {
    now?: Date;
    env?: BackupEnvironment;
    copyToClipboardOnFallback?: boolean;
  } = {},
): Promise<BackupExportResult> {
  const now = options.now ?? new Date();
  const env = options.env ?? getDefaultEnvironment();
  const copyOnFallback = options.copyToClipboardOnFallback ?? true;

  const { json, filename, payload } = await createBackupPayload(database, now);
  const nav = env.navigator;

  const markBackedUp = async () => {
    await database.profile.put({
      ...payload.profile,
      lastBackupDay: payload.logicalDay,
    });
  };

  // Tier 1: navigator.share with application/json File
  if (nav && typeof nav.share === 'function' && typeof File !== 'undefined') {
    const jsonFile = new File([json], filename, { type: 'application/json' });
    const canShareJson =
      typeof nav.canShare === 'function' ? nav.canShare({ files: [jsonFile] }) : true;
    if (canShareJson) {
      try {
        await nav.share({
          files: [jsonFile],
          title: 'Word Dungeon Backup',
        });
        await markBackedUp();
        return {
          method: 'share-json',
          filename,
          json,
          copiedToClipboard: false,
        };
      } catch (err) {
        if (isAbortError(err)) {
          throw err;
        }
        // Fall through to Tier 2 on MIME / share rejection
      }
    }

    // Tier 2: navigator.share with text/plain File (.json.txt)
    const txtFilename = `${filename}.txt`;
    const textFile = new File([json], txtFilename, { type: 'text/plain' });
    const canShareText =
      typeof nav.canShare === 'function' ? nav.canShare({ files: [textFile] }) : true;
    if (canShareText) {
      try {
        await nav.share({
          files: [textFile],
          title: 'Word Dungeon Backup',
        });
        await markBackedUp();
        return {
          method: 'share-text',
          filename: txtFilename,
          json,
          copiedToClipboard: false,
        };
      } catch (err) {
        if (isAbortError(err)) {
          throw err;
        }
        // Fall through to Tier 3
      }
    }
  }

  // Tier 3: Blob download + clipboard copy helper
  const downloaded = env.triggerBlobDownload ? env.triggerBlobDownload(json, filename) : false;
  const copiedToClipboard = copyOnFallback ? await copyBackupJsonToClipboard(json, env) : false;

  if (downloaded || copiedToClipboard) {
    await markBackedUp();
  }

  return {
    method: downloaded ? 'blob-download' : copiedToClipboard ? 'clipboard' : 'manual',
    filename,
    json,
    copiedToClipboard,
  };
}

function hydrateCardDates(card: Card): Card {
  return {
    ...card,
    fsrs: {
      ...card.fsrs,
      due: card.fsrs.due instanceof Date ? card.fsrs.due : new Date(card.fsrs.due),
      last_review:
        card.fsrs.last_review === undefined
          ? undefined
          : card.fsrs.last_review instanceof Date
            ? card.fsrs.last_review
            : new Date(card.fsrs.last_review),
    },
  };
}

/**
 * Validates and imports a backup JSON string into Dexie atomically.
 */
export async function importBackupJson(
  jsonText: string,
  database: WordDungeonDB = db,
): Promise<{ wordsCount: number; cardsCount: number; reviewsCount: number }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Invalid backup JSON: failed to parse JSON.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Invalid backup JSON: payload must be an object.');
  }

  const payload = parsed as Partial<BackupPayload>;
  if (
    typeof payload.version !== 'number' ||
    !Array.isArray(payload.words) ||
    !Array.isArray(payload.cards) ||
    !Array.isArray(payload.reviews) ||
    !payload.profile
  ) {
    throw new Error('Invalid backup JSON: missing required tables or version.');
  }

  const hydratedCards = payload.cards.map(hydrateCardDates);

  await database.transaction(
    'rw',
    [database.words, database.cards, database.reviews, database.profile, database.runState],
    async () => {
      await database.words.clear();
      await database.cards.clear();
      await database.reviews.clear();
      await database.profile.clear();
      await database.runState.clear();

      if (payload.words!.length > 0) {
        await database.words.bulkPut(payload.words!);
      }
      if (hydratedCards.length > 0) {
        await database.cards.bulkPut(hydratedCards);
      }
      if (payload.reviews!.length > 0) {
        await database.reviews.bulkPut(payload.reviews!);
      }
      await database.profile.put(payload.profile!);
      if (payload.runState) {
        await database.runState.put(payload.runState);
      }
    },
  );

  return {
    wordsCount: payload.words.length,
    cardsCount: hydratedCards.length,
    reviewsCount: payload.reviews.length,
  };
}

/**
 * Uploads the current database backup to a configured CloudBackupAdapter
 * and updates `profile.cloudBackup` and `profile.lastBackupDay`.
 */
export async function syncBackupToCloud(
  adapter: CloudBackupAdapter,
  database: WordDungeonDB = db,
  now: Date = new Date(),
): Promise<{ syncTs: number; remoteId?: string }> {
  const { json, payload } = await createBackupPayload(database, now);
  const result = await adapter.upload(json);
  await database.profile.put({
    ...payload.profile,
    lastBackupDay: payload.logicalDay,
    cloudBackup: {
      provider: adapter.provider,
      lastSyncTs: result.syncTs,
    },
  });
  return result;
}
