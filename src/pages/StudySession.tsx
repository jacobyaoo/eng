import { BossBanner } from '../components/Exam';
import { rewards } from '../components/challenges';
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
import { Icon } from '../components/Art';
import { type Library, noteTime, saveStudySettings } from '../components/library';
import type { AnimationSpeed, QueueItem, RunState, Word } from '../types';
import { playHand, transition, type Feedback } from '../components/runSession';
import { ScoreHud, useScore } from '../components/ScoreHud';
import { Shop } from '../components/Jokers';

interface SessionProps {
  library: Library;
  initial: RunState;
  muted: boolean;
  exit: () => Promise<void>;
}
const speeds: AnimationSpeed[] = ['normal', 'fast', 'instant'];
export default function StudySession({ library, initial, muted, exit }: SessionProps) {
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
    saveStudySettings(library.profile.id, updated).catch(() =>
      setError('Preference changed for this run only.'),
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
      setError('Could not save this action. Reload to resume the latest run.');
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  function leave() {
    if (!saving.current && !busy)
      exit().catch(() => setError('Could not return home. Please retry.'));
  }
  const plan = run.blinds?.[run.blindIndex];
  const ultimate = !!run.isUltimateBoss;
  const loot = rewards(run);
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
          <section role="dialog" aria-label="Blind result" className="paper result">
            <h2>{plan?.label.toUpperCase()}</h2>
            <h1>
              {run.currentScore} / {run.targetScore}
            </h1>
            <b>
              {run.currentScore >= run.targetScore
                ? 'Target reached'
                : run.targetScore - run.currentScore + ' points to go'}
            </b>
            <p>
              {practice.length
                ? (run.marked.length ? 'Replay missed words' : 'Replay this blind') +
                  ' for points only. Your XP and reviews stay unchanged.'
                : 'All cards marked known. Continue without a reward.'}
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
                OVERTIME WAVE <Icon name="arrow" />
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
                Soft Clear · +${plan?.softClearGold}
              </button>
            </>
          ) : (
            <button className="primary" onClick={() => change(advanceToNextBlind(run))}>
              CONTINUE
            </button>
          )}
          <button onClick={leave}>Pause run</button>
        </div>
      ) : run.phase === 'completed' ? (
        <div className="study justify-center text-center">
          {ultimate && run.blindCleared && <BossBanner won />}
          <section className="paper result finish">
            <Icon name="Crown" size={46} />
            <h1>
              {run.blindType === 'boss' && run.currentScore >= run.targetScore
                ? 'BOSS DEFEATED'
                : 'RUN COMPLETE'}
            </h1>
            <div className="loot">
              {[
                '+' + loot.xp + ' XP',
                '+' + loot.mastered.length + ' Crown',
                '+' + loot.shiny.length + ' Shiny',
              ].map((x) => (
                <b key={x}>{x}</b>
              ))}
            </div>
            <h2>{run.totalScore} POINTS</h2>
            <p>
              {run.wordsAnswered} {run.wordsAnswered === 1 ? 'answer' : 'answers'} · Best combo ×
              {run.bestCombo} · ${run.gold}
            </p>
          </section>
          <button className="primary" onClick={leave}>
            BACK HOME <Icon name="arrow" />
          </button>
        </div>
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
          Card unavailable · Back home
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
  useEffect(() => {
    if (custom && input.current) input.current.scrollLeft = input.current.scrollWidth;
  }, [answer, custom]);
  const started = useRef(performance.now());
  const locked = useRef(false);

  const silent = settings.audioFallbackMode;
  const mode = q.mode;
  const settled = feedback?.hand.runState;
  const speed = settings.animationSpeed;
  const view = useScore(feedback?.hand.scoreBreakdown, speed, muted, settled?.combo ?? 0);
  const card = cards.get(word.id);
  const [interval] = useState(() => card?.fsrs.scheduled_days ?? 0);
  const level = feedback?.result.masteryAfter ?? library.mastery.get(word.id) ?? 'Egg';
  const enhancement = feedback?.hand.scoreBreakdown.enhancement ?? resolveCardEnhancement(card);
  const foil = enhancement !== 'none';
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
  const title = mode === 'mcq' ? (item.kind === 'new_delayed' ? 'Recall' : 'MCQ') : mode;
  useEffect(() => stopAudio, []);
  function listen() {
    setAudioFailed(false);
    pronounce(word, () => setAudioFailed(true));
  }
  async function submit(value: string, known = false) {
    if (locked.current) return;
    if (isRunStateStale({ logicalDay: day })) {
      setFailure('A new study day has started. End this run and restart from Home.');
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
          mode,
          correct,
          usedHint: hint,
          isDelayedNew: item.kind === 'new_delayed',
          isPostQueuePractice: item.kind === 'practice',
        },
        known,
      );
      noteTime(mode, started.current);
      if (known && card) cards.set(word.id, { ...card, knownSkipped: true });
      if (outcome) {
        cards.set(word.id, outcome.result.card);
        setAnswer(value);
        setFeedback(outcome);
      } else advance(next);
    } catch {
      locked.current = false;
      setFailure('Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  }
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
          (feedback?.becameShiny ? 'unlocked ' : '') +
          (card?.shiny ? 'iridescent ' : '') +
          (foil ? 'foil ' : '') +
          (feedback ? (feedback.correct ? 'won' : 'lost') : !label && showWord ? 'tilt' : '')
        }
      >
        <div className="row paper-top">
          <b className="flex gap-2 items-center uppercase">
            <Icon name={level} size={17} />
            {title}
          </b>
          {card?.shiny ? (
            <strong className="spark">✦ Shiny</strong>
          ) : (
            foil && <span>✦ {enhancement === 'foil' ? 'Foil' : 'Polychrome'}</span>
          )}
          {showWord && (
            <button className="icon" aria-label="Play pronunciation" onClick={listen}>
              <Icon name="sound" />
            </button>
          )}
        </div>
        {q.mode === 'dictation' && !feedback && (
          <>
            {!silent && (
              <button className="play" onClick={listen}>
                <Icon name="sound" /> Play (en-GB)
              </button>
            )}
            <b>{pos}</b>
            <p className="meaning">{meaning(word)}</p>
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
        {audioFailed && <p role="alert">Audio unavailable. Use the meaning instead.</p>}
        {(showWord || feedback) && (
          <div className="ornament">{feedback ? level + ' · ' + interval + 'd interval' : '✦'}</div>
        )}
      </article>
      {failure && <p role="alert">{failure}</p>}
      {q.mode === 'preview' && (
        <div className="stack">
          <button disabled={busy} onClick={() => submit('')} className="primary">
            GOT IT · RECALL LATER <Icon name="arrow" />
          </button>
          <button disabled={busy} onClick={() => submit('', true)} className="secondary">
            <Icon name="Crown" /> Mark as Known · Crown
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
                  disabled={!!feedback || busy}
                  className={status}
                  onClick={() => submit(opt.wordId)}
                >
                  <b>
                    {status ? <Icon name={status === 'right' ? 'check' : 'close'} /> : 'ABCD'[i]}
                  </b>
                  <span>
                    {opt.zh || 'No meaning supplied'}
                    {status && <small>{status === 'right' ? 'Correct' : 'Your answer'}</small>}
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
                    'Meaning starts with ' + (Array.from(meaning(word))[0] ?? '?') + '…'
                  : 'Choose the meaning'}
              </p>
              <button className="badge gold" disabled={hint || busy} onClick={() => setHint(true)}>
                <Icon name="hint" size={16} />
                {hint ? 'Hard' : 'Hint'}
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
              aria-label="Spelling"
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              readOnly={custom}
              inputMode={custom ? 'none' : 'text'}
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="done"
              placeholder="Type your answer"
            />
            <button className="play" disabled={busy || !answer.trim()}>
              Submit ↵
            </button>
          </form>
          <div className="row switches">
            {q.mode === 'dictation' && (
              <button
                aria-pressed={silent}
                onClick={() => {
                  stopAudio();
                  configure({ audioFallbackMode: !silent });
                }}
              >
                {silent ? 'Enable audio' : 'Audio issue? Mute audio mode'}
              </button>
            )}
            <button onClick={() => configure({ customKeyboardFallback: !custom })}>
              {custom ? 'System keys' : 'A–Z keys'}
            </button>
          </div>
          {custom && (
            <div className="keyboard">
              {['qwertyuiop', 'asdfghjkl', 'zxcvbnm'].map((row) => (
                <div key={row}>
                  {[...row].map((key) => (
                    <button key={key} onClick={() => setAnswer((a) => a + key)}>
                      {key}
                    </button>
                  ))}
                </div>
              ))}
              <div>
                <button aria-label="Delete" onClick={() => setAnswer((a) => a.slice(0, -1))}>
                  <Icon name="erase" />
                </button>
                <button onClick={() => setAnswer((a) => a + ' ')}>space</button>
                <button disabled={busy || !answer.trim()} onClick={() => submit(answer)}>
                  return
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {feedback && (
        <div className="stack text-center">
          <b role="status" className={feedback.correct ? 'success' : 'miss'}>
            {feedback.correct ? '✓ Correct' : '✕ Incorrect'}　+{feedback.result.xpEarned} XP
            {feedback.result.rating === 2 ? ' · Hard' : ''}
          </b>
          {feedback.becameShiny && (
            <strong className="spark">✦ SHINY UNLOCKED · {word.headword}</strong>
          )}
          {view.caption && (
            <small className="score-caption">
              {view.caption}
              {view.bonus ? ' · No hint +2M' : ''}
            </small>
          )}
          {!feedback.correct && q.mode !== 'mcq' && <p>Your answer: {answer}</p>}
          <button className="primary next" onClick={() => advance(feedback.hand.runState)}>
            {settled?.phase === 'shop'
              ? 'ENTER SHOP'
              : settled?.phase === 'completed'
                ? 'FINISH RUN'
                : settled?.phase === 'unmet'
                  ? 'BLIND RESULT'
                  : 'NEXT CARD'}{' '}
            <Icon name="arrow" />
          </button>
        </div>
      )}
    </>
  );
}
function meaning(word: Word) {
  return word.senses.map((s) => s.zh).join('；') || word.zh;
}
