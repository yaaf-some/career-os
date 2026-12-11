import { lp, Snow, svgBox, useSvgIds } from './art';
import { type ViewportFit, type Weight, weightNote } from './scene';

/** Where the first weight hangs, and the drop from one to the next. */
const ROW0 = 176;
const STEP = 140;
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
  onWeight: (w: Weight) => void;
}

/** One weight on the floor of its row, the jobs it holds glowing over it on threads. */
function Hang({ w, i }: { w: Weight; i: number }) {
  const top = ROW0 + i * STEP;
  const sx = 72;
  const sy = top + 104;
  const n = Math.min(DOTS, w.jobs.length);
  const r = 9 + n * 0.85;
  const dots = Array.from({ length: n }, (_, k) => {
    const a = (k / n) * Math.PI * 2 + i;
    const rad = 16 + (k % 3) * 11;
    return [sx + Math.cos(a) * rad * 1.5, top + 34 + Math.sin(a) * rad * 0.7];
  });
  return (
    <g>
      <g className="lp" style={lp('w-drift', 4 + i * 0.6, { '--y1': '-5px' }, i * 0.4)}>
        {dots.map(([x, y], k) => (
          <line
            key={`l${k}`}
            x1={x}
            y1={y}
            x2={sx}
            y2={sy - r}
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
      <path
        d={`M${sx - r} ${sy + r * 0.25} Q${sx - r} ${sy - r} ${sx} ${sy - r} Q${sx + r * 1.1} ${sy - r * 0.9} ${sx + r} ${sy + r * 0.3} Q${sx} ${sy + r * 0.8} ${sx - r} ${sy + r * 0.25} Z`}
        className="f-ink s-bio"
        strokeOpacity={0.18}
      />
    </g>
  );
}

/** The Deep: openings under the Shallows, and the few requirements that hold most of them down. */
export function Deep({ fit, weights, total, reading, onWeight }: DeepProps) {
  const { id, url } = useSvgIds();
  const box = svgBox(fit);
  const wLeft = fit.colOx + Math.round(fit.colW * 0.37);
  const wWidth = fit.colW - Math.round(fit.colW * 0.37) - 16;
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

      {weights.map((w, i) => (
        <button
          key={w.skill}
          type="button"
          className="w-weight"
          style={{ left: wLeft, width: wWidth, top: Math.round((ROW0 + i * STEP + 40) * fit.sy) }}
          onClick={() => onWeight(w)}
        >
          {/* The visible words are the button's name; the spaces keep them apart when read aloud. */}
          <span className="w-weight-ask">{w.skill}</span>{' '}
          <span className="w-weight-holds">
            Holds {w.jobs.length} {w.jobs.length === 1 ? 'job' : 'jobs'} under
          </span>{' '}
          <span className="w-weight-note">{weightNote(w)}</span>
        </button>
      ))}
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
