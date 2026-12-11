import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, type Job, useFit, useJob, WRITE_KEYS } from '@/api/api';
import { host, isSent, matchMark, safeLink, showsCoverNote, showsPrep } from './board';
import { CoverNote } from './CoverNote';
import { InterviewPrep } from './InterviewPrep';
import { followUpFrom } from './queue';
import { refusalLine } from './refusals';
import { Sheet } from './Sheet';
import { FitBlock } from './Strip';
import { TailoredCv } from './TailoredCv';

/** What the sheet can do to a job, given its state (triage and application). */
export type RowAction = 'pass' | 'pursue' | 'sent' | 'back';

/** The stages a sent application can move on to. */
export type Outcome = 'recruiter' | 'interviewing' | 'offer' | 'closed';

/**
 * The actions that fit a job's state. A waiting opening can be passed or pursued; a picked one
 * that is not sent yet is marked sent; a passed or blocked one can be put back. A sent
 * application moves on through `outcomesFor` instead. An archived job has no action here.
 */
export function actionsFor(job: Job): RowAction[] {
  if (job.archivedAt) return [];
  if (job.stage === 'shortlisted') return ['sent'];
  if (job.stage !== null) return [];
  if (job.triageStatus === 'pending_triage') return ['pass', 'pursue'];
  if (job.triageStatus === 'skipped' || job.triageStatus === 'blacklisted') return ['back'];
  return [];
}

/**
 * Where a sent application can go next: only forward, and Closed from anywhere. A closed one,
 * or one not sent yet, has none. Going back is the Undo right after a move.
 */
export function outcomesFor(job: Job): Outcome[] {
  if (job.archivedAt) return [];
  switch (job.stage) {
    case 'applied':
      return ['recruiter', 'interviewing', 'closed'];
    case 'recruiter':
      return ['interviewing', 'closed'];
    case 'interviewing':
      return ['offer', 'closed'];
    case 'offer':
      return ['closed'];
    default:
      return [];
  }
}

/** The button for each outcome, and what the sheet says once it is saved. */
export const OUTCOME_WORDS: Record<Outcome, { button: string; done: string }> = {
  recruiter: { button: 'They replied', done: 'They replied. Follow-up in a week.' },
  interviewing: { button: 'Interviewing', done: 'Interviewing. Follow-up in a week.' },
  offer: { button: 'Offer', done: 'An offer. Follow-up in a week.' },
  closed: { button: 'Closed', done: 'Closed. No more follow-ups for this one.' },
};

/** The posting's text as paragraphs: external data, rendered as text only (docs/trust.md). */
function paragraphsOf(text: string | null | undefined): string[] {
  return (text ?? '')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

interface Done {
  message: string;
  /** Reverses the write, or null where the step has no undo. */
  undo: (() => Promise<unknown>) | null;
}

/**
 * The board's row sheet: one job, its fit, its posting text and the actions its state allows.
 * Mounted with a `key` per job (kept through the close, so the sheet can slide away), so its state starts fresh for each job. The list, the
 * tracker and Today refetch after each write, so the actions follow the job's new state.
 */
export function RowSheet({ job, onClose }: { job: Job | null; onClose: () => void }) {
  const client = useQueryClient();
  const id = job?.id ?? null;
  const detail = useJob(id);
  const fit = useFit(id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  // Removed from the list: the sheet shows only the confirmation and its Undo.
  const [removed, setRemoved] = useState(false);
  const doneLine = useRef<HTMLParagraphElement>(null);

  // Move focus to the confirmation, so a screen reader hears it and the buttons that went away do not strand focus.
  useEffect(() => {
    if (done) doneLine.current?.focus({ preventScroll: true });
  }, [done]);

  const refresh = () =>
    Promise.all(WRITE_KEYS.map((queryKey) => client.invalidateQueries({ queryKey: [...queryKey] })));

  /** Run one write, then show its confirmation and refetch. A failed write keeps the sheet open and says why. */
  async function act(write: () => Promise<unknown>, next: Done, onOk?: () => void) {
    setBusy(true);
    setError(null);
    try {
      await write();
      setDone(next);
      onOk?.();
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? refusalLine(e) : 'Could not save that.');
    } finally {
      setBusy(false);
    }
  }

  async function undo() {
    if (!done?.undo) return;
    setBusy(true);
    setError(null);
    try {
      await done.undo();
      setDone(null);
      setRemoved(false);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? `Could not undo: ${e.message}` : 'Could not undo.');
    } finally {
      setBusy(false);
    }
  }

  // A filtered posting has no match: the fit verdict says so, and so does a stored 0 before the fit loads.
  const dropped = fit.data?.fit?.verdict === 'drop' || (job !== null && matchMark(job).kind === 'filtered');
  const href = detail.data ? safeLink(detail.data.job.url) : job ? safeLink(job.url) : null;
  const where = job
    ? [
        job.location ?? host(job.url),
        job.matchScore === null || dropped ? null : `match ${Math.round(job.matchScore)}`,
      ]
        .filter(Boolean)
        .join(' · ')
    : '';
  const paragraphs = paragraphsOf(detail.data?.job.description);
  const actions = job ? actionsFor(job) : [];
  const outcomes = job ? outcomesFor(job) : [];
  // A job being tracked has an application and is closed there instead (the Worker refuses it too).
  const canRemove = job !== null && job.stage === null && !job.archivedAt;

  function remove(target: Job) {
    void act(
      () => api.removeJob(target.id),
      { message: 'Removed from your list. Nothing is deleted.', undo: () => api.unremoveJob(target.id) },
      () => setRemoved(true),
    );
  }

  return (
    <Sheet open={job !== null} onClose={onClose} title={job?.title ?? 'Job'}>
      {job && removed && (
        <>
          <p className="sheet-co">{job.company}</p>
          {done && (
            <p className="sheet-done" role="status" tabIndex={-1} ref={doneLine}>
              <span>{done.message}</span>
              {done.undo && (
                <button type="button" className="link" disabled={busy} onClick={() => void undo()}>
                  Undo
                </button>
              )}
            </p>
          )}
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
        </>
      )}
      {job && !removed && (
        <>
          <p className="sheet-co">{job.company}</p>
          {where && <p className="where">{where}</p>}
          {fit.data && <FitBlock fit={fit.data} jobId={job.id} />}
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
          {detail.data && paragraphs.length === 0 && (
            <p className="read">No posting text is saved for this one. Open the posting to read it.</p>
          )}
          {paragraphs.length > 0 && (
            <div className="post">
              {paragraphs.slice(0, 2).map((p, i) => (
                <p key={i}>{p}</p>
              ))}
              {paragraphs.length > 2 && (
                <details className="more">
                  <summary>Read the whole posting</summary>
                  {paragraphs.slice(2).map((p, i) => (
                    <p key={i}>{p}</p>
                  ))}
                </details>
              )}
            </div>
          )}
          {href && (
            <a className="link out" href={href} target="_blank" rel="noopener noreferrer">
              Open the posting
            </a>
          )}

          {showsCoverNote(job) && <CoverNote jobId={job.id} sent={isSent(job)} />}
          {showsCoverNote(job) && <TailoredCv jobId={job.id} sent={isSent(job)} />}

          {showsPrep(job) && <InterviewPrep jobId={job.id} />}

          {actions.length > 0 && (
            <div className="sheet-acts">
              {actions.includes('pass') && (
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() =>
                    void act(() => api.triage(job.id, 'skip'), {
                      message: 'Passed. It moves to Closed.',
                      undo: () => api.triage(job.id, 'restore'),
                    })
                  }
                >
                  Pass
                </button>
              )}
              {actions.includes('pursue') && (
                <button
                  type="button"
                  className="btn go"
                  disabled={busy}
                  onClick={() =>
                    void act(() => api.triage(job.id, 'shortlist'), {
                      message: 'Pursuing. It joins the ones to send.',
                      undo: () => api.triage(job.id, 'restore'),
                    })
                  }
                >
                  Pursue
                </button>
              )}
              {actions.includes('sent') && (
                <button
                  type="button"
                  className="btn go wide"
                  disabled={busy}
                  onClick={() => {
                    const before = job.nextFollowUpAt;
                    void act(
                      () =>
                        api.updateApplication({
                          jobId: job.id,
                          stage: 'applied',
                          nextFollowUpAt: followUpFrom(),
                        }),
                      {
                        message: 'Marked sent. Follow-up in a week.',
                        undo: () =>
                          api.updateApplication({
                            jobId: job.id,
                            stage: 'shortlisted',
                            nextFollowUpAt: before,
                          }),
                      },
                    );
                  }}
                >
                  Mark sent
                </button>
              )}
              {actions.includes('back') && (
                <button
                  type="button"
                  className="btn wide"
                  disabled={busy}
                  onClick={() =>
                    void act(() => api.triage(job.id, 'restore'), {
                      message: 'Put back. It waits for a decision.',
                      undo: null,
                    })
                  }
                >
                  Put back
                </button>
              )}
            </div>
          )}

          {outcomes.length > 0 && (
            <section className="sheet-stand" aria-labelledby="sheet-stand-title">
              <h3 id="sheet-stand-title">Where it stands</h3>
              <div className="sheet-acts">
                {outcomes.map((to) => (
                  <button
                    key={to}
                    type="button"
                    className={to === 'closed' ? 'btn' : 'btn go'}
                    disabled={busy}
                    onClick={() => {
                      const before = { stage: job.stage ?? 'applied', nextFollowUpAt: job.nextFollowUpAt };
                      // Moving on keeps a follow-up a week out; Closed ends them.
                      const nextFollowUpAt = to === 'closed' ? null : followUpFrom();
                      void act(() => api.updateApplication({ jobId: job.id, stage: to, nextFollowUpAt }), {
                        message: OUTCOME_WORDS[to].done,
                        undo: () => api.updateApplication({ jobId: job.id, ...before }),
                      });
                    }}
                  >
                    {OUTCOME_WORDS[to].button}
                  </button>
                ))}
              </div>
            </section>
          )}

          {canRemove && !done && (
            <div className="sheet-remove">
              <button type="button" className="btn sm" disabled={busy} onClick={() => remove(job)}>
                Remove from list
              </button>
              <p className="where">For a posting that no longer exists. You can undo it.</p>
            </div>
          )}

          {done && (
            <p className="sheet-done" role="status" tabIndex={-1} ref={doneLine}>
              <span>{done.message}</span>
              {done.undo && (
                <button type="button" className="link" disabled={busy} onClick={() => void undo()}>
                  Undo
                </button>
              )}
            </p>
          )}
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
        </>
      )}
    </Sheet>
  );
}
