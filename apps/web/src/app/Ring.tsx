import type { CSSProperties } from 'react';

/** Above this many, the ring draws one continuous arc instead of a segment per thing. */
export const MAX_SEGMENTS = 12;
const R = 100;
const C = 2 * Math.PI * R;
const GAP = 8;

export interface RingProps {
  /** Cleared today, on this device. */
  done: number;
  /** In the round that Start opens. */
  left: number;
}

/** The arcs to draw: one per thing up to MAX_SEGMENTS, else a filled arc over an empty track. */
export function ringArcs(done: number, left: number): { length: number; offset: number; filled: boolean }[] {
  const total = done + left;
  if (total <= 0) return [];
  if (total > MAX_SEGMENTS) {
    const filled = (done / total) * C;
    return [
      { length: C, offset: 0, filled: false },
      ...(filled > 0 ? [{ length: filled, offset: 0, filled: true }] : []),
    ];
  }
  const step = C / total;
  const gap = total === 1 ? 0 : GAP;
  return Array.from({ length: total }, (_, i) => ({
    length: step - gap,
    offset: -i * step,
    filled: i < done,
  }));
}

/**
 * Today's ring: one segment for each thing in today's round, filling with the accent as the owner
 * clears them. The one bold object on Today (the award-winner study: concentrate, don't spread).
 */
export function Ring({ done, left }: RingProps) {
  const arcs = ringArcs(done, left);
  if (arcs.length === 0) return null;
  const allDone = left === 0;
  return (
    <figure className="ring" data-all-done={allDone || undefined}>
      <svg viewBox="0 0 250 250" role="img" aria-label={`${done} of ${done + left} done today`}>
        <g transform="rotate(-90 125 125)">
          {arcs.map((a, i) => (
            <circle
              key={i}
              cx="125"
              cy="125"
              r={R}
              className={a.filled ? 'on' : 'off'}
              strokeDasharray={`${a.length} ${C}`}
              strokeDashoffset={a.offset}
              style={{ '--n': i } as CSSProperties}
            />
          ))}
        </g>
      </svg>
      <figcaption aria-hidden="true">
        <span className="ring-n">{allDone ? done : left}</span>
        <span className="ring-l">
          {allDone ? 'done today' : done > 0 ? `left, ${done} done` : 'in this round'}
        </span>
      </figcaption>
    </figure>
  );
}
