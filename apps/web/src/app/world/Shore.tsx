import { Crab, Defs, FogBand, Glints, Gulls, lp, Stars, svgBox, useSvgIds } from './art';
import { STAGES, svgToPxX, svgToPxY, type ViewportFit, W, WATER } from './scene';

const HZ = WATER;
const BEACH = 600;
const STAKES = [
  [52, 786],
  [138, 752],
  [228, 716],
  [316, 684],
];
const START = [8, 826];

/** Four footprints between each pair of points, left and right in turn. */
function prints(to: number): number[][] {
  if (to < 0) return [];
  const pts = [START, ...STAKES.slice(0, to + 1)];
  const out: number[][] = [];
  for (let s = 1; s < pts.length; s++) {
    const [ax, ay] = pts[s - 1];
    const [bx, by] = pts[s];
    for (let k = 1; k <= 4; k++) {
      const t = k / 5;
      const side = k % 2 === 0 ? 1 : -1;
      out.push([ax + (bx - ax) * t + side * 2.5, ay + (by - ay) * t + side * 4]);
    }
  }
  return out;
}

interface ShoreProps {
  fit: ViewportFit;
  counts: number[];
  furthest: number;
  /** A bottle lies on the sand while a reply you marked has not been read here. */
  bottle: boolean;
  bottleLabel: string;
  onBottle: () => void;
}

/** The Shore: how far what you sent has got, as stakes in the sand and footprints to them. */
export function Shore({ fit, counts, furthest, bottle, bottleLabel, onBottle }: ShoreProps) {
  const { id, url } = useSvgIds();
  const box = svgBox(fit);
  const rightX = box.x0 + box.fullW;
  const bottomY = box.y0 + box.fullH;
  return (
    <>
      <svg viewBox={box.viewBox} className="w-art" aria-hidden="true">
        <Defs id={id} />
        <rect x={box.x0} y={box.y0} width={box.fullW} height={HZ + 10 - box.y0} fill={url('sky')} />

        <g data-par="0.45" data-px={W}>
          <Stars
            pts={[
              [40, 120],
              [130, 90],
              [210, 150],
              [300, 110],
              [360, 180],
              [80, 220],
              [250, 240],
            ]}
          />
          <g className="n-only">
            <circle cx={110} cy={430} r={60} fill={url('pale')} opacity={0.5} />
            <circle cx={110} cy={430} r={12} className="f-moon" />
          </g>
          <g className="d-only">
            <circle cx={110} cy={440} r={90} fill={url('pale')} />
            <circle cx={110} cy={440} r={22} className="f-sun" />
          </g>
          <path
            d={`M${box.x0 - 120} ${HZ} L${box.x0 - 120} ${HZ - 6} L0 ${HZ - 10} Q40 ${HZ - 20} 80 ${HZ - 9} L120 ${HZ} Z`}
            className="f-far"
          />
          <Gulls x={180} y={418} />
        </g>

        <g data-par="0.2" data-px={W}>
          <path d="M336 404 L520 364 L520 444 Z" fill={url('beam')} className="n-only" />
          <path
            d={`M268 492 Q282 452 312 444 Q342 438 362 452 Q384 462 390 476 L${rightX + 120} 476 L${rightX + 120} 500 L268 500 Z`}
            className="f-ink"
            opacity={0.8}
          />
          <path d="M328 446 L331 412 L341 412 L344 446 Z" className="f-tower" />
          <rect x={330.6} y={424} width={11} height={5} className="f-ink" opacity={0.55} />
          <rect x={329} y={410} width={14} height={2.4} className="f-ink" />
          <circle cx={336} cy={404} r={26} fill={url('glow')} style={{ opacity: 'var(--w-glow)' }} />
          <rect x={331.5} y={399} width={9} height={9} className="f-accent" />
          <path d="M329.5 399 L336 392 L342.5 399 Z" className="f-ink" />
        </g>

        <FogBand id={id} y={HZ - 6} rx={260} op={0.42} drift={20} dur={38} />
        <rect x={box.x0} y={HZ} width={box.fullW} height={BEACH + 30 - HZ} fill={url('water')} />
        <Glints
          rows={[
            [30, 500, 26],
            [150, 520, 18],
            [250, 540, 30],
            [80, 566, 16],
            [300, 580, 20],
          ]}
        />

        <path
          d={`M${box.x0} 602 L0 600 Q100 590 200 600 Q300 610 390 596 L${rightX} 598 L${rightX} ${bottomY} L${box.x0} ${bottomY} Z`}
          fill={url('sand')}
        />
        <path
          d={`M${box.x0} 602 L0 600 Q100 590 200 600 Q300 610 390 596 L${rightX} 598`}
          className="s-line lp"
          strokeWidth={3}
          fill="none"
          style={lp('w-wash', 4, { '--y1': '12px', '--o0': 0.55, '--o1': 0.12 })}
        />
        <path
          d={`M${box.x0} 632 L0 630 Q120 622 250 634 T390 628 L${rightX} 630`}
          className="s-sanddark"
          strokeWidth={1.4}
          fill="none"
          opacity={0.7}
        />

        <path
          d="M228 652 Q270 642 334 650 L338 657 Q280 652 230 661 Z M300 648 l10 -12"
          className="f-ink s-ink"
          strokeWidth={1.2}
          opacity={0.75}
        />
        <g className="f-paper" opacity={0.85}>
          <path d="M206 742 a6 6 0 0 1 12 0 Z" />
          <path d="M352 724 a5 5 0 0 1 10 0 Z" />
          <circle cx={86} cy={812} r={2.4} />
        </g>
        <Crab x={250} y={770} s={0.9} />

        {prints(furthest).map(([x, y], i) => (
          <ellipse
            key={i}
            cx={x}
            cy={y}
            rx={2.6}
            ry={4}
            className="f-sanddark"
            transform={`rotate(62 ${x} ${y})`}
          />
        ))}

        {STAKES.map(([x, y], i) => (
          <g key={i} className={i === furthest + 1 ? 'w-next' : undefined}>
            <rect x={x - 1.5} y={y - 26} width={3} height={28} className="f-ink" />
            <circle
              cx={x}
              cy={y - 28}
              r={4.5}
              className={i <= furthest ? 'f-accent' : 'f-paper s-ink'}
              strokeWidth={1}
            />
            <text x={x} y={y + 16} textAnchor="middle" className="w-label f-ink">
              {STAGES[i]} {counts[i] ?? 0}
            </text>
          </g>
        ))}
      </svg>

      {bottle && (
        <button
          type="button"
          className="w-bottle"
          style={{ left: Math.round(svgToPxX(fit, 70)), top: Math.round(svgToPxY(fit, 624)) }}
          onClick={onBottle}
          aria-label={bottleLabel}
        >
          <svg viewBox="-45 -40 90 80" aria-hidden="true">
            <g transform="rotate(-72)">
              <rect x={-9} y={-22} width={18} height={30} rx={6} className="f-glass" opacity={0.9} />
              <rect x={-4} y={-31} width={8} height={10} rx={2} className="f-glass" />
              <rect x={-5} y={-16} width={10} height={17} rx={1} className="f-paper" />
              <rect x={5} y={-19} width={2} height={14} rx={1} className="f-shine" />
              <rect x={-3.6} y={-37} width={7.2} height={7} rx={1.4} className="f-cork" />
            </g>
          </svg>
        </button>
      )}
    </>
  );
}
