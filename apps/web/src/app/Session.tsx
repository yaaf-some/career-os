import { useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { type CSSProperties, type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { api, useFit, useJob, useToday, useTracker, WRITE_KEYS } from '@/api/api';
import { host, safeLink } from './board';
import { CoverNote } from './CoverNote';
import { countDone } from './dayCount';
import { MarkedPosting } from './MarkedPosting';
import { buildQueue, followUpFrom, nudgeText, type Step, waiting } from './queue';
import { refusalLine } from './refusals';
import { FitBlock, stripCounts } from './Strip';
import { TailoredCv } from './TailoredCv';

/** What one finished step did, and how to take it back. */
interface Done {
  /** decided, sent, nudged, or later (moved past without a change). */
  tally: 'decided' | 'sent' | 'nudged' | 'later';
  message: string;
  undo: (() => Promise<unknown>) | null;
}

const HOLD_MS = 700;
const reduceMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * The session: one thing at a time from a short batch (decide, send, follow up), a progress bar,
 * "Done for now" at any point, undo for the last step, and a finish card. The batch is fixed when
 * the session starts, so refetches after each write never reshuffle it.
 */
export function SessionPage() {
  const today = useToday();
  const tracker = useTracker();
  const client = useQueryClient();
  const [queue, setQueue] = useState<Step[] | null>(null);
  const [left, setLeft] = useState(0);
  const [log, setLog] = useState<Done[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [flood, setFlood] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const pos = log.length;

  useEffect(() => {
    if (queue === null && today.data && tracker.data) {
      const q = buildQueue(today.data, tracker.data);
      setQueue(q);
      setLeft(waiting(today.data, tracker.data) - q.length);
    }
  }, [queue, today.data, tracker.data]);

  useEffect(() => {
    void pos;
    void queue;
    heading.current?.focus({ preventScroll: true });
  }, [pos, queue]);

  // The cover note changes when an application is marked sent or undone, so its draft is read again too.
  const refresh = () =>
    Promise.all(
      [...WRITE_KEYS, ['draft']].map((queryKey) => client.invalidateQueries({ queryKey: [...queryKey] })),
    );

  /**
   * Run a step's write (if any), then move on. A failed write keeps the step and says why: a 409
   * from the tracker's re-check (ADR-026) shows its plain line here, and the owner writes the note again.
   */
  async function finish(done: Done, write?: () => Promise<unknown>, after?: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      if (write) await write();
      void refresh();
      if (after) await after();
      if (done.tally !== 'later') countDone(1);
      setLog((l) => [...l, done]);
    } catch (e) {
      setError(refusalLine(e));
      void client.invalidateQueries({ queryKey: ['draft'] });
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    const last = log[log.length - 1];
    if (!last) return;
    setBusy(true);
    setError(null);
    try {
      if (last.undo) await last.undo();
      if (last.tally !== 'later') countDone(-1);
      void refresh();
      setLog((l) => l.slice(0, -1));
    } catch (e) {
      setError(e instanceof Error ? `Could not undo: ${e.message}` : 'Could not undo.');
    } finally {
      setBusy(false);
    }
  }

  /** A fresh batch from what is waiting now: refetch first, so nothing just decided comes back. */
  async function anotherRound() {
    setBusy(true);
    await refresh();
    setBusy(false);
    setError(null);
    setLog([]);
    setQueue(null);
  }

  /** "Sent." fills the screen for a moment: the payoff for the one act that matters most. */
  const celebrate = () =>
    new Promise<void>((resolve) => {
      setFlood(true);
      setTimeout(
        () => {
          setFlood(false);
          resolve();
        },
        reduceMotion() ? 900 : 1500,
      );
    });

  if (today.isError || tracker.isError) {
    const reason = (today.error ?? tracker.error)?.message;
    return (
      <main className="session">
        <TopBar total={0} pos={0} />
        <p className="sub" role="alert">
          Could not load what needs you{reason ? `: ${reason}` : ''}.
        </p>
      </main>
    );
  }
  if (queue === null) {
    return (
      <main className="session" aria-busy="true">
        <TopBar total={0} pos={0} />
        <p className="sub" role="status">
          Getting your session ready.
        </p>
      </main>
    );
  }

  const last = log[log.length - 1];
  const undoBar = last && (
    <p className="undo" role="status">
      <span>{last.message}</span>
      <button type="button" className="link" onClick={() => void undo()} disabled={busy}>
        Undo
      </button>
    </p>
  );
  const errorLine = error && (
    <p className="err" role="alert">
      {error}
    </p>
  );

  if (pos >= queue.length) {
    return (
      <main className="session">
        <TopBar total={queue.length} pos={pos} done />
        <Finish
          log={log}
          left={left}
          empty={queue.length === 0}
          headingRef={heading}
          onAnother={() => void anotherRound()}
        />
        <div className="dock">
          {errorLine}
          {undoBar}
          <Link to="/today" className="btn go wide">
            Back to today
          </Link>
        </div>
      </main>
    );
  }

  const step = queue[pos];
  const label = `${{ decide: 'Decide', send: 'Send', follow: 'Follow up' }[step.kind]}, ${pos + 1} of ${queue.length}`;

  return (
    <main className="session">
      <TopBar total={queue.length} pos={pos} />
      <section className="card" key={`${pos}-${step.jobId}`} aria-labelledby="step-title">
        <p className="kind">{label}</p>
        <h1 id="step-title" ref={heading} tabIndex={-1}>
          {step.title}
        </h1>
        <p className="co">{step.company}</p>
        {step.kind === 'decide' && (
          <DecideBody
            jobId={step.jobId}
            dock={() => (
              <Dock undoBar={undoBar} errorLine={errorLine}>
                <div className="acts">
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() =>
                      void finish(
                        {
                          tally: 'decided',
                          message: 'Passed. It moves to Closed.',
                          undo: () => api.triage(step.jobId, 'restore'),
                        },
                        () => api.triage(step.jobId, 'skip'),
                      )
                    }
                  >
                    Pass
                  </button>
                  <button
                    type="button"
                    className="btn"
                    disabled={busy}
                    onClick={() => void finish({ tally: 'later', message: 'Left for later.', undo: null })}
                  >
                    Later
                  </button>
                  <button
                    type="button"
                    className="btn go"
                    disabled={busy}
                    onClick={() =>
                      void finish(
                        {
                          tally: 'decided',
                          message: 'Pursuing. It joins the ones to send.',
                          undo: () => api.triage(step.jobId, 'restore'),
                        },
                        () => api.triage(step.jobId, 'shortlist'),
                      )
                    }
                  >
                    Pursue
                  </button>
                </div>
              </Dock>
            )}
          />
        )}
        {step.kind === 'send' && (
          <SendBody jobId={step.jobId}>
            <Dock undoBar={undoBar} errorLine={errorLine}>
              <div className="acts two">
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => void finish({ tally: 'later', message: 'Left for later.', undo: null })}
                >
                  Later
                </button>
                <HoldButton
                  disabled={busy}
                  onHeld={() =>
                    void finish(
                      {
                        tally: 'sent',
                        message: 'Marked sent. Follow-up in a week.',
                        undo: () =>
                          api.updateApplication({
                            jobId: step.jobId,
                            stage: 'shortlisted',
                            nextFollowUpAt: step.followUpAt,
                          }),
                      },
                      () =>
                        api.updateApplication({
                          jobId: step.jobId,
                          stage: 'applied',
                          nextFollowUpAt: followUpFrom(),
                        }),
                      celebrate,
                    )
                  }
                >
                  Hold to mark sent
                </HoldButton>
              </div>
            </Dock>
          </SendBody>
        )}
        {step.kind === 'follow' && (
          <FollowBody
            step={step}
            busy={busy}
            undoBar={undoBar}
            errorLine={errorLine}
            onSkip={() => void finish({ tally: 'later', message: 'Skipped for today.', undo: null })}
            onNudged={() =>
              void finish(
                {
                  tally: 'nudged',
                  message: 'Nudge copied. Next follow-up in a week.',
                  undo: () => api.updateApplication({ jobId: step.jobId, nextFollowUpAt: step.dueAt }),
                },
                () => api.updateApplication({ jobId: step.jobId, nextFollowUpAt: followUpFrom() }),
              )
            }
          />
        )}
      </section>
      {flood && (
        <div className="flood" role="status">
          <h2>Sent.</h2>
          <p>One application out today.</p>
          {!reduceMotion() &&
            [0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((r) => (
              <span key={r} className="burst" style={{ '--r': `${r}deg` } as CSSProperties} />
            ))}
        </div>
      )}
    </main>
  );
}

function TopBar({ total, pos, done = false }: { total: number; pos: number; done?: boolean }) {
  return (
    <div className="bar-top">
      {!done && (
        <Link to="/today" className="link">
          Done for now
        </Link>
      )}
      <div
        className="prog"
        role="progressbar"
        aria-label="Session progress"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={Math.min(pos, total)}
      >
        {Array.from({ length: total }, (_, k) => (
          <i key={k} className={k < pos ? 'on' : k === pos ? 'now' : ''} />
        ))}
      </div>
    </div>
  );
}

function Dock({
  undoBar,
  errorLine,
  children,
}: {
  undoBar: ReactNode;
  errorLine: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="dock">
      {errorLine}
      {undoBar}
      {children}
    </div>
  );
}

/** Where, and the posting: a short opening, the rest a tap away, and a link to the original. */
function DecideBody({ jobId, dock }: { jobId: string; dock: () => ReactNode }) {
  const detail = useJob(jobId);
  const fit = useFit(jobId);
  const job = detail.data?.job;
  const href = job ? safeLink(job.url) : null;
  // A filtered posting has no match number: the fit block says why it was filtered instead.
  const dropped = fit.data?.fit?.verdict === 'drop';
  const where = job ? (job.location ?? host(job.url)) : '';
  const match = job && job.matchScore !== null && !dropped ? Math.round(job.matchScore) : null;
  const paragraphs = (job?.description ?? '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  // With a strip to judge by, the strip leads and the posting waits one tap away; without one, the text is the evidence.
  const stripFirst = !!fit.data && !dropped && stripCounts(fit.data.strip).scored.length > 0;
  const shown = stripFirst ? 0 : 2;

  return (
    <>
      {match !== null && (
        <p className="score">
          <b>{match}</b> match
        </p>
      )}
      {where && <p className="where">{where}</p>}
      {/* The strip is extra: while it loads, or if it fails, the card works without it. */}
      {fit.data && <FitBlock fit={fit.data} jobId={jobId} />}
      {detail.isPending && (
        <p className="read" role="status">
          Loading the posting.
        </p>
      )}
      {detail.isError && (
        <p className="read" role="alert">
          Could not load the posting: {detail.error.message}
        </p>
      )}
      {/* Above the text, not below it: the docked actions cover the end of a long card until it is scrolled. */}
      {href && (
        <a className="link out" href={href} target="_blank" rel="noopener noreferrer">
          Open the posting
        </a>
      )}
      {job && paragraphs.length === 0 && (
        <p className="read">No posting text is saved for this one. Open the posting to read it.</p>
      )}
      {paragraphs.length > 0 && (
        <div className="post">
          {/* Posting text is external data: rendered as text, never as markup (docs/trust.md). */}
          {paragraphs.slice(0, shown).map((p, i) => (
            <p key={i}>{p}</p>
          ))}
          {paragraphs.length > shown && (
            <details className="more">
              <summary>{shown === 0 ? 'Read the posting' : 'Read the whole posting'}</summary>
              {stripFirst && fit.data ? (
                <MarkedPosting paragraphs={paragraphs} items={stripCounts(fit.data.strip).scored} />
              ) : (
                paragraphs.slice(shown).map((p, i) => <p key={i}>{p}</p>)
              )}
            </details>
          )}
        </div>
      )}
      <div className="spacer" />
      {dock()}
    </>
  );
}

function SendBody({ jobId, children }: { jobId: string; children: ReactNode }) {
  const detail = useJob(jobId);
  const href = detail.data ? safeLink(detail.data.job.url) : null;
  return (
    <>
      <p className="read">Apply on the posting, then come back and hold the button to mark it sent.</p>
      {href && (
        <a className="btn act" href={href} target="_blank" rel="noopener noreferrer">
          Open the posting
        </a>
      )}
      <CoverNote jobId={jobId} />
      <TailoredCv jobId={jobId} />
      <div className="spacer" />
      {children}
    </>
  );
}

function FollowBody({
  step,
  busy,
  undoBar,
  errorLine,
  onSkip,
  onNudged,
}: {
  step: Extract<Step, { kind: 'follow' }>;
  busy: boolean;
  undoBar: ReactNode;
  errorLine: ReactNode;
  onSkip: () => void;
  onNudged: () => void;
}) {
  const detail = useJob(step.jobId);
  const [copyFailed, setCopyFailed] = useState(false);
  const text = nudgeText(step.title, step.company, detail.data?.application?.appliedAt ?? null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopyFailed(false);
      onNudged();
    } catch {
      setCopyFailed(true);
    }
  }

  return (
    <>
      <p className="read">No reply yet. A short, friendly nudge is usually welcome after a week.</p>
      <p className="note" id="nudge">
        {text}
      </p>
      <div className="spacer" />
      <Dock undoBar={undoBar} errorLine={errorLine}>
        <p className="copy-msg" role="status">
          {copyFailed ? 'Copy failed. Select the text above and copy it yourself.' : ''}
        </p>
        <div className="acts two">
          <button type="button" className="btn" disabled={busy} onClick={onSkip}>
            Skip
          </button>
          <button type="button" className="btn go" disabled={busy} onClick={() => void copy()}>
            Copy nudge
          </button>
        </div>
      </Dock>
    </>
  );
}

/**
 * Press and hold to confirm: a slip of the thumb cannot mark an application sent. Works with a
 * pointer (touch or mouse) and with Enter or Space held down.
 */
function HoldButton({
  disabled,
  onHeld,
  children,
}: {
  disabled: boolean;
  onHeld: () => void;
  children: ReactNode;
}) {
  const [charging, setCharging] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = () => {
    if (disabled || timer.current) return;
    setCharging(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      setCharging(false);
      onHeld();
    }, HOLD_MS);
  };
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setCharging(false);
  };
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return (
    <>
      <span id="hold-hint" className="vh">
        Press and hold for a moment.
      </span>
      <button
        type="button"
        className={charging ? 'btn go hold charging' : 'btn go hold'}
        disabled={disabled}
        aria-describedby="hold-hint"
        onPointerDown={(e) => {
          e.preventDefault();
          start();
        }}
        onPointerUp={stop}
        onPointerLeave={stop}
        onPointerCancel={stop}
        onContextMenu={(e) => e.preventDefault()}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) {
            e.preventDefault();
            start();
          }
        }}
        onKeyUp={stop}
      >
        {children}
      </button>
    </>
  );
}

function Finish({
  log,
  left,
  empty,
  headingRef,
  onAnother,
}: {
  log: Done[];
  left: number;
  empty: boolean;
  headingRef: RefObject<HTMLHeadingElement | null>;
  onAnother: () => void;
}) {
  const count = (t: Done['tally']) => log.filter((d) => d.tally === t).length;
  const more = left > 0;
  return (
    <section className="finish" aria-labelledby="finish-title">
      <p className="kind">{empty ? 'Nothing to do' : more ? 'That was the batch' : 'That was everything'}</p>
      <h1 id="finish-title" className="big" ref={headingRef} tabIndex={-1}>
        {more ? (
          <>
            Done for <em>now.</em>
          </>
        ) : (
          <>
            All <em>clear.</em>
          </>
        )}
      </h1>
      <p className="sub">
        {more
          ? `${left} more ${left === 1 ? 'is' : 'are'} waiting, whenever you are.`
          : 'Tomorrow starts fresh.'}
      </p>
      {!empty && (
        <div className="stats">
          {(
            [
              [count('decided'), 'decided'],
              [count('sent'), 'sent'],
              [count('nudged'), 'nudged'],
            ] as const
          ).map(([n, word], i) => (
            <div key={word} style={{ '--n': i } as CSSProperties}>
              <b>{n}</b>
              <span>{word}</span>
            </div>
          ))}
        </div>
      )}
      {more && (
        <button type="button" className="btn act" onClick={onAnother}>
          Another round
        </button>
      )}
    </section>
  );
}
