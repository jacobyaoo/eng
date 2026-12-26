import { createGitHubGistAdapter, mergeProfileForSync } from '../db/cloudSync';
import {
  BACKUP_SCHEMA_VERSION,
  createBackupPayload,
  importBackupJson,
  type BackupPayload,
  type CloudBackupAdapter,
} from '../db/backup';
import { db } from '../db/database';
import { normalizeHeadwordKey } from '../core/import';
import { calcLevelFromXp } from '../core/mastery';

const file = 'word-dungeon.json';
export class SyncError extends Error {}
export function gistAdapter(id: string, token: string): CloudBackupAdapter {
  if (!/^[a-f0-9]{5,64}$/i.test(id) || !token) throw new SyncError('Enter a Gist ID and token.');
  const url = 'https://api.github.com/gists/' + id;
  // Keep the UI's secret-only policy and never forward credentials to a raw file URL.
  const adapter = createGitHubGistAdapter({
    gistId: id,
    token,
    filename: file,
    fetchImpl: async (input, init) => {
      if (input !== url) throw new SyncError('Unexpected Gist URL.');
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 20000);
      try {
        const response = await fetch(input, {
          ...init,
          cache: 'no-store',
          redirect: 'error',
          credentials: 'omit',
          signal: controller.signal,
        });
        if (!response.ok)
          throw new SyncError(
            'GitHub ' + response.status + ' · Check your Gist ID and token permissions.',
          );
        const gist = await response.clone().json();
        if (gist.public !== false || gist.id !== id)
          throw new SyncError('Use a secret Gist. Public Gists are blocked.');
        if (gist.files[file]?.truncated)
          throw new SyncError('Incomplete Gist · Use a complete local JSON backup.');
        return response;
      } finally {
        clearTimeout(timer);
      }
    },
  });
  return {
    provider: 'gist',
    async upload(json) {
      if (new Blob([json]).size > 1000000)
        throw new SyncError('Over 1 MB · Export a local backup instead.');
      await adapter.download();
      return adapter.upload(json);
    },
    download: adapter.download,
  };
}

// Merge snapshots only. Never replay answers or recompute schedules.
export async function pullGist(adapter: CloudBackupAdapter) {
  const json = await adapter.download();
  if (!json) throw new SyncError('No word-dungeon.json in this Gist.');
  const incoming: BackupPayload = JSON.parse(json);
  const invalid = new SyncError('Invalid or conflicting backup. Local data is unchanged.');
  if (
    incoming.version !== BACKUP_SCHEMA_VERSION ||
    !Array.isArray(incoming.words) ||
    !Array.isArray(incoming.cards) ||
    !Array.isArray(incoming.reviews) ||
    !Number.isSafeInteger(incoming.profile?.xp)
  )
    throw invalid;
  await db.transaction('rw', db.tables, async () => {
    const { payload } = await createBackupPayload();
    if (
      payload.runState?.logicalDay === payload.logicalDay &&
      payload.runState.phase &&
      payload.runState.phase !== 'completed'
    )
      throw new SyncError('Finish your paused run before merging.');
    const byName = new Map(payload.words.map((w) => [normalizeHeadwordKey(w.headword), w]));
    const localIds = new Set(payload.words.map((w) => w.id));
    const ids = new Map<string, string>();
    for (const w of incoming.words) {
      if (
        !w.id ||
        typeof w.id !== 'string' ||
        ids.has(w.id) ||
        !w.headword ||
        typeof w.zh !== 'string' ||
        ![w.tags, w.variants, w.posList].every(
          (a) => Array.isArray(a) && a.every((v) => typeof v === 'string'),
        ) ||
        !Array.isArray(w.senses)
      )
        throw invalid;
      const key = normalizeHeadwordKey(w.headword);
      const local = byName.get(key);
      if (!local) {
        if (localIds.has(w.id)) throw invalid;
        payload.words.push(w);
        byName.set(key, w);
        localIds.add(w.id);
      } else local.tags = [...new Set([...local.tags, ...w.tags])];
      ids.set(w.id, local?.id ?? w.id);
    }
    const cards = new Map(payload.cards.map((c) => [c.wordId, c]));
    for (const c of incoming.cards) {
      const wordId = ids.get(c.wordId);
      const f = c.fsrs;
      if (
        !wordId ||
        !Number.isFinite(Date.parse(String(f.due))) ||
        !Number.isFinite(f.stability) ||
        !Number.isInteger(f.reps) ||
        ![0, 1, 2, 3].includes(f.state) ||
        (f.last_review && !Number.isFinite(Date.parse(String(f.last_review))))
      )
        throw invalid;
      const prev = cards.get(wordId);
      if (
        !prev ||
        (!prev.knownSkipped &&
          new Date(f.last_review ?? 0).getTime() > (prev.fsrs.last_review?.getTime() ?? 0))
      ) {
        cards.set(wordId, { ...c, wordId, shiny: c.shiny || !!prev?.shiny });
      } else if (c.shiny) {
        prev.shiny = true;
      }
    }
    if ([...ids.values()].some((id) => !cards.has(id))) throw invalid;
    payload.cards = [...cards.values()];
    const reviews = new Map(payload.reviews.map((r) => [r.id, r]));
    for (const r of incoming.reviews) {
      const wordId = ids.get(r.wordId);
      if (
        !wordId ||
        !r.id ||
        !Number.isFinite(r.ts) ||
        ![1, 2, 3].includes(r.rating) ||
        !['mcq', 'dictation', 'cloze'].includes(r.mode)
      )
        throw invalid;
      const existing = reviews.get(r.id);
      if (
        existing &&
        (existing.wordId !== wordId || existing.ts !== r.ts || existing.rating !== r.rating)
      )
        throw invalid;
      if (!existing) reviews.set(r.id, { ...r, wordId });
    }
    payload.reviews = [...reviews.values()];
    const mergedProfile = mergeProfileForSync(payload.profile, incoming.profile);
    mergedProfile.level = calcLevelFromXp(mergedProfile.xp);
    mergedProfile.cloudBackup = { provider: 'gist', lastSyncTs: Date.now() };
    payload.profile = mergedProfile;
    await importBackupJson(JSON.stringify(payload));
  });
}
