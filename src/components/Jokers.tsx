import { useRef, useEffect, useState } from 'react';
import {
  isJokerId,
  JOKER_CATALOG,
  MAX_JOKER_SLOTS,
  buyJoker,
  sellJoker,
  rerollShop,
  advanceToNextBlind,
  getRemainingRunQueue,
  deriveUnlockedReviewModes,
} from '../core/game';
import type { JokerId, RunState, Card } from '../types';
import { Icon } from './Art';

const captions = {
  scholar: ['Interval ≥ 14 days', '+40 Chips'],
  safety_net: ['First miss per blind', 'Keep combo'],
  phonetic: ['Correct dictation', '+3 Mult'],
  etymology: ['Correct cloze', '×1.5 Mult'],
  high_streak: ['Combo ≥ 5', '×2 Mult'],
};
function Emblem({ id }: { id: JokerId }) {
  const art = {
    scholar: (
      <>
        <path fill="#4055b9" d="M6 22Q21 18 36 29Q50 18 66 22V56Q50 54 36 64Q21 54 6 56Z" />
        <path fill="#ffdf8b" d="M10 15Q24 13 36 25Q47 13 62 15V48Q50 46 36 57Q22 46 10 48Z" />
        <path d="M36 25V57M16 24L29 29M16 32L29 37M16 40L29 45M43 29L56 24M43 37L56 32M43 45L56 40" />
        <path stroke="#a12b38" strokeWidth="1" fill="#e74636" d="M18 48L24 50V63L21 59L18 61Z" />
        <path
          fill="#ffd85a"
          strokeWidth="1.5"
          d="M36 1L39 10L48 13L39 16L36 25L33 16L24 13L33 10Z"
        />
      </>
    ),
    safety_net: (
      <>
        <path fill="#ffc344" d="M36 5Q22 17 7 16L12 45L36 67L60 45L65 16Q50 17 36 5Z" />
        <path fill="#14908c" d="M36 13L15 22L19 42L36 58L53 42L57 22Z" />
        <path stroke="#9fffe7" strokeWidth="1.5" d="M36 18L20 25L23 40L36 52L49 40L52 25Z" />
        <path stroke="#fff1a0" strokeWidth="5" d="M26 34L34 42L47 27" />
      </>
    ),
    phonetic: (
      <>
        <path fill="#e3a034" d="M31 44H41V58H50L54 64H18L22 58H31Z" />
        <path stroke="#a9552b" strokeWidth="5" d="M14 28V32A22 22 0 0 0 58 32V28" />
        <rect x="22" y="6" width="28" height="38" rx="14" fill="#ee5755" />
        <path d="M23 17H32M22 25H32M22 33H32M40 17H49M40 25H50M40 33H50" />
      </>
    ),
    etymology: (
      <>
        <path fill="#8756bb" d="M36 6L63 22L56 50L36 66L16 50L9 22Z" />
        <path fill="#dc93fe" d="M36 6L24 25L36 66L48 25Z" />
        <path d="M9 22L24 25H48L63 22M16 50L24 25M56 50L48 25" />
      </>
    ),
    high_streak: (
      <>
        <path
          fill="#fc6642"
          d="M32 65Q3 57 13 24L24 35Q21 21 36 4Q37 21 51 28L54 18Q72 55 40 65Z"
        />
        <path stroke="#ffce84" strokeWidth="2" d="M17 36Q16 49 24 54M37 18L42 26" />
        <path fill="#ffda55" d="M36 65Q15 54 37 33Q37 44 48 46Q51 59 36 65Z" />
      </>
    ),
  };
  return (
    <svg
      viewBox="0 0 72 72"
      aria-hidden="true"
      stroke="#51233a"
      strokeWidth="2.5"
      strokeLinejoin="round"
      strokeLinecap="round"
      fill="none"
    >
      <g className="emblem-frame" strokeWidth="1.3">
        <circle cx="36" cy="36" r="31" stroke="#cd8536" fill="#ffe9b9" />
        <circle cx="36" cy="36" r="27" stroke="#d18e3b" strokeDasharray="2 3" />
        <path
          fill="#e69832"
          stroke="#973e28"
          d="M4 40L7 48L14 51L7 54L4 61L2 54L0 51L2 48ZM61 6L63 11L69 13L63 15L61 21L59 15L53 13L59 11Z"
        />
      </g>
      {art[id]}
      <path
        fill="#ffc449"
        stroke="#b45224"
        strokeWidth="1"
        d="M11 3L13 9L19 11L13 13L11 19L9 13L3 11L9 9ZM60 49L62 54L67 56L62 58L60 63L58 58L53 56L58 54Z"
      />
    </svg>
  );
}
type Inspect = { id: JokerId; offer: boolean };
function Slots({
  run,
  inspect,
  lit,
}: {
  run: RunState;
  inspect: (s: Inspect) => void;
  lit?: string;
}) {
  return (
    <div className="slots">
      {Array.from({ length: MAX_JOKER_SLOTS }, (_, i) => {
        const id = run.jokers[i];
        return isJokerId(id) ? (
          <button
            className={'mini ' + (lit === id ? 'lit' : '')}
            aria-label={JOKER_CATALOG[id].name}
            key={i}
            onClick={() => inspect({ id, offer: false })}
          >
            <Emblem id={id} />
            {JOKER_CATALOG[id].shortBadge}
          </button>
        ) : (
          <span key={i}>+</span>
        );
      })}
    </div>
  );
}
function Details({
  selection,
  run,
  close,
  change,
}: {
  selection: Inspect;
  run: RunState;
  close: () => void;
  change?: (r: RunState) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const { id, offer } = selection;
  const def = JOKER_CATALOG[id];
  const action = offer ? buyJoker(run, run.shop!, id) : sellJoker(run, id);
  const reason =
    action.error === 'SLOTS_FULL'
      ? 'All slots full · Sell a Joker first'
      : action.error === 'INSUFFICIENT_GOLD'
        ? 'Need $' + (def.price - run.gold) + ' more'
        : 'Unavailable';
  return (
    <dialog ref={ref} onCancel={close} aria-label={def.name}>
      <div className="stack">
        <h2>{def.name}</h2>
        <Emblem id={id} />
        <p>{def.description}</p>
        {change && (
          <button
            disabled={!action.ok}
            className="play"
            onClick={() => {
              change(action.runState);
              close();
            }}
          >
            {!action.ok ? reason : offer ? 'Buy for $' + def.price : 'Sell for $' + def.sellValue}
          </button>
        )}
        <button className="secondary" onClick={close}>
          Close
        </button>
      </div>
    </dialog>
  );
}
export function MiniJokers({ run, lit }: { run: RunState; lit?: string }) {
  const [selection, inspect] = useState<Inspect>();
  return (
    <>
      <Slots {...{ run, lit, inspect }} />
      {selection && <Details {...{ run, selection }} close={() => inspect(undefined)} />}
    </>
  );
}
export function Shop({
  run,
  cards,
  change,
  leave,
}: {
  run: RunState;
  cards: Card[];
  change: (r: RunState) => void;
  leave: () => void;
}) {
  const [selection, inspect] = useState<Inspect>();
  const shop = run.shop!;
  const plan = run.blinds![run.blindIndex];
  const next = run.blinds![run.blindIndex + 1];
  const soft = run.currentScore < run.targetScore;
  const cost = shop.rerollCost;
  function reroll() {
    const result = rerollShop(run, shop, {
      remainingRunQueue: getRemainingRunQueue(run),
      unlockedModes: deriveUnlockedReviewModes(cards),
    });
    if (result.ok) change(result.runState);
  }
  return (
    <div className="page shop">
      <header className="row">
        <button className="icon" onClick={leave} aria-label="Pause shop">
          <Icon name="close" />
        </button>
        <h2>WORD DUNGEON</h2>
        <b className="badge gold">${run.gold}</b>
      </header>
      <div>
        <b className="gold uppercase">
          ✦　{plan.label} {soft ? 'Soft Clear' : 'Cleared'}　+$
          {soft ? plan.softClearGold : plan.baseRewardGold}　✦
        </b>
        <h1>JOKER SHOP</h1>
      </div>
      <section className="panel">
        <div className="row">
          <h2>YOUR JOKERS</h2>
          <small>
            {run.jokers.length} / {MAX_JOKER_SLOTS}
          </small>
        </div>
        <Slots {...{ run, inspect }} />
      </section>
      <h2 className="sale">FOR SALE</h2>
      <div className="offers" key={shop.rerollCount}>
        {shop.offers.map((id) => {
          const def = JOKER_CATALOG[id];
          return (
            <button className="offer" key={id} onClick={() => inspect({ id, offer: true })}>
              <strong>{def.name.replace(' Joker', '')}</strong>
              <Emblem id={id} />
              <span>{captions[id][0]}</span>
              <b>{captions[id][1]}</b>
              <span className="price">${def.price}</span>
            </button>
          );
        })}
        {!shop.offers.length && <p>No more offers in this selection.</p>}
      </div>
      <button className="secondary" disabled={run.gold < cost} onClick={reroll}>
        ↻ Reroll ${cost}
        {run.gold < cost ? ' · Need $' + (cost - run.gold) + ' more' : ''}
      </button>
      <button className="primary" onClick={() => change(advanceToNextBlind(run))}>
        NEXT · {next.label.toUpperCase()} <Icon name="arrow" />
      </button>
      <b>
        Blind {run.blindIndex + 2}/{run.blinds!.length}　·　Target {next.targetScore}
      </b>
      {selection && <Details {...{ run, selection, change }} close={() => inspect(undefined)} />}
    </div>
  );
}
