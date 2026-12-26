import { useEffect, useState } from 'react';
import { restoreKnownWord } from '../core/engine';
import { hasTag, type Library } from '../components/library';
import { Icon, levels } from '../components/Art';
import { pronounce, stopAudio } from '../audio';

export default function WordBankPage({
  library,
  refresh,
  skipped,
}: {
  library: Library;
  refresh: () => Promise<void>;
  skipped: boolean;
}) {
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState('');
  const [level, setLevel] = useState(skipped ? 'Skipped' : '');
  const [error, setError] = useState('');
  const [limit, setLimit] = useState(50);
  const { words, cards, tags, mastery } = library;
  const list = words.filter(
    (w) =>
      hasTag(w, tag) &&
      (level === 'Shiny'
        ? cards.get(w.id)?.shiny
        : level === 'Skipped'
          ? cards.get(w.id)?.knownSkipped
          : !level || mastery.get(w.id) === level) &&
      [w.headword, w.zh, ...w.variants]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  );
  useEffect(() => stopAudio, []);
  async function restore(id: string) {
    try {
      await restoreKnownWord(id);
      await refresh();
    } catch {
      setError('Could not restore word. Please retry.');
    }
  }
  return (
    <div className="page">
      <header className="row">
        <h1>WORD BANK</h1>
        <b className="gold">{list.length} words</b>
      </header>
      <input
        type="search"
        aria-label="Search words"
        placeholder="Search English or 中文"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="grid grid-cols-2 gap-3">
        <select aria-label="Tag" value={tag} onChange={(e) => setTag(e.target.value)}>
          <option value="">All tags</option>
          {tags.map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
        <select aria-label="Mastery" value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="">All levels</option>
          {[...levels, 'Shiny', 'Skipped'].map((l) => (
            <option key={l}>{l}</option>
          ))}
        </select>
      </div>
      {error && <p role="alert">{error}</p>}
      {!list.length && (
        <p>
          {words.length
            ? 'No matching words.'
            : 'Add the starter deck from Home or import your own words.'}
        </p>
      )}
      {list.slice(0, limit).map((w) => {
        const tier = mastery.get(w.id) ?? 'Egg';
        const known = cards.get(w.id)?.knownSkipped;
        return (
          <details className={cards.get(w.id)?.shiny ? 'panel iridescent' : 'panel'} key={w.id}>
            <summary className="row">
              <span className="grow">
                <b>{w.headword}</b>
                {cards.get(w.id)?.shiny && <strong className="spark"> ✦ Shiny</strong>}
                <small>{w.zh}</small>
              </span>
              <span
                className="flex gap-1 items-center text-xs"
                style={{ color: 'var(--tier' + levels.indexOf(tier) + ')' }}
              >
                <Icon name={tier} size={17} />
                {known ? 'Skipped' : tier}
              </span>
            </summary>
            <div className="stack pt-3">
              <div className="row">
                <span>
                  {w.ipa} {w.variants.join(' / ')}
                </span>
                <button
                  className="icon"
                  aria-label="Play pronunciation"
                  onClick={() => pronounce(w, () => setError('Audio unavailable.'))}
                >
                  <Icon name="sound" />
                </button>
              </div>
              {w.senses.map((s, i) => (
                <p key={i}>
                  <b className="gold">{s.pos}</b> {s.zh} {s.enDef}
                </p>
              ))}
              {[w.example, ...(w.extraExamples ?? [])].map((s, i) => s && <p key={i}>{s}</p>)}
              <small>{w.tags.join(' · ')}</small>
              {known && (
                <button className="secondary" onClick={() => restore(w.id)}>
                  Restore
                </button>
              )}
            </div>
          </details>
        );
      })}
      {list.length > limit && (
        <button className="secondary" onClick={() => setLimit((n) => n + 50)}>
          Show more
        </button>
      )}
    </div>
  );
}
