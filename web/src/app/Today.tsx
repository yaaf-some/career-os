import { useState, type CSSProperties } from 'react';
import { useToday, useTracker } from '@/api/api';
import { Link } from '@tanstack/react-router';
import { AddJobSheet } from './AddJob';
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
/**
 * Something shared to the app: `/?add=1&url=…&text=…&title=…`, from the share sheet (Android and
 * desktop, the manifest's `share_target`) or an iPhone Shortcut (docs/runbooks/add-a-job.md).
 * Read once, then taken off the address so a reload does not open it again.
 */
export function takeShared(): string | null {
  if (typeof window === 'undefined') return null;
  const q = new URLSearchParams(window.location.search);
  if (!['add', 'url', 'text', 'title'].some((k) => q.has(k))) return null;
  const shared = [q.get('title'), q.get('text'), q.get('url')]
    .map((v) => v?.trim() ?? '')
    .filter((v, i, all) => v !== '' && all.indexOf(v) === i)
    .join('\n');
  window.history.replaceState(window.history.state, '', window.location.pathname);
  return shared;
}

/** Add a job found anywhere: the button under the briefing, and the sheet it opens. */
function AddFound() {
  const [shared] = useState(takeShared);
  const [open, setOpen] = useState(shared !== null);
  return (
    <>
      <button type="button" className="btn wide add-found" onClick={() => setOpen(true)}>
        Add a job you found
      </button>
      <AddJobSheet open={open} onClose={() => setOpen(false)} initial={shared ?? undefined} />
    </>
  );
}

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
      <AddFound />
      <YourWeek />
    </main>
  );
}
