import type {
  AchievementId,
  AchievementRecord,
  Card,
  CardRarity,
  Profile,
  Review,
  Word,
} from '../types';
import { isAchievementId } from '../core/achievements';
import { getLogicalDay } from '../core/date';
import { formatZhFromSenses, normalizeHeadwordKey } from '../core/import';
import { db, type WordDungeonDB } from './database';
import {
  createBackupPayload,
  importBackupJson,
  normalizeImportedProfile,
  parseBackupPayload,
  type BackupPayload,
  type CloudBackupAdapter,
} from './backup';

export const DEFAULT_GIST_FILENAME = 'word-dungeon-backup.json';

export interface GitHubGistAdapterConfig {
  token: string;
  gistId?: string;
  filename?: string;
  description?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Lightweight private GitHub Gist cloud backup adapter.
 * - If `gistId` is provided, updates that gist via PATCH; otherwise creates a new private gist via POST.
 * - `download()` fetches the raw backup JSON from the configured gist.
 */
export function createGitHubGistAdapter(config: GitHubGistAdapterConfig): CloudBackupAdapter & {
  getGistId(): string | undefined;
} {
  let currentGistId = config.gistId?.trim() || undefined;
  const filename = config.filename ?? DEFAULT_GIST_FILENAME;
  const description = config.description ?? 'Word Dungeon Personal Backup';
  const fetchFn = config.fetchImpl ?? fetch;

  const authHeaders = {
    Authorization: `Bearer ${config.token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
  };

  return {
    provider: 'gist',
    getGistId() {
      return currentGistId;
    },
    async upload(backupJson: string): Promise<{ syncTs: number; remoteId?: string }> {
      const url = currentGistId
        ? `https://api.github.com/gists/${encodeURIComponent(currentGistId)}`
        : 'https://api.github.com/gists';
      const method = currentGistId ? 'PATCH' : 'POST';

      const body = currentGistId
        ? { files: { [filename]: { content: backupJson } } }
        : {
            description,
            public: false,
            files: { [filename]: { content: backupJson } },
          };

      const res = await fetchFn(url, {
        method,
        headers: authHeaders,
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        throw new Error(`GitHub Gist upload failed with HTTP ${res.status}`);
      }

      const data = (await res.json()) as { id?: string };
      if (data.id) {
        currentGistId = data.id;
      }

      return {
        syncTs: Date.now(),
        remoteId: currentGistId,
      };
    },
    async download(): Promise<string | null> {
      if (!currentGistId) {
        return null;
      }
      const res = await fetchFn(
        `https://api.github.com/gists/${encodeURIComponent(currentGistId)}`,
        {
          method: 'GET',
          headers: authHeaders,
        },
      );
      if (res.status === 404) {
        return null;
      }
      if (!res.ok) {
        throw new Error(`GitHub Gist download failed with HTTP ${res.status}`);
      }
      const data = (await res.json()) as {
        files?: Record<string, { content?: string; truncated?: boolean; raw_url?: string }>;
      };
      const file = data.files?.[filename];
      if (!file) {
        return null;
      }
      if (file.truncated && file.raw_url) {
        const rawRes = await fetchFn(file.raw_url, {
          method: 'GET',
          headers: { Authorization: `Bearer ${config.token}` },
        });
        if (!rawRes.ok) {
          throw new Error(`GitHub Gist raw download failed with HTTP ${rawRes.status}`);
        }
        return rawRes.text();
      }
      return file.content ?? null;
    },
  };
}

export interface CloudflareKvAdapterConfig {
  /** Base endpoint URL of the user's private Cloudflare Worker KV backup endpoint. */
  endpointUrl: string;
  /** Optional bearer token / shared secret for the endpoint. */
  bearerToken?: string;
  /** Storage key name (defaults to 'word-dungeon-backup'). */
  key?: string;
  fetchImpl?: typeof fetch;
}

/**
 * Lightweight Cloudflare Worker / KV HTTP cloud backup adapter.
 * Uses PUT `<endpointUrl>/<key>` to upload JSON and GET `<endpointUrl>/<key>` to download JSON.
 */
export function createCloudflareKvAdapter(config: CloudflareKvAdapterConfig): CloudBackupAdapter {
  const base = config.endpointUrl.replace(/\/+$/, '');
  const key = config.key ?? 'word-dungeon-backup';
  const url = `${base}/${encodeURIComponent(key)}`;
  const fetchFn = config.fetchImpl ?? fetch;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (config.bearerToken) {
    headers.Authorization = `Bearer ${config.bearerToken}`;
  }

  return {
    provider: 'kv',
    async upload(backupJson: string): Promise<{ syncTs: number; remoteId?: string }> {
      const res = await fetchFn(url, {
        method: 'PUT',
        headers,
        body: backupJson,
      });
      if (!res.ok) {
        throw new Error(`Cloudflare KV upload failed with HTTP ${res.status}`);
      }
      return {
        syncTs: Date.now(),
        remoteId: key,
      };
    },
    async download(): Promise<string | null> {
      const res = await fetchFn(url, {
        method: 'GET',
        headers,
      });
      if (res.status === 404) {
        return null;
      }
      if (!res.ok) {
        throw new Error(`Cloudflare KV download failed with HTTP ${res.status}`);
      }
      const text = await res.text();
      return text.trim() ? text : null;
    },
  };
}

/**
 * Downloads the latest backup JSON from a CloudBackupAdapter and restores it atomically into Dexie.
 */
export async function restoreBackupFromCloud(
  adapter: CloudBackupAdapter,
  database: WordDungeonDB = db,
): Promise<{
  restored: boolean;
  wordsCount: number;
  cardsCount: number;
  reviewsCount: number;
  backfilledAchievementsCount?: number;
}> {
  const jsonText = await adapter.download();
  if (!jsonText) {
    return { restored: false, wordsCount: 0, cardsCount: 0, reviewsCount: 0 };
  }
  const counts = await importBackupJson(jsonText, database);
  return {
    restored: true,
    ...counts,
  };
}

const RARITY_ORDER: Record<CardRarity, number> = {
  common: 0,
  uncommon: 1,
  rare: 2,
  epic: 3,
  legendary: 4,
};

function mergeStringSet(a?: ReadonlyArray<string>, b?: ReadonlyArray<string>): string[] {
  return Array.from(new Set([...(a ?? []), ...(b ?? [])]));
}

function pickLaterDay(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return a >= b ? a : b;
}

/**
 * Deterministically merges two Profile objects for bidirectional cloud sync:
 * - Achievements: union of unlocked records, keeping the earlier `unlockedAt` timestamp
 * - Seen/unlocked Jokers: union
 * - `equippedTitleId`: keeps whichever side has the newer `equippedTitleUpdatedAt`
 *   (validated against the merged unlocked achievements)
 */
export function mergeProfileForSync(localRaw: Profile, remoteRaw: Profile): Profile {
  const local = normalizeImportedProfile(localRaw);
  const remote = normalizeImportedProfile(remoteRaw);

  const mergedAchievements: Partial<Record<AchievementId, AchievementRecord>> = {};
  const allAchievementIds = new Set<string>([
    ...Object.keys(local.achievements ?? {}),
    ...Object.keys(remote.achievements ?? {}),
  ]);

  for (const id of allAchievementIds) {
    if (!isAchievementId(id)) {
      continue;
    }
    const lRec = local.achievements?.[id];
    const rRec = remote.achievements?.[id];
    const lUnlocked = lRec?.unlocked === true;
    const rUnlocked = rRec?.unlocked === true;

    if (lUnlocked && rUnlocked) {
      const lTs = typeof lRec.unlockedAt === 'number' ? lRec.unlockedAt : null;
      const rTs = typeof rRec.unlockedAt === 'number' ? rRec.unlockedAt : null;
      let unlockedAt: number | null;
      if (lTs !== null && rTs !== null) {
        unlockedAt = Math.min(lTs, rTs);
      } else {
        unlockedAt = lTs ?? rTs;
      }
      mergedAchievements[id] = { unlocked: true, unlockedAt };
    } else if (lUnlocked) {
      mergedAchievements[id] = { unlocked: true, unlockedAt: lRec.unlockedAt ?? null };
    } else if (rUnlocked) {
      mergedAchievements[id] = { unlocked: true, unlockedAt: rRec.unlockedAt ?? null };
    }
  }

  const localTitleTs = local.equippedTitleUpdatedAt ?? 0;
  const remoteTitleTs = remote.equippedTitleUpdatedAt ?? 0;

  let chosenTitleId: AchievementId | null;
  let chosenTitleTs: number;
  if (remoteTitleTs > localTitleTs) {
    chosenTitleId = remote.equippedTitleId ?? null;
    chosenTitleTs = remoteTitleTs;
  } else if (localTitleTs > remoteTitleTs) {
    chosenTitleId = local.equippedTitleId ?? null;
    chosenTitleTs = localTitleTs;
  } else {
    chosenTitleId = local.equippedTitleId ?? remote.equippedTitleId ?? null;
    chosenTitleTs = Math.max(localTitleTs, remoteTitleTs);
  }

  if (chosenTitleId && mergedAchievements[chosenTitleId]?.unlocked !== true) {
    chosenTitleId = null;
  }

  const unlockedJokers = mergeStringSet(local.unlockedJokers, remote.unlockedJokers);
  const seenJokers = mergeStringSet(
    mergeStringSet(local.seenJokers, remote.seenJokers),
    unlockedJokers,
  );

  return {
    ...local,
    xp: Math.max(local.xp, remote.xp),
    level: Math.max(local.level, remote.level),
    streak: Math.max(local.streak, remote.streak),
    freezeCards: Math.max(local.freezeCards, remote.freezeCards),
    lastCompletedDay: pickLaterDay(local.lastCompletedDay, remote.lastCompletedDay),
    lastBackupDay: pickLaterDay(local.lastBackupDay, remote.lastBackupDay),
    bossClearedDay:
      pickLaterDay(local.bossClearedDay ?? null, remote.bossClearedDay ?? null) ?? undefined,
    bestCombo: Math.max(local.bestCombo ?? 0, remote.bestCombo ?? 0),
    ultimateBossClears: Math.max(local.ultimateBossClears ?? 0, remote.ultimateBossClears ?? 0),
    unlockedJokers,
    seenJokers,
    achievements: mergedAchievements,
    equippedTitleId: chosenTitleId,
    equippedTitleUpdatedAt: chosenTitleTs,
  };
}

function mergeWordsForSync(
  localWords: ReadonlyArray<Word>,
  remoteWords: ReadonlyArray<Word>,
): { words: Word[]; remoteIdMap: Map<string, string> } {
  const byId = new Map<string, Word>();
  const idByHeadword = new Map<string, string>();
  const remoteIdMap = new Map<string, string>();

  for (const w of localWords) {
    byId.set(w.id, { ...w });
    const key = normalizeHeadwordKey(w.headword);
    if (key && !idByHeadword.has(key)) {
      idByHeadword.set(key, w.id);
    }
  }

  for (const rw of remoteWords) {
    const key = normalizeHeadwordKey(rw.headword);
    const matchedId = key ? idByHeadword.get(key) : undefined;
    const lw = matchedId ? byId.get(matchedId) : undefined;

    if (!lw) {
      let targetId = rw.id;
      if (byId.has(targetId)) {
        let suffix = 1;
        while (byId.has(`${rw.id}_remote_${suffix}`)) {
          suffix += 1;
        }
        targetId = `${rw.id}_remote_${suffix}`;
      }
      byId.set(targetId, targetId === rw.id ? { ...rw } : { ...rw, id: targetId });
      if (key) {
        idByHeadword.set(key, targetId);
      }
      remoteIdMap.set(rw.id, targetId);
      continue;
    }

    remoteIdMap.set(rw.id, lw.id);
    const senseKeys = new Set(lw.senses.map((s) => `${s.pos.toLowerCase()}::${s.zh.trim()}`));
    const mergedSenses = [...lw.senses];
    for (const s of rw.senses) {
      const k = `${s.pos.toLowerCase()}::${s.zh.trim()}`;
      if (!senseKeys.has(k)) {
        senseKeys.add(k);
        mergedSenses.push(s);
      }
    }
    byId.set(lw.id, {
      ...lw,
      variants: mergeStringSet(lw.variants, rw.variants),
      posList: mergeStringSet(lw.posList, rw.posList),
      senses: mergedSenses,
      zh: formatZhFromSenses(mergedSenses, lw.zh || rw.zh),
      tags: mergeStringSet(lw.tags, rw.tags),
      extraExamples: mergeStringSet(lw.extraExamples, rw.extraExamples),
      clozeVariants: mergeStringSet(lw.clozeVariants, rw.clozeVariants),
      example: lw.example ?? rw.example,
      clozeSentence: lw.clozeSentence ?? rw.clozeSentence,
      clozeAnswer: lw.clozeAnswer ?? rw.clozeAnswer,
      audioUrl: lw.audioUrl ?? rw.audioUrl,
      enDef: lw.enDef ?? rw.enDef,
      ipa: lw.ipa || rw.ipa,
    });
  }

  return {
    words: Array.from(byId.values()),
    remoteIdMap,
  };
}

function getLastReviewMs(card: Card): number {
  if (!card.fsrs.last_review) {
    return 0;
  }
  const ts =
    card.fsrs.last_review instanceof Date
      ? card.fsrs.last_review.getTime()
      : Date.parse(String(card.fsrs.last_review));
  return Number.isFinite(ts) ? ts : 0;
}

function mergeCardsForSync(
  localCards: ReadonlyArray<Card>,
  remoteCards: ReadonlyArray<Card>,
  remoteIdMap: ReadonlyMap<string, string>,
): Card[] {
  const byWordId = new Map<string, Card>();
  for (const c of localCards) {
    byWordId.set(c.wordId, c);
  }
  for (const rawRc of remoteCards) {
    const mappedWordId = remoteIdMap.get(rawRc.wordId) ?? rawRc.wordId;
    const rc: Card = mappedWordId === rawRc.wordId ? rawRc : { ...rawRc, wordId: mappedWordId };
    const lc = byWordId.get(rc.wordId);
    if (!lc) {
      byWordId.set(rc.wordId, rc);
      continue;
    }
    const lDay = lc.lastLoggedDay ?? '';
    const rDay = rc.lastLoggedDay ?? '';
    const lReps = lc.fsrs.reps ?? 0;
    const rReps = rc.fsrs.reps ?? 0;
    const lReviewMs = getLastReviewMs(lc);
    const rReviewMs = getLastReviewMs(rc);

    const sameProgress = rDay === lDay && rReps === lReps && rReviewMs === lReviewMs;
    const pickRemote =
      rDay > lDay ||
      (rDay === lDay && rReps > lReps) ||
      (rDay === lDay && rReps === lReps && rReviewMs > lReviewMs);
    const base = pickRemote ? rc : lc;
    const rarity: CardRarity =
      RARITY_ORDER[rc.rarity] > RARITY_ORDER[lc.rarity] ? rc.rarity : lc.rarity;
    byWordId.set(rc.wordId, {
      ...base,
      knownSkipped: sameProgress
        ? lc.knownSkipped === true || rc.knownSkipped === true
        : base.knownSkipped,
      starred: sameProgress ? lc.starred === true || rc.starred === true : base.starred,
      shiny: lc.shiny === true || rc.shiny === true,
      rarity,
    });
  }
  return Array.from(byWordId.values());
}

function mergeReviewsForSync(
  localReviews: ReadonlyArray<Review>,
  remoteReviews: ReadonlyArray<Review>,
  remoteIdMap: ReadonlyMap<string, string>,
): Review[] {
  const byId = new Map<string, Review>();
  for (const r of localReviews) {
    byId.set(r.id, r);
  }
  for (const rawR of remoteReviews) {
    if (!byId.has(rawR.id)) {
      const mappedWordId = remoteIdMap.get(rawR.wordId) ?? rawR.wordId;
      byId.set(
        rawR.id,
        mappedWordId === rawR.wordId ? rawR : { ...rawR, wordId: mappedWordId },
      );
    }
  }
  return Array.from(byId.values()).sort((a, b) => a.ts - b.ts || a.id.localeCompare(b.id));
}

/**
 * Deterministically merges local and remote BackupPayloads for bidirectional cloud sync.
 * Matches words by normalized headword key so identical vocab imported on two devices never duplicates,
 * and remaps remote Card/Review wordIds accordingly.
 */
export function mergeBackupPayloads(
  local: BackupPayload,
  remote: BackupPayload,
  now: Date = new Date(),
): BackupPayload {
  const { words, remoteIdMap } = mergeWordsForSync(local.words, remote.words);
  return {
    version: Math.max(local.version, remote.version),
    exportedAt: now.toISOString(),
    logicalDay: getLogicalDay(now),
    words,
    cards: mergeCardsForSync(local.cards, remote.cards, remoteIdMap),
    reviews: mergeReviewsForSync(local.reviews, remote.reviews, remoteIdMap),
    profile: mergeProfileForSync(local.profile, remote.profile),
    runState: local.runState ?? remote.runState ?? null,
  };
}

/**
 * Performs bidirectional cloud sync:
 * 1. Downloads remote backup (if present)
 * 2. Validates and deterministically merges local & remote payloads
 * 3. Persists merged state into Dexie (with atomic achievement backfill) and uploads merged JSON
 */
export async function bidirectionalSyncWithCloud(
  adapter: CloudBackupAdapter,
  database: WordDungeonDB = db,
  now: Date = new Date(),
): Promise<{
  merged: boolean;
  syncTs: number;
  remoteId?: string;
  wordsCount: number;
  cardsCount: number;
  reviewsCount: number;
}> {
  const { payload: localPayload } = await createBackupPayload(database, now);
  const remoteJson = await adapter.download();

  let mergedPayload = localPayload;
  let merged = false;

  if (remoteJson) {
    const parsedRemote = parseBackupPayload(remoteJson);
    mergedPayload = mergeBackupPayloads(localPayload, parsedRemote, now);
    merged = true;
    await importBackupJson(JSON.stringify(mergedPayload), database, now);
  }

  const { json: finalJson, payload: finalPayload } = await createBackupPayload(database, now);
  const uploadResult = await adapter.upload(finalJson);

  await database.profile.put({
    ...finalPayload.profile,
    lastBackupDay: finalPayload.logicalDay,
    cloudBackup: {
      provider: adapter.provider,
      lastSyncTs: uploadResult.syncTs,
    },
  });

  return {
    merged,
    syncTs: uploadResult.syncTs,
    remoteId: uploadResult.remoteId,
    wordsCount: finalPayload.words.length,
    cardsCount: finalPayload.cards.length,
    reviewsCount: finalPayload.reviews.length,
  };
}

