import type { BlindPlan, BlindType, QueueItem } from '../../types';

export const QUICK_BLIND_THRESHOLD = 9;

const BASE_MODE_WEIGHT: Record<QueueItem['mode'], number> = {
  preview: 10, // New preview yields a delayed MCQ (10 base chips)
  mcq: 10,
  dictation: 25,
  cloze: 40,
};

const BLIND_DIFFICULTY_FACTOR: Record<BlindType, number> = {
  quick: 1.3,
  small: 1.2,
  big: 1.5,
  boss: 1.8,
};

const BLIND_MIN_TARGET: Record<BlindType, number> = {
  quick: 20,
  small: 30,
  big: 50,
  boss: 70,
};

const BLIND_REWARD_GOLD: Record<BlindType, { full: number; soft: number }> = {
  quick: { full: 5, soft: 2 },
  small: { full: 4, soft: 2 },
  big: { full: 6, soft: 3 },
  boss: { full: 8, soft: 4 },
};

const BLIND_LABELS: Record<BlindType, string> = {
  quick: 'Quick Blind',
  small: 'Small Blind',
  big: 'Big Blind',
  boss: 'Boss Blind',
};

/**
 * Computes a fair, mode- and count-matched target score for a blind.
 * Scales linearly with the sum of expected base chips for the items in the blind
 * and the blind tier multiplier, rounded to the nearest 10.
 */
export function calcTargetScore(items: ReadonlyArray<QueueItem>, blindType: BlindType): number {
  if (items.length === 0) {
    return 0;
  }
  let baseSum = 0;
  for (const item of items) {
    baseSum += BASE_MODE_WEIGHT[item.mode] ?? 10;
  }
  const raw = baseSum * BLIND_DIFFICULTY_FACTOR[blindType];
  const rounded = Math.round(raw / 10) * 10;
  // Never set a target above what a 100%-correct no-Joker pass can score on 1–2 item blinds
  const achievableFloor = Math.min(BLIND_MIN_TARGET[blindType], baseSum);
  return Math.max(achievableFloor, Math.min(rounded, items.length < 3 ? baseSum : rounded));
}

/**
 * Dynamically splits today's queue into blinds:
 * - If total items === 0: returns []
 * - If total items < 9: merges into a single Quick Blind (`blindType: 'quick'`)
 * - If total items >= 9: splits into 30% Small Blind, 35% Big Blind, 35% Boss Blind
 *   preserving exact item order and total count.
 */
export function splitQueueIntoBlinds(queue: ReadonlyArray<QueueItem>): BlindPlan[] {
  const total = queue.length;
  if (total === 0) {
    return [];
  }

  if (total < QUICK_BLIND_THRESHOLD) {
    const items = [...queue];
    return [
      {
        blindIndex: 0,
        blindType: 'quick',
        label: BLIND_LABELS.quick,
        items,
        targetScore: calcTargetScore(items, 'quick'),
        baseRewardGold: BLIND_REWARD_GOLD.quick.full,
        softClearGold: BLIND_REWARD_GOLD.quick.soft,
      },
    ];
  }

  const smallCount = Math.max(1, Math.round(total * 0.3));
  const bigCount = Math.max(1, Math.round(total * 0.35));
  const bossCount = Math.max(1, total - smallCount - bigCount);

  // Adjust if rounding pushed small + big >= total
  const adjustedSmall = smallCount;
  const adjustedBig = Math.min(bigCount, total - adjustedSmall - 1);
  const adjustedBoss = total - adjustedSmall - adjustedBig;

  const smallItems = queue.slice(0, adjustedSmall);
  const bigItems = queue.slice(adjustedSmall, adjustedSmall + adjustedBig);
  const bossItems = queue.slice(adjustedSmall + adjustedBig, adjustedSmall + adjustedBig + adjustedBoss);

  const specs: Array<{ type: BlindType; items: QueueItem[] }> = [
    { type: 'small', items: smallItems },
    { type: 'big', items: bigItems },
    { type: 'boss', items: bossItems },
  ];

  // bossCount sanity: always non-empty since total >= 9
  void bossCount;

  return specs.map((spec, idx) => ({
    blindIndex: idx,
    blindType: spec.type,
    label: BLIND_LABELS[spec.type],
    items: spec.items,
    targetScore: calcTargetScore(spec.items, spec.type),
    baseRewardGold: BLIND_REWARD_GOLD[spec.type].full,
    softClearGold: BLIND_REWARD_GOLD[spec.type].soft,
  }));
}
