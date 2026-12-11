import { useEffect, useRef, useState } from 'react';
import { useJobs, useReach, type Job } from '@/api/api';
import { AddJobSheet } from './AddJob';
import { anchorsFor, DEFAULT_FLOOR, SHALLOWS, skillName } from './anchors';
import { buildBoard, host, matchMark, zones, type BoardRow } from './board';
import { countWord, onShore } from './briefing';
import { RowSheet } from './RowSheet';
import { ScreenHead } from './Shell';
import { AnchorList, Waterline } from './Waterline';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * The search as water (ADR-029). The owner's match floor is the surface: what is worth acting on
 * floats above it, sent applications are out at sea, and everything else sits under the line by
 * depth. The shallows (just under) each name the one ask that holds them there. Passed and closed
 * jobs rest on the seabed, folded behind their count. A row opens its sheet: the fit, the posting
 * text and the actions its state allows.
 */
export function SearchPage() {
  const jobs = useJobs();
  const reach = useReach();
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  // The row each sheet opened from, so focus can go back to it on close.
  const rowEls = useRef(new Map<string, HTMLButtonElement>());
  const returnTo = useRef<string | null>(null);
  const sheetKey = useRef('none');
  const lastJob = useRef<Job | null>(null);

  const open = (id: string) => {
    returnTo.current = id;
    setSelected(id);
  };

  useEffect(() => {
    if (selected !== null) return;
    const id = returnTo.current;
    returnTo.current = null;
    if (id === null) return;
    const row = rowEls.current.get(id);
    if (!row) return;
    // A row folded away on the seabed cannot take focus: go to its fold instead.
    const fold = row.closest('details');
    const target = fold && !fold.open ? fold.querySelector('summary') : row;
    (target as HTMLElement | null)?.focus({ preventScroll: true });
  }, [selected]);

  if (jobs.isPending) {
    return (
      <main className="screen" aria-busy="true">
        <ScreenHead>Search</ScreenHead>
        <p className="sub" role="status">
          Loading your search.
        </p>
      </main>
    );
  }

  if (jobs.isError) {
    return (
      <main className="screen">
        <ScreenHead>Search</ScreenHead>
        <p className="sub" role="alert">
          Could not load your search{jobs.error.message ? `: ${jobs.error.message}` : ''}.
        </p>
        <button type="button" className="btn go act" onClick={() => void jobs.refetch()}>
          Try again
        </button>
      </main>
    );
  }

  const board = buildBoard(jobs.data.jobs);
  // Someone wrote back: these wash up on the shore, warm and first. The rest of what was sent is out at sea.
  const shore = board.waiting.filter(({ job }) => onShore(job.stage));
  const atSea = board.waiting.filter(({ job }) => !onShore(job.stage));
  const count = jobs.data.jobs.length;
  const floor = reach.data?.floor ?? DEFAULT_FLOOR;
  const water = zones(board.needs, floor, SHALLOWS);
  // Postings not scored yet: the Cron reads a few every 15 minutes, so this number only goes down.
  const unread = water.reading.length;
  const shallowIds = new Set(water.shallows.map(({ job }) => job.id));
  const { anchors, heldBy } = reach.data ? anchorsFor(reach.data, shallowIds) : { anchors: [], heldBy: new Map<string, string>() };
  const held = (row: BoardRow) => {
    const skill = heldBy.get(row.job.id);
    return skill ? `Held by ${skillName(skill)}` : 'Just under';
  };
  const below = water.shallows.length + water.reading.length + water.deep.length + board.closed.length;
  // Keyed by the last job opened, not by null: remounting on close would cut the sheet's slide-out short.
  if (selected !== null) sheetKey.current = selected;
  // A job the owner just removed leaves the list while its sheet is open: the sheet keeps the last
  // copy so its "Removed" line and Undo stay on screen until it is closed.
  const found = selected === null ? null : (jobs.data.jobs.find((j) => j.id === selected) ?? null);
  if (found) lastJob.current = found;
  const selectedJob: Job | null = found ?? (selected !== null && lastJob.current?.id === selected ? lastJob.current : null);
  const rowProps = { onOpen: open, register: (id: string, el: HTMLButtonElement | null) => (el ? rowEls.current.set(id, el) : rowEls.current.delete(id)) };

  return (
    <main className="screen">
      <ScreenHead>
        Your <em>search.</em>
      </ScreenHead>
      <button type="button" className="btn sm act" onClick={() => setAdding(true)}>
        Add a job
      </button>
      <AddJobSheet open={adding} onClose={() => setAdding(false)} />
      <RowSheet key={sheetKey.current} job={selectedJob} onClose={() => setSelected(null)} />
      {count === 0 ? (
        <p className="quiet">No jobs yet. Ones you add or find land here.</p>
      ) : (
        <>
          <p className="sub">{tide(count, water.surface.length, water.shallows.length, unread)}</p>
          <Group title="On the shore" rows={shore} kind="shore" {...rowProps} />
          <Group title="Surface" rows={water.surface} kind="lead" {...rowProps} />
          <Group title="Out at sea" rows={atSea} {...rowProps} />
          {below > 0 && (
            <div className="water">
              <Waterline floor={floor} />
              <Group title="Shallows" rows={water.shallows} tagFor={held} {...rowProps} />
              <AnchorList anchors={anchors} />
              <Group title="Still being read" rows={water.reading} {...rowProps} />
              <Group title="Deep" rows={water.deep} {...rowProps} />
              {board.closed.length > 0 && (
                <details className="fold">
                  <summary>
                    <span>Seabed</span> <span className="n">{board.closed.length}</span>
                  </summary>
                  <ClosedRows rows={board.closed} {...rowProps} />
                </details>
              )}
            </div>
          )}
        </>
      )}
    </main>
  );
}

/** The line under the heading: how much is above the owner's line, how much just under it, and what is still being read. */
function tide(count: number, surface: number, shallows: number, unread: number): string {
  const parts = [`${count} ${count === 1 ? 'job' : 'jobs'}.`];
  if (surface === 0 && shallows === 0) parts.push('Nothing above your line yet.');
  else if (shallows === 0) parts.push(`${cap(countWord(surface))} above your line.`);
  else if (surface === 0) parts.push(`Nothing above your line yet, ${countWord(shallows)} just under it.`);
  else parts.push(`${cap(countWord(surface))} above your line, ${countWord(shallows)} just under it.`);
  if (unread > 0) parts.push(`${unread} waiting to be read and scored.`);
  return parts.join(' ');
}

interface RowProps {
  onOpen: (id: string) => void;
  register: (id: string, el: HTMLButtonElement | null) => void;
  /** The word on the right of a row; the board's status when not given. */
  tagFor?: (row: BoardRow) => string;
}

/** The seabed grows without end (every pass lands here), so it shows a page at a time. Nothing is deleted. */
const CLOSED_PAGE = 25;

function ClosedRows({ rows, ...props }: { rows: BoardRow[] } & RowProps) {
  const [shown, setShown] = useState(CLOSED_PAGE);
  const left = rows.length - shown;
  return (
    <>
      <Rows rows={rows.slice(0, shown)} {...props} />
      {left > 0 && (
        <button type="button" className="btn sm act" onClick={() => setShown(shown + CLOSED_PAGE)}>
          Show {Math.min(left, CLOSED_PAGE)} more <span className="vh">of {left} not shown</span>
        </button>
      )}
    </>
  );
}

function Group({ title, rows, kind, ...props }: { title: string; rows: BoardRow[]; kind?: 'lead' | 'shore' } & RowProps) {
  if (rows.length === 0) return null;
  return (
    <section className={kind ? `group ${kind}` : 'group'} aria-label={title}>
      <h2>
        <span>{title}</span> <span className="n">{rows.length}</span>
      </h2>
      <Rows rows={rows} {...props} />
    </section>
  );
}

/** The row's match: the number (its name is "match N"), "filtered", or "not read yet". */
function MatchTag({ job }: { job: Job }) {
  const mark = matchMark(job);
  if (mark.kind === 'filtered') return <span className="r-match muted">filtered</span>;
  if (mark.kind === 'unread') return <span className="r-match muted">not read yet</span>;
  return (
    <span className="r-match">
      <span className="vh">match </span>
      {mark.n}
    </span>
  );
}

function Rows({ rows, onOpen, register, tagFor }: { rows: BoardRow[] } & RowProps) {
  return (
    <ul className="rows">
      {rows.map((row) => {
        const { job, status } = row;
        const where = [job.company, job.location ?? host(job.url)].filter(Boolean).join(' · ');
        return (
          <li key={job.id}>
            <button
              type="button"
              className="row"
              aria-haspopup="dialog"
              ref={(el) => register(job.id, el)}
              onClick={() => onOpen(job.id)}
            >
              <span className="r-main">
                <span className="r-t">{job.title}</span>
                <span className="r-s">{where}</span>
              </span>
              <span className="r-side">
                <MatchTag job={job} />
                <span className="r-tag">{tagFor ? tagFor(row) : status}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
