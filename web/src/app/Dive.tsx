import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Job, Reach, Tracker } from '@/api/api';
import { anchorsFor, SHALLOWS, skillName } from './anchors';
import { host, matchMark, type Board, type BoardRow, type Zones } from './board';
import { countWord, drift } from './briefing';
import { RowSheet } from './RowSheet';
import { AnchorList } from './Waterline';

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export interface RowProps {
  onOpen: (id: string) => void;
  register: (id: string, el: HTMLButtonElement | null) => void;
}

/**
 * The one row sheet for the whole water: any job, wherever it floats or sinks, opens here, and
 * focus goes back to the row it came from when the sheet closes.
 */
export function useRowSheet(jobs: Job[] | undefined): { sheet: ReactNode; rowProps: RowProps } {
  const [selected, setSelected] = useState<string | null>(null);
  const rowEls = useRef(new Map<string, HTMLButtonElement>());
  const returnTo = useRef<string | null>(null);
  const sheetKey = useRef('none');
  const lastJob = useRef<Job | null>(null);

  const onOpen = useCallback((id: string) => {
    returnTo.current = id;
    setSelected(id);
  }, []);
  const register = useCallback((id: string, el: HTMLButtonElement | null) => {
    if (el) rowEls.current.set(id, el);
    else rowEls.current.delete(id);
  }, []);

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

  // Keyed by the last job opened, not by null: remounting on close would cut the sheet's slide-out short.
  if (selected !== null) sheetKey.current = selected;
  // A job the owner just removed leaves the list while its sheet is open: the sheet keeps the last
  // copy so its "Removed" line and Undo stay on screen until it is closed.
  const found = selected === null ? null : (jobs?.find((j) => j.id === selected) ?? null);
  if (found) lastJob.current = found;
  const job: Job | null = found ?? (selected !== null && lastJob.current?.id === selected ? lastJob.current : null);

  return {
    sheet: <RowSheet key={sheetKey.current} job={job} onClose={() => setSelected(null)} />,
    rowProps: { onOpen, register },
  };
}

/** A zone's name, stuck to the top of the screen while its rows scroll under it. */
export function ZoneHead({ name, hint, n }: { name: string; hint: string; n?: number }) {
  return (
    <h2 className="zone">
      <span>{name}</span> <small>{hint}</small>
      {n !== undefined && <span className="vh">, {n}</span>}
    </h2>
  );
}

/**
 * Under the owner's line (ADR-029). Scrolling down is diving: what was sent drifts out at sea,
 * the shallows each name the one ask that holds them under, and the deep fades the further down
 * it goes. The seabed keeps what the owner let sink, folded behind its count.
 */
export function Dive({
  board,
  water,
  reach,
  tracker,
  rowProps,
}: {
  board: Board;
  water: Zones;
  reach: Reach | undefined;
  tracker: Tracker | undefined;
  rowProps: RowProps;
}) {
  const shallowIds = new Set(water.shallows.map(({ job }) => job.id));
  const { anchors, heldBy } = reach ? anchorsFor(reach, shallowIds) : { anchors: [], heldBy: new Map<string, string>() };
  // Someone wrote back to the rest of what was sent: those are on the shore, above the water.
  const atSea = board.waiting.filter(({ job }) => job.stage === 'applied');
  const entries = new Map((tracker?.entries ?? []).map((e) => [e.jobId, e]));
  const now = new Date();

  return (
    <>
      {atSea.length > 0 && (
        <section className="zone-sec at-sea" aria-label="Out at sea">
          <ZoneHead name="Out at sea" hint="sent, waiting to hear" n={atSea.length} />
          <ul className="bottles">
            {atSea.map(({ job }) => {
              const entry = entries.get(job.id);
              const out = entry ? drift(entry.lastActivityAt, now) : null;
              const due = Boolean(entry?.nextFollowUpAt && new Date(entry.nextFollowUpAt) <= now);
              return (
                <li key={job.id} style={{ '--far': out?.far ?? 0 } as CSSProperties}>
                  <button
                    type="button"
                    className="bottle"
                    aria-haspopup="dialog"
                    ref={(el) => rowProps.register(job.id, el)}
                    onClick={() => rowProps.onOpen(job.id)}
                  >
                    <i aria-hidden="true" data-due={due || undefined} />
                    <span className="r-main">
                      <b>{job.company || host(job.url) || job.title}</b>
                      <span className="r-s">{job.title}</span>
                      <span className={due ? 'r-held' : 'r-s'}>{due ? 'A follow-up is due' : out ? `Sent ${out.words}` : 'Sent'}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="horizon" aria-hidden="true">
            <span>Sent today</span>
            <span>3 weeks</span>
          </p>
        </section>
      )}
      <Zone name="Shallows" hint={`within ${SHALLOWS} points`} rows={water.shallows} rowProps={rowProps} held={(id) => heldBy.get(id)}>
        <AnchorList anchors={anchors} />
      </Zone>
      <Zone name="Still being read" hint="scored soon" rows={water.reading} rowProps={rowProps} />
      <Zone name="Deep" hint="out of reach for now" rows={water.deep} rowProps={rowProps} fade />
      {board.closed.length > 0 && (
        <details className="zone-sec seabed">
          <summary className="zone">
            <span>Seabed</span> <small>archived</small>
            <span className="vh">, {board.closed.length}</span>
          </summary>
          <p className="settled">
            {cap(countWord(board.closed.length))} {board.closed.length === 1 ? 'job' : 'jobs'} you let sink. They stay here, out of the way.
          </p>
          <ClosedRows rows={board.closed} rowProps={rowProps} />
        </details>
      )}
    </>
  );
}

function Zone({
  name,
  hint,
  rows,
  rowProps,
  held,
  fade,
  children,
}: {
  name: string;
  hint: string;
  rows: BoardRow[];
  rowProps: RowProps;
  held?: (id: string) => string | undefined;
  fade?: boolean;
  children?: ReactNode;
}) {
  if (rows.length === 0) return null;
  return (
    <section className={fade ? 'zone-sec fade' : 'zone-sec'} aria-label={name}>
      <ZoneHead name={name} hint={hint} n={rows.length} />
      <Rows rows={rows} rowProps={rowProps} held={held} />
      {children}
    </section>
  );
}

/** The seabed grows without end (every pass lands here), so it shows a page at a time. Nothing is deleted. */
const CLOSED_PAGE = 25;

function ClosedRows({ rows, rowProps }: { rows: BoardRow[]; rowProps: RowProps }) {
  const [shown, setShown] = useState(CLOSED_PAGE);
  const left = rows.length - shown;
  return (
    <>
      <Rows rows={rows.slice(0, shown)} rowProps={rowProps} />
      {left > 0 && (
        <button type="button" className="btn sm act" onClick={() => setShown(shown + CLOSED_PAGE)}>
          Show {Math.min(left, CLOSED_PAGE)} more <span className="vh">of {left} not shown</span>
        </button>
      )}
    </>
  );
}

/** The row's match: the number (its name is "match N"), "filtered", or "not read yet". */
export function MatchTag({ job }: { job: Job }) {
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

/** One line a job: title, company, and the score on the right. A shallow row says, in a word, what holds it under. */
function Rows({ rows, rowProps, held }: { rows: BoardRow[]; rowProps: RowProps; held?: (id: string) => string | undefined }) {
  return (
    <ul className="rows">
      {rows.map(({ job, status }, i) => {
        const where = [job.company, job.location ?? host(job.url)].filter(Boolean).join(', ');
        const skill = held?.(job.id);
        return (
          <li key={job.id} style={{ '--i': Math.min(i, 6) } as CSSProperties}>
            <button
              type="button"
              className="row"
              aria-haspopup="dialog"
              ref={(el) => rowProps.register(job.id, el)}
              onClick={() => rowProps.onOpen(job.id)}
            >
              <span className="r-main">
                <span className="r-t">{job.title}</span>
                <span className="r-s">{where}</span>
                {held ? (
                  <span className="r-held">{skill ? `Held by: ${skillName(skill)}` : 'Just under your line'}</span>
                ) : (
                  status !== 'To decide' && <span className="r-tag">{status}</span>
                )}
              </span>
              <MatchTag job={job} />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
