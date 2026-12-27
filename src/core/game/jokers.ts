import type { JokerDefinition, JokerId } from '../../types';

export const MAX_JOKER_SLOTS = 5;
export const SCHOLAR_MIN_INTERVAL_DAYS = 14;
export const HIGH_STREAK_MIN_COMBO = 5;

export const JOKER_CATALOG: Readonly<Record<JokerId, JokerDefinition>> = {
  phonetic: {
    id: 'phonetic',
    name: 'Phonetic Joker',
    shortBadge: '+3M',
    description: 'Dictation correct answers gain +3 Mult.',
    price: 5,
    sellValue: 2,
    requiredMode: 'dictation',
  },
  etymology: {
    id: 'etymology',
    name: 'Etymology Joker',
    shortBadge: '×1.5',
    description: 'Cloze correct answers gain ×1.5 Mult.',
    price: 6,
    sellValue: 3,
    requiredMode: 'cloze',
  },
  scholar: {
    id: 'scholar',
    name: 'Scholar Joker',
    shortBadge: '+40C',
    description: 'Correct reviews with FSRS interval ≥ 14 days gain +40 Chips.',
    price: 5,
    sellValue: 2,
  },
  safety_net: {
    id: 'safety_net',
    name: 'Safety Net',
    shortBadge: 'SAVE',
    description: 'Preserves your combo on the first wrong answer of each blind (FSRS still logs truthfully).',
    price: 4,
    sellValue: 2,
  },
  high_streak: {
    id: 'high_streak',
    name: 'High-Streak Joker',
    shortBadge: '×2',
    description: 'Correct answers at combo ≥ 5 gain ×2 Mult.',
    price: 7,
    sellValue: 3,
  },
};

export const ALL_JOKER_IDS: ReadonlyArray<JokerId> = [
  'phonetic',
  'etymology',
  'scholar',
  'safety_net',
  'high_streak',
];

export function isJokerId(value: string): value is JokerId {
  return Object.hasOwn(JOKER_CATALOG, value);
}

export function getJokerDefinition(id: JokerId): JokerDefinition {
  return JOKER_CATALOG[id];
}
