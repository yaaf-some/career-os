import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Draft, type DraftRequirement, useDraft, useTemplates } from '@/api/api';
import { ExportButtons } from './ExportButtons';
import { needsTemplate, refusalLine, TEMPLATE_LINE } from './refusals';

const LEVEL = { must: 'must have', nice: 'nice to have' } as const;
const REASON = {
  missing: 'missing from your facts',
  unknown: 'no skill the app knows',
  no_citable_fact: 'no fact you can cite',
} as const;
const STATUS = { draft: 'Draft', approved: 'Approved', frozen: 'Sent, kept as it was sent' } as const;

const req = (r: DraftRequirement) => `${r.skill}, ${LEVEL[r.level]}`;

/**
 * The cover note on the send step (ADR-026). Every word in it is the owner's, a fact copied byte
 * for byte, or a slot value: it is shown as text, never as markup. The owner writes the two
 * paragraphs, the Worker composes, and approval re-checks the note against D1.
 */
/**
 * `sent`: the application is already sent. Then only a kept (frozen) note is shown; there is
 * nothing to write or approve, because the Worker refuses approval once sent.
 */
export function CoverNote({ jobId, sent = false }: { jobId: string; sent?: boolean }) {
  const templates = useTemplates();
  const draft = useDraft(jobId);
  const client = useQueryClient();
  const [whyCompany, setWhyCompany] = useState('');
  const [closing, setClosing] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (templates.isError) {
    return (
      <section className="cover" aria-label="Cover note">
        <p className="err" role="alert">
          {refusalLine(templates.error)}
        </p>
      </section>
    );
  }
  if (templates.data === undefined) return null;
  // Sending without a note keeps working: with no default template, the card says so and nothing else.
  if (!templates.data.templates.some((t) => t.family === 'default')) {
    return (
      <section className="cover" aria-label="Cover note">
        <p className="read">{TEMPLATE_LINE}</p>
      </section>
    );
  }

  const latest: Draft | null = draft.data ?? null;
  // Once sent, an unapproved or approved draft was never what went out: only a frozen note counts.
  const d: Draft | null = sent && latest?.status !== 'frozen' ? null : latest;
  const frozen = d?.status === 'frozen';

  if (sent && !d) {
    return draft.isPending ? null : (
      <section className="cover" aria-label="Cover note">
        <p className="read">No note was kept for this application.</p>
      </section>
    );
  }

  async function write() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const fresh = await api.composeDraft(jobId, { whyCompany, closing });
      client.setQueryData<Draft | null>(['draft', jobId], fresh);
      setMessage('Note written');
    } catch (e) {
      setError(refusalLine(e));
      void client.invalidateQueries({ queryKey: ['draft', jobId] });
      if (needsTemplate(e)) void client.invalidateQueries({ queryKey: ['templates'] });
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const fresh = await api.approveDraft(jobId);
      client.setQueryData<Draft | null>(['draft', jobId], fresh);
      setMessage('Approved');
    } catch (e) {
      setError(refusalLine(e));
      void client.invalidateQueries({ queryKey: ['draft', jobId] });
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setError(null);
      setMessage('Copied');
    } catch {
      setMessage(null);
      setError('Copy failed. Select the note above and copy it yourself.');
    }
  }

  return (
    <section className="cover" aria-label="Cover note">
      <p className="cn-status">{d ? STATUS[d.status] : 'No note yet.'}</p>
      {/* Only what just happened is announced; the status and the note stay put. */}
      <p className="copy-msg" role="status" aria-live="polite">
        {message ?? ''}
      </p>
      {draft.isError && (
        <p className="err" role="alert">
          {refusalLine(draft.error)}
        </p>
      )}
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}

      {d && (
        <article className="cn-note">
          <p className="cn-text">{d.text}</p>
          <ul className="cn-list" aria-label="Each line of the note and where it comes from">
            {d.bullets.map((b) => (
              <li key={b.factId}>
                <span className="cn-fact">{b.statement}</span>
                <span className="cn-cite">
                  {b.answers ? `Answers ${req(b.answers)}` : 'From your baseline'}
                </span>
              </li>
            ))}
          </ul>
          <div className="cn-more">
            <h3>Near</h3>
            {d.near.length === 0 ? (
              <p className="cn-cite">None</p>
            ) : (
              <ul>
                {d.near.map((n, i) => (
                  <li key={`${n.skill}-${i}`}>{req(n)}, close but not claimed</li>
                ))}
              </ul>
            )}
            <h3>Gaps</h3>
            {d.gaps.length === 0 ? (
              <p className="cn-cite">None</p>
            ) : (
              <ul>
                {d.gaps.map((g, i) => (
                  <li key={`${g.skill}-${i}`}>
                    {req(g)}, {REASON[g.reason]}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="acts two">
            <button type="button" className="btn" onClick={() => void copy(d.text)}>
              Copy
            </button>
            {d.status === 'draft' && (
              <button type="button" className="btn go" disabled={busy} onClick={() => void approve()}>
                Approve
              </button>
            )}
          </div>
          {d.status !== 'draft' && <ExportButtons jobId={jobId} kind="Cover note" text={d.text} />}
        </article>
      )}

      {!frozen && (
        <div className="form">
          <div className="field">
            <label htmlFor="cn-why">Why this company</label>
            <textarea
              id="cn-why"
              rows={3}
              maxLength={1000}
              value={whyCompany}
              onChange={(e) => setWhyCompany(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="cn-closing">Closing</label>
            <textarea
              id="cn-closing"
              rows={3}
              maxLength={1000}
              value={closing}
              onChange={(e) => setClosing(e.target.value)}
            />
          </div>
          <button type="button" className="btn wide" disabled={busy} onClick={() => void write()}>
            Write the note
          </button>
        </div>
      )}
    </section>
  );
}
