import { useState } from 'react';
import { estimateStudyTime, SAMPLE_COUNT } from '../core/studyTime';
import type { AnswerTimings, QueueItem } from '../types';
import { Icon } from './Art';
import { Sheet } from './Sheet';

const modeNames = {
  preview: 'New word preview',
  mcq: 'Multiple choice',
  dictation: 'Dictation',
  cloze: 'Fill in the blank',
};

export function TimeEstimate({ items, timings }: { items: QueueItem[]; timings?: AnswerTimings }) {
  const [open, setOpen] = useState(false);
  const plan = estimateStudyTime(items, timings);
  return (
    <>
      <button
        className="estimate gold"
        aria-haspopup="dialog"
        aria-label={`Estimated time, ${plan.minutes} min. View breakdown`}
        onClick={() => setOpen(true)}
      >
        <Icon name="clock" size={17} /> ~{plan.minutes} min
      </button>
      {open && (
        <Sheet title="TIME ESTIMATE" dismiss={() => setOpen(false)}>
          <div className="estimate-total">
            <Icon name="clock" size={25} />
            About {plan.minutes} min
          </div>
          <div className="estimate-grid">
            <small>Activity</small>
            <small>Cards</small>
            <small>Per card</small>
            {plan.modes.map((row) => (
              <div key={row.mode}>
                <b>{modeNames[row.mode]}</b>
                <span>{row.count}</span>
                <span>
                  {+(row.typicalMs / 1000).toFixed(1)}s{!row.sampleCount && <small>Default</small>}
                </span>
              </div>
            ))}
          </div>
          <p>
            Each new word returns as a multiple-choice question. Allow one extra second between
            cards.
          </p>
          <small>
            Times use the median of your last {SAMPLE_COUNT} timed answers per activity. Time spent
            in other tabs is excluded.
          </small>
        </Sheet>
      )}
    </>
  );
}
