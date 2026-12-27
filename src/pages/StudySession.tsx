import { displayMeaning, tr } from '../i18n';
import { AnswerReview, SpellingReview, nextReviewText } from '../components/AnswerReview';
import { useStudyKeys } from '../components/useStudyKeys';
import { spellingHint } from '../core/spellingFeedback';
import { RunResult } from '../components/RunResult';
import { useEffect, useRef, useState } from 'react';
import { isRunStateStale } from '../core/engine';
import {
  popNextRunItem,
  saveRunState,
  softClearBlind,
  enterOvertimeWave,
  deriveUnlockedReviewModes,
  resolveCardEnhancement,
  advanceToNextBlind,
} from '../core/game';
import { generateQuestion, gradeQuestionAnswer } from '../core/questions';
import { pronounce, stopAudio, unlockSound } from '../audio';
import { Icon, Sprite } from '../components/Art';
import { useAnswerTimer, vibrateOnMiss } from '../components/useAnswerTimer';
import { type Library, saveStudySettings } from '../components/library';
import type { AnimationSpeed, QueueItem, RunState, Word } from '../types';
import { playHand, transition, type Feedback } from '../components/runSession';
import { ScoreHud, useScore } from '../components/ScoreHud';
import { Shop } from '../components/Jokers';

interface SessionProps {
  library: Library;
  initial: RunState;
  returnLabel: string;
  muted: boolean;
  exit: () => Promise<void>;
}
const speeds: AnimationSpeed[] = ['normal', 'fast', 'instant'];
export default function StudySession({ library, initial, muted, exit, returnLabel }: SessionProps) {
  const [run, setRun] = useState(initial);
  const [settings, setSettings] = useState(library.profile.settings);
  const [error, setError] = useState('');
  const [cards] = useState(() => new Map(library.cards));
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [turn, setTurn] = useState(0);
  const skipped = new Set([...cards.values()].filter((c) => c.knownSkipped).map((c) => c.wordId));
  function configure(changes: Partial<typeof settings>) {
    const updated = { ...settings, ...changes };
    setSettings(updated);
    if (run.practiceMode) return;
    saveStudySettings(library.profile.id, updated).catch(() =>
      setError(tr('Preference changed for this run only.')),
    );
  }
  function advance(next: RunState) {
    setError('');
    setRun(next);
    setTurn((n) => n + 1);
    document.querySelector('main')?.scrollTo(0, 0);
  }
  async function change(next: RunState) {
    if (saving.current || busy) return;
    saving.current = true;
    setBusy(true);
    try {
      advance(await transition(run, () => saveRunState(next)));
    } catch {
      setError(tr('Could not save this action. Reload to resume the latest run.'));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  function leave() {
    if (!saving.current && !busy)
      exit().catch(() => setError(tr('Could not return home. Please retry.')));
  }
  const plan = run.blinds?.[run.blindIndex];
  const ultimate = run.isUltimateBoss === true;
  const { item } = popNextRunItem(run);
  const word = library.words.find((w) => w.id === item?.wordId);
  const allCards = [...cards.values()];
  const speed = settings.animationSpeed;
  const overtime = enterOvertimeWave(run);
  const practice = overtime.batchQueue.filter((i) => !skipped.has(i.wordId));
  return (
    <div data-speed={speed} className="game">
      {error && <p role="alert">{error}</p>}
      {run.phase === 'shop' ? (
        <Shop run={run} cards={allCards} change={change} leave={leave} />
      ) : run.phase === 'unmet' ? (
        <div className="study justify-center text-center">
          <section role="dialog" aria-label={tr('Blind result')} className="paper result">
            <h2>{tr(plan?.label ?? '').toUpperCase()}</h2>
            <h1>
              {run.currentScore} / {run.targetScore}
            </h1>
            <b>
              {run.currentScore >= run.targetScore
                ? tr('Target reached')
                : run.targetScore - run.currentScore + ' ' + tr('points to go')}
            </b>
            <p>
              {practice.length
                ? (run.marked.length ? tr('Replay missed words') : tr('Replay this blind')) +
                  ' ' +
                  tr('for points only. Your XP and reviews stay unchanged.')
                : tr('All cards marked known. Continue without a reward.')}
            </p>
          </section>
          {practice.length ? (
            <>
              <button
                className="primary"
                onClick={() =>
                  change({ ...overtime, batchQueue: practice, handsRemaining: practice.length })
                }
              >
                {tr('OVERTIME WAVE')} <Icon name="arrow" />
              </button>
              <button
                className="secondary"
                onClick={() =>
                  change(
                    softClearBlind(run, { unlockedModes: deriveUnlockedReviewModes(allCards) })
                      .runState,
                  )
                }
              >
                {tr('Soft Clear · +$')}
                {plan?.softClearGold}
              </button>
            </>
          ) : (
            <button className="primary" onClick={() => change(advanceToNextBlind(run))}>
              {tr('CONTINUE')}
            </button>
          )}
          <button onClick={leave}>{tr('Pause run')}</button>
        </div>
      ) : run.phase === 'completed' ? (
        <RunResult run={run} words={library.words} {...{ returnLabel, leave, advance }} />
      ) : item && word ? (
        <div className={'study battle ' + item.mode + (ultimate ? ' ultimate-battle' : '')}>
          <Turn
            key={turn}
            {...{
              ultimate,
              word,
              item,
              library,
              settings,
              configure,
              advance,
              busy,
              setBusy,
              muted,
              run,
              skipped,
              leave,
              cards,
            }}
          />
        </div>
      ) : (
        <button className="secondary" onClick={leave}>
          {tr('Card unavailable · Back home')}
        </button>
      )}
    </div>
  );
}
interface TurnProps {
  ultimate: boolean;
  word: Word;
  item: QueueItem;
  library: Library;
  settings: Library['profile']['settings'];
  configure: (patch: Partial<TurnProps['settings']>) => void;
  advance: (next: RunState) => void;
  busy: boolean;
  setBusy: (b: boolean) => void;
  muted: boolean;
  run: RunState;
  skipped: Set<string>;
  leave: () => void;
  cards: Library['cards'];
}
function Turn({
  ultimate,
  word,
  item,
  library,
  settings,
  configure,
  advance,
  busy,
  setBusy,
  muted,
  run,
  skipped,
  leave,
  cards,
}: TurnProps) {
  const [q] = useState(() => generateQuestion(item.mode, word, library.words));
  const [answer, setAnswer] = useState('');
  const [hint, setHint] = useState(false);
  const [failure, setFailure] = useState('');
  const [audioFailed, setAudioFailed] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  const custom = settings.customKeyboardFallback;
  const input = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  useEffect(() => {
    if (!custom && matchMedia('(hover: hover) and (pointer: fine)').matches) {
      input.current?.focus({ preventScroll: true });
    }
  }, [custom]);
  useEffect(() => {
    if (custom && input.current) input.current.scrollLeft = input.current.scrollWidth;
  }, [answer, custom]);
  const elapsedMs = useAnswerTimer();
  const locked = useRef(false);

  const silent = settings.audioFallbackMode;
  const mode = q.mode;
  const settled = feedback?.hand.runState;
  const speed = settings.animationSpeed;
  const view = useScore(feedback?.hand.scoreBreakdown, speed, muted, settled?.combo ?? 0);
  const card = cards.get(word.id);
  const level = feedback?.result?.masteryAfter ?? library.mastery.get(word.id) ?? 'Egg';
  const enhancement = feedback?.hand.scoreBreakdown.enhancement ?? resolveCardEnhancement(card);
  const foil = enhancement !== 'none';
  const shiny = card?.shiny;
  const discovered = feedback?.result?.becameShiny;
  const current =
    view.done && settled
      ? {
          ...settled,
          phase: run.phase,
          batchQueue: run.batchQueue,
          delayedNewQueue: run.delayedNewQueue,
          handsRemaining: run.handsRemaining,
        }
      : run;
  const day = run.logicalDay;
  const reveal = mode === 'preview' || !!feedback;
  const showWord = mode === 'mcq' || reveal;
  const pos = word.posList.join(' / ');
  const title = mode === 'mcq' ? (item.kind === 'new_delayed' ? tr('Recall') : tr('MCQ')) : mode;
  useEffect(() => stopAudio, []);
  function listen() {
    setAudioFailed(false);
    pronounce(word, () => setAudioFailed(true));
  }
  async function submit(value: string, known = false) {
    if (locked.current) return;
    if (isRunStateStale({ logicalDay: day })) {
      setFailure(tr('A new study day has started. End this run and restart from Home.'));
      return;
    }
    locked.current = true;
    setBusy(true);
    setFailure('');
    stopAudio();
    const correct = gradeQuestionAnswer(q, value);
    if (correct && !muted && mode !== 'preview') unlockSound();
    try {
      input.current?.blur();
      const { next, feedback: outcome } = await playHand(
        run,
        {
          wordId: word.id,
          durationMs: elapsedMs(),
          mode,
          correct,
          usedHint: hint,
          isDelayedNew: item.kind === 'new_delayed',
          isPostQueuePractice: item.kind === 'practice',
        },
        known,
        card,
      );
      if (outcome && !outcome.correct && settings.vibrateOnMiss !== false) vibrateOnMiss();
      if (known && card) cards.set(word.id, { ...card, knownSkipped: true });
      if (outcome) {
        if (outcome.result) cards.set(word.id, outcome.result.card);
        setAnswer(value);
        setFeedback(outcome);
      } else advance(next);
    } catch {
      locked.current = false;
      setFailure(tr('Could not save. Try again.'));
    } finally {
      setBusy(false);
    }
  }
  const next = feedback ? () => advance(feedback.hand.runState) : undefined;
  const revealHint = !feedback && !hint && mode !== 'preview' ? () => setHint(true) : undefined;
  useStudyKeys({
    busy,
    question: q,
    input,
    next,
    submit,
    leave,
    hint: revealHint,
    listen: showWord || (mode === 'dictation' && !silent) ? listen : undefined,
  });
  const due = feedback?.result?.fsrsRecorded ? nextReviewText(feedback.result.card, day) : '';
  const label = word.headword.length > 13 ? 'long' : word.headword.length > 9 ? 'medium' : '';
  return (
    <>
      <ScoreHud
        ultimate={ultimate}
        run={current}
        {...{ view, skipped, speed, leave, busy }}
        toggle={() =>
          configure({ animationSpeed: speeds[(speeds.indexOf(speed) + 1) % speeds.length] })
        }
      />
      <article
        className={
          'paper ' +
          (foil ? 'foil ' : '') +
          (shiny ? 'shiny ' : '') +
          (discovered ? 'discovered ' : '') +
          (feedback ? (feedback.correct ? 'won' : 'lost') : !label && showWord ? 'tilt' : '')
        }
      >
        <div className="row paper-top">
          <b className="flex gap-2 items-center uppercase">
            <Sprite name={level} />
            {tr(title)}
          </b>
          {(foil || shiny) && (
            <span className="edition">
              ✦ {shiny ? tr('Shiny') : enhancement === 'foil' ? tr('Foil') : tr('Polychrome')}
            </span>
          )}
          {showWord && (
            <button className="icon" aria-label={tr('Play pronunciation')} onClick={listen}>
              <Icon name="sound" />
            </button>
          )}
        </div>
        {q.mode === 'dictation' && !feedback && (
          <>
            {!silent && (
              <button className="play" onClick={listen}>
                <Icon name="sound" /> {tr('Play (en-GB)')}
              </button>
            )}
            <b>{pos}</b>
            <p className="meaning">
              {meaning(word) || word.enDef || tr('Listen and type what you hear.')}
            </p>
            {q.fallbackFrom === 'mcq' && (
              <small>{tr('Spelling · Not enough distinct meanings for a choice')}</small>
            )}
          </>
        )}
        {q.mode === 'cloze' && (
          <p className="sentence">
            {q.sentence.split(/_{2,}/).map((part, i) => (
              <span key={i}>
                {i > 0 && (feedback ? <strong>{q.answer}</strong> : '_____')}
                {part}
              </span>
            ))}
          </p>
        )}
        {showWord && (
          <div className="face">
            <small className="uppercase">{pos}</small>
            <h1 className={label}>{word.headword}</h1>
            {word.ipa && <p className="ipa">{word.ipa}</p>}
            {reveal && (
              <>
                <p className="meaning">{meaning(word)}</p>
                {q.mode === 'preview' && word.example && <p className="example">{word.example}</p>}
              </>
            )}
          </div>
        )}
        {hint && !feedback && (q.mode === 'dictation' || q.mode === 'cloze') && (
          <div className="spelling-hint">
            {q.mode === 'cloze' && <small>{meaning(word) || word.enDef}</small>}
            <b>{spellingHint(q.mode === 'cloze' ? q.answer : word.headword)}</b>
          </div>
        )}
        {audioFailed && (
          <p role="alert">
            {tr('Audio unavailable.')}{' '}
            {meaning(word) ? tr('Use the meaning instead.') : tr('Try a hint.')}
          </p>
        )}
        {(showWord || feedback) && (
          <div className="ornament">
            {feedback ? tr(level) + (due ? ' · ' + due : ' ' + tr('· Practice')) : '✦'}
          </div>
        )}
      </article>
      {failure && <p role="alert">{failure}</p>}
      {q.mode === 'preview' && (
        <div className="stack">
          <button disabled={busy} onClick={() => submit('')} className="primary">
            {tr('GOT IT · RECALL LATER')} <Icon name="arrow" />
          </button>
          <button disabled={busy} onClick={() => submit('', true)} className="secondary">
            <Sprite name="Crown" /> {tr('Mark as Known · Crown')}
          </button>
        </div>
      )}
      {q.mode === 'mcq' && (
        <>
          <div className="choices">
            {q.options.map((opt, i) => {
              const status = feedback
                ? opt.isCorrect
                  ? 'right'
                  : opt.wordId === answer
                    ? 'wrong'
                    : ''
                : '';
              return (
                <button
                  key={opt.wordId}
                  aria-keyshortcuts={'ABCD'[i] + ' ' + (i + 1)}
                  disabled={!!feedback || busy}
                  className={status}
                  onClick={() => submit(opt.wordId)}
                >
                  <b>
                    {status ? <Icon name={status === 'right' ? 'check' : 'close'} /> : 'ABCD'[i]}
                  </b>
                  <span>
                    {displayMeaning(opt.zh) || tr('No meaning supplied')}
                    {status && (
                      <small>{status === 'right' ? tr('Correct') : tr('Your answer')}</small>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          {!feedback && (
            <div className="row hint">
              <p>
                {hint
                  ? word.example ||
                    word.enDef ||
                    tr('Meaning starts with') + ' ' + (Array.from(meaning(word))[0] ?? '?') + '…'
                  : tr('Choose the meaning')}
              </p>
              <button className="badge gold" disabled={hint || busy} onClick={() => setHint(true)}>
                <Icon name="hint" size={16} />
                {hint ? tr('Hard') : tr('Hint')}
              </button>
            </div>
          )}
        </>
      )}
      {(q.mode === 'cloze' || q.mode === 'dictation') && !feedback && (
        <>
          <form
            className="entry"
            onSubmit={(e) => {
              e.preventDefault();
              if (answer.trim()) submit(answer);
            }}
          >
            <input
              ref={input}
              aria-label={tr('Spelling')}
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={() => {
                composing.current = false;
              }}
              onKeyDown={(e) => {
                if (
                  e.key === 'Enter' &&
                  (e.repeat || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229)
                )
                  e.preventDefault();
              }}
              readOnly={custom}
              inputMode={custom ? 'none' : 'text'}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="done"
              placeholder={tr('Type your answer')}
            />
            <button className="play" disabled={busy || !answer.trim()}>
              {tr('Submit ↵')}
            </button>
          </form>
          <div className="row switches">
            <button className="spell-help" disabled={hint || busy} onClick={revealHint}>
              <Icon name="hint" size={16} />
              {hint ? tr('Hint used') : tr('Hint')}
            </button>
            {q.mode === 'dictation' && (
              <button
                aria-pressed={silent}
                onClick={() => {
                  stopAudio();
                  configure({ audioFallbackMode: !silent });
                }}
              >
                {silent ? tr('Enable audio') : tr('Mute audio')}
              </button>
            )}
            <button className="give-up" disabled={busy} onClick={() => submit('')}>
              {tr('I don’t know')}
            </button>
            <button onClick={() => configure({ customKeyboardFallback: !custom })}>
              {custom ? tr('System keys') : tr('A–Z keys')}
            </button>
          </div>
          {custom && (
            <div className="keyboard">
              {['qwertyuiop', 'asdfghjkl', "zxcvbnm'-"].map((row) => (
                <div key={row}>
                  {[...row].map((key) => (
                    <button key={key} onClick={() => setAnswer((a) => a + key)}>
                      {key}
                    </button>
                  ))}
                </div>
              ))}
              <div>
                <button aria-label={tr('Delete')} onClick={() => setAnswer((a) => a.slice(0, -1))}>
                  <Icon name="erase" />
                </button>
                <button onClick={() => setAnswer((a) => a + ' ')}>{tr('space')}</button>
                <button disabled={busy || !answer.trim()} onClick={() => submit(answer)}>
                  {tr('return')}
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {feedback && (
        <div className="stack text-center">
          <b role="status" className={feedback.correct ? 'success' : 'miss'}>
            {discovered && <span className="shiny-reward">{tr('✦ Shiny unlocked!')}</span>}
            {feedback.correct ? tr('✓ Correct') : tr('✕ Incorrect')}
            {feedback.result?.fsrsRecorded
              ? `　+${feedback.result.xpEarned} XP`
              : ' ' + tr('· Practice')}
            {feedback.result?.rating === 2 ? ' ' + tr('· Hard') : ''}
          </b>
          <AnswerReview {...{ feedback, word }} caption={view.caption} hinted={hint} />
          {!feedback.correct && answer && (q.mode === 'dictation' || q.mode === 'cloze') && (
            <SpellingReview
              typed={answer}
              expected={q.mode === 'cloze' ? q.answer : word.headword}
            />
          )}
          <button className="primary next" onClick={next} aria-keyshortcuts="Enter">
            {settled?.phase === 'shop'
              ? tr('ENTER SHOP')
              : settled?.phase === 'completed'
                ? run.practiceMode
                  ? tr('FINISH PRACTICE')
                  : tr('FINISH RUN')
                : settled?.phase === 'unmet'
                  ? tr('BLIND RESULT')
                  : tr('NEXT CARD')}{' '}
            <Icon name="arrow" />
          </button>
        </div>
      )}
    </>
  );
}
function meaning(word: Word) {
  return displayMeaning(word.senses.map((s) => s.zh).join('；') || word.zh);
}
