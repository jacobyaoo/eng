import { db, type WordDungeonDB } from './database';
import { importBackupJson, type CloudBackupAdapter } from './backup';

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
): Promise<{ restored: boolean; wordsCount: number; cardsCount: number; reviewsCount: number }> {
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
