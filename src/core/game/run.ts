import type {
  BlindPlan,
  Card,
  CardEnhancement,
  QueueItem,
  QueueOptions,
  ReviewMode,
  RecordAnswerResult,
  RunReport,
  RunState,
  ScoreBreakdown,
  TodayQueueResult,
} from '../../types';
import { db, ensureProfile, type WordDungeonDB } from '../../db/database';
import { addLogicalDays, getLogicalDay, isRunStateStale } from '../date';
import { createLearningEngine } from '../engine';
import { getAllowedModes, getMasteryLevel } from '../mastery';
import { enqueueDelayedNewWord, popNextQueueItem } from '../scheduler';
import { ACTIVE_RUN_ID, createRunFromBlinds, planBlinds } from './planning';
import { evaluateHandScore } from './scoring';
import { createShopState, type ShopFilterContext } from './shop';

export { ACTIVE_RUN_ID, planBlinds };

export interface SettledRunSummary {
  logicalDay: string;
  ante: number;
  blindIndex: number;
  blindType: RunState['blindType'];
  currentScore: number;
  totalScore: number;
  gold: number;
  bestCombo: number;
  wordsAnswered: number;
  jokers: string[];
}

export interface ResumeOrRefreshResult {
  resumed: boolean;
  settledPreviousRun: SettledRunSummary | null;
  runState: RunState;
}

/**
 * Derives all ReviewModes ('mcq' | 'dictation' | 'cloze') currently unlocked
 * across the user's card collection based on mastery levels.
 */
export function deriveUnlockedReviewModes(
  cards: ReadonlyArray<Pick<Card, 'fsrs' | 'knownSkipped'>>,
): Set<ReviewMode> {
  const modes = new Set<ReviewMode>(['mcq']);
  for (const card of cards) {
    const level = getMasteryLevel(card);
    for (const m of getAllowedModes(level)) {
      if (m !== 'preview') {
        modes.add(m);
      }
    }
  }
  return modes;
}

/**
 * Collects all remaining QueueItems in the current Run (remaining items in the current blind
 * plus all items in upcoming blinds). Used by the shop anti-dead-card filter.
 */
export function getRemainingRunQueue(runState: RunState): QueueItem[] {
  const remaining: QueueItem[] = [
    ...runState.batchQueue,
    ...runState.delayedNewQueue.map<QueueItem>((d) => ({
      wordId: d.wordId,
      kind: 'new_delayed',
      mode: 'mcq',
    })),
  ];

  const blinds = runState.blinds ?? [];
  for (let i = runState.blindIndex + 1; i < blinds.length; i += 1) {
    remaining.push(...blinds[i].items);
  }
  return remaining;
}

function getCurrentBlindPlan(runState: RunState): BlindPlan | null {
  const blinds = runState.blinds ?? [];
  return blinds[runState.blindIndex] ?? null;
}

/**
 * Creates a fresh RunState from TodayQueueResult, dynamically splitting the queue into blinds.
 */
export function createInitialRunState(
  queueResult: TodayQueueResult,
  options: { seed?: string; ante?: number } = {},
): RunState {
  return createRunFromBlinds(queueResult.logicalDay, planBlinds(queueResult), {
    ...options,
    activeTagFilter: queueResult.activeTagFilter,
  });
}

export interface ApplyHandInput {
  runState: RunState;
  item: QueueItem;
  correct: boolean;
  usedHint?: boolean;
  intervalDays?: number;
  card?: Pick<Card, 'fsrs' | 'knownSkipped' | 'shiny' | 'rarity'> | null;
  enhancement?: CardEnhancement;
  /** Optional unlocked modes for generating shop offers if this hand finishes the blind. */
  unlockedModes?: ReadonlySet<ReviewMode> | ReadonlyArray<ReviewMode>;
  rng?: () => number;
  result?: Pick<RecordAnswerResult, 'xpEarned' | 'masteryAfter' | 'masteryBefore' | 'becameShiny'>;
}

export interface ApplyHandResult {
  runState: RunState;
  scoreBreakdown: ScoreBreakdown;
  blindJustCleared: boolean;
  blindFinished: boolean;
  goldEarned: number;
}

/**
 * Pops the next QueueItem from a RunState using the anti-deadlock queue stepper.
 */
export function popNextRunItem(runState: RunState): {
  item: QueueItem | null;
  runState: RunState;
} {
  const popped = popNextQueueItem(runState.batchQueue, runState.delayedNewQueue);
  return {
    item: popped.item,
    runState: {
      ...runState,
      batchQueue: popped.batchQueue,
      delayedNewQueue: popped.delayedNewQueue,
      handsRemaining: popped.batchQueue.length + popped.delayedNewQueue.length,
    },
  };
}

function updateReport({ runState, item, result, correct, usedHint }: ApplyHandInput): RunReport | undefined {
  // Never inflate accuracy or XP by replaying the overtime wave.
  if (runState.phase === 'overtime') return runState.report;
  const report: RunReport = runState.report ?? {
    answered: 0, correct: 0, hinted: 0, xp: 0, misses: [], newCrowns: 0, newShinies: 0,
  };
  return {
    answered: report.answered + 1,
    correct: report.correct + Number(correct),
    hinted: report.hinted + Number(!!usedHint),
    xp: report.xp + (result?.xpEarned ?? 0),
    misses: correct ? report.misses : [...report.misses, item],
    newCrowns: report.newCrowns + Number(result?.masteryAfter === 'Crown' && result.masteryBefore !== 'Crown'),
    newShinies: report.newShinies + Number(!!result?.becameShiny),
  };
}

/**
 * Applies a single hand's outcome to `RunState`:
 * - Preview items enqueue into `delayedNewQueue` (unscored, combo untouched)
 * - Correct answers increment combo, score Chips × Mult left-to-right, and add to `currentScore`
 * - Wrong answers NEVER deduct `currentScore`; record `wordId` in `marked`; preserve combo if Safety Net triggers
 * - When blind queue empties:
 *   - If `currentScore >= targetScore`: awards full gold and moves to `'shop'` (or `'completed'` on last blind)
 *   - If `currentScore < targetScore`: moves to `'unmet'` so the player can choose Overtime Wave or Soft Clear
 */
export function applyHandToRunState(input: ApplyHandInput): ApplyHandResult {
  const {
    runState,
    item,
    correct,
    usedHint = false,
    intervalDays = 0,
    card,
    enhancement,
    unlockedModes = ['mcq', 'dictation', 'cloze'],
    rng = Math.random,
  } = input;

  if (item.mode === 'preview') {
    const nextDelayed = enqueueDelayedNewWord(
      runState.delayedNewQueue,
      item.wordId,
      runState.batchQueue.length,
    );
    const nextRun: RunState = {
      ...runState,
      delayedNewQueue: nextDelayed,
      handsRemaining: runState.batchQueue.length + nextDelayed.length,
    };
    const previewScore = evaluateHandScore({
      mode: 'preview',
      correct: true,
      combo: runState.combo,
      jokers: runState.jokers,
    });
    return {
      runState: nextRun,
      scoreBreakdown: previewScore,
      blindJustCleared: false,
      blindFinished: false,
      goldEarned: 0,
    };
  }

  const nextComboCandidate = correct ? runState.combo + 1 : runState.combo;
  const breakdown = evaluateHandScore({
    mode: item.mode,
    correct,
    combo: nextComboCandidate,
    intervalDays,
    card,
    enhancement,
    jokers: runState.jokers,
    safetyNetUsedInBlind: runState.safetyNetUsedInBlind ?? false,
    bossTwist: runState.bossTwist ?? 'none',
    usedHint,
  });

  const nextCombo = correct
    ? nextComboCandidate
    : breakdown.safetyNetTriggered
      ? runState.combo
      : 0;
  const nextBestCombo = Math.max(runState.bestCombo, nextCombo);
  const nextSafetyNetUsed =
    (runState.safetyNetUsedInBlind ?? false) || breakdown.safetyNetTriggered;

  // Never deduct score on wrong answer
  const nextCurrentScore = runState.currentScore + breakdown.totalScore;
  const nextTotalScore = (runState.totalScore ?? 0) + breakdown.totalScore;
  const nextWordsAnswered = (runState.wordsAnswered ?? 0) + 1;

  const nextMarked =
    !correct && !runState.marked.includes(item.wordId)
      ? [...runState.marked, item.wordId]
      : runState.marked;

  const wasCleared = runState.blindCleared ?? runState.currentScore >= runState.targetScore;
  const isNowCleared = nextCurrentScore >= runState.targetScore;
  const blindJustCleared = !wasCleared && isNowCleared;

  const remainingInBlind = runState.batchQueue.length + runState.delayedNewQueue.length;
  const blindFinished = remainingInBlind === 0;

  let nextPhase = runState.phase ?? 'playing';
  let nextGold = runState.gold;
  let goldEarned = 0;
  let nextShop = runState.shop ?? null;

  if (blindFinished && runState.practiceMode) {
    // A practice round always ends after its last card, regardless of score.
    nextPhase = 'completed';
    nextShop = null;
  } else if (blindFinished) {
    const plan = getCurrentBlindPlan(runState);
    const blinds = runState.blinds ?? [];
    const hasNextBlind = runState.blindIndex + 1 < blinds.length;

    if (isNowCleared) {
      goldEarned = plan ? plan.baseRewardGold : 4;
      nextGold += goldEarned;
      if (hasNextBlind) {
        nextPhase = 'shop';
        const shopCtx: ShopFilterContext = {
          unlockedModes,
          remainingRunQueue: getRemainingRunQueue({
            ...runState,
            batchQueue: [],
            delayedNewQueue: [],
          }),
          ownedJokers: runState.jokers,
        };
        nextShop = createShopState(shopCtx, { rng });
      } else {
        nextPhase = 'completed';
        nextShop = null;
      }
    } else {
      // Unmet target score: offer Overtime Wave or Soft Clear (no penalty, no forced grind)
      nextPhase = 'unmet';
    }
  }

  const nextRun: RunState = {
    ...runState,
    currentScore: nextCurrentScore,
    totalScore: nextTotalScore,
    wordsAnswered: nextWordsAnswered,
    report: updateReport(input),
    handsRemaining: remainingInBlind,
    combo: nextCombo,
    bestCombo: nextBestCombo,
    marked: nextMarked,
    gold: nextGold,
    safetyNetUsedInBlind: nextSafetyNetUsed,
    blindCleared: isNowCleared,
    phase: nextPhase,
    shop: nextShop,
  };

  return {
    runState: nextRun,
    scoreBreakdown: breakdown,
    blindJustCleared,
    blindFinished,
    goldEarned,
  };
}

/**
 * Enters an Overtime Wave when a blind ends below `targetScore`:
 * - Replays the blind's `marked` wrong words (preserving their original mode from the blind plan, defaulting to 'mcq')
 * - If `marked` is empty (e.g. all correct but low combo), replays the blind's items so the player can top up score
 * - Preserves `currentScore` (never resets or deducts score)
 */
export function enterOvertimeWave(runState: RunState): RunState {
  const plan = getCurrentBlindPlan(runState);
  const modeByWordId = new Map<string, QueueItem['mode']>();
  if (plan) {
    for (const item of plan.items) {
      modeByWordId.set(item.wordId, item.mode === 'preview' ? 'mcq' : item.mode);
    }
  }

  let overtimeItems: QueueItem[];
  if (runState.marked.length > 0) {
    overtimeItems = runState.marked.map((wordId) => ({
      wordId,
      kind: 'practice',
      mode: modeByWordId.get(wordId) ?? 'mcq',
    }));
  } else if (plan && plan.items.length > 0) {
    overtimeItems = plan.items.map((item) => ({
      wordId: item.wordId,
      kind: 'practice',
      mode: item.mode === 'preview' ? 'mcq' : item.mode,
    }));
  } else {
    overtimeItems = [];
  }

  return {
    ...runState,
    phase: overtimeItems.length > 0 ? 'overtime' : 'unmet',
    overtimeActive: true,
    batchQueue: overtimeItems,
    delayedNewQueue: [],
    handsRemaining: overtimeItems.length,
  };
}

/**
 * Soft-clears an unmet blind without forcing Overtime:
 * - Awards reduced `softClearGold`
 * - Never deducts score or XP
 * - Transitions directly to `'shop'` (if more blinds remain) or `'completed'` (if final blind)
 */
export function softClearBlind(
  runState: RunState,
  options: {
    unlockedModes?: ReadonlySet<ReviewMode> | ReadonlyArray<ReviewMode>;
    rng?: () => number;
  } = {},
): { runState: RunState; goldEarned: number } {
  const plan = getCurrentBlindPlan(runState);
  const goldEarned = plan ? plan.softClearGold : 2;
  const blinds = runState.blinds ?? [];
  const hasNextBlind = runState.blindIndex + 1 < blinds.length;

  let nextShop = null;
  if (hasNextBlind) {
    const shopCtx: ShopFilterContext = {
      unlockedModes: options.unlockedModes ?? ['mcq', 'dictation', 'cloze'],
      remainingRunQueue: getRemainingRunQueue({
        ...runState,
        batchQueue: [],
        delayedNewQueue: [],
      }),
      ownedJokers: runState.jokers,
    };
    nextShop = createShopState(shopCtx, { rng: options.rng });
  }

  const nextRun: RunState = {
    ...runState,
    gold: runState.gold + goldEarned,
    blindCleared: runState.currentScore >= runState.targetScore,
    overtimeActive: false,
    batchQueue: [],
    delayedNewQueue: [],
    handsRemaining: 0,
    phase: hasNextBlind ? 'shop' : 'completed',
    shop: nextShop,
  };

  return { runState: nextRun, goldEarned };
}

/**
 * Advances from the Shop into the next Blind of the current Run.
 */
export function advanceToNextBlind(runState: RunState): RunState {
  const blinds = runState.blinds ?? [];
  const nextIndex = runState.blindIndex + 1;
  const nextBlind = blinds[nextIndex];

  if (!nextBlind) {
    return {
      ...runState,
      phase: 'completed',
      shop: null,
      batchQueue: [],
      delayedNewQueue: [],
      handsRemaining: 0,
    };
  }

  return {
    ...runState,
    blindIndex: nextIndex,
    blindType: nextBlind.blindType,
    targetScore: nextBlind.targetScore,
    currentScore: 0,
    handsRemaining: nextBlind.items.length,
    batchQueue: [...nextBlind.items],
    delayedNewQueue: [],
    marked: [],
    safetyNetUsedInBlind: false,
    overtimeActive: false,
    blindCleared: false,
    shop: null,
    phase: 'playing',
  };
}

/**
 * Summarizes a previous RunState before settling/discarding it on logical day rollover.
 */
export function summarizeRunForSettlement(runState: RunState): SettledRunSummary {
  return {
    logicalDay: runState.logicalDay,
    ante: runState.ante,
    blindIndex: runState.blindIndex,
    blindType: runState.blindType,
    currentScore: runState.currentScore,
    totalScore: runState.totalScore ?? runState.currentScore,
    gold: runState.gold,
    bestCombo: runState.bestCombo,
    wordsAnswered: runState.wordsAnswered ?? 0,
    jokers: [...runState.jokers],
  };
}

export interface RunManager {
  saveRunState(runState: RunState): Promise<RunState>;
  loadRunState(): Promise<RunState | null>;
  clearRunState(): Promise<void>;
  startDailyRun(options?: QueueOptions & { seed?: string }): Promise<RunState>;
  resumeOrRefreshRun(options?: QueueOptions & { seed?: string }): Promise<ResumeOrRefreshResult>;
}

/**
 * Creates a Dexie-backed RunManager with cross-day (04:00 HKT) protection and mid-run recovery.
 */
export function createRunManager(database: WordDungeonDB = db): RunManager {
  const engine = createLearningEngine(database);

  async function saveRunState(runState: RunState): Promise<RunState> {
    if (runState.practiceMode) throw new Error('Practice cannot replace a daily run.');
    const withId: RunState = { ...runState, id: ACTIVE_RUN_ID };
    if (runState.isUltimateBoss && runState.phase === 'completed' &&
        runState.blindCleared && runState.wordsAnswered && runState.blinds?.length) {
      // Award the badge in the same write as the final hand, even if the user
      // closes the tab before viewing the result screen.
      await database.transaction('rw', database.runState, database.profile, async () => {
        const profile = await ensureProfile(database);
        if (addLogicalDays(profile.examDate, -1) === runState.logicalDay) {
          await database.profile.update(profile.id, { bossClearedDay: runState.logicalDay });
        }
        await database.runState.put(withId);
      });
    } else {
      await database.runState.put(withId);
    }
    return withId;
  }

  async function loadRunState(): Promise<RunState | null> {
    const found = await database.runState.get(ACTIVE_RUN_ID);
    return found ?? null;
  }

  async function clearRunState(): Promise<void> {
    await database.runState.delete(ACTIVE_RUN_ID);
  }

  async function startDailyRun(
    options: QueueOptions & { seed?: string } = {},
  ): Promise<RunState> {
    const queue = await engine.getTodayQueue(options);
    const runState = createInitialRunState(queue, { seed: options.seed });
    return saveRunState(runState);
  }

  async function resumeOrRefreshRun(
    options: QueueOptions & { seed?: string } = {},
  ): Promise<ResumeOrRefreshResult> {
    const now = options.now ?? new Date();
    const existing = await loadRunState();

    if (existing && !isRunStateStale(existing, now)) {
      return {
        resumed: true,
        settledPreviousRun: null,
        runState: existing,
      };
    }

    const settledPreviousRun = existing ? summarizeRunForSettlement(existing) : null;
    // Crossed 04:00 HKT (or no existing run): settle old run and generate today's fresh run
    const freshQueue = await engine.getTodayQueue({ ...options, now });
    const freshRun = createInitialRunState(freshQueue, {
      seed: options.seed ?? `${getLogicalDay(now)}-fresh`,
    });
    const saved = await saveRunState(freshRun);

    return {
      resumed: false,
      settledPreviousRun,
      runState: saved,
    };
  }

  return {
    saveRunState,
    loadRunState,
    clearRunState,
    startDailyRun,
    resumeOrRefreshRun,
  };
}

const defaultRunManager = createRunManager(db);

export const saveRunState = defaultRunManager.saveRunState;
export const loadRunState = defaultRunManager.loadRunState;
export const clearRunState = defaultRunManager.clearRunState;
export const startDailyRun = defaultRunManager.startDailyRun;
export const resumeOrRefreshRun = defaultRunManager.resumeOrRefreshRun;
