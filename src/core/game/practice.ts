import { hasCloze } from '../questions';
import { getLogicalDay } from '../date';
import { createInitialCard, pickDefaultModeForCard, compareCardWeakness } from '../scheduler';
import { isCardUnlearned } from '../countdown';
import type { Card, PracticeMode, QueueItem, RunState, Word } from '../../types';
import { calcTargetScore } from './blinds';
import { createRunFromBlinds } from './planning';
import { buildUltimateBossBlind, ULTIMATE_BOSS_MAX_WORDS } from './milestones';

export interface PracticeOptions {
  words: readonly Word[];
  cards: ReadonlyMap<string, Card>;
  mode: PracticeMode;
  limit: number;
  shuffle?: boolean;
  now?: Date;
  rng?: () => number;
}

export function canPractise(word: Word, card: Card | undefined, mode: PracticeMode) {
  if (card?.knownSkipped) return false;
  if (mode === 'cloze') return hasCloze(word);
  return true;
}

/** Create a disposable, one-round run. Never touch the daily state, even when retrying misses. */
export function practiceFromItems(
  source: readonly QueueItem[],
  mode: PracticeMode | 'retry' = 'retry',
  now = new Date(),
): RunState {
  const items = source.map(
    (card): QueueItem => ({
      wordId: card.wordId,
      mode: card.mode === 'preview' ? 'mcq' : card.mode,
      kind: 'practice',
    }),
  );
  const plan = {
    blindIndex: 0,
    blindType: 'quick' as const,
    label: mode === 'retry' ? 'Retry misses' : 'Practice',
    targetScore: calcTargetScore(items, 'quick'),
    items,
    baseRewardGold: 0,
    softClearGold: 0,
  };
  return {
    ...createRunFromBlinds(getLogicalDay(now), items.length ? [plan] : []),
    practiceMode: mode,
  };
}

export function createPracticeRun(options: PracticeOptions): RunState {
  const { words, cards, mode, limit, now = new Date(), rng = Math.random } = options;
  const pool = words.filter((word) => canPractise(word, cards.get(word.id), mode));
  const count = Math.max(0, Math.min(pool.length, Math.floor(limit)));

  if (mode === 'boss') {
    const plan = buildUltimateBossBlind({
      words: pool,
      cards: [...cards.values()],
      maxWords: Math.min(count, ULTIMATE_BOSS_MAX_WORDS),
      now,
    });
    const round = {
      ...plan,
      label: 'Boss trial',
      items: plan.items.map((item): QueueItem => ({ ...item, kind: 'practice' })),
      baseRewardGold: 0,
      softClearGold: 0,
    };
    return {
      ...createRunFromBlinds(getLogicalDay(now), round.items.length ? [round] : []),
      practiceMode: 'boss',
    };
  }

  const pairs = pool.map((word) => ({
    word,
    card: cards.get(word.id) ?? createInitialCard(word.id, now),
  }));
  if (options.shuffle) {
    for (let i = pairs.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pairs[i], pairs[j]] = [pairs[j], pairs[i]];
    }
  } else {
    // Reinforce learned cards before offering unseen ones. Keep unseen cards in deck order.
    pairs.sort((a, b) => {
      const aNew = isCardUnlearned(a.card);
      const bNew = isCardUnlearned(b.card);
      return aNew === bNew
        ? aNew
          ? a.word.freqRank - b.word.freqRank
          : compareCardWeakness(a.card, b.card)
        : aNew
          ? 1
          : -1;
    });
  }
  const items = pairs.slice(0, count).map(
    ({ word, card }): QueueItem => ({
      wordId: word.id,
      kind: 'practice',
      mode: mode === 'mixed' ? pickDefaultModeForCard(card, word) : mode,
    }),
  );
  return practiceFromItems(items, mode, now);
}
