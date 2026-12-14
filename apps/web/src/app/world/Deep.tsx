import { type CSSProperties, useState } from 'react';
import type { Job } from '@/api/api';
import { lp, Snow, svgBox, useSvgIds } from './art';
import { svgToPxX, svgToPxY, type ViewportFit, type Weight, weightNote } from './scene';

/** Where the first weight hangs, and the drop from one to the next. */
const ROW0 = 176;
const STEP = 140;
/** The weight hangs from this x, and its ring sits this far below the row's top. */
const SX = 72;
const RING = 62;
/** Glowing jobs drawn round a weight, at most. */
const DOTS = 14;
/** Something large passes far off. */
const BIG =
  'M0 0 C40 -26 120 -30 190 -6 C210 0 220 6 236 -8 L232 10 L240 26 C222 14 212 16 190 22 C120 40 40 30 0 0 Z';

interface DeepProps {
  fit: ViewportFit;
  weights: Weight[];
  total: number;
  reading: boolean;
  /** A touch on a lifted tag shows that job as the wet note. */
  onJob: (job: Job) => void;
}

const place = (j: Job) => [j.company, j.location].filter(Boolean).join(' · ');

/** The weight's width in pixels grows with the jobs it holds, so the heaviest looks it. */
export const weightWidth = (jobs: number) => Math.round(92 + Math.min(jobs, 12) * 5);

/** The jobs a weight holds glowing over it on threads, tied to its ring. */
function Hang({ w, i }: { w: Weight; i: number }) {
  const top = ROW0 + i * STEP;
  const n = Math.min(DOTS, w.jobs.length);
  const dots = Array.from({ length: n }, (_, k) => {
    const a = (k / n) * Math.PI * 2 + i;
    const rad = 16 + (k % 3) * 11;
    return [SX + Math.cos(a) * rad * 1.5, top + 34 + Math.sin(a) * rad * 0.7];
  });
  return (
    <g>
      <g className="lp" style={lp('w-drift', 4 + i * 0.6, { '--y1': '-5px' }, i * 0.4)}>
        {dots.map(([x, y], k) => (
          <line
            key={`l${k}`}
            x1={x}
            y1={y}
            x2={SX}
            y2={top + RING}
            className="s-bio"
            strokeOpacity={0.14}
            strokeWidth={0.7}
          />
        ))}
        {dots.map(([x, y], k) => (
          <g key={`d${k}`}>
            <circle cx={x} cy={y} r={6} className="f-bio" opacity={0.12} />
            <circle
              cx={x}
              cy={y}
              r={1.8}
              className="f-bio lp"
              style={lp('w-fade', 2 + (k % 4) * 0.5, { '--o0': 0.45, '--o1': 1 }, k * 0.15)}
            />
          </g>
        ))}
      </g>
    </g>
  );
}

/** The Deep: openings under the Shallows, and the few requirements that hold most of them down. */
export function Deep({ fit, weights, total, reading, onJob }: DeepProps) {
  const { id, url } = useSvgIds();
  const box = svgBox(fit);
  // The weight whose jobs are lifted onto the water as tags, if any.
  const [lifted, setLifted] = useState<string | null>(null);
  return (
    <>
      <svg viewBox={box.viewBox} className="w-art" aria-hidden="true">
        <defs>
          <linearGradient id={`${id}-dp`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="c-deep" />
            <stop offset="1" className="c-abyss" />
          </linearGradient>
        </defs>
        <rect x={box.x0} y={box.y0} width={box.fullW} height={box.fullH} fill={url('dp')} />
        <Snow n={30} top={40} span={780} seed={7} bleedX={fit.bleedX} />
        <g transform="translate(0 760)">
          <path
            d={BIG}
            className="f-ink lp"
            opacity={0.5}
            style={lp(
              'w-drift',
              90,
              { '--x0': `${box.x0 - 240}px`, '--x1': `${box.x0 + box.fullW + 120}px` },
              4,
              true,
            )}
          />
        </g>
        {Array.from({ length: 14 }, (_, k) => (
          <circle
            key={k}
            cx={((k * 97) % 360) + 14}
            cy={((k * 151) % 700) + 110}
            r={1.4}
            className="f-bio lp"
            style={lp('w-fade', 5 + (k % 4) * 1.7, { '--o0': 0, '--o1': 0.95 }, k * 0.9)}
          />
        ))}
        {weights.map((w, i) => (
          <Hang key={w.skill} w={w} i={i} />
        ))}
      </svg>

      {weights.map((w, i) => {
        const wide = weightWidth(w.jobs.length);
        const open = lifted === w.skill;
        const row = ROW0 + i * STEP;
        const top = Math.round(svgToPxY(fit, row + RING));
        const left = Math.round(svgToPxX(fit, SX) - wide / 2);
        const sideLeft = left + wide + 14;
        const sideWidth = fit.colOx + fit.colW - 16 - sideLeft;
        const holds = `Holds ${w.jobs.length} ${w.jobs.length === 1 ? 'job' : 'jobs'} under`;
        return (
          <div key={w.skill} className="w-deep-row" data-dim={lifted !== null && !open ? '' : undefined}>
            <button
              type="button"
              className="w-weight"
              style={
                { left, top, width: wide, height: Math.max(46, Math.round(wide * 0.68)) } as CSSProperties
              }
              aria-expanded={open}
              onClick={() => setLifted(open ? null : w.skill)}
            >
              <span className="w-weight-ring" aria-hidden="true" />
              <span className="w-weight-body">
                {/* The requirement is inked on the weight; the spaces keep the words apart when read aloud. */}
                <span className="w-weight-ink">{w.skill}</span>{' '}
                <span className="vh">
                  {holds}. {weightNote(w)}
                </span>
              </span>
            </button>
            {!open && (
              <p
                className="w-weight-cap"
                style={{ left: sideLeft, top, width: sideWidth }}
                aria-hidden="true"
              >
                <span className="w-weight-holds">{holds}</span>
                <span className="w-weight-note">{weightNote(w)}</span>
              </p>
            )}
            {open && (
              <ul className="w-lift" style={{ left: sideLeft, top: top - 6, width: sideWidth }}>
                {w.jobs.map((j, k) => (
                  <li key={j.id} style={{ '--order': k } as CSSProperties}>
                    <button type="button" className="w-float-card w-lift-tag" onClick={() => onJob(j)}>
                      <span className="w-float-role">{j.title}</span>
                      {/* The tag shows the role only; the company is for the ear. */}
                      {place(j) && <span className="vh"> at {place(j)}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        );
      })}
      {total > 0 && !reading && weights.length === 0 && (
        <p
          className="w-deep-none"
          style={{ left: fit.colOx + 40, width: fit.colW - 80, top: Math.round(360 * fit.sy) }}
        >
          Nothing found holding these down. Their postings did not show a gap your facts miss.
        </p>
      )}
    </>
  );
}
