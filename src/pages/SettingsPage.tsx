import { CloudSync } from '../components/CloudSync';
import { BossPreview } from '../components/Exam';
import { useState } from 'react';
import { exportBackup, importBackupJson, requestPersistentStorage } from '../db/backup';
import { ensureProfile } from '../db/database';
import { savePreferences, type Library } from '../components/library';
import { Icon } from '../components/Art';
import type { AnimationSpeed } from '../types';

const dates = {
  paper4Start: 'Paper 4 start',
  paper4End: 'Paper 4 end',
  sprintStart: 'Sprint start',
  examDate: 'Paper 1 & 2',
};
interface Props {
  library: Library;
  refresh: () => Promise<void>;
  backupFirst: boolean;
  skipped: () => void;
  muted: boolean;
  setMuted: (value: boolean) => void;
}
export default function SettingsPage({
  library,
  refresh,
  backupFirst,
  skipped,
  muted,
  setMuted,
}: Props) {
  const [p, setProfile] = useState(library.profile);
  const [message, setMessage] = useState('');
  const [status, setStatus] = useState('');
  const [manual, setManual] = useState('');
  const [busy, setBusy] = useState(false);
  const prefs = p.settings;
  function change(patch: Partial<typeof prefs>) {
    setProfile({ ...p, settings: { ...prefs, ...patch } });
  }
  async function save() {
    if (p.paper4Start > p.paper4End) {
      setMessage('Paper 4 end date must be on or after Paper 4 start date.');
      return;
    }
    if (p.sprintStart > p.examDate) {
      setMessage('Exam date must be on or after Sprint start date.');
      return;
    }
    setBusy(true);
    try {
      await savePreferences(p);
      await refresh();
      setMessage('Settings saved.');
    } catch {
      setMessage('Could not save changes.');
    } finally {
      setBusy(false);
    }
  }
  async function backup() {
    setBusy(true);
    setStatus('');
    setManual('');
    try {
      const res = await exportBackup();
      if (res.method === 'manual') setManual(res.json);
      setStatus(
        res.method === 'manual'
          ? 'Copy this JSON and save it as a file.'
          : res.filename + ' · ' + res.method + (res.copiedToClipboard ? ' · copied' : ''),
      );
      await refresh();
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError'))
        setStatus('Backup failed. Please retry.');
    } finally {
      setBusy(false);
    }
  }
  async function restore(file: File) {
    if (
      !confirm('Replace all words, reviews and settings with this backup? This cannot be undone.')
    )
      return;
    setBusy(true);
    try {
      const json = await file.text();
      const result = await importBackupJson(json);
      await requestPersistentStorage();
      const normalized = await ensureProfile();
      await refresh();
      setProfile(normalized);
      setManual('');
      setMessage('');
      setStatus(
        'Restored ' + result.wordsCount + ' words and ' + result.reviewsCount + ' reviews.',
      );
    } catch {
      setStatus('Could not restore. Check the backup file.');
    } finally {
      setBusy(false);
    }
  }
  const section = (
    <section className="panel stack">
      <div className="row">
        <h2>BACKUP</h2>
        <small className="gold">
          {library.profile.storagePersisted ? 'Persistent storage' : 'Best-effort storage'}
        </small>
      </div>
      <p>Last backup · {library.profile.lastBackupDay ?? 'Never'}</p>
      <button className={backupFirst ? 'primary' : 'secondary'} disabled={busy} onClick={backup}>
        <Icon name="backup" /> Back up now
      </button>
      <label className="secondary">
        Restore JSON
        <input
          type="file"
          className="sr-only"
          disabled={busy}
          accept=".json,.txt"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) restore(file);
            e.target.value = '';
          }}
        />
      </label>
      {status && <p role="status">{status}</p>}
      {manual && (
        <textarea
          readOnly
          aria-label="Backup JSON"
          value={manual}
          onFocus={(e) => e.target.select()}
        />
      )}
    </section>
  );
  return (
    <div className="page">
      <h1>SETTINGS</h1>
      {backupFirst && section}
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        onChange={() => setMessage('')}
      >
        <section className="panel stack">
          <h2>EXAM DATES</h2>
          {(Object.keys(dates) as (keyof typeof dates)[]).map((k) => (
            <label className="row" key={k}>
              {dates[k]}
              <input
                required
                type="date"
                min={
                  k === 'paper4End'
                    ? p.paper4Start
                    : k === 'examDate'
                      ? p.sprintStart
                      : undefined
                }
                max={
                  k === 'paper4Start'
                    ? p.paper4End
                    : k === 'sprintStart'
                      ? p.examDate
                      : '9999-12-31'
                }
                value={p[k]}
                onChange={(e) => setProfile({ ...p, [k]: e.target.value })}
              />
            </label>
          ))}
          <BossPreview />
        </section>
        <section className="panel stack">
          <h2>STUDY</h2>
          <label>
            FSRS retention · {prefs.requestRetention.toFixed(2)}
            <input
              type="range"
              min=".85"
              max=".90"
              step=".01"
              value={prefs.requestRetention}
              onChange={(e) => change({ requestRetention: Number(e.target.value) })}
            />
          </label>
          <label className="row">
            Daily review cap
            <input
              type="number"
              inputMode="numeric"
              min="1"
              required
              value={p.dailyReviewCap || ''}
              onChange={(e) => setProfile({ ...p, dailyReviewCap: Number(e.target.value) })}
            />
          </label>
          <label className="row">
            Animation
            <select
              value={prefs.animationSpeed}
              onChange={(e) => change({ animationSpeed: e.target.value as AnimationSpeed })}
            >
              <option value="normal">1× Normal</option>
              <option value="fast">2× Fast</option>
              <option value="instant">Instant</option>
            </select>
          </label>
          <label className="row">
            Built-in A–Z keys
            <input
              type="checkbox"
              checked={prefs.customKeyboardFallback}
              onChange={(e) => change({ customKeyboardFallback: e.target.checked })}
            />
          </label>
          <label className="row">
            Mute dictation audio
            <input
              type="checkbox"
              checked={prefs.audioFallbackMode}
              onChange={(e) => change({ audioFallbackMode: e.target.checked })}
            />
          </label>
          <label className="row">
            Mute effects this session
            <input type="checkbox" checked={muted} onChange={(e) => setMuted(e.target.checked)} />
          </label>
        </section>
        <button className="primary" disabled={busy}>
          SAVE SETTINGS
        </button>
        {message && <p role="status">{message}</p>}
      </form>
      <button className="secondary" onClick={skipped}>
        Manage skipped words <Icon name="arrow" />
      </button>
      {!backupFirst && section}
      <CloudSync last={library.profile.cloudBackup?.lastSyncTs} {...{ busy, setBusy, refresh }} />
    </div>
  );
}
