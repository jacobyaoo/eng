import { tr } from '../i18n';
import { useState } from 'react';
import { canPractise, createPracticeRun, ULTIMATE_BOSS_MAX_WORDS } from '../core/game';
import type { Card, PracticeMode, RunState, Word } from '../types';
import { Icon } from './Art';
import { Sheet } from './Sheet';
import { stopAudio } from '../audio';
import '../styles/practice.css';

const formats: { mode: PracticeMode; name: string; description: string }[] = [
  {
    mode: 'mixed',
    name: 'Mixed',
    description: 'Question type follows mastery. New words use multiple choice.',
  },
  { mode: 'mcq', name: 'Choice', description: 'Match the English word to its meaning.' },
  {
    mode: 'dictation',
    name: 'Dictation',
    description: 'Hear the word and spell it. The Chinese meaning is shown.',
  },
  {
    mode: 'cloze',
    name: 'Cloze',
    description: 'Fill in the missing word. Only cards with a cloze sentence are included.',
  },
  {
    mode: 'boss',
    name: 'Boss trial',
    description:
      'Rehearse the final round. Get +2 Mult for correct answers without hints. No badge is awarded.',
  },
];

interface Props {
  words: Word[];
  cards: Map<string, Card>;
  start: (run: RunState) => void;
  primary?: boolean;
}

export function PracticePicker({ words, cards, start, primary }: Props) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<PracticeMode>('mixed');
  const [limit, setLimit] = useState(10);
  const [shuffle, setShuffle] = useState(false);
  const max = mode === 'boss' ? ULTIMATE_BOSS_MAX_WORDS : 20;
  const total = words.filter((word) => canPractise(word, cards.get(word.id), mode)).length;
  const count = Math.min(max, limit, total);
  function begin() {
    const run = createPracticeRun({ words, cards, mode, limit: count, shuffle });
    if (!run.batchQueue.length) return;
    setOpen(false);
    start(run);
  }
  return (
    <>
      <button
        type="button"
        className={primary ? 'primary' : 'practice-open'}
        aria-haspopup="dialog"
        onClick={() => {
          stopAudio();
          setOpen(true);
        }}
      >
        <Icon name="swords" /> {primary ? tr('FREE PRACTICE') : tr('Practice')}
        {primary && <Icon name="arrow" />}
      </button>
      {open && (
        <Sheet title={tr('FREE PRACTICE')} dismiss={() => setOpen(false)}>
          <div>
            <small className="practice-kicker">
              {total} {total === 1 ? tr('WORD') : tr('WORDS')} {tr('IN SELECTION')}
            </small>
            <div role="group" aria-label={tr('Question type')} className="practice-types">
              {formats.map(({ mode: id, name }) => (
                <button key={id} aria-pressed={mode === id} onClick={() => setMode(id)}>
                  {id === 'boss' && <Icon name="skull" size={16} />}
                  {tr(name)}
                </button>
              ))}
            </div>
            <p>{tr(formats.find((format) => format.mode === mode)?.description ?? '')}</p>
          </div>
          {total > 0 ? (
            <div className="practice-config">
              <label className="row">
                {tr('Round length')}
                <select
                  value={Math.min(max, limit, total)}
                  onChange={(e) => setLimit(Number(e.target.value))}
                >
                  {[...new Set([5, 10, max].map((n) => Math.min(n, total)))].map((n) => (
                    <option key={n} value={n}>
                      {n} {tr(n === 1 ? 'word' : 'words')}
                    </option>
                  ))}
                </select>
              </label>
              {mode !== 'boss' && (
                <label className="row">
                  {tr('Order')}
                  <select
                    value={shuffle ? 'shuffle' : 'weakest'}
                    onChange={(e) => setShuffle(e.target.value === 'shuffle')}
                  >
                    <option value="weakest">{tr('Weakest first')}</option>
                    <option value="shuffle">{tr('Shuffle')}</option>
                  </select>
                </label>
              )}
            </div>
          ) : (
            <p className="gold">
              {tr('No eligible words here. Try another format or change your filters.')}
            </p>
          )}
          <small>
            {tr('Practice is temporary. Your daily run, XP and review dates stay unchanged.')}
          </small>
          <button className="primary" disabled={!count} onClick={begin}>
            {tr('START PRACTICE')} <Icon name="arrow" />
          </button>
        </Sheet>
      )}
    </>
  );
}
