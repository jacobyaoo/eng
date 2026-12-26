import type {
  JokerId,
  QueueItem,
  ReviewMode,
  RunState,
  ShopState,
} from '../../types';
import {
  ALL_JOKER_IDS,
  isJokerId,
  JOKER_CATALOG,
  MAX_JOKER_SLOTS,
} from './jokers';

export const DEFAULT_REROLL_COST = 2;
export const DEFAULT_SHOP_OFFER_COUNT = 3;
export const MODE_JOKER_MIN_RATIO = 0.2;
export const MODE_JOKER_MIN_COUNT = 2;

export interface ShopFilterContext {
  /** Review modes currently unlocked for the player (e.g. derived from cards' mastery levels). */
  unlockedModes: ReadonlySet<ReviewMode> | ReadonlyArray<ReviewMode>;
  /** All remaining items across the rest of the current Run (remaining blinds + current queue). */
  remainingRunQueue: ReadonlyArray<QueueItem>;
  /** Currently owned Joker IDs (excluded from new offers). */
  ownedJokers: ReadonlyArray<string>;
}

/**
 * Checks whether a specific Joker passes the strict anti-dead-card filter:
 * - Already owned -> false
 * - General Jokers (no requiredMode) -> true
 * - Mode-specific Jokers (e.g. Phonetic -> dictation, Etymology -> cloze):
 *   MUST satisfy BOTH:
 *   1. `requiredMode` is in `unlockedModes`
 *   2. In `remainingRunQueue`, items of `requiredMode` are >= 20% OR >= 2 items
 */
export function isJokerEligibleForShop(
  jokerId: JokerId,
  context: ShopFilterContext,
): boolean {
  if (context.ownedJokers.includes(jokerId)) {
    return false;
  }

  const def = JOKER_CATALOG[jokerId];
  if (!def.requiredMode) {
    return true;
  }

  const unlockedSet =
    context.unlockedModes instanceof Set
      ? context.unlockedModes
      : new Set<ReviewMode>(context.unlockedModes);

  if (!unlockedSet.has(def.requiredMode)) {
    return false;
  }

  const totalRemaining = context.remainingRunQueue.length;
  if (totalRemaining === 0) {
    return false;
  }

  let modeCount = 0;
  for (const item of context.remainingRunQueue) {
    if (item.mode === def.requiredMode) {
      modeCount += 1;
    }
  }

  return modeCount >= MODE_JOKER_MIN_COUNT || modeCount / totalRemaining >= MODE_JOKER_MIN_RATIO;
}

/**
 * Returns all Jokers eligible to appear in the shop under the anti-dead-card filter.
 */
export function getEligibleShopPool(context: ShopFilterContext): JokerId[] {
  return ALL_JOKER_IDS.filter((id) => isJokerEligibleForShop(id, context));
}

function shuffleWithRng<T>(items: ReadonlyArray<T>, rng: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

/**
 * Generates up to `offerCount` (default 3) filtered shop offers.
 */
export function createShopState(
  context: ShopFilterContext,
  options: {
    offerCount?: number;
    rerollCost?: number;
    rerollCount?: number;
    rng?: () => number;
  } = {},
): ShopState {
  const {
    offerCount = DEFAULT_SHOP_OFFER_COUNT,
    rerollCost = DEFAULT_REROLL_COST,
    rerollCount = 0,
    rng = Math.random,
  } = options;

  const eligible = getEligibleShopPool(context);
  const offers = shuffleWithRng(eligible, rng).slice(0, offerCount);

  return {
    offers,
    rerollCost,
    rerollCount,
  };
}

export type ShopActionError =
  | 'NOT_IN_SHOP'
  | 'ALREADY_OWNED'
  | 'SLOTS_FULL'
  | 'INSUFFICIENT_GOLD'
  | 'NOT_OWNED'
  | 'INVALID_JOKER';

export interface BuyJokerResult {
  ok: boolean;
  error?: ShopActionError;
  goldShortfall?: number;
  runState: RunState;
  shopState: ShopState;
}

/**
 * Purchases a Joker from the current shop into `runState.jokers` (max 5 slots).
 */
export function buyJoker(
  runState: RunState,
  shopState: ShopState,
  jokerId: JokerId,
): BuyJokerResult {
  if (!shopState.offers.includes(jokerId)) {
    return { ok: false, error: 'NOT_IN_SHOP', runState, shopState };
  }
  if (runState.jokers.includes(jokerId)) {
    return { ok: false, error: 'ALREADY_OWNED', runState, shopState };
  }
  if (runState.jokers.length >= MAX_JOKER_SLOTS) {
    return { ok: false, error: 'SLOTS_FULL', runState, shopState };
  }

  const def = JOKER_CATALOG[jokerId];
  if (runState.gold < def.price) {
    return {
      ok: false,
      error: 'INSUFFICIENT_GOLD',
      goldShortfall: def.price - runState.gold,
      runState,
      shopState,
    };
  }

  const nextShop: ShopState = {
    ...shopState,
    offers: shopState.offers.filter((id) => id !== jokerId),
  };
  const nextRun: RunState = {
    ...runState,
    gold: runState.gold - def.price,
    jokers: [...runState.jokers, jokerId],
    shop: nextShop,
  };

  return {
    ok: true,
    runState: nextRun,
    shopState: nextShop,
  };
}

export interface SellJokerResult {
  ok: boolean;
  error?: ShopActionError;
  goldGained: number;
  runState: RunState;
}

/**
 * Sells an owned Joker to free up a slot and refund its `sellValue`.
 */
export function sellJoker(runState: RunState, jokerId: string): SellJokerResult {
  if (!isJokerId(jokerId)) {
    return { ok: false, error: 'INVALID_JOKER', goldGained: 0, runState };
  }
  const idx = runState.jokers.indexOf(jokerId);
  if (idx === -1) {
    return { ok: false, error: 'NOT_OWNED', goldGained: 0, runState };
  }

  const def = JOKER_CATALOG[jokerId];
  const nextJokers = [
    ...runState.jokers.slice(0, idx),
    ...runState.jokers.slice(idx + 1),
  ];
  const nextRun: RunState = {
    ...runState,
    gold: runState.gold + def.sellValue,
    jokers: nextJokers,
  };

  return {
    ok: true,
    goldGained: def.sellValue,
    runState: nextRun,
  };
}

export interface RerollShopResult {
  ok: boolean;
  error?: ShopActionError;
  goldShortfall?: number;
  runState: RunState;
  shopState: ShopState;
}

/**
 * Rerolls shop offers (default $2), strictly re-applying the anti-dead-card filter.
 */
export function rerollShop(
  runState: RunState,
  shopState: ShopState,
  context: Omit<ShopFilterContext, 'ownedJokers'>,
  options: {
    offerCount?: number;
    rng?: () => number;
  } = {},
): RerollShopResult {
  const cost = shopState.rerollCost;
  if (runState.gold < cost) {
    return {
      ok: false,
      error: 'INSUFFICIENT_GOLD',
      goldShortfall: cost - runState.gold,
      runState,
      shopState,
    };
  }

  const nextShop = createShopState(
    {
      ...context,
      ownedJokers: runState.jokers,
    },
    {
      offerCount: options.offerCount ?? DEFAULT_SHOP_OFFER_COUNT,
      rerollCost: shopState.rerollCost,
      rerollCount: shopState.rerollCount + 1,
      rng: options.rng,
    },
  );

  const nextRun: RunState = {
    ...runState,
    gold: runState.gold - cost,
    shop: nextShop,
  };

  return {
    ok: true,
    runState: nextRun,
    shopState: nextShop,
  };
}
