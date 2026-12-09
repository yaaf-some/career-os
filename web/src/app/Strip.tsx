import { useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import type { FitRule, JobFit, StripItem } from '@/api/api';

/** Why a posting was filtered out, in the owner's words. */
export const RULE_WORDS: Record<FitRule, string> = {
  clearance: 'it needs a security clearance',
  location: 'it is outside your commute',
  dealbreakers: 'its title is in a field you ruled out',
  level_title: 'its title is more senior than you target',
  level_years: 'it asks for more years than you target',
  degree: 'it makes a degree a hard requirement',
  pay: 'it pays under your floor',
};

const READ: Record<'covered' | 'stretch' | 'missing', string> = {
  covered: 'Covered by your facts.',
  stretch: 'A stretch: only lab or in-progress work backs it.',
  missing: 'Missing: nothing in your facts backs this yet.',
};

/** The scored items (a label the app cannot match to a skill is left out) and how many are covered. */
export function stripCounts(strip: readonly StripItem[]) {
  const scored = strip.filter((s) => s.coverage !== 'unknown');
  return { scored, covered: scored.filter((s) => s.coverage === 'covered').length, unknown: strip.length - scored.length };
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
  return (
    <>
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
            data-s={s.coverage}
            aria-pressed={cur === i}
            aria-label={`${s.skill}: ${s.coverage}`}
            style={{ '--n': i } as CSSProperties}
            // A pointer tap is handled by the scrub; this is the keyboard and VoiceOver path.
            onClick={(e) => e.detail === 0 && pick(i)}
          >
            <span className="b" />
          </button>
        ))}
      </div>
      {haptic.el}
      <p className="readout" aria-live="polite">
        {item ? (
          <>
            <b>{item.skill}</b>
            {item.level === 'nice' ? ' (nice to have)' : ''}. {READ[item.coverage as keyof typeof READ]}
            {/* The posting's own words: external data, rendered as text only (docs/trust.md). */}
            <span className="quote">“{item.quote}”</span>
          </>
        ) : (
          'Run a finger along the bars, or tap one, to read what each stands for.'
        )}
      </p>
    </>
  );
}

/** The fit block on the decide card: why it was filtered, or how much is covered and the strip. */
export function FitBlock({ fit }: { fit: JobFit }) {
  if (!fit.profileLoaded) return null;
  if (fit.fit?.verdict === 'drop' && fit.fit.primaryRule) {
    return (
      <p className="verdict drop">
        <b>Filtered out</b>
        <span>{RULE_WORDS[fit.fit.primaryRule]}.</span>
      </p>
    );
  }
  const { scored, covered, unknown } = stripCounts(fit.strip);
  if (scored.length === 0) {
    return <p className="read">{fit.strip.length === 0 ? 'Its requirements are not read yet.' : 'None of its requirements name a skill the app knows yet.'}</p>;
  }
  return (
    <div className="fit">
      <p className="verdict">
        <b>
          {covered} of {scored.length}
        </b>
        <span>covered by your facts{unknown > 0 ? `, and ${unknown} more the app cannot match to a skill` : ''}</span>
      </p>
      <Strip items={scored} />
    </div>
  );
}
