import { tr, language } from '../i18n';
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
        aria-label={
          language === 'zh-CN'
            ? '预计 ' + plan.minutes + ' 分钟，查看详情'
            : `Estimated time, ${plan.minutes} min. View breakdown`
        }
        onClick={() => setOpen(true)}
      >
        <Icon name="clock" size={17} /> ~{plan.minutes} {tr('min')}
      </button>
      {open && (
        <Sheet title={tr('TIME ESTIMATE')} dismiss={() => setOpen(false)}>
          <div className="estimate-total">
            <Icon name="clock" size={25} />
            {tr('About')} {plan.minutes} {tr('min')}
          </div>
          <div className="estimate-grid">
            <small>{tr('Activity')}</small>
            <small>{tr('Cards')}</small>
            <small>{tr('Per card')}</small>
            {plan.modes.map((row) => (
              <div key={row.mode}>
                <b>{tr(modeNames[row.mode])}</b>
                <span>{row.count}</span>
                <span>
                  {+(row.typicalMs / 1000).toFixed(1)}
                  {tr('s')}
                  {!row.sampleCount && <small>{tr('Default')}</small>}
                </span>
              </div>
            ))}
          </div>
          <p>
            {tr(
              'Each new word returns as a multiple-choice question. Allow one extra second between cards.',
            )}
          </p>
          <small>
            {tr('Times use the median of your last')} {SAMPLE_COUNT}{' '}
            {tr('timed answers per activity. Time spent in other tabs is excluded.')}
          </small>
        </Sheet>
      )}
    </>
  );
}
