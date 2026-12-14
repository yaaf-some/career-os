import type { CSSProperties } from 'react';
import type { Job } from '@/api/api';
import { Defs, FogBand, Glints, Gulls, glow, lp, Snow, svgBox, useSvgIds } from './art';
import {
  HIGH_FIT,
  LINE_X,
  pxToSvgX,
  pxToSvgY,
  SLOTS,
  type Slot,
  svgToPxX,
  svgToPxY,
  type ViewportFit,
  W,
  WATER,
} from './scene';

export type Fate = 'deck' | 'hold' | 'back';

const FISH = 'M0 0 C8 -7 26 -7 34 0 C26 7 8 7 0 0 Z M33 0 L44 -7 L41 0 L44 7 Z';

/** Where the boat's rod ends in art units (`Boat.tsx`), where a cast sets off from. */
const ROD_TIP = { x: 200, y: 292 };

interface SurfaceProps {
  fit: ViewportFit;
  floats: Job[];
  below: number;
  fates: Record<string, Fate>;
  onFloat: (job: Job) => void;
}

const place = (j: Job) => [j.company, j.location].filter(Boolean).join(' · ');

function Float({
  job,
  slot,
  left,
  top,
  width,
  targets,
  order,
  fate,
  onTap,
}: {
  job: Job;
  slot: Slot;
  left: number;
  top: number;
  width: number;
  targets: Record<string, string>;
  order: number;
  fate?: Fate;
  onTap: () => void;
}) {
  return (
    <div
      className="w-float"
      data-side={slot.side}
      data-fate={fate}
      style={{ '--x': `${left}px`, '--y': `${top}px`, width, '--order': order, ...targets } as CSSProperties}
    >
      {/* The visible words are the name (WCAG 2.5.3); the hidden ones only join them into a sentence. */}
      <button type="button" className="w-float-card" onClick={onTap} disabled={fate !== undefined}>
        <span className="w-eye" aria-hidden="true" />
        <span className="w-float-role">{job.title}</span>
        {/* The tag shows the role only; the company is for the ear, and the fit is on the note. */}
        {place(job) && <span className="vh"> at {place(job)}</span>}
      </button>
      {(job.matchScore ?? 0) >= HIGH_FIT && (
        <span className="w-fish" aria-hidden="true">
          <svg viewBox="-2 -9 48 18" width="22" height="9" aria-hidden="true">
            <path d={FISH} />
          </svg>
          <svg viewBox="-2 -9 48 18" width="16" height="7" aria-hidden="true">
            <path d={FISH} />
          </svg>
        </span>
      )}
    </div>
  );
}

/** The Surface: your line, with the openings over the match line floating on it. */
export function Surface({ fit, floats, below, fates, onFloat }: SurfaceProps) {
  const { id, url } = useSvgIds();
  const box = svgBox(fit);
  const rightX = box.x0 + box.fullW;
  const bottomY = box.y0 + box.fullH;
  const cardW = Math.round((fit.colW - 52) / 2);
  const rectFor = (slot: Slot) => ({
    left: slot.side === 'L' ? fit.colOx + 16 : fit.colOx + Math.round(fit.colW / 2) + 10,
    top: Math.round(slot.y * fit.sy),
  });
  const targets = {
    '--deck-x': `${Math.round(svgToPxX(fit, 74))}px`,
    '--deck-y': `${Math.round(svgToPxY(fit, 286))}px`,
    '--hold-x': `${Math.round(svgToPxX(fit, 28))}px`,
    '--hold-y': `${Math.round(svgToPxY(fit, 300))}px`,
    '--arc-x': `${Math.round(svgToPxX(fit, 210))}px`,
    '--arc-y': `${Math.round(svgToPxY(fit, 210))}px`,
    '--splash-x': `${Math.round(svgToPxX(fit, 242))}px`,
    '--splash-y': `${Math.round(svgToPxY(fit, 410))}px`,
  };
  // A float on its way to the hold or back to the sea keeps its slot until the jobs come back without it.
  const live = floats;
  return (
    <>
      <svg viewBox={box.viewBox} className="w-art" aria-hidden="true">
        <Defs id={id} />

        {/* The sky, the stars, the moon and the sun are the canvas behind (skyPaint.ts), not drawn here. */}
        <g data-par="0.45" data-px={2 * W}>
          <Gulls x={220} y={214} />
          <path
            d={`M${box.x0 - 120} 386 L${box.x0 - 120} 376 L0 371 Q28 361 58 369 Q84 356 114 370 L146 386 Z`}
            className="f-far"
          />
          <path
            d={`M236 386 Q266 368 298 363 Q330 361 354 372 L${rightX + 120} 376 L${rightX + 120} 386 Z`}
            className="f-far"
          />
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

        <rect x={box.x0} y={WATER} width={box.fullW} height={bottomY - WATER} fill={url('water')} />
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
          x={64}
          y={390}
          width={12}
          height={74}
          rx={6}
          fill={url('reflect')}
          className="lit-only"
          style={glow(0.5)}
        />
        <Snow n={20} top={410} span={380} seed={2} bleedX={fit.bleedX} />

        {live.map((j, i) => {
          const s = SLOTS[i];
          const { left, top } = rectFor(s);
          const eyePx = s.side === 'L' ? left + cardW - 13 : left + 13;
          const ex = pxToSvgX(fit, eyePx);
          const y = pxToSvgY(fit, top + 9);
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
              {fates[j.id] === 'deck' && (
                <>
                  {/* The cast: the line arcs from the rod's tip to the tag, and the lure lands beside it. */}
                  <path
                    d={`M${ROD_TIP.x} ${ROD_TIP.y} Q${(ROD_TIP.x + ex) / 2} ${Math.min(ROD_TIP.y, y) - 60} ${ex} ${y}`}
                    className="s-ink w-cast"
                    strokeWidth={1.1}
                    fill="none"
                    pathLength={1}
                  />
                  <circle cx={ex} cy={y} r={3} className="f-accent w-lure" />
                </>
              )}
            </g>
          );
        })}
        <line
          x1={LINE_X}
          y1={WATER}
          x2={LINE_X}
          y2={bottomY}
          className="s-line"
          strokeWidth={1}
          opacity={0.6}
        />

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

        {/* Your boat is not drawn here: World.tsx keeps one boat over every place. */}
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

      {live.map((j, i) => {
        const s = SLOTS[i];
        const { left, top } = rectFor(s);
        return (
          <Float
            key={j.id}
            job={j}
            slot={s}
            left={left}
            top={top}
            width={cardW}
            targets={targets}
            order={i}
            fate={fates[j.id]}
            onTap={() => onFloat(j)}
          />
        );
      })}
      {below > 0 && (
        <p className="w-below" style={{ top: Math.round(736 * fit.sy) }}>
          {below} more drifting below your line
        </p>
      )}
    </>
  );
}
