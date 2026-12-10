import { useEffect, useRef, useState } from 'react';
import { useJobs, type Job } from '@/api/api';
import { AddJobSheet } from './AddJob';
import { buildBoard, host, matchMark, type BoardRow } from './board';
import { countWord } from './briefing';
import { OneSkillAway } from './Reach';
import { RowSheet } from './RowSheet';
import { ScreenHead } from './Shell';

/**
 * The status board: every job, one line each, grouped by who has the next move. Closed jobs
 * fold away behind their count. A row opens its sheet: the fit, the posting text and the actions
 * its state allows.
 */
export function SearchPage() {
  const jobs = useJobs();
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
    // A row folded away in Closed cannot take focus: go to its fold instead.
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
  const count = jobs.data.jobs.length;
  // Postings not scored yet: the Cron reads a few every 15 minutes, so this number only goes down.
  const unread = board.needs.filter(({ job }) => job.matchScore === null).length;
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
          <p className="sub">
            {count} {count === 1 ? 'job' : 'jobs'}, {countWord(board.needs.length)} {board.needs.length === 1 ? 'needs' : 'need'} you.
            {unread > 0 && ` ${unread} waiting to be read and scored.`}
          </p>
          <Group title="Needs you" rows={board.needs} lead {...rowProps} />
          <Group title="Waiting on them" rows={board.waiting} {...rowProps} />
          <OneSkillAway />
          {board.closed.length > 0 && (
            <details className="fold">
              <summary>
                <span>Closed</span> <span className="n">{board.closed.length}</span>
              </summary>
              <ClosedRows rows={board.closed} {...rowProps} />
            </details>
          )}
        </>
      )}
    </main>
  );
}

interface RowProps {
  onOpen: (id: string) => void;
  register: (id: string, el: HTMLButtonElement | null) => void;
}

/** Closed grows without end (every pass lands here), so it shows a page at a time. Nothing is deleted. */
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

function Group({ title, rows, lead = false, ...props }: { title: string; rows: BoardRow[]; lead?: boolean } & RowProps) {
  if (rows.length === 0) return null;
  return (
    <section className={lead ? 'group lead' : 'group'} aria-label={title}>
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

function Rows({ rows, onOpen, register }: { rows: BoardRow[] } & RowProps) {
  return (
    <ul className="rows">
      {rows.map(({ job, status }) => {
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
                <span className="r-tag">{status}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
