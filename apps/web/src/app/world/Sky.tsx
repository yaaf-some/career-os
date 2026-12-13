import type { CSSProperties } from 'react';
import { Cloud, Defs, FogBand, Gulls, lp, Stars, svgBox, useSvgIds } from './art';
import { type Tide, type ViewportFit, W } from './scene';

/** The almanac's bars: their full height, and the gap from one week to the next. */
const BH = 96;
const STEP = 39;

/** The tide almanac: one bar a week, this week in amber, and the dashed line of a usual week. */
function Almanac({ fit, tide }: { fit: ViewportFit; tide: Tide }) {
  const max = Math.max(...tide.weeks, tide.usual ?? 0, 1) * 1.15;
  const now = tide.weeks[tide.weeks.length - 1];
  const usualY = tide.usual === null ? null : BH - (tide.usual / max) * BH;
  return (
    <div
      className="w-tide"
      style={
        {
          left: fit.colOx + 16,
          width: fit.colW - 32,
          '--tide-top': `${Math.round(138 * fit.sy)}px`,
        } as CSSProperties
      }
    >
      <span className="w-tide-kicker">Tide almanac · new postings</span>
      <svg
        viewBox={`0 0 318 ${BH + 30}`}
        role="img"
        aria-label={`New postings each week for ${tide.weeks.length} weeks: ${tide.weeks.join(', ')}. This week, ${now}.`}
      >
        {tide.weeks.map((v, i) => {
          const h = Math.max(2, (v / max) * BH);
          return (
            <rect
              key={i}
              x={6 + i * STEP}
              y={BH - h}
              width={24}
              height={h}
              rx={3}
              className={i === tide.weeks.length - 1 ? 'w-tide-bar now' : 'w-tide-bar'}
            />
          );
        })}
        {usualY !== null && (
          <>
            <line x1={0} y1={usualY} x2={318} y2={usualY} className="w-tide-usual" />
            <text x={318} y={Math.max(11, usualY - 5)} textAnchor="end" className="w-tide-label">
              usual week
            </text>
          </>
        )}
        <text x={6} y={BH + 18} className="w-tide-label">
          {tide.weeks.length} weeks ago
        </text>
        <text x={318} y={BH + 18} textAnchor="end" className="w-tide-label now">
          This week, {now}
        </text>
      </svg>
      <span className="w-tide-note">
        {tide.partial ? 'Counted from the jobs loaded here, so the real counts may be higher. ' : ''}The
        weather never moves your line.
      </span>
    </div>
  );
}

/** The Sky: the market's weather over your sea, and the mist of postings not read yet. */
export function Sky({ fit, tide }: { fit: ViewportFit; tide: Tide }) {
  const { id, url } = useSvgIds();
  const box = svgBox(fit);
  const bottomY = box.y0 + box.fullH;
  return (
    <>
      <svg viewBox={box.viewBox} className="w-art" aria-hidden="true">
        <Defs id={id} />
        <defs>
          <linearGradient id={`${id}-skyseam`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="c-skylow" stopOpacity="0" />
            <stop offset="1" className="c-sky" stopOpacity="0.92" />
          </linearGradient>
        </defs>
        <rect x={box.x0} y={box.y0} width={box.fullW} height={box.fullH} fill={url('sky')} />

        <g data-par="0.3" data-px={2 * W}>
          <Stars
            pts={[
              [30, 120],
              [74, 410],
              [120, 470],
              [160, 392],
              [214, 440],
              [262, 404],
              [330, 456],
              [356, 380],
              [44, 520],
              [290, 520],
              [196, 500],
              [100, 552],
            ]}
          />
          <g className="n-only">
            <circle cx={300} cy={448} r={70} fill={url('pale')} opacity={0.2} />
            <circle cx={300} cy={448} r={14} className="f-moon" />
          </g>
          <g className="d-only">
            <circle
              cx={300}
              cy={440}
              r={110}
              fill={url('glow')}
              style={{ opacity: 'calc(var(--w-glow) + 0.1)' }}
            />
            <circle cx={300} cy={440} r={26} className="f-sun" opacity={0.92} />
          </g>
          <Cloud x={70} y={402} s={1.2} drift={20} dur={46} op={0.85} />
          <Cloud x={250} y={520} s={0.9} drift={26} dur={52} op={0.75} />
          <Cloud x={160} y={460} s={0.6} drift={-18} dur={40} op={0.6} />
          <Gulls x={120} y={540} />
        </g>

        {/* The mist over the horizon: postings not read yet, drifting by as blank pages. */}
        <FogBand id={id} y={640} rx={280} op={0.5} drift={20} dur={36} ry={24} />
        {tide.mist > 0 &&
          [0, 1, 2, 3, 4, 5]
            .slice(0, Math.min(6, tide.mist))
            .map((k) => (
              <rect
                key={k}
                x={-60}
                y={664 + (k % 3) * 34}
                width={44 + (k % 2) * 14}
                height={18}
                rx={4}
                className="f-paper lp"
                style={lp('w-mist', 34 + k * 5, {}, k * 5.5, true)}
              />
            ))}
        <FogBand id={id} y={700} rx={300} op={0.6} drift={-24} dur={42} ry={26} />
        <FogBand id={id} y={760} rx={300} op={0.7} drift={18} dur={30} ry={22} />

        {/* Soft lower sky-haze melting smoothly into the Surface sky, plus your boat's masthead pennant. */}
        <rect x={box.x0} y={764} width={box.fullW} height={bottomY - 764} fill={url('skyseam')} />
        <line x1={62} y1={bottomY} x2={62} y2={746} className="s-ink" strokeWidth={3} />
        <path
          d="M63 748 L90 754 L63 760 Z"
          className="f-lamp lp"
          style={{ ...lp('w-flag', 2.6), transformOrigin: '63px 754px' }}
        />
        <circle cx={62} cy={742} r={16} fill={url('glow')} className="lit-only" opacity={0.7} />
      </svg>

      <Almanac fit={fit} tide={tide} />
      <div className="w-mist" style={{ top: Math.round(584 * fit.sy) }}>
        <p className="w-mist-count">{tide.mist === 0 ? 'Clear skies' : `${tide.mist} in the mist`}</p>
        <p className="w-mist-line">
          {tide.mist === 0
            ? 'Every posting has been read.'
            : 'Not read yet. Each one settles at its own depth once it is read.'}
        </p>
      </div>
    </>
  );
}
