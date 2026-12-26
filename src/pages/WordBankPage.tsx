import { useEffect, useMemo, useState } from 'react';
import { restoreKnownWord } from '../core/engine';
import { addLogicalDays, diffLogicalDays } from '../core/date';
import { nextReviewDay, recentMissIds } from '../core/history';
import { hasTag, reviewsBetween, setStarred, type Library } from '../components/library';
import { Icon, levels, Sprite } from '../components/Art';
import type { RunState, Card } from '../types';
import { PracticePicker } from '../components/PracticePicker';
import { pronounce, stopAudio } from '../audio';
import '../styles/word-bank.css';

const filters = ['All', 'Starred', 'Missed'] as const;

function nextDueText(card: Card | undefined, day: string) {
  if (card?.knownSkipped) return 'Skipped · no scheduled review';
  const next = nextReviewDay(card);
  if (!next) return 'New · not studied yet';
  const days = diffLogicalDays(day, next);
  return days < 0
    ? 'Overdue · ' + next
    : days === 0
      ? 'Due today'
      : days === 1
        ? 'Due tomorrow'
        : 'Next review · ' + next;
}

export default function WordBankPage({
  library,
  refresh,
  skipped,
  recentMisses,
  start,
  day,
}: {
  library: Library;
  refresh: () => Promise<void>;
  skipped: boolean;
  recentMisses: boolean;
  start: (run: RunState) => void;
  day: string;
}) {
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState('');
  const [level, setLevel] = useState(skipped ? 'Skipped' : '');
  const [filter, setFilter] = useState<(typeof filters)[number]>(recentMisses ? 'Missed' : 'All');
  const [missed, setMissed] = useState(new Set<string>());
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const [limit, setLimit] = useState(50);
  const { words, cards, tags, mastery } = library;
  const list = useMemo(() => {
    const search = query.trim().toLowerCase();
    return words.filter((w) => {
      const card = cards.get(w.id);
      if (!hasTag(w, tag)) return false;
      if (filter === 'Starred' && !card?.starred) return false;
      if (filter === 'Missed' && (!missed.has(w.id) || card?.knownSkipped)) return false;
      if (
        level === 'Shiny'
          ? !card?.shiny
          : level === 'Skipped'
            ? !card?.knownSkipped
            : level && (mastery.get(w.id) !== level || card?.knownSkipped)
      )
        return false;
      return (
        !search || [w.headword, w.zh, ...w.variants].some((t) => t.toLowerCase().includes(search))
      );
    });
  }, [words, cards, mastery, query, tag, filter, level, missed]);
  const active = query || tag || level || filter !== 'All';
  useEffect(() => stopAudio, []);
  useEffect(() => {
    setLimit(50);
  }, [query, tag, level, filter]);
  useEffect(() => {
    let cancelled = false;
    reviewsBetween(addLogicalDays(day, -6), day)
      .then((reviews) => {
        if (!cancelled) setMissed(recentMissIds(reviews, day));
      })
      .catch(() => {
        if (!cancelled) setError('Could not load recent misses.');
      });
    return () => {
      cancelled = true;
    };
  }, [day, library]);
  async function updateCard(id: string, change: () => Promise<unknown>) {
    if (pending) return;
    setPending(id);
    setError('');
    try {
      await change();
      await refresh();
    } catch {
      setError('Could not update word. Please retry.');
    } finally {
      setPending('');
    }
  }
  function reset() {
    setQuery('');
    setTag('');
    setLevel('');
    setFilter('All');
  }

  return (
    <div className="page word-bank">
      <div className="bank-tools">
        <header className="row">
          <h1>
            <Sprite name="book" />
            WORD BANK
          </h1>
          {list.some((w) => !cards.get(w.id)?.knownSkipped) && (
            <PracticePicker words={list} cards={cards} start={start} />
          )}
        </header>
        <div className="bank-search">
          <Icon name="search" size={18} />
          <input
            type="search"
            aria-label="Search words"
            placeholder="Search English or 中文"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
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
        <div className="bank-filters" role="group" aria-label="Collection">
          {filters.map((f) => (
            <button key={f} aria-pressed={f === filter} onClick={() => setFilter(f)}>
              {f === 'Starred' && <Icon name="star" size={15} />}
              {f === 'Missed' ? 'Missed · 7d' : f}
            </button>
          ))}
        </div>
        {filter === 'Missed' && (
          <small>
            Last graded answer was wrong in the past 7 days. Practice won’t change this list.
          </small>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
      <section className="bank-list">
        <div className="row bank-count">
          <b aria-live="polite">
            {list.length} {list.length === 1 ? 'word' : 'words'}
          </b>
          {active && (
            <button onClick={reset} className="gold">
              Clear filters <Icon name="close" size={14} />
            </button>
          )}
        </div>
        {!list.length && (
          <div className="empty-bank panel">
            <Sprite name="book" />
            <h2>{!words.length ? 'EMPTY WORD BANK' : 'NO MATCHES'}</h2>
            <p>
              {!words.length
                ? 'Add the starter deck from Home or import your own words.'
                : filter === 'Starred' && !query && !level && !tag
                  ? 'Tap the star beside any word to save it here.'
                  : filter === 'Missed' && !query && !level && !tag
                    ? 'No recent misses to review.'
                    : 'Try a different spelling or clear your filters.'}
            </p>
          </div>
        )}
        {list.slice(0, limit).map((w) => {
          const tier = mastery.get(w.id) ?? 'Egg';
          const card = cards.get(w.id);
          const known = card?.knownSkipped;
          return (
            <article className="bank-word" key={w.id}>
              <button
                aria-label={'Star ' + w.headword}
                aria-pressed={!!card?.starred}
                className="star-word icon"
                disabled={!!pending}
                onClick={() => updateCard(w.id, () => setStarred(w.id, !card?.starred))}
              >
                <Icon name="star" size={19} />
              </button>
              <details>
                <summary className="row">
                  <span className="grow">
                    <b>{w.headword}</b>
                    {card?.shiny && <span className="shiny-label">✦ Shiny</span>}
                    <small>{w.zh}</small>
                  </span>
                  <span
                    className="word-tier"
                    style={{ color: 'var(--tier' + levels.indexOf(tier) + ')' }}
                  >
                    <Sprite name={tier} />
                    {known ? 'Skipped' : tier}
                  </span>
                </summary>
                <div className="word-detail">
                  <div className="row">
                    <span>
                      {w.ipa} {w.variants.join(' / ')}
                    </span>
                    <button
                      className="icon"
                      aria-label={'Play pronunciation of ' + w.headword}
                      onClick={() => pronounce(w, () => setError('Audio unavailable.'))}
                    >
                      <Icon name="sound" />
                    </button>
                  </div>
                  {(w.senses.length > 1 || w.senses[0]?.enDef) &&
                    w.senses.map((s, i) => (
                      <p key={i}>
                        <b className="gold">{s.pos}</b> {s.zh} {s.enDef}
                      </p>
                    ))}
                  {[w.example, ...(w.extraExamples ?? [])].map(
                    (s, i) => s && <blockquote key={i}>{s}</blockquote>,
                  )}
                  {w.tags.length > 0 && <small>{w.tags.join(' · ')}</small>}
                  <small className="schedule">
                    <Icon name="calendar" size={15} />
                    {nextDueText(card, day)}
                  </small>
                  {known && (
                    <button
                      className="secondary"
                      disabled={!!pending}
                      onClick={() => updateCard(w.id, () => restoreKnownWord(w.id))}
                    >
                      Restore
                    </button>
                  )}
                </div>
              </details>
            </article>
          );
        })}
        {list.length > limit && (
          <button className="secondary" onClick={() => setLimit((n) => n + 50)}>
            Show more
          </button>
        )}
      </section>
    </div>
  );
}
