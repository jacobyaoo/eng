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
