import { tr } from '../i18n';
import { CloudSync } from '../components/CloudSync';
import { BossPreview } from '../components/Exam';
import { useState } from 'react';
import { ensureProfile } from '../db/database';
import {
  BackupValidationError,
  exportBackup,
  importBackupJson,
  requestPersistentStorage,
} from '../db/backup';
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
  language: import('../i18n').Language;
  onLanguageChange: (language: import('../i18n').Language) => void;
  library: Library;
  refresh: () => Promise<void>;
  backupFirst: boolean;
  skipped: () => void;
  muted: boolean;
  setMuted: (value: boolean) => void;
}
export default function SettingsPage({
  language,
  onLanguageChange,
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
      setMessage(tr('Paper 4 end date must be on or after Paper 4 start date.'));
      return;
    }
    if (p.sprintStart > p.examDate) {
      setMessage(tr('Exam date must be on or after Sprint start date.'));
      return;
    }
    setBusy(true);
    try {
      await savePreferences(p);
      await refresh();
      setMessage(tr('Settings saved.'));
    } catch {
      setMessage(tr('Could not save changes.'));
    } finally {
      setBusy(false);
    }
  }
  async function backup() {
    setBusy(true);
    setStatus('');
    setManual('');
    try {
      const res = await exportBackup(undefined, { copyToClipboardOnFallback: false });
      if (res.method === 'manual') setManual(res.json);
      setStatus(
        res.method === 'manual'
          ? tr('Copy this JSON and save it as a file.')
          : res.filename +
              ' · ' +
              tr(res.method) +
              (res.copiedToClipboard ? ' ' + tr('· copied') : ''),
      );
      await refresh();
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError'))
        setStatus(tr('Backup failed. Please retry.'));
    } finally {
      setBusy(false);
    }
  }
  async function restore(file: File) {
    if (busy) return;
    setBusy(true);
    setStatus(tr('Checking backup…'));
    try {
      const result = await importBackupJson(await file.text(), undefined, (summary) =>
        confirm(
          [
            tr('Restore the backup from') +
              ' ' +
              new Date(summary.exportedAt).toLocaleString(language) +
              (language === 'en' ? '?' : ''),
            summary.wordsCount +
              ' ' +
              tr('words ·') +
              ' ' +
              summary.reviewsCount +
              ' ' +
              (language === 'en' ? 'reviews' : '条复习记录') +
              (summary.hasRun ? ' ' + tr('· saved run') : ''),
            tr(
              'This replaces all local words, reviews, settings and the current run. This cannot be undone.',
            ),
          ].join('\n\n'),
        ),
      );
      setManual('');
      setMessage('');
      try {
        await requestPersistentStorage();
        await refresh();
        setProfile(await ensureProfile());
        setStatus(
          tr('Restored') +
            ' ' +
            result.wordsCount +
            ' ' +
            tr('words and') +
            ' ' +
            result.reviewsCount +
            ' ' +
            tr('reviews.'),
        );
      } catch {
        setStatus(tr('Backup restored. Reload the app to refresh your word bank.'));
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError')
        setStatus(tr('Restore cancelled. Local data is unchanged.'));
      else
        setStatus(
          (err instanceof BackupValidationError && language === 'en'
            ? err.message
            : tr('Could not restore this backup.')) +
            ' ' +
            tr('Local data is unchanged.'),
        );
    } finally {
      setBusy(false);
    }
  }
  const section = (
    <section className="panel stack">
      <div className="row">
        <h2>{tr('BACKUP')}</h2>
        <small className="gold">
          {library.profile.storagePersisted ? tr('Persistent storage') : tr('Best-effort storage')}
        </small>
      </div>
      <p>
        {tr('Last backup ·')} {library.profile.lastBackupDay ?? tr('Never')}
      </p>
      <button className={backupFirst ? 'primary' : 'secondary'} disabled={busy} onClick={backup}>
        <Icon name="backup" /> {tr('Back up now')}
      </button>
      <label className="secondary">
        {tr('Restore JSON')}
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
          aria-label={tr('Backup JSON')}
          value={manual}
          onFocus={(e) => e.target.select()}
        />
      )}
    </section>
  );
  return (
    <div className="page">
      <h1>{tr('SETTINGS')}</h1>
      <label className="panel row locale-picker">
        {tr('Language')}
        <select
          value={language}
          disabled={busy}
          onChange={(e) => {
            setStatus('');
            setMessage('');
            onLanguageChange(e.target.value === 'en' ? 'en' : 'zh-CN');
          }}
        >
          <option value="zh-CN" lang="zh-CN">
            简体中文
          </option>
          <option value="en" lang="en">
            English
          </option>
        </select>
      </label>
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
          <h2>{tr('EXAM DATES')}</h2>
          {(Object.keys(dates) as (keyof typeof dates)[]).map((k) => (
            <label className="row" key={k}>
              {tr(dates[k])}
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
          <h2>{tr('STUDY')}</h2>
          <label>
            {tr('FSRS retention ·')} {prefs.requestRetention.toFixed(2)}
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
            {tr('Daily review cap')}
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
            {tr('Animation')}
            <select
              value={prefs.animationSpeed}
              onChange={(e) => change({ animationSpeed: e.target.value as AnimationSpeed })}
            >
              <option value="normal">{tr('1× Normal')}</option>
              <option value="fast">{tr('2× Fast')}</option>
              <option value="instant">{tr('Instant')}</option>
            </select>
          </label>
          <label className="row">
            {tr('Built-in A–Z keys')}
            <input
              type="checkbox"
              checked={prefs.customKeyboardFallback}
              onChange={(e) => change({ customKeyboardFallback: e.target.checked })}
            />
          </label>
          <label className="row">
            {tr('Mute dictation audio')}
            <input
              type="checkbox"
              checked={prefs.audioFallbackMode}
              onChange={(e) => change({ audioFallbackMode: e.target.checked })}
            />
          </label>
          {typeof navigator.vibrate === 'function' && (
            <label className="row">
              {tr('Vibrate once on a miss')}
              <input
                type="checkbox"
                checked={prefs.vibrateOnMiss !== false}
                onChange={(e) => change({ vibrateOnMiss: e.target.checked })}
              />
            </label>
          )}
          <label className="row">
            {tr('Mute effects this session')}
            <input type="checkbox" checked={muted} onChange={(e) => setMuted(e.target.checked)} />
          </label>
        </section>
        <button className="primary" disabled={busy}>
          {tr('SAVE SETTINGS')}
        </button>
        {message && <p role="status">{message}</p>}
      </form>
      <button className="secondary" onClick={skipped}>
        {tr('Manage skipped words')} <Icon name="arrow" />
      </button>
      {!backupFirst && section}
      <CloudSync last={library.profile.cloudBackup?.lastSyncTs} {...{ busy, setBusy, refresh }} />
    </div>
  );
}
