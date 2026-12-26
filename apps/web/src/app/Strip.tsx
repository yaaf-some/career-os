import { useQueryClient } from '@tanstack/react-query';
import { type CSSProperties, type PointerEvent, useRef, useState } from 'react';
import { api, type FitRule, type JobFit, type StripItem, WRITE_KEYS } from '@/api/api';

/** Why a posting was filtered out, in the owner's words. */
export const RULE_WORDS: Record<FitRule, string> = {
  kind: 'its title is not the kind of work you look for',
  clearance: 'it needs a security clearance you do not hold',
  location: 'it is not where you can work from',
  dealbreakers: 'its title is in a field you ruled out',
  level_title: 'its title is more senior than you target',
  pay: 'it pays under your floor',
  // Rules of earlier scoring versions: a result or an undo saved then can still name them.
  level_years: 'it asks for more years than you target',
  degree: 'it makes a degree a hard requirement',
};

const READ: Record<'covered' | 'stretch' | 'close' | 'missing', string> = {
  covered: 'Covered by your facts.',
  stretch: 'A stretch: only lab or unfinished work backs it.',
  close: 'Close: your facts show something like it, not this itself.',
  missing: 'Missing: nothing in your facts backs this yet.',
};

/** The scored items (a label the app cannot match to a skill is left out) and how many are covered. */
const durationUnchecked = (s: StripItem) => s.coverage === 'covered' && s.years != null;

export function stripCounts(strip: readonly StripItem[]) {
  const scored = strip.filter((s) => s.coverage !== 'unknown');
  return {
    scored,
    covered: scored.filter((s) => s.coverage === 'covered' && !durationUnchecked(s)).length,
    yearsUnchecked: scored.filter(durationUnchecked).length,
    unknown: strip.length - scored.length,
  };
}

/**
 * iOS Safari has no vibration API, but toggling a native switch gives a light haptic
 * tap. A hidden switch, clicked through its label, borrows that. Elsewhere it does nothing.
 */
function useHaptic() {
  const label = useRef<HTMLLabelElement>(null);
  const tap = () => {
    try {
      label.current?.click();
    } catch {
      /* not supported */
    }
  };
  const el = (
    <label ref={label} hidden aria-hidden="true">
      {/* `switch` is a WebKit attribute; React passes it through as an unknown attribute. */}
      <input type="checkbox" tabIndex={-1} {...{ switch: '' }} />
    </label>
  );
  return { tap, el };
}

/**
 * One bar per requirement: tall and solid when covered, half height when a stretch,
 * hollow when missing. Run a finger along it to read each bar, or tap one; the bars
 * are buttons, so a keyboard or VoiceOver reaches each.
 */
export function Strip({ items }: { items: StripItem[] }) {
  const [cur, setCur] = useState<number | null>(null);
  const [scrub, setScrub] = useState(false);
  const group = useRef<HTMLDivElement>(null);
  const last = useRef<number | null>(null);
  const haptic = useHaptic();

  const pick = (n: number) => {
    if (n === last.current) return;
    last.current = n;
    setCur(n);
    haptic.tap();
  };
  const at = (x: number) => {
    const r = group.current!.getBoundingClientRect();
    return Math.min(Math.max(Math.floor((x - r.left) / (r.width / items.length)), 0), items.length - 1);
  };
  const down = (e: PointerEvent<HTMLDivElement>) => {
    setScrub(true);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* the pointer is gone */
    }
    last.current = null;
    pick(at(e.clientX));
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (scrub) pick(at(e.clientX));
  };
  const lift = () => setScrub(false);

  const item = cur === null ? null : items[cur];
  const count = (c: StripItem['coverage']) => items.filter((s) => s.coverage === c).length;
  const { covered, yearsUnchecked } = stripCounts(items);
  const summary = [
    `${covered} covered`,
    yearsUnchecked > 0 ? `${yearsUnchecked} with skill evidence, years unchecked` : null,
    count('stretch') > 0 ? `${count('stretch')} ${count('stretch') === 1 ? 'stretch' : 'stretches'}` : null,
    count('close') > 0 ? `${count('close')} close` : null,
    count('missing') > 0 ? `${count('missing')} missing` : null,
  ]
    .filter(Boolean)
    .join(', ');
  return (
    <>
      {/* Above the bars, like a chart's scrub readout: the finger never covers what it explains. */}
      <p className="readout" aria-live="polite">
        {item ? (
          <>
            <b>{item.skill}</b>
            {item.level === 'nice' ? ' (nice to have)' : ''}.{' '}
            {durationUnchecked(item)
              ? 'Skill evidence is present; requested duration not checked.'
              : READ[item.coverage as keyof typeof READ]}
            {item.years != null && !durationUnchecked(item) ? ' Requested duration not checked.' : ''}
            {/* The posting's own words: external data, rendered as text only (docs/trust.md). */}
            <span className="quote">“{item.quote}”</span>
          </>
        ) : (
          <>
            <b>{summary}.</b> Run a finger along the bars, or tap one, to read what each stands for.
          </>
        )}
      </p>
      <div
        ref={group}
        className={`strip${scrub ? ' scrub' : ''}`}
        role="group"
        aria-label="Requirements. Tap one to read it."
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={lift}
        onPointerCancel={lift}
        onLostPointerCapture={lift}
      >
        {items.map((s, i) => (
          <button
            key={i}
            type="button"
            data-s={durationUnchecked(s) ? 'stretch' : s.coverage}
            aria-pressed={cur === i}
            aria-label={`${s.skill}: ${durationUnchecked(s) ? 'skill evidence, years unchecked' : s.coverage}`}
            style={{ '--n': i } as CSSProperties}
            // A pointer tap is handled by the scrub; this is the keyboard and VoiceOver path.
            onClick={(e) => e.detail === 0 && pick(i)}
          >
            <span className="b" />
          </button>
        ))}
      </div>
      {haptic.el}
    </>
  );
}

/**
 * "The filter was wrong", and its undo. The job is scored again at once, so the fit and
 * every list that ranks by it are refetched. Without a job id (a read-only view) it is not shown.
 */
function useOverrule(jobId: string | undefined) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (call: (id: string) => Promise<unknown>) => {
    if (!jobId || busy) return;
    setBusy(true);
    setError(null);
    try {
      await call(jobId);
      await Promise.all(
        [['fit', jobId], ...WRITE_KEYS].map((queryKey) =>
          client.invalidateQueries({ queryKey: [...queryKey] }),
        ),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, unfilter: () => run(api.unfilter), refilter: () => run(api.refilter) };
}

/** The fit block on the decide card: why it was filtered, or how much is covered and the strip. */
export function FitBlock({ fit, jobId, fold }: { fit: JobFit; jobId?: string; fold?: boolean }) {
  const overrule = useOverrule(jobId);
  if (!fit.profileLoaded) return null;
  const err = overrule.error && (
    <p className="err" role="alert">
      Could not save that: {overrule.error}
    </p>
  );
  if (fit.fit?.verdict === 'drop' && fit.fit.primaryRule) {
    // Keep the historical result for audit, but do not act on a verdict that no longer
    // matches the current extraction, profile, or override.
    if (fit.brief?.findings?.scoreState === 'stale') {
      return (
        <div className="fit">
          <p className="read" role="status">
            Previous filter result — fit needs another look.
          </p>
          {err}
        </div>
      );
    }
    return (
      <div className="fit">
        <p className="verdict drop">
          <b>Filtered out</b>
          <span>{RULE_WORDS[fit.fit.primaryRule]}.</span>
        </p>
        {jobId && (
          <button
            type="button"
            className="link overrule"
            onClick={overrule.unfilter}
            disabled={overrule.busy}
          >
            The filter was wrong
          </button>
        )}
        {err}
      </div>
    );
  }
  const overruled = fit.overriddenRule ? (
    <p className="read overruled">
      You let this one through, though {RULE_WORDS[fit.overriddenRule]}.{' '}
      {jobId && (
        <button type="button" className="link" onClick={overrule.refilter} disabled={overrule.busy}>
          Filter it again
        </button>
      )}
    </p>
  ) : null;
  const { scored, covered, unknown, yearsUnchecked } = stripCounts(fit.strip);
  if (scored.length === 0) {
    return (
      <>
        {overruled}
        {err}
        <p className="read">
          {fit.strip.length === 0
            ? 'Its requirements are not read yet.'
            : 'None of its requirements name a skill the app knows yet.'}
        </p>
      </>
    );
  }
  return (
    <div className="fit">
      {overruled}
      {err}
      <p className="verdict">
        <b>
          {covered} of {scored.length}
        </b>
        <span>
          covered by your facts
          {yearsUnchecked > 0 ? `; ${yearsUnchecked} with skill evidence, years unchecked` : ''}
          {unknown > 0 ? `, and ${unknown} more the app cannot match to a skill` : ''}
        </span>
      </p>
      {fold ? (
        <details className="more">
          <summary>Each ask, one by one</summary>
          <Strip items={scored} />
        </details>
      ) : (
        <Strip items={scored} />
      )}
    </div>
  );
}
