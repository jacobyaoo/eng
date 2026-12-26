import type {
  Card,
  CardEnhancement,
  CardRarity,
  JokerDefinition,
  MasteryLevel,
  Profile,
  Review,
  RunState,
  Word,
} from '../types';
import { db, ensureProfile, type WordDungeonDB } from '../db/database';
import {
  computeAchievementSnapshot,
  evaluateAchievementProgress,
  getEquippedTitle,
  type AchievementProgressItem,
  type EquippedTitleInfo,
} from './achievements';
import { ALL_JOKER_IDS, JOKER_CATALOG } from './game/jokers';
import { resolveCardEnhancement } from './game/scoring';
import { getMasteryLevel } from './mastery';

export interface JokerCollectionEntry {
  definition: JokerDefinition;
  seen: boolean;
  owned: boolean;
}

export interface WordCardCollectionEntry {
  wordId: string;
  headword: string;
  ipa: string;
  posList: string[];
  zh: string;
  tags: string[];
  mastery: MasteryLevel;
  enhancement: CardEnhancement;
  isCrown: boolean;
  isShiny: boolean;
  knownSkipped: boolean;
  rarity: CardRarity;
  stability: number;
}

export interface CollectionSummary {
  achievements: {
    items: AchievementProgressItem[];
    unlockedCount: number;
    totalCount: number;
    completionRate: number;
    equippedTitle: EquippedTitleInfo | null;
  };
  jokers: {
    items: JokerCollectionEntry[];
    seenCount: number;
    ownedCount: number;
    totalCount: number;
    completionRate: number;
  };
  cards: {
    crownCards: WordCardCollectionEntry[];
    shinyCards: WordCardCollectionEntry[];
    totalWords: number;
    crownCount: number;
    shinyCount: number;
    crownRate: number;
    shinyRate: number;
  };
}

/**
 * Pure aggregator for the M8 Collection & Codex view:
 * - 9 achievements with unlock status, progress ratios, and equipped home title
 * - Full Joker catalog with seen / owned status
 * - Crown foil & Shiny word card collection with completion rates
 */
export function buildCollectionSummary(params: {
  words: ReadonlyArray<Word>;
  cards: ReadonlyArray<Card>;
  reviews: ReadonlyArray<Review>;
  profile: Profile;
  runState?: RunState | null;
}): CollectionSummary {
  const { words, cards, reviews, profile, runState = null } = params;

  const snapshot = computeAchievementSnapshot({
    reviews,
    cards,
    profile,
    runState,
  });

  const achievementItems = evaluateAchievementProgress(snapshot, profile.achievements);
  const unlockedCount = achievementItems.filter((item) => item.unlocked).length;
  const totalAchievements = achievementItems.length;

  const ownedJokerSet = new Set<string>([
    ...(profile.unlockedJokers ?? []),
    ...(runState?.jokers ?? []),
  ]);
  const seenJokerSet = new Set<string>([
    ...(profile.seenJokers ?? []),
    ...ownedJokerSet,
    ...(runState?.shop?.offers ?? []),
  ]);

  const jokerItems: JokerCollectionEntry[] = ALL_JOKER_IDS.map((id) => {
    const owned = ownedJokerSet.has(id);
    const seen = owned || seenJokerSet.has(id);
    return {
      definition: JOKER_CATALOG[id],
      seen,
      owned,
    };
  });

  const seenCount = jokerItems.filter((j) => j.seen).length;
  const ownedCount = jokerItems.filter((j) => j.owned).length;
  const totalJokers = jokerItems.length;

  const cardByWordId = new Map(cards.map((c) => [c.wordId, c]));
  const crownCards: WordCardCollectionEntry[] = [];
  const shinyCards: WordCardCollectionEntry[] = [];

  for (const word of words) {
    const card = cardByWordId.get(word.id);
    if (!card) {
      continue;
    }
    const mastery = getMasteryLevel(card);
    const isCrown = mastery === 'Crown';
    const isShiny = card.shiny === true;
    if (!isCrown && !isShiny) {
      continue;
    }
    const entry: WordCardCollectionEntry = {
      wordId: word.id,
      headword: word.headword,
      ipa: word.ipa,
      posList: word.posList,
      zh: word.zh,
      tags: word.tags,
      mastery,
      enhancement: resolveCardEnhancement(card),
      isCrown,
      isShiny,
      knownSkipped: card.knownSkipped === true,
      rarity: card.rarity,
      stability: card.fsrs.stability,
    };
    if (isCrown) {
      crownCards.push(entry);
    }
    if (isShiny) {
      shinyCards.push(entry);
    }
  }

  crownCards.sort((a, b) => b.stability - a.stability || a.headword.localeCompare(b.headword, 'en'));
  shinyCards.sort((a, b) => b.stability - a.stability || a.headword.localeCompare(b.headword, 'en'));

  const totalWords = words.length;

  return {
    achievements: {
      items: achievementItems,
      unlockedCount,
      totalCount: totalAchievements,
      completionRate: totalAchievements === 0 ? 0 : unlockedCount / totalAchievements,
      equippedTitle: getEquippedTitle(profile),
    },
    jokers: {
      items: jokerItems,
      seenCount,
      ownedCount,
      totalCount: totalJokers,
      completionRate: totalJokers === 0 ? 0 : seenCount / totalJokers,
    },
    cards: {
      crownCards,
      shinyCards,
      totalWords,
      crownCount: crownCards.length,
      shinyCount: shinyCards.length,
      crownRate: totalWords === 0 ? 0 : crownCards.length / totalWords,
      shinyRate: totalWords === 0 ? 0 : shinyCards.length / totalWords,
    },
  };
}

/**
 * Reads Dexie tables and returns the full M8 CollectionSummary.
 */
export async function getCollectionSummary(
  database: WordDungeonDB = db,
): Promise<CollectionSummary> {
  const [words, cards, reviews, profile, runStates] = await Promise.all([
    database.words.toArray(),
    database.cards.toArray(),
    database.reviews.toArray(),
    ensureProfile(database),
    database.runState.toArray(),
  ]);

  return buildCollectionSummary({
    words,
    cards,
    reviews,
    profile,
    runState: runStates[0] ?? null,
  });
}
