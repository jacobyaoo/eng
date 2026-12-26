import { challenge } from '../components/challenges';
import '../styles/dungeon.css';
import { OfflineNotice } from '../components/Offline';
import { BossBanner } from '../components/Exam';
import {
  getExamMilestoneState,
  buildPaper4SpeakingSprint,
  saveRunState,
  splitQueueIntoBlinds,
  loadRunState,
  resumeOrRefreshRun,
  startDailyRun,
} from '../core/game';
import type { RunState } from '../types';
import { useState, useEffect } from 'react';
import { getTodayQueue } from '../core/engine';
import { diffLogicalDays } from '../core/date';
import { shouldRemindBackup } from '../db/backup';
import { importRowsIntoDatabase } from '../db/database';
import { Castle, Chip, Icon, levels } from '../components/Art';
import { minutes, hasTag, type Library } from '../components/library';
import type { TodayQueueResult } from '../types';

const blinds = [
  [
    'spade',
    'Small',
    'MCQ',
    'Match a word to its meaning. New words return for recall after preview.',
  ],
  [
    'diamond',
    'Big',
    'Mixed',
    'Practise listening, spelling and filling gaps as your mastery grows.',
  ],
  [
    'skull',
    'Boss',
    'Weak words',
    'Your weakest due cards take priority when you reach the review cap.',
  ],
] as const;
interface Props {
  library: Library;
  tag: string;
  setTag: (t: string) => void;
  day: string;
  refresh: () => Promise<void>;
  start: (queue: RunState) => void;
  backup: () => void;
  bank: () => void;
}
export default function HomePage({
  library,
  tag,
  setTag,
  day,
  refresh,
  start,
  backup,
  bank,
}: Props) {
  const { profile: p, words, tags, mastery } = library;
  const [queue, setQueue] = useState<TodayQueueResult>();
  const [won, setWon] = useState(false);
  const [paused, setPaused] = useState<RunState>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [focus, setFocus] = useState<number>();
  useEffect(() => {
    let active = true;
    setError('');
    setQueue(undefined);
    Promise.all([getTodayQueue({ tags: tag ? [tag] : [] }), loadRunState()])
      .then(([q, saved]) => {
        if (active) {
          setQueue(q);
          setWon(
            saved?.logicalDay === day &&
              saved.phase === 'completed' &&
              !!saved.isUltimateBoss &&
              !!saved.blindCleared,
          );
          setPaused(
            saved?.logicalDay === day && saved.phase && saved.phase !== 'completed'
              ? saved
              : undefined,
          );
        }
      })
      .catch(() => {
        if (active) setError('Could not load today’s run.');
      });
    return () => {
      active = false;
    };
  }, [tag, library, day]);
  const resume = paused && (paused.activeTagFilter?.[0] ?? '') === tag;
  const empty = words.length === 0;
  const filtered = words.filter((w) => hasTag(w, tag));
  const counts = levels.map((l) => filtered.filter((w) => mastery.get(w.id) === l).length);
  const {
    daysUntilExam: exam,
    daysUntilSprint: sprint,
    isPaper4Period: speaking,
  } = getExamMilestoneState(p);
  const date = new Date(p.examDate + 'T12:00:00Z').toLocaleDateString('en-GB', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const due = shouldRemindBackup(p);
  const age = p.lastBackupDay && queue ? diffLogicalDays(p.lastBackupDay, queue.logicalDay) : 0;
  const oralTag = tags.find((t) => t.toLowerCase() === 'speaking');
  const cards = [...library.cards.values()];
  const oral = speaking
    ? buildPaper4SpeakingSprint({ words, cards, profile: p, speakingTag: oralTag })
    : undefined;
  const extra =
    (queue?.isSprint || exam === 1) && queue && !paused && !won
      ? challenge(queue, filtered, cards, exam === 1)
      : undefined;
  const boss = extra?.isUltimateBoss ? extra : undefined;
  const plans = resume
    ? paused.blinds
    : (boss?.blinds ?? splitQueueIntoBlinds(queue?.batchQueue ?? []));
  const quick = plans?.length === 1 ? plans[0] : undefined;
  const done = filtered.filter((w) => library.cards.get(w.id)?.lastLoggedDay === day).length;
  const total = done + (queue?.batchQueue.length ?? 0);
  async function enter(deck = tag, special = deck === tag ? boss : undefined) {
    setBusy(true);
    setError('');
    try {
      if (empty) {
        const res = await fetch('/seed-words.json');
        if (!res.ok) throw Error();
        await importRowsIntoDatabase(await res.json());
        await refresh();
      } else {
        const options = { tags: deck ? [deck] : [] };
        const saved = await loadRunState();
        if (special) {
          if (
            (saved?.logicalDay === day && saved.phase !== 'completed') ||
            special.logicalDay !== day
          ) {
            await refresh();
            return;
          }
          start(await saveRunState(special));
          return;
        }
        const sameDeck = (saved?.activeTagFilter?.[0] ?? '') === deck;
        const continuing =
          saved?.logicalDay === day && saved.phase && saved.phase !== 'completed' && sameDeck;
        if (!continuing && !(await getTodayQueue(options)).batchQueue.length) {
          if (deck !== tag) {
            setTag(deck);
            return;
          }
          return bank();
        }
        if (saved?.logicalDay === day && saved.phase !== 'completed' && saved?.phase && !sameDeck) {
          if (
            !confirm(
              'Start a different deck? This replaces your paused run. Recorded reviews are kept.',
            )
          )
            return;
        }
        const next =
          saved?.logicalDay === day && (!saved.phase || saved.phase === 'completed' || !sameDeck)
            ? await startDailyRun(options)
            : (await resumeOrRefreshRun(options)).runState;
        if (next.phase === 'completed') bank();
        else {
          setTag(deck);
          start(next);
        }
      }
    } catch {
      setError(
        empty
          ? 'Could not load the starter deck. Please retry.'
          : 'Could not open the run. Please retry.',
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="home">
      <header className="flex items-center gap-2">
        <h1 className="logo mr-auto">
          WORD
          <br />
          <span>DUNGEON</span>
        </h1>
        <div className="badge gold" aria-label={p.streak + ' day streak'}>
          <Icon name="flame" />
          {p.streak}
        </div>
        <div className="badge flex-col">
          <div className="flex w-full justify-between gap-3">
            Lv {p.level}
            <span className="gold">{p.xp % 100} / 100 XP</span>
          </div>
          <progress value={p.xp % 100} max="100" aria-label="Level progress" />
        </div>
      </header>
      <OfflineNotice />
      {exam === 1 ? (
        <BossBanner won={won} />
      ) : (
        <section className="banner">
          <Castle />
          <div className="relative">
            <small>HKDSE {p.examDate.slice(0, 4)} / ENGLISH</small>
            <h2>{exam > 0 ? exam + ' DAYS' : exam === 0 ? 'TODAY' : 'EXAM ENDED'}</h2>
            <b>Paper 1 &amp; 2　·　{date}</b>
            <p>
              {sprint > 0
                ? 'Sprint in ' + sprint + ' days'
                : exam >= 0
                  ? 'Sprint period'
                  : 'Sprint ended'}
            </p>
          </div>
        </section>
      )}
      {speaking &&
        !empty &&
        (oralTag ? (
          <button className="oral" disabled={busy} onClick={() => enter(oralTag)}>
            <Icon name="sound" size={34} />
            <b>
              <small>PAPER 4 · SPEAKING</small>
              {oral?.readinessPercent}% ready · {oral?.masteredCount}/{oral?.totalSpeakingWords}{' '}
              mastered
            </b>
            <Icon name="arrow" />
          </button>
        ) : (
          <p>Paper 4 · Import words tagged Speaking to practise.</p>
        ))}
      {empty ? (
        <div className="intro flex items-center justify-between">
          <span className="flex gap-2 items-center">
            <Icon name="Word Bank" /> Starter deck
          </span>
          <span>20 HKDSE words</span>
        </div>
      ) : (
        <div className="tags" role="group" aria-label="Word tags">
          {['', ...tags].map((t) => (
            <button
              key={t}
              aria-pressed={t === tag}
              onClick={() => {
                setFocus(undefined);
                setTag(t);
              }}
            >
              {t || 'All'}
            </button>
          ))}
        </div>
      )}
      <section className={'panel run-panel' + (queue?.isSprint ? ' sprint' : '')}>
        <div className="row">
          {queue?.isSprint ? (
            <h2 className="sprint-tag">
              <Icon name="flame" />
              SPRINT · WEAK WORDS
            </h2>
          ) : (
            <h2>TODAY’S RUN</h2>
          )}
          <b className="gold flex items-center gap-1">
            <Icon name="clock" size={17} />
            {queue
              ? '~' + minutes(boss ? { ...queue, batchQueue: boss.batchQueue } : queue) + ' min'
              : '…'}
          </b>
        </div>
        <p>
          {queue?.dueQueue.length ?? '–'} {queue?.dueQueue.length === 1 ? 'review' : 'reviews'}　·　
          {queue?.newQueue.length ?? '–'} new {queue?.newQueue.length === 1 ? 'word' : 'words'}
        </p>
        {!!total && !empty && (
          <div className="daily-line">
            <progress aria-label="Daily words" max={total} value={done} />
            <small>
              {done}/{total} today
            </small>
          </div>
        )}
        {extra && !boss && (
          <button className="drill" disabled={busy} onClick={() => enter(tag, extra)}>
            Practise weakest {extra.handsRemaining} · No XP <Icon name="arrow" size={16} />
          </button>
        )}
        {queue?.isSprint && <p className="gold">New words paused · Weakest first</p>}
        {quick ? (
          <div className="quick-plan">
            <Chip symbol={quick.isUltimateBoss ? 'skull' : 'spade'} />
            <div>
              <h2>{quick.isUltimateBoss ? 'ULTIMATE BOSS' : quick.label.toUpperCase()}</h2>
              <small>
                {quick.isUltimateBoss ? 'No hints +2 Mult' : 'One round'} · {quick.items.length}{' '}
                {quick.items.length === 1 ? 'word' : 'words'}
              </small>
            </div>
            <div className="quick-target">
              <small>TARGET</small>
              {quick.targetScore}
            </div>
          </div>
        ) : !empty && queue && !plans?.length ? (
          <p className="gold">No cards due in this deck.</p>
        ) : (
          <div className="blinds">
            {blinds.map(([symbol, label, mode], i) => (
              <button
                key={symbol}
                aria-expanded={i === focus}
                onClick={() => setFocus(focus === i ? undefined : i)}
              >
                <Chip symbol={symbol} />
                <b>{label}</b>
                <small>{mode}</small>
              </button>
            ))}
          </div>
        )}
        {!quick && (empty || !!plans?.length) && focus !== undefined && (
          <p className="mt-3">{blinds[focus][3]}</p>
        )}
      </section>
      <section className="panel">
        <div className="row">
          <h2>MASTERY</h2>
          <small>{filtered.length} WORDS</small>
        </div>
        <div className="meter">
          {counts.map((n, i) =>
            n > 0 ? <span key={i} style={{ flex: n, background: 'var(--tier' + i + ')' }} /> : null,
          )}
        </div>
        <div className="row tiers">
          {levels.map((l, i) => (
            <div key={l}>
              <span style={{ color: 'var(--tier' + i + ')' }}>
                <Icon name={l} size={16} />
              </span>
              {l}
              <b>{counts[i]}</b>
            </div>
          ))}
        </div>
      </section>
      <div className="home-actions">
        {!empty && (
          <button className={'backup-link ' + (due ? 'gold' : '')} onClick={backup}>
            <Icon name="backup" />
            {!p.lastBackupDay
              ? 'No backup yet'
              : age === 0
                ? 'Backed up today'
                : 'Last backup ' + age + 'd ago'}
            　·　{due ? 'Back up now' : 'Back up'}
          </button>
        )}
        {paused && !resume && (
          <button className="gold" onClick={() => setTag(paused.activeTagFilter?.[0] ?? '')}>
            Paused run · {paused.activeTagFilter?.[0] || 'All'} →
          </button>
        )}
        {error && <p role="alert">{error}</p>}
        <button className="primary" disabled={busy || (!queue && !error)} onClick={() => enter()}>
          {busy
            ? 'LOADING…'
            : empty
              ? 'ADD STARTER DECK'
              : resume
                ? 'RESUME ' + (paused.phase === 'shop' ? 'SHOP' : 'RUN')
                : boss || queue?.batchQueue.length
                  ? 'START DAILY RUN'
                  : 'NO CARDS DUE · WORD BANK'}
          <Icon name="arrow" />
        </button>
        {empty && <p className="text-center mt-3">Or choose Import to use your own words.</p>}
      </div>
    </div>
  );
}
