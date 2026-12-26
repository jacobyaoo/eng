import { useState } from 'react';
import { syncBackupToCloud } from '../db/backup';
import { gistAdapter, pullGist, SyncError } from './gist';
import { Icon } from './Art';

export function CloudSync({
  last,
  refresh,
  busy,
  setBusy,
}: {
  last?: number;
  refresh: () => Promise<void>;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const [enabled, enable] = useState(false);
  const [id, setId] = useState('');
  const [token, setToken] = useState('');
  const [status, setStatus] = useState('');
  async function sync(upload: boolean) {
    if (busy) return;
    if (!navigator.onLine) {
      setStatus('Offline · Your local data is unchanged. Try again online.');
      return;
    }
    setBusy(true);
    try {
      const adapter = gistAdapter(id.trim(), token.trim());
      if (
        upload &&
        !confirm(
          'Upload all words, reviews and settings to your secret Gist? This replaces word-dungeon.json.',
        )
      )
        return;
      setStatus(upload ? 'Uploading…' : 'Merging…');
      if (upload) await syncBackupToCloud(adapter);
      else await pullGist(adapter);
      setStatus(upload ? 'Backup uploaded.' : 'Words and reviews merged.');
      await refresh();
    } catch (e) {
      setStatus(
        e instanceof SyncError
          ? e.message
          : 'Sync unavailable · Check your connection and backup. You can keep studying locally.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <details className="panel cloud">
      <summary className="row">
        <Icon name="backup" />
        <h2 className="mr-auto">CLOUD SYNC</h2>
        <small>{enabled ? 'Manual' : 'Off'}</small>
      </summary>
      <div className="stack">
        <p>Last sync · {last ? new Date(last).toLocaleString() : 'Never'}</p>
        <label className="row">
          Enable GitHub Gist for this visit
          <input
            type="checkbox"
            checked={enabled}
            disabled={busy}
            onChange={(e) => {
              enable(e.target.checked);
              setStatus('');
              setToken('');
              setId('');
            }}
          />
        </label>
        {enabled && (
          <>
            <p className="gold">
              Your token stays in memory until you leave Settings. It is sent only to GitHub and
              never included in backup JSON.
            </p>
            <p>
              Use a dedicated secret Gist. Anyone with its link can read it. Sync runs only when you
              tap a button.
            </p>
            <label>
              Gist ID
              <input
                autoComplete="off"
                spellCheck={false}
                autoCapitalize="none"
                value={id}
                disabled={busy}
                onChange={(e) => setId(e.target.value)}
              />
            </label>
            <label>
              GitHub token
              <input
                type="password"
                autoComplete="off"
                value={token}
                disabled={busy}
                onChange={(e) => setToken(e.target.value)}
              />
            </label>
            <button
              className="secondary"
              disabled={busy || !id || !token}
              onClick={() => sync(true)}
            >
              Upload backup
            </button>
            <button
              className="secondary"
              disabled={busy || !id || !token}
              onClick={() => sync(false)}
            >
              Pull &amp; merge
            </button>
            <p>
              Merge keeps your settings, uses the latest review schedule and keeps the higher XP
              total. Maximum upload 1 MB.
            </p>
            {status && (
              <p className="gold" role="status">
                {status}
              </p>
            )}
          </>
        )}
      </div>
    </details>
  );
}
