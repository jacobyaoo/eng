import { tr, language } from '../i18n';
import { OfflineNotice } from '../components/Offline';
import { BossBanner } from '../components/Exam';
import {
  getExamMilestoneState,
  planBlinds,
  getRemainingRunQueue,
  buildPaper4SpeakingSprint,
  loadRunState,
  resumeOrRefreshRun,
  startDailyRun,
} from '../core/game';
import type { RunState } from '../types';
import { useState, useEffect, useMemo } from 'react';
import { getTodayQueue } from '../core/engine';
import { diffLogicalDays } from '../core/date';
import { shouldRemindBackup } from '../db/backup';
import { importRowsIntoDatabase } from '../db/database';
import { Sprite, Chip, Icon, levels } from '../components/Art';
import { PracticePicker } from '../components/PracticePicker';
import { TimeEstimate } from '../components/TimeEstimate';
import { hasTag, type Library } from '../components/library';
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
  openImport: () => void;
  openStats: () => void;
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
  openImport,
  openStats,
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
              saved.isUltimateBoss === true &&
              saved.phase === 'completed' &&
              !!saved.blinds?.length &&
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
        if (active) setError(tr('Could not load today’s run.'));
      });
    return () => {
      active = false;
    };
  }, [tag, library, day]);
  const resume = paused && (paused.activeTagFilter?.[0] ?? '') === tag;
  const plans = resume ? paused.blinds : queue && planBlinds(queue);
  const remaining = resume ? getRemainingRunQueue(paused) : queue?.batchQueue;
  const reviewsLeft = remaining?.filter((item) => item.kind === 'due').length;
  const newLeft = remaining?.filter(
    (item) => item.kind === 'new_preview' || item.kind === 'new_delayed',
  ).length;
  const retryCount = remaining?.filter((item) => item.kind === 'practice').length;
  const quick = plans?.length === 1 ? plans[0] : undefined;
  const empty = words.length === 0;
  const filtered = words.filter((w) => hasTag(w, tag));
  const counts = levels.map((l) => filtered.filter((w) => mastery.get(w.id) === l).length);
  const {
    daysUntilExam: exam,
    daysUntilSprint: sprint,
    isPaper4Period: speaking,
  } = getExamMilestoneState(p);
  const date = new Date(p.examDate + 'T12:00:00Z').toLocaleDateString(
    language === 'en' ? 'en-GB' : 'zh-CN',
    {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    },
  );
  const due = shouldRemindBackup(p);
  const age = p.lastBackupDay && queue ? diffLogicalDays(p.lastBackupDay, queue.logicalDay) : 0;
  const oralTag = tags.find((t) => t.toLowerCase() === 'speaking');
  const speakingStats = useMemo(
    () =>
      speaking && oralTag
        ? buildPaper4SpeakingSprint({
            words,
            cards: [...library.cards.values()],
            profile: p,
            speakingTag: oralTag,
          })
        : null,
    [speaking, oralTag, library, words, p],
  );
  async function enter(deck = tag) {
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
              tr(
                'Start a different deck? This replaces your paused run. Recorded reviews are kept.',
              ),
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
          ? tr('Could not load the starter deck. Please retry.')
          : tr('Could not open the run. Please retry.'),
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="home">
      <OfflineNotice />
      {exam === 1 ? (
        <BossBanner won={won || p.bossClearedDay === day} />
      ) : (
        <section className="banner">
          <div className="relative">
            <small>
              HKDSE {p.examDate.slice(0, 4)} / {tr('ENGLISH')}
            </small>
            <h2>
              {exam > 0 ? exam + ' ' + tr('DAYS') : exam === 0 ? tr('TODAY') : tr('EXAM ENDED')}
            </h2>
            <b>
              <Icon name="calendar" size={16} /> {tr('Paper 1 & 2 ·')}　{date}
            </b>
            <p>
              {sprint > 0
                ? tr('Sprint in') + ' ' + sprint + ' ' + tr('days')
                : exam >= 0
                  ? tr('Sprint period')
                  : tr('Sprint ended')}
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
              <small>{tr('PAPER 4 · SPEAKING')}</small>
              {tr('Practise speaking words')}
              {speakingStats && (
                <span>
                  {speakingStats.masteredCount} / {speakingStats.totalSpeakingWords}{' '}
                  {tr('at Eagle or Crown ·')} {speakingStats.readinessPercent}%
                </span>
              )}
            </b>
            <Icon name="arrow" />
          </button>
        ) : (
          <p>{tr('Paper 4 · Import words tagged Speaking to practise.')}</p>
        ))}
      {!empty && (
        <div className="tags" role="group" aria-label={tr('Word tags')}>
          {['', ...tags].map((t) => (
            <button
              key={t}
              aria-pressed={t === tag}
              onClick={() => {
                setFocus(undefined);
                setTag(t);
              }}
            >
              {t || tr('All')}
            </button>
          ))}
        </div>
      )}
      <section className={'panel run-panel' + (queue?.isSprint ? ' sprint' : '')}>
        <div className="row">
          {!empty && queue?.isSprint ? (
            <h2 className="sprint-tag">
              <Icon name="flame" />
              {tr('SPRINT · WEAK WORDS')}
            </h2>
          ) : (
            <h2>
              <Icon name="swords" />
              {empty ? tr('BLIND GUIDE') : tr('TODAY’S RUN')}
            </h2>
          )}
          {empty ? (
            <small>{tr('3 BLINDS')}</small>
          ) : remaining && remaining.length > 0 ? (
            <TimeEstimate items={remaining} timings={p.timings} />
          ) : (
            <small>{!queue ? '…' : resume ? tr('RESULT') : tr('REST')}</small>
          )}
        </div>
        {!empty && (
          <p>
            {reviewsLeft ?? '–'} {reviewsLeft === 1 ? tr('review') : tr('reviews')}　·　
            {newLeft ?? '–'} {tr(newLeft === 1 ? 'new word' : 'new words')}
            {retryCount ? ` · ${retryCount} ${tr('to retry')}` : ''}
            {resume ? ' ' + tr('left') : ''}
          </p>
        )}
        {!resume && queue?.reviewCapReached && (
          <p className="gold">
            {tr('Daily review limit reached.')} {queue.totalDueAvailable}{' '}
            {tr('more due in this deck.')}
          </p>
        )}
        {!empty && queue?.isSprint && (
          <p className="gold">
            {quick?.isUltimateBoss
              ? tr('Weakest first · +2 Mult without a hint')
              : tr('New words paused · Weakest first')}
          </p>
        )}
        {quick ? (
          <div className="quick-plan">
            <Chip symbol={quick.isUltimateBoss ? 'skull' : 'spade'} />
            <div>
              <h2>{quick.isUltimateBoss ? tr('ULTIMATE BOSS') : tr('QUICK BLIND')}</h2>
              <small>
                {tr('One round ·')} {quick.items.length}{' '}
                {tr(quick.items.length === 1 ? 'word' : 'words')}
              </small>
            </div>
            <div className="quick-target">
              <small>{tr('TARGET')}</small>
              {quick.targetScore}
            </div>
          </div>
        ) : !empty && queue && !plans?.length ? (
          <p className="gold">
            {queue.reviewCapReached
              ? tr('Reviews resume at 04:00 HKT.')
              : tr('No cards due in this deck.')}
          </p>
        ) : (
          <div className="blinds">
            {blinds.map(([symbol, label, mode], i) => (
              <button
                key={symbol}
                aria-expanded={i === focus}
                onClick={() => setFocus(focus === i ? undefined : i)}
              >
                <Chip symbol={symbol} />
                <b>{tr(label)}</b>
                <small>{tr(mode)}</small>
              </button>
            ))}
          </div>
        )}
        {!quick && (empty || !!plans?.length) && focus !== undefined && (
          <p className="mt-3">{tr(blinds[focus][3])}</p>
        )}
      </section>
      <section className="panel mastery">
        <div className="row">
          <h2>
            <Icon name="chart" />
            {tr('MASTERY')}
          </h2>
          <div className="mastery-tools">
            <small>
              {filtered.length} {filtered.length === 1 ? tr('WORD') : tr('WORDS')}
            </small>
            <button className="gold" aria-haspopup="dialog" onClick={openStats}>
              {tr('Stats')} <Icon name="arrow" size={15} />
            </button>
          </div>
        </div>
        <div className="meter">
          {counts.map((n, i) =>
            n > 0 ? <span key={i} style={{ flex: n, background: 'var(--tier' + i + ')' }} /> : null,
          )}
        </div>
        <div className="row tiers">
          {levels.map((l, i) => (
            <div key={l}>
              <Sprite name={l} />
              {tr(l)}
              <b>{counts[i]}</b>
            </div>
          ))}
        </div>
      </section>
      <div className={'home-actions' + (empty ? ' starter' : '')}>
        {empty && (
          <>
            <div className="deck-name">
              <Sprite name="book" />
              <div>
                <h2>{tr('STARTER DECK')}</h2>
                <p>{tr('20 HKDSE words')}</p>
              </div>
            </div>
            <button className="own-deck" onClick={openImport}>
              <Icon name="Import" size={17} /> {tr('Import your own')}
            </button>
          </>
        )}
        {!empty && (
          <button className={'backup-link ' + (due ? 'gold' : '')} onClick={backup}>
            <Icon name="backup" />
            {!p.lastBackupDay
              ? tr('No backup yet')
              : age === 0
                ? tr('Backed up today')
                : tr('Last backup') + ' ' + age + tr('d ago')}
            　·　{due ? tr('Back up now') : tr('Back up')}
          </button>
        )}
        {paused && !resume && (
          <button className="gold" onClick={() => setTag(paused.activeTagFilter?.[0] ?? '')}>
            {tr('Paused run ·')} {paused.activeTagFilter?.[0] || tr('All')} →
          </button>
        )}
        {error && <p role="alert">{error}</p>}
        {!empty &&
        queue &&
        !resume &&
        !remaining?.length &&
        filtered.some((w) => !library.cards.get(w.id)?.knownSkipped) ? (
          <PracticePicker primary words={filtered} cards={library.cards} start={start} />
        ) : (
          <button className="primary" disabled={busy || (!queue && !error)} onClick={() => enter()}>
            {busy
              ? tr('LOADING…')
              : empty
                ? tr('ADD STARTER DECK')
                : resume
                  ? paused.phase === 'shop'
                    ? tr('RESUME SHOP')
                    : tr('RESUME RUN')
                  : queue?.batchQueue.length
                    ? tr('START DAILY RUN')
                    : queue?.reviewCapReached
                      ? tr('OPEN WORD BANK')
                      : tr('NO CARDS DUE · WORD BANK')}
            <Icon name="arrow" />
          </button>
        )}
      </div>
    </div>
  );
}
