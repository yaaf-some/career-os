import { Cat, Lantern, lp, Window } from './art';

/**
 * Your boat, the one character of the world. World.tsx draws it once over every place and moves it
 * with the camera, so it is always there: at the Surface it sits exactly where the floats land.
 * Art units are the same as the places' (the 390 by 844 design basis); the hull rides at the waterline.
 */
export function Boat({ id, hold, onCabin }: { id: string; hold: number; onCabin: () => void }) {
  return (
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
      {/* The one-shot swing on landing (World.tsx) turns this group about the lantern's hook. */}
      <g className="w-lantern" style={{ transformOrigin: '76px 298px' }}>
        <Lantern id={id} x={76} y={302} r={36} />
      </g>
      {/* The cabin keeps your logbook: its window warms as the logbook fills, and touching the cabin opens it. */}
      {hold > 0 && (
        <rect
          x={96}
          y={347}
          width={12}
          height={10}
          rx={1}
          className="f-lamp"
          opacity={Math.min(0.9, 0.25 + hold * 0.1)}
        />
      )}
      {/* A touch area only: the boat is hidden from assistive tech, and World.tsx holds the real button. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a touch area for the pointer; the keyboard has the real button. */}
      <rect className="w-cabin" x={80} y={329} width={56} height={44} fill="transparent" onClick={onCabin} />
    </g>
  );
}
