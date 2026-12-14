import type { Cue } from './scene';

/**
 * The world's living cues: a gull, flotsam or the lantern line at the edge of the screen, drifting toward
 * the way where something waits. They are scenery, so they take no touches and assistive tech skips them
 * (the place list says the same in words). With Reduce Motion they stand still.
 */
export function Cues({ cues }: { cues: Cue[] }) {
  return (
    <>
      {cues.map((c) => (
        <span
          key={c.dir}
          className="w-cue"
          data-kind={c.kind}
          data-dir={c.dir}
          data-to={c.to}
          aria-hidden="true"
        >
          {c.kind === 'gull' && (
            <svg viewBox="0 0 40 20" width="40" height="20" aria-hidden="true">
              <path className="w-wing" d="M3 13 Q11 2 20 11 Q29 2 37 13" />
            </svg>
          )}
          {c.kind === 'flotsam' && (
            <svg viewBox="0 0 44 22" width="44" height="22" aria-hidden="true">
              <path d="M3 15 L36 13 L37 17 L4 19 Z" className="w-fill" />
              <path d="M24 12 C24 7 27 5 29 5 C31 5 32 8 31 12 Z" className="w-fill" />
              <path d="M2 21 Q10 19 18 21 T34 21" />
            </svg>
          )}
          {c.kind === 'lantern' && (
            <svg viewBox="0 0 24 56" width="24" height="56" aria-hidden="true">
              <line x1="12" y1="0" x2="12" y2="34" />
              <rect x="7" y="34" width="10" height="14" rx="2" className="w-lamp" />
              <rect x="6" y="32" width="12" height="3" className="w-fill" />
            </svg>
          )}
        </span>
      ))}
    </>
  );
}
