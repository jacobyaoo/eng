# Word Dungeon — Core & Storage API Contract (M0–M1)

This document defines the stable public interfaces exposed by the learning core (`src/core/engine.ts`), backup/persistence layer (`src/db/backup.ts`), and wordbank importer (`src/core/import.ts`) for direct frontend integration.

All core modules under `src/core/**` are strictly **DOM-free** and safe to call from React components, Zustand stores, or Web Workers.

---

## 1. Core Learning Engine (`src/core/engine.ts`)

Default singleton exports use the app's Dexie database (`src/db/database.ts#db`). For custom DB instances or testing, use `createLearningEngine(database)`.

### 1.1 `getTodayQueue(options?: QueueOptions): Promise<TodayQueueResult>`

Builds today's study queue for the current logical day (`04:00 HKT` rollover).

```ts
export interface QueueOptions {
  tags?: string[];        // Optional tag filter (case-insensitive intersection with Word.tags)
  now?: Date;             // Optional clock override (defaults to new Date())
  includePractice?: boolean;
}

export interface TodayQueueResult {
  logicalDay: string;                 // "YYYY-MM-DD" (Asia/Hong_Kong, 04:00 rollover)
  dueQueue: QueueItem[];              // Capped to profile.dailyReviewCap (default 120), weakest-first
  newQueue: QueueItem[];              // New words emitted as { kind: 'new_preview', mode: 'preview' }
  batchQueue: QueueItem[];            // Combined dueQueue + newQueue
  delayedNewQueue: DelayedNewQueueItem[];
  totalDueAvailable: number;
  cappedDueCount: number;
  newPerDay: number;                  // clamp(ceil(unlearned / daysUntilSprint), 5, 40) or 0
  unlearnedCount: number;             // Excludes knownSkipped === true
  isSprint: boolean;
  activeTagFilter?: string[];
}
```

**Calling notes:**
- Pair `batchQueue` + `delayedNewQueue` with `popNextQueueItem` and `enqueueDelayedNewWord` from `src/core/scheduler.ts` to run the anti-deadlock delayed recall loop:
  1. Pop next item via `popNextQueueItem(batchQueue, delayedNewQueue)`.
  2. If `item.mode === 'preview'`, display the word preview (call `recordAnswer({ wordId, mode: 'preview', correct: true })` if desired — unscored, never writes FSRS), then call `enqueueDelayedNewWord(delayedNewQueue, item.wordId, batchQueue.length)`.
  3. When `batchQueue` empties, `popNextQueueItem` automatically flushes remaining `delayedNewQueue` items sequentially as `{ kind: 'new_delayed', mode: 'mcq' }`.

---

### 1.2 `recordAnswer(outcome: AnswerOutcome): Promise<RecordAnswerResult>`

Records an answer outcome, updates FSRS scheduling (if eligible), awards XP/level, and evaluates daily streak + weekly freeze cards inside a single Dexie transaction.

```ts
export interface AnswerOutcome {
  wordId: string;
  mode: 'preview' | 'mcq' | 'dictation' | 'cloze';
  correct: boolean;
  usedHint?: boolean;            // true + correct -> Rating.Hard; false + correct -> Rating.Good; !correct -> Rating.Again
  isPostQueuePractice?: boolean; // true -> 0 XP, no FSRS log
  isDelayedNew?: boolean;        // true -> +5 base XP for delayed new-word recall
  now?: Date;
}

export interface RecordAnswerResult {
  wordId: string;
  logicalDay: string;
  fsrsRecorded: boolean;         // false for preview, post-queue practice, or 2nd+ answer on same logicalDay
  rating: 1 | 2 | 3 | null;      // 1=Again, 2=Hard, 3=Good (Easy is never used)
  xpEarned: number;              // Never negative; 0 on wrong answer, preview, or post-queue practice
  masteryBefore: MasteryLevel;
  masteryAfter: MasteryLevel;
  card: Card;
  review: Review | null;
  streakUpdated: boolean;
  profile: Profile;
}
```

**Calling notes:**
- Idempotent per logical day: answering the same `wordId` multiple times on the same logical day only logs the first valid FSRS rating.
- FSRS `maximum_interval` is fixed at `40` days and never compressed near `examDate`.

---

### 1.3 `markAsKnown(wordId: string): Promise<Card>`

Marks a card with `knownSkipped: true`. Immediately excludes it from `unlearnedCount` and `getTodayQueue()`, and causes `getMastery(wordId)` to return `'Crown'`. Underlying FSRS state is preserved.

### 1.4 `restoreKnownWord(wordId: string): Promise<Card>`

Clears `knownSkipped` (`false`), restoring the card to `unlearnedCount`, `getTodayQueue()`, and its underlying FSRS mastery tier.

### 1.5 `getMastery(wordId: string): Promise<MasteryLevel>`

Returns `'Egg' | 'Hatchling' | 'Chick' | 'Eagle' | 'Crown'` (`knownSkipped === true` immediately returns `'Crown'`).

### 1.6 `validateRunStateLogicalDay(runState, now?)` & `isRunStateStale(runState, now?)`

Checks whether a persisted `RunState` is still valid for the current logical day (`04:00 HKT` rollover).

```ts
export interface RunStateDayValidation {
  valid: boolean;
  isStale: boolean;           // true when runState.logicalDay !== getLogicalDay(now)
  expectedLogicalDay: string;
  actualLogicalDay: string;
}
```

**Calling notes:**
- Call on app startup / resume before restoring a persisted `RunState`. If `isStale === true`, settle or discard the previous run and fetch a fresh `getTodayQueue()`.

---

## 2. Persistence & Backup (`src/db/backup.ts`)

### 2.1 `requestPersistentStorage(database?, env?): Promise<PersistentStorageResult>`

Call once on app startup to request `navigator.storage.persist()` and save `profile.storagePersisted`.

```ts
// Returns: { supported: boolean; persisted: boolean }
```

### 2.2 `exportBackup(database?, options?): Promise<BackupExportResult>`

Exports all Dexie tables (`words`, `cards`, `reviews`, `profile`, `runState`) as JSON with **iOS Safari 3-tier fallback**:
1. **Tier 1 (`'share-json'`)**: `navigator.share` with `application/json` `File`.
2. **Tier 2 (`'share-text'`)**: `navigator.share` with `text/plain` `File` (`word-dungeon-backup-YYYY-MM-DD.json.txt`).
3. **Tier 3 (`'blob-download' | 'clipboard' | 'manual'`)**: Blob download (`<a download>`) plus clipboard copy via `copyBackupJsonToClipboard(json)`.

```ts
export interface BackupExportResult {
  method: 'share-json' | 'share-text' | 'blob-download' | 'clipboard' | 'manual';
  filename: string;
  json: string;
  copiedToClipboard: boolean;
}
```

**Calling notes:**
- If the user cancels the native iOS share sheet, `AbortError` is re-thrown so the UI can ignore cancellation without triggering a fallback download.
- Updates `profile.lastBackupDay` on successful export.

### 2.3 `importBackupJson(jsonText: string, database?): Promise<{ wordsCount: number; cardsCount: number; reviewsCount: number }>`

Validates schema, re-hydrates `Date` fields in `Card.fsrs`, and atomically replaces all Dexie tables inside a transaction.

### 2.4 `shouldRemindBackup(profile, now?): boolean`

Returns `true` if `profile.lastBackupDay === null` or `>= 7` logical days have elapsed since the last backup.

### 2.5 `CloudBackupAdapter` & `syncBackupToCloud(adapter, database?, now?)`

```ts
export interface CloudBackupAdapter {
  readonly provider: 'gist' | 'kv';
  upload(backupJson: string): Promise<{ syncTs: number; remoteId?: string }>;
  download(): Promise<string | null>;
}
```

---

## 3. Wordbank Importer (`src/core/import.ts` & `src/db/database.ts`)

### 3.1 Parsing Helpers (`src/core/import.ts`)

- `parseDelimitedText(text: string, options?): RawWordImportRow[]` — parses pasted Tab- or Comma-separated text with auto-detected delimiter and headers (or explicit `columnMapping`).
- `parseSpreadsheetBuffer(data: ArrayBuffer | Uint8Array, options?): RawWordImportRow[]` — parses `.csv` or `.xlsx` binary files via SheetJS.

```ts
export interface ImportOptions {
  columnMapping?: Partial<Record<ImportField, string | number>>;
  batchTags?: string[];
  delimiter?: '\t' | ',';
  hasHeader?: boolean;
  generateId?: (normalizedKey: string, index: number) => string;
}
```

### 3.2 Lossless Merge & DB Persistence

- `mergeImportedWords(existingWords, incomingRows, options?): ImportMergeResult` (pure function in `src/core/import.ts`).
- `importRowsIntoDatabase(rows, options?, database?, now?): Promise<ImportMergeResult>` (transactional Dexie helper in `src/db/database.ts`).

```ts
export interface ImportMergeResult {
  wordsToUpsert: Word[];
  createdWords: Word[];
  mergedWords: Word[];
  skippedRows: number;
}
```

**Calling notes:**
- Duplicate detection normalizes `headword` via `trim().replace(/\s+/g, ' ').toLowerCase()` (supports multi-word phrases/collocations).
- Re-importing an existing polysemous word **never** discards the entry and **never** resets its `Card` FSRS progress: it preserves `Word.id`, deduplicates `posList` / `tags` / `variants` / `clozeVariants`, appends new `senses` and refreshes `zh`, appends new examples to `extraExamples`, and backfills missing `example`, `clozeSentence`, `clozeAnswer`, `ipa`, `audioUrl`, and `enDef`.

---

## 4. Question Generation & Grading (`src/core/questions.ts`)

- `generateQuestion(mode, targetWord, allWords, rng?)` — dispatches to `generatePreviewQuestion`, `generateMcqQuestion` (3-tier distractor fallback), `generateDictationQuestion` (carries `posList` + `zh`), or `generateClozeQuestion` (precomputed fields only; auto-falls back to Dictation with `fallbackFrom: 'cloze'` when missing).
- `gradeQuestionAnswer(question, userAnswer): boolean` — grades MCQ by `wordId`, and Dictation/Cloze via `gradeSpelling` (whitespace normalization, case-insensitivity, explicit variants, and UK/US spelling equivalence).

---

## 5. Balatro Game Logic Layer (M2–M3: `src/core/game/*`)

All game modules are pure TypeScript (zero DOM dependency) and re-exported from `src/core/game/index.ts`.

### 5.1 Blinds & Target Score (`src/core/game/blinds.ts`)

- `splitQueueIntoBlinds(queue: ReadonlyArray<QueueItem>): BlindPlan[]`
  - Empty queue -> `[]`
  - `< 9` items -> merges into a single `Quick Blind` (`blindType: 'quick'`)
  - `>= 9` items -> splits 30% `Small Blind`, 35% `Big Blind`, 35% `Boss Blind`
- `calcTargetScore(items: ReadonlyArray<QueueItem>, blindType: BlindType): number`
  - Weighted by question mode (`mcq/preview = 10`, `dictation = 25`, `cloze = 40`) and blind tier factor (`small = 1.2`, `quick = 1.3`, `big = 1.5`, `boss = 1.8`), rounded to the nearest 10.

### 5.2 Jokers & Chips × Mult Scoring (`src/core/game/jokers.ts`, `src/core/game/scoring.ts`)

5 non-punitive Jokers in `JOKER_CATALOG` (max `5` slots via `MAX_JOKER_SLOTS`):

| JokerId | Name | Badge | Effect | Shop Unlock Filter |
| --- | --- | --- | --- | --- |
| `phonetic` | Phonetic Joker | `+3M` | Dictation correct -> `+3 Mult` | `dictation` unlocked AND (`>= 20%` OR `>= 2` items left) |
| `etymology` | Etymology Joker | `×1.5` | Cloze correct -> `×1.5 Mult` | `cloze` unlocked AND (`>= 20%` OR `>= 2` items left) |
| `scholar` | Scholar Joker | `+40C` | Correct review with FSRS interval `>= 14d` -> `+40 Chips` | General |
| `safety_net` | Safety Net | `SAVE` | Preserves combo on first wrong answer in each blind (FSRS still logs truthfully) | General |
| `high_streak` | High-Streak Joker | `×2` | Correct answer at `combo >= 5` -> `×2 Mult` | General |

- `resolveCardEnhancement(card): 'none' | 'foil' | 'polychrome'`
  - Non-Crown -> `'none'`
  - Crown -> `'foil'` (`+50 Chips`) or `'polychrome'` (`×1.5 Mult` when `shiny` or `rarity === 'legendary'`)
- `evaluateHandScore(input: EvaluateScoreInput): ScoreBreakdown`
  - Base Chips: `mcq = 10`, `dictation = 25`, `cloze = 40`, plus FSRS interval bonus (`min(30, floor(intervalDays))`).
  - Evaluates Crown enhancement, combo Mult (`1 + min(5, max(0, combo - 1))`), and owned Jokers strictly **left-to-right**.
  - Returns `steps: ScoreStep[]` with `runningChips` and `runningMult` after every step so the HUD can animate and stay 100% synchronized.
  - Wrong answers ALWAYS return `totalScore: 0` (never deduct score or XP).

### 5.3 Joker Shop & Anti-Dead-Card Filter (`src/core/game/shop.ts`)

- `getEligibleShopPool(context: ShopFilterContext): JokerId[]`
- `createShopState(context, options?): ShopState` (default 3 offers, `rerollCost = 2`)
- `buyJoker(runState, shopState, jokerId): BuyJokerResult` (enforces 5-slot cap & gold; returns `error` + `goldShortfall`)
- `sellJoker(runState, jokerId): SellJokerResult` (frees slot & refunds `sellValue`)
- `rerollShop(runState, shopState, context, options?): RerollShopResult` (deducts `$2` and re-applies the strict anti-dead-card filter)

### 5.4 Run Lifecycle, Overtime / Soft Clear & Cross-Day Recovery (`src/core/game/run.ts`)

- Pure state transitions:
  - `createInitialRunState(todayQueueResult, options?): RunState`
  - `popNextRunItem(runState): { item: QueueItem | null; runState: RunState }`
  - `applyHandToRunState(input: ApplyHandInput): ApplyHandResult`
    - When `currentScore >= targetScore`, marks `blindCleared = true` while allowing remaining FSRS cards in the blind to finish.
    - When blind finishes below `targetScore`, transitions `phase` to `'unmet'` (no score/XP penalty).
  - `enterOvertimeWave(runState): RunState` — replays `marked` wrong words while preserving `currentScore`.
  - `softClearBlind(runState, options?): { runState: RunState; goldEarned: number }` — awards reduced `softClearGold` and transitions directly to `'shop'` or `'completed'`.
  - `advanceToNextBlind(runState): RunState` — starts the next blind with fresh per-blind score, `marked`, and `safetyNetUsedInBlind = false`.
  - Helpers: `deriveUnlockedReviewModes(cards)`, `getRemainingRunQueue(runState)`.
- Dexie persistence & 04:00 HKT cross-day protection (`createRunManager(database)` + default exports):
  - `saveRunState(runState)` / `loadRunState()` / `clearRunState()`
  - `startDailyRun(options?): Promise<RunState>`
  - `resumeOrRefreshRun(options?): Promise<ResumeOrRefreshResult>`
    - Checks `runState.logicalDay === getLogicalDay(now)`.
    - Same logical day -> `{ resumed: true, settledPreviousRun: null, runState }`.
    - Crossed `04:00 HKT` -> auto-settles old run into `settledPreviousRun` and persists today's fresh run (`resumed: false`).

---

## 6. PWA Offline Layer, Cloud Sync & Exam Milestones (M4–M5)

### 6.1 PWA & iPhone Home Screen (`vite.config.ts`, `index.html`, `public/pwa-icon.svg`)

- Configured via `vite-plugin-pwa` (`registerType: 'autoUpdate'`, Workbox precaching of JS/CSS/HTML/SVG/PNG/WOFF2/JSON including `public/seed-words.json`, SPA `navigateFallback: '/index.html'`).
- `index.html` includes `viewport-fit=cover`, `theme-color="#131126"`, `apple-mobile-web-app-capable="yes"`, `apple-mobile-web-app-status-bar-style="black-translucent"`, and `apple-touch-icon`.

### 6.2 Cloud Backup Adapters (`src/db/cloudSync.ts`)

Concrete implementations of `CloudBackupAdapter` that plug directly into `syncBackupToCloud(adapter, db)` (`src/db/backup.ts`):

- `createGitHubGistAdapter({ token, gistId?, filename?, description?, fetchImpl? })` — creates a private Gist (`POST`) on first sync and updates in place (`PATCH`) thereafter; exposes `getGistId()`.
- `createCloudflareKvAdapter({ endpointUrl, bearerToken?, key?, fetchImpl? })` — `PUT`/`GET` JSON backup against a private Cloudflare Worker KV endpoint.
- `restoreBackupFromCloud(adapter, database?): Promise<{ restored, wordsCount, cardsCount, reviewsCount }>` — downloads JSON from the adapter and atomically restores all Dexie tables via `importBackupJson`.

### 6.3 HKDSE 2027 Exam Milestones & Ultimate Boss (`src/core/game/milestones.ts`)

- `getExamMilestoneState(profile, now?): ExamMilestoneState`
  - Resolves phase from editable `Profile` dates using `04:00 HKT` logical day:
    - `'regular'` (before `paper4Start`)
    - `'paper4_speaking'` (`paper4Start` .. `paper4End`, recommends `tags: ['Speaking']`)
    - `'pre_sprint'` (`paper4End + 1` .. `sprintStart - 1`)
    - `'sprint'` (`sprintStart` .. `examDate - 2`, `newPerDay = 0`, weakness-first)
    - `'ultimate_boss'` (`examDate - 1`, default `2027-04-08`)
    - `'exam_day'` (`examDate`, default `2027-04-09`)
    - `'post_exam'` (after `examDate`)
- `buildPaper4SpeakingSprint({ words, cards, profile, speakingTag?, now? }): Paper4SpeakingSummary`
  - Filters today's queue by `'Speaking'` tag and returns `totalSpeakingWords`, `masteredCount`, `readinessPercent`, and `queue`.
- `buildSprintWeakestQueue({ words, cards, limit?, now? }): QueueItem[]`
  - Weakness-first queue of learned non-skipped words (lowest `stability`, highest `lapses`) for Sprint Mode drills.
- `buildUltimateBossBlind({ words, cards, maxWords?, bossTwist?, now? }): BlindPlan` & `createUltimateBossRunState(...)`
  - Builds the `Ultimate Boss Blind` (`isUltimateBoss: true`, default `bossTwist: 'no_hints_bonus'` which grants a non-punitive `+2 Mult` bonus on answers without hints).
- `rollShinyUpgrade({ card, correct, intervalDays, rng? }): { card, becameShiny }`
  - 5% cosmetic Shiny roll on correct reviews with `intervalDays >= 21`.

---

## 7. Achievements, Home Titles & Collection Codex (M8: `src/core/achievements.ts`, `src/core/collection.ts`)

All M8 rewards are strictly cosmetic (permanent badge + equippable home title). They never grant bonus XP and never alter FSRS scheduling intervals.

### 7.1 9 Achievements (`ACHIEVEMENT_CATALOG`)

| AchievementId | Name | Category | Target | Reward Title |
| --- | --- | --- | --- | --- |
| `first_review` | 初入词牢 | `review` | `1` | 见习词探 |
| `review_100` | 百炼成词 | `review` | `100` | 百战学徒 |
| `review_500` | 词海征途 | `review` | `500` | 词海行者 |
| `streak_7` | 七日连燃 | `streak` | `7` | 不灭行者 |
| `streak_30` | 月度坚守 | `streak` | `30` | 自律宗师 |
| `combo_10` | 十连破阵 | `combo` | `10` | 连击猎手 |
| `crown_10` | 十冠加身 | `crown` | `10` | 皇冠学者 |
| `shiny_1` | 星光初现 | `shiny` | `1` | 闪耀收藏家 |
| `ultimate_boss_clear` | 终极破晓 | `boss` | `1` | 终极破晓者 |

### 7.2 Achievements, Title Equipping & Silent Backfill

Exposed via `src/core/achievements.ts` and re-exported on `LearningEngine` (`src/core/engine.ts`):

- `evaluateAchievementProgress(snapshot, existing?): AchievementProgressItem[]` — pure, side-effect-free progress calculator.
- `checkAndUnlockAchievements({ snapshot, existing?, now? }): { achievements, newlyUnlocked }` — pure incremental unlock checker returning only newly satisfied achievements.
- `equipTitle(titleId: AchievementId | string | null, database?, now?): Promise<EquipTitleResult>` — verifies the corresponding achievement is unlocked before equipping; pass `null` to unequip.
- `getEquippedTitle(profile): EquippedTitleInfo | null` — resolves active title `{ achievementId, title, badgeId }` if unlocked.
- `backfillAchievementsFromHistory(database?, now?): Promise<BackfillAchievementsResult>` — idempotently scans historical `reviews`, `cards`, `profile`, and `runState`, silently unlocking already-met achievements and returning `{ silent: true, backfilledCount, newlyUnlocked, profile }`.
- `recordAchievementProgress({ bestCombo?, ultimateBossCleared?, seenJokers?, ownedJokers?, now? }, database?): Promise<{ newlyUnlocked, profile }>` — persists non-review progress (run combo, Ultimate Boss clears, shop/owned Jokers) and returns newly unlocked achievements.

### 7.3 Collection & Codex Query (`src/core/collection.ts`)

- `getCollectionSummary(database?): Promise<CollectionSummary>` (and pure `buildCollectionSummary(...)`):
  - `achievements`: `{ items, unlockedCount, totalCount, completionRate, equippedTitle }`
  - `jokers`: `{ items: JokerCollectionEntry[], seenCount, ownedCount, totalCount, completionRate }`
  - `cards`: `{ crownCards, shinyCards, totalWords, crownCount, shinyCount, crownRate, shinyRate }`

### 7.4 Backup & Bidirectional Cloud Sync Compatibility (`src/db/backup.ts`, `src/db/cloudSync.ts`)

- `importBackupJson(jsonText, database?, now?)` normalizes legacy backups lacking M8 fields and automatically runs silent `backfillAchievementsFromHistory`, returning `{ wordsCount, cardsCount, reviewsCount, backfilledAchievementsCount }`.
- `mergeProfileForSync(local, remote)` & `mergeBackupPayloads(local, remote, now?)` & `bidirectionalSyncWithCloud(adapter, database?, now?)`:
  - Achievements: union of unlocked records, keeping the earlier `unlockedAt` timestamp.
  - `seenJokers` / `unlockedJokers`: set union.
  - `equippedTitleId`: keeps the side with the newer `equippedTitleUpdatedAt` (validated against merged unlocked achievements).

---

## 8. Learning Statistics & Mistake Notebook (M9: `src/core/stats.ts`, `src/core/mistakes.ts`)

All date windows strictly follow the `04:00 HKT` logical day rollover (`src/core/date.ts`) and exclude unscored `preview` events.

### 8.1 Learning Trend & Accuracy Breakdown (`src/core/stats.ts` & `src/core/engine.ts`)

- `getLearningTrend(days: 7 | 30, now?): Promise<LearningTrendResult>` (pure: `computeLearningTrend(reviews, days, now?)`)
  - Always returns `points.length === days` in ascending chronological order with zero-filled inactive days.
  - `DailyTrendPoint`: `{ day, totalReviews, uniqueWords, correctCount, directCorrectCount, hintCount, wrongCount, accuracy }` (`accuracy` is `number | null`, never `NaN`).
  - `summary`: `{ totalReviews, activeDays, avgPerActiveDay, overallAccuracy }`.
- `getAccuracyBreakdown(range: '7d' | '30d' | 'all', now?): Promise<AccuracyBreakdownResult>` (pure: `computeAccuracyBreakdown(reviews, range, now?)`)
  - Returns `overall` and `byMode` (`mcq`, `dictation`, `cloze`) with `{ attempts, correctCount, directCorrectCount, hintCount, wrongCount, accuracy }`.
  - `weakestMode`: lowest-accuracy mode among modes with `attempts >= 3`, or `null` if none qualify.

### 8.2 Mistake Leaderboard & One-Click Mistake Drill (`src/core/mistakes.ts` & `src/core/engine.ts`)

- `getMistakeLeaderboard(options?): Promise<MistakeEntry[]>` (pure: `computeMistakeLeaderboard(...)`)
  - Options: `{ range?: '7d' | '30d' | 'all'; tag?: string; limit?: number; onlyLeech?: boolean; excludeKnownSkipped?: boolean; now?: Date }` (`excludeKnownSkipped` defaults to `true`).
  - `MistakeEntry`: `{ wordId, headword, ipa, posList, zh, tags, mastery, example?, wrongCount, totalAttempts, wrongRate, lapses, lastWrongTs, wrongByMode, isLeech }`.
  - `isLeech`: `wrongCount >= 3 || lapses >= 4`.
  - Deterministic sort: `wrongCount DESC -> lapses DESC -> lastWrongTs DESC -> headword ASC`.
- `buildMistakeDrillQueue(options?): Promise<MistakeDrillQueueResult>` (pure: `buildMistakeDrillQueueFromData(...)`)
  - Options: `{ limit?: number; range?: '7d' | '30d' | 'all'; tag?: string; mode?: 'auto' | 'mcq' | 'dictation' | 'cloze'; onlyLeech?: boolean; now?: Date }` (`limit` defaults to `15`, `mode` defaults to `'auto'`).
  - In `'auto'` mode, picks each word's highest-wrong review mode, automatically falling back `cloze -> dictation` when `clozeSentence` or `clozeAnswer` is missing. Gracefully returns `{ items: [], entries: [] }` when no mistakes exist.
- Mistake Drill Answer Guardrail (`src/core/engine.ts`):
  - `recordAnswer({ ..., sessionType: 'mistake_drill' })` or `recordMistakeDrillAnswer(outcome)`:
    - Never writes duplicate FSRS logs, never distorts FSRS intervals, awards `0` XP, and never deducts XP or streak.

