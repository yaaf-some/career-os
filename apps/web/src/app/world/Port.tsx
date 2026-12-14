import type { CSSProperties } from 'react';
import { Cat, Defs, FogBand, Gulls, glow, Lantern, lp, svgBox, useSvgIds, Window } from './art';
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

/**
 * Where each building is touched and named, and where its window glows when something there wants you.
 * `hit` is the touch area (x, y, w, h), `lamp` the window's centre, `name` where its name is written.
 */
const BUILDINGS: Record<
  Station['id'],
  {
    hit: [number, number, number, number];
    lamp: [number, number];
    glow: [number, number, number, number] | null;
    name: [number, number];
  }
> = {
  boards: { hit: [30, 100, 64, 122], lamp: [62, 166], glow: null, name: [62, 94] },
  lamp: { hit: [254, 78, 44, 100], lamp: [276, 99], glow: null, name: [276, 70] },
  cv: { hit: [20, 264, 104, 76], lamp: [72, 316], glow: [58, 300, 28, 34], name: [72, 258] },
  cover: { hit: [228, 278, 110, 62], lamp: [262, 321], glow: [252, 314, 20, 14], name: [283, 272] },
  facts: { hit: [34, 396, 116, 76], lamp: [89, 451], glow: null, name: [90, 390] },
  usage: { hit: [244, 400, 112, 72], lamp: [323, 443], glow: [316, 438, 14, 10], name: [300, 394] },
  scan: { hit: [24, 548, 118, 78], lamp: [86, 568], glow: null, name: [84, 542] },
  read: { hit: [234, 576, 108, 48], lamp: [262, 580], glow: null, name: [288, 570] },
};

interface PortProps {
  fit: ViewportFit;
  /** The line for each building, for the keyboard and VoiceOver list. */
  status: (id: Station['id']) => string;
  /** Which windows are lit, each with why. */
  lit: Partial<Record<Station['id'], string>>;
  /** The building just touched: its name shows for a moment. */
  named: Station['id'] | null;
  /** How full each ice block is, 0 to 1. */
  ice: number[];
  /** A sail hangs in the loft once a CV template exists. */
  sail: boolean;
  /** Goes up each time the lamp changes colour, to sweep the beam once. */
  sweep: number;
  onTouch: (id: Station['id']) => void;
  onStation: (id: Station['id']) => void;
}

/**
 * The Port: your settings, one building each. A building carries no board: a lit window says something
 * there wants you, touching it writes its name for a moment and opens its page, and the same list is
 * there as plain buttons for the keyboard and VoiceOver.
 */
export function Port({ fit, status, lit, named, ice, sail, sweep, onTouch, onStation }: PortProps) {
  const { id, url } = useSvgIds();
  const box = svgBox(fit);
  const rightX = box.x0 + box.fullW;
  const bottomY = box.y0 + box.fullH;
  const pilingStart = Math.floor(box.x0 / 48) * 48 + 16;
  const pilings = Array.from(
    { length: Math.ceil((rightX - pilingStart) / 48) + 1 },
    (_, k) => pilingStart + k * 48,
  );

  return (
    <>
      <svg viewBox={box.viewBox} className="w-art" aria-hidden="true">
        <Defs id={id} />

        {/* The sky and the stars are the canvas behind (skyPaint.ts), not drawn here. */}
        <g data-par="0.45" data-px="0">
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
        <defs>
          <clipPath id={`${id}-tower`}>
            <rect x={40} y={142} width={44} height={76} />
          </clipPath>
          <clipPath id={`${id}-loft`}>
            <path d="M24 336 L24 298 L72 268 L120 298 L120 336 Z" />
          </clipPath>
          <clipPath id={`${id}-cot`}>
            <rect x={240} y={306} width={86} height={30} />
          </clipPath>
          <clipPath id={`${id}-cotroof`}>
            <path d="M232 308 L283 282 L334 308 Z" />
          </clipPath>
          <clipPath id={`${id}-shed`}>
            <rect x={44} y={420} width={92} height={48} />
          </clipPath>
          <clipPath id={`${id}-shedroof`}>
            <path d="M38 422 L90 398 L142 422 Z" />
          </clipPath>
          <clipPath id={`${id}-icehouse`}>
            <rect x={254} y={426} width={92} height={42} />
          </clipPath>
        </defs>
        {/* The chart room: a stone tower with courses, a buttress, an arched slit and a domed cap. */}
        <g className="f-ink" opacity={0.5}>
          <rect x={36} y={212} width={52} height={6} />
          <rect x={40} y={142} width={44} height={76} />
          <rect x={84} y={160} width={6} height={58} />
          <path d="M38 143 Q62 112 86 143 Z" />
          <line x1={62} y1={122} x2={62} y2={104} className="s-ink" strokeWidth={1.4} />
          <path
            d="M62 106 L72 109 L62 112 Z"
            className="lp"
            style={{ ...lp('w-flag', 3.2), transformOrigin: '62px 109px' }}
          />
        </g>
        <g clipPath={url('tower')} className="s-paper" strokeWidth={0.8} opacity={0.2}>
          {[154, 170, 186, 202].map((y) => (
            <line key={y} x1={40} y1={y} x2={84} y2={y} />
          ))}
          {[48, 66, 76].map((x, k) => (
            <line key={x} x1={x} y1={k % 2 ? 162 : 146} x2={x} y2={k % 2 ? 178 : 162} />
          ))}
        </g>
        <path d="M54 218 L54 198 Q62 190 70 198 L70 218 Z" className="f-deep" opacity={0.5} />
        <path d="M36 144 Q62 112 88 144" className="s-deep" strokeWidth={2.4} fill="none" opacity={0.4} />
        <circle cx={62} cy={166} r={8.5} className="f-win" />
        <circle cx={62} cy={166} r={10.5} className="s-deep" strokeWidth={1.6} fill="none" opacity={0.45} />

        {/* Terrace B: the sail loft and the writing desk. */}
        <path
          d={`M${box.x0} 330 L0 330 Q90 322 180 330 Q280 338 390 324 L${rightX} 324 L${rightX} 360 L${box.x0} 360 Z`}
          className="f-ink"
          opacity={0.42}
        />
        {/* The sail loft: a plank barn with a hoist beam, a round gable window and a braced sail door. */}
        <ellipse cx={72} cy={338} rx={62} ry={3} className="f-deep" opacity={0.35} />
        <g className="f-ink" opacity={0.66}>
          <path d="M24 336 L24 298 L72 268 L120 298 L120 336 Z" />
          <path d="M240 336 L240 306 L326 306 L326 336 Z" />
          <path d="M232 308 L283 282 L334 308 Z" />
          <rect x={302} y={282} width={13} height={20} />
          <rect x={300} y={280} width={17} height={3.5} />
        </g>
        <g clipPath={url('loft')} className="s-deep" strokeWidth={0.9} opacity={0.3}>
          {[32, 40, 48, 56, 64, 72, 80, 88, 96, 104, 112].map((x) => (
            <line key={x} x1={x} y1={268} x2={x} y2={336} />
          ))}
        </g>
        <g opacity={0.8} fill="none" strokeLinecap="round" className="s-deep">
          <path d="M17 302 L72 264 L127 302" strokeWidth={3.2} />
          <path d="M24 336 L120 336" strokeWidth={3} />
          <path d="M72 264 L72 254 L86 254" strokeWidth={2.2} />
        </g>
        <g className="s-paper" strokeWidth={0.9} opacity={0.55} fill="none">
          <path d="M84 255 L84 290" />
        </g>
        <circle cx={85} cy={255} r={2} className="f-deep" opacity={0.8} />
        <rect x={82} y={290} width={5} height={5} rx={1} className="f-deep" opacity={0.7} />
        <circle cx={72} cy={284} r={5} className="f-win" />
        <circle cx={72} cy={284} r={6.5} className="s-deep" strokeWidth={1.4} fill="none" opacity={0.6} />
        <rect x={56} y={296} width={32} height={40} className="f-deep" opacity={0.55} />
        <rect
          x={54}
          y={294}
          width={36}
          height={42}
          className="s-deep"
          strokeWidth={2.2}
          fill="none"
          opacity={0.7}
        />
        <path d="M57 299 L87 333 M87 299 L57 333" className="s-ink" strokeWidth={1.4} opacity={0.45} />
        {sail && (
          <path
            d="M60 297 L86 297 L72 334 Z"
            className="f-paper lp"
            style={{ ...lp('w-skew', 6), transformOrigin: '72px 297px' }}
          />
        )}
        <ellipse cx={283} cy={338} rx={50} ry={3} className="f-deep" opacity={0.35} />
        {/* The writing desk: a cottage with shingles, a chimney cap, a framed window, a door with a step. */}
        <g clipPath={url('cotroof')} className="s-deep" strokeWidth={1} opacity={0.35}>
          {[288, 294, 300].map((y) => (
            <line key={y} x1={228} y1={y} x2={338} y2={y} />
          ))}
        </g>
        <g clipPath={url('cot')} className="s-deep" strokeWidth={0.9} opacity={0.3}>
          {[248, 256, 264, 272, 280, 288, 296, 304, 312, 320].map((x) => (
            <line key={x} x1={x} y1={306} x2={x} y2={336} />
          ))}
        </g>
        <path
          d="M227 311 L283 279 L339 311"
          className="s-deep"
          strokeWidth={3.2}
          fill="none"
          strokeLinecap="round"
          opacity={0.8}
        />
        <Window id={id} x={252} y={314} w={20} h={14} />
        <rect
          x={250}
          y={312}
          width={24}
          height={18}
          className="s-deep"
          strokeWidth={1.8}
          fill="none"
          opacity={0.75}
        />
        <path d="M262 312 L262 330 M250 321 L274 321" className="s-deep" strokeWidth={1.2} opacity={0.6} />
        <rect x={249} y={330} width={26} height={4} className="f-deep" opacity={0.6} />
        <rect x={292} y={316} width={15} height={20} className="f-deep" opacity={0.7} />
        <rect
          x={290}
          y={314}
          width={19}
          height={22}
          className="s-deep"
          strokeWidth={1.6}
          fill="none"
          opacity={0.7}
        />
        <circle cx={304} cy={327} r={1.2} className="f-paper" opacity={0.7} />
        <rect x={288} y={336} width={23} height={3} className="f-deep" opacity={0.6} />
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
        <ellipse cx={90} cy={470} rx={58} ry={3} className="f-deep" opacity={0.4} />
        <ellipse cx={300} cy={470} rx={58} ry={3} className="f-deep" opacity={0.4} />
        <g className="f-ink" opacity={0.82}>
          <rect x={44} y={420} width={92} height={48} />
          <path d="M38 422 L90 398 L142 422 Z" />
          <rect x={254} y={426} width={92} height={42} />
        </g>
        {/* The tackle shed: board-and-batten walls, a shingled roof, a braced door, floats on a line, a crate. */}
        <g clipPath={url('shed')} className="s-deep" strokeWidth={0.9} opacity={0.34}>
          {[52, 60, 68, 108, 116, 124, 132].map((x) => (
            <line key={x} x1={x} y1={420} x2={x} y2={468} />
          ))}
        </g>
        <g clipPath={url('shedroof')} className="s-deep" strokeWidth={1} opacity={0.38}>
          {[406, 412, 418].map((y) => (
            <line key={y} x1={36} y1={y} x2={144} y2={y} />
          ))}
        </g>
        <path
          d="M34 425 L90 395 L146 425"
          className="s-deep"
          strokeWidth={3.4}
          fill="none"
          strokeLinecap="round"
          opacity={0.8}
        />
        <rect x={76} y={434} width={26} height={34} className="f-win" />
        <rect
          x={74}
          y={432}
          width={30}
          height={36}
          className="s-deep"
          strokeWidth={2}
          fill="none"
          opacity={0.75}
        />
        <line x1={82} y1={466} x2={86} y2={438} className="s-paper" strokeWidth={1.2} />
        <line x1={92} y1={466} x2={94} y2={436} className="s-paper" strokeWidth={1.2} />
        <line x1={120} y1={428} x2={120} y2={462} className="s-paper" strokeWidth={0.9} opacity={0.6} />
        {[0, 1, 2].map((i) => (
          <circle key={i} cx={120} cy={436 + i * 10} r={3.4} className="f-accent" />
        ))}
        <rect x={48} y={452} width={17} height={16} className="f-deep" opacity={0.7} />
        <path d="M48 452 L65 468 M65 452 L48 468" className="s-paper" strokeWidth={0.8} opacity={0.4} />
        {/* The ice house: thick siding, a snow roof with icicles, a heavy door with a handle. */}
        <g clipPath={url('icehouse')} className="s-deep" strokeWidth={0.9} opacity={0.34}>
          {[433, 440, 447, 454, 461].map((y) => (
            <line key={y} x1={254} y1={y} x2={346} y2={y} />
          ))}
        </g>
        <path d="M248 428 L300 408 L352 428 Z" className="f-paper w-ice-roof" />
        <path
          d="M242 431 L300 405 L358 431"
          className="s-deep"
          strokeWidth={3.4}
          fill="none"
          strokeLinecap="round"
          opacity={0.75}
        />
        <g className="f-ice" opacity={0.7}>
          {[258, 270, 284, 298, 322, 334, 342].map((x, k) => (
            <path key={x} d={`M${x} 427 l3 0 l-1.5 ${5 + (k % 3) * 2} Z`} />
          ))}
        </g>
        <rect x={286} y={436} width={18} height={32} className="f-deep" opacity={0.7} />
        <rect
          x={284}
          y={434}
          width={22}
          height={34}
          className="s-deep"
          strokeWidth={2}
          fill="none"
          opacity={0.75}
        />
        <line x1={295} y1={434} x2={295} y2={468} className="s-paper" strokeWidth={0.8} opacity={0.35} />
        <circle cx={300} cy={452} r={1.4} className="f-paper" opacity={0.75} />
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
          fill={url('harbour')}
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
        {/* Your boat berths between the two signs: World.tsx docks the one boat here as the camera arrives. */}
        <Cat x={40} y={612} />

        {/* A lit window: something in that building wants you. It comes from data already loaded. */}
        {STATIONS.map((s) => {
          if (!lit[s.id]) return null;
          const b = BUILDINGS[s.id];
          return (
            <g key={s.id} className="w-lit" data-lit={s.id}>
              <circle cx={b.lamp[0]} cy={b.lamp[1]} r={26} fill={url('glow')} />
              {b.glow ? (
                <rect
                  x={b.glow[0]}
                  y={b.glow[1]}
                  width={b.glow[2]}
                  height={b.glow[3]}
                  rx={1.5}
                  className="f-lamp"
                />
              ) : (
                <circle cx={b.lamp[0]} cy={b.lamp[1]} r={4} className="f-lamp" />
              )}
            </g>
          );
        })}

        {/* The name of the building just touched, written small by hand. */}
        {STATIONS.map((s) =>
          named === s.id ? (
            <text
              key={s.id}
              className="w-bname"
              x={BUILDINGS[s.id].name[0]}
              y={BUILDINGS[s.id].name[1]}
              textAnchor="middle"
            >
              {s.name}
            </text>
          ) : null,
        )}

        {/* Touch areas over the buildings: a touch names one and opens it. The keyboard has the list below. */}
        {STATIONS.map((s) => {
          const [x, y, w, h] = BUILDINGS[s.id].hit;
          return (
            // biome-ignore lint/a11y/noStaticElementInteractions: a touch area for the pointer; the keyboard has the real buttons.
            <rect
              key={s.id}
              className="w-bld"
              data-station={s.id}
              x={x}
              y={y}
              width={w}
              height={h}
              fill="transparent"
              onPointerDown={() => onTouch(s.id)}
              onClick={() => onStation(s.id)}
            />
          );
        })}
      </svg>

      <div className="vh-row">
        {STATIONS.map((s) => (
          <button key={s.id} type="button" className="vh" onClick={() => onStation(s.id)}>
            {s.name}, {s.holds}. {status(s.id)}
            {lit[s.id] ? `. ${lit[s.id]}` : ''}
          </button>
        ))}
      </div>
    </>
  );
}
