import { useState } from 'react';
import { useJobs } from '@/api/api';
import { AddJobSheet } from './AddJob';
import { buildBoard, host, safeLink, type BoardRow } from './board';
import { countWord } from './briefing';
import { ScreenHead } from './Shell';

/**
 * The status board: every job, one line each, grouped by who has the next move. Closed jobs
 * fold away behind their count. Rows open the posting; job text and actions come with the session.
 */
export function SearchPage() {
  const jobs = useJobs();
  const [adding, setAdding] = useState(false);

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

  return (
    <main className="screen">
      <ScreenHead>
        Your <em>search.</em>
      </ScreenHead>
      <button type="button" className="btn sm act" onClick={() => setAdding(true)}>
        Add a job
      </button>
      <AddJobSheet open={adding} onClose={() => setAdding(false)} />
      {count === 0 ? (
        <p className="quiet">No jobs yet. Ones you add or find land here.</p>
      ) : (
        <>
          <p className="sub">
            {count} {count === 1 ? 'job' : 'jobs'}, {countWord(board.needs.length)} {board.needs.length === 1 ? 'needs' : 'need'} you.
          </p>
          <Group title="Needs you" rows={board.needs} lead />
          <Group title="Waiting on them" rows={board.waiting} />
          {board.closed.length > 0 && (
            <details className="fold">
              <summary>
                <span>Closed</span> <span className="n">{board.closed.length}</span>
              </summary>
              <Rows rows={board.closed} />
            </details>
          )}
        </>
      )}
    </main>
  );
}

function Group({ title, rows, lead = false }: { title: string; rows: BoardRow[]; lead?: boolean }) {
  if (rows.length === 0) return null;
  return (
    <section className={lead ? 'group lead' : 'group'} aria-label={title}>
      <h2>
        <span>{title}</span> <span className="n">{rows.length}</span>
      </h2>
      <Rows rows={rows} />
    </section>
  );
}

function Rows({ rows }: { rows: BoardRow[] }) {
  return (
    <ul className="rows">
      {rows.map(({ job, status }) => {
        const href = safeLink(job.url);
        const where = [job.company, job.location ?? host(job.url)].filter(Boolean).join(' · ');
        const body = (
          <>
            <span className="r-main">
              <span className="r-t">{job.title}</span>
              <span className="r-s">{where}</span>
            </span>
            <span className="r-tag">{status}</span>
          </>
        );
        return (
          <li key={job.id}>
            {href ? (
              <a className="row" href={href} target="_blank" rel="noopener noreferrer">
                {body}
              </a>
            ) : (
              <div className="row">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
