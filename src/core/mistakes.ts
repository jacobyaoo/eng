import type {
  Card,
  MasteryLevel,
  MistakeDrillMode,
  QueueItem,
  Review,
  ReviewMode,
  StatsRange,
  Word,
} from '../types';
import { db, type WordDungeonDB } from '../db/database';
import { getLogicalDay } from './date';
import { getMasteryLevel } from './mastery';
import { isDayInRange, isScoredReview, resolveReviewLogicalDay } from './stats';

export const DEFAULT_MISTAKE_DRILL_LIMIT = 15;
export const LEECH_MIN_WRONG_COUNT = 3;
export const LEECH_MIN_LAPSES = 4;

export interface MistakeLeaderboardOptions {
  range?: StatsRange;
  tag?: string;
  limit?: number;
  onlyLeech?: boolean;
  excludeKnownSkipped?: boolean;
  now?: Date;
}

export interface MistakeEntry {
  wordId: string;
  headword: string;
  ipa: string;
  posList: string[];
  zh: string;
  tags: string[];
  mastery: MasteryLevel;
  example?: string;
  wrongCount: number;
  totalAttempts: number;
  wrongRate: number;
  lapses: number;
  lastWrongTs: number;
  wrongByMode: Record<ReviewMode, number>;
  isLeech: boolean;
}

export interface MistakeDrillOptions {
  limit?: number;
  range?: StatsRange;
  tag?: string;
  mode?: MistakeDrillMode;
  onlyLeech?: boolean;
  now?: Date;
}

export interface MistakeDrillQueueResult {
  logicalDay: string;
  mode: MistakeDrillMode;
  items: QueueItem[];
  entries: MistakeEntry[];
}

function hasPrecomputedCloze(word: Word): boolean {
  return Boolean(word.clozeSentence?.trim() && word.clozeAnswer?.trim());
}

/**
 * Selects the concrete review mode for a mistake drill item:
 * - Explicit mode: returns requested mode, falling back `'cloze'` -> `'dictation'` if cloze fields are missing.
 * - `'auto'` mode: picks the mode with the highest historical wrong count for that word
 *   (tie-breaker: cloze > dictation > mcq), safely falling back `'cloze'` -> `'dictation'` when cloze fields are missing.
 */
export function resolveMistakeDrillMode(
  entry: Pick<MistakeEntry, 'wrongByMode'>,
  word: Word,
  requestedMode: MistakeDrillMode = 'auto',
): ReviewMode {
  if (requestedMode !== 'auto') {
    if (requestedMode === 'cloze' && !hasPrecomputedCloze(word)) {
      return 'dictation';
    }
    return requestedMode;
  }

  const candidates: ReadonlyArray<ReviewMode> = ['cloze', 'dictation', 'mcq'];
  let bestMode: ReviewMode = 'mcq';
  let bestCount = -1;

  for (const mode of candidates) {
    const count = entry.wrongByMode[mode] ?? 0;
    if (count > bestCount) {
      bestCount = count;
      bestMode = mode;
    }
  }

  if (bestMode === 'cloze' && !hasPrecomputedCloze(word)) {
    return 'dictation';
  }
  return bestMode;
}

/**
 * Pure computation of the high-frequency mistake leaderboard:
 * - Aggregates Again (rating === 1) counts, wrong rate, Card lapses, lastWrongTs, and wrongByMode
 * - Flags `isLeech = wrongCount >= 3 || lapses >= 4`
 * - Deterministic sort: wrongCount DESC -> lapses DESC -> lastWrongTs DESC -> headword ASC
 * - Defaults to `excludeKnownSkipped = true`, `range = 'all'`
 */
export function computeMistakeLeaderboard(params: {
  words: ReadonlyArray<Word>;
  cards: ReadonlyArray<Card>;
  reviews: ReadonlyArray<Review>;
  options?: MistakeLeaderboardOptions;
}): MistakeEntry[] {
  const { words, cards, reviews, options = {} } = params;
  const {
    range = 'all',
    tag,
    limit,
    onlyLeech = false,
    excludeKnownSkipped = true,
    now = new Date(),
  } = options;

  const endLogicalDay = getLogicalDay(now);
  const normalizedTag = tag?.trim().toLowerCase() || null;

  const wordById = new Map(words.map((w) => [w.id, w]));
  const cardByWordId = new Map(cards.map((c) => [c.wordId, c]));

  const statsByWord = new Map<
    string,
    {
      wrongCount: number;
      totalAttempts: number;
      lastWrongTs: number;
      wrongByMode: Record<ReviewMode, number>;
    }
  >();

  for (const review of reviews) {
    if (!isScoredReview(review)) {
      continue;
    }
    const day = resolveReviewLogicalDay(review);
    if (!isDayInRange(day, range, endLogicalDay)) {
      continue;
    }

    let agg = statsByWord.get(review.wordId);
    if (!agg) {
      agg = {
        wrongCount: 0,
        totalAttempts: 0,
        lastWrongTs: 0,
        wrongByMode: { mcq: 0, dictation: 0, cloze: 0 },
      };
      statsByWord.set(review.wordId, agg);
    }

    agg.totalAttempts += 1;
    if (review.rating === 1) {
      agg.wrongCount += 1;
      if (review.ts > agg.lastWrongTs) {
        agg.lastWrongTs = review.ts;
      }
      if (review.mode in agg.wrongByMode) {
        agg.wrongByMode[review.mode] += 1;
      }
    }
  }

  const entries: MistakeEntry[] = [];

  for (const [wordId, agg] of statsByWord.entries()) {
    if (agg.wrongCount <= 0) {
      continue;
    }
    const word = wordById.get(wordId);
    if (!word) {
      continue;
    }

    if (
      normalizedTag &&
      !word.tags.some((t) => t.trim().toLowerCase() === normalizedTag)
    ) {
      continue;
    }

    const card = cardByWordId.get(wordId);
    if (excludeKnownSkipped && card?.knownSkipped === true) {
      continue;
    }

    const lapses = card?.fsrs.lapses ?? 0;
    const isLeech = agg.wrongCount >= LEECH_MIN_WRONG_COUNT || lapses >= LEECH_MIN_LAPSES;
    if (onlyLeech && !isLeech) {
      continue;
    }

    entries.push({
      wordId: word.id,
      headword: word.headword,
      ipa: word.ipa,
      posList: word.posList,
      zh: word.zh,
      tags: word.tags,
      mastery: getMasteryLevel(card),
      example: word.example,
      wrongCount: agg.wrongCount,
      totalAttempts: agg.totalAttempts,
      wrongRate: agg.totalAttempts === 0 ? 0 : agg.wrongCount / agg.totalAttempts,
      lapses,
      lastWrongTs: agg.lastWrongTs,
      wrongByMode: { ...agg.wrongByMode },
      isLeech,
    });
  }

  entries.sort((a, b) => {
    if (b.wrongCount !== a.wrongCount) return b.wrongCount - a.wrongCount;
    if (b.lapses !== a.lapses) return b.lapses - a.lapses;
    if (b.lastWrongTs !== a.lastWrongTs) return b.lastWrongTs - a.lastWrongTs;
    return a.headword.localeCompare(b.headword, 'en');
  });

  if (typeof limit === 'number') {
    if (limit <= 0) {
      return [];
    }
    return entries.slice(0, limit);
  }

  return entries;
}

/**
 * Pure builder for the one-click Mistake Drill queue:
 * - Takes Top N from `computeMistakeLeaderboard` (default 15)
 * - Gracefully returns an empty queue when there are no mistakes
 * - In `'auto'` mode, targets each word's highest-wrong review mode (with cloze -> dictation fallback)
 */
export function buildMistakeDrillQueueFromData(params: {
  words: ReadonlyArray<Word>;
  cards: ReadonlyArray<Card>;
  reviews: ReadonlyArray<Review>;
  options?: MistakeDrillOptions;
}): MistakeDrillQueueResult {
  const { words, cards, reviews, options = {} } = params;
  const {
    limit = DEFAULT_MISTAKE_DRILL_LIMIT,
    range = 'all',
    tag,
    mode = 'auto',
    onlyLeech = false,
    now = new Date(),
  } = options;

  const logicalDay = getLogicalDay(now);
  const wordById = new Map(words.map((w) => [w.id, w]));

  const entries = computeMistakeLeaderboard({
    words,
    cards,
    reviews,
    options: {
      range,
      tag,
      limit,
      onlyLeech,
      excludeKnownSkipped: true,
      now,
    },
  });

  const items: QueueItem[] = [];
  for (const entry of entries) {
    const word = wordById.get(entry.wordId);
    if (!word) {
      continue;
    }
    items.push({
      wordId: entry.wordId,
      kind: 'practice',
      mode: resolveMistakeDrillMode(entry, word, mode),
    });
  }

  return {
    logicalDay,
    mode,
    items,
    entries,
  };
}

/**
 * Queries Dexie and returns the high-frequency mistake leaderboard.
 */
export async function getMistakeLeaderboard(
  options: MistakeLeaderboardOptions = {},
  database: WordDungeonDB = db,
): Promise<MistakeEntry[]> {
  const [words, cards, reviews] = await Promise.all([
    database.words.toArray(),
    database.cards.toArray(),
    database.reviews.toArray(),
  ]);

  return computeMistakeLeaderboard({ words, cards, reviews, options });
}

/**
 * Queries Dexie and builds the one-click mistake drill queue.
 */
export async function buildMistakeDrillQueue(
  options: MistakeDrillOptions = {},
  database: WordDungeonDB = db,
): Promise<MistakeDrillQueueResult> {
  const [words, cards, reviews] = await Promise.all([
    database.words.toArray(),
    database.cards.toArray(),
    database.reviews.toArray(),
  ]);

  return buildMistakeDrillQueueFromData({ words, cards, reviews, options });
}
