import { useEffect, useState, useRef } from 'react';
import { reward } from '../audio';
import type { AnimationSpeed, RunState, ScoreBreakdown } from '../types';
import { Chip, Icon, Sprite } from './Art';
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
  useEffect(() => {
    if (!score?.correct) return;
    const last = score.steps.length - 1;
    const duration = instant ? 0 : speed === 'fast' ? 200 : 420;
    const pitch = Math.min(4, combo);
    if (!started.current && !muted) reward(pitch, true);
    started.current = true;
    if (instant) setIndex(last);
    if (!duration || last < 1) return;
    const timers = score.steps.slice(1).map((_, i) =>
      i + 1 <= index
        ? undefined
        : window.setTimeout(
            () => {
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
  const bossBonus = steps.find((step) => step.source === 'boss_twist:no_hints_bonus');
  return {
    chips,
    mult,
    done,
    current,
    bossBonus: bossBonus?.multDelta,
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
  const plan = run.blinds![run.blindIndex];
  return (
    <div className="scoreboard">
      <header className="row game-head">
        <button
          className="icon"
          aria-label={run.practiceMode ? 'Exit practice' : 'Pause run'}
          disabled={busy}
          onClick={leave}
        >
          <Icon name="close" size={16} />
        </button>
        <Chip
          symbol={
            ultimate || run.blindType === 'boss'
              ? 'skull'
              : run.blindType === 'big'
                ? 'diamond'
                : 'spade'
          }
        />
        <h2>{ultimate && !run.practiceMode ? 'ULTIMATE BOSS' : plan.label.toUpperCase()}</h2>
        <b className="gold flex items-center">
          <Sprite name="flame" />×{run.combo}
        </b>
        {!run.practiceMode && <b className="gold">${run.gold}</b>}
        <button className="badge" aria-label={'Speed: ' + speed} onClick={toggle}>
          {{ normal: '1×', fast: '2×', instant: 'Instant' }[speed]}
          <Icon name="speed" size={14} />
        </button>
      </header>
      <section className="panel hud">
        <div className="row">
          <div className="grow">
            <small>TARGET {run.targetScore}</small>
            <h1>{run.currentScore}</h1>
          </div>
          {run.blindCleared && <b className="stamp">CLEARED</b>}
          <div className="counter">
            <b key={view.chips}>{view.chips}</b>CHIPS
          </div>
          ×
          <div className="counter mult">
            <b key={view.mult}>{view.mult}</b>MULT
          </div>
        </div>
        <progress aria-label="Blind score" value={run.currentScore} max={run.targetScore} />
      </section>
      {ultimate && run.bossTwist === 'no_hints_bonus' && (
        <small className="twist">
          {view.bossBonus
            ? '✦ No hint bonus · +' + view.bossBonus + ' Mult'
            : 'No hint · +2 Mult on a correct answer'}
        </small>
      )}
      {run.practiceMode ? (
        <small className="practice-note">Practice · No XP or schedule changes</small>
      ) : (
        <MiniJokers run={run} lit={view.current?.source} />
      )}
      <div className="row queue-line">
        <small>
          {run.phase === 'overtime' ? 'Overtime' : 'Card'} {index} / {total}
        </small>
        <progress value={index} max={total} aria-label="Card progress" />
        <small>
          Blind {run.blindIndex + 1}/{run.blinds!.length}
        </small>
      </div>
    </div>
  );
}
