import type { QuestionMode, Word } from '../types';

export interface McqOption {
  wordId: string;
  zh: string;
  posList: string[];
  isCorrect: boolean;
}

export interface McqQuestion {
  mode: 'mcq';
  wordId: string;
  headword: string;
  ipa: string;
  posList: string[];
  audioUrl?: string;
  options: McqOption[];
  correctWordId: string;
}

export interface DictationQuestion {
  mode: 'dictation';
  wordId: string;
  posList: string[];
  zh: string;
  ipa: string;
  audioUrl?: string;
  acceptedAnswers: string[];
  fallbackFrom?: 'cloze' | 'mcq';
}

export interface ClozeQuestion {
  mode: 'cloze';
  wordId: string;
  sentence: string;
  posList: string[];
  zh: string;
  ipa: string;
  audioUrl?: string;
  answer: string;
  acceptedAnswers: string[];
}

export interface PreviewQuestion {
  mode: 'preview';
  wordId: string;
  headword: string;
  ipa: string;
  posList: string[];
  zh: string;
  enDef?: string;
  example?: string;
  audioUrl?: string;
}

export type GeneratedQuestion =
  | PreviewQuestion
  | McqQuestion
  | DictationQuestion
  | ClozeQuestion;

/**
 * Normalizes a spelling input for grading:
 * - trims leading and trailing whitespace
 * - collapses consecutive internal whitespace to a single space (supports multi-word phrases/collocations)
 * - converts to lowercase
 */
export function normalizeSpelling(input: string): string {
  return input.normalize('NFKC').trim().replace(/[‘’ʼ]/g, "'").replace(/[‐‑–]/g, '-').replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Common UK <-> US spelling suffix / word normalizations so HKDSE learners
 * are not penalized for valid British vs American spelling differences.
 */
const UK_US_EXACT_EQUIVALENTS: ReadonlyArray<[string, string]> = [
  ['catalogue', 'catalog'],
  ['dialogue', 'dialog'],
  ['prologue', 'prolog'],
  ['monologue', 'monolog'],
  ['analogue', 'analog'],
  ['defence', 'defense'],
  ['offence', 'offense'],
  ['licence', 'license'],
  ['practise', 'practice'],
  ['pretence', 'pretense'],
  ['programme', 'program'],
  ['grey', 'gray'],
  ['tyre', 'tire'],
  ['cheque', 'check'],
  ['plough', 'plow'],
  ['mould', 'mold'],
  ['judgement', 'judgment'],
  ['acknowledgement', 'acknowledgment'],
  ['fulfil', 'fulfill'],
  ['skilful', 'skillful'],
  ['wilful', 'willful'],
  ['enrol', 'enroll'],
  ['instalment', 'installment'],
  ['aluminium', 'aluminum'],
  ['artefact', 'artifact'],
  ['manoeuvre', 'maneuver'],
  ['paediatric', 'pediatric'],
  ['oestrogen', 'estrogen'],
  ['anaemia', 'anemia'],
  ['foetus', 'fetus'],
  ['sceptical', 'skeptical'],
  ['sceptic', 'skeptic'],
  ['ageing', 'aging'],
  ['storey', 'story'],
  ['kerb', 'curb'],
  ['pyjamas', 'pajamas'],
  ['jewellery', 'jewelry'],
  ['counsellor', 'counselor'],
  ['counselling', 'counseling'],
  ['modelling', 'modeling'],
  ['modelled', 'modeled'],
  ['travelling', 'traveling'],
  ['travelled', 'traveled'],
  ['traveller', 'traveler'],
  ['cancelling', 'canceling'],
  ['cancelled', 'canceled'],
  ['labelling', 'labeling'],
  ['labelled', 'labeled'],
  ['quarrelling', 'quarreling'],
  ['quarrelled', 'quarreled'],
];

const UK_US_MAP = new Map<string, string>();
for (const [uk, us] of UK_US_EXACT_EQUIVALENTS) {
  UK_US_MAP.set(uk, us);
  UK_US_MAP.set(us, us);
}

/**
 * Canonicalizes a single token to a UK/US-neutral form for fuzzy UK/US equivalence checks.
 */
function canonicalizeUkUsToken(token: string): string {
  const exact = UK_US_MAP.get(token);
  if (exact) {
    return exact;
  }
  let s = token;
  // -our -> -or (colour -> color, behaviour -> behavior, favour -> favor, etc.; avoid short words like "four"/"hour"/"pour"/"sour")
  if (s.length > 4 && /(?:b|c|d|f|g|h|l|m|n|p|r|t|v)our(s|ed|ing|ful|less|able|ite)?$/.test(s)) {
    s = s.replace(/our(s|ed|ing|ful|less|able|ite)?$/, 'or$1');
  }
  // -ise/-ised/-ising/-isation -> -ize/-ized/-izing/-ization (organise -> organize, realise -> realize)
  if (s.length > 4 && /is(e|ed|es|ing|ation|ations)$/.test(s)) {
    s = s.replace(/is(e|ed|es|ing|ation|ations)$/, 'iz$1');
  }
  // -re -> -er (centre -> center, theatre -> theater, metre -> meter, fibre -> fiber, litre -> liter)
  if (s.length > 4 && /(?:cent|theat|met|fib|lit|calib|sombr|spect|meag|sab)re(s|d)?$/.test(s)) {
    s = s.replace(/re(s|d)?$/, 'er$1');
  }
  return s;
}

/**
 * Canonicalizes a phrase (word by word) for UK/US equivalence comparison.
 */
export function canonicalizeUkUsPhrase(input: string): string {
  const normalized = normalizeSpelling(input);
  if (!normalized) {
    return '';
  }
  return normalized
    .split(' ')
    .map((token) => canonicalizeUkUsToken(token))
    .join(' ');
}

/**
 * Grades a user's spelling answer against a list of accepted target answers.
 * Accepts:
 * - trimmed / collapsed whitespace (multi-word phrases)
 * - case-insensitive matches
 * - explicit variants
 * - standard UK/US spelling variants
 */
export function gradeSpelling(
  userInput: string,
  acceptedAnswers: ReadonlyArray<string>,
): boolean {
  const normalizedInput = normalizeSpelling(userInput);
  if (!normalizedInput) {
    return false;
  }
  const canonicalInput = canonicalizeUkUsPhrase(normalizedInput);

  for (const answer of acceptedAnswers) {
    const normalizedTarget = normalizeSpelling(answer);
    if (!normalizedTarget) {
      continue;
    }
    if (normalizedInput === normalizedTarget) {
      return true;
    }
    if (canonicalInput === canonicalizeUkUsPhrase(normalizedTarget)) {
      return true;
    }
  }
  return false;
}

/**
 * Extracts normalized Chinese meaning tokens from a word to detect meaning collisions in MCQ distractors.
 */
function extractZhTokens(word: Word): Set<string> {
  const tokens = new Set<string>();
  const rawSources: string[] = [word.zh, ...word.senses.map((s) => s.zh)];
  for (const raw of rawSources) {
    if (!raw) continue;
    // Remove leading POS markers like "n. ", "v. " if present in combined zh
    const stripped = raw.replace(/\b[a-z]+\.\s*/gi, '');
    const parts = stripped.split(/[;；,，、/|]+/);
    for (const part of parts) {
      const cleaned = part.trim().toLowerCase();
      if (cleaned) {
        tokens.add(cleaned);
      }
    }
  }
  return tokens;
}

function hasZhOverlap(a: Word, b: Word): boolean {
  if (a.zh.trim().toLowerCase() === b.zh.trim().toLowerCase()) {
    return true;
  }
  const tokensA = extractZhTokens(a);
  const tokensB = extractZhTokens(b);
  for (const token of tokensA) {
    if (tokensB.has(token)) {
      return true;
    }
  }
  return false;
}

function hasPosOverlap(a: Word, b: Word): boolean {
  if (a.posList.length === 0 || b.posList.length === 0) {
    return false;
  }
  const setA = new Set(a.posList.map((p) => p.trim().toLowerCase()).filter(Boolean));
  return b.posList.some((p) => setA.has(p.trim().toLowerCase()));
}

function shuffleWithRng<T>(items: T[], rng: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

/**
 * Generates a 4-option MCQ question with 3-tier distractor fallback:
 * - Tier 1: posList intersects target.posList AND zh does not overlap
 * - Tier 2: any POS AND zh does not overlap
 * - Tier 3: any other word in the wordbank
 * Guarantees 4 options in any wordbank with >= 4 words (e.g. 20-word small banks).
 */
export function generateMcqQuestion(
  target: Word,
  allWords: ReadonlyArray<Word>,
  rng: () => number = Math.random,
  distinctMeanings = false,
): McqQuestion {
  const targetNorm = normalizeSpelling(target.headword);
  const candidates = allWords.filter(
    (w) => w.id !== target.id && normalizeSpelling(w.headword) !== targetNorm,
  );

  const tier1: Word[] = [];
  const tier2: Word[] = [];
  const tier3: Word[] = [];

  for (const cand of candidates) {
    const zhClash = hasZhOverlap(target, cand);
    const posMatch = hasPosOverlap(target, cand);
    if (posMatch && !zhClash) {
      tier1.push(cand);
    } else if (!zhClash) {
      tier2.push(cand);
    } else {
      tier3.push(cand);
    }
  }

  const chosen: Word[] = [];
  const chosenIds = new Set<string>([target.id]);

  // Preserve the legacy generator for callers needing four raw options. The
  // study UI asks for fewer options when the other meanings are ambiguous.
  const pickFromTier = (pool: Word[]) => {
    for (const cand of shuffleWithRng(pool, rng)) {
      if (chosen.length >= 3) break;
      if (distinctMeanings && (!cand.zh.trim() || chosen.some(w=>hasZhOverlap(w,cand)))) continue;
      if (!chosenIds.has(cand.id)) {
        chosen.push(cand);
        chosenIds.add(cand.id);
      }
    }
  };

  pickFromTier(tier1);
  pickFromTier(tier2);
  if (!distinctMeanings) pickFromTier(tier3);

  const options: McqOption[] = shuffleWithRng(
    [
      {
        wordId: target.id,
        zh: target.zh,
        posList: [...target.posList],
        isCorrect: true,
      },
      ...chosen.map((w) => ({
        wordId: w.id,
        zh: w.zh,
        posList: [...w.posList],
        isCorrect: false,
      })),
    ],
    rng,
  );

  return {
    mode: 'mcq',
    wordId: target.id,
    headword: target.headword,
    ipa: target.ipa,
    posList: [...target.posList],
    audioUrl: target.audioUrl,
    options,
    correctWordId: target.id,
  };
}

/**
 * Generates a Dictation question carrying `posList` and `zh` to eliminate homophone ambiguity.
 */
export function generateDictationQuestion(
  word: Word,
  fallbackFrom?: 'cloze' | 'mcq',
): DictationQuestion {
  const acceptedAnswers = Array.from(
    new Set([word.headword, ...word.variants].map((s) => s.trim()).filter(Boolean)),
  );
  return {
    mode: 'dictation',
    wordId: word.id,
    posList: [...word.posList],
    zh: word.zh,
    ipa: word.ipa,
    audioUrl: word.audioUrl,
    acceptedAnswers,
    ...(fallbackFrom ? { fallbackFrom } : {}),
  };
}

export function hasCloze(word:Word) {
  return !!word.clozeAnswer?.trim() && /_{2,}/.test(word.clozeSentence??'');
}

/**
 * Generates a Cloze question strictly from precomputed `clozeSentence`, `clozeAnswer`, and `clozeVariants`
 * (never performs runtime stem replacement).
 * Automatically falls back to Dictation if `clozeSentence` or `clozeAnswer` is missing.
 */
export function generateClozeQuestion(word: Word): ClozeQuestion | DictationQuestion {
  const sentence = word.clozeSentence?.trim();
  const answer = word.clozeAnswer?.trim();
  if (!sentence || !answer || !hasCloze(word)) {
    return generateDictationQuestion(word, 'cloze');
  }

  const acceptedAnswers = Array.from(
    new Set([answer, ...(word.clozeVariants ?? [])].map((s) => s.trim()).filter(Boolean)),
  );

  return {
    mode: 'cloze',
    wordId: word.id,
    sentence,
    posList: [...word.posList],
    zh: word.zh,
    ipa: word.ipa,
    audioUrl: word.audioUrl,
    answer,
    acceptedAnswers,
  };
}

/**
 * Generates a Preview card for unscored first sight of a new word.
 */
export function generatePreviewQuestion(word: Word): PreviewQuestion {
  return {
    mode: 'preview',
    wordId: word.id,
    headword: word.headword,
    ipa: word.ipa,
    posList: [...word.posList],
    zh: word.zh,
    enDef: word.enDef,
    example: word.example,
    audioUrl: word.audioUrl,
  };
}

/**
 * Unified question generator dispatching by mode.
 */
export function generateQuestion(
  mode: QuestionMode,
  target: Word,
  allWords: ReadonlyArray<Word>,
  rng: () => number = Math.random,
): GeneratedQuestion {
  switch (mode) {
    case 'preview':
      return generatePreviewQuestion(target);
    case 'mcq': {
      const question=generateMcqQuestion(target,allWords,rng,true);
      if (!target.zh.trim() || question.options.length < 2) return generateDictationQuestion(target,'mcq');
      return question;
    }
    case 'dictation':
      return generateDictationQuestion(target);
    case 'cloze':
      return generateClozeQuestion(target);
  }
}

/**
 * Grades a user's answer for any generated question.
 * - For MCQ: checks selected option wordId === question.correctWordId
 * - For Dictation / Cloze: uses `gradeSpelling` (whitespace normalization, case-insensitive, variants, UK/US)
 * - For Preview: always returns true (unscored)
 */
export function gradeQuestionAnswer(question: GeneratedQuestion, userAnswer: string): boolean {
  switch (question.mode) {
    case 'preview':
      return true;
    case 'mcq':
      return userAnswer === question.correctWordId;
    case 'dictation':
    case 'cloze':
      return gradeSpelling(userAnswer, question.acceptedAnswers);
  }
}
