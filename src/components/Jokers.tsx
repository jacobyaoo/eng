import { tr } from '../i18n';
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
            aria-label={tr(JOKER_CATALOG[id].name)}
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
      ? tr('All slots full · Sell a Joker first')
      : action.error === 'INSUFFICIENT_GOLD'
        ? tr('Need $') + (def.price - run.gold) + tr(' more')
        : tr('Unavailable');
  return (
    <dialog ref={ref} onCancel={close} aria-label={tr(def.name)}>
      <div className="stack">
        <h2>{tr(def.name)}</h2>
        <Emblem id={id} />
        <p>{tr(def.description)}</p>
        {change && (
          <button
            disabled={!action.ok}
            className="play"
            onClick={() => {
              change(action.runState);
              close();
            }}
          >
            {!action.ok
              ? reason
              : offer
                ? tr('Buy for $') + def.price
                : tr('Sell for $') + def.sellValue}
          </button>
        )}
        <button className="secondary" onClick={close}>
          {tr('Close')}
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
        <button className="icon" onClick={leave} aria-label={tr('Pause shop')}>
          <Icon name="close" />
        </button>
        <h2>{tr('WORD DUNGEON')}</h2>
        <b className="badge gold">${run.gold}</b>
      </header>
      <div>
        <b className="gold uppercase">
          ✦　{tr(plan.label)} {soft ? tr('Soft Clear') : tr('Cleared')}　+$
          {soft ? plan.softClearGold : plan.baseRewardGold}　✦
        </b>
        <h1>{tr('JOKER SHOP')}</h1>
      </div>
      <section className="panel">
        <div className="row">
          <h2>{tr('YOUR JOKERS')}</h2>
          <small>
            {run.jokers.length} / {MAX_JOKER_SLOTS}
          </small>
        </div>
        <Slots {...{ run, inspect }} />
      </section>
      <h2 className="sale">{tr('FOR SALE')}</h2>
      <div className="offers" key={shop.rerollCount}>
        {shop.offers.map((id) => {
          const def = JOKER_CATALOG[id];
          return (
            <button className="offer" key={id} onClick={() => inspect({ id, offer: true })}>
              <strong>{tr(def.name).replace(' Joker', '')}</strong>
              <Emblem id={id} />
              <span>{tr(captions[id][0])}</span>
              <b>{tr(captions[id][1])}</b>
              <span className="price">${def.price}</span>
            </button>
          );
        })}
        {!shop.offers.length && <p>{tr('No more offers in this selection.')}</p>}
      </div>
      <button className="secondary" disabled={run.gold < cost} onClick={reroll}>
        {tr('↻ Reroll $')}
        {cost}
        {run.gold < cost ? ' ' + tr('· Need $') + (cost - run.gold) + tr(' more') : ''}
      </button>
      <button className="primary" onClick={() => change(advanceToNextBlind(run))}>
        {tr('NEXT ·')} {tr(next.label).toUpperCase()} <Icon name="arrow" />
      </button>
      <b>
        {tr('Blind')} {run.blindIndex + 2}/{run.blinds!.length}　{tr('· Target')} {next.targetScore}
      </b>
      {selection && <Details {...{ run, selection, change }} close={() => inspect(undefined)} />}
    </div>
  );
}
