import { describe, expect, it } from 'vitest';
import { estimateStudyTime, recordDuration } from '../src/core/studyTime';
import type { AnswerTimings, QueueItem } from '../src/types';

describe('Learning time estimates', () => {
  it('includes delayed recall once and adds a second per card', () => {
    const items: QueueItem[] = [
      { wordId: 'a', kind: 'new_preview', mode: 'preview' },
      { wordId: 'b', kind: 'new_delayed', mode: 'mcq' },
      { wordId: 'c', kind: 'due', mode: 'cloze' },
    ];
    const planned = estimateStudyTime(items, {
      preview: [2000, 4000, 8000, 10000],
      mcq: [6000, 1000, 2000],
    });
    expect(planned.modes.map(({ mode, count, typicalMs }) => [mode, count, typicalMs])).toEqual([
      ['preview', 1, 6000],
      ['mcq', 2, 2000],
      ['cloze', 1, 23000],
    ]);
    expect(planned.totalMs).toBe(37000);
    expect(planned.minutes).toBe(1);
    expect(estimateStudyTime([]).minutes).toBe(0);
  });
  it('retains a bounded independent sample, ignoring fast skips and idle time', () => {
    let timings: AnswerTimings = { mcq: [999] };
    for (let i = 1; i <= 25; i++) timings = recordDuration(timings, 'dictation', 1000 * i);
    for (const bad of [NaN, undefined, -100, 200, 120001, Infinity]) {
      expect(recordDuration(timings, 'dictation', bad)).toBe(timings);
    }
    expect(timings.dictation).toHaveLength(20);
    expect(timings.dictation?.[0]).toBe(6000);
    expect(timings.mcq).toEqual([999]);
  });
});
