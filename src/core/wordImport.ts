import type { Word, WordSense } from '../types';

export type ImportField =
  | 'headword'
  | 'pos'
  | 'zh'
  | 'enDef'
  | 'ipa'
  | 'example'
  | 'extraExamples'
  | 'clozeSentence'
  | 'clozeAnswer'
  | 'clozeVariants'
  | 'variants'
  | 'audioUrl'
  | 'freqRank'
  | 'tags';

/**
 * Maps canonical ImportField names to source column header names or 0-based column indices.
 */
export type ColumnMapping = Partial<Record<ImportField, string | number>>;

export interface ImportOptions {
  /** Optional explicit column mapping. Auto-detected from headers when omitted. */
  columnMapping?: ColumnMapping;
  /** Batch tags applied to every imported word. */
  batchTags?: string[];
  /** Explicit delimiter for pasted text ('\t' or ','). Auto-detected if omitted. */
  delimiter?: '\t' | ',';
  /** Whether the first row of pasted text is a header row. Auto-detected if omitted. */
  hasHeader?: boolean;
  /** Optional deterministic ID generator (defaults to stable slug/UUID). */
  generateId?: (normalizedKey: string, index: number) => string;
}

export interface RawWordImportRow {
  headword: string;
  pos?: string;
  zh?: string;
  enDef?: string;
  ipa?: string;
  example?: string;
  extraExamples?: string[];
  clozeSentence?: string;
  clozeAnswer?: string;
  clozeVariants?: string[];
  variants?: string[];
  audioUrl?: string;
  freqRank?: number;
  tags?: string[];
}

export interface ImportMergeResult {
  /** Words to upsert into storage (both newly created and losslessly merged existing words). */
  wordsToUpsert: Word[];
  /** Newly created words (caller should create initial FSRS cards for these). */
  createdWords: Word[];
  /** Existing words that were losslessly merged (existing FSRS cards MUST be preserved). */
  mergedWords: Word[];
  /** Number of rows skipped due to empty headword. */
  skippedRows: number;
}

const HEADER_ALIASES: Record<ImportField, string[]> = {
  headword: [
    'headword',
    'word',
    'term',
    'phrase',
    'vocab',
    'vocabulary',
    'english',
    '单词',
    '词条',
    '單詞',
    '詞條',
    '英文',
    '詞語',
    '词语',
    '英語',
    '英语',
  ],
  pos: ['pos', 'poslist', 'partofspeech', 'part_of_speech', 'part of speech', '词性', '詞性'],
  zh: [
    'zh',
    'chinese',
    'meaning',
    'definition',
    'def',
    'translation',
    '中文',
    '释义',
    '釋義',
    '意思',
    '中文释义',
    '中文釋義',
    '字義',
    '字义',
  ],
  enDef: ['endef', 'en_def', 'englishdef', 'english_definition', '英文释义', '英文釋義'],
  ipa: ['ipa', 'phonetic', 'pronunciation', '音标', '音標'],
  example: ['example', 'sentence', '例句'],
  extraExamples: ['extraexamples', 'extra_examples', 'moreexamples', '扩展例句', '擴展例句'],
  clozeSentence: ['clozesentence', 'cloze_sentence', 'cloze', '填空句'],
  clozeAnswer: ['clozeanswer', 'cloze_answer', '填空答案'],
  clozeVariants: ['clozevariants', 'cloze_variants', '填空变体', '填空變體'],
  variants: ['variants', 'spellingvariants', 'aliases', '变体', '變體'],
  audioUrl: ['audiourl', 'audio_url', 'audio', '音频', '音頻'],
  freqRank: ['freqrank', 'freq_rank', 'rank', 'frequency', '词频', '詞頻'],
  tags: [
    'tags',
    'tag',
    'category',
    'unit',
    'label',
    '标签',
    '標籤',
    '單元',
    '单元',
    '主題',
    '主题',
  ],
};

/**
 * Normalizes a headword for display: trims leading/trailing whitespace and collapses
 * consecutive internal whitespace to a single space (preserves case for proper nouns/acronyms).
 */
export function normalizeHeadwordDisplay(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

/**
 * Normalizes a headword into a canonical matching key: lowercased + collapsed spaces.
 */
export function normalizeHeadwordKey(raw: string): string {
  return normalizeHeadwordDisplay(raw).toLowerCase();
}

function dedupeStrings(items: ReadonlyArray<string>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of items) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(trimmed);
    }
  }
  return result;
}

function splitListCell(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(/[;|,，、/]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function splitExampleListCell(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(/[|\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Builds a clean display `zh` string from merged `senses`.
 */
export function formatZhFromSenses(senses: ReadonlyArray<WordSense>, fallbackZh = ''): string {
  if (senses.length === 0) {
    return fallbackZh.trim();
  }
  const parts: string[] = [];
  const seen = new Set<string>();
  for (const sense of senses) {
    const zh = sense.zh.trim();
    if (!zh) continue;
    const pos = sense.pos.trim();
    const label = pos ? `${pos} ${zh}` : zh;
    const key = label.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      parts.push(label);
    }
  }
  return parts.length > 0 ? parts.join('；') : fallbackZh.trim();
}

function mergeSenses(
  existing: ReadonlyArray<WordSense>,
  incoming: ReadonlyArray<WordSense>,
): WordSense[] {
  const result: WordSense[] = existing.map((s) => ({ ...s }));
  const keyOf = (s: WordSense) => `${s.pos.trim().toLowerCase()}::${s.zh.trim().toLowerCase()}`;
  const seen = new Map<string, number>();
  result.forEach((s, idx) => seen.set(keyOf(s), idx));

  for (const inc of incoming) {
    const zh = inc.zh.trim();
    if (!zh) continue;
    const normalized: WordSense = {
      pos: inc.pos.trim(),
      zh,
      ...(inc.enDef?.trim() ? { enDef: inc.enDef.trim() } : {}),
    };
    const key = keyOf(normalized);
    const existingIdx = seen.get(key);
    if (existingIdx !== undefined) {
      if (!result[existingIdx].enDef && normalized.enDef) {
        result[existingIdx] = { ...result[existingIdx], enDef: normalized.enDef };
      }
    } else {
      seen.set(key, result.length);
      result.push(normalized);
    }
  }
  return result;
}

/**
 * Losslessly merges an incoming word row into an existing Word record:
 * - Preserves `existing.id` (so linked Card FSRS progress is never reset)
 * - Merges & deduplicates posList, tags, variants, clozeVariants
 * - Appends new senses and refreshes `zh`
 * - Appends new examples to `extraExamples` and backfills missing example / clozeSentence /
 *   clozeAnswer / ipa / audioUrl / enDef
 */
export function mergeWordRecord(
  existing: Word,
  incoming: RawWordImportRow,
  batchTags: ReadonlyArray<string> = [],
): Word {
  const incomingPosList = splitListCell(incoming.pos);
  const incomingZh = incoming.zh?.trim() ?? '';
  const incomingSenses: WordSense[] = [];

  if (incomingZh) {
    if (incomingPosList.length > 0) {
      for (const pos of incomingPosList) {
        incomingSenses.push({
          pos,
          zh: incomingZh,
          ...(incoming.enDef?.trim() ? { enDef: incoming.enDef.trim() } : {}),
        });
      }
    } else {
      incomingSenses.push({
        pos: '',
        zh: incomingZh,
        ...(incoming.enDef?.trim() ? { enDef: incoming.enDef.trim() } : {}),
      });
    }
  }

  const mergedSenses = mergeSenses(existing.senses, incomingSenses);
  const mergedPosList = dedupeStrings([
    ...existing.posList,
    ...incomingPosList,
    ...mergedSenses.map((s) => s.pos),
  ]);
  const mergedTags = dedupeStrings([...existing.tags, ...(incoming.tags ?? []), ...batchTags]);
  const mergedVariants = dedupeStrings([...existing.variants, ...(incoming.variants ?? [])]);
  const mergedClozeVariants = dedupeStrings([
    ...(existing.clozeVariants ?? []),
    ...(incoming.clozeVariants ?? []),
  ]);

  // Backfill primary example if missing, otherwise collect additional examples into extraExamples
  const incomingExample = incoming.example?.trim();
  const primaryExample = existing.example?.trim() || incomingExample || undefined;

  const extraPool: string[] = [...(existing.extraExamples ?? [])];
  if (
    incomingExample &&
    primaryExample &&
    incomingExample.toLowerCase() !== primaryExample.toLowerCase()
  ) {
    extraPool.push(incomingExample);
  }
  for (const ex of incoming.extraExamples ?? []) {
    const cleaned = ex.trim();
    if (cleaned && (!primaryExample || cleaned.toLowerCase() !== primaryExample.toLowerCase())) {
      extraPool.push(cleaned);
    }
  }
  const mergedExtraExamples = dedupeStrings(extraPool);

  const refreshedZh = formatZhFromSenses(mergedSenses, existing.zh || incomingZh);

  return {
    ...existing,
    variants: mergedVariants,
    posList: mergedPosList,
    senses: mergedSenses,
    zh: refreshedZh,
    enDef: existing.enDef?.trim() || incoming.enDef?.trim() || undefined,
    ipa: existing.ipa?.trim() || incoming.ipa?.trim() || '',
    example: primaryExample,
    extraExamples: mergedExtraExamples.length > 0 ? mergedExtraExamples : undefined,
    clozeSentence: existing.clozeSentence?.trim() || incoming.clozeSentence?.trim() || undefined,
    clozeAnswer: existing.clozeAnswer?.trim() || incoming.clozeAnswer?.trim() || undefined,
    clozeVariants: mergedClozeVariants.length > 0 ? mergedClozeVariants : undefined,
    audioUrl: existing.audioUrl?.trim() || incoming.audioUrl?.trim() || undefined,
    freqRank:
      existing.freqRank > 0
        ? existing.freqRank
        : incoming.freqRank && incoming.freqRank > 0
          ? incoming.freqRank
          : existing.freqRank,
    tags: mergedTags,
  };
}

function createWordFromRow(
  row: RawWordImportRow,
  id: string,
  batchTags: ReadonlyArray<string>,
  fallbackFreqRank: number,
): Word {
  const headword = normalizeHeadwordDisplay(row.headword);
  const posList = dedupeStrings(splitListCell(row.pos));
  const zh = row.zh?.trim() ?? '';
  const senses: WordSense[] = [];
  if (zh) {
    if (posList.length > 0) {
      for (const pos of posList) {
        senses.push({
          pos,
          zh,
          ...(row.enDef?.trim() ? { enDef: row.enDef.trim() } : {}),
        });
      }
    } else {
      senses.push({
        pos: '',
        zh,
        ...(row.enDef?.trim() ? { enDef: row.enDef.trim() } : {}),
      });
    }
  }

  const example = row.example?.trim() || undefined;
  const extraExamples = dedupeStrings(
    (row.extraExamples ?? []).filter(
      (ex) => !example || ex.trim().toLowerCase() !== example.toLowerCase(),
    ),
  );
  const clozeVariants = dedupeStrings(row.clozeVariants ?? []);

  return {
    id,
    headword,
    variants: dedupeStrings(row.variants ?? []),
    posList,
    senses,
    zh: formatZhFromSenses(senses, zh),
    enDef: row.enDef?.trim() || undefined,
    ipa: row.ipa?.trim() || '',
    example,
    extraExamples: extraExamples.length > 0 ? extraExamples : undefined,
    clozeSentence: row.clozeSentence?.trim() || undefined,
    clozeAnswer: row.clozeAnswer?.trim() || undefined,
    clozeVariants: clozeVariants.length > 0 ? clozeVariants : undefined,
    audioUrl: row.audioUrl?.trim() || undefined,
    freqRank: row.freqRank && row.freqRank > 0 ? row.freqRank : fallbackFreqRank,
    tags: dedupeStrings([...(row.tags ?? []), ...batchTags]),
  };
}

/**
 * Merges a batch of parsed rows against existing words in the database.
 * - Matches by lowercased + space-normalized headword
 * - Deduplicates multiple rows with the same headword within the same import batch as well
 * - Never discards polysemous duplicates and never resets existing word IDs / FSRS cards
 */
export function mergeImportedWords(
  existingWords: ReadonlyArray<Word>,
  incomingRows: ReadonlyArray<RawWordImportRow>,
  options: Pick<ImportOptions, 'batchTags' | 'generateId'> = {},
): ImportMergeResult {
  const batchTags = options.batchTags ?? [];
  const byKey = new Map<string, Word>();
  const existingKeys = new Set<string>();
  const usedIds = new Set<string>();

  for (const word of existingWords) {
    const key = normalizeHeadwordKey(word.headword);
    byKey.set(key, word);
    existingKeys.add(key);
    usedIds.add(word.id);
  }

  const createdKeys = new Set<string>();
  const mergedExistingKeys = new Set<string>();
  let skippedRows = 0;
  let newCounter = 0;

  for (let i = 0; i < incomingRows.length; i += 1) {
    const row = incomingRows[i];
    const normalizedDisplay = normalizeHeadwordDisplay(row.headword ?? '');
    if (!normalizedDisplay) {
      skippedRows += 1;
      continue;
    }

    const key = normalizeHeadwordKey(normalizedDisplay);
    const current = byKey.get(key);

    if (current) {
      const merged = mergeWordRecord(current, { ...row, headword: normalizedDisplay }, batchTags);
      byKey.set(key, merged);
      if (existingKeys.has(key)) {
        mergedExistingKeys.add(key);
      }
    } else {
      newCounter += 1;
      let id = options.generateId
        ? options.generateId(key, newCounter)
        : `word_${key.replace(/[^a-z0-9]+/g, '_')}_${Date.now()}_${newCounter}`;
      if (!options.generateId && usedIds.has(id)) {
        const prefix = id;
        let suffix = 0;
        while (usedIds.has(id)) id = prefix + '_' + ++suffix;
      }
      if (!id || usedIds.has(id)) throw new Error('Duplicate or missing word ID.');
      usedIds.add(id);
      const created = createWordFromRow(
        { ...row, headword: normalizedDisplay },
        id,
        batchTags,
        existingWords.length + newCounter,
      );
      byKey.set(key, created);
      createdKeys.add(key);
    }
  }

  const createdWords = Array.from(createdKeys).map((k) => byKey.get(k)!);
  const mergedWords = Array.from(mergedExistingKeys).map((k) => byKey.get(k)!);
  const wordsToUpsert = [...mergedWords, ...createdWords];

  return {
    wordsToUpsert,
    createdWords,
    mergedWords,
    skippedRows,
  };
}

/**
 * Parses RFC4180-style delimited text (Tab or Comma) into a 2D string grid.
 */
export function parseDelimitedGrid(text: string, delimiter?: '\t' | ','): string[][] {
  // Preserve leading tabs and commas. Trimming the input would shift empty columns.
  text = text.replace(/^\uFEFF/, '');
  delimiter ??= detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && !cell.trim()) {
      cell = '';
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (inQuotes) throw new Error('A quoted cell is missing its closing quote.');
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows.filter((r) => r.some((c) => c.trim().length > 0));
}

function detectDelimiter(input: string): '\t' | ',' {
  let quoted = false;
  let seen = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '"') {
      if (quoted && input[i + 1] === '"') i++;
      else quoted = !quoted;
    } else if (!quoted && ch === '\t') return '\t';
    else if (!quoted && (ch === '\n' || ch === '\r') && seen) break;
    if (ch.trim()) seen = true;
  }
  return ',';
}

export function detectHeaderField(headerCell: string): ImportField | null {
  const normalized = headerCell
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  for (const [field, aliases] of Object.entries(HEADER_ALIASES) as Array<[ImportField, string[]]>) {
    if (aliases.some((alias) => alias.replace(/[\s_-]+/g, '') === normalized)) {
      return field;
    }
  }
  return null;
}

function resolveIndexMapping(
  headers: string[] | null,
  explicitMapping?: ColumnMapping,
): Partial<Record<ImportField, number>> {
  const result: Partial<Record<ImportField, number>> = {};

  if (headers) {
    headers.forEach((h, idx) => {
      const detected = detectHeaderField(h);
      if (detected && result[detected] === undefined) {
        result[detected] = idx;
      }
    });
  } else {
    // Positional fallback when there is no header row: headword, pos, zh, example, tags
    result.headword = 0;
    result.pos = 1;
    result.zh = 2;
    result.example = 3;
    result.tags = 4;
  }

  if (explicitMapping) {
    for (const [field, selector] of Object.entries(explicitMapping) as Array<
      [ImportField, string | number | undefined]
    >) {
      if (typeof selector === 'number') {
        result[field] = selector;
      } else if (typeof selector === 'string' && headers) {
        const targetNorm = selector.trim().toLowerCase();
        const foundIdx = headers.findIndex((h) => h.trim().toLowerCase() === targetNorm);
        if (foundIdx !== -1) {
          result[field] = foundIdx;
        }
      }
    }
  }

  if (result.headword === undefined) {
    result.headword = 0;
  }

  return result;
}

export function hasColumnHeader(grid: string[][]) {
  const fields = grid[0]?.map(detectHeaderField).filter(Boolean) ?? [];
  // An English word like “term” in a two-column list should not silently disappear.
  return fields.length >= 2 || (grid[0]?.length === 1 && fields[0] === 'headword');
}

export function defaultColumnMapping(grid: string[][], hasHeader: boolean) {
  if (!hasHeader && grid.every((row) => row.length <= 2)) return { headword: 0, zh: 1 };
  if (hasHeader) return resolveIndexMapping(grid[0] ?? []);
  const width = grid.reduce((n, row) => Math.max(n, row.length), 0);
  return Object.fromEntries(
    Object.entries(resolveIndexMapping(null)).filter(([, index]) => index < width),
  );
}

export function gridToRawRows(
  grid: string[][],
  options: Pick<ImportOptions, 'columnMapping' | 'hasHeader'> = {},
): RawWordImportRow[] {
  if (grid.length === 0) {
    return [];
  }

  const hasHeader = options.hasHeader ?? hasColumnHeader(grid);
  const dataRows = hasHeader ? grid.slice(1) : grid;
  const idxMap: Partial<Record<ImportField, number>> = hasHeader
    ? resolveIndexMapping(grid[0], options.columnMapping)
    : {
        ...defaultColumnMapping(grid, false),
        ...Object.fromEntries(
          Object.entries(options.columnMapping ?? {}).filter(
            ([, index]) => typeof index === 'number',
          ),
        ),
      };

  const getCell = (row: string[], field: ImportField): string | undefined => {
    const idx = idxMap[field];
    if (idx === undefined || idx < 0 || idx >= row.length) {
      return undefined;
    }
    const val = row[idx]?.trim();
    return val ? val : undefined;
  };

  return dataRows.map((row) => {
    const freqRaw = getCell(row, 'freqRank');
    const freqParsed = freqRaw ? Number(freqRaw) : undefined;
    return {
      headword: getCell(row, 'headword') ?? '',
      pos: getCell(row, 'pos'),
      zh: getCell(row, 'zh'),
      enDef: getCell(row, 'enDef'),
      ipa: getCell(row, 'ipa'),
      example: getCell(row, 'example'),
      extraExamples: splitExampleListCell(getCell(row, 'extraExamples')),
      clozeSentence: getCell(row, 'clozeSentence'),
      clozeAnswer: getCell(row, 'clozeAnswer'),
      clozeVariants: splitListCell(getCell(row, 'clozeVariants')),
      variants: splitListCell(getCell(row, 'variants')),
      audioUrl: getCell(row, 'audioUrl'),
      freqRank: freqParsed && Number.isFinite(freqParsed) ? freqParsed : undefined,
      tags: splitListCell(getCell(row, 'tags')),
    };
  });
}

/**
 * Parses pasted Tab- or Comma-separated text into RawWordImportRow[].
 */
export function parseDelimitedText(
  text: string,
  options: Pick<ImportOptions, 'columnMapping' | 'delimiter' | 'hasHeader'> = {},
): RawWordImportRow[] {
  return gridToRawRows(parseDelimitedGrid(text, options.delimiter), options);
}
