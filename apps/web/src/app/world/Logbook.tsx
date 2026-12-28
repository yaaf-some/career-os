import { useQueryClient } from '@tanstack/react-query';
import { type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  type Application,
  api,
  type Cv,
  type Draft,
  type Job,
  type JobFit,
  useCv,
  useCvTemplates,
  useDraft,
  useFit,
  useJob,
  useTemplates,
  WRITE_KEYS,
} from '@/api/api';
import { ApiError } from '@/api/request';
import { JobBrief, LetterAngle } from '../Brief';
import { host, safeLink, showsPrep } from '../board';
import { ExportButtons } from '../ExportButtons';
import { InterviewPrep } from '../InterviewPrep';
import { actionsFor, OUTCOME_WORDS, outcomesFor, paragraphsOf } from '../jobActions';
import { followUpFrom, nudgeText } from '../queue';
import { CV_TEMPLATE_LINE, cvRefusalLine, refusalLine, TEMPLATE_LINE } from '../refusals';
import { FitBlock } from '../Strip';
import { catchAuthority, catchRefreshCount, confirmedCatch, ownsCatchAuthority } from './catchAuthority';
import { InventoryPage } from './Inventory';
import { loadWords, type OwnWords, paragraphs, saveWords } from './letter';
import { NOTE_DECIDE } from './Note';
import './scraps.css';
import './logbook.css';
import {
  fitLine,
  fitWords,
  LINE,
  logbookOf,
  MARK_WORD,
  type Mark,
  markOf,
  QUIET_DAYS,
  waitUntil,
} from './scene';

/** Which page of the logbook is open: the index, a job's page, or a job's letter. */
export type LogbookPage = { at: 'index' } | { at: 'job' | 'letter'; jobId: string };

const dayMonth = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });

/** A follow-up is due once its date has come. */
const isDue = (app: Application, now = Date.now()) =>
  app.nextFollowUpAt !== null && Date.parse(app.nextFollowUpAt) <= now;

/**
 * The brief, unless there is nothing to weigh (no requirements read) or the posting was filtered
 * out: the fit block says why, and encouragement above it would mislead.
 */
const briefOf = (fit: JobFit | undefined, jobId: string) =>
  fit?.brief &&
  (!fit.brief.findings || fit.brief.findings.jobId === jobId) &&
  (fit.brief.findings || fit.strip.length) &&
  (fit.fit?.verdict !== 'drop' || fit.brief.findings?.scoreState === 'stale')
    ? fit.brief
    : null;

/** A small inked mark for where a job stands: a ring when kept, filling in and growing as it goes. */
export function MarkGlyph({ mark }: { mark: Mark }) {
  return (
    <svg className="w-page-glyph" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      {mark === 'kept' && <circle cx="8" cy="8" r="5" className="g-line" />}
      {mark === 'sent' && <circle cx="8" cy="8" r="5.5" className="g-fill" />}
      {mark === 'replied' && (
        <>
          <circle cx="8" cy="8" r="5.5" className="g-fill" />
          <path d="M5.2 8.2 L7.3 10.3 L11 6" className="g-tick" />
        </>
      )}
      {mark === 'call' && (
        <>
          <circle cx="8" cy="8" r="5.5" className="g-line" />
          <circle cx="8" cy="8" r="2.4" className="g-fill" />
        </>
      )}
      {mark === 'offer' && <path d="M8 1.5 L14 8 L8 14.5 L2 8 Z" className="g-fill" />}
    </svg>
  );
}

/**
 * The logbook: one inked page that turns. The index lists what you kept and sent with a mark for
 * where each stands; a job's page holds the posting, fit strip, stage, CV & letter, interview prep
 * and remove (#448 — no separate sheet). It is a modal dialog, so the world cannot move under it;
 * a tap on the water around it, Escape, or a pull down on the index closes it.
 */
export function Logbook({
  open,
  at,
  entries,
  jobs,
  openings,
  boardJobs,
  catchOccurrence,
  onCatchConflict,
  emptyMessage,
  onClose,
  onSealed,
}: {
  open: boolean;
  /** A job id to open on its own page (a wet note or a due bottle), or null for the index. */
  at: string | null;
  entries: readonly Application[];
  jobs: readonly Job[];
  openings?: readonly Job[];
  boardJobs?: readonly Job[];
  catchOccurrence?: string;
  onCatchConflict?: () => void;
  emptyMessage?: string;
  onClose: () => void;
  onSealed: () => void;
}) {
  return open ? (
    <LogbookDialog
      key={catchOccurrence ?? at ?? 'index'}
      at={at}
      entries={entries}
      jobs={jobs}
      openings={openings}
      boardJobs={boardJobs}
      catchOccurrence={catchOccurrence}
      onCatchConflict={onCatchConflict}
      emptyMessage={emptyMessage}
      onClose={onClose}
      onSealed={onSealed}
    />
  ) : null;
}

function jobFromApp(app: Application): Job {
  return {
    id: app.jobId,
    url: `https://jobs.example.com/${encodeURIComponent(app.jobId)}`,
    company: app.company,
    title: app.title,
    location: null,
    workplaceType: null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    source: 'tracker',
    triageStatus: 'shortlisted',
    matchScore: app.matchScore,
    createdAt: app.lastActivityAt,
    postedAt: null,
    archivedAt: null,
    removedReason: null,
    stage: app.stage,
    nextFollowUpAt: app.nextFollowUpAt,
  };
}

const RANK: Record<string, 0 | 1 | 2> = { 'a strong match': 2, 'a good match': 1, 'worth a look': 0 };

function LogbookDialog({
  at,
  entries,
  jobs,
  openings,
  boardJobs,
  catchOccurrence,
  onCatchConflict,
  emptyMessage,
  onClose: dismiss,
  onSealed,
}: {
  at: string | null;
  entries: readonly Application[];
  jobs: readonly Job[];
  openings?: readonly Job[];
  boardJobs?: readonly Job[];
  catchOccurrence?: string;
  onCatchConflict?: () => void;
  emptyMessage?: string;
  onClose: () => void;
  onSealed: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const onClose = () => {
    dialog.current?.close?.();
    dismiss();
  };
  const page = useRef<HTMLDivElement>(null);
  const grab = useRef<number | null>(null);
  const [view, setView] = useState<LogbookPage>(at ? { at: 'job', jobId: at } : { at: 'index' });
  const byJob = new Map(jobs.map((j) => [j.id, j]));
  const appOf = (jobId: string) => entries.find((e) => e.jobId === jobId) ?? null;

  useEffect(() => {
    const el = dialog.current;
    if (!el || el.open) return;
    if (typeof el.showModal === 'function') el.showModal();
    else el.setAttribute('open', '');
  }, []);

  // Each page turn lands focus on that page's title, so the keyboard and VoiceOver start at the top.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page and job are what turns the page.
  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
    page.current?.scrollTo?.({ top: 0 });
  }, [view.at, 'jobId' in view ? view.jobId : '']);

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (view.at !== 'index' || (e.target as HTMLElement).closest('button, a, textarea')) return;
    grab.current = e.clientY;
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (grab.current === null || !page.current) return;
    page.current.style.transform = `translate3d(0, ${Math.max(0, e.clientY - grab.current)}px, 0)`;
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    const from = grab.current;
    grab.current = null;
    if (from === null) return;
    if (e.clientY - from >= NOTE_DECIDE) onClose();
    else page.current?.style.removeProperty('transform');
  };

  const rawJob = view.at === 'index' ? null : (byJob.get(view.jobId) ?? null);
  const app = view.at === 'index' ? null : appOf(view.jobId);
  const job =
    view.at === 'index'
      ? null
      : app &&
          (!rawJob ||
            (app.stage !== 'shortlisted' && (rawJob.company !== app.company || rawJob.title !== app.title)))
        ? jobFromApp(app)
        : rawJob;

  const veilClass =
    view.at === 'job' && job
      ? 'w-note-veil w-report-veil'
      : view.at === 'index' && boardJobs
        ? 'w-note-veil w-logbook-veil w-board-veil'
        : view.at === 'index' && openings
          ? 'w-note-veil w-inventory-veil'
          : view.at === 'index' || (view.at === 'letter' && job)
            ? 'w-note-veil w-logbook-veil'
            : 'w-note-veil';
  const pageClass =
    view.at === 'job' && job
      ? 'w-page w-report'
      : view.at === 'index' && openings
        ? 'w-page w-inventory'
        : view.at === 'index'
          ? 'w-page w-logbook'
          : view.at === 'letter' && job
            ? 'w-page w-letter-page'
            : 'w-page';

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it (onCancel); this click only catches a tap on the water around the page.
    <dialog
      ref={dialog}
      className={veilClass}
      aria-label={boardJobs ? 'Job board' : openings ? 'Inventory' : 'Your logbook'}
      onCancel={(e) => {
        e.preventDefault();
        if (view.at === 'letter') setView({ at: 'job', jobId: view.jobId });
        else if (view.at === 'job' && !at) setView({ at: 'index' });
        else onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={page}
        className={pageClass}
        data-turn={view.at}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => {
          grab.current = null;
          page.current?.style.removeProperty('transform');
        }}
      >
        {view.at === 'index' && openings && (
          <InventoryPage
            items={openings.map((o) => ({
              id: o.id,
              name: o.title,
              from: o.company,
              rank: RANK[fitWords(o.matchScore)],
            }))}
            emptyMessage={emptyMessage}
            onOpen={(jobId) => setView({ at: 'job', jobId })}
            onClose={onClose}
          />
        )}
        {view.at === 'index' && boardJobs && (
          <BoardPage
            jobs={boardJobs}
            emptyMessage={emptyMessage}
            onOpen={(jobId) => setView({ at: 'job', jobId })}
            onClose={onClose}
          />
        )}
        {view.at === 'index' && !openings && !boardJobs && (
          <IndexPage
            entries={entries}
            byJob={byJob}
            onOpen={(jobId) => setView({ at: 'job', jobId })}
            onClose={onClose}
          />
        )}
        {view.at === 'job' && (
          <JobPage
            key={view.jobId}
            job={job}
            app={app}
            catchOccurrence={catchOccurrence}
            onCatchConflict={onCatchConflict}
            onBack={at ? onClose : () => setView({ at: 'index' })}
            backWord={
              at
                ? 'Close the logbook'
                : boardJobs
                  ? 'Back to the board'
                  : openings
                    ? 'Back to the inventory'
                    : 'Back to the index'
            }
            onLetter={() => setView({ at: 'letter', jobId: view.jobId })}
          />
        )}
        {view.at === 'letter' && job && (
          <LetterPage
            job={job}
            app={app}
            onBack={() => setView({ at: 'job', jobId: view.jobId })}
            onSealed={onSealed}
          />
        )}
      </div>
    </dialog>
  );
}

/** The Wheelhouse board holds jobs fetched by the API, not just those eligible to fish. */
function BoardPage({
  jobs,
  emptyMessage,
  onOpen,
  onClose,
}: {
  jobs: readonly Job[];
  emptyMessage?: string;
  onOpen: (jobId: string) => void;
  onClose: () => void;
}) {
  return (
    <>
      <button type="button" className="w-page-back" onClick={onClose}>
        Close the board
      </button>
      <h2 className="w-page-title" tabIndex={-1}>
        Job board
      </h2>
      {jobs.length === 0 ? (
        <div className="w-scrap pin w-log-empty">
          <p className="w-page-empty">{emptyMessage}</p>
        </div>
      ) : (
        <ul className="w-board-slips">
          {jobs.map((job) => (
            <li key={job.id} className="w-scrap pin">
              <button type="button" onClick={() => onOpen(job.id)}>
                <span className="w-page-role">{job.title}</span>
                <span className="w-page-org">{job.company}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function IndexPage({
  entries,
  byJob,
  onOpen,
  onClose,
}: {
  entries: readonly Application[];
  byJob: Map<string, Job>;
  onOpen: (jobId: string) => void;
  onClose: () => void;
}) {
  const lines = logbookOf(entries);
  return (
    <>
      <button type="button" className="w-page-back" onClick={onClose}>
        Close the logbook
      </button>
      <h2 className="w-page-title" tabIndex={-1}>
        Your logbook
      </h2>
      {lines.length === 0 ? (
        <div className="w-scrap tape w-log-empty">
          <p className="w-page-empty">Nothing kept yet. Reel one in and push it up.</p>
        </div>
      ) : (
        <ul className="w-page-lines">
          {lines.map((app) => {
            const mark = markOf(app);
            const word = mark ? MARK_WORD[mark] : '';
            const inner = (
              <>
                <span className="w-page-markbox">{mark && <MarkGlyph mark={mark} />}</span>
                <span className="w-page-role">{app.title}</span>
                <span className="w-page-org">{app.company}</span>
                {word && <span className="w-page-stage">{word}</span>}
              </>
            );
            return (
              <li key={app.applicationId}>
                {byJob.has(app.jobId) || app.stage !== 'shortlisted' ? (
                  <button type="button" className="w-page-line" onClick={() => onOpen(app.jobId)}>
                    {inner}
                  </button>
                ) : (
                  <p className="w-page-line">{inner}</p>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

interface Done {
  message: string;
  undo: (() => Promise<unknown>) | null;
}

/**
 * One job's logbook page (#448): the posting, fit strip, stage, letter & CV link, interview prep,
 * and remove all live here; there is no separate sheet. Works for both kept/sent jobs and
 * unkept postings opened from a wet note's folded corner.
 */
function JobPage({
  job,
  app,
  catchOccurrence,
  onCatchConflict,
  onBack,
  backWord,
  onLetter,
}: {
  job: Job | null;
  app: Application | null;
  catchOccurrence?: string;
  onCatchConflict?: () => void;
  onBack: () => void;
  backWord: string;
  onLetter: () => void;
}) {
  const client = useQueryClient();
  const detail = useJob(job?.id ?? null);
  const fit = useFit(job?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [removed, setRemoved] = useState(false);
  const doneLine = useRef<HTMLParagraphElement>(null);

  // A pending occurrence can finish after the player dismisses this report and opens another.
  // Reconcile the shared cache regardless, but only the still-mounted page owns presentation.
  const activePage = useRef(false);
  useLayoutEffect(() => {
    activePage.current = true;
    return () => {
      activePage.current = false;
    };
  }, []);

  useEffect(() => {
    if (done) doneLine.current?.focus({ preventScroll: true });
  }, [done]);

  if (!job) {
    return (
      <>
        <h2 className="w-page-title" tabIndex={-1}>
          That page is gone
        </h2>
        <p className="w-page-empty">It is no longer in your logbook.</p>
        <button type="button" className="w-page-back" onClick={onBack}>
          {backWord}
        </button>
      </>
    );
  }

  const effectiveJob: Job = {
    ...job,
    stage: app?.stage ?? job.stage,
    nextFollowUpAt: app?.nextFollowUpAt ?? job.nextFollowUpAt,
    triageStatus: app && job.triageStatus === 'pending_triage' ? 'shortlisted' : job.triageStatus,
  };
  const mark = app ? markOf(app) : null;
  const currentFit = fit.isFetching || fit.isError ? undefined : fit.data;
  const brief = briefOf(currentFit, job.id);
  const href = safeLink(detail.data?.job.url ?? job.url);
  const sent = mark !== null && mark !== 'kept';
  const paragraphsList = paragraphsOf(detail.data?.job.description);
  const heldPending = !!catchOccurrence && !done;
  // A held page may outlive its occurrence in a second device. Its only
  // writes must go through the occurrence-bound resolve, not ordinary triage.
  const actions = heldPending
    ? (['pursue', 'pass'] as ReturnType<typeof actionsFor>)
    : actionsFor(effectiveJob);
  const outcomes = heldPending ? [] : outcomesFor(effectiveJob);
  const canRemove = !heldPending && effectiveJob.stage === null && !effectiveJob.archivedAt;
  const canWrite =
    !heldPending &&
    ((!!done && !!catchOccurrence) ||
      app !== null ||
      effectiveJob.triageStatus === 'shortlisted' ||
      effectiveJob.stage !== null);

  const refresh = () =>
    Promise.all(WRITE_KEYS.map((queryKey) => client.invalidateQueries({ queryKey: [...queryKey] })));

  async function resolveHeld(action: 'shortlist' | 'skip') {
    if (!catchOccurrence || !job) return;
    setBusy(true);
    setError(null);
    try {
      const authority = catchAuthority(client);
      const result = await api.resolveCatch(job.id, catchOccurrence, action);
      const current = ownsCatchAuthority(client, authority);
      if (current) client.setQueryData(['catch-box'], { ids: result.ids, catches: result.catches });
      const before = catchRefreshCount(client);
      await refresh();
      if (!activePage.current) return;
      let confirmed =
        current &&
        result.currentStatus === result.status &&
        !result.catches.some((c) => c.jobId === job.id) &&
        confirmedCatch(client, before, job.id, action);
      if (confirmed === 'detail') {
        const authority = catchAuthority(client);
        const tracker = client.getQueryState(['tracker']);
        const jobs = client.getQueryState(['jobs']);
        // One exact read only for a missing row in the bounded, freshly accepted Jobs result.
        // Newer query transitions while it is pending invalidate this confirmation.
        const detail = await api.job(job.id).catch(() => null);
        if (!activePage.current) return;
        confirmed =
          ownsCatchAuthority(client, authority) &&
          tracker === client.getQueryState(['tracker']) &&
          jobs === client.getQueryState(['jobs']) &&
          detail?.job.id === job.id &&
          detail.job.triageStatus === 'shortlisted';
      }
      if (confirmed !== true) {
        onCatchConflict?.();
        onBack();
        return;
      }
      if (action === 'skip') {
        onBack();
        return;
      }
      setDone({ message: 'Kept in the logbook.', undo: null });
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        await refresh();
        if (!activePage.current) return;
        onCatchConflict?.();
        onBack();
      } else if (activePage.current) setError(refusalLine(e));
      else await refresh(); // A lost reply may still have committed while this report was dismissed.
    } finally {
      if (activePage.current) setBusy(false);
    }
  }
  async function act(write: () => Promise<unknown>, next: Done, onOk?: () => void) {
    setBusy(true);
    setError(null);
    try {
      await write();
      setDone(next);
      onOk?.();
      await refresh();
    } catch (e) {
      setError(refusalLine(e));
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

  return (
    <>
      <button type="button" className="w-page-back" onClick={onBack}>
        {backWord}
      </button>
      <div className="w-scrap tape">
        <h2 className="w-page-title" tabIndex={-1}>
          {job.title}
        </h2>
        <p className="w-note-org">
          {job.company}
          {job.location && !mark ? ` · ${job.location}` : ''}
          {mark && (
            <span className="w-page-stage">
              {' '}
              · <MarkGlyph mark={mark} /> {MARK_WORD[mark]}
            </span>
          )}
        </p>
        {!removed && (job.matchScore ?? 0) >= LINE && (
          <p className="w-note-fit">
            {fit.isFetching
              ? 'Checking the posting…'
              : fit.isError
                ? 'Could not recheck fit.'
                : fitLine(job.matchScore, currentFit)}
          </p>
        )}
        {!removed && currentFit?.profileLoaded && (
          <FitBlock fit={currentFit} jobId={heldPending ? undefined : job.id} fold={brief !== null} />
        )}
      </div>

      {removed ? (
        done && (
          <p className="w-page-done" role="status" tabIndex={-1} ref={doneLine}>
            <span>{done.message}</span>
            {done.undo && (
              <button type="button" className="w-page-undo" disabled={busy} onClick={() => void undo()}>
                Undo
              </button>
            )}
          </p>
        )
      ) : (
        <>
          {brief && <JobBrief brief={brief} />}

          <div className="w-scrap pin">
            <h3 className="w-page-h">What they wrote</h3>
            {detail.isPending && (
              <p className="w-page-sub" role="status">
                Loading the posting.
              </p>
            )}
            {detail.isError && (
              <p className="w-note-err" role="alert">
                Could not load the posting: {detail.error.message}
              </p>
            )}
            {detail.data && paragraphsList.length === 0 && (
              <p className="w-page-sub">
                No posting text is saved for this one. Open the posting to read it.
              </p>
            )}
            {paragraphsList.length > 0 && (
              <div className="post">
                {paragraphsList.slice(0, 2).map((p, i) => (
                  <p key={i}>{p}</p>
                ))}
                {paragraphsList.length > 2 && (
                  <details className="more">
                    <summary>Read the whole posting</summary>
                    {paragraphsList.slice(2).map((p, i) => (
                      <p key={i}>{p}</p>
                    ))}
                  </details>
                )}
              </div>
            )}

            {href && (
              <p className="w-page-link">
                <a href={href} target="_blank" rel="noopener noreferrer">
                  Open the posting{host(job.url) ? ` at ${host(job.url)}` : ''}
                </a>
              </p>
            )}
          </div>

          {(actions.includes('pursue') || actions.includes('pass') || actions.includes('back')) && (
            <div className="w-page-acts">
              {actions.includes('pursue') && (
                <button
                  type="button"
                  className="w-page-act seal"
                  disabled={busy}
                  onClick={() =>
                    catchOccurrence
                      ? void resolveHeld('shortlist')
                      : void act(() => api.triage(job.id, 'shortlist'), {
                          message: 'Kept in the logbook.',
                          undo: () => api.triage(job.id, 'restore'),
                        })
                  }
                >
                  Keep it in the logbook
                </button>
              )}
              {actions.includes('pass') && (
                <button
                  type="button"
                  className="w-page-act"
                  disabled={busy}
                  onClick={() =>
                    catchOccurrence
                      ? void resolveHeld('skip')
                      : void act(() => api.triage(job.id, 'skip'), {
                          message: 'Let go. It rests on the Seabed.',
                          undo: () => api.triage(job.id, 'restore'),
                        })
                  }
                >
                  Let it go
                </button>
              )}
              {actions.includes('back') && (
                <button
                  type="button"
                  className="w-page-act"
                  disabled={busy}
                  onClick={() =>
                    void act(() => api.triage(job.id, 'restore'), {
                      message: 'Put back. It waits on your line.',
                      undo: null,
                    })
                  }
                >
                  Put back
                </button>
              )}
            </div>
          )}

          {!heldPending && (sent || outcomes.length > 0) && (
            <div className="w-scrap tape">
              {app && <EdgeCheck app={app} />}

              {sent && mark === 'sent' && app && <Nudge app={app} />}

              {outcomes.length > 0 && (
                <section className="w-page-sec" aria-labelledby="w-page-stand">
                  <h3 id="w-page-stand" className="w-page-h">
                    Where it stands
                  </h3>
                  <div className="w-page-acts">
                    {outcomes.map((to) => (
                      <button
                        key={to}
                        type="button"
                        className={to === 'closed' ? 'w-page-act' : 'w-page-act seal'}
                        disabled={busy}
                        onClick={() => {
                          const before = {
                            stage: effectiveJob.stage ?? 'applied',
                            nextFollowUpAt: effectiveJob.nextFollowUpAt,
                          };
                          const nextFollowUpAt = to === 'closed' ? null : followUpFrom();
                          void act(
                            () => api.updateApplication({ jobId: job.id, stage: to, nextFollowUpAt }),
                            {
                              message: OUTCOME_WORDS[to].done,
                              undo: () => api.updateApplication({ jobId: job.id, ...before }),
                            },
                          );
                        }}
                      >
                        {OUTCOME_WORDS[to].button}
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}

          {canWrite && (
            <button type="button" className="w-page-act" onClick={onLetter}>
              {sent ? 'Read the letter as sent' : 'Write the letter'}
            </button>
          )}

          {!heldPending && showsPrep(effectiveJob) && (
            <div className="w-scrap pin">
              <InterviewPrep jobId={job.id} />
            </div>
          )}

          {canRemove && !done && (
            <div className="w-page-remove">
              <button
                type="button"
                className="w-page-act"
                disabled={busy}
                onClick={() =>
                  void act(
                    () => api.removeJob(job.id),
                    {
                      message: 'Removed from your list. Nothing is deleted.',
                      undo: () => api.unremoveJob(job.id),
                    },
                    () => setRemoved(true),
                  )
                }
              >
                Remove from list
              </button>
              <p className="w-page-sub">For a posting that no longer exists. You can undo it.</p>
            </div>
          )}

          {done && (
            <p className="w-page-done" role="status" tabIndex={-1} ref={doneLine}>
              <span>{done.message}</span>
              {done.undo && (
                <button type="button" className="w-page-undo" disabled={busy} onClick={() => void undo()}>
                  Undo
                </button>
              )}
            </p>
          )}
        </>
      )}

      {error && (
        <p className="w-note-err" role="alert">
          {error}
        </p>
      )}
    </>
  );
}

/** A sent job's follow-up: the nudge, ready to copy; copying moves the next one a week out, and undoes. */
function Nudge({ app }: { app: Application }) {
  const client = useQueryClient();
  const [state, setState] = useState<{ done: boolean; busy: boolean; error: string | null }>({
    done: false,
    busy: false,
    error: null,
  });
  const due = isDue(app);
  const refresh = () =>
    Promise.all(WRITE_KEYS.map((key) => client.invalidateQueries({ queryKey: [...key] })));

  if (!due && !state.done) {
    return (
      <p className="w-page-sub">
        {app.nextFollowUpAt
          ? `A nudge is due on ${dayMonth(app.nextFollowUpAt)}.`
          : 'No follow-up date is set.'}
      </p>
    );
  }

  const text = nudgeText(app.title, app.company, null);
  const before = app.nextFollowUpAt;
  async function copy() {
    setState({ done: false, busy: true, error: null });
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      setState({ done: false, busy: false, error: 'Copy failed. Select the nudge and copy it yourself.' });
      return;
    }
    try {
      await api.updateApplication({ jobId: app.jobId, nextFollowUpAt: followUpFrom() });
      setState({ done: true, busy: false, error: null });
      await refresh();
    } catch {
      setState({ done: false, busy: false, error: 'Copied, but the next follow-up date did not save.' });
    }
  }
  async function undo() {
    setState({ done: true, busy: true, error: null });
    try {
      await api.updateApplication({ jobId: app.jobId, nextFollowUpAt: before });
      setState({ done: false, busy: false, error: null });
      await refresh();
    } catch {
      setState({ done: true, busy: false, error: 'Could not undo.' });
    }
  }

  return (
    <div className="w-page-nudge">
      <h3 className="w-page-h">A nudge, ready to copy</h3>
      <blockquote className="w-page-quote">{text}</blockquote>
      <p className="w-page-sub" role="status">
        {state.done ? 'Nudge copied. Next follow-up in a week.' : ''}
      </p>
      {state.error && (
        <p className="w-note-err" role="alert">
          {state.error}
        </p>
      )}
      {state.done ? (
        <button type="button" className="w-page-act" disabled={state.busy} onClick={() => void undo()}>
          Undo
        </button>
      ) : (
        <button type="button" className="w-page-act" disabled={state.busy} onClick={() => void copy()}>
          Copy the nudge
        </button>
      )}
    </div>
  );
}

/** A sent job quiet past 28 days: choose to keep waiting two more weeks or let it go, each undoable. */
function EdgeCheck({ app }: { app: Application }) {
  const client = useQueryClient();
  const [state, setState] = useState<{
    done: 'waited' | 'closed' | null;
    until: string | null;
    beforeStage: Application['stage'];
    beforeFollowUp: string | null;
    busy: boolean;
    error: string | null;
  }>({
    done: null,
    until: null,
    beforeStage: app.stage,
    beforeFollowUp: app.nextFollowUpAt,
    busy: false,
    error: null,
  });

  const quietDays = Math.max(0, Math.floor((Date.now() - Date.parse(app.lastActivityAt)) / 86_400_000));
  const isEdge =
    app.stage === 'applied' && quietDays >= QUIET_DAYS && (app.nextFollowUpAt === null || isDue(app));

  if (!isEdge && !state.done) return null;

  const refresh = () =>
    Promise.all(WRITE_KEYS.map((key) => client.invalidateQueries({ queryKey: [...key] })));

  const until = waitUntil(new Date());

  async function keepWaiting() {
    const prevStage = app.stage;
    const prevFollowUp = app.nextFollowUpAt;
    setState((s) => ({ ...s, busy: true, error: null }));
    try {
      await api.updateApplication({ jobId: app.jobId, nextFollowUpAt: until });
      setState({
        done: 'waited',
        until,
        beforeStage: prevStage,
        beforeFollowUp: prevFollowUp,
        busy: false,
        error: null,
      });
      await refresh();
    } catch (e) {
      setState((s) => ({ ...s, busy: false, error: refusalLine(e) }));
    }
  }

  async function letItGo() {
    const prevStage = app.stage;
    const prevFollowUp = app.nextFollowUpAt;
    setState((s) => ({ ...s, busy: true, error: null }));
    try {
      await api.updateApplication({ jobId: app.jobId, stage: 'closed', nextFollowUpAt: null });
      setState({
        done: 'closed',
        until: null,
        beforeStage: prevStage,
        beforeFollowUp: prevFollowUp,
        busy: false,
        error: null,
      });
      await refresh();
    } catch (e) {
      setState((s) => ({ ...s, busy: false, error: refusalLine(e) }));
    }
  }

  async function undo() {
    setState((s) => ({ ...s, busy: true, error: null }));
    try {
      await api.updateApplication({
        jobId: app.jobId,
        stage: state.beforeStage,
        nextFollowUpAt: state.beforeFollowUp,
      });
      setState({
        done: null,
        until: null,
        beforeStage: state.beforeStage,
        beforeFollowUp: state.beforeFollowUp,
        busy: false,
        error: null,
      });
      await refresh();
    } catch {
      setState((s) => ({ ...s, busy: false, error: 'Could not undo.' }));
    }
  }

  return (
    <section className="w-page-edge" aria-labelledby="w-page-edge-h">
      {state.done ? (
        <p className="w-page-done" role="status">
          <span>
            {state.done === 'waited' && state.until
              ? `Waiting until ${dayMonth(state.until)}.`
              : 'Let go. Quiet, not erased.'}
          </span>
          <button type="button" className="w-page-undo" disabled={state.busy} onClick={() => void undo()}>
            Undo
          </button>
        </p>
      ) : (
        <>
          <h3 id="w-page-edge-h" className="w-page-h">
            Quiet since {dayMonth(app.lastActivityAt)}
          </h3>
          <p className="w-page-sub">Keep waiting two more weeks, or let it go?</p>
          <div className="w-page-acts">
            <button
              type="button"
              className="w-page-act"
              disabled={state.busy}
              onClick={() => void keepWaiting()}
            >
              Keep waiting until {dayMonth(until)}
            </button>
            <button type="button" className="w-page-act" disabled={state.busy} onClick={() => void letItGo()}>
              Let it go
            </button>
          </div>
        </>
      )}
      {state.error && (
        <p className="w-note-err" role="alert">
          {state.error}
        </p>
      )}
    </section>
  );
}

/**
 * The letter: the cover note and the tailored CV, read as one page. Every word is yours, a fact copied
 * word for word, or the template's (ADR-026), so the one thing to rewrite in place is your own two
 * paragraphs; the Worker writes the letter again from them and checks it. Copy and PDF/Word export
 * live here alongside sealing, which approves what is written and marks the job sent.
 */
function LetterPage({
  job,
  app,
  onBack,
  onSealed,
}: {
  job: Job;
  app: Application | null;
  onBack: () => void;
  onSealed: () => void;
}) {
  const client = useQueryClient();
  const templates = useTemplates();
  const cvTemplates = useCvTemplates();
  const draft = useDraft(job.id);
  const cv = useCv(job.id);
  const fit = useFit(job.id);
  const brief = briefOf(fit.isFetching || fit.isError ? undefined : fit.data, job.id);
  const [words, setWords] = useState<OwnWords>(() => loadWords(job.id));
  const [busy, setBusy] = useState(false);
  const [copyMessage, setCopyMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sealed, setSealed] = useState(false);
  const alreadySent = app !== null && markOf(app) !== 'kept';

  const hasTemplate = templates.data?.templates.some((t) => t.family === 'default') ?? false;
  const hasCvTemplate = cvTemplates.data?.templates.some((t) => t.family === 'default') ?? false;
  const latest: Draft | null = draft.data ?? null;
  // Once sent, only the kept (frozen) letter is what went out.
  const note: Draft | null = alreadySent && latest?.status !== 'frozen' ? null : latest;
  const cvLatest: Cv | null = cv.data ?? null;
  const cvNow: Cv | null = alreadySent && cvLatest?.status !== 'frozen' ? null : cvLatest;

  const refresh = () =>
    Promise.all(WRITE_KEYS.map((key) => client.invalidateQueries({ queryKey: [...key] })));

  async function write() {
    setBusy(true);
    setError(null);
    setCopyMessage(null);
    try {
      const fresh = await api.composeDraft(job.id, words);
      saveWords(job.id, words);
      client.setQueryData<Draft | null>(['draft', job.id], fresh);
    } catch (e) {
      setError(refusalLine(e));
      void client.invalidateQueries({ queryKey: ['draft', job.id] });
    } finally {
      setBusy(false);
    }
  }

  async function writeCv() {
    setBusy(true);
    setError(null);
    setCopyMessage(null);
    try {
      client.setQueryData<Cv | null>(['cv', job.id], await api.composeCv(job.id));
    } catch (e) {
      setError(cvRefusalLine(e));
      void client.invalidateQueries({ queryKey: ['cv', job.id] });
    } finally {
      setBusy(false);
    }
  }

  async function approveLetter() {
    setBusy(true);
    setError(null);
    setCopyMessage(null);
    try {
      client.setQueryData<Draft | null>(['draft', job.id], await api.approveDraft(job.id));
      setCopyMessage('Letter approved');
    } catch (e) {
      setError(refusalLine(e));
      void client.invalidateQueries({ queryKey: ['draft', job.id] });
    } finally {
      setBusy(false);
    }
  }

  async function approveCv() {
    setBusy(true);
    setError(null);
    setCopyMessage(null);
    try {
      client.setQueryData<Cv | null>(['cv', job.id], await api.approveCv(job.id));
      setCopyMessage('CV approved');
    } catch (e) {
      setError(cvRefusalLine(e));
      void client.invalidateQueries({ queryKey: ['cv', job.id] });
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setError(null);
      setCopyMessage(`${label} copied`);
    } catch {
      setCopyMessage(null);
      setError('Copy failed. Select the text above and copy it yourself.');
    }
  }

  async function seal() {
    if (!note) return;
    setBusy(true);
    setError(null);
    try {
      // The Worker freezes what is approved at the moment it is marked sent, so approve first.
      if (note.status === 'draft')
        client.setQueryData<Draft | null>(['draft', job.id], await api.approveDraft(job.id));
      if (cvNow?.status === 'draft')
        client.setQueryData<Cv | null>(['cv', job.id], await api.approveCv(job.id));
      await api.updateApplication({ jobId: job.id, stage: 'applied', nextFollowUpAt: followUpFrom() });
      setSealed(true);
      onSealed();
      await refresh();
      void client.invalidateQueries({ queryKey: ['draft', job.id] });
      void client.invalidateQueries({ queryKey: ['cv', job.id] });
    } catch (e) {
      setError(refusalLine(e));
      void client.invalidateQueries({ queryKey: ['draft', job.id] });
    } finally {
      setBusy(false);
    }
  }

  const href = safeLink(job.url);
  const ready = hasTemplate && words.whyCompany.trim() !== '' && words.closing.trim() !== '';

  return (
    <>
      <button type="button" className="w-page-back" onClick={onBack}>
        Back to the page
      </button>
      <div className="w-scrap tape">
        <h2 className="w-page-title" tabIndex={-1}>
          {alreadySent && !sealed ? 'The letter as sent' : 'The letter'}
        </h2>
        <p className="w-note-org">
          {job.title} · {job.company}
        </p>
      </div>

      <p className="w-page-sub" role="status" aria-live="polite">
        {copyMessage ?? ''}
      </p>

      {error && (
        <p className="w-note-err" role="alert">
          {error}
        </p>
      )}

      {templates.isPending ? null : !hasTemplate ? (
        <div className="w-scrap pin">
          <p className="w-page-sub">{TEMPLATE_LINE}</p>
        </div>
      ) : (
        <section className="w-letter w-scrap pin" aria-label="Cover letter">
          {note ? (
            paragraphs(note.text).map((p) => (
              <p key={p} className="w-letter-line">
                {p}
              </p>
            ))
          ) : (
            <p className="w-page-sub">
              {alreadySent ? 'No letter was kept for this application.' : 'Not written yet.'}
            </p>
          )}
          {note && note.bullets.length > 0 && (
            <p className="w-letter-src">
              {note.bullets.length === 1 ? 'One line is' : `${note.bullets.length} lines are`} your own facts,
              word for word.
            </p>
          )}
          {note && (
            <div className="w-page-acts">
              <button type="button" className="w-page-act" onClick={() => void copy(note.text, 'Letter')}>
                Copy letter
              </button>
              {!alreadySent && note.status === 'draft' && (
                <button
                  type="button"
                  className="w-page-act"
                  disabled={busy}
                  onClick={() => void approveLetter()}
                >
                  Approve letter
                </button>
              )}
            </div>
          )}
          {note && note.status !== 'draft' && (
            <ExportButtons jobId={job.id} kind="Cover note" text={note.text} />
          )}
        </section>
      )}

      {!alreadySent && fit.isError && (
        <div className="w-scrap tape">
          <p className="w-page-sub" role="status">
            Could not recheck the posting.{note ? ' Your saved letter is unchanged.' : ''}
          </p>
        </div>
      )}
      {!alreadySent && brief && (
        <div className="w-scrap tape">
          <LetterAngle brief={brief} saved={Boolean(note)} />
        </div>
      )}

      {!alreadySent && hasTemplate && (
        <section className="w-letter-own w-scrap pin" aria-label="Your own words">
          <label className="w-letter-label" htmlFor="w-why">
            Why this company
          </label>
          <textarea
            id="w-why"
            className="w-letter-field"
            rows={3}
            maxLength={1000}
            value={words.whyCompany}
            onChange={(e) => setWords({ ...words, whyCompany: e.target.value })}
          />
          <label className="w-letter-label" htmlFor="w-closing">
            Closing
          </label>
          <textarea
            id="w-closing"
            className="w-letter-field"
            rows={3}
            maxLength={1000}
            value={words.closing}
            onChange={(e) => setWords({ ...words, closing: e.target.value })}
          />
          <button type="button" className="w-page-act" disabled={busy || !ready} onClick={() => void write()}>
            {note ? 'Write the letter again' : 'Write the letter'}
          </button>
        </section>
      )}

      {cvTemplates.isPending ? null : !hasCvTemplate ? (
        <div className="w-scrap tape">
          <p className="w-page-sub">{CV_TEMPLATE_LINE}</p>
        </div>
      ) : (
        <section className="w-letter w-scrap tape" aria-label="Tailored CV">
          <h3 className="w-page-h">Tailored CV</h3>
          {cvNow ? (
            <p className="w-letter-line w-letter-cv">{cvNow.text}</p>
          ) : (
            <p className="w-page-sub">
              {alreadySent ? 'No CV was kept for this application.' : 'Not written yet.'}
            </p>
          )}
          {cvNow && (
            <div className="w-page-acts">
              <button type="button" className="w-page-act" onClick={() => void copy(cvNow.text, 'CV')}>
                Copy CV
              </button>
              {!alreadySent && cvNow.status === 'draft' && (
                <button type="button" className="w-page-act" disabled={busy} onClick={() => void approveCv()}>
                  Approve CV
                </button>
              )}
            </div>
          )}
          {cvNow && cvNow.status !== 'draft' && <ExportButtons jobId={job.id} kind="CV" text={cvNow.text} />}
          {!alreadySent && (
            <button type="button" className="w-page-act" disabled={busy} onClick={() => void writeCv()}>
              {cvNow ? 'Write the CV again' : 'Write the CV'}
            </button>
          )}
        </section>
      )}

      {!alreadySent && (
        <div className="w-seal w-scrap pin">
          <button
            type="button"
            className="w-page-act seal"
            disabled={busy || !note}
            onClick={() => void seal()}
          >
            Fold and seal it
          </button>
          {!note && hasTemplate && <p className="w-page-sub">Write the letter first, then seal it.</p>}
          <p className="w-page-sub">
            Sealing marks it sent and keeps the letter as it is. You still apply from the posting's own page.
          </p>
        </div>
      )}

      {sealed && (
        <div className="w-sealed w-scrap tape" role="status">
          <p className="w-note-fit">Sealed. Marked sent; the next follow-up is in a week.</p>
          <p className="w-page-sub">The letter is kept as it was sealed.</p>
          {href && (
            <p className="w-page-link">
              <a href={href} target="_blank" rel="noopener noreferrer">
                Apply at the posting
              </a>
            </p>
          )}
        </div>
      )}
    </>
  );
}
