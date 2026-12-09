import { useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { api, WRITE_KEYS, type AddedJob } from '@/api/api';
import { safeLink } from './board';
import { Sheet } from './Sheet';

/**
 * Add a job by hand (ADR-025's always-allowed last rung): paste the posting's link, and optionally
 * its role, company, place and text. Nothing is fetched yet, so whatever is left blank stays blank
 * (the Worker names the company from the link's host). A link already in the search is reported,
 * not added twice.
 */
export function AddJobSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AddedJob | null>(null);

  const close = () => {
    setError(null);
    setResult(null);
    onClose();
  };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => {
      const v = String(data.get(name) ?? '').trim();
      return v === '' ? undefined : v;
    };
    const url = text('url') ?? '';
    if (!safeLink(url)) {
      setError('That does not look like a web link. Paste the posting’s address, starting with https://');
      form.querySelector<HTMLInputElement>('input[name="url"]')?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const added = await api.addJob({
        url,
        title: text('title'),
        company: text('company'),
        location: text('location'),
        description: text('description'),
      });
      setResult(added);
      form.reset();
      await Promise.all(WRITE_KEYS.map((queryKey) => client.invalidateQueries({ queryKey: [...queryKey] })));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add the job.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open={open} onClose={close} title="Add a job">
      <p className="sec-sub">Paste the posting’s link. The rest helps, but only the link is needed.</p>
      <form className="form" onSubmit={(e) => void submit(e)} noValidate aria-label="Add a job">
        <div className="field">
          <label htmlFor="add-url">
            Link to the posting <span aria-hidden="true">*</span>
          </label>
          <input
            id="add-url"
            name="url"
            type="url"
            inputMode="url"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="next"
            required
            aria-invalid={error ? 'true' : 'false'}
            aria-describedby="add-msg"
            placeholder="https://"
          />
        </div>
        <div className="field">
          <label htmlFor="add-title">Role</label>
          <input id="add-title" name="title" autoComplete="off" enterKeyHint="next" />
        </div>
        <div className="field">
          <label htmlFor="add-company">Company</label>
          <input id="add-company" name="company" autoComplete="organization" enterKeyHint="next" />
        </div>
        <div className="field">
          <label htmlFor="add-location">Where</label>
          <input id="add-location" name="location" autoComplete="off" enterKeyHint="next" />
        </div>
        <div className="field">
          <label htmlFor="add-text">Posting text</label>
          <textarea id="add-text" name="description" rows={5} maxLength={20_000} />
        </div>
        <p id="add-msg" className={error ? 'err' : 'ok'} role="status" aria-live="polite">
          {error ??
            (result
              ? result.duplicate
                ? `Already in your search: ${result.job.title} at ${result.job.company}.${result.descriptionResult === 'saved' ? ' Its posting text was added.' : ''}`
                : `Added ${result.job.title} at ${result.job.company}. It waits for you to decide.`
              : '')}
        </p>
        <button type="submit" className="btn go wide" disabled={busy}>
          {busy ? 'Adding…' : 'Add job'}
        </button>
      </form>
    </Sheet>
  );
}
