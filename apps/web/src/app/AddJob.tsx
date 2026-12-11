import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useEffect, useRef, useState } from 'react';
import { type AddedJob, api, type NewJob, WRITE_KEYS } from '@/api/api';
import { safeLink } from './board';
import { parsePasted, viaFor } from './parsePosting';
import { Sheet } from './Sheet';

type Field = 'url' | 'title' | 'company' | 'location';
type Fields = Record<Field, string>;
const EMPTY: Fields = { url: '', title: '', company: '', location: '' };

const PROVIDER: Record<string, string> = { greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby' };

/** The line the sheet shows once the Worker answers. */
function resultLine(r: AddedJob): string {
  if (!r.job) return '';
  const what = `${r.job.title} at ${r.job.company}`;
  if (r.duplicate)
    return `Already in your search: ${what}.${r.descriptionResult === 'saved' ? ' Its posting text was added.' : ''}`;
  const board = r.foundOn
    ? ` It is on ${r.foundOn.company}’s ${PROVIDER[r.foundOn.provider] ?? r.foundOn.provider} board, so it was saved from there${r.foundOn.text ? ' with the full posting' : ''}.`
    : '';
  const next = r.reading ? ' Reading it now: its match shows in a minute.' : ' It waits for you to decide.';
  return `Added ${what}.${board}${next}`;
}

/**
 * Add a job found anywhere (ADR-025's always-allowed last rung). One box takes whatever was
 * copied: a link, a share line, or the whole posting; the role, company and place fill in from
 * it and stay editable. LinkedIn cannot be read by the app, so its posting text is pasted.
 * The Worker checks the search and the scanned job boards first: a job already there is not
 * added twice, and one close to a job there is put to the owner.
 */
export function AddJobSheet({
  open,
  onClose,
  initial,
}: {
  open: boolean;
  onClose: () => void;
  initial?: string;
}) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AddedJob | null>(null);
  const [pasted, setPasted] = useState('');
  const [fields, setFields] = useState<Fields>(EMPTY);
  /** Fields the owner typed in: a later paste does not overwrite them. */
  const typed = useRef(new Set<Field>());
  const canPaste = typeof navigator !== 'undefined' && typeof navigator.clipboard?.readText === 'function';

  const parsed = parsePasted(pasted);
  const via = parsed.via ?? viaFor(fields.url);
  const linkedInNoText = via === 'linkedin' && !parsed.text;

  function takePaste(text: string) {
    setResult(null);
    setPasted(text);
    const p = parsePasted(text);
    setFields((f) => {
      const next = { ...f };
      for (const k of ['url', 'title', 'company', 'location'] as const) {
        if (!typed.current.has(k)) next[k] = p[k] ?? '';
      }
      return next;
    });
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: only when the sheet opens with something shared to it
  useEffect(() => {
    if (open && initial) takePaste(initial);
  }, [open, initial]);

  const reset = () => {
    setPasted('');
    setFields(EMPTY);
    typed.current.clear();
  };

  const close = () => {
    setError(null);
    setResult(null);
    reset();
    onClose();
  };

  async function pasteFromClipboard() {
    try {
      const text = await navigator.clipboard.readText();
      takePaste(pasted.trim() === '' ? text : `${pasted}\n${text}`);
      setError(null);
    } catch {
      setError('Could not read the clipboard. Long-press the box and choose Paste.');
    }
  }

  async function send(addAnyway: boolean) {
    const value = (k: Field) => (fields[k].trim() === '' ? undefined : fields[k].trim());
    const url = value('url');
    if (url && !safeLink(url)) {
      setError('That does not look like a web link. Paste the posting’s address, starting with https://');
      document.getElementById('add-url')?.focus();
      return;
    }
    if (!url && !parsed.text && !(value('title') && value('company'))) {
      setError('Paste a link or the posting, or fill in the role and company.');
      document.getElementById('add-paste')?.focus();
      return;
    }
    const job: NewJob = {
      url,
      title: value('title'),
      company: value('company'),
      location: value('location'),
      description: parsed.text,
    };
    if (via) job.via = via;
    if (addAnyway) job.addAnyway = true;
    setBusy(true);
    setError(null);
    try {
      const added = await api.addJob(job);
      setResult(added);
      if (added.job) {
        reset();
        await Promise.all(
          WRITE_KEYS.map((queryKey) => client.invalidateQueries({ queryKey: [...queryKey] })),
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the job.');
    } finally {
      setBusy(false);
    }
  }

  const asking = result && !result.job && result.match?.job ? result.match.job : null;

  const set = (k: Field) => (e: { currentTarget: HTMLInputElement }) => {
    const v = e.currentTarget.value;
    setResult(null);
    if (v === '') typed.current.delete(k);
    else typed.current.add(k);
    setFields((f) => ({ ...f, [k]: v }));
  };

  return (
    <Sheet open={open} onClose={close} title="Add a job">
      <p className="sec-sub">
        Paste a link, a share, or the whole posting. The fields fill in; check them, then add.
      </p>
      <form
        className="form"
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          void send(false);
        }}
        noValidate
        aria-label="Add a job"
      >
        <div className="field">
          <label htmlFor="add-paste">Link or posting</label>
          <textarea
            id="add-paste"
            name="pasted"
            rows={4}
            maxLength={20_000}
            value={pasted}
            onChange={(e) => takePaste(e.currentTarget.value)}
            aria-describedby="add-paste-hint"
            autoCapitalize="off"
            spellCheck={false}
          />
          <p id="add-paste-hint" className="hint">
            {linkedInNoText
              ? 'LinkedIn can’t be read by the app. Paste the posting’s text here too (select the description on LinkedIn and copy it), or fill in the role and company.'
              : parsed.text
                ? 'The posting’s text is saved with the job and read for its match.'
                : 'A link alone works. The posting’s text gives a better match.'}
          </p>
          {canPaste && (
            <button type="button" className="btn sm" onClick={() => void pasteFromClipboard()}>
              Paste
            </button>
          )}
        </div>
        <div className="field">
          <label htmlFor="add-url">Link to the posting</label>
          <input
            id="add-url"
            name="url"
            type="url"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="next"
            value={fields.url}
            onChange={set('url')}
            aria-invalid={error?.includes('web link') ? 'true' : 'false'}
            aria-describedby="add-msg"
            placeholder="https://"
          />
        </div>
        <div className="field">
          <label htmlFor="add-title">Role</label>
          <input
            id="add-title"
            name="title"
            autoComplete="off"
            enterKeyHint="next"
            value={fields.title}
            onChange={set('title')}
          />
        </div>
        <div className="field">
          <label htmlFor="add-company">Company</label>
          <input
            id="add-company"
            name="company"
            autoComplete="organization"
            enterKeyHint="next"
            value={fields.company}
            onChange={set('company')}
          />
        </div>
        <div className="field">
          <label htmlFor="add-location">Where</label>
          <input
            id="add-location"
            name="location"
            autoComplete="off"
            enterKeyHint="done"
            value={fields.location}
            onChange={set('location')}
          />
        </div>
        <p id="add-msg" className={error ? 'err' : 'ok'} role="status" aria-live="polite">
          {error ?? (result ? resultLine(result) : '')}
        </p>
        {asking ? (
          <div className="add-ask" role="group" aria-labelledby="add-ask-q">
            <p id="add-ask-q" className="t">
              Is this the job already in your search?
            </p>
            <p className="s">
              {asking.title} at {asking.company}
              {asking.location ? `, ${asking.location}` : ''}
            </p>
            <div className="sheet-acts">
              <button type="button" className="btn" onClick={close}>
                Same job, don’t add
              </button>
              <button type="button" className="btn go" disabled={busy} onClick={() => void send(true)}>
                Add as a new job
              </button>
            </div>
          </div>
        ) : (
          <button type="submit" className="btn go wide" disabled={busy}>
            {busy ? 'Adding…' : 'Add job'}
          </button>
        )}
      </form>
    </Sheet>
  );
}
