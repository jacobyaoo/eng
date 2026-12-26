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
const weekDay = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
const shortDate = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});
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
      aria-label={forecast ? 'Scheduled reviews' : 'Daily results'}
    >
      {days.map((d, i) => (
        <button
          key={d.day}
          aria-pressed={focus === i}
          onClick={() => select(i)}
          aria-label={d.day + ', ' + d.total + (forecast ? ' scheduled' : ' graded')}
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
          <span>{d.day === today ? 'Today' : weekDay.format(atMidday(d.day))}</span>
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
    <Sheet title="STUDY STATS" dismiss={dismiss}>
      <div className="study-stats">
        <div className="stats-profile">
          <div>
            <Sprite name="flame" />
            <b>{p.streak}</b>
            <span>day streak</span>
          </div>
          <div>
            <span className="gold">Lv {p.level} ·</span>
            <b>{p.xp}</b>
            <span>XP</span>
          </div>
          <div>
            <span className="ice" aria-hidden="true">
              ❄
            </span>
            <b>{p.freezeCards}</b>
            <span>{p.freezeCards === 1 ? 'freeze' : 'freezes'}</span>
          </div>
        </div>
        {failed ? (
          <div role="alert">
            Could not load study history.
            <button className="secondary" onClick={() => retry((n) => n + 1)}>
              Try again
            </button>
          </div>
        ) : !reviews ? (
          <p role="status">Loading study history…</p>
        ) : (
          <>
            <div className="stats-layout">
              <section className="stats-graph">
                <div className="stats-tabs" role="group" aria-label="Date range">
                  <button aria-pressed={!forecast} onClick={() => changeView(false)}>
                    Last 7 days
                  </button>
                  <button aria-pressed={forecast} onClick={() => changeView(true)}>
                    Next 7 days
                  </button>
                </div>
                <div className="stats-overview">
                  {forecast ? (
                    <>
                      <div>
                        <b>{schedule.total}</b>Scheduled
                      </div>
                      <div>
                        <b>{schedule.days[0].total}</b>Due today
                      </div>
                      <div>
                        <b>{schedule.overdue}</b>Overdue
                      </div>
                    </>
                  ) : (
                    <>
                      <div>
                        <b>{week.total}</b>Graded
                      </div>
                      <div>
                        <b>{percentage(week)}</b>Accuracy
                      </div>
                      <div>
                        <b>{activeDays} / 7</b>Days active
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
                      <b>{shortDate.format(atMidday(planned.day))}</b>
                      <span>
                        {planned.total} {planned.total === 1 ? 'review' : 'reviews'} due
                      </span>
                    </>
                  ) : (
                    <>
                      <b>{shortDate.format(atMidday(selected.day))}</b>
                      <span>
                        <i className="direct" />
                        {selected.direct} direct
                      </span>
                      <span>
                        <i className="helped" />
                        {selected.helped} hinted
                      </span>
                      <span>
                        <i className="wrong" />
                        {selected.missed} missed
                      </span>
                    </>
                  )}
                </div>
                {forecast ? (
                  <p>
                    {schedule.total === 0 && schedule.later
                      ? 'Next due ' + shortDate.format(atMidday(schedule.later)) + '. '
                      : ''}
                    Overdue cards count toward today. Dates may change after you answer. New words
                    and daily limits are excluded.
                  </p>
                ) : !week.total ? (
                  <p>
                    Finish a graded card to start your chart. Previews and free practice don’t
                    count.
                  </p>
                ) : (
                  <p>
                    {change === undefined
                      ? 'Accuracy includes correct answers with hints.'
                      : change === 0
                        ? 'Accuracy is unchanged from the previous 7 days.'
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
                    {complete ? 'CHECKED IN' : 'TODAY'} {complete && <Icon name="check" />}
                  </h2>
                  <p>
                    {complete
                      ? 'Streak secured for today.'
                      : 'Finish the full daily queue or grade ' +
                        STREAK_MIN_VALID_REVIEWS +
                        ' cards to keep your streak.'}
                  </p>
                  {!complete && (
                    <div className="row">
                      <progress
                        aria-label="Daily check-in"
                        max={STREAK_MIN_VALID_REVIEWS}
                        value={today.total}
                      />
                      <b>
                        {today.total} / {STREAK_MIN_VALID_REVIEWS}
                      </b>
                    </div>
                  )}
                  <small>
                    One freeze covers one missed day. Earn up to two by studying each week.
                  </small>
                </div>
                <div className="stats-modes">
                  <h2>LAST 7 DAYS</h2>
                  {(Object.keys(labels) as (keyof typeof labels)[]).map((mode) => {
                    const item = modes[mode];
                    return (
                      <div key={mode}>
                        <span>{labels[mode]}</span>
                        <b>
                          {item.total - item.missed} / {item.total}
                        </b>
                        <b>{percentage(item)}</b>
                      </div>
                    );
                  })}
                  <small>Correct / graded · Hints count as correct.</small>
                  {week.total > 0 && (
                    <div className="week-earnings">
                      <span>
                        {week.xp === undefined ? 'XP unavailable' : '+' + week.xp + ' XP'}
                      </span>
                      <span>
                        {week.durationMs === undefined
                          ? 'Timing unavailable'
                          : duration(week.durationMs) + ' graded time'}
                      </span>
                    </div>
                  )}
                </div>
              </section>
            </div>
            {unresolved.length > 0 && (
              <button className="secondary stats-misses" onClick={openMissed}>
                <Icon name="Word Bank" size={18} /> Review missed words ({unresolved.length}){' '}
                <Icon name="arrow" size={17} />
              </button>
            )}
            <small className="stats-meta">
              All decks · Study days start at 04:00 Hong Kong time
            </small>
          </>
        )}
      </div>
    </Sheet>
  );
}
