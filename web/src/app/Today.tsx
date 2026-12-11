import { useState, type CSSProperties } from 'react';
import { useJobs, useReach, useToday, useTracker } from '@/api/api';
import { Link } from '@tanstack/react-router';
import { AddJobSheet } from './AddJob';
import { DEFAULT_FLOOR, SHALLOWS } from './anchors';
import { buildBoard, zones } from './board';
import { buildBriefing, countWord, dayPart, shoreLines, tide, timeEstimate } from './briefing';
import { buildQueue } from './queue';
import { doneToday } from './dayCount';
import { YourWeek } from './YourWeek';
import { ScreenHead } from './Shell';
import { Waterline } from './Waterline';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Home as a tide report (ADR-029): one sentence on the water, what is on the shore (someone
 * wrote back), what floats above the owner's line today, and the line itself with the week
 * under it. Nothing is shown that the API did not return.
 */
/**
 * Something shared to the app: `/?add=1&url=…&text=…&title=…`, from the share sheet (Android and
 * desktop, the manifest's `share_target`) or an iPhone Shortcut (docs/runbooks/add-a-job.md).
 * Read once, then taken off the address so a reload does not open it again.
 */
function takeShared(): string | null {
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
  const jobs = useJobs();
  const reach = useReach();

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

  const now = new Date();
  const hour = now.getHours();
  const briefing = buildBriefing(today.data, tracker.data, now);
  const words = tide(briefing.total, hour);
  const floor = reach.data?.floor ?? DEFAULT_FLOOR;
  // The openings that float: scored at or over the owner's line, the best three.
  const afloat = today.data.openings
    .filter((o): o is typeof o & { matchScore: number } => o.matchScore !== null && o.matchScore >= floor)
    .sort((a, b) => b.matchScore - a.matchScore)
    .slice(0, 3);
  const rest = Math.max(today.data.openingsTotal, today.data.openings.length) - afloat.length;
  const shore = shoreLines(tracker.data.entries);
  const shallows = jobs.data ? zones(buildBoard(jobs.data.jobs).needs, floor, SHALLOWS).shallows.length : 0;
  const batch = buildQueue(today.data, tracker.data).length;
  const done = doneToday();

  return (
    <main className="screen tide-report">
      <ScreenHead when={`${now.toLocaleDateString('en-GB', { weekday: 'long' })} ${dayPart(hour)}`}>
        {words.say} <span className="say-sub">{words.sub}</span>
      </ScreenHead>
      {shore.length > 0 && (
        <ul className="shore" aria-label="On the shore">
          {shore.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {/* The dive: the one act the report invites, on the first screen. */}
      {batch > 0 && (
        <Link to="/session" className="btn go wide act start">
          {done > 0 ? 'Keep going' : 'Start'} <span className="est">{done > 0 ? `${done} done, ${timeEstimate(batch)} left` : timeEstimate(batch)}</span>
        </Link>
      )}
      {briefing.total > 0 && (
        <ul className="news">
          {briefing.lines.map((line, i) => (
            <li key={line.kind} style={{ '--n': i } as CSSProperties}>
              <p className="t">{line.title}</p>
              {line.kind === 'decide' && afloat.length > 0 ? (
                <>
                  <ul className="afloat" aria-label="Above your line">
                    {afloat.map((o) => (
                      <li key={o.id}>
                        <span className="what">
                          <b>{o.title}</b>
                          <span>{o.company}</span>
                        </span>
                        <span className="gauge">
                          <span className="vh">match </span>
                          {Math.round(o.matchScore)}
                        </span>
                      </li>
                    ))}
                  </ul>
                  {rest > 0 && <p className="s">And {rest} more in your search.</p>}
                </>
              ) : (
                <p className="s">{line.detail}</p>
              )}
            </li>
          ))}
        </ul>
      )}
      <AddFound />
      <div className="water">
        <Waterline floor={floor} />
        {shallows > 0 && (
          <Link to="/search" className="drift">
            {cap(countWord(shallows))} {shallows === 1 ? 'job sits' : 'jobs sit'} in the shallows, just under your line
          </Link>
        )}
        <YourWeek />
      </div>
    </main>
  );
}
