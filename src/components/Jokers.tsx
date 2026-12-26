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
// Shared 16-pixel sprites keep cards legible at both shop and HUD sizes.
const sprites: Record<JokerId, string[]> = {
  scholar: [
    '.......g........',
    '......gyg.......',
    '.......g........',
    '..####....####..',
    '.#wwww####wwww#.',
    '.#wywww##wwwyw#.',
    '##wggyw##wyggw##',
    '#bwywww##wwwywb#',
    '#bwggyw##wyggwb#',
    '#bwywww##wwwywb#',
    '#bwwwww##wwwwwb#',
    '#b#####yy#####b#',
    '#bbpbbb##bbbppb#',
    '.#####bbbb#####.',
    '....rr####......',
    '....r...........',
  ],
  safety_net: [
    '.......##.......',
    '.....##yy##.....',
    '...##yywwyy##...',
    '.##yyggggggyy##.',
    '#yyg##tttt##gyy#',
    '#yg#tttccttt#gy#',
    '#yg#tttwwttt#gy#',
    '.#g#tcwwwwct#g#.',
    '.#gy#ttwwtt#yg#.',
    '..#g#ttcctt#g#..',
    '..#gy#tttt#yg#..',
    '...#gy#tt#yg#...',
    '....#gy##yg#....',
    '.....#gyyg#.....',
    '......#gg#......',
    '.......##.......',
  ],
  phonetic: [
    '......####......',
    '.....#yyyy#.....',
    '....#ywrrrr#....',
    '....#r##r###....',
    '....#rrrrro#....',
    '..#.#y##r###.#..',
    '.#g##rrrrro##g#.',
    '.#y##y##r####y#.',
    '.#yg#rrrrro#gy#.',
    '..#y##oooo##y#..',
    '...#gy####yg#...',
    '....##gyyg##....',
    '......#yg#......',
    '.....##yg##.....',
    '...##yyyyyg##...',
    '..###########...',
  ],
  etymology: [
    '.......##.......',
    '.....##ww##.....',
    '...##wwppww##...',
    '.##pp##ww##pp##.',
    '#pwwp#cwwc#pwwp#',
    '#wwp#cppppc#pww#',
    '#pp#############',
    '.#bb#ppwwpp#bb#.',
    '.#pb#ppwwpp#bp#.',
    '..#pb#pppp#bp#..',
    '...#bb#pp#bb#...',
    '....#b#pp#b#....',
    '.....#bppb#.....',
    '......#bb#......',
    '.......##.......',
  ],
  high_streak: [
    '........#.......',
    '.......#r#......',
    '......#yr#......',
    '.....#yor#......',
    '..#..#yorr#.##..',
    '.#r##yoorr##r#..',
    '.#rrroooyrrry#..',
    '.#yroooyyorrro#.',
    '#yoooooywyoorr#.',
    '#yooooywwyooor#.',
    '#roooywwwyyorr#.',
    '.#roywwwwwyor#..',
    '.#rrywwwwwyrr#..',
    '..#rryyyyyrr#...',
    '...##rrrrr##....',
    '.....######.....',
  ],
};
const inks = {
  '#': '#321931',
  w: '#fffbd6',
  y: '#ffdf6b',
  g: '#d28232',
  r: '#be2f48',
  o: '#ff6a32',
  p: '#cc85fc',
  b: '#5444ad',
  t: '#087880',
  c: '#35e5da',
};
function Emblem({ id }: { id: JokerId }) {
  return (
    <svg viewBox="-2 -2 20 20" shapeRendering="crispEdges" aria-hidden="true">
      <path
        className="emblem-frame"
        fill="#ffe6ae"
        d="M3 0H13V2H16V5H18V11H16V14H13V16H3V14H0V11H-2V5H0V2H3Z"
      />
      {Object.entries(inks).map(([ink, fill]) => (
        <path
          key={ink}
          fill={fill}
          d={sprites[id]
            .map((row, y) =>
              Array.from(row, (v, x) => (v === ink ? 'M' + x + ' ' + y + 'h1v1h-1z' : '')).join(''),
            )
            .join('')}
        />
      ))}
      <path fill="#ed9f23" d="M0 -1h1v1h1v1H1v1H0V1h-1V0h1zM16 12h1v1h1v1h-1v1h-1v-1h-1v-1h1z" />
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
            <button
              className="offer"
              data-joker={id}
              key={id}
              onClick={() => inspect({ id, offer: true })}
            >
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
