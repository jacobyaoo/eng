import { tr, language } from '../i18n';
import { useEffect, useMemo, useState } from 'react';
import { accuracy, reviewForecast, studyHistory, type StudyDay } from '../core/history';
import { addLogicalDays } from '../core/date';
import { STREAK_MIN_VALID_REVIEWS } from '../core/streak';
import { reviewsBetween, type Library } from './library';
import { Sheet } from './Sheet';
import { Icon, Sprite } from './Art';
import type { Review } from '../types';
import '../styles/stats.css';

const labels = { mcq: 'Choice', dictation: 'Dictation', cloze: 'Cloze' } as const;
function formatDates(locale: string) {
  const weekDay = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    timeZone: 'UTC',
  });
  const shortDate = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  return { weekDay, shortDate };
}
const dates = { en: formatDates('en-GB'), 'zh-CN': formatDates('zh-CN') };
const atMidday = (day: string) => new Date(day + 'T12:00:00Z');

function percentage(d: StudyDay) {
  const value = accuracy(d);
  return value === undefined ? '—' : value + '%';
}
function duration(ms: number) {
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) return seconds + 's';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + 'm ' + (seconds % 60) + 's';
  return Math.floor(minutes / 60) + 'h ' + (minutes % 60) + 'm';
}
function Chart({
  days,
  focus,
  select,
  forecast,
  today,
}: {
  days: { day: string; total: number; direct?: number; helped?: number; missed?: number }[];
  focus: number;
  select: (index: number) => void;
  forecast: boolean;
  today: string;
}) {
  const max = Math.max(1, ...days.map((d) => d.total));
  return (
    <div
      className="activity-bars"
      role="group"
      aria-label={forecast ? tr('Scheduled reviews') : tr('Daily results')}
    >
      {days.map((d, i) => (
        <button
          key={d.day}
          aria-pressed={focus === i}
          onClick={() => select(i)}
          aria-label={d.day + ', ' + d.total + ' ' + tr(forecast ? 'scheduled' : 'graded')}
        >
          <b>{d.total}</b>
          <span className="activity-track">
            <span className="activity-fill" style={{ height: (100 * d.total) / max + '%' }}>
              {forecast ? (
                <i className="scheduled" style={{ flex: 1 }} />
              ) : (
                <>
                  <i className="direct" style={{ flex: d.direct }} />
                  <i className="helped" style={{ flex: d.helped }} />
                  <i className="wrong" style={{ flex: d.missed }} />
                </>
              )}
            </span>
          </span>
          <span>
            {d.day === today ? tr('Today') : dates[language].weekDay.format(atMidday(d.day))}
          </span>
        </button>
      ))}
    </div>
  );
}

interface Props {
  library: Library;
  day: string;
  dismiss: () => void;
  openMissed: () => void;
}

export function StudyStats({ library, day, dismiss, openMissed }: Props) {
  const [reviews, setReviews] = useState<Review[]>();
  const [forecast, setForecast] = useState(false);
  const [focus, setFocus] = useState(6);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const { profile: p, cards } = library;
  useEffect(() => {
    let active = true;
    setFailed(false);
    setReviews(undefined);
    reviewsBetween(addLogicalDays(day, -13), day)
      .then((data) => {
        if (active) setReviews(data);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [day, attempt]);
  const history = useMemo(() => studyHistory(reviews ?? [], cards, day), [reviews, cards, day]);
  const schedule = useMemo(() => reviewForecast(cards.values(), day), [cards, day]);
  const { week, previous, modes, unresolved, activeDays } = history;
  const selected = history.days[focus];
  const planned = schedule.days[focus];
  const previousAccuracy = accuracy(previous);
  const change =
    previousAccuracy !== undefined && week.total ? accuracy(week)! - previousAccuracy : undefined;
  const today = history.days[6];
  const complete = p.lastCompletedDay === day;
  function changeView(next: boolean) {
    if (next === forecast) return;
    setForecast(next);
    setFocus(next ? 0 : 6);
  }
  return (
    <Sheet title={tr('STUDY STATS')} dismiss={dismiss}>
      <div className="study-stats">
        <div className="stats-profile">
          <div>
            <Sprite name="flame" />
            <b>{p.streak}</b>
            <span>{tr('day streak')}</span>
          </div>
          <div>
            <span className="gold">
              {tr('Lv')} {p.level} ·
            </span>
            <b>{p.xp}</b>
            <span>XP</span>
          </div>
          <div>
            <span className="ice" aria-hidden="true">
              ❄
            </span>
            <b>{p.freezeCards}</b>
            <span>{p.freezeCards === 1 ? tr('freeze') : tr('freezes')}</span>
          </div>
        </div>
        {failed ? (
          <div role="alert">
            {tr('Could not load study history.')}
            <button className="secondary" onClick={() => retry((n) => n + 1)}>
              {tr('Try again')}
            </button>
          </div>
        ) : !reviews ? (
          <p role="status">{tr('Loading study history…')}</p>
        ) : (
          <>
            <div className="stats-layout">
              <section className="stats-graph">
                <div className="stats-tabs" role="group" aria-label={tr('Date range')}>
                  <button aria-pressed={!forecast} onClick={() => changeView(false)}>
                    {tr('Last 7 days')}
                  </button>
                  <button aria-pressed={forecast} onClick={() => changeView(true)}>
                    {tr('Next 7 days')}
                  </button>
                </div>
                <div className="stats-overview">
                  {forecast ? (
                    <>
                      <div>
                        <b>{schedule.total}</b>
                        {tr('Scheduled')}
                      </div>
                      <div>
                        <b>{schedule.days[0].total}</b>
                        {tr('Due today')}
                      </div>
                      <div>
                        <b>{schedule.overdue}</b>
                        {tr('Overdue')}
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <b>{week.total}</b>
                        {tr('Graded')}
                      </div>
                      <div>
                        <b>{percentage(week)}</b>
                        {tr('Accuracy')}
                      </div>
                      <div>
                        <b>{activeDays} / 7</b>
                        {tr('Days active')}
                      </div>
                    </>
                  )}
                </div>
                <Chart
                  days={forecast ? schedule.days : history.days}
                  focus={focus}
                  select={setFocus}
                  forecast={forecast}
                  today={day}
                />
                <div className="stats-day" aria-live="polite">
                  {forecast ? (
                    <>
                      <b>{dates[language].shortDate.format(atMidday(planned.day))}</b>
                      <span>
                        {planned.total} {planned.total === 1 ? tr('review') : tr('reviews')}{' '}
                        {tr('due')}
                      </span>
                    </>
                  ) : (
                    <>
                      <b>{dates[language].shortDate.format(atMidday(selected.day))}</b>
                      <span>
                        <i className="direct" />
                        {selected.direct} {tr('direct')}
                      </span>
                      <span>
                        <i className="helped" />
                        {selected.helped} {tr('hinted')}
                      </span>
                      <span>
                        <i className="wrong" />
                        {selected.missed} {tr('missed')}
                      </span>
                    </>
                  )}
                </div>
                {forecast ? (
                  <p>
                    {schedule.total === 0 && schedule.later
                      ? tr('Next due') +
                        ' ' +
                        dates[language].shortDate.format(atMidday(schedule.later)) +
                        '. '
                      : ''}
                    {tr(
                      'Overdue cards count toward today. Dates may change after you answer. New words and daily limits are excluded.',
                    )}
                  </p>
                ) : !week.total ? (
                  <p>
                    {tr(
                      'Finish a graded card to start your chart. Previews and free practice don’t count.',
                    )}
                  </p>
                ) : (
                  <p>
                    {change === undefined
                      ? tr('Accuracy includes correct answers with hints.')
                      : change === 0
                        ? tr('Accuracy is unchanged from the previous 7 days.')
                        : language === 'zh-CN'
                          ? '正确率比前七天' +
                            (change > 0 ? '上升' : '下降') +
                            Math.abs(change) +
                            ' 个百分点。'
                          : 'Accuracy is ' +
                            Math.abs(change) +
                            ' percentage ' +
                            (Math.abs(change) === 1 ? 'point' : 'points') +
                            (change > 0 ? ' higher' : ' lower') +
                            ' than the previous 7 days.'}
                  </p>
                )}
              </section>
              <section className="stats-notes">
                <div className="stats-checkin">
                  <h2>
                    {complete ? tr('CHECKED IN') : tr('TODAY')} {complete && <Icon name="check" />}
                  </h2>
                  <p>
                    {complete
                      ? tr('Streak secured for today.')
                      : tr('Finish the full daily queue or grade') +
                        ' ' +
                        STREAK_MIN_VALID_REVIEWS +
                        ' ' +
                        tr('cards to keep your streak.')}
                  </p>
                  {!complete && (
                    <div className="row">
                      <progress
                        aria-label={tr('Daily check-in')}
                        max={STREAK_MIN_VALID_REVIEWS}
                        value={today.total}
                      />
                      <b>
                        {today.total} / {STREAK_MIN_VALID_REVIEWS}
                      </b>
                    </div>
                  )}
                  <small>
                    {tr('One freeze covers one missed day. Earn up to two by studying each week.')}
                  </small>
                </div>
                <div className="stats-modes">
                  <h2>{tr('LAST 7 DAYS')}</h2>
                  {(Object.keys(labels) as (keyof typeof labels)[]).map((mode) => {
                    const item = modes[mode];
                    return (
                      <div key={mode}>
                        <span>{tr(labels[mode])}</span>
                        <b>
                          {item.total - item.missed} / {item.total}
                        </b>
                        <b>{percentage(item)}</b>
                      </div>
                    );
                  })}
                  <small>{tr('Correct / graded · Hints count as correct.')}</small>
                  {week.total > 0 && (
                    <div className="week-earnings">
                      <span>
                        {week.xp === undefined ? tr('XP unavailable') : '+' + week.xp + ' XP'}
                      </span>
                      <span>
                        {week.durationMs === undefined
                          ? tr('Timing unavailable')
                          : duration(week.durationMs) + ' ' + tr('graded time')}
                      </span>
                    </div>
                  )}
                </div>
              </section>
            </div>
            {unresolved.length > 0 && (
              <button className="secondary stats-misses" onClick={openMissed}>
                <Icon name="Word Bank" size={18} /> {tr('Review missed words (')}
                {unresolved.length}
                {language === 'zh-CN' ? '）' : ')'} <Icon name="arrow" size={17} />
              </button>
            )}
            <small className="stats-meta">
              {tr('All decks · Study days start at 04:00 Hong Kong time')}
            </small>
          </>
        )}
      </div>
    </Sheet>
  );
}
