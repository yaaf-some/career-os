import type { CSSProperties } from 'react';
import { Cloud, Defs, FloatingBottle, FogBand, Gulls, lp, svgBox, useSvgIds } from './art';
import { type Drift, driftLabel, SEA_SLOTS, svgToPxX, svgToPxY, type ViewportFit, W, WATER } from './scene';

const HZ = WATER;
const SWELLS = [326, 352, 386, 430, 488, 560, 650, 760];

interface SeaProps {
  fit: ViewportFit;
  bottles: Drift[];
  total: number;
  nudge: Drift | null;
  onBottle: (d: Drift) => void;
}

/** The words under a bottle's company: how long it has drifted, and whether a nudge is due. */
const tagLine = (d: Drift) => `${driftLabel(d.days)}${d.due ? ' · nudge due' : ''}`;

/** Out at sea: what you sent and nobody has answered yet, drifting out on the current. */
export function Sea({ fit, bottles, total, nudge, onBottle }: SeaProps) {
  const { id, url } = useSvgIds();
  const box = svgBox(fit);
  const bottomY = box.y0 + box.fullH;
  const swellStart = Math.floor((box.x0 - 120) / 120) * 120;
  const swellCount = Math.ceil((box.fullW + 240) / 120);
  const swellSegments = Array.from({ length: swellCount }, (_, s) => `T${swellStart + 120 + s * 120}`);
  return (
    <>
      <svg viewBox={box.viewBox} className="w-art" aria-hidden="true">
        <Defs id={id} />

        {/* The sky, the stars and the moon are the canvas behind (skyPaint.ts), not drawn here. */}
        <g data-par="0.45" data-px={3 * W}>
          <Cloud x={300} y={278} s={0.8} drift={14} dur={44} op={0.8} />
          <Gulls x={60} y={276} />
        </g>

        <FogBand id={id} y={HZ - 4} rx={260} op={0.5} drift={18} dur={38} />
        <rect x={box.x0} y={HZ} width={box.fullW} height={bottomY - HZ} fill={url('water')} />
        <rect x={box.x0} y={HZ - 1} width={box.fullW} height={2} className="f-skylow" opacity={0.55} />
        {SWELLS.map((y, k) => {
          const amp = 2 + k * 0.9;
          const tail = swellSegments.map((t) => `${t} ${y}`).join(' ');
          return (
            <g
              key={y}
              className="lp"
              style={lp('w-drift', 7 + k, { '--x1': `${k % 2 ? -30 : 30}px` }, k * 0.5)}
            >
              <path
                d={`M${swellStart} ${y} Q${swellStart + 30} ${y - amp} ${swellStart + 60} ${y} ${tail}`}
                className="s-skylow"
                strokeWidth={1}
                fill="none"
                opacity={0.16}
              />
            </g>
          );
        })}
        {/* The current that carries them out. */}
        <path
          d="M20 844 Q110 640 200 540 Q280 450 344 310"
          className="s-line"
          strokeOpacity={0.3}
          strokeWidth={1.2}
          strokeDasharray="2 7"
          fill="none"
        />
        {bottles.map((d, i) => {
          const s = SEA_SLOTS[i];
          return <FloatingBottle key={d.app.applicationId} x={s.x} y={s.y} s={s.s} ring={d.due} i={i} />;
        })}
      </svg>

      {nudge && (
        <div
          className="w-nudge"
          style={
            {
              left: fit.colOx + 16,
              width: fit.colW - 32,
              '--nudge-top': `${Math.round(132 * fit.sy)}px`,
            } as CSSProperties
          }
        >
          <p className="w-nudge-who">
            {nudge.app.company} · {nudge.app.title}
          </p>
          <p className="w-nudge-line">
            {nudge.days >= 1 ? `Nothing has moved on it for ${driftLabel(nudge.days)}. ` : ''}A short
            follow-up is written and ready to copy.
          </p>
          <button type="button" className="w-nudge-go" onClick={() => onBottle(nudge)}>
            Review follow-up
          </button>
        </div>
      )}

      {bottles.map((d, i) => {
        const s = SEA_SLOTS[i];
        const minLeft = fit.colOx + 12;
        const maxLeft = fit.colOx + fit.colW - 156;
        const left = Math.max(minLeft, Math.min(maxLeft, Math.round(svgToPxX(fit, s.tx))));
        return (
          // The visible words are the name (WCAG 2.5.3); the hidden ones only join them into a sentence.
          <button
            key={d.app.applicationId}
            type="button"
            className="w-sent"
            style={{ left, top: Math.round(svgToPxY(fit, s.ty)) }}
            onClick={() => onBottle(d)}
          >
            <span className="w-sent-org">{d.app.company}</span>
            <span className="vh">, {d.app.title}, </span>
            <span className="w-sent-days" data-due={d.due ? '' : undefined}>
              {tagLine(d)}
            </span>
          </button>
        );
      })}
      {total > bottles.length && (
        <p className="w-below" style={{ top: Math.round(752 * fit.sy) }}>
          {total - bottles.length} more further out
        </p>
      )}
    </>
  );
}
