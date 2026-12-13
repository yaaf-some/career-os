import { useMutation, useQueryClient } from '@tanstack/react-query';
import { type Ref, useEffect, useId, useRef, useState } from 'react';
import { api, type Fact, useFacts } from '@/api/api';
import { countLine, groupFacts, NO_TAG_NOTE } from './facts';

const messageOf = (err: unknown, fallback: string) =>
  err instanceof Error && err.message ? err.message : fallback;

/** The You sheet's "Your facts" section: the count line and the way into the facts page. */
export function FactsSection({
  onOpen,
  buttonRef,
}: {
  onOpen: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  const facts = useFacts();
  return (
    <section className="sec yf" aria-labelledby="yf-title">
      <h3 id="yf-title">Your facts</h3>
      <p className="yf-note">The facts every match score is built from. Retire one that is wrong.</p>
      {facts.isPending && (
        <p className="yf-note" role="status">
          Loading your facts.
        </p>
      )}
      {facts.isError && (
        <>
          <p className="err" role="alert">
            Could not load your facts: {messageOf(facts.error, 'try again later')}.
          </p>
          <button type="button" className="btn sm" onClick={() => void facts.refetch()}>
            Try again
          </button>
        </>
      )}
      {facts.isSuccess && (
        <>
          <p className="yf-count">{countLine(facts.data)}</p>
          <button type="button" className="btn wide" ref={buttonRef} onClick={onOpen}>
            See your facts
          </button>
        </>
      )}
    </section>
  );
}

/** The facts page, an inner page of the You sheet: the facts by kind, each with its tags and a Retire. */
export function FactsPage({ onBack }: { onBack: () => void }) {
  const facts = useFacts();
  const backButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    backButton.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div className="yf-page">
      <button type="button" className="btn sm" ref={backButton} onClick={onBack}>
        Back
      </button>
      {facts.isPending && (
        <p className="yf-note" role="status">
          Loading your facts.
        </p>
      )}
      {facts.isError && (
        <>
          <p className="err" role="alert">
            Could not load your facts: {messageOf(facts.error, 'try again later')}.
          </p>
          <button type="button" className="btn sm" onClick={() => void facts.refetch()}>
            Try again
          </button>
        </>
      )}
      {facts.isSuccess && (
        <>
          <p className="yf-count">{countLine(facts.data)}</p>
          {groupFacts(facts.data.facts).map((g) => (
            <section key={g.kind} className="yf-group" aria-labelledby={`yf-${g.kind}`}>
              <h4 id={`yf-${g.kind}`} className="yf-sub">
                {g.heading}
              </h4>
              <ul className="yf-list">
                {g.facts.map((f) => (
                  <FactRow key={f.id} fact={f} />
                ))}
              </ul>
            </section>
          ))}
        </>
      )}
    </div>
  );
}

/** One fact: its statement, its tags as small text (or the no-tag note), and Retire, which asks for a reason. */
function FactRow({ fact }: { fact: Fact }) {
  const client = useQueryClient();
  const reasonId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [retiring, setRetiring] = useState(false);
  const [reason, setReason] = useState('');
  const retire = useMutation({
    mutationFn: () => api.retireFact(fact.id, reason.trim()),
    onSuccess: () => {
      setRetiring(false);
      setReason('');
      void client.invalidateQueries({ queryKey: ['facts'] });
    },
  });

  useEffect(() => {
    if (retiring) inputRef.current?.focus();
  }, [retiring]);

  const cancel = () => {
    setRetiring(false);
    setReason('');
    retire.reset();
  };

  return (
    <li className="yf-fact">
      <p className="yf-statement">{fact.statement}</p>
      {fact.tags.length > 0 ? (
        <p className="yf-tags">{fact.tags.join(' · ')}</p>
      ) : (
        <p className="yf-note">{NO_TAG_NOTE}</p>
      )}
      {!retiring && (
        <button
          type="button"
          className="btn sm"
          aria-label={`Retire: ${fact.statement}`}
          onClick={() => setRetiring(true)}
        >
          Retire
        </button>
      )}
      {retiring && (
        <form
          className="yf-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (reason.trim() && !retire.isPending) retire.mutate();
          }}
        >
          <label htmlFor={reasonId}>Why retire it? Up to 200 characters.</label>
          <input
            id={reasonId}
            ref={inputRef}
            type="text"
            maxLength={200}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="yf-actions">
            <button type="submit" className="btn go sm" disabled={!reason.trim() || retire.isPending}>
              {retire.isPending ? 'Retiring…' : 'Retire fact'}
            </button>
            <button type="button" className="btn sm" onClick={cancel} disabled={retire.isPending}>
              Cancel
            </button>
          </div>
          {retire.isError && (
            <p className="err" role="alert">
              Could not retire it: {messageOf(retire.error, 'try again later')}.
            </p>
          )}
        </form>
      )}
    </li>
  );
}
