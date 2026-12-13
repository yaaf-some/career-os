import type { CSSProperties } from 'react';
import { Cloud, Defs, FloatingBottle, FogBand, Gulls, lp, Stars, svgBox, useSvgIds } from './art';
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
        <rect x={box.x0} y={box.y0} width={box.fullW} height={HZ + 2 - box.y0} fill={url('sky')} />

        <g data-par="0.45" data-px={3 * W}>
          <Stars
            pts={[
              [130, 270],
              [176, 252],
              [222, 284],
              [268, 262],
              [316, 280],
              [362, 256],
              [90, 200],
              [240, 210],
            ]}
          />
          <g className="n-only">
            <circle cx={62} cy={276} r={52} fill={url('pale')} opacity={0.22} />
            <circle cx={62} cy={276} r={11} className="f-moon" />
          </g>
          <Cloud x={300} y={278} s={0.8} drift={14} dur={44} op={0.8} />
          <Gulls x={60} y={276} />
        </g>

        <FogBand id={id} y={HZ - 4} rx={260} op={0.5} drift={18} dur={38} />
        <rect x={box.x0} y={HZ} width={box.fullW} height={bottomY - HZ} fill={url('water')} />
        <rect x={box.x0} y={HZ - 1} width={box.fullW} height={2} className="f-skylow" opacity={0.55} />
        <g className="n-only">
          {[0, 1, 2, 3, 4, 5].map((k) => (
            <rect
              key={k}
              x={54 - k * 3}
              y={HZ + 6 + k * 16}
              width={16 + k * 6}
              height={1.6}
              rx={0.8}
              className="f-moon lp"
              style={lp('w-fade', 2.6 + (k % 3), { '--o0': 0.08, '--o1': 0.4 }, k * 0.4)}
            />
          ))}
        </g>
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
