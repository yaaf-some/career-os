import type { CSSProperties } from 'react';
import { Cat, Defs, FogBand, Gulls, glow, Lantern, lp, Stars, svgBox, useSvgIds, Window } from './art';
import { STATIONS, type Station, type ViewportFit } from './scene';

const ICE = [
  [350, 457],
  [364, 457],
  [350, 446],
  [364, 446],
  [357, 435],
];
const RIPPLES = [
  [30, 730, 30],
  [210, 740, 24],
  [300, 760, 34],
  [90, 790, 20],
];

interface PortProps {
  fit: ViewportFit;
  /** The line under each sign. */
  status: (id: Station['id']) => string;
  /** How full each ice block is, 0 to 1. */
  ice: number[];
  /** A sail hangs in the loft once a CV template exists. */
  sail: boolean;
  /** Goes up each time the lamp changes colour, to sweep the beam once. */
  sweep: number;
  onStation: (id: Station['id']) => void;
}

/** The Port: your settings, one building each, with a sign to open it. */
export function Port({ fit, status, ice, sail, sweep, onStation }: PortProps) {
  const { id, url } = useSvgIds();
  const box = svgBox(fit);
  const rightX = box.x0 + box.fullW;
  const bottomY = box.y0 + box.fullH;
  const pilingStart = Math.floor(box.x0 / 48) * 48 + 16;
  const pilings = Array.from(
    { length: Math.ceil((rightX - pilingStart) / 48) + 1 },
    (_, k) => pilingStart + k * 48,
  );
  const signW = Math.min(132, Math.floor((fit.colW - 44) / 2));

  return (
    <>
      <svg viewBox={box.viewBox} className="w-art" aria-hidden="true">
        <Defs id={id} />
        <rect x={box.x0} y={box.y0} width={box.fullW} height={box.fullH} fill={url('sky')} />

        <g data-par="0.45" data-px="0">
          <Stars
            pts={[
              [26, 126],
              [118, 108],
              [180, 150],
              [222, 112],
              [338, 132],
              [440, 120],
            ]}
          />
          <path
            d={`M${box.x0 - 160} 222 L0 214 Q60 178 128 190 Q190 200 236 178 L390 168 L${rightX + 160} 176 L${rightX + 160} ${bottomY} L${box.x0 - 160} ${bottomY} Z`}
            className="f-far"
            opacity={0.9}
          />
        </g>

        <g data-par="0.2" data-px="0">
          <path d="M206 212 Q228 182 258 174 L296 172 Q324 178 344 212 Z" className="f-ink" opacity={0.42} />
          <path
            d="M276 99 L470 60 L470 140 Z"
            fill={url('beam')}
            className="n-only lp"
            style={{ ...lp('w-sweep', 9, { '--sx0': 1, '--sx1': -1 }), transformOrigin: '276px 99px' }}
          />
          {sweep > 0 && (
            <g key={sweep} transform="translate(276 99)">
              <path
                d="M0 0 L200 -42 L200 42 Z"
                fill={url('beam')}
                className="w-once"
                style={{ '--k': 'w-sweep-once', '--d': '1.6s', transformOrigin: '0 0' } as CSSProperties}
              />
            </g>
          )}
          <path d="M266 176 L270 106 L282 106 L286 176 Z" className="f-tower" />
          <path
            d="M268.6 140 L283.4 140 L284 150 L268 150 Z M269.6 118 L282.4 118 L282.8 126 L269.2 126 Z"
            className="f-ink"
            opacity={0.55}
          />
          <rect x={266} y={104} width={20} height={3} className="f-ink" opacity={0.8} />
          <circle cx={276} cy={99} r={34} fill={url('glow')} className="n-only" />
          <circle cx={276} cy={99} r={18} fill={url('glow')} className="d-only" />
          <rect x={269} y={93} width={14} height={11} className="f-accent" />
          <path d="M266 93 L276 83 L286 93 Z" className="f-ink" />
          <Gulls x={196} y={136} />
        </g>

        <FogBand id={id} y={214} rx={250} op={0.45} drift={22} dur={40} />
        <FogBand id={id} y={300} rx={240} op={0.32} drift={-20} dur={34} />

        {/* Terrace A: the chart room. */}
        <path
          d={`M${box.x0} 218 L0 218 Q70 206 130 214 Q170 220 206 214 L206 236 L${box.x0} 236 Z`}
          className="f-ink"
          opacity={0.3}
        />
        <g className="f-ink" opacity={0.5}>
          <rect x={40} y={142} width={44} height={76} />
          <path d="M38 143 Q62 112 86 143 Z" />
          <line x1={62} y1={122} x2={62} y2={104} className="s-ink" strokeWidth={1.4} />
          <path
            d="M62 106 L72 109 L62 112 Z"
            className="lp"
            style={{ ...lp('w-flag', 3.2), transformOrigin: '62px 109px' }}
          />
        </g>
        <circle cx={62} cy={166} r={8.5} className="f-win" />

        {/* Terrace B: the sail loft and the writing desk. */}
        <path
          d={`M${box.x0} 330 L0 330 Q90 322 180 330 Q280 338 390 324 L${rightX} 324 L${rightX} 360 L${box.x0} 360 Z`}
          className="f-ink"
          opacity={0.42}
        />
        <g className="f-ink" opacity={0.66}>
          <path d="M24 336 L24 298 L72 268 L120 298 L120 336 Z" />
          <path d="M240 336 L240 306 L326 306 L326 336 Z" />
          <path d="M232 308 L283 282 L334 308 Z" />
          <rect x={304} y={284} width={9} height={18} />
        </g>
        <rect x={56} y={296} width={32} height={40} className="f-deep" opacity={0.55} />
        {sail && (
          <path
            d="M60 297 L86 297 L72 334 Z"
            className="f-paper lp"
            style={{ ...lp('w-skew', 6), transformOrigin: '72px 297px' }}
          />
        )}
        <Window id={id} x={252} y={314} w={20} h={14} />
        <rect x={292} y={316} width={15} height={20} className="f-deep" opacity={0.7} />
        {[0, 1, 2].map((i) => (
          <circle
            key={i}
            cx={308}
            cy={280}
            r={4}
            className="f-fog lp fb"
            style={lp('w-puff', 6.5, {}, i * 2.1, true)}
          />
        ))}

        <FogBand id={id} y={428} rx={240} op={0.28} drift={18} dur={44} />

        {/* Terrace C: the tackle shed and the ice house. */}
        <path
          d={`M${box.x0} 462 L0 462 Q110 454 200 462 Q300 470 390 458 L${rightX} 458 L${rightX} 494 L${box.x0} 494 Z`}
          className="f-ink"
          opacity={0.55}
        />
        <g className="f-ink" opacity={0.82}>
          <rect x={44} y={420} width={92} height={48} />
          <path d="M38 422 L90 398 L142 422 Z" />
          <rect x={254} y={426} width={92} height={42} />
        </g>
        <path d="M248 428 L300 408 L352 428 Z" className="f-paper w-ice-roof" />
        <rect x={76} y={434} width={26} height={34} className="f-win" />
        <line x1={82} y1={466} x2={86} y2={438} className="s-paper" strokeWidth={1.2} />
        <line x1={92} y1={466} x2={94} y2={436} className="s-paper" strokeWidth={1.2} />
        {[0, 1, 2].map((i) => (
          <circle key={i} cx={120} cy={436 + i * 10} r={3.4} className="f-accent" />
        ))}
        <rect x={286} y={436} width={18} height={32} className="f-deep" opacity={0.7} />
        <Window id={id} x={316} y={438} w={14} h={10} cold />
        {ICE.map(([x, y], k) => {
          const f = ice[k] ?? 0;
          if (f <= 0.02) return null;
          return (
            <rect key={k} x={x} y={y + 10 * (1 - f)} width={12} height={10 * f} rx={1.5} className="f-ice" />
          );
        })}
        {ice[0] !== undefined && ice[0] < 1 && (
          <circle cx={370} cy={468} r={1.6} className="f-ice lp" style={lp('w-drip', 2.6, {}, 0, true)} />
        )}

        <FogBand id={id} y={580} rx={240} op={0.3} drift={-16} dur={36} />

        {/* The quay: the net rack and the sorting table. */}
        <path
          d={`M${box.x0} 590 L${rightX} 590 L${rightX} 712 L${box.x0} 712 Z`}
          className="f-ink"
          opacity={0.62}
        />
        {[604, 626, 650].map((y) => (
          <line
            key={y}
            x1={box.x0}
            y1={y}
            x2={rightX}
            y2={y}
            className="s-deep"
            strokeWidth={1}
            opacity={0.35}
          />
        ))}
        <g className="s-ink" strokeWidth={3}>
          <line x1={34} y1={552} x2={34} y2={620} />
          <line x1={134} y1={552} x2={134} y2={620} />
          <line x1={30} y1={556} x2={138} y2={556} />
        </g>
        <path
          d="M38 558 L130 558 L128 596 Q84 610 40 596 Z"
          className="s-paper w-net"
          strokeWidth={0.8}
          fill="none"
        />
        {[0, 1, 2].map((k) => (
          <circle key={k} cx={48 + k * 36} cy={600} r={3} className="f-accent" />
        ))}
        <g className="f-ink">
          <rect x={238} y={600} width={98} height={5} />
          <rect x={244} y={605} width={4} height={15} />
          <rect x={326} y={605} width={4} height={15} />
          <rect x={252} y={584} width={22} height={16} opacity={0.85} />
          <rect x={300} y={588} width={26} height={12} opacity={0.85} />
          <rect x={278} y={592} width={16} height={8} opacity={0.85} />
        </g>
        <line x1={350} y1={540} x2={350} y2={620} className="s-ink" strokeWidth={3} />
        <line x1={350} y1={544} x2={330} y2={544} className="s-ink" strokeWidth={2} />
        <Lantern id={id} x={330} y={548} r={34} />
        <rect x={box.x0} y={620} width={box.fullW} height={9} className="f-ink" />
        {pilings.map((px) => (
          <rect key={px} x={px} y={629} width={6} height={86} className="f-ink" opacity={0.85} />
        ))}
        <g transform="translate(208 606)" className="f-ink">
          <path d="M0 14 Q0 2 6 0 L7 -6 L9.5 -2 L12 -6 L13 0 Q18 4 16 14 Z" />
          <path
            d="M15 13 q8 -1 7 -10"
            className="s-ink lp"
            strokeWidth={2.4}
            fill="none"
            strokeLinecap="round"
            style={{
              ...lp('w-turn', 3.4, { '--r0': '-8deg', '--r1': '10deg' }),
              transformOrigin: '15px 13px',
            }}
          />
        </g>

        {/* The harbour. */}
        <rect
          x={box.x0}
          y={712}
          width={box.fullW}
          height={Math.max(132, bottomY - 712)}
          fill={url('water')}
        />
        <line x1={box.x0} y1={711} x2={rightX} y2={711} className="s-skylow" strokeWidth={1} opacity={0.4} />
        {[89, 178, 330].map((x) => (
          <rect
            key={x}
            x={x - 5}
            y={720}
            width={10}
            height={68}
            rx={5}
            fill={url('reflect')}
            className="lit-only"
            style={glow(0.6)}
          />
        ))}
        {RIPPLES.map(([x, y, w], i) => (
          <rect
            key={i}
            x={x}
            y={y}
            width={w}
            height={1.4}
            rx={0.7}
            className="f-skylow lp"
            style={lp('w-fade', 3.4 + i * 0.6, { '--o0': 0.08, '--o1': 0.45 }, i)}
          />
        ))}
        <g
          className="lp"
          style={{
            ...lp('w-bob', 4.6, { '--r0': '-1.5deg', '--r1': '1.5deg', '--y1': '2px' }),
            transformOrigin: '192px 712px',
          }}
        >
          <line x1={168} y1={650} x2={168} y2={702} className="s-ink" strokeWidth={2} />
          <path d="M170 652 L170 696 L204 696 Z" className="f-paper" />
          <path
            d="M136 700 L250 700 L243 714 Q238 720 226 720 L156 720 Q145 719 140 711 Z"
            className="f-ink"
          />
          <path d="M206 690 h30 v10 h-30 z" className="f-ink" />
          <path d="M250 701 Q262 672 274 640" className="s-ink" strokeWidth={1.6} fill="none" />
          <Lantern id={id} x={150} y={672} r={26} />
        </g>
        <Cat x={40} y={612} />
      </svg>

      {STATIONS.map((s) => (
        <button
          key={s.id}
          type="button"
          className="w-sign"
          style={{
            left: fit.colOx + Math.min(Math.round(s.x * fit.colS), fit.colW - signW - 12),
            top: Math.round(s.y * fit.sy),
            width: signW,
          }}
          onClick={() => onStation(s.id)}
        >
          <span className="w-sign-name">{s.name}</span>
          <span className="w-sign-holds">{s.holds}</span>
          <span className="w-sign-status">{status(s.id)}</span>
        </button>
      ))}
    </>
  );
}
