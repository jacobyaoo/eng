import { displayMeaning, tr, language } from '../i18n';
import { useState } from 'react';
import { spellingEdits } from '../core/spellingFeedback';
import { nextReviewDay } from '../core/history';
import { diffLogicalDays } from '../core/date';
import type { Word, Card, ScoreStep } from '../types';
import type { Feedback } from './runSession';
import { Icon } from './Art';
import { Sheet } from './Sheet';
import '../styles/answer-review.css';

export function nextReviewText(card: Card | undefined, day: string) {
  const next = nextReviewDay(card);
  if (!next) return '';
  const days = diffLogicalDays(day, next);
  return days <= 0
    ? tr('Due today')
    : days === 1
      ? tr('Due tomorrow')
      : language === 'en'
        ? 'Due in ' + days + ' days'
        : days + ' 天后复习';
}
function describeStep(s: ScoreStep) {
  if (s.chipsDelta) return '+' + s.chipsDelta + ' ' + tr('Chips');
  if (s.multFactor) return '×' + s.multFactor + ' ' + tr('Mult');
  if (s.multDelta) return '+' + s.multDelta + ' ' + tr('Mult');
  return tr('Combo saved');
}
export function SpellingReview({ typed, expected }: { typed: string; expected: string }) {
  const edits = spellingEdits(typed, expected);
  return (
    <div className="spelling-review">
      <div>
        <small>{tr('Your answer')}</small>
        <span aria-label={typed}>
          {edits.map((e, i) =>
            e.same ? e.typed : e.typed ? <del key={i}>{e.typed.replaceAll(' ', '␣')}</del> : null,
          )}
        </span>
      </div>
      <div>
        <small>{tr('Correct')}</small>
        <span aria-label={expected}>
          {edits.map((e, i) =>
            e.same ? (
              e.expected
            ) : e.expected ? (
              <ins key={i}>{e.expected.replaceAll(' ', '␣')}</ins>
            ) : null,
          )}
        </span>
      </div>
    </div>
  );
}
export function AnswerReview({
  feedback,
  word,
  caption,
  hinted,
}: {
  feedback: Feedback;
  word: Word;
  caption: string;
  hinted: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { result, hand } = feedback;
  const score = hand.scoreBreakdown;
  const next = result?.fsrsRecorded && nextReviewDay(result.card);
  return (
    <>
      <button
        className="score-caption"
        aria-haspopup="dialog"
        aria-label={tr('Answer details')}
        onClick={() => setOpen(true)}
      >
        {caption || tr('No points lost')}{' '}
        <span>
          {tr('Details')} <Icon name="arrow" size={14} />
        </span>
      </button>
      {open && (
        <Sheet title={tr('ANSWER DETAILS')} dismiss={() => setOpen(false)}>
          <div className="answer-word">
            <b>{word.headword}</b>
            <p>{displayMeaning(word.zh)}</p>
            {word.example && <blockquote>{word.example}</blockquote>}
          </div>
          <section className="answer-steps">
            <h2>
              {score.finalChips} {tr('CHIPS ×')} {score.finalMult} {tr('MULT')} = {score.totalScore}
            </h2>
            {score.steps.map((s, i) => (
              <div key={i}>
                <span>{tr(s.label)}</span>
                <b>{describeStep(s)}</b>
              </div>
            ))}
            {!feedback.correct && (
              <p>{tr('Wrong answers earn zero points. Your existing points are safe.')}</p>
            )}
            {score.correct && score.finalChips * score.finalMult !== score.totalScore && (
              <small>{tr('Points are rounded to the nearest whole number.')}</small>
            )}
          </section>
          {result?.fsrsRecorded ? (
            <div className="answer-schedule">
              <div className="row">
                <b>{tr('Grade')}</b>
                <span>
                  {result.rating === 1
                    ? tr('Again')
                    : result.rating === 2
                      ? tr('Hard · hint used')
                      : tr('Good')}
                </span>
              </div>
              <div className="row">
                <b>{tr('Mastery')}</b>
                <span>
                  {result.masteryBefore !== result.masteryAfter && tr(result.masteryBefore) + ' → '}
                  {tr(result.masteryAfter)}
                </span>
              </div>
              {next && (
                <div className="row">
                  <b>{tr('Next review')}</b>
                  <span>{next}</span>
                </div>
              )}
              <div className="row">
                <b>{tr('Earned')}</b>
                <span>+{result.xpEarned} XP</span>
              </div>
              {result.streakUpdated && (
                <small className="gold">
                  {tr('Daily check-in complete ·')} {result.profile.streak} {tr('day streak')}
                </small>
              )}
            </div>
          ) : (
            <p>
              {hinted ? tr('Hint used.') + ' ' : ''}
              {tr('This answer was practice. XP and review dates stay unchanged.')}
            </p>
          )}
        </Sheet>
      )}
    </>
  );
}

export function KeyboardGuide({ practice }: { practice: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="shortcut-guide" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Icon name="keyboard" size={17} />
        {tr('Keyboard shortcuts')}
      </button>
      {open && (
        <Sheet title={tr('KEYBOARD SHORTCUTS')} dismiss={() => setOpen(false)}>
          <div className="key-guide">
            {[
              [tr('Choose an answer'), 'A–D / 1–4'],
              [tr('Continue or submit spelling'), 'Enter'],
              [tr('Pronunciation when available'), 'Space'],
              [tr('Use a hint before answering'), 'H'],
              [practice ? tr('Exit practice') : tr('Pause your run'), 'Esc'],
            ].map(([desc, key]) => (
              <div className="row" key={key}>
                <span>{desc}</span>
                <kbd>{key}</kbd>
              </div>
            ))}
          </div>
          <small>
            {tr(
              'While typing, letters and spaces go into your answer. Escape releases the input first.',
            )}
          </small>
        </Sheet>
      )}
    </>
  );
}
