import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { type Application, api, type Job, WRITE_KEYS } from '@/api/api';
import { CoverNotePage } from '../CoverNoteSettings';
import { CvSettingsPage } from '../CvSettings';
import { followUpFrom, nudgeText } from '../queue';
import { Sheet } from '../Sheet';
import { Boards, Extraction, ScanNow, UsageToday } from '../YouControls';
import { FactsPage } from '../YouFacts';
import { InkedPage } from './InkedPage';
import { type Drift, driftLabel, STATIONS, type Station } from './scene';

const messageOf = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

/** A building's page: the setting it keeps, as the You sheet shows it, on an inked page. */
export function StationLog({ id, onClose }: { id: Station['id'] | null; onClose: () => void }) {
  const station = STATIONS.find((s) => s.id === id);
  // The Lamp room has no page: touching it turns the lamp to the next colour.
  if (!station || id === 'lamp') return null;
  return (
    <InkedPage key={station.id} title={station.name} kicker={station.holds} onClose={onClose}>
      {id === 'boards' && <Boards />}
      {id === 'cv' && <CvSettingsPage onBack={onClose} />}
      {id === 'cover' && <CoverNotePage onBack={onClose} />}
      {id === 'facts' && <FactsPage onBack={onClose} />}
      {id === 'usage' && <UsageToday />}
      {id === 'scan' && <ScanNow />}
      {id === 'read' && <Extraction />}
    </InkedPage>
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
