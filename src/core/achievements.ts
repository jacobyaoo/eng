import type {
  AchievementDefinition,
  AchievementId,
  AchievementRecord,
  Card,
  Profile,
  Review,
  RunState,
} from '../types';
import { db, ensureProfile, type WordDungeonDB } from '../db/database';
import { getMasteryLevel } from './mastery';

/**
 * 9 Simplified Chinese permanent achievements covering reviews, streak, combo,
 * Crown cards, Shiny cards, and Ultimate Boss clears.
 * Rewards are strictly cosmetic (permanent badge + equippable home title):
 * never grants bonus XP or distorts FSRS intervals.
 */
export const ACHIEVEMENT_CATALOG: ReadonlyArray<AchievementDefinition> = [
  {
    id: 'first_review',
    name: '初入词牢',
    description: '完成首次有效词卡复习',
    category: 'review',
    targetValue: 1,
    badgeId: 'badge_first_review',
    rewardTitle: '见习词探',
  },
  {
    id: 'review_100',
    name: '百炼成词',
    description: '累计完成 100 次有效复习',
    category: 'review',
    targetValue: 100,
    badgeId: 'badge_review_100',
    rewardTitle: '百战学徒',
  },
  {
    id: 'review_500',
    name: '词海征途',
    description: '累计完成 500 次有效复习',
    category: 'review',
    targetValue: 500,
    badgeId: 'badge_review_500',
    rewardTitle: '词海行者',
  },
  {
    id: 'streak_7',
    name: '七日连燃',
    description: '连续学习打卡达到 7 天',
    category: 'streak',
    targetValue: 7,
    badgeId: 'badge_streak_7',
    rewardTitle: '不灭行者',
  },
  {
    id: 'streak_30',
    name: '月度坚守',
    description: '连续学习打卡达到 30 天',
    category: 'streak',
    targetValue: 30,
    badgeId: 'badge_streak_30',
    rewardTitle: '自律宗师',
  },
  {
    id: 'combo_10',
    name: '十连破阵',
    description: '单局达成 10 连击',
    category: 'combo',
    targetValue: 10,
    badgeId: 'badge_combo_10',
    rewardTitle: '连击猎手',
  },
  {
    id: 'crown_10',
    name: '十冠加身',
    description: '拥有 10 张达到皇冠（Crown）熟练度的词卡',
    category: 'crown',
    targetValue: 10,
    badgeId: 'badge_crown_10',
    rewardTitle: '皇冠学者',
  },
  {
    id: 'shiny_1',
    name: '星光初现',
    description: '获得首张闪耀（Shiny）词卡',
    category: 'shiny',
    targetValue: 1,
    badgeId: 'badge_shiny_1',
    rewardTitle: '闪耀收藏家',
  },
  {
    id: 'ultimate_boss_clear',
    name: '终极破晓',
    description: '通关考前终极首领（Ultimate Boss Blind）',
    category: 'boss',
    targetValue: 1,
    badgeId: 'badge_ultimate_boss_clear',
    rewardTitle: '终极破晓者',
  },
];

export const ACHIEVEMENT_MAP: Readonly<Record<AchievementId, AchievementDefinition>> =
  ACHIEVEMENT_CATALOG.reduce(
    (acc, def) => {
      acc[def.id] = def;
      return acc;
    },
    {} as Record<AchievementId, AchievementDefinition>,
  );

export function isAchievementId(value: string): value is AchievementId {
  return value in ACHIEVEMENT_MAP;
}

export function getAchievementDefinition(id: AchievementId): AchievementDefinition {
  return ACHIEVEMENT_MAP[id];
}

export interface AchievementProgressSnapshot {
  totalReviews: number;
  maxStreak: number;
  bestCombo: number;
  crownCount: number;
  shinyCount: number;
  ultimateBossClears: number;
}

export interface AchievementProgressItem {
  definition: AchievementDefinition;
  currentValue: number;
  targetValue: number;
  progressRatio: number;
  unlocked: boolean;
  unlockedAt: number | null;
}

export interface CheckAchievementsResult {
  achievements: Partial<Record<AchievementId, AchievementRecord>>;
  newlyUnlocked: AchievementDefinition[];
}

export interface EquipTitleResult {
  profile: Profile;
  equipped: boolean;
  equippedTitleId: AchievementId | null;
  error?: string;
}

export interface EquippedTitleInfo {
  achievementId: AchievementId;
  title: string;
  badgeId: string;
}

export interface BackfillAchievementsResult {
  silent: true;
  backfilledCount: number;
  newlyUnlocked: AchievementDefinition[];
  profile: Profile;
}

export function getMetricForAchievement(
  definition: AchievementDefinition,
  snapshot: AchievementProgressSnapshot,
): number {
  switch (definition.category) {
    case 'review':
      return snapshot.totalReviews;
    case 'streak':
      return snapshot.maxStreak;
    case 'combo':
      return snapshot.bestCombo;
    case 'crown':
      return snapshot.crownCount;
    case 'shiny':
      return snapshot.shinyCount;
    case 'boss':
      return snapshot.ultimateBossClears;
  }
}

/**
 * Computes a pure snapshot of all achievement-relevant metrics from current data.
 */
export function computeAchievementSnapshot(params: {
  reviews?: ReadonlyArray<Review>;
  totalReviews?: number;
  cards: ReadonlyArray<Card>;
  profile: Pick<Profile, 'streak' | 'bestCombo' | 'ultimateBossClears'>;
  runState?: Pick<RunState, 'bestCombo' | 'isUltimateBoss' | 'phase' | 'blindCleared'> | null;
}): AchievementProgressSnapshot {
  const { reviews, totalReviews: explicitTotalReviews, cards, profile, runState } = params;

  let totalReviews = 0;
  if (typeof explicitTotalReviews === 'number') {
    totalReviews = Math.max(0, explicitTotalReviews);
  } else if (reviews) {
    for (const r of reviews) {
      if ((r.mode as string) !== 'preview') {
        totalReviews += 1;
      }
    }
  }

  let crownCount = 0;
  let shinyCount = 0;
  for (const card of cards) {
    if (getMasteryLevel(card) === 'Crown') {
      crownCount += 1;
    }
    if (card.shiny === true) {
      shinyCount += 1;
    }
  }

  const runBossCleared =
    runState?.isUltimateBoss === true &&
    runState.phase === 'completed' &&
    runState.blindCleared === true
      ? 1
      : 0;

  return {
    totalReviews,
    maxStreak: Math.max(0, profile.streak ?? 0),
    bestCombo: Math.max(0, profile.bestCombo ?? 0, runState?.bestCombo ?? 0),
    crownCount,
    shinyCount,
    ultimateBossClears: Math.max(0, profile.ultimateBossClears ?? 0, runBossCleared),
  };
}

/**
 * Side-effect-free progress evaluation across all 9 achievements.
 */
export function evaluateAchievementProgress(
  snapshot: AchievementProgressSnapshot,
  existing: Partial<Record<AchievementId, AchievementRecord>> = {},
): AchievementProgressItem[] {
  return ACHIEVEMENT_CATALOG.map((definition) => {
    const rawValue = Math.max(0, getMetricForAchievement(definition, snapshot));
    const record = existing[definition.id];
    const unlocked = record?.unlocked === true;
    const currentValue = unlocked ? Math.max(rawValue, definition.targetValue) : rawValue;
    const progressRatio =
      definition.targetValue <= 0
        ? 1
        : Math.min(1, currentValue / definition.targetValue);

    return {
      definition,
      currentValue,
      targetValue: definition.targetValue,
      progressRatio,
      unlocked,
      unlockedAt: unlocked ? (record?.unlockedAt ?? null) : null,
    };
  });
}

/**
 * Pure incremental unlock checker:
 * - Preserves all previously unlocked achievements and their original timestamps
 * - Returns only newly satisfied achievements in `newlyUnlocked`
 * - Never modifies XP or FSRS card states
 */
export function checkAndUnlockAchievements(params: {
  snapshot: AchievementProgressSnapshot;
  existing?: Partial<Record<AchievementId, AchievementRecord>>;
  now?: Date;
}): CheckAchievementsResult {
  const { snapshot, existing = {}, now = new Date() } = params;
  const unlockTs = now.getTime();

  const nextAchievements: Partial<Record<AchievementId, AchievementRecord>> = {};
  for (const [id, rec] of Object.entries(existing)) {
    if (isAchievementId(id) && rec) {
      nextAchievements[id] = {
        unlocked: rec.unlocked === true,
        unlockedAt: rec.unlocked === true ? (rec.unlockedAt ?? null) : null,
      };
    }
  }

  const newlyUnlocked: AchievementDefinition[] = [];

  for (const definition of ACHIEVEMENT_CATALOG) {
    const alreadyUnlocked = nextAchievements[definition.id]?.unlocked === true;
    if (alreadyUnlocked) {
      continue;
    }
    const metric = getMetricForAchievement(definition, snapshot);
    if (metric >= definition.targetValue) {
      nextAchievements[definition.id] = {
        unlocked: true,
        unlockedAt: unlockTs,
      };
      newlyUnlocked.push(definition);
    }
  }

  return {
    achievements: nextAchievements,
    newlyUnlocked,
  };
}

/**
 * Resolves the currently equipped home title from Profile, validating unlock status.
 */
export function getEquippedTitle(
  profile: Pick<Profile, 'equippedTitleId' | 'achievements'>,
): EquippedTitleInfo | null {
  const titleId = profile.equippedTitleId;
  if (!titleId || !isAchievementId(titleId)) {
    return null;
  }
  if (profile.achievements?.[titleId]?.unlocked !== true) {
    return null;
  }
  const def = ACHIEVEMENT_MAP[titleId];
  return {
    achievementId: def.id,
    title: def.rewardTitle,
    badgeId: def.badgeId,
  };
}

/**
 * Pure title equip/unequip transition on Profile.
 * Rejects equipping any title whose corresponding achievement is not unlocked.
 */
export function equipTitleOnProfile(
  profile: Profile,
  titleId: AchievementId | string | null,
  now: Date = new Date(),
): EquipTitleResult {
  if (titleId === null) {
    const nextProfile: Profile = {
      ...profile,
      equippedTitleId: null,
      equippedTitleUpdatedAt: now.getTime(),
    };
    return {
      profile: nextProfile,
      equipped: true,
      equippedTitleId: null,
    };
  }

  if (!isAchievementId(titleId)) {
    return {
      profile,
      equipped: false,
      equippedTitleId: profile.equippedTitleId ?? null,
      error: `Unknown achievement title ID: ${titleId}`,
    };
  }

  if (profile.achievements?.[titleId]?.unlocked !== true) {
    return {
      profile,
      equipped: false,
      equippedTitleId: profile.equippedTitleId ?? null,
      error: `Achievement "${titleId}" is not unlocked yet.`,
    };
  }

  const nextProfile: Profile = {
    ...profile,
    equippedTitleId: titleId,
    equippedTitleUpdatedAt: now.getTime(),
  };

  return {
    profile: nextProfile,
    equipped: true,
    equippedTitleId: titleId,
  };
}

/**
 * Equips or unequips a home title in Dexie after verifying unlock status.
 */
export async function equipTitle(
  titleId: AchievementId | string | null,
  database: WordDungeonDB = db,
  now: Date = new Date(),
): Promise<EquipTitleResult> {
  return database.transaction('rw', database.profile, async () => {
    const profile = await ensureProfile(database);
    const result = equipTitleOnProfile(profile, titleId, now);
    if (result.equipped) {
      await database.profile.put(result.profile);
    }
    return result;
  });
}

/**
 * Silent, idempotent historical backfill for existing saves:
 * Reads Review, Card, Profile, and RunState to verify and unlock all already-satisfied
 * achievements without triggering unlock banner cascades (`silent: true`).
 */
export async function backfillAchievementsFromHistory(
  database: WordDungeonDB = db,
  now: Date = new Date(),
): Promise<BackfillAchievementsResult> {
  return database.transaction(
    'rw',
    [database.reviews, database.cards, database.profile, database.runState],
    async () => {
      const [totalReviews, cards, profile, runStates] = await Promise.all([
        database.reviews.count(),
        database.cards.toArray(),
        ensureProfile(database),
        database.runState.toArray(),
      ]);

      const activeRun = runStates[0] ?? null;
      const snapshot = computeAchievementSnapshot({
        totalReviews,
        cards,
        profile,
        runState: activeRun,
      });

      const { achievements, newlyUnlocked } = checkAndUnlockAchievements({
        snapshot,
        existing: profile.achievements,
        now,
      });

      const mergedSeenJokers = Array.from(
        new Set([
          ...(profile.seenJokers ?? []),
          ...(profile.unlockedJokers ?? []),
          ...(activeRun?.jokers ?? []),
          ...(activeRun?.shop?.offers ?? []),
        ]),
      );

      const nextBestCombo = Math.max(profile.bestCombo ?? 0, activeRun?.bestCombo ?? 0);
      const nextUltimateBossClears = Math.max(
        profile.ultimateBossClears ?? 0,
        snapshot.ultimateBossClears,
      );

      const changed =
        newlyUnlocked.length > 0 ||
        !profile.achievements ||
        mergedSeenJokers.length !== (profile.seenJokers?.length ?? 0) ||
        nextBestCombo !== (profile.bestCombo ?? 0) ||
        nextUltimateBossClears !== (profile.ultimateBossClears ?? 0);

      const nextProfile: Profile = {
        ...profile,
        achievements,
        equippedTitleId: profile.equippedTitleId ?? null,
        equippedTitleUpdatedAt: profile.equippedTitleUpdatedAt ?? 0,
        bestCombo: nextBestCombo,
        ultimateBossClears: nextUltimateBossClears,
        seenJokers: mergedSeenJokers,
      };

      if (changed) {
        await database.profile.put(nextProfile);
      }

      return {
        silent: true,
        backfilledCount: newlyUnlocked.length,
        newlyUnlocked,
        profile: nextProfile,
      };
    },
  );
}

/**
 * Records non-review achievement progress (bestCombo, Ultimate Boss clears, seen/owned Jokers),
 * evaluates incremental unlocks, persists Profile, and returns newly unlocked achievements.
 */
export async function recordAchievementProgress(
  params: {
    bestCombo?: number;
    ultimateBossCleared?: boolean;
    seenJokers?: ReadonlyArray<string>;
    ownedJokers?: ReadonlyArray<string>;
    now?: Date;
  } = {},
  database: WordDungeonDB = db,
): Promise<{ newlyUnlocked: AchievementDefinition[]; profile: Profile }> {
  const now = params.now ?? new Date();
  return database.transaction(
    'rw',
    [database.reviews, database.cards, database.profile, database.runState],
    async () => {
      const [totalReviews, cards, profile, runStates] = await Promise.all([
        database.reviews.count(),
        database.cards.toArray(),
        ensureProfile(database),
        database.runState.toArray(),
      ]);

      const activeRun = runStates[0] ?? null;
      const nextBestCombo = Math.max(
        profile.bestCombo ?? 0,
        params.bestCombo ?? 0,
        activeRun?.bestCombo ?? 0,
      );
      const nextUltimateBossClears =
        (profile.ultimateBossClears ?? 0) + (params.ultimateBossCleared ? 1 : 0);

      const nextUnlockedJokers = Array.from(
        new Set([...(profile.unlockedJokers ?? []), ...(params.ownedJokers ?? [])]),
      );
      const nextSeenJokers = Array.from(
        new Set([
          ...(profile.seenJokers ?? []),
          ...nextUnlockedJokers,
          ...(params.seenJokers ?? []),
        ]),
      );

      const updatedBase: Profile = {
        ...profile,
        bestCombo: nextBestCombo,
        ultimateBossClears: nextUltimateBossClears,
        unlockedJokers: nextUnlockedJokers,
        seenJokers: nextSeenJokers,
      };

      const snapshot = computeAchievementSnapshot({
        totalReviews,
        cards,
        profile: updatedBase,
        runState: activeRun,
      });

      const { achievements, newlyUnlocked } = checkAndUnlockAchievements({
        snapshot,
        existing: updatedBase.achievements,
        now,
      });

      const nextProfile: Profile = {
        ...updatedBase,
        achievements,
      };

      await database.profile.put(nextProfile);

      return {
        newlyUnlocked,
        profile: nextProfile,
      };
    },
  );
}
