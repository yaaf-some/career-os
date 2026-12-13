import { type CSSProperties, useState } from 'react';
import { useWeek } from '@/api/api';
import { Sheet } from './Sheet';
import { buildWeek, weekStart } from './week';

const DAY_FMT: Intl.DateTimeFormatOptions = { weekday: 'short' };

/**
 * "Your week": a quiet row on Today that opens the week's recap (decided and sent, by day, and
 * what was sent). It resets on Monday and carries nothing over: no streaks, no targets. The row
 * shows only once something happened this week, and says nothing while it loads or fails.
 */
export function YourWeek() {
  const [since] = useState(() => weekStart().toISOString());
  const [open, setOpen] = useState(false);
  const week = useWeek(since);
  if (!week.data) return null;
  const summary = buildWeek(week.data);
  if (summary.decided + summary.sent === 0) return null;
  const line = `${summary.decided} decided, ${summary.sent} sent`;
  const max = Math.max(1, ...summary.days.map((d) => d.decided + d.sent));

  return (
    <>
      <button type="button" className="week-row" onClick={() => setOpen(true)}>
        <span className="t">Your week</span>
        <span className="s">{line}</span>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title="Your week">
        <div className="week">
          <p className="week-totals">
            <span>
              <b>{summary.decided}</b> decided
            </span>
            <span>
              <b>{summary.sent}</b> sent
            </span>
          </p>
          <ol
            className="week-days"
            aria-label={summary.days
              .filter((d) => !d.future)
              .map((d) => `${d.name}: ${d.decided} decided, ${d.sent} sent`)
              .join('. ')}
          >
            {summary.days.map((d, i) => (
              <li
                key={i}
                aria-hidden="true"
                data-today={d.today || undefined}
                data-future={d.future || undefined}
              >
                <span
                  className="col"
                  style={
                    {
                      '--h': (d.decided + d.sent) / max,
                      '--s': d.sent / Math.max(1, d.decided + d.sent),
                    } as CSSProperties
                  }
                >
                  {d.sent > 0 && <i className="sent" />}
                  {d.decided > 0 && <i className="dec" />}
                </span>
                <span className="day">{d.letter}</span>
              </li>
            ))}
          </ol>
          {week.data.sent.length > 0 && (
            <>
              <h3>Sent this week</h3>
              <ul className="week-sent">
                {week.data.sent.map((s) => (
                  <li key={s.jobId}>
                    {/* Title and company are the posting's words: text only. */}
                    <span className="what">
                      <b>{s.title}</b>
                      <span>{s.company}</span>
                    </span>
                    <span className="when">{new Date(s.at).toLocaleDateString('en-GB', DAY_FMT)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
          <p className="quiet">A new week starts Monday. Nothing carries over.</p>
        </div>
      </Sheet>
    </>
  );
}
