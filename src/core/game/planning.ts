import type { BlindPlan, RunState, TodayQueueResult } from '../../types';
import { splitQueueIntoBlinds } from './blinds';

export const ACTIVE_RUN_ID = 'active';

/** Preview and play use the same set of blinds, including special events. */
export function planBlinds(queue: TodayQueueResult): BlindPlan[] {
  return queue.ultimateBoss ? [queue.ultimateBoss] : splitQueueIntoBlinds(queue.batchQueue);
}

export function createRunFromBlinds(
  logicalDay: string,
  blinds: BlindPlan[],
  options: { seed?: string; ante?: number; activeTagFilter?: string[] } = {},
): RunState {
  const first = blinds[0];
  const batchQueue = first ? [...first.items] : [];
  return {
    id: ACTIVE_RUN_ID,
    seed: options.seed ?? `${logicalDay}-${Math.random().toString(36).slice(2, 8)}`,
    logicalDay,
    ante: options.ante ?? 1,
    blindIndex: 0,
    blindType: first?.blindType ?? 'quick',
    targetScore: first?.targetScore ?? 0,
    currentScore: 0,
    handsRemaining: batchQueue.length,
    gold: 0,
    jokers: [],
    batchQueue,
    delayedNewQueue: [],
    marked: [],
    combo: 0,
    bestCombo: 0,
    activeTagFilter: options.activeTagFilter,
    phase: batchQueue.length ? 'playing' : 'completed',
    blinds,
    safetyNetUsedInBlind: false,
    overtimeActive: false,
    blindCleared: !batchQueue.length,
    shop: null,
    totalScore: 0,
    wordsAnswered: 0,
    ...(first?.isUltimateBoss && { isUltimateBoss: true, bossTwist: first.bossTwist }),
  };
}
