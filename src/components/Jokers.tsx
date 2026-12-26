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
  return (
    <span className={'emblem ' + id} aria-hidden="true">
      <img src={'/art/' + (id === 'scholar' ? 'book' : id) + '.png'} alt="" />
    </span>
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
