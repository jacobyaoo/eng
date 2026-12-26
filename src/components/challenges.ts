import {
  buildSprintWeakestQueue,
  createInitialRunState,
  createUltimateBossRunState,
  ULTIMATE_BOSS_MAX_WORDS,
} from '../core/game';
import type { RunState, TodayQueueResult, Word, Card, QueueItem } from '../types';

export type Rewards = { xp: number; mastered: string[]; shiny: string[] };
export function rewards(run: RunState): Rewards {
  return (run as RunState & { rewards?: Rewards }).rewards ?? { xp: 0, mastered: [], shiny: [] };
}
export function challenge(queue: TodayQueueResult, words: Word[], cards: Card[], boss: boolean) {
  const weakest = buildSprintWeakestQueue({
    words,
    cards,
    limit: boss ? ULTIMATE_BOSS_MAX_WORDS : 8,
  });
  if (!weakest.length) return;
  const due = new Set(queue.dueQueue.map((item) => item.wordId));
  const practice = (item: QueueItem): QueueItem => ({ ...item, kind: 'practice' });
  const run = boss
    ? createUltimateBossRunState({ words, cards, maxWords: weakest.length })
    : createInitialRunState({ ...queue, batchQueue: weakest.map(practice) });
  run.activeTagFilter = queue.activeTagFilter;
  if (boss) {
    run.batchQueue = run.batchQueue.map((item) => (due.has(item.wordId) ? item : practice(item)));
    run.blinds![0].items = run.batchQueue;
  } else run.blinds![0].label = 'Weakest ' + weakest.length;
  return run;
}
