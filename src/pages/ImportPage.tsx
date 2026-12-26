import { useState } from 'react';
import { read, utils } from 'xlsx';
import {
  parseDelimitedText,
  parseSpreadsheetBuffer,
  type ImportField,
  type ColumnMapping,
} from '../core/import';
import { importRowsIntoDatabase } from '../db/database';
import { Icon } from '../components/Art';

const fields: ImportField[] = [
  'headword',
  'zh',
  'pos',
  'example',
  'clozeSentence',
  'clozeAnswer',
  'tags',
  'ipa',
  'variants',
  'clozeVariants',
  'enDef',
  'extraExamples',
  'audioUrl',
  'freqRank',
];
const aliases: Record<string, ImportField> = {
  word: 'headword',
  term: 'headword',
  english: 'headword',
  英文: 'headword',
  單詞: 'headword',
  单词: 'headword',
  中文: 'zh',
  意思: 'zh',
  释义: 'zh',
  釋義: 'zh',
  chinese: 'zh',
  meaning: 'zh',
  definition: 'zh',
  詞性: 'pos',
  词性: 'pos',
  sentence: 'example',
  例句: 'example',
  cloze: 'clozeSentence',
  tag: 'tags',
  unit: 'tags',
  標籤: 'tags',
  标签: 'tags',
};
function detect(label: string) {
  const key = label.trim().toLowerCase().replace(/[ _-]/g, '');
  return fields.find((f) => f.toLowerCase() === key) ?? aliases[key];
}
type Source = {
  input: string | ArrayBuffer;
  grid: string[][];
  header: boolean;
  map: ColumnMapping;
};
function mapping(grid: string[][], header: boolean) {
  const columns = header
    ? grid[0].map(detect)
    : grid[0].length === 2
      ? ['headword', 'zh']
      : ['headword', 'pos', 'zh', 'example', 'tags'];
  return Object.fromEntries(fields.map((f) => [f, columns.indexOf(f)]));
}
// Read column labels for the preview only. All imported records go through the core parsers.
function inspect(input: string | ArrayBuffer): Source {
  const book = read(input, {
    type: typeof input === 'string' ? 'string' : 'array',
    raw: true,
    sheetRows: 5,
  });
  const grid = utils
    .sheet_to_json<unknown[]>(book.Sheets[book.SheetNames[0]], {
      header: 1,
      defval: '',
      blankrows: false,
      raw: false,
    })
    .map((row) => row.map(String));
  if (!grid.length) throw Error();
  const header = grid[0].some(detect);
  return { input, grid, header, map: mapping(grid, header) };
}
export default function ImportPage({
  refresh,
  bank,
}: {
  refresh: () => Promise<void>;
  bank: () => void;
}) {
  const [text, setText] = useState('');
  const [source, setSource] = useState<Source>();
  const [tags, setTags] = useState('');
  const [error, setError] = useState('');
  const [result, setResult] = useState('');
  const [busy, setBusy] = useState(false);
  async function preview(file?: File) {
    setBusy(true);
    setError('');
    setResult('');
    setSource(undefined);
    try {
      const data = file
        ? file.name.toLowerCase().endsWith('.csv')
          ? await file.text()
          : await file.arrayBuffer()
        : text;
      setSource(inspect(data));
    } catch {
      setError('Could not read columns. Check the file or pasted text.');
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    if (!source) return;
    setError('');
    setBusy(true);
    try {
      const { header, input, map } = source;
      const options = { hasHeader: header, columnMapping: map };
      const rows =
        typeof input === 'string'
          ? parseDelimitedText(input, options)
          : parseSpreadsheetBuffer(input, options);
      if (!rows.some((r) => r.headword)) {
        setError('Choose a non-empty headword column.');
        return;
      }
      if (
        rows.some((row) => row.headword && !row.zh) &&
        !confirm(
          'Some entries have no Chinese meaning. These will be hard to study unless merged with existing words. Import anyway?',
        )
      )
        return;
      const merged = await importRowsIntoDatabase(rows, {
        batchTags: tags
          .split(/[,，;|]/)
          .map((t) => t.trim())
          .filter(Boolean),
      });
      await refresh();
      const duplicates = rows.length - merged.skippedRows - merged.createdWords.length;
      setResult(
        merged.createdWords.length +
          ' new words · ' +
          duplicates +
          ' merged rows · ' +
          merged.skippedRows +
          ' skipped',
      );
      setSource(undefined);
      setText('');
    } catch {
      setError('Import failed. Check the selected columns and file format.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="page">
      <h1>IMPORT</h1>
      {result && (
        <section className="panel stack">
          <b role="status" className="success">
            {result}
          </b>
          <button className="secondary" onClick={bank}>
            Open Word Bank
          </button>
        </section>
      )}
      {!source ? (
        <section className="panel stack">
          <h2>ADD WORDS</h2>
          <p>Paste tab- or comma-separated columns. You can match the fields before saving.</p>
          <textarea
            aria-label="Paste words"
            rows={5}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={'headword,zh,pos\nalleviate,減輕,v.'}
          />
          <button className="primary" disabled={!text.trim() || busy} onClick={() => preview()}>
            MAP COLUMNS <Icon name="arrow" />
          </button>
          <label className="secondary">
            Choose CSV or XLSX
            <input
              className="sr-only"
              type="file"
              accept=".csv,.xlsx"
              disabled={busy}
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) preview(file);
                e.target.value = '';
              }}
            />
          </label>
        </section>
      ) : (
        <>
          <section className="panel stack">
            <div className="row">
              <h2>MATCH COLUMNS</h2>
              <button className="gold" onClick={() => setSource(undefined)} disabled={busy}>
                Back
              </button>
            </div>
            <label className="row">
              First row is a header
              <input
                type="checkbox"
                checked={source.header}
                onChange={(e) =>
                  setSource({
                    ...source,
                    header: e.target.checked,
                    map: mapping(source.grid, e.target.checked),
                  })
                }
              />
            </label>
            {fields.map((f, i) => (
              <label key={f} className="row mapping">
                {f}
                {i === 0 ? ' *' : ''}
                <select
                  value={source.map[f]}
                  onChange={(e) =>
                    setSource({ ...source, map: { ...source.map, [f]: Number(e.target.value) } })
                  }
                >
                  <option value={-1}>—</option>
                  {source.grid[0].map((v, j) => (
                    <option key={j} value={j}>
                      {j + 1} · {v.slice(0, 32)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            <label>
              Batch tags
              <input
                placeholder="Unit 1, Speaking"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
              />
            </label>
          </section>
          <button
            className="primary"
            disabled={busy || Number(source.map.headword) < 0}
            onClick={save}
          >
            IMPORT WORDS <Icon name="Import" />
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
