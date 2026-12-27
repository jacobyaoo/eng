import { tr } from '../i18n';
import { useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  defaultColumnMapping,
  gridToRawRows,
  hasColumnHeader,
  mergeImportedWords,
  parseDelimitedGrid,
  type ImportField,
  type ColumnMapping,
  type RawWordImportRow,
} from '../core/wordImport';
import type { Word } from '../types';
import { importRowsIntoDatabase } from '../db/database';
import { Icon, Sprite } from '../components/Art';
import '../styles/import.css';

const fields: Record<ImportField, string> = {
  headword: 'English word',
  zh: 'Chinese meaning',
  pos: 'Part of speech',
  example: 'Example',
  tags: 'Tags',
  ipa: 'Pronunciation (IPA)',
  enDef: 'English definition',
  variants: 'Other spellings',
  clozeSentence: 'Cloze sentence',
  clozeAnswer: 'Cloze answer',
  clozeVariants: 'Cloze variants',
  extraExamples: 'More examples',
  audioUrl: 'Audio URL',
  freqRank: 'Frequency rank',
};
const keys = Object.keys(fields) as ImportField[];
const example =
  'headword,zh,pos,example,tags\nconserve,保護,v.,We must conserve water.,Environment\nrenewable,可再生的,adj.,Solar power is renewable.,Energy';
type Workbook = ReturnType<typeof import('../core/spreadsheet').readSpreadsheet>;
type Source = {
  title: string;
  workbook?: Workbook;
  sheet: number;
  grid: string[][];
  columns: string[];
  header: boolean;
  map: ColumnMapping;
};
function inspect(title: string, grid: string[][], workbook?: Workbook, sheet = 0): Source {
  if (!grid.length && !workbook) throw new Error('Empty file');
  const header = hasColumnHeader(grid);
  const width = grid.reduce((n, row) => Math.max(n, row.length), 0);
  const columns = Array.from({ length: width }, (_, j) => grid[0]?.[j]?.trim() ?? '');
  return { title, workbook, sheet, grid, columns, header, map: defaultColumnMapping(grid, header) };
}
function parseTags(value: string) {
  return value
    .split(/[,，;；|、]/)
    .map((t) => t.trim())
    .filter(Boolean);
}
function describe(rows: RawWordImportRow[], words: Word[]) {
  const merged = mergeImportedWords(words, rows);
  const created = merged.createdWords.length;
  const skipped = merged.skippedRows;
  const duplicates = rows.length - created - skipped;
  const missing = merged.wordsToUpsert.filter((w) => !w.zh).length;
  return { created, skipped, duplicates, missing, examples: merged.wordsToUpsert.slice(0, 3) };
}
function Summary({ data }: { data: ReturnType<typeof describe> }) {
  return (
    <div className="import-counts" aria-live="polite">
      <div>
        <b>{data.created}</b>
        {tr('New words')}
      </div>
      <div>
        <b>{data.duplicates}</b>
        {tr('Merged rows')}
      </div>
      <div>
        <b>{data.skipped}</b>
        {tr('Skipped')}
      </div>
    </div>
  );
}
interface Props {
  refresh: () => Promise<void>;
  bank: () => void;
  words: Word[];
}
export default function ImportPage({ refresh, bank, words }: Props) {
  const [text, setText] = useState('');
  const [source, setSource] = useState<Source>();
  const [tags, setTags] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const [busy, setBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const previewSection = useRef<HTMLElement>(null);
  const [single, setSingle] = useState(false);
  const [entry, setEntry] = useState({ headword: '', zh: '', pos: '', example: '' });
  const rows = useMemo(
    () =>
      source
        ? gridToRawRows(source.grid, { hasHeader: source.header, columnMapping: source.map })
        : [],
    [source],
  );
  const summary = useMemo(() => describe(rows, words), [rows, words]);

  function show(next?: Source) {
    setSource(next);
    setError('');
    setResult('');
    document.querySelector('main')?.scrollTo(0, 0);
  }
  async function preview(file?: File) {
    if (busy) return;
    setBusy(true);
    setError('');
    setResult('');
    try {
      if (file && !/\.(csv|tsv|txt|xlsx)$/i.test(file.name)) {
        setError(tr('Choose a CSV, TSV, TXT or XLSX file.'));
        return;
      }
      if (file?.name.toLowerCase().endsWith('.xlsx')) {
        const [{ readSpreadsheet }, data] = await Promise.all([
          import('../core/spreadsheet'),
          file.arrayBuffer(),
        ]);
        const workbook = readSpreadsheet(data);
        if (!workbook.names.length) throw new Error('No worksheets');
        show(inspect(file.name, workbook.gridAt(0), workbook));
      } else if (!file && single) {
        show(
          inspect(tr('Single word'), [
            ['headword', 'zh', 'pos', 'example'],
            [entry.headword, entry.zh, entry.pos, entry.example],
          ]),
        );
      } else {
        const value = file ? await file.text() : text;
        const grid = parseDelimitedGrid(
          value,
          file?.name.toLowerCase().endsWith('.tsv') ? '\t' : undefined,
        );
        show(inspect(file?.name ?? tr('Pasted words'), grid));
      }
    } catch (e) {
      setError(
        e instanceof Error && e.message.includes('closing quote')
          ? tr(e.message)
          : tr('Could not read the data. Check the file or pasted text.'),
      );
    } finally {
      setBusy(false);
    }
  }
  function selectSheet(e: ChangeEvent<HTMLSelectElement>) {
    const index = Number(e.target.value);
    if (!source?.workbook) return;
    try {
      show(inspect(source.title, source.workbook.gridAt(index), source.workbook, index));
    } catch {
      setError(tr('Could not read that sheet.'));
    }
  }
  function drop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length !== 1) {
      setError(tr('Choose one file at a time.'));
      return;
    }
    void preview(e.dataTransfer.files[0]);
  }
  async function save() {
    if (!source || busy || !summary.examples.length) return;
    setError('');
    if (
      summary.missing &&
      !confirm(
        tr('Some words have no Chinese meaning. They may be difficult to practise. Import anyway?'),
      )
    )
      return;
    setBusy(true);
    try {
      const merged = await importRowsIntoDatabase(rows, { batchTags: parseTags(tags) });
      const duplicateRows = rows.length - merged.skippedRows - merged.createdWords.length;
      show(undefined);
      setText('');
      setTags('');
      setEntry({ headword: '', zh: '', pos: '', example: '' });
      setResult(
        merged.createdWords.length +
          (merged.createdWords.length === 1
            ? ' ' + tr('new word ·') + ' '
            : ' ' + tr('new words ·') + ' ') +
          duplicateRows +
          (duplicateRows === 1 ? ' ' + tr('merged row ·') + ' ' : ' ' + tr('merged rows ·') + ' ') +
          merged.skippedRows +
          ' ' +
          tr('skipped'),
      );
      try {
        await refresh();
      } catch {
        setError(tr('Words saved. Reload the app to refresh your word bank.'));
      }
    } catch {
      setError(tr('Import failed. Check the selected columns and file format.'));
    } finally {
      setBusy(false);
    }
  }
  function column(f: ImportField) {
    if (!source) return null;
    return (
      <label key={f} className="row mapping">
        {tr(fields[f])}
        {f === 'headword' ? ' *' : ''}
        <select
          aria-label={tr(fields[f])}
          value={source.map[f] ?? -1}
          onChange={(e) =>
            setSource({ ...source, map: { ...source.map, [f]: Number(e.target.value) } })
          }
        >
          <option value={-1}>{tr('Ignore')}</option>
          {source.columns.map((v, j) => (
            <option key={j} value={j}>
              {j + 1} · {v.slice(0, 32) || tr('(empty)')}
            </option>
          ))}
        </select>
      </label>
    );
  }
  const initial: ColumnMapping = source ? defaultColumnMapping(source.grid, source.header) : {};
  // Keep controls in the same place while columns are assigned and ignored.
  const mainFields = keys
    .filter((f) => f === 'headword' || f === 'zh' || initial[f] !== undefined)
    .slice(0, 5);
  const moreFields = keys.filter((f) => !mainFields.includes(f));
  const assigned = (f: ImportField) => Number(source?.map[f] ?? -1);
  const mapped = keys.map(assigned).filter((i) => i >= 0);
  const extras = moreFields.filter((f) => assigned(f) >= 0).length;
  return (
    <div className="page import-page">
      <header className="row">
        <h1>
          <Icon name="Import" size={27} />
          {tr('IMPORT')}
        </h1>
        {source ? (
          <button className="gold" onClick={() => show(undefined)} disabled={busy}>
            {tr('← Back')}
          </button>
        ) : (
          <a className="template-link" href="/word-dungeon-template.csv" download>
            {tr('CSV template')} <Icon name="Import" size={16} />
          </a>
        )}
      </header>
      {result && (
        <section className="panel stack import-saved">
          <b role="status" className="success">
            <Icon name="check" /> {result}
          </b>
          <button className="secondary" onClick={bank}>
            {tr('Open Word Bank')} <Icon name="arrow" size={18} />
          </button>
        </section>
      )}
      {!source ? (
        <div className="import-columns">
          <section className="panel stack import-input">
            <div role="group" aria-label={tr('Entry type')} className="input-toggle">
              <button
                aria-pressed={!single}
                onClick={() => {
                  setSingle(false);
                  setError('');
                }}
              >
                {tr('Paste a list')}
              </button>
              <button
                aria-pressed={single}
                onClick={() => {
                  setSingle(true);
                  setError('');
                }}
              >
                {tr('One word')}
              </button>
            </div>
            {single ? (
              <div className="stack single-word">
                {(['headword', 'zh', 'pos', 'example'] as const).map((f, i) => (
                  <label key={f}>
                    {tr(fields[f])}
                    {f === 'headword' ? ' *' : ''}
                    <input
                      value={entry[f]}
                      onChange={(e) => setEntry({ ...entry, [f]: e.target.value })}
                      placeholder={['conserve', '保護', 'v.', 'We must conserve water.'][i]}
                    />
                  </label>
                ))}
              </div>
            ) : (
              <>
                <p>{tr('Paste columns from a spreadsheet or separate each field with a comma.')}</p>
                <textarea
                  aria-label={tr('Paste words')}
                  rows={6}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder={'headword,zh,pos\nconserve,保護,v.\nrenewable,可再生的,adj.'}
                />
                <div className="row import-demo">
                  <small>{tr('English word + meaning')}</small>
                  {text ? (
                    <button onClick={() => setText('')}>{tr('Clear')}</button>
                  ) : (
                    <button onClick={() => setText(example)}>{tr('Try an example')}</button>
                  )}
                </div>
              </>
            )}
            <button
              className="primary"
              disabled={!(single ? entry.headword : text).trim() || busy}
              onClick={() => preview()}
            >
              {single ? tr('PREVIEW WORD') : tr('MAP COLUMNS')} <Icon name="arrow" />
            </button>
          </section>
          <section className="file-side stack">
            <button
              className={'drop-area' + (dragging ? ' dragging' : '')}
              disabled={busy}
              onClick={() => fileInput.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={drop}
            >
              <Sprite name="book" />
              <h2>
                {busy
                  ? tr('READING FILE…')
                  : dragging
                    ? tr('DROP TO PREVIEW')
                    : tr('CHOOSE A FILE')}
              </h2>
              <small>CSV · TSV · TXT · XLSX</small>
            </button>
            <input
              ref={fileInput}
              className="sr-only"
              tabIndex={-1}
              type="file"
              aria-label={tr('Import file')}
              accept=".csv,.tsv,.txt,.xlsx"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void preview(file);
                e.target.value = '';
              }}
            />
            <small>
              {tr('Files are read on this device. You can check the words before saving.')}
            </small>
          </section>
        </div>
      ) : (
        <div className="import-columns">
          <section className="panel stack import-map">
            <div className="row">
              <h2>{tr('MATCH COLUMNS')}</h2>
              <button
                className="jump-preview gold"
                onClick={() => {
                  previewSection.current?.focus({ preventScroll: true });
                  previewSection.current?.scrollIntoView({ block: 'start' });
                }}
              >
                {tr('Preview ↓')}
              </button>
            </div>
            <small>
              {source.title} · {rows.length} {rows.length === 1 ? tr('row') : tr('rows')}
            </small>
            {source.workbook && (
              <label className="row">
                {tr('Sheet')}
                <select aria-label={tr('Sheet')} value={source.sheet} onChange={selectSheet}>
                  {source.workbook.names.map((name, index) => (
                    <option value={index} key={index}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="row header-check">
              {tr('First row is a header')}
              <input
                type="checkbox"
                checked={source.header}
                onChange={(e) =>
                  setSource({
                    ...source,
                    header: e.target.checked,
                    map: defaultColumnMapping(source.grid, e.target.checked),
                  })
                }
              />
            </label>
            {mainFields.map(column)}
            {moreFields.length > 0 && (
              <details>
                <summary className="row">
                  {tr('Other fields')}
                  {extras > 0 && (
                    <small>
                      {extras} {tr('matched')}
                    </small>
                  )}
                </summary>
                <div className="stack">{moreFields.map(column)}</div>
              </details>
            )}
            {new Set(mapped).size !== mapped.length && (
              <small className="gold">
                {tr('A column is used more than once. Check the assignments.')}
              </small>
            )}
            <label className="batch-tags">
              {tr('Batch tags')}
              <input
                placeholder="Unit 1, Speaking"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
              />
            </label>
          </section>
          <section
            ref={previewSection}
            tabIndex={-1}
            aria-label={tr('Import preview')}
            className="import-check stack"
          >
            <div className="panel stack">
              <h2>{tr('PREVIEW')}</h2>
              <Summary data={summary} />
              {summary.examples.map((w) => (
                <div className="import-example" key={w.id}>
                  <b>{w.headword}</b>
                  <p>{w.zh || tr('Missing meaning')}</p>
                  {w.example && <small>{w.example}</small>}
                </div>
              ))}
              {!!summary.missing && (
                <small className="gold">
                  {summary.missing} {tr('without a Chinese meaning')}
                </small>
              )}
              {!summary.examples.length ? (
                <p role="alert">
                  {!source.grid.length
                    ? tr('This sheet is empty. Choose another sheet.')
                    : tr('Choose a non-empty English word column or check the header setting.')}
                </p>
              ) : (
                <small>
                  {tr('Matching words are merged. Your review dates, stars and mastery are kept.')}
                </small>
              )}
            </div>
            <button className="primary" disabled={busy || !summary.examples.length} onClick={save}>
              {busy ? tr('SAVING…') : tr('IMPORT WORDS')} <Icon name="Import" />
            </button>
          </section>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
