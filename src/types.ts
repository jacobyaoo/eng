import type { Card as FsrsCard } from 'ts-fsrs';

export interface WordSense {
  pos: string;
  zh: string;
  enDef?: string;
}

export interface Word {
  id: string;
  headword: string;
  variants: string[];
  posList: string[];
  senses: WordSense[];
  zh: string;
  enDef?: string;
  ipa: string;
  example?: string;
  extraExamples?: string[];
  clozeSentence?: string;
  clozeAnswer?: string;
  clozeVariants?: string[];
  audioUrl?: string;
  freqRank: number;
  tags: string[];
}

export type CardRarity = 'common' | 'uncommon' | 'rare' | 'epic' | 'legendary';

export interface Card {
  wordId: string;
  fsrs: FsrsCard;
  lastLoggedDay: string | null;
  knownSkipped?: boolean;
  starred?: boolean;
  shiny: boolean;
  rarity: CardRarity;
}

export type MasteryLevel = 'Egg' | 'Hatchling' | 'Chick' | 'Eagle' | 'Crown';

export type QuestionMode = 'preview' | 'mcq' | 'dictation' | 'cloze';

export type ReviewMode = Exclude<QuestionMode, 'preview'>;

/**
 * Valid FSRS ratings used by Word Dungeon (Easy is intentionally never used):
 * 1 = Again (wrong), 2 = Hard (hint used), 3 = Good (direct correct).
 */
export type AllowedFsrsRating = 1 | 2 | 3;

export interface Review {
  id: string;
  wordId: string;
  day: string;
  mode: ReviewMode;
  rating: AllowedFsrsRating;
  ts: number;
  /** Optional on reviews made before the study history update. */
  durationMs?: number;
  xpEarned?: number;
  masteryBefore?: MasteryLevel;
  masteryAfter?: MasteryLevel;
  becameShiny?: boolean;
}

export type CloudBackupProvider = 'none' | 'gist' | 'kv';

export interface CloudBackupConfig {
  provider: CloudBackupProvider;
  lastSyncTs?: number;
}

export type AnimationSpeed = 'normal' | 'fast' | 'instant';

export type AnswerTimings = Partial<Record<QuestionMode, number[]>>;

export interface ProfileSettings {
  vibrateOnMiss?: boolean;
  requestRetention: number;
  animationSpeed: AnimationSpeed;
  customKeyboardFallback: boolean;
  audioFallbackMode: boolean;
}

export type AchievementCategory = 'review' | 'streak' | 'combo' | 'crown' | 'shiny' | 'boss';

export type AchievementId =
  | 'first_review'
  | 'review_100'
  | 'review_500'
  | 'streak_7'
  | 'streak_30'
  | 'combo_10'
  | 'crown_10'
  | 'shiny_1'
  | 'ultimate_boss_clear';

export interface AchievementDefinition {
  id: AchievementId;
  name: string;
  description: string;
  category: AchievementCategory;
  targetValue: number;
  badgeId: string;
  rewardTitle: string;
}

export interface AchievementRecord {
  unlocked: boolean;
  unlockedAt: number | null;
}

export interface Profile {
  id: string;
  xp: number;
  level: number;
  streak: number;
  freezeCards: number;
  lastCompletedDay: string | null;
  lastBackupDay: string | null;
  bossClearedDay?: string;
  lastFreezeGrantWeek?: string | null;
  storagePersisted?: boolean;
  cloudBackup?: CloudBackupConfig;
  paper4Start: string;
  paper4End: string;
  sprintStart: string;
  examDate: string;
  dailyReviewCap: number;
  unlockedJokers: string[];
  timings?: AnswerTimings;
  settings: ProfileSettings;
  /** M8 achievements, titles & collection tracking */
  achievements?: Partial<Record<AchievementId, AchievementRecord>>;
  equippedTitleId?: AchievementId | null;
  equippedTitleUpdatedAt?: number;
  bestCombo?: number;
  ultimateBossClears?: number;
  seenJokers?: string[];
}

export type BlindType = 'small' | 'big' | 'boss' | 'quick';

export type QueueItemKind = 'due' | 'new_preview' | 'new_delayed' | 'practice';

export interface QueueItem {
  wordId: string;
  kind: QueueItemKind;
  mode: QuestionMode;
}

export interface DelayedNewQueueItem {
  wordId: string;
  /** Number of regular questions remaining before this delayed MCQ becomes eligible. */
  triggerAfter: number;
}

export type JokerId = 'phonetic' | 'etymology' | 'scholar' | 'safety_net' | 'high_streak';

export type CardEnhancement = 'none' | 'foil' | 'polychrome';

export interface JokerDefinition {
  id: JokerId;
  name: string;
  shortBadge: string;
  description: string;
  price: number;
  sellValue: number;
  /** If set, this Joker only enters the shop pool when the mode is unlocked and sufficiently represented in the remaining run queue. */
  requiredMode?: ReviewMode;
}

export type ScoreStepKind = 'base' | 'interval' | 'enhancement' | 'combo' | 'joker';

export interface ScoreStep {
  source: string;
  label: string;
  kind: ScoreStepKind;
  chipsDelta?: number;
  multDelta?: number;
  multFactor?: number;
  runningChips: number;
  runningMult: number;
}

export interface ScoreBreakdown {
  mode: QuestionMode;
  correct: boolean;
  enhancement: CardEnhancement;
  baseChips: number;
  intervalBonusChips: number;
  finalChips: number;
  finalMult: number;
  totalScore: number;
  steps: ScoreStep[];
  safetyNetTriggered: boolean;
}

export type BossTwist = 'none' | 'no_hints_bonus' | 'spelling_focus';

export type ExamMilestonePhase =
  | 'regular'
  | 'paper4_speaking'
  | 'pre_sprint'
  | 'sprint'
  | 'ultimate_boss'
  | 'exam_day'
  | 'post_exam';

export interface ExamMilestoneState {
  logicalDay: string;
  phase: ExamMilestonePhase;
  daysUntilPaper4: number;
  daysUntilSprint: number;
  daysUntilUltimateBoss: number;
  daysUntilExam: number;
  ultimateBossDate: string;
  isPaper4Period: boolean;
  isSprintPeriod: boolean;
  isUltimateBossDay: boolean;
  recommendedTags: string[];
  label: string;
}

export interface BlindPlan {
  blindIndex: number;
  blindType: BlindType;
  label: string;
  items: QueueItem[];
  targetScore: number;
  baseRewardGold: number;
  softClearGold: number;
  isUltimateBoss?: boolean;
  bossTwist?: BossTwist;
}

export type RunPhase = 'playing' | 'overtime' | 'unmet' | 'shop' | 'completed';

export interface ShopState {
  offers: JokerId[];
  rerollCost: number;
  rerollCount: number;
}

export type PracticeMode = ReviewMode | 'mixed' | 'boss';

export interface RunReport {
  answered: number;
  correct: number;
  hinted: number;
  xp: number;
  misses: QueueItem[];
  newCrowns: number;
  newShinies: number;
}

export interface RunState {
  /** Only in memory. Practice never replaces a persisted daily run. */
  practiceMode?: PracticeMode | 'retry';
  report?: RunReport;
  id?: string;
  seed: string;
  logicalDay: string;
  ante: number;
  blindIndex: number;
  blindType: BlindType;
  targetScore: number;
  currentScore: number;
  handsRemaining: number;
  gold: number;
  jokers: string[];
  batchQueue: QueueItem[];
  delayedNewQueue: DelayedNewQueueItem[];
  marked: string[];
  combo: number;
  bestCombo: number;
  activeTagFilter?: string[];
  /** M2-M3 run lifecycle fields */
  phase?: RunPhase;
  blinds?: BlindPlan[];
  safetyNetUsedInBlind?: boolean;
  overtimeActive?: boolean;
  blindCleared?: boolean;
  shop?: ShopState | null;
  totalScore?: number;
  wordsAnswered?: number;
  /** M5 Ultimate Boss Blind fields */
  isUltimateBoss?: boolean;
  bossTwist?: BossTwist;
}

export interface QueueOptions {
  tags?: string[];
  now?: Date;
  includePractice?: boolean;
}

export interface TodayQueueResult {
  ultimateBoss?: BlindPlan;
  logicalDay: string;
  dueQueue: QueueItem[];
  newQueue: QueueItem[];
  batchQueue: QueueItem[];
  delayedNewQueue: DelayedNewQueueItem[];
  totalDueAvailable: number;
  reviewCapReached?: boolean;
  cappedDueCount: number;
  newPerDay: number;
  unlearnedCount: number;
  isSprint: boolean;
  activeTagFilter?: string[];
}

export type StudySessionType = 'daily' | 'mistake_drill';

export interface AnswerOutcome {
  durationMs?: number;
  wordId: string;
  mode: QuestionMode;
  correct: boolean;
  usedHint?: boolean;
  isPostQueuePractice?: boolean;
  isDelayedNew?: boolean;
  sessionType?: StudySessionType;
  now?: Date;
}

export interface RecordAnswerResult {
  wordId: string;
  logicalDay: string;
  fsrsRecorded: boolean;
  rating: AllowedFsrsRating | null;
  xpEarned: number;
  masteryBefore: MasteryLevel;
  masteryAfter: MasteryLevel;
  card: Card;
  review: Review | null;
  becameShiny: boolean;
  streakUpdated: boolean;
  profile: Profile;
  newlyUnlockedAchievements?: AchievementDefinition[];
}

export type StatsRange = '7d' | '30d' | 'all';
export type TrendDays = 7 | 30;
export type MistakeDrillMode = 'auto' | ReviewMode;

export const DEFAULT_PROFILE_ID = 'default';

export const DEFAULT_PROFILE: Profile = {
  id: DEFAULT_PROFILE_ID,
  xp: 0,
  level: 1,
  streak: 0,
  freezeCards: 0,
  lastCompletedDay: null,
  lastBackupDay: null,
  lastFreezeGrantWeek: null,
  storagePersisted: false,
  cloudBackup: {
    provider: 'none',
  },
  paper4Start: '2027-03-09',
  paper4End: '2027-03-18',
  sprintStart: '2027-03-22',
  examDate: '2027-04-09',
  dailyReviewCap: 120,
  unlockedJokers: [],
  settings: {
    requestRetention: 0.88,
    animationSpeed: 'normal',
    customKeyboardFallback: false,
    audioFallbackMode: false,
  },
  achievements: {},
  equippedTitleId: null,
  equippedTitleUpdatedAt: 0,
  bestCombo: 0,
  ultimateBossClears: 0,
  seenJokers: [],
};
