import { addLogicalDays } from '../core/date';
import { isJokerId, MAX_JOKER_SLOTS } from '../core/game/jokers';
import { ACTIVE_RUN_ID } from '../core/game/planning';
import { isValidDuration, QUESTION_MODES, SAMPLE_COUNT } from '../core/studyTime';
import {
  DEFAULT_PROFILE_ID,
  type Card,
  type Profile,
  type QueueItem,
  type Review,
  type RunState,
  type Word,
} from '../types';
import type { BackupPayload } from './backup';

export const BACKUP_SCHEMA_VERSION = 1;

export class BackupValidationError extends Error {
  constructor(issue: string) {
    super('Invalid backup JSON: ' + issue + '.');
    this.name = 'BackupValidationError';
  }
}
function requireValid(condition: unknown, issue: string): asserts condition {
  if (!condition) throw new BackupValidationError(issue);
}
const record = (v: unknown) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === 'string';
const id = (v: unknown): v is string => text(v) && !!v.trim();
const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(text);
const count = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const amount = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const optionalBool = (v: unknown) => v === undefined || typeof v === 'boolean';
const optionalText = (v: unknown) => v === undefined || text(v);
const day = (v: unknown): v is string =>
  text(v) && /^\d{4}-\d{2}-\d{2}$/.test(v) && addLogicalDays(v, 0) === v;
const dateTime = (v: unknown): v is string =>
  text(v) && day(v.slice(0, 10)) && v[10] === 'T' && Number.isFinite(Date.parse(v));

function checkWords(words: Word[]) {
  const ids = new Set<string>();
  for (const word of words) {
    requireValid(
      record(word) && id(word.id) && !ids.has(word.id) && id(word.headword),
      'missing or duplicate word',
    );
    ids.add(word.id);
    requireValid(
      text(word.zh) &&
        text(word.ipa) &&
        amount(word.freqRank) &&
        [word.tags, word.posList, word.variants].every(strings) &&
        [word.extraExamples, word.clozeVariants].every((v) => v === undefined || strings(v)) &&
        [word.enDef, word.example, word.clozeSentence, word.clozeAnswer, word.audioUrl].every(
          optionalText,
        ),
      'invalid word fields',
    );
    requireValid(
      Array.isArray(word.senses) &&
        word.senses.every((s) => record(s) && text(s.pos) && text(s.zh) && optionalText(s.enDef)),
      'invalid word meanings',
    );
  }
  return ids;
}

function hydrateCards(cards: Card[], ids: Set<string>) {
  const seen = new Set<string>();
  requireValid(cards.length === ids.size, 'the word and card counts differ');
  return cards.map((card) => {
    requireValid(
      record(card) && ids.has(card.wordId) && !seen.has(card.wordId),
      'unknown or duplicate card',
    );
    seen.add(card.wordId);
    requireValid(
      (card.lastLoggedDay === null || day(card.lastLoggedDay)) &&
        optionalBool(card.starred) &&
        optionalBool(card.knownSkipped) &&
        typeof card.shiny === 'boolean' &&
        ['common', 'uncommon', 'rare', 'epic', 'legendary'].includes(card.rarity),
      'invalid card settings',
    );
    const f = card.fsrs;
    requireValid(
      record(f) && dateTime(f.due) && (f.last_review == null || dateTime(f.last_review)),
      'invalid review date',
    );
    requireValid(
      [0, 1, 2, 3].includes(f.state) &&
        [f.reps, f.lapses].every(count) &&
        [f.stability, f.difficulty, f.scheduled_days, f.elapsed_days].every(amount) &&
        f.difficulty <= 10,
      'invalid review schedule',
    );
    return {
      ...card,
      fsrs: {
        ...f,
        due: new Date(f.due),
        last_review: f.last_review == null ? undefined : new Date(f.last_review),
      },
    };
  });
}

function checkReviews(reviews: Review[], words: Set<string>) {
  const seen = new Set<string>();
  const tiers = ['Egg', 'Hatchling', 'Chick', 'Eagle', 'Crown'];
  for (const r of reviews) {
    requireValid(
      record(r) && id(r.id) && !seen.has(r.id) && words.has(r.wordId),
      'unknown or duplicate review',
    );
    seen.add(r.id);
    requireValid(
      day(r.day) &&
        count(r.ts) &&
        [1, 2, 3].includes(r.rating) &&
        ['mcq', 'dictation', 'cloze'].includes(r.mode),
      'invalid review',
    );
    requireValid(
      (r.xpEarned === undefined || count(r.xpEarned)) &&
        (r.durationMs === undefined || isValidDuration(r.durationMs)) &&
        optionalBool(r.becameShiny) &&
        [r.masteryBefore, r.masteryAfter].every((t) => t === undefined || tiers.includes(t)),
      'invalid review summary',
    );
  }
}

function checkProfile(p: Profile) {
  requireValid(
    record(p) &&
      p.id === DEFAULT_PROFILE_ID &&
      [p.xp, p.level, p.streak, p.freezeCards, p.dailyReviewCap].every(count) &&
      p.dailyReviewCap > 0 &&
      p.level > 0 &&
      strings(p.unlockedJokers) &&
      optionalBool(p.storagePersisted),
    'invalid profile',
  );
  requireValid(
    [p.paper4Start, p.paper4End, p.examDate, p.sprintStart].every(day) &&
      [p.lastCompletedDay, p.lastBackupDay, p.bossClearedDay].every((d) => d == null || day(d)) &&
      (p.lastFreezeGrantWeek == null ||
        (text(p.lastFreezeGrantWeek) && /^\d{4}-W\d{2}$/.test(p.lastFreezeGrantWeek))),
    'invalid calendar dates',
  );
  const s = p.settings;
  requireValid(
    record(s) &&
      amount(s.requestRetention) &&
      s.requestRetention > 0 &&
      s.requestRetention < 1 &&
      ['normal', 'fast', 'instant'].includes(s.animationSpeed) &&
      typeof s.customKeyboardFallback === 'boolean' &&
      typeof s.audioFallbackMode === 'boolean' &&
      optionalBool(s.vibrateOnMiss),
    'invalid study settings',
  );
  if (p.cloudBackup !== undefined) {
    const cloud = p.cloudBackup;
    requireValid(
      record(cloud) &&
        ['none', 'gist', 'kv'].includes(cloud.provider) &&
        (cloud.lastSyncTs === undefined || count(cloud.lastSyncTs)),
      'invalid sync metadata',
    );
    // Backups may contain timing metadata, never credentials or service URLs.
    p.cloudBackup = { provider: cloud.provider, lastSyncTs: cloud.lastSyncTs };
  }
  if (p.timings !== undefined) {
    requireValid(
      record(p.timings) &&
        Object.keys(p.timings).every((k) => QUESTION_MODES.some((mode) => mode === k)) &&
        Object.values(p.timings).every(
          (samples) =>
            Array.isArray(samples) &&
            samples.length <= SAMPLE_COUNT &&
            samples.every(isValidDuration),
        ),
      'invalid study timings',
    );
  }
}

function checkRun(run: RunState, ids: Set<string>) {
  const types = ['small', 'big', 'boss', 'quick'];
  const phases = ['playing', 'overtime', 'unmet', 'shop', 'completed'];
  const validItems = (items: QueueItem[]) =>
    Array.isArray(items) &&
    items.every(
      (i) =>
        record(i) &&
        ids.has(i.wordId) &&
        ['due', 'new_preview', 'new_delayed', 'practice'].includes(i.kind) &&
        QUESTION_MODES.includes(i.mode),
    );
  requireValid(
    record(run) &&
      run.id === ACTIVE_RUN_ID &&
      run.practiceMode === undefined &&
      id(run.seed) &&
      day(run.logicalDay) &&
      types.includes(run.blindType) &&
      !!run.phase &&
      phases.includes(run.phase),
    'invalid saved run',
  );
  requireValid(
    [run.ante, run.blindIndex, run.handsRemaining, run.gold, run.combo, run.bestCombo].every(
      count,
    ) &&
      [run.targetScore, run.currentScore].every(amount) &&
      [run.totalScore, run.wordsAnswered].every((n) => n === undefined || amount(n)) &&
      [run.isUltimateBoss, run.blindCleared, run.safetyNetUsedInBlind, run.overtimeActive].every(
        optionalBool,
      ) &&
      (run.bossTwist === undefined ||
        ['none', 'no_hints_bonus', 'spelling_focus'].includes(run.bossTwist)),
    'invalid run progress',
  );
  requireValid(
    strings(run.jokers) &&
      run.jokers.length <= MAX_JOKER_SLOTS &&
      run.jokers.every(isJokerId) &&
      strings(run.marked) &&
      run.marked.every((i) => ids.has(i)) &&
      (run.activeTagFilter === undefined || strings(run.activeTagFilter)),
    'invalid run inventory',
  );
  requireValid(
    validItems(run.batchQueue) &&
      Array.isArray(run.delayedNewQueue) &&
      run.delayedNewQueue.every((i) => record(i) && ids.has(i.wordId) && count(i.triggerAfter)) &&
      run.handsRemaining === run.batchQueue.length + run.delayedNewQueue.length,
    'missing cards in the saved queue',
  );
  const plans = run.blinds;
  requireValid(
    Array.isArray(plans) &&
      plans.every(
        (b, i) =>
          record(b) &&
          b.blindIndex === i &&
          types.includes(b.blindType) &&
          text(b.label) &&
          validItems(b.items) &&
          [b.targetScore, b.baseRewardGold, b.softClearGold].every(amount),
      ) &&
      (run.phase === 'completed' || !!plans[run.blindIndex]),
    'invalid blind plan',
  );
  requireValid(
    (run.phase === 'playing' || run.phase === 'overtime') === run.handsRemaining > 0,
    'saved queue does not match the run phase',
  );
  if (run.shop || run.phase === 'shop') {
    const shop = run.shop;
    requireValid(
      shop &&
        record(shop) &&
        strings(shop.offers) &&
        shop.offers.every(isJokerId) &&
        count(shop.rerollCost) &&
        count(shop.rerollCount),
      'invalid shop',
    );
  }
  if (run.report !== undefined) {
    const r = run.report;
    requireValid(
      record(r) &&
        [r.answered, r.correct, r.hinted, r.xp, r.newCrowns, r.newShinies].every(count) &&
        r.hinted <= r.answered &&
        validItems(r.misses) &&
        r.misses.length + r.correct === r.answered,
      'invalid run report',
    );
  }
}

/** Validate all tables and their links before opening a destructive transaction. */
export function parseBackupJson(json: string): BackupPayload {
  let p: BackupPayload;
  try {
    p = JSON.parse(json.replace(/^\uFEFF/, ''), (key, value: unknown) => {
      if (['__proto__', 'prototype', 'constructor'].includes(key))
        throw new Error('Unexpected key');
      return value;
    });
  } catch {
    throw new BackupValidationError('failed to parse JSON');
  }
  requireValid(record(p) && p.version === BACKUP_SCHEMA_VERSION, 'unsupported backup version');
  requireValid(dateTime(p.exportedAt) && day(p.logicalDay), 'invalid backup date');
  requireValid([p.words, p.cards, p.reviews].every(Array.isArray), 'missing tables');
  const ids = checkWords(p.words);
  const cards = hydrateCards(p.cards, ids);
  checkReviews(p.reviews, ids);
  checkProfile(p.profile);
  if (p.runState != null) checkRun(p.runState, ids);
  return { ...p, cards, runState: p.runState ?? null };
}
