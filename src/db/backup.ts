import {
  DEFAULT_PROFILE,
  DEFAULT_PROFILE_ID,
  type Card,
  type CloudBackupProvider,
  type Profile,
  type Review,
  type RunState,
  type Word,
} from '../types';
import {
  checkAndUnlockAchievements,
  computeAchievementSnapshot,
  isAchievementId,
} from '../core/achievements';
import { diffLogicalDays, getLogicalDay } from '../core/date';
import { db, ensureProfile, type WordDungeonDB } from './database';

import { BACKUP_SCHEMA_VERSION, parseBackupJson } from './backupValidation';
export { BACKUP_SCHEMA_VERSION, parseBackupJson, BackupValidationError } from './backupValidation';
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
  await database.profile.update(profile.id, { storagePersisted: persisted });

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
  const clipboard = env.navigator?.clipboard;
  const writeText = clipboard?.writeText;
  if (typeof writeText !== 'function') {
    return false;
  }
  try {
    await writeText.call(clipboard, json);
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
  const { id } = await ensureProfile(database);
  // All five tables must describe the same committed hand, even with another tab open.
  const [words, cards, reviews, profile, runStates] = await database.transaction(
    'r',
    database.tables,
    () =>
      Promise.all([
        database.words.toArray(),
        database.cards.toArray(),
        database.reviews.toArray(),
        database.profile.get(id),
        database.runState.toArray(),
      ]),
  );
  if (!profile) throw new Error('Missing profile.');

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

  const markBackedUp = () =>
    database.profile.update(payload.profile.id, { lastBackupDay: payload.logicalDay });
  function canShare(file: File) {
    try {
      return nav?.canShare?.({ files: [file] }) ?? true;
    } catch {
      return false;
    }
  }

  // Tier 1: navigator.share with application/json File
  if (nav && typeof nav.share === 'function' && typeof File !== 'undefined') {
    const jsonFile = new File([json], filename, { type: 'application/json' });
    const canShareJson = canShare(jsonFile);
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
    const canShareText = canShare(textFile);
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
  let downloaded = false;
  try {
    downloaded = env.triggerBlobDownload?.(json, filename) ?? false;
  } catch {
    /* A blocked download can still fall back to a manual copy. */
  }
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

export interface BackupSummary {
  exportedAt: string;
  logicalDay: string;
  wordsCount: number;
  reviewsCount: number;
  hasRun: boolean;
}

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function normalizeExamDay(value: unknown, fallback: string): string {
  return typeof value === 'string' && ISO_DAY_RE.test(value) ? value : fallback;
}

export function normalizeImportedProfile(raw: Partial<Profile>): Profile {
  const rawAchievements = raw.achievements ?? {};
  const achievements: NonNullable<Profile['achievements']> = {};
  for (const [id, rec] of Object.entries(rawAchievements)) {
    if (isAchievementId(id) && rec && typeof rec === 'object') {
      achievements[id] = {
        unlocked: rec.unlocked === true,
        unlockedAt:
          rec.unlocked === true && typeof rec.unlockedAt === 'number' ? rec.unlockedAt : null,
      };
    }
  }

  const rawEquipped =
    typeof raw.equippedTitleId === 'string' && isAchievementId(raw.equippedTitleId)
      ? raw.equippedTitleId
      : null;

  return {
    ...DEFAULT_PROFILE,
    ...raw,
    id: DEFAULT_PROFILE_ID,
    paper4Start: normalizeExamDay(raw.paper4Start, DEFAULT_PROFILE.paper4Start),
    paper4End: normalizeExamDay(raw.paper4End, DEFAULT_PROFILE.paper4End),
    sprintStart: normalizeExamDay(raw.sprintStart, DEFAULT_PROFILE.sprintStart),
    examDate: normalizeExamDay(raw.examDate, DEFAULT_PROFILE.examDate),
    cloudBackup: raw.cloudBackup
      ? { ...raw.cloudBackup }
      : DEFAULT_PROFILE.cloudBackup
        ? { ...DEFAULT_PROFILE.cloudBackup }
        : undefined,
    unlockedJokers: Array.isArray(raw.unlockedJokers) ? [...raw.unlockedJokers] : [],
    seenJokers: Array.isArray(raw.seenJokers)
      ? Array.from(new Set(raw.seenJokers))
      : Array.isArray(raw.unlockedJokers)
        ? Array.from(new Set(raw.unlockedJokers))
        : [],
    settings: {
      ...DEFAULT_PROFILE.settings,
      ...(raw.settings ?? {}),
    },
    achievements,
    equippedTitleId: rawEquipped,
    equippedTitleUpdatedAt:
      typeof raw.equippedTitleUpdatedAt === 'number' ? raw.equippedTitleUpdatedAt : 0,
    bestCombo: typeof raw.bestCombo === 'number' ? Math.max(0, raw.bestCombo) : 0,
    ultimateBossClears:
      typeof raw.ultimateBossClears === 'number' ? Math.max(0, raw.ultimateBossClears) : 0,
  };
}

/**
 * Parses and validates a BackupPayload JSON string.
 */
export function parseBackupPayload(jsonText: string): BackupPayload {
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
    !payload.profile ||
    typeof payload.profile !== 'object'
  ) {
    throw new Error('Invalid backup JSON: missing required tables or version.');
  }

  return payload as BackupPayload;
}

/**
 * Validates and imports a backup JSON string into Dexie atomically in a single transaction.
 * Supports optional confirmation callback (work UI) or explicit Date (tests) and runs
 * silent achievement backfill before committing.
 */
export async function importBackupJson(
  jsonText: string,
  database: WordDungeonDB = db,
  confirmOrNow?: ((summary: BackupSummary) => boolean) | Date,
): Promise<{
  wordsCount: number;
  cardsCount: number;
  reviewsCount: number;
  backfilledAchievementsCount: number;
}> {
  const confirmRestore = typeof confirmOrNow === 'function' ? confirmOrNow : undefined;
  const now = confirmOrNow instanceof Date ? confirmOrNow : new Date();
  const payload = parseBackupJson(jsonText);
  const { words, cards, reviews, runState } = payload;

  if (
    confirmRestore &&
    !confirmRestore({
      exportedAt: payload.exportedAt,
      logicalDay: payload.logicalDay,
      wordsCount: words.length,
      reviewsCount: reviews.length,
      hasRun: !!runState && runState.phase !== 'completed',
    })
  ) {
    throw new DOMException('Restore cancelled', 'AbortError');
  }

  const normalizedProfile = normalizeImportedProfile(payload.profile);
  const activeRun = runState ?? null;
  const isLegacyProfile = payload.profile.achievements === undefined;

  let finalProfile: Profile = normalizedProfile;
  let backfilledAchievementsCount = 0;

  if (isLegacyProfile) {
    const snapshot = computeAchievementSnapshot({
      reviews,
      cards,
      profile: normalizedProfile,
      runState: activeRun,
    });
    const { achievements, newlyUnlocked } = checkAndUnlockAchievements({
      snapshot,
      existing: normalizedProfile.achievements,
      now,
    });
    backfilledAchievementsCount = newlyUnlocked.length;

    const mergedSeenJokers = Array.from(
      new Set([
        ...(normalizedProfile.seenJokers ?? []),
        ...(normalizedProfile.unlockedJokers ?? []),
        ...(activeRun?.jokers ?? []),
        ...(activeRun?.shop?.offers ?? []),
      ]),
    );

    const equippedId = normalizedProfile.equippedTitleId ?? null;
    const validatedEquippedId =
      equippedId && achievements[equippedId]?.unlocked === true ? equippedId : null;

    finalProfile = {
      ...normalizedProfile,
      achievements,
      equippedTitleId: validatedEquippedId,
      bestCombo: Math.max(normalizedProfile.bestCombo ?? 0, activeRun?.bestCombo ?? 0),
      ultimateBossClears: Math.max(
        normalizedProfile.ultimateBossClears ?? 0,
        snapshot.ultimateBossClears,
      ),
      seenJokers: mergedSeenJokers,
    };
  }

  await database.transaction('rw', database.tables, async () => {
    await Promise.all([
      database.words.clear(),
      database.cards.clear(),
      database.reviews.clear(),
      database.profile.clear(),
      database.runState.clear(),
    ]);
    if (words.length > 0) await database.words.bulkPut(words);
    if (cards.length > 0) await database.cards.bulkPut(cards);
    if (reviews.length > 0) await database.reviews.bulkPut(reviews);
    await database.profile.put(finalProfile);
    if (activeRun) await database.runState.put(activeRun);
  });

  return {
    wordsCount: words.length,
    cardsCount: cards.length,
    reviewsCount: reviews.length,
    backfilledAchievementsCount,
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
  await database.profile.update(payload.profile.id, {
    lastBackupDay: payload.logicalDay,
    cloudBackup: {
      provider: adapter.provider,
      lastSyncTs: result.syncTs,
    },
  });
  return result;
}
