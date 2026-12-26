import { Crest } from './Exam';
import { useEffect, useState, useRef } from 'react';
import { reward } from '../audio';
import type { AnimationSpeed, RunState, ScoreBreakdown } from '../types';
import { Chip, Icon } from './Art';
import { MiniJokers } from './Jokers';
import { cardProgress } from './runSession';

export function useScore(
  score: ScoreBreakdown | undefined,
  speed: AnimationSpeed,
  muted: boolean,
  combo: number,
) {
  const [index, setIndex] = useState(0);
  const instant = speed === 'instant' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const steps = score?.steps ?? [];
  const started = useRef(false);
  const played = useRef(0);
  useEffect(() => {
    if (!score?.correct) return;
    const last = score.steps.length - 1;
    const duration = instant ? 0 : speed === 'fast' ? 200 : 420;
    const pitch = Math.min(4, combo);
    if (!started.current && !muted) reward(pitch, true);
    started.current = true;
    if (instant) {
      played.current = last;
      setIndex(last);
    }
    if (!duration || last < 1) return;
    const timers = score.steps.slice(1).map((_, i) =>
      i + 1 <= played.current
        ? undefined
        : window.setTimeout(
            () => {
              played.current = Math.max(played.current, i + 1);
              setIndex((previous) => Math.max(previous, i + 1));
              if (!muted) reward(pitch + i + 1, true);
            },
            (duration * (i + 1)) / last,
          ),
    );
    return () => timers.forEach(clearTimeout);
  }, [score, speed, muted, instant, combo]);
  const position = instant ? steps.length - 1 : index;
  const current = steps[position];
  const done = position >= steps.length - 1;
  const chips = done ? (score?.finalChips ?? 0) : current.runningChips;
  const mult = done ? (score?.finalMult ?? 1) : current.runningMult;
  const detail = steps
    .slice(0, position + 1)
    .map((s) =>
      s.chipsDelta
        ? (s.kind === 'base' ? '' : '+') +
          s.chipsDelta +
          (s.kind === 'enhancement'
            ? ' Foil'
            : s.kind === 'interval'
              ? ' interval'
              : s.kind === 'joker'
                ? ' Scholar'
                : '')
        : null,
    )
    .filter(Boolean)
    .join(' ');
  return {
    chips,
    mult,
    done,
    current,
    bonus: steps.slice(0, position + 1).some((s) => s.source === 'boss_twist:no_hints_bonus'),
    caption: score?.safetyNetTriggered
      ? 'Safety Net · Combo saved'
      : score?.correct
        ? detail + ' Chips × ' + mult + (done ? ' = ' + score.totalScore : '')
        : '',
  };
}
export function ScoreHud({
  ultimate,
  run,
  view,
  skipped,
  speed,
  toggle,
  leave,
  busy,
}: {
  ultimate: boolean;
  run: RunState;
  view: ReturnType<typeof useScore>;
  skipped: Set<string>;
  speed: AnimationSpeed;
  toggle: () => void;
  leave: () => void;
  busy: boolean;
}) {
  const { index, total } = cardProgress(run, skipped);
  const boss = run.blindType === 'boss';
  const hp = Math.max(0, run.targetScore - run.currentScore);
  const plan = run.blinds![run.blindIndex];
  return (
    <>
      <header className="row game-head">
        <button className="icon" aria-label="Pause run" disabled={busy} onClick={leave}>
          <Icon name="close" size={16} />
        </button>
        {boss ? (
          <Crest won={!hp} />
        ) : (
          <Chip
            symbol={
              ultimate || run.blindType === 'boss'
                ? 'skull'
                : run.blindType === 'big'
                  ? 'diamond'
                  : 'spade'
            }
          />
        )}
        <h2>{ultimate ? 'ULTIMATE BOSS' : plan.label.toUpperCase()}</h2>
        <b
          className={
            'combo flex items-center ' +
            (run.combo >= 5 ? 'blaze' : run.combo >= 3 ? 'hot' : 'gold')
          }
        >
          <Icon name="flame" size={16} />×{run.combo}
        </b>
        <b className="gold">${run.gold}</b>
        <button className="badge" aria-label={'Speed: ' + speed} onClick={toggle}>
          {{ normal: '1×', fast: '2×', instant: 'Instant' }[speed]}
          <Icon name="speed" size={14} />
        </button>
      </header>
      <section className={'panel hud' + (boss ? ' boss-hud' : '')}>
        {boss && (
          <div className="hp">
            <small>
              HP {hp}/{run.targetScore}
            </small>
            <progress aria-label="Boss health" value={hp} max={run.targetScore} />
            {ultimate && <small>No hint +2M</small>}
          </div>
        )}
        <div className="row">
          <div className="grow">
            <small>TARGET {run.targetScore}</small>
            <h1>{run.currentScore}</h1>
          </div>
          {run.blindCleared && <b className="stamp">CLEARED</b>}
          <div className="counter">
            {view.chips > 0 && <i key={'chip' + view.chips} aria-hidden="true" className="fly" />}
            <b key={view.chips}>{view.chips}</b>CHIPS
          </div>
          ×
          <div className="counter mult">
            <b key={view.mult}>{view.mult}</b>MULT
          </div>
        </div>
        {!boss && (
          <progress aria-label="Blind score" value={run.currentScore} max={run.targetScore} />
        )}
      </section>
      <MiniJokers run={run} lit={view.current?.source} />
      <div className="row queue-line">
        <small>
          {run.phase === 'overtime' ? 'Overtime' : 'Card'} {index} / {total}
        </small>
        <progress value={index} max={total} aria-label="Card progress" />
        <small>
          Blind {run.blindIndex + 1}/{run.blinds!.length}
        </small>
      </div>
    </>
  );
}
