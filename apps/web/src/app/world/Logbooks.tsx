import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { type Application, api, type Job, type StripItem, useFit, WRITE_KEYS } from '@/api/api';
import { CoverNotePage } from '../CoverNoteSettings';
import { CvSettingsPage } from '../CvSettings';
import { followUpFrom, nudgeText } from '../queue';
import { Sheet } from '../Sheet';
import { Boards, Extraction, ScanNow, UsageToday } from '../YouControls';
import { FactsPage } from '../YouFacts';
import {
  type Drift,
  driftLabel,
  fitRows,
  STATIONS,
  type Station,
  type Sunk,
  sunkName,
  sunkWhen,
  type Weight,
  weightNote,
} from './scene';

const messageOf = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;
const place = (j: Job) => [j.company, j.location].filter(Boolean).join(' · ');

/** A building's logbook: the setting it keeps, as the You sheet shows it. */
export function StationLog({ id, onClose }: { id: Station['id'] | null; onClose: () => void }) {
  const station = STATIONS.find((s) => s.id === id);
  return (
    <Sheet
      open={station !== undefined && id !== 'lamp'}
      onClose={onClose}
      title={station?.name ?? ''}
      kicker={station?.holds}
      variant="logbook"
    >
      {id === 'boards' && <Boards />}
      {id === 'cv' && <CvSettingsPage onBack={onClose} />}
      {id === 'cover' && <CoverNotePage onBack={onClose} />}
      {id === 'facts' && <FactsPage onBack={onClose} />}
      {id === 'usage' && <UsageToday />}
      {id === 'scan' && <ScanNow />}
      {id === 'read' && <Extraction />}
    </Sheet>
  );
}

function Row({ item, gap }: { item: StripItem; gap?: boolean }) {
  return (
    <li className={gap ? 'w-log-row gap' : 'w-log-row'}>
      <span className="w-log-mark" aria-hidden="true" />
      <span>
        {item.skill}
        {gap && (
          <span className="w-log-note">
            {item.coverage === 'stretch' ? ' · a stretch' : ' · not in your facts'}
          </span>
        )}
      </span>
    </li>
  );
}

/**
 * The opening you reeled in: what your facts cover and what they miss, then your choice.
 * Into the hold shortlists it; throwing it back skips it. Closing without a choice lets it float again.
 */
export function CatchLog({
  job,
  onDecided,
  onClose,
  onRead,
}: {
  job: Job | null;
  onDecided: (job: Job, fate: 'hold' | 'back') => void;
  onClose: () => void;
  onRead: (job: Job) => void;
}) {
  const client = useQueryClient();
  const fit = useFit(job?.id ?? null);
  const rows = fitRows(fit.data);
  const [error, setError] = useState<string | null>(null);
  const decide = useMutation({
    mutationFn: ({ j, action }: { j: Job; action: 'shortlist' | 'skip' }) => api.triage(j.id, action),
    onMutate: () => setError(null),
    onSuccess: (_d, { j, action }) => {
      onDecided(j, action === 'shortlist' ? 'hold' : 'back');
      for (const key of WRITE_KEYS) void client.invalidateQueries({ queryKey: [...key] });
    },
    onError: (err) => setError(messageOf(err, 'That did not save. Try again.')),
  });

  const score = job?.matchScore ?? 0;
  return (
    <Sheet
      open={job !== null}
      onClose={onClose}
      title={job?.title ?? ''}
      kicker="On your deck"
      variant="logbook"
    >
      {job && (
        <>
          <p className="w-log-sub">{place(job)}</p>
          <div className="w-log-score">
            <span className="w-log-num">{score}</span>
            <span className="w-log-bar" aria-hidden="true">
              <span style={{ width: `${Math.max(0, Math.min(100, score))}%` }} />
            </span>
            <span className="w-log-of">match</span>
          </div>
          {fit.isPending && <p className="w-log-sub">Reading what your facts cover.</p>}
          {rows.covered.length > 0 && (
            <>
              <h3 className="w-log-h">Your facts cover</h3>
              <ul className="w-log-rows">
                {rows.covered.map((r) => (
                  <Row key={r.skill} item={r} />
                ))}
              </ul>
            </>
          )}
          {rows.gaps.length > 0 && (
            <>
              <h3 className="w-log-h">Still open</h3>
              <ul className="w-log-rows">
                {rows.gaps.map((r) => (
                  <Row key={r.skill} item={r} gap />
                ))}
              </ul>
            </>
          )}
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          <div className="sheet-acts">
            <button
              type="button"
              className="btn go act"
              disabled={decide.isPending}
              onClick={() => decide.mutate({ j: job, action: 'shortlist' })}
            >
              Into the hold
            </button>
            <button
              type="button"
              className="btn"
              disabled={decide.isPending}
              onClick={() => decide.mutate({ j: job, action: 'skip' })}
            >
              Throw it back
            </button>
            <button type="button" className="btn wide" onClick={() => onRead(job)}>
              Read the posting
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}

/** The stone under an opening in the Shallows: the requirement that holds it under your line. */
/** A weight in the Deep: one requirement, and the jobs it holds under. */
export function WeightLog({
  weight,
  onOpen,
  onFacts,
  onClose,
}: {
  weight: Weight | null;
  onOpen: (job: Job) => void;
  onFacts: () => void;
  onClose: () => void;
}) {
  return (
    <Sheet
      open={weight !== null}
      onClose={onClose}
      title={weight?.skill ?? ''}
      kicker="A weight in the Deep"
      variant="logbook"
    >
      {weight && (
        <>
          <p className="w-log-sub">
            {weightNote(weight)}. It is what holds{' '}
            {weight.jobs.length === 1 ? 'this job' : `these ${weight.jobs.length} jobs`} under. If you have
            it, add it to your facts.
          </p>
          <ul className="w-log-jobs">
            {weight.jobs.map((j) => (
              <li key={j.id}>
                <button type="button" className="w-log-job" onClick={() => onOpen(j)}>
                  <span>
                    {j.title} · {j.matchScore}
                  </span>
                  <span className="w-log-job-org">{place(j)}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="sheet-acts">
            <button type="button" className="btn go act" onClick={onFacts}>
              Open your facts
            </button>
            <button type="button" className="btn" onClick={onClose}>
              Leave it for now
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}

/**
 * A job on the Seabed. One you passed on can be brought back to wait on you again (with undo);
 * a sent one that closed only rests here.
 */
export function SunkLog({
  sunk,
  onRead,
  onClose,
}: {
  sunk: Sunk | null;
  onRead: (job: Job) => void;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [back, setBack] = useState(false);
  useEffect(() => {
    void sunk;
    setBack(false);
    setError(null);
  }, [sunk]);

  async function run(write: () => Promise<unknown>, next: boolean, fail: string) {
    setBusy(true);
    setError(null);
    try {
      await write();
      setBack(next);
      await Promise.all(WRITE_KEYS.map((key) => client.invalidateQueries({ queryKey: [...key] })));
    } catch (e) {
      setError(messageOf(e, fail));
    } finally {
      setBusy(false);
    }
  }

  const name = sunk ? sunkName(sunk) : null;
  const job = sunk?.job ?? null;
  return (
    <Sheet
      open={sunk !== null}
      onClose={onClose}
      title={name?.title ?? ''}
      kicker="Resting on the Seabed"
      variant="logbook"
    >
      {sunk && name && (
        <>
          <p className="w-log-sub">
            {name.company} · {sunkWhen(sunk)}
          </p>
          {sunk.kind === 'closed' ? (
            <p className="w-log-sub">This one closed. Nothing is asked of you here.</p>
          ) : back ? (
            <p className="w-log-sub" role="status">
              Brought back. It waits on you again with the other new jobs.
            </p>
          ) : (
            <p className="w-log-sub">
              You passed on this one. Bringing it back puts it with the jobs waiting on you.
            </p>
          )}
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          <div className="sheet-acts">
            {sunk.kind === 'passed' &&
              (back ? (
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => void run(() => api.triage(sunk.job.id, 'skip'), false, 'Could not undo.')}
                >
                  Undo
                </button>
              ) : (
                <button
                  type="button"
                  className="btn go act"
                  disabled={busy}
                  onClick={() =>
                    void run(() => api.triage(sunk.job.id, 'restore'), true, 'That did not save. Try again.')
                  }
                >
                  Bring it back
                </button>
              ))}
            {job && (
              <button type="button" className="btn" onClick={() => onRead(job)}>
                Read the posting
              </button>
            )}
            <button type="button" className="btn" onClick={onClose}>
              Leave it
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}

export function StoneLog({
  stone,
  onFacts,
  onClose,
}: {
  stone: { job: Job; item: StripItem | null } | null;
  onFacts: () => void;
  onClose: () => void;
}) {
  const item = stone?.item ?? null;
  return (
    <Sheet
      open={stone !== null}
      onClose={onClose}
      title={item ? `${item.skill} holds it under` : 'Nothing found holding it'}
      kicker="A stone on your line"
      variant="logbook"
    >
      {stone && (
        <>
          <p className="w-log-sub">
            {stone.job.title} · {place(stone.job)} · {stone.job.matchScore}
          </p>
          {item ? (
            <>
              {item.quote && <blockquote className="w-log-quote">{item.quote}</blockquote>}
              <p className="w-log-sub">
                {item.level === 'must' ? 'The posting asks for it' : 'The posting would like it'}, and
                {item.coverage === 'stretch'
                  ? ' your facts only stretch to it.'
                  : ' your facts do not show it yet.'}{' '}
                If you have it, add it to your facts.
              </p>
            </>
          ) : (
            <p className="w-log-sub">The posting's requirements did not show one gap that holds it under.</p>
          )}
          <div className="sheet-acts">
            <button type="button" className="btn go act" onClick={onFacts}>
              Open your facts
            </button>
            <button type="button" className="btn" onClick={onClose}>
              Leave it for now
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}

const dayMonth = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' });

/**
 * A bottle out at sea: an application you sent with no answer yet. When its follow-up is due
 * the plain nudge is here to copy, and copying it sets the next follow-up a week out (with undo).
 */
export function DriftLog({
  drift,
  job,
  onOpen,
  onClose,
}: {
  drift: Drift | null;
  job: Job | null;
  onOpen: (job: Job) => void;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const [state, setState] = useState<{ id: string; done: boolean; error: string | null; busy: boolean }>({
    id: '',
    done: false,
    error: null,
    busy: false,
  });
  const app = drift?.app ?? null;
  // A new bottle starts clean.
  const s =
    app && state.id === app.applicationId
      ? state
      : { id: app?.applicationId ?? '', done: false, error: null, busy: false };
  const text = app ? nudgeText(app.title, app.company, null) : '';
  const refresh = () =>
    Promise.all(WRITE_KEYS.map((key) => client.invalidateQueries({ queryKey: [...key] })));

  async function copy() {
    if (!app) return;
    setState({ ...s, busy: true, error: null });
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      setState({ ...s, busy: false, error: 'Copy failed. Select the text above and copy it yourself.' });
      return;
    }
    try {
      await api.updateApplication({ jobId: app.jobId, nextFollowUpAt: followUpFrom() });
      setState({ ...s, busy: false, done: true, error: null });
      await refresh();
    } catch (e) {
      setState({
        ...s,
        busy: false,
        error: messageOf(e, 'Copied, but the next follow-up date did not save.'),
      });
    }
  }

  async function undo() {
    if (!app) return;
    setState({ ...s, busy: true, error: null });
    try {
      await api.updateApplication({ jobId: app.jobId, nextFollowUpAt: app.nextFollowUpAt });
      setState({ ...s, busy: false, done: false, error: null });
      await refresh();
    } catch (e) {
      setState({ ...s, busy: false, error: messageOf(e, 'Could not undo.') });
    }
  }

  return (
    <Sheet
      open={drift !== null}
      onClose={onClose}
      title={app ? app.company : ''}
      kicker="A bottle out at sea"
      variant="logbook"
    >
      {drift && app && (
        <>
          <p className="w-log-sub">
            {app.title} · sent, no answer yet
            {drift.days >= 1 ? ` · nothing has moved for ${driftLabel(drift.days)}` : ''}.
          </p>
          {drift.due ? (
            <>
              <h3 className="w-log-h">A nudge, ready to copy</h3>
              <blockquote className="w-log-quote">{text}</blockquote>
            </>
          ) : (
            <p className="w-log-sub">
              {app.nextFollowUpAt
                ? `A nudge is due on ${dayMonth(app.nextFollowUpAt)}.`
                : 'No follow-up date is set for it.'}
            </p>
          )}
          <p className="w-log-sub" role="status">
            {s.done ? 'Nudge copied. Next follow-up in a week.' : ''}
          </p>
          {s.error && (
            <p className="err" role="alert">
              {s.error}
            </p>
          )}
          <div className="sheet-acts">
            {drift.due && !s.done && (
              <button type="button" className="btn go act" disabled={s.busy} onClick={() => void copy()}>
                Copy nudge
              </button>
            )}
            {s.done && (
              <button type="button" className="btn" disabled={s.busy} onClick={() => void undo()}>
                Undo
              </button>
            )}
            {job && (
              <button type="button" className={drift.due ? 'btn' : 'btn go act'} onClick={() => onOpen(job)}>
                Open it
              </button>
            )}
            <button type="button" className="btn" onClick={onClose}>
              Let it drift
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}

/** The bottle: an application you marked as replied. It says only what you marked. */
export function LetterLog({
  app,
  open,
  job,
  onOpen,
  onClose,
}: {
  app: Application | null;
  open: boolean;
  job: Job | null;
  onOpen: (job: Job) => void;
  onClose: () => void;
}) {
  return (
    <Sheet
      open={open && app !== null}
      onClose={onClose}
      title={app ? `${app.company} wrote back` : ''}
      kicker="A bottle washed in"
      variant="logbook"
    >
      {app && (
        <>
          <p className="w-log-sub">
            You marked that {app.company} replied about {app.title}.
          </p>
          <div className="sheet-acts">
            {job && (
              <button type="button" className="btn go act" onClick={() => onOpen(job)}>
                Open it
              </button>
            )}
            <button type="button" className="btn" onClick={onClose}>
              Roll it up
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}
