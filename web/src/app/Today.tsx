import type { CSSProperties } from 'react';
import { useToday, useTracker } from '@/api/api';
import { Link } from '@tanstack/react-router';
import { buildBriefing, headline, timeEstimate } from './briefing';
import { buildQueue } from './queue';
import { doneToday } from './dayCount';
import { Ring } from './Ring';
import { YourWeek } from './YourWeek';
import { ScreenHead } from './Shell';

/**
 * Home: what needs the owner today, a few lines each with the thing itself. Nothing is
 * shown that the API did not return; replies and the agenda wait for mail and calendar.
 */
export function TodayPage() {
  const today = useToday();
  const tracker = useTracker();

  if (today.isPending || tracker.isPending) {
    return (
      <main className="screen" aria-busy="true">
        <ScreenHead>Today</ScreenHead>
        <p className="sub" role="status">
          Loading your briefing.
        </p>
      </main>
    );
  }

  if (today.isError || tracker.isError) {
    const reason = (today.error ?? tracker.error)?.message;
    return (
      <main className="screen">
        <ScreenHead>Today</ScreenHead>
        <p className="sub" role="alert">
          Could not load your briefing{reason ? `: ${reason}` : ''}.
        </p>
        <button
          type="button"
          className="btn go act"
          onClick={() => {
            void today.refetch();
            void tracker.refetch();
          }}
        >
          Try again
        </button>
      </main>
    );
  }

  const briefing = buildBriefing(today.data, tracker.data);
  const title = headline(briefing.total);
  const batch = buildQueue(today.data, tracker.data).length;
  const done = doneToday();

  return (
    <main className="screen">
      <ScreenHead>
        {title.lead} <em>{title.accent}</em>
      </ScreenHead>
      <Ring done={done} left={batch} />
      {batch > 0 && (
        <Link to="/session" className="btn go wide act start">
          {done > 0 ? 'Keep going' : 'Start'} <span className="est">{timeEstimate(batch)}</span>
        </Link>
      )}
      {briefing.total === 0 ? (
        <p className="quiet">Nothing needs you today. Tomorrow starts fresh.</p>
      ) : (
        <ul className="news">
          {briefing.lines.map((line, i) => (
            <li key={line.kind} style={{ '--n': i } as CSSProperties}>
              <p className="t">{line.title}</p>
              <p className="s">{line.detail}</p>
            </li>
          ))}
        </ul>
      )}
      <YourWeek />
    </main>
  );
}
