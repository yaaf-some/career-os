import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api, type Cv, type CvUnused, type DraftRequirement, useCv, useCvTemplates } from '@/api/api';
import { ExportButtons } from './ExportButtons';
import { CV_TEMPLATE_LINE, cvRefusalLine, needsTemplate } from './refusals';

const LEVEL = { must: 'must have', nice: 'nice to have' } as const;
const GAP = {
  missing: 'missing from your facts',
  unknown: 'no skill the app knows',
  no_citable_fact: 'no fact you can put on a CV',
} as const;
const UNUSED: Record<CvUnused['reason'], string> = {
  not_in_cv: 'its fact is in no section of your CV',
  fact_already_cited: 'its fact is already on the CV',
  over_limit: 'its section is full',
};
const STATUS = { draft: 'Draft', approved: 'Approved', frozen: 'Sent, kept as it was sent' } as const;

const req = (r: DraftRequirement) => `${r.skill}, ${LEVEL[r.level]}`;
/** A section key as the owner reads it: "earlier_roles" is "earlier roles". */
export const sectionName = (key: string) => key.replace(/_/g, ' ');

/**
 * The tailored CV beside the cover note (ADR-027). Every word is the owner's template, a fact
 * copied byte for byte, or a cleaned posting field: it is shown as text, never as markup. There
 * is nothing to type per job; the Worker picks each section's facts, and approval re-checks the
 * CV against D1. `sent`: only a kept (frozen) CV is shown.
 */
export function TailoredCv({ jobId, sent = false }: { jobId: string; sent?: boolean }) {
  const templates = useCvTemplates();
  const cv = useCv(jobId);
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const heading = <h3 className="cv-title">Tailored CV</h3>;

  if (templates.isError) {
    return (
      <section className="cover" aria-label="Tailored CV">
        {heading}
        <p className="err" role="alert">
          {cvRefusalLine(templates.error)}
        </p>
      </section>
    );
  }
  if (templates.data === undefined) return null;
  if (!templates.data.templates.some((t) => t.family === 'default')) {
    return (
      <section className="cover" aria-label="Tailored CV">
        {heading}
        <p className="read">{CV_TEMPLATE_LINE}</p>
      </section>
    );
  }

  const latest: Cv | null = cv.data ?? null;
  const d: Cv | null = sent && latest?.status !== 'frozen' ? null : latest;
  const frozen = d?.status === 'frozen';

  if (sent && !d) {
    return cv.isPending ? null : (
      <section className="cover" aria-label="Tailored CV">
        {heading}
        <p className="read">No CV was kept for this application.</p>
      </section>
    );
  }

  async function run(call: () => Promise<Cv>, done: string) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      client.setQueryData<Cv | null>(['cv', jobId], await call());
      setMessage(done);
    } catch (e) {
      setError(cvRefusalLine(e));
      void client.invalidateQueries({ queryKey: ['cv', jobId] });
      if (needsTemplate(e)) void client.invalidateQueries({ queryKey: ['cv-templates'] });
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
      setError('Copy failed. Select the CV above and copy it yourself.');
    }
  }

  return (
    <section className="cover" aria-label="Tailored CV">
      {heading}
      <p className="cn-status">{d ? STATUS[d.status] : 'No CV yet.'}</p>
      <p className="copy-msg" role="status" aria-live="polite">
        {message ?? ''}
      </p>
      {cv.isError && (
        <p className="err" role="alert">
          {cvRefusalLine(cv.error)}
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
          {d.sections.map((s) => (
            <div key={s.key} className="cv-sec">
              <h4>{sectionName(s.key)}</h4>
              <ul
                className="cn-list"
                aria-label={`Each line in ${sectionName(s.key)} and where it comes from`}
              >
                {s.bullets.map((b) => (
                  <li key={b.factId}>
                    <span className="cn-fact">{b.statement}</span>
                    <span className="cn-cite">
                      {b.answers ? `Answers ${req(b.answers)}` : 'From this section, in your order'}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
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
                    {req(g)}, {GAP[g.reason]}
                  </li>
                ))}
              </ul>
            )}
            {d.unused.length > 0 && (
              <>
                <h3>Covered, not on the CV</h3>
                <ul>
                  {d.unused.map((u, i) => (
                    <li key={`${u.skill}-${i}`}>
                      {req(u)}: {UNUSED[u.reason]}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
          <div className="acts two">
            <button type="button" className="btn" onClick={() => void copy(d.text)}>
              Copy CV
            </button>
            {d.status === 'draft' && (
              <button
                type="button"
                className="btn go"
                disabled={busy}
                onClick={() => void run(() => api.approveCv(jobId), 'Approved')}
              >
                Approve CV
              </button>
            )}
          </div>
          {d.status !== 'draft' && <ExportButtons jobId={jobId} kind="CV" text={d.text} />}
        </article>
      )}

      {!frozen && (
        <button
          type="button"
          className="btn wide"
          disabled={busy}
          onClick={() => void run(() => api.composeCv(jobId), 'CV written')}
        >
          {d ? 'Write the CV again' : 'Write the CV'}
        </button>
      )}
    </section>
  );
}
