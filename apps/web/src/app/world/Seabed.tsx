import { Defs, Lantern, lp, Snow, useSvgIds } from './art';
import { H, SUNK_SHOWN, type Sunk, sunkName, sunkWhen, W } from './world';

/** Where the sea floor rises to. */
const FLOOR = 572;
/** Where the let-go cards rest on the floor, and how each one lies. */
const RESTS = [
  { x: 18, y: 596, tilt: 'l' },
  { x: 206, y: 610, tilt: 'r' },
  { x: 30, y: 684, tilt: 'r' },
  { x: 210, y: 698, tilt: 'l' },
] as const;

interface SeabedProps {
  shown: Sunk[];
  total: number;
  onSunk: (s: Sunk) => void;
}

/** The Seabed: what you let go, resting by a wreck. Nothing here asks anything of you. */
export function Seabed({ shown, total, onSunk }: SeabedProps) {
  const { id, url } = useSvgIds();
  const floor = `M0 ${FLOOR + 10} Q70 ${FLOOR - 12} 150 ${FLOOR} Q240 ${FLOOR + 14} 300 ${FLOOR - 2} Q350 ${FLOOR - 10} 390 ${FLOOR} L390 ${H} L0 ${H} Z`;
  return (
    <>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-art" aria-hidden="true">
        <Defs id={id} />
        <defs>
          <linearGradient id={`${id}-bed`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="c-abyss" />
            <stop offset="1" className="c-trench" />
          </linearGradient>
          <linearGradient id={`${id}-floor`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" className="c-floor" />
            <stop offset="1" className="c-floordark" />
          </linearGradient>
          <radialGradient id={`${id}-pool`}>
            <stop offset="0" className="c-lamp" stopOpacity="0.32" />
            <stop offset="0.5" className="c-lamp" stopOpacity="0.1" />
            <stop offset="1" className="c-lamp" stopOpacity="0" />
          </radialGradient>
        </defs>
        <rect width={W} height={H} fill={url('bed')} />
        <Snow n={22} top={30} span={560} seed={5} />

        {/* The wreck. */}
        <g className="f-wreck">
          <path d="M178 584 L196 470 Q230 448 300 446 L390 440 L390 590 Z" />
          <path d="M250 450 L262 340 L268 340 L258 452 Z" />
          <path d="M262 360 L300 372 L262 378 Z" opacity={0.7} />
          <path d="M330 444 L352 380 L358 382 L338 446 Z" />
        </g>
        <path
          d="M196 470 Q230 448 300 446 L390 440"
          className="s-bio"
          strokeOpacity={0.12}
          strokeWidth={1.2}
          fill="none"
        />
        {[230, 270, 310, 350].map((x, k) => (
          <circle
            key={x}
            cx={x}
            cy={500 - k * 2}
            r={6}
            className="f-trench s-lamp"
            strokeOpacity={k === 2 ? 0.5 : 0.12}
            strokeWidth={1.2}
          />
        ))}
        {[0, 1, 2].map((k) => (
          <circle
            key={k}
            cx={312}
            cy={452}
            r={2}
            fill="none"
            className="s-line lp"
            strokeWidth={0.8}
            style={lp('w-rise', 8, {}, k * 2.7, true)}
          />
        ))}
        {/* A fish slips through the wreck. */}
        <g transform="translate(0 520)">
          <path
            d="M0 0 c6 -6 18 -6 24 0 c-6 6 -18 6 -24 0 Z M23 0 l8 -5 l-2 5 l2 5 Z"
            className="f-wreck s-bio lp"
            strokeOpacity={0.25}
            style={lp('w-drift', 34, { '--x0': '-40px', '--x1': '430px' }, 2, true)}
          />
        </g>

        {/* The sea floor. */}
        <path d={floor} fill={url('floor')} />
        {[606, 660, 750, 800].map((y, k) => (
          <path
            key={y}
            d={`M${k % 2 ? 20 : 120} ${y} q30 -5 60 0 t60 0`}
            className="s-floordark"
            strokeWidth={1.2}
            fill="none"
            opacity={0.7}
          />
        ))}
        {/* An anchor, half sunk. */}
        <g
          className="s-anchor"
          strokeWidth={4}
          fill="none"
          strokeLinecap="round"
          transform="rotate(-18 70 560)"
        >
          <circle cx={70} cy={520} r={6} />
          <line x1={70} y1={526} x2={70} y2={574} />
          <line x1={58} y1={536} x2={82} y2={536} />
          <path d="M50 560 Q52 580 70 580 Q88 580 90 560" />
        </g>
        {/* Sea pens and a starfish. */}
        {[150, 166, 352].map((x, k) => (
          <path
            key={x}
            d={`M${x} ${FLOOR + 4} q-2 -18 2 -34`}
            className="s-bio lp"
            strokeOpacity={0.4}
            strokeWidth={2}
            fill="none"
            strokeLinecap="round"
            style={{
              ...lp('w-turn', 4 + k, { '--r0': '-6deg', '--r1': '6deg' }, k),
              transformOrigin: `${x}px ${FLOOR + 4}px`,
            }}
          />
        ))}
        <path
          d="M344 800 l4 -9 l4 9 l9 1 l-7 6 l2 9 l-8 -5 l-8 5 l2 -9 l-7 -6 z"
          className="f-star"
          opacity={0.7}
        />

        {/* Your lantern, all the way down. */}
        <line x1={286} y1={0} x2={286} y2={150} className="s-line" strokeOpacity={0.5} strokeWidth={0.9} />
        <ellipse cx={210} cy={680} rx={250} ry={190} fill={url('pool')} />
        <Lantern id={id} x={286} y={150} r={70} />
      </svg>

      {shown.map((s, i) => {
        const { title, company } = sunkName(s);
        const when = sunkWhen(s);
        const at = RESTS[i];
        return (
          <button
            key={`${s.kind}-${s.kind === 'closed' ? s.app.applicationId : s.job.id}`}
            type="button"
            className={`w-sunk ${at.tilt}`}
            style={{ left: at.x, top: at.y }}
            onClick={() => onSunk(s)}
          >
            {/* The visible words are the card's name; the spaces keep them apart when read aloud. */}
            <span className="w-sunk-role">{title}</span> <span className="w-sunk-org">{company}</span>{' '}
            <span className="w-sunk-when">{when}</span>
          </button>
        );
      })}
      {total > SUNK_SHOWN && (
        <p className="w-below" style={{ top: 784 }}>
          and {total - SUNK_SHOWN} more, the latest first
        </p>
      )}
      {total === 0 && (
        <p className="w-below" style={{ top: 640 }}>
          Nothing rests here yet.
        </p>
      )}
    </>
  );
}
