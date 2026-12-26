import { rewards } from './challenges';
import { db } from '../db/database';
import {
  recordAnswer,
  recordAchievementProgress,
  markAsKnown,
  isRunStateStale,
} from '../core/engine';
import {
  rollShinyUpgrade,
  createShopState,
  applyHandToRunState,
  deriveUnlockedReviewModes,
  loadRunState,
  popNextRunItem,
  saveRunState,
  getRemainingRunQueue,
} from '../core/game';
import type { RunState, QueueItem, AnswerOutcome } from '../types';

// Hold the unpopped queue until both the review and the hand are committed.
// A paused tab must not overwrite a newer hand or shop purchase.
export function transition<T>(before: RunState, change: () => Promise<T>) {
  return db.transaction(
    'rw',
    [db.words, db.cards, db.reviews, db.profile, db.runState],
    async () => {
      const saved = await loadRunState();
      if (isRunStateStale(before) || JSON.stringify(saved) !== JSON.stringify(before))
        throw Error('Run changed');
      return change();
    },
  );
}
export function playHand(before: RunState, outcome: AnswerOutcome, known: boolean) {
  return transition(before, async () => {
    const { item, runState } = popNextRunItem(before);
    if (!item || item.wordId !== outcome.wordId) throw Error('Unexpected card');
    if (known) {
      await markAsKnown(item.wordId);
      // A skipped preview has no delayed hand to close an empty blind.
      let state = runState;
      if (!state.handsRemaining) {
        const plan = state.blinds?.[state.blindIndex];
        if (plan && state.blindCleared) {
          // A previous review already hit the target. Finish without scoring the skipped card.
          const hasNext = !!state.blinds?.[state.blindIndex + 1];
          const shop = hasNext
            ? createShopState({
                unlockedModes: deriveUnlockedReviewModes(await db.cards.toArray()),
                remainingRunQueue: getRemainingRunQueue(state),
                ownedJokers: state.jokers,
              })
            : null;
          state = {
            ...state,
            gold: state.gold + plan.baseRewardGold,
            phase: hasNext ? 'shop' : 'completed',
            shop,
          };
        } else state = { ...state, phase: 'unmet' };
      }
      const next = await saveRunState(state);
      return { next };
    }
    const card = await db.cards.get(item.wordId);
    const result = item.mode === 'preview' ? undefined : await recordAnswer(outcome);
    const tally = rewards(before);
    let becameShiny = false;
    if (result?.fsrsRecorded) {
      const upgrade = rollShinyUpgrade({
        card: result.card,
        correct: outcome.correct,
        intervalDays: card?.fsrs.scheduled_days ?? 0,
      });
      becameShiny = upgrade.becameShiny;
      if (becameShiny) {
        result.card = upgrade.card;
        await db.cards.put(result.card);
        const progress = await recordAchievementProgress();
        result.profile = progress.profile;
        if (progress.newlyUnlocked.length > 0) {
          result.newlyUnlockedAchievements = [
            ...(result.newlyUnlockedAchievements ?? []),
            ...progress.newlyUnlocked,
          ];
        }
      }
    }
    const final = runState.handsRemaining === 0 && result;
    const hand = applyHandToRunState({
      runState,
      item: { ...item, mode: outcome.mode },
      correct: outcome.correct,
      usedHint: outcome.usedHint,
      card,
      intervalDays: card?.fsrs.scheduled_days ?? 0,
      unlockedModes: final ? deriveUnlockedReviewModes(await db.cards.toArray()) : undefined,
    });
    const earned = {
      xp: tally.xp + (result?.xpEarned ?? 0),
      mastered:
        result?.masteryAfter === 'Crown' && result.masteryBefore !== 'Crown'
          ? [...tally.mastered, item.wordId]
          : tally.mastered,
      shiny: becameShiny ? [...tally.shiny, item.wordId] : tally.shiny,
    };
    const updated = { ...hand.runState, rewards: earned };
    const next = await saveRunState(updated);
    hand.runState = next;
    return {
      next,
      feedback: result ? { result, hand, becameShiny, correct: outcome.correct } : undefined,
    };
  });
}
export type Feedback = NonNullable<Awaited<ReturnType<typeof playHand>>['feedback']>;
export function cardProgress(run: RunState, skipped: Set<string>) {
  const count = (items: QueueItem[]) =>
    items.reduce(
      (n, item) => n + (item.mode === 'preview' && !skipped.has(item.wordId) ? 2 : 1),
      0,
    );
  const total = count(run.blinds?.flatMap((b) => b.items) ?? []);
  if (run.phase === 'overtime') {
    const size =
      run.marked.length ||
      run.blinds?.[run.blindIndex].items.filter((i) => !skipped.has(i.wordId)).length ||
      1;
    return { total: size, index: size - run.handsRemaining + 1 };
  }
  return { total, index: total - count(getRemainingRunQueue(run)) + 1 };
}
