import { read, utils } from 'xlsx';
import { gridToRawRows, type ImportOptions, type RawWordImportRow } from './wordImport';

/** Loaded only on demand in the app. A workbook can be previewed without parsing it twice. */
export function readSpreadsheet(data: ArrayBuffer | Uint8Array) {
  const workbook = read(data, {
    type: 'array',
    raw: true,
    codepage: 65001,
    cellHTML: false,
    cellFormula: false,
    bookVBA: false,
  });
  const names = workbook.SheetNames;
  function gridAt(index: number): string[][] {
    const name = names[index];
    if (!name || !workbook.Sheets[name]) return [];
    const rawGrid = utils.sheet_to_json<unknown[]>(workbook.Sheets[name], {
      header: 1,
      defval: '',
      blankrows: false,
      raw: false,
    });
    return rawGrid
      .map((row) => row.map((cell) => String(cell ?? '')))
      .filter((row) => row.some((cell) => cell.trim().length));
  }
  return { names, gridAt };
}

/** Stable, synchronous import API for callers that already have the file buffer. */
export function parseSpreadsheetBuffer(
  data: ArrayBuffer | Uint8Array,
  options: Pick<ImportOptions, 'columnMapping' | 'hasHeader'> = {},
): RawWordImportRow[] {
  return gridToRawRows(readSpreadsheet(data).gridAt(0), options);
}
