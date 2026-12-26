import { useEffect, useRef, useState } from 'react';
import { enqueueDelayedNewWord, popNextQueueItem } from '../core/scheduler';
import { isRunStateStale, markAsKnown, recordAnswer } from '../core/engine';
import { generateQuestion, gradeQuestionAnswer } from '../core/questions';
import { pronounce, stopAudio, reward, unlockSound } from '../audio';
import { Icon, Chip } from '../components/Art';
import { type Library, noteTime, saveStudySettings } from '../components/library';
import type {
  AnimationSpeed,
  QueueItem,
  RecordAnswerResult,
  TodayQueueResult,
  Word,
} from '../types';

interface SessionProps {
  library: Library;
  queue: TodayQueueResult;
  muted: boolean;
  exit: () => Promise<void>;
}
const speeds: AnimationSpeed[] = ['normal', 'fast', 'instant'];
const speedLabel = { normal: '1×', fast: '2×', instant: 'Instant' };

export default function StudySession({ library, queue, muted, exit }: SessionProps) {
  const [step, setStep] = useState(() => popNextQueueItem(queue.batchQueue, queue.delayedNewQueue));
  const [index, setIndex] = useState(1);
  const [total, setTotal] = useState(queue.batchQueue.length + queue.newQueue.length);
  const [stats, setStats] = useState({ xp: 0, correct: 0, answered: 0, chain: 0, known: 0 });
  const [settings, setSettings] = useState(library.profile.settings);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const item = step.item;
  const word = library.words.find((w) => w.id === item?.wordId);
  const speed = settings.animationSpeed;
  function configure(changes: Partial<typeof settings>) {
    const updated = { ...settings, ...changes };
    setSettings(updated);
    saveStudySettings(library.profile.id, updated).catch(() =>
      setError('Preference changed for this run only.'),
    );
  }
  function advance(known = false) {
    if (!item) return;
    const delayed =
      item.mode === 'preview' && !known
        ? enqueueDelayedNewWord(step.delayedNewQueue, item.wordId, step.batchQueue.length)
        : step.delayedNewQueue;
    if (known) {
      setTotal((n) => n - 1);
      setStats((s) => ({ ...s, known: s.known + 1 }));
    }
    setStep(popNextQueueItem(step.batchQueue, delayed));
    setIndex((n) => n + 1);
    document.querySelector('main')?.scrollTo(0, 0);
  }
  function scored(result: RecordAnswerResult, correct: boolean) {
    const chain = correct ? stats.chain + 1 : 0;
    setStats({
      ...stats,
      xp: stats.xp + result.xpEarned,
      correct: stats.correct + Number(correct),
      answered: stats.answered + 1,
      chain,
    });
    if (correct && !muted)
      reward(chain, speed === 'instant' || matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function leave() {
    exit().catch(() => setError('Could not refresh the bank. Please retry.'));
  }
  if (!item || !word)
    return (
      <div className="study justify-center text-center">
        <section className="paper">
          <Icon name="Crown" size={46} />
          <h1>RUN COMPLETE</h1>
          <p>
            {stats.correct} / {stats.answered} correct　·　{stats.known} marked known
          </p>
          <h2>+{stats.xp} XP</h2>
        </section>
        <button className="primary" onClick={leave}>
          BACK HOME <Icon name="arrow" />
        </button>
        {error && <p role="alert">{error}</p>}
      </div>
    );
  const typing = item.mode === 'dictation' || item.mode === 'cloze';
  return (
    <div className={'study ' + item.mode} data-speed={speed}>
      <header className="row">
        <button
          className="icon"
          aria-label="End run"
          disabled={busy}
          onClick={() => {
            if (confirm('End this run? Recorded answers are saved.')) leave();
          }}
        >
          <Icon name="close" />
        </button>
        <h2 className="mr-auto">DAILY RUN</h2>
        <b className="gold">+{stats.xp} XP</b>
        <button
          className="badge"
          aria-label={'Speed: ' + speed}
          onClick={() => configure({ animationSpeed: speeds[(speeds.indexOf(speed) + 1) % 3] })}
        >
          {speedLabel[speed]}
          <Icon name="speed" size={15} />
        </button>
      </header>
      <section className="row session-progress">
        <Chip symbol={typing ? (item.mode === 'dictation' ? 'skull' : 'diamond') : 'spade'} />
        <div className="grow">
          <div className="row">
            <b>
              Card {index} / {total}
            </b>
            <small>{stats.correct} correct</small>
          </div>
          <progress aria-label="Card progress" value={index} max={total} />
        </div>
      </section>
      {error && <p role="alert">{error}</p>}
      <Turn
        key={index}
        {...{ word, item, library, settings, configure, advance, scored, busy, setBusy, muted }}
        last={index === total}
        day={queue.logicalDay}
      />
    </div>
  );
}
interface TurnProps {
  word: Word;
  item: QueueItem;
  library: Library;
  settings: Library['profile']['settings'];
  configure: (patch: Partial<TurnProps['settings']>) => void;
  advance: (known?: boolean) => void;
  scored: (result: RecordAnswerResult, correct: boolean) => void;
  busy: boolean;
  setBusy: (b: boolean) => void;
  muted: boolean;
  last: boolean;
  day: string;
}
function Turn({
  word,
  item,
  library,
  settings,
  configure,
  advance,
  scored,
  busy,
  setBusy,
  muted,
  last,
  day,
}: TurnProps) {
  const [q] = useState(() => generateQuestion(item.mode, word, library.words));
  const [answer, setAnswer] = useState('');
  const [hint, setHint] = useState(false);
  const [failure, setFailure] = useState('');
  const [audioFailed, setAudioFailed] = useState(false);
  const [feedback, setFeedback] = useState<{ correct: boolean; result: RecordAnswerResult }>();
  const custom = settings.customKeyboardFallback;
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (custom && input.current) input.current.scrollLeft = input.current.scrollWidth;
  }, [answer, custom]);
  const started = useRef(performance.now());
  const locked = useRef(false);

  const silent = settings.audioFallbackMode;
  const mode = q.mode;
  const card = feedback?.result.card ?? library.cards.get(word.id);
  const level = feedback?.result.masteryAfter ?? library.mastery.get(word.id) ?? 'Egg';
  const foil = level === 'Crown' || card?.shiny;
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
      if (mode === 'preview') {
        if (known) await markAsKnown(word.id);
        noteTime(mode, started.current);
        advance(known);
      } else {
        input.current?.blur();
        const result = await recordAnswer({
          mode,
          wordId: word.id,
          correct,
          usedHint: hint,
          isDelayedNew: item.kind === 'new_delayed',
          isPostQueuePractice: item.kind === 'practice',
        });
        noteTime(mode, started.current);
        setAnswer(value);
        setFeedback({ correct, result });
        scored(result, correct);
      }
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
      <article
        className={
          'paper ' +
          (foil ? 'foil ' : '') +
          (feedback ? (feedback.correct ? 'won' : 'lost') : !label && showWord ? 'tilt' : '')
        }
      >
        <div className="row paper-top">
          <b className="flex gap-2 items-center uppercase">
            <Icon name={level} size={17} />
            {title}
          </b>
          {foil && <span>✦ Foil</span>}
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
          <div className="ornament">
            {feedback ? level + ' · ' + card?.fsrs.scheduled_days + 'd interval' : '✦'}
          </div>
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
          {!feedback.correct && q.mode !== 'mcq' && <p>Your answer: {answer}</p>}
          <button className="primary next" onClick={() => advance()}>
            {last ? 'FINISH RUN' : 'NEXT CARD'} <Icon name="arrow" />
          </button>
        </div>
      )}
    </>
  );
}
function meaning(word: Word) {
  return word.senses.map((s) => s.zh).join('；') || word.zh;
}
