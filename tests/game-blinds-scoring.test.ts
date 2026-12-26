import { describe, expect, it } from 'vitest';
import { createEmptyCard, State } from 'ts-fsrs';
import { calcTargetScore, splitQueueIntoBlinds } from '../src/core/game/blinds';
import { evaluateHandScore, resolveCardEnhancement } from '../src/core/game/scoring';
import type { Card, QueueItem } from '../src/types';

function makeItems(count: number, mode: QueueItem['mode'] = 'mcq'): QueueItem[] {
  return Array.from({ length: count }, (_, i) => ({
    wordId: `w${i + 1}`,
    kind: mode === 'preview' ? 'new_preview' : 'due',
    mode,
  }));
}

function makeCrownCard(shiny = false): Card {
  return {
    wordId: 'crown_word',
    fsrs: {
      ...createEmptyCard(),
      state: State.Review,
      reps: 6,
      stability: 36,
      scheduled_days: 36,
    },
    lastLoggedDay: '2026-12-20',
    shiny,
    rarity: shiny ? 'legendary' : 'rare',
  };
}

describe('M2-M3 Blinds: dynamic 30/35/35 splitting, Quick Blind < 9, and targetScore', () => {
  it('merges queues with < 9 items into a single Quick Blind', () => {
    for (const count of [1, 5, 8]) {
      const blinds = splitQueueIntoBlinds(makeItems(count, 'mcq'));
      expect(blinds.length).toBe(1);
      expect(blinds[0].blindType).toBe('quick');
      expect(blinds[0].items.length).toBe(count);
      expect(blinds[0].targetScore).toBeGreaterThan(0);
    }
    expect(splitQueueIntoBlinds([])).toEqual([]);
  });

  it('splits queues with >= 9 items into 30% Small, 35% Big, 35% Boss preserving exact order and count', () => {
    const items = makeItems(20, 'dictation');
    const blinds = splitQueueIntoBlinds(items);
    expect(blinds.map((b) => b.blindType)).toEqual(['small', 'big', 'boss']);
    expect(blinds.map((b) => b.items.length)).toEqual([6, 7, 7]);
    expect(blinds.flatMap((b) => b.items.map((i) => i.wordId))).toEqual(items.map((i) => i.wordId));

    // Target score scales by blind tier and mode weight
    const mcqTarget = calcTargetScore(makeItems(5, 'mcq'), 'small');
    const dictTarget = calcTargetScore(makeItems(5, 'dictation'), 'small');
    const clozeTarget = calcTargetScore(makeItems(5, 'cloze'), 'small');
    expect(clozeTarget).toBeGreaterThan(dictTarget);
    expect(dictTarget).toBeGreaterThan(mcqTarget);

    // 1-word and 2-word MCQ blinds must remain achievable without Jokers
    expect(calcTargetScore(makeItems(1, 'mcq'), 'quick')).toBeLessThanOrEqual(10);
    expect(calcTargetScore(makeItems(1, 'mcq'), 'boss')).toBeLessThanOrEqual(10);
    expect(calcTargetScore(makeItems(2, 'mcq'), 'quick')).toBeLessThanOrEqual(20);
  });
});

describe('M2-M3 Scoring: Chips x Mult, Crown Foil/Polychrome, and left-to-right Jokers', () => {
  it('applies base chips, FSRS interval bonus, Crown Foil (+50C) / Polychrome (x1.5M), and returns step breakdown', () => {
    const foilCard = makeCrownCard(false);
    const polyCard = makeCrownCard(true);
    expect(resolveCardEnhancement(foilCard)).toBe('foil');
    expect(resolveCardEnhancement(polyCard)).toBe('polychrome');

    // Cloze (40C) + Foil (+50C) = 90C, combo 6 (+5M -> 6M), intervalDays = 0 -> 90 * 6 = 540
    const foilRes = evaluateHandScore({
      mode: 'cloze',
      correct: true,
      combo: 6,
      intervalDays: 0,
      card: foilCard,
      jokers: [],
    });
    expect(foilRes.finalChips).toBe(90);
    expect(foilRes.finalMult).toBe(6);
    expect(foilRes.totalScore).toBe(540);
    expect(foilRes.steps.map((s) => s.kind)).toEqual(['base', 'enhancement', 'combo']);

    // Polychrome on Dictation (25C) + interval 14d (+14C) + Scholar (+40C) = 79C; Mult = 1 * 1.5 = 1.5
    const polyRes = evaluateHandScore({
      mode: 'dictation',
      correct: true,
      combo: 1,
      intervalDays: 14,
      card: polyCard,
      jokers: ['scholar'],
    });
    expect(polyRes.finalChips).toBe(79);
    expect(polyRes.finalMult).toBe(1.5);
    expect(polyRes.totalScore).toBe(Math.round(79 * 1.5));
  });

  it('evaluates Jokers strictly left-to-right (order of +Mult vs xMult changes final score)', () => {
    // Dictation (25C), combo 5 (+4M -> base 5M):
    // Order A: phonetic (+3M -> 8M), then high_streak (x2M -> 16M) => 25 * 16 = 400
    const orderA = evaluateHandScore({
      mode: 'dictation',
      correct: true,
      combo: 5,
      intervalDays: 0,
      jokers: ['phonetic', 'high_streak'],
    });
    expect(orderA.finalMult).toBe(16);
    expect(orderA.totalScore).toBe(400);

    // Order B: high_streak (x2M -> 10M), then phonetic (+3M -> 13M) => 25 * 13 = 325
    const orderB = evaluateHandScore({
      mode: 'dictation',
      correct: true,
      combo: 5,
      intervalDays: 0,
      jokers: ['high_streak', 'phonetic'],
    });
    expect(orderB.finalMult).toBe(13);
    expect(orderB.totalScore).toBe(325);
  });

  it('triggers Etymology on Cloze and Safety Net on first wrong answer without ever deducting score', () => {
    const etymRes = evaluateHandScore({
      mode: 'cloze',
      correct: true,
      combo: 1,
      intervalDays: 0,
      jokers: ['etymology'],
    });
    expect(etymRes.finalChips).toBe(40);
    expect(etymRes.finalMult).toBe(1.5);
    expect(etymRes.totalScore).toBe(60);

    const wrongSaved = evaluateHandScore({
      mode: 'dictation',
      correct: false,
      combo: 4,
      jokers: ['safety_net'],
      safetyNetUsedInBlind: false,
    });
    expect(wrongSaved.totalScore).toBe(0);
    expect(wrongSaved.safetyNetTriggered).toBe(true);

    const wrongAlreadyUsed = evaluateHandScore({
      mode: 'dictation',
      correct: false,
      combo: 4,
      jokers: ['safety_net'],
      safetyNetUsedInBlind: true,
    });
    expect(wrongAlreadyUsed.totalScore).toBe(0);
    expect(wrongAlreadyUsed.safetyNetTriggered).toBe(false);
  });
});
