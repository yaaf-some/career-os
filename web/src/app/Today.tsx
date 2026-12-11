import { useState, type CSSProperties } from 'react';
import { useJobs, useReach, useToday, useTracker } from '@/api/api';
import { Link } from '@tanstack/react-router';
import { AddJobSheet } from './AddJob';
import { DEFAULT_FLOOR, SHALLOWS } from './anchors';
import { buildBoard, zones } from './board';
import { buildBriefing, dayPart, onShore, shoreSay, tide, timeEstimate } from './briefing';
import { buildQueue } from './queue';
import { doneToday } from './dayCount';
import { Dive, MatchTag, useRowSheet, ZoneHead } from './Dive';
import { YourWeek } from './YourWeek';
import { ScreenHead } from './Shell';
import { Waterline } from './Waterline';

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

/** Add a job found anywhere: a quiet button in the sky, and the sheet it opens. */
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

/**
 * The whole app is one body of water (ADR-029), and this is it. No tabs: the top is a tide report
 * in the air (one sentence on the water, who wrote back, and what floats above the owner's line),
 * the line itself is the match floor, and scrolling down dives through everything under it.
 * Nothing is shown that the API did not return.
 */
export function TodayPage() {
  const today = useToday();
  const tracker = useTracker();
  const jobs = useJobs();
  const reach = useReach();
  const { sheet, rowProps } = useRowSheet(jobs.data?.jobs);

  const now = new Date();
  const floor = reach.data?.floor ?? DEFAULT_FLOOR;
  const board = jobs.data ? buildBoard(jobs.data.jobs) : null;
  const water = board ? zones(board.needs, floor, SHALLOWS) : null;
  // Someone wrote back: these wash up on the shore, the one warm, dry place.
  const shore = board ? board.waiting.filter(({ job }) => onShore(job.stage)) : [];

  return (
    <main className="sea">
      <section className="sky" aria-label="Tide report" aria-busy={today.isPending || tracker.isPending}>
        <Report today={today} tracker={tracker} now={now} />
        {/* The one act the report invites sits right under its sentence, on the first screen whatever floats. */}
        {today.data && tracker.data && <StartPill batch={buildQueue(today.data, tracker.data).length} />}
        {shore.length > 0 && (
          <ul className="shore" aria-label="On the shore">
            {shore.map(({ job }) => (
              <li key={job.id}>
                <button
                  type="button"
                  className="back"
                  aria-haspopup="dialog"
                  ref={(el) => rowProps.register(job.id, el)}
                  onClick={() => rowProps.onOpen(job.id)}
                >
                  {onShore(job.stage) && shoreSay(job.stage, job.company || 'Someone', job.title)}
                </button>
              </li>
            ))}
          </ul>
        )}
        {water && water.surface.length > 0 && (
          <section className="zone-sec surface" aria-label="Surface">
            <ZoneHead name="Surface" hint="act on these" n={water.surface.length} />
            <ul className="floats">
              {water.surface.map(({ job, status }, i) => (
                <li key={job.id} style={{ '--i': Math.min(i, 3) } as CSSProperties}>
                  <button
                    type="button"
                    className="float"
                    aria-haspopup="dialog"
                    ref={(el) => rowProps.register(job.id, el)}
                    onClick={() => rowProps.onOpen(job.id)}
                  >
                    <span className="r-main">
                      <span className="r-t">{job.title}</span>
                      <span className="r-s">{job.company}</span>
                      {status === 'To send' && <span className="r-tag">To send</span>}
                    </span>
                    <MatchTag job={job} />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {jobs.isPending ? (
          <p className="quiet" role="status">
            Loading your search.
          </p>
        ) : jobs.isError ? (
          <div className="quiet">
            <p role="alert">Could not load your search{jobs.error.message ? `: ${jobs.error.message}` : ''}.</p>
            <button type="button" className="btn act" onClick={() => void jobs.refetch()}>
              Try again
            </button>
          </div>
        ) : jobs.data.jobs.length === 0 ? (
          <p className="quiet">No jobs yet. Ones you add or find land here.</p>
        ) : null}
        <AddFound />
      </section>
      <Waterline floor={floor} />
      <div className="under">
        {board && water && <Dive board={board} water={water} reach={reach.data} tracker={tracker.data} rowProps={rowProps} />}
        <YourWeek />
      </div>
      {sheet}
    </main>
  );
}

/**
 * The report's headline: the day, then one sentence on the water. The heading stays in one place
 * while the briefing loads, so the You link beside it is the same button throughout.
 */
function Report({ today, tracker, now }: { today: ReturnType<typeof useToday>; tracker: ReturnType<typeof useTracker>; now: Date }) {
  const when = `${now.toLocaleDateString('en-GB', { weekday: 'long' })} ${dayPart(now.getHours())}`;
  const pending = today.isPending || tracker.isPending;
  const failed = !pending && (today.isError || tracker.isError);
  const words = !pending && !failed && today.data && tracker.data ? tide(buildBriefing(today.data, tracker.data, now).total, now.getHours()) : null;
  const reason = (today.error ?? tracker.error)?.message;

  return (
    <>
      <ScreenHead when={when}>
        {words ? (
          <>
            {words.say} <span className="say-sub">{words.sub}</span>
          </>
        ) : pending ? (
          'Reading the water.'
        ) : (
          "Can't see the water."
        )}
      </ScreenHead>
      {pending && (
        <p className="sub" role="status">
          Loading your briefing.
        </p>
      )}
      {failed && (
        <>
          <p className="sub" role="alert">
            Could not load your briefing{reason ? `: ${reason}` : ''}.
          </p>
          <button
            type="button"
            className="btn act"
            onClick={() => {
              void today.refetch();
              void tracker.refetch();
            }}
          >
            Try again
          </button>
        </>
      )}
    </>
  );
}

/** The one act the report invites, in the one warm colour: dive into what needs you, a card at a time. */
function StartPill({ batch }: { batch: number }) {
  const done = doneToday();
  if (batch === 0) return null;
  return (
    <Link to="/session" className="btn go wide act start">
      {done > 0 ? 'Keep going' : 'Start'}{' '}
      <span className="est">{done > 0 ? `${done} done, ${timeEstimate(batch)} left` : timeEstimate(batch)}</span>
    </Link>
  );
}
