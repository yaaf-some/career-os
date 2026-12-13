import type { CSSProperties } from 'react';
import type { Job } from '@/api/api';
import { Cat, Defs, FogBand, Glints, Gulls, glow, Lantern, lp, Snow, Stars, useSvgIds, Window } from './art';
import { CARD_W, LINE_X, SLOTS, type Slot, W, WATER } from './world';

export type Fate = 'deck' | 'hold' | 'back';

const FISH = 'M0 0 C8 -7 26 -7 34 0 C26 7 8 7 0 0 Z M33 0 L44 -7 L41 0 L44 7 Z';

interface SurfaceProps {
  floats: Job[];
  below: number;
  hold: number;
  fates: Record<string, Fate>;
  onFloat: (job: Job) => void;
}

const place = (j: Job) => [j.company, j.location].filter(Boolean).join(' · ');

function Float({
  job,
  slot,
  order,
  fate,
  onTap,
}: {
  job: Job;
  slot: Slot;
  order: number;
  fate?: Fate;
  onTap: () => void;
}) {
  return (
    <div
      className="w-float"
      data-side={slot.side}
      data-fate={fate}
      style={{ '--x': `${slot.x}px`, '--y': `${slot.y}px`, width: CARD_W, '--order': order } as CSSProperties}
    >
      {/* The visible words are the name (WCAG 2.5.3); the hidden ones only join them into a sentence. */}
      <button type="button" className="w-float-card" onClick={onTap} disabled={fate !== undefined}>
        <span className="w-eye" aria-hidden="true" />
        <span className="w-float-role">{job.title}</span>
        {place(job) && (
          <span className="w-float-org">
            <span className="vh"> at </span>
            {place(job)}
          </span>
        )}
        <span className="w-float-score">
          <span className="vh">, match </span>
          {job.matchScore}
        </span>
      </button>
    </div>
  );
}

/** The Surface: your line, with the openings over the match line floating on it. */
export function Surface({ floats, below, hold, fates, onFloat }: SurfaceProps) {
  const { id, url } = useSvgIds();
  // A float on its way to the hold or back to the sea keeps its slot until the jobs come back without it.
  const live = floats;
  return (
    <>
      <svg viewBox={`0 0 ${W} 844`} className="w-art" aria-hidden="true">
        <Defs id={id} />
        <rect width={W} height={WATER} fill={url('sky')} />

        <g data-par="0.45" data-px={2 * W}>
          <Stars
            pts={[
              [40, 96],
              [92, 150],
              [150, 118],
              [212, 84],
              [248, 182],
              [356, 210],
              [120, 236],
            ]}
          />
          <circle cx={300} cy={150} r={13} className="f-moon n-only" />
          <g className="d-only">
            <circle cx={300} cy={160} r={96} fill={url('pale')} />
            <circle cx={300} cy={160} r={24} className="f-sun" />
          </g>
          <Gulls x={220} y={214} />
          <path d="M-200 386 L-200 376 L0 371 Q28 361 58 369 Q84 356 114 370 L146 386 Z" className="f-far" />
          <path d="M236 386 Q266 368 298 363 Q330 361 354 372 L560 376 L560 386 Z" className="f-far" />
          <circle
            cx={44}
            cy={364}
            r={2}
            className="f-lamp n-only lp"
            style={lp('w-fade', 1.8, { '--o0': 0.2, '--o1': 1 })}
          />
        </g>

        <FogBand id={id} y={262} rx={260} op={0.38} drift={26} dur={38} />
        <FogBand id={id} y={362} rx={230} op={0.55} drift={18} dur={30} />

        <rect x={0} y={WATER} width={W} height={844 - WATER} fill={url('water')} />
        <g className="f-skylow" opacity={0.12}>
          <path d="M262 390 L312 390 L236 720 L166 720 Z" />
          <path d="M318 390 L338 390 L292 690 L262 690 Z" />
        </g>
        <Glints
          rows={[
            [24, 396, 26],
            [120, 402, 18],
            [250, 395, 30],
            [330, 404, 20],
            [60, 414, 14],
            [300, 418, 16],
          ]}
        />
        <rect
          x={66}
          y={392}
          width={8}
          height={70}
          className="f-lamp lit-only"
          style={glow(0.4)}
          filter={url('blur2')}
        />
        <Snow n={20} top={410} span={380} seed={2} />

        {live.map((j, i) => {
          const s = SLOTS[i];
          const y = s.y + 9;
          const ex = s.side === 'L' ? s.x + CARD_W - 13 : s.x + 13;
          return (
            <g key={j.id} className="w-branch">
              <path
                d={`M${LINE_X} ${y - 12} Q${(LINE_X + ex) / 2} ${y - 6} ${ex} ${y}`}
                className="s-line"
                strokeWidth={1}
                fill="none"
                opacity={0.7}
              />
              <circle cx={LINE_X} cy={y - 12} r={1.6} className="f-line" />
            </g>
          );
        })}
        <line x1={LINE_X} y1={WATER} x2={LINE_X} y2={844} className="s-line" strokeWidth={1} opacity={0.6} />

        <g className="lp" style={lp('w-drift', 52, { '--x0': '-60px', '--x1': '440px' }, 0, true)}>
          <path d={FISH} transform="translate(0 772)" className="f-ink" opacity={0.35} />
        </g>
        <g className="lp" style={lp('w-drift', 64, { '--x0': '40px', '--x1': '-470px' }, 8, true)}>
          <path d={FISH} transform="translate(390 796) scale(-0.8 0.8)" className="f-ink" opacity={0.3} />
        </g>
        {[0, 1].map((k) => (
          <ellipse
            key={k}
            cx={322}
            cy={WATER + 4}
            rx={10}
            ry={2.5}
            className="s-line lp w-ring"
            strokeWidth={1}
            fill="none"
            style={lp('w-ripple', 5, {}, k * 2.5, true)}
          />
        ))}

        <g
          className="lp"
          style={{
            ...lp('w-bob', 4.2, { '--r0': '-1.5deg', '--r1': '1.8deg', '--y1': '2.5px' }),
            transformOrigin: '96px 384px',
          }}
        >
          <line x1={62} y1={286} x2={62} y2={372} className="s-ink" strokeWidth={2.4} />
          <line x1={62} y1={298} x2={76} y2={298} className="s-ink" strokeWidth={1.6} />
          <path d="M60 292 L60 364 L20 364 Z" className="f-paper" />
          <path d="M86 340 h46 v32 h-46 z M82 340 L136 340 L131 331 L87 331 Z" className="f-ink" />
          <Window id={id} x={96} y={347} w={12} h={10} glowR={18} />
          <path d="M22 372 L166 372 L158 389 Q152 396 138 396 L46 396 Q33 395 27 386 Z" className="f-ink" />
          <g
            className="lp"
            style={{
              ...lp('w-turn', 5.5, { '--r0': '-2deg', '--r1': '2deg' }),
              transformOrigin: '146px 370px',
            }}
          >
            <line x1={146} y1={370} x2={200} y2={292} className="s-ink" strokeWidth={1.8} />
            <path d="M200 292 Q204 336 196 378" className="s-line" strokeWidth={0.9} fill="none" />
            <circle cx={150} cy={364} r={4} className="f-paper s-ink" strokeWidth={1} />
          </g>
          <Cat x={36} y={366} />
          <Lantern id={id} x={76} y={302} r={36} />
          {hold > 0 && (
            <g>
              <rect x={92} y={358} width={40} height={11} rx={2} className="f-paper" />
              <text x={112} y={366.6} textAnchor="middle" className="w-tag f-text">
                HOLD {hold}
              </text>
            </g>
          )}
        </g>

        <g className="lp" style={lp('w-bob', 3.4, { '--y1': '3px' })}>
          <ellipse
            cx={LINE_X}
            cy={WATER + 1}
            rx={12}
            ry={2.4}
            className="s-line"
            strokeWidth={1}
            fill="none"
            opacity={0.6}
          />
          <line x1={LINE_X} y1={WATER - 13} x2={LINE_X} y2={WATER - 7} className="s-ink" strokeWidth={1.4} />
          <path d="M189 383 a7 7 0 0 1 14 0 Z" className="f-accent" />
          <path d="M189 383 a7 7 0 0 0 14 0 Z" className="f-paper" />
        </g>
      </svg>

      {live.map((j, i) => (
        <Float key={j.id} job={j} slot={SLOTS[i]} order={i} fate={fates[j.id]} onTap={() => onFloat(j)} />
      ))}
      {below > 0 && (
        <p className="w-below" style={{ top: 760 }}>
          {below} more drifting below your line
        </p>
      )}
    </>
  );
}
