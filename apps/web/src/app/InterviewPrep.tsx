import { useState } from 'react';
import { type Prep, type PrepItem, usePrep } from '@/api/api';
import { refusalLine } from './refusals';

const LEVEL = { must: 'must have', nice: 'nice to have' } as const;
const WHY = {
  missing: 'nothing in your facts yet',
  unknown: 'a skill the app does not know, so read the posting line',
  unverified: 'your facts for it are not verified yet',
} as const;

/** The prep as plain text, for the clipboard: the owner's statements and the posting's words, nothing added. */
export function prepText(prep: Prep): string {
  const lines: string[] = [`${prep.title}, ${prep.company}`];
  const group = (heading: string, items: PrepItem[], detail: (i: PrepItem) => string[]) => {
    if (items.length === 0) return;
    lines.push('', heading);
    for (const i of items) lines.push(`${i.skill} (${LEVEL[i.level]}): "${i.quote}"`, ...detail(i));
  };
  const facts = (i: PrepItem) => i.facts.map((f) => `- ${f.statement}`);
  group(
    'Talk about',
    prep.items.filter((i) => i.state === 'talk'),
    facts,
  );
  group(
    'Close, frame with care',
    prep.items.filter((i) => i.state === 'near'),
    facts,
  );
  group(
    'Prepare',
    prep.items.filter((i) => i.state === 'prepare'),
    (i) => (i.why ? [`- ${WHY[i.why]}`] : []),
  );
  return lines.join('\n');
}

function Group({ title, note, items }: { title: string; note: string; items: PrepItem[] }) {
  if (items.length === 0) return null;
  return (
    <section className="ip-group" aria-label={title}>
      <h3>{title}</h3>
      <p className="cn-cite">{note}</p>
      <ul className="ip-list">
        {items.map((i, n) => (
          <li key={`${i.skill}-${n}`}>
            <span className="ip-skill">
              {i.skill}, {LEVEL[i.level]}
            </span>
            <span className="cn-cite">{`The posting says: ${i.quote}`}</span>
            {i.facts.length > 0 && (
              <ul className="ip-facts" aria-label={`Your facts for ${i.skill}`}>
                {i.facts.map((f) => (
                  <li key={f.factId} className="cn-fact">
                    {f.statement}
                  </li>
                ))}
              </ul>
            )}
            {i.why && <span className="cn-cite">{WHY[i.why]}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Interview prep for a job with an interview coming (ADR-028): each requirement with the
 * verified facts the owner can talk about, and what is left to prepare. Every line is the
 * owner's own fact statement or the posting's own words, shown as text. Nothing is written.
 */
export function InterviewPrep({ jobId }: { jobId: string }) {
  const prep = usePrep(jobId);
  const [message, setMessage] = useState<string | null>(null);

  if (prep.isError) {
    return (
      <section className="cover" aria-label="Interview prep">
        <h3>Interview prep</h3>
        <p className="err" role="alert">
          {refusalLine(prep.error)}
        </p>
      </section>
    );
  }
  if (prep.data === undefined) return null;
  const d = prep.data;

  async function copy() {
    try {
      await navigator.clipboard.writeText(prepText(d));
      setMessage('Copied');
    } catch {
      setMessage('Copy failed. Select the lines above and copy them yourself.');
    }
  }

  return (
    <section className="cover" aria-label="Interview prep">
      <h3>Interview prep</h3>
      {d.items.length === 0 ? (
        <p className="read">
          No requirements were read from this posting, so there is nothing to prepare from. Read the posting
          itself.
        </p>
      ) : (
        <>
          <p className="read">
            {d.counts.talk} to talk about, {d.counts.near} close, {d.counts.prepare} to prepare.
          </p>
          <article className="cn-note">
            <Group
              title="Talk about"
              note="Your verified facts, in your words."
              items={d.items.filter((i) => i.state === 'talk')}
            />
            <Group
              title="Close"
              note="Nearly covered. Say what is true and no more."
              items={d.items.filter((i) => i.state === 'near')}
            />
            <Group
              title="Prepare"
              note="Nothing to say yet. Work on these before the interview."
              items={d.items.filter((i) => i.state === 'prepare')}
            />
            <div className="acts two">
              <button type="button" className="btn" onClick={() => void copy()}>
                Copy prep
              </button>
            </div>
          </article>
          <p className="copy-msg" role="status" aria-live="polite">
            {message ?? ''}
          </p>
        </>
      )}
    </section>
  );
}
