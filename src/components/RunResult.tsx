import { BossBanner } from './Exam';
import { Icon, Sprite } from './Art';
import { practiceFromItems } from '../core/game';
import type { RunState, Word } from '../types';

export function RunResult({
  run,
  words,
  leave,
  advance,
  returnLabel,
}: {
  run: RunState;
  words: Word[];
  leave: () => void;
  advance: (next: RunState) => void;
  returnLabel: string;
}) {
  const report = run.report;
  const practice = !!run.practiceMode;
  const missed = report?.misses ?? [];
  const byId = new Map(words.map((word) => [word.id, word]));
  const accurate =
    report && report.answered ? Math.round((100 * report.correct) / report.answered) : null;
  return (
    <div className="study results">
      {run.isUltimateBoss && !practice && run.blindCleared && <BossBanner won />}
      <section className="paper result">
        <Sprite name={practice ? 'book' : 'Crown'} />
        <h1>{practice ? 'PRACTICE COMPLETE' : 'RUN COMPLETE'}</h1>
        <h2>{run.totalScore} POINTS</h2>
        <p>
          Best combo ×{run.bestCombo}
          {!practice && ` · $${run.gold} remaining`}
        </p>
        {report && (
          <>
            <div className="ornament">FIRST ATTEMPTS</div>
            <div className="result-grid">
              <div>
                <b>
                  {report.correct}/{report.answered}
                </b>
                Correct
              </div>
              <div>
                <b>{accurate}%</b>Accuracy
              </div>
              <div>
                {practice ? (
                  <>
                    <b>{report.hinted}</b>Hints
                  </>
                ) : (
                  <>
                    <b>+{report.xp}</b>XP
                  </>
                )}
              </div>
            </div>
            {report.newCrowns || report.newShinies ? (
              <p className="achieved">
                {[
                  report.newCrowns
                    ? `♛ ${report.newCrowns} new Crown${report.newCrowns === 1 ? '' : 's'}`
                    : '',
                  report.newShinies ? `✦ ${report.newShinies} Shiny` : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            ) : null}
          </>
        )}
        {practice && <p>Practice only · XP and review dates unchanged</p>}
      </section>
      {missed.length > 0 && (
        <section className="panel mistakes">
          <details>
            <summary className="row">
              <h2>MISSED WORDS</h2>
              <b className="gold">{missed.length}</b>
            </summary>
            {missed.map((item) => {
              const word = byId.get(item.wordId);
              if (!word) return null;
              return (
                <div key={word.id}>
                  <b>{word.headword}</b>
                  <p>{word.zh}</p>
                  {item.mode === 'cloze' && (
                    <small>
                      {word.clozeSentence?.replace(/_{2,}/g, () => word.clozeAnswer ?? '')}
                    </small>
                  )}
                </div>
              );
            })}
          </details>
          <button className="secondary" onClick={() => advance(practiceFromItems(missed))}>
            <Icon name="swords" /> Practise missed words
          </button>
          <small>Extra practice keeps your first grades and XP.</small>
        </section>
      )}
      <button className="primary" onClick={leave}>
        {returnLabel} <Icon name="arrow" />
      </button>
    </div>
  );
}
