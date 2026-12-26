import { describe, expect, it } from 'vitest';
import { utils, write } from 'xlsx';
import {
  parseDelimitedText,
  parseSpreadsheetBuffer,
  mergeImportedWords,
  parseDelimitedGrid,
  gridToRawRows,
} from '../src/core/import';
import { readSpreadsheet } from '../src/core/spreadsheet';

describe('file and paste ingestion', () => {
  it('keeps quoted commas, tabs, newlines, double quotes and traditional headings', () => {
    const input =
      '\uFEFF單詞,釋義,詞性,例句,標籤,音標\r\n"steady","穩定,安定",adj.,"Say ""steady""\nagain.","甲|乙",/ˈstedi/';
    const rows = parseDelimitedText(input);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      headword: 'steady',
      zh: '穩定,安定',
      pos: 'adj.',
      example: 'Say "steady"\nagain.',
      tags: ['甲', '乙'],
      ipa: '/ˈstedi/',
    });
    expect(parseDelimitedText('plain,"a\tb"')[0].zh).toBe('a\tb');
    expect(() => parseDelimitedText('critique,"評論')).toThrow(/closing quote/);
  });
  it('does not shift a leading empty cell or mistake “term” for a header', () => {
    expect(parseDelimitedText('\t實驗\nsteady\t穩定')[0].headword).toBe('');
    const rows = parseDelimitedText('term\t學期\nsteady\t穩定');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ headword: 'term', zh: '學期' });
    expect(rows[1]).toMatchObject({ headword: 'steady', zh: '穩定' });
  });
  it('applies explicit mappings and permits ignoring a detected field', () => {
    const grid = parseDelimitedGrid('詞性,英文,釋義,音標\nn.,study,研究,ipa');
    expect(gridToRawRows(grid, { columnMapping: { ipa: -1 } })[0]).toMatchObject({
      pos: 'n.',
      headword: 'study',
      zh: '研究',
      ipa: undefined,
    });
  });
  it('selects a different sheet and keeps the public first-sheet API', () => {
    const book = utils.book_new();
    utils.book_append_sheet(
      book,
      utils.aoa_to_sheet([
        ['term', 'zh'],
        ['appear', '出現'],
      ]),
      'A',
    );
    utils.book_append_sheet(
      book,
      utils.aoa_to_sheet([
        ['cost', '成本'],
        ['free', '自由'],
      ]),
      'B',
    );
    const bytes = write(book, { bookType: 'xlsx', type: 'array' });
    const sheets = readSpreadsheet(bytes);
    expect(parseSpreadsheetBuffer(bytes)[0].headword).toBe('appear');
    expect(sheets.names).toEqual(['A', 'B']);
    expect(gridToRawRows(sheets.gridAt(1))[1]).toMatchObject({ headword: 'free', zh: '自由' });
  });
  it('prevents an ID collision from overwriting a word with its learning state', () => {
    expect(() =>
      mergeImportedWords([], parseDelimitedText('study,研究\nterm,學期'), {
        generateId: () => 'same',
      }),
    ).toThrow(/Duplicate/);
  });
});
