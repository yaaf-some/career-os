import { useQueryClient } from '@tanstack/react-query';
import { type PointerEvent, useEffect, useRef, useState } from 'react';
import {
  type Application,
  api,
  type Cv,
  type Draft,
  type Job,
  useCv,
  useCvTemplates,
  useDraft,
  useFit,
  useTemplates,
  WRITE_KEYS,
} from '@/api/api';
import { host, safeLink } from '../board';
import { followUpFrom, nudgeText } from '../queue';
import { CV_TEMPLATE_LINE, cvRefusalLine, refusalLine, TEMPLATE_LINE } from '../refusals';
import { loadWords, type OwnWords, paragraphs, saveWords } from './letter';
import { NOTE_DECIDE } from './Note';
import { fitWords, logbookOf, MARK_WORD, type Mark, markOf, noteFacts } from './scene';

/** Which page of the logbook is open: the index, a job's page, or a job's letter. */
export type LogbookPage = { at: 'index' } | { at: 'job' | 'letter'; jobId: string };

const dayMonth = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });

/** A follow-up is due once its date has come. */
const isDue = (app: Application, now = Date.now()) =>
  app.nextFollowUpAt !== null && Date.parse(app.nextFollowUpAt) <= now;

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
 * where each stands; a job's page holds the role, the fit in words, the facts that cover it, the
 * posting link and the letter. It is a modal dialog, so the world cannot move under it; a tap on the
 * water around it, Escape, or a pull down on the index closes it.
 */
export function Logbook({
  open,
  at,
  entries,
  jobs,
  onClose,
  onSealed,
}: {
  open: boolean;
  /** A job id to open on its own page (a bottle that is due), or null for the index. */
  at: string | null;
  entries: readonly Application[];
  jobs: readonly Job[];
  onClose: () => void;
  onSealed: () => void;
}) {
  return open ? (
    <LogbookDialog at={at} entries={entries} jobs={jobs} onClose={onClose} onSealed={onSealed} />
  ) : null;
}

function LogbookDialog({
  at,
  entries,
  jobs,
  onClose,
  onSealed,
}: {
  at: string | null;
  entries: readonly Application[];
  jobs: readonly Job[];
  onClose: () => void;
  onSealed: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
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

  const job = view.at === 'index' ? null : (byJob.get(view.jobId) ?? null);
  const app = view.at === 'index' ? null : appOf(view.jobId);

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: Escape closes it (onCancel); this click only catches a tap on the water around the page.
    <dialog
      ref={dialog}
      className="w-note-veil"
      aria-label="Your logbook"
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
        className="w-page"
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={() => {
          grab.current = null;
          page.current?.style.removeProperty('transform');
        }}
      >
        {view.at === 'index' && (
          <IndexPage
            entries={entries}
            byJob={byJob}
            onOpen={(jobId) => setView({ at: 'job', jobId })}
            onClose={onClose}
          />
        )}
        {view.at === 'job' && (
          <JobPage
            job={job}
            app={app}
            onBack={at ? onClose : () => setView({ at: 'index' })}
            backWord={at ? 'Close the logbook' : 'Back to the index'}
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
      <h2 className="w-page-title" tabIndex={-1}>
        Your logbook
      </h2>
      {lines.length === 0 ? (
        <p className="w-page-empty">Nothing kept yet. Reel one in and push it up.</p>
      ) : (
        <ul className="w-page-lines">
          {lines.map((app) => {
            const mark = markOf(app);
            const word = mark ? MARK_WORD[mark] : '';
            const inner = (
              <>
                <span className="w-page-markbox">{mark && <MarkGlyph mark={mark} />}</span>
                <span className="w-page-role">{app.title}</span>
                <span className="w-page-org">
                  {app.company} <span className="w-page-stage">· {word}</span>
                </span>
              </>
            );
            return (
              <li key={app.applicationId}>
                {byJob.has(app.jobId) ? (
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
      <button type="button" className="vh" onClick={onClose}>
        Close the logbook
      </button>
    </>
  );
}

/** A job's page: who and what, how well it fits in words, the facts that cover it, the link, and the letter. */
function JobPage({
  job,
  app,
  onBack,
  backWord,
  onLetter,
}: {
  job: Job | null;
  app: Application | null;
  onBack: () => void;
  backWord: string;
  onLetter: () => void;
}) {
  const fit = useFit(job?.id ?? null);
  if (!job || !app) {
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
  const mark = markOf(app);
  const facts = noteFacts(fit.data);
  const href = safeLink(job.url);
  const sent = mark !== null && mark !== 'kept';
  return (
    <>
      <button type="button" className="w-page-back" onClick={onBack}>
        {backWord}
      </button>
      <h2 className="w-page-title" tabIndex={-1}>
        {job.title}
      </h2>
      <p className="w-note-org">
        {job.company}
        {mark && (
          <span className="w-page-stage">
            {' '}
            · <MarkGlyph mark={mark} /> {MARK_WORD[mark]}
          </span>
        )}
      </p>
      <p className="w-note-fit">{fitWords(job.matchScore)}</p>
      {facts.length > 0 && (
        <ul className="w-note-facts">
          {facts.map((f) => (
            <li key={f.skill}>{f.skill}</li>
          ))}
        </ul>
      )}
      {href && (
        <p className="w-page-link">
          <a href={href} target="_blank" rel="noopener noreferrer">
            Open the posting{host(job.url) ? ` at ${host(job.url)}` : ''}
          </a>
        </p>
      )}
      {sent && mark === 'sent' && <Nudge app={app} />}
      <button type="button" className="w-page-act" onClick={onLetter}>
        {sent ? 'Read the letter as sent' : 'Write the letter'}
      </button>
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

/**
 * The letter: the cover note and the tailored CV, read as one page. Every word is yours, a fact copied
 * word for word, or the template's (ADR-026), so the one thing to rewrite in place is your own two
 * paragraphs; the Worker writes the letter again from them and checks it. Sealing approves what is
 * written and marks the job sent.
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
  const [words, setWords] = useState<OwnWords>(() => loadWords(job.id));
  const [busy, setBusy] = useState(false);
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
    try {
      client.setQueryData<Cv | null>(['cv', job.id], await api.composeCv(job.id));
    } catch (e) {
      setError(cvRefusalLine(e));
      void client.invalidateQueries({ queryKey: ['cv', job.id] });
    } finally {
      setBusy(false);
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

  async function unseal() {
    setBusy(true);
    setError(null);
    try {
      await api.updateApplication({ jobId: job.id, stage: 'shortlisted', nextFollowUpAt: null });
      setSealed(false);
      await refresh();
    } catch (e) {
      setError(refusalLine(e));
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
      <h2 className="w-page-title" tabIndex={-1}>
        {alreadySent && !sealed ? 'The letter as sent' : 'The letter'}
      </h2>
      <p className="w-note-org">
        {job.title} · {job.company}
      </p>

      {error && (
        <p className="w-note-err" role="alert">
          {error}
        </p>
      )}

      {templates.isPending ? null : !hasTemplate ? (
        <p className="w-page-sub">{TEMPLATE_LINE}</p>
      ) : (
        <section className="w-letter" aria-label="Cover letter">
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
        </section>
      )}

      {!alreadySent && hasTemplate && (
        <section className="w-letter-own" aria-label="Your own words">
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
        <p className="w-page-sub">{CV_TEMPLATE_LINE}</p>
      ) : (
        <section className="w-letter" aria-label="Tailored CV">
          <h3 className="w-page-h">Tailored CV</h3>
          {cvNow ? (
            <p className="w-letter-line w-letter-cv">{cvNow.text}</p>
          ) : (
            <p className="w-page-sub">
              {alreadySent ? 'No CV was kept for this application.' : 'Not written yet.'}
            </p>
          )}
          {!alreadySent && (
            <button type="button" className="w-page-act" disabled={busy} onClick={() => void writeCv()}>
              {cvNow ? 'Write the CV again' : 'Write the CV'}
            </button>
          )}
        </section>
      )}

      {!alreadySent && (
        <div className="w-seal">
          <button
            type="button"
            className="w-page-act seal"
            disabled={busy || !note}
            onClick={() => void seal()}
          >
            Fold and seal it
          </button>
          {!note && hasTemplate && <p className="w-page-sub">Write the letter first, then seal it.</p>}
          <p className="w-page-sub">Sealing marks it sent. You still apply from the posting's own page.</p>
        </div>
      )}

      {sealed && (
        <div className="w-sealed" role="status">
          <p className="w-note-fit">Sealed. Marked sent; the next follow-up is in a week.</p>
          {href && (
            <p className="w-page-link">
              <a href={href} target="_blank" rel="noopener noreferrer">
                Apply at the posting
              </a>
            </p>
          )}
          <button type="button" className="w-page-act" disabled={busy} onClick={() => void unseal()}>
            Undo
          </button>
        </div>
      )}
    </>
  );
}
