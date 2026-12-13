import { type CSSProperties, useId } from 'react';
import { H, type ViewportFit, W, WATER } from './scene';

export interface SvgBox {
  viewBox: string;
  x0: number;
  y0: number;
  fullW: number;
  fullH: number;
  bleedX: number;
  bleedY: number;
}

/** Expanded aspect-preserving SVG viewBox and bleed bounds for full-screen edge-to-edge drawing. */
export function svgBox(fit: ViewportFit): SvgBox {
  const padX = 80;
  const padY = 40;
  return {
    viewBox: `${-fit.bleedX} ${-fit.bleedY} ${fit.viewW} ${fit.viewH}`,
    x0: -fit.bleedX - padX,
    y0: -fit.bleedY - padY,
    fullW: fit.viewW + padX * 2,
    fullH: fit.viewH + padY * 2,
    bleedX: fit.bleedX,
    bleedY: fit.bleedY,
  };
}

/**
 * The world's small pieces of scenery, shared by the places. Colours come from the world's
 * tokens in world.css through class names (`f-` fill, `s-` stroke, `c-` gradient stop), so the
 * light can change without React drawing again. Idle movement is CSS: `lp` runs the keyframe
 * named in `--k` for `--d`, and reduced motion switches every one of them off.
 */

type Vars = Record<string, string | number>;

/** A looping movement: keyframe `k` for `d` seconds, starting `dl` seconds in. Back and forth unless `once`. */
export function lp(k: string, d: number, vars: Vars = {}, dl = 0, once = false): CSSProperties {
  return {
    '--k': k,
    '--d': `${d}s`,
    '--dl': `${dl > 0 ? -dl : 0}s`,
    ...(once ? { '--e': 'linear', '--dir': 'normal' } : {}),
    ...vars,
  } as CSSProperties;
}

/** Opacity as a share of the light's glow (strong at night, faint by day). */
export const glow = (k: number, extra: CSSProperties = {}): CSSProperties => ({
  opacity: `calc(var(--w-glow) * ${k})`,
  ...extra,
});

/** Ids for one SVG's gradients and filters, safe to use in url(#…). */
export function useSvgIds() {
  const id = `w${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  return { id, url: (name: string) => `url(#${id}-${name})` };
}

/** How far above the Surface's top edge the sky gradient starts, so it is already nearly full sky there. */
const SKY_TOP = -200;

/**
 * `oy` is where this scene's own y=0 sits in the world, in art units from the Surface's (the Sky is
 * `-H`). The sky and the sea are drawn in world coordinates, so every scene paints the same colour at
 * the same height and the edges between neighbours cannot show.
 */
export function Defs({ id, oy = 0 }: { id: string; oy?: number }) {
  return (
    <defs>
      <linearGradient
        id={`${id}-sky`}
        gradientUnits="userSpaceOnUse"
        x1="0"
        x2="0"
        y1={SKY_TOP - oy}
        y2={WATER - oy}
      >
        <stop offset="0" className="c-sky" />
        <stop offset="1" className="c-skylow" />
      </linearGradient>
      <linearGradient
        id={`${id}-water`}
        gradientUnits="userSpaceOnUse"
        x1="0"
        x2="0"
        y1={WATER - oy}
        y2={H - oy}
      >
        <stop offset="0" className="c-sea" />
        <stop offset="1" className="c-deep" />
      </linearGradient>
      <linearGradient id={`${id}-harbour`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" className="c-sea" />
        <stop offset="1" className="c-deep" />
      </linearGradient>
      <radialGradient id={`${id}-glow`}>
        <stop offset="0" className="c-lamp" stopOpacity="0.9" />
        <stop offset="0.35" className="c-lamp" stopOpacity="0.35" />
        <stop offset="1" className="c-lamp" stopOpacity="0" />
      </radialGradient>
      <radialGradient id={`${id}-pale`}>
        <stop offset="0" className="c-skylow" stopOpacity="0.95" />
        <stop offset="1" className="c-skylow" stopOpacity="0" />
      </radialGradient>
      <linearGradient id={`${id}-beam`} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" className="c-lamp" stopOpacity="0.55" />
        <stop offset="1" className="c-lamp" stopOpacity="0" />
      </linearGradient>
      <linearGradient id={`${id}-uw`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" className="c-deep" />
        <stop offset="0.45" className="c-sea" />
        <stop offset="1" className="c-deep" />
      </linearGradient>
      <linearGradient id={`${id}-shaft`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" className="c-skylow" stopOpacity="0.22" />
        <stop offset="1" className="c-skylow" stopOpacity="0" />
      </linearGradient>
      <linearGradient id={`${id}-sand`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" className="c-sand" />
        <stop offset="1" className="c-sanddark" />
      </linearGradient>
      <radialGradient id={`${id}-mist`}>
        <stop offset="0" className="c-fog" stopOpacity="0.82" />
        <stop offset="0.55" className="c-fog" stopOpacity="0.32" />
        <stop offset="1" className="c-fog" stopOpacity="0" />
      </radialGradient>
      <linearGradient id={`${id}-reflect`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" className="c-lamp" stopOpacity="0.65" />
        <stop offset="0.45" className="c-lamp" stopOpacity="0.28" />
        <stop offset="1" className="c-lamp" stopOpacity="0" />
      </linearGradient>
    </defs>
  );
}

export function FogBand({
  id,
  y,
  rx,
  op,
  drift,
  dur,
  ry = 18,
}: {
  id: string;
  y: number;
  rx: number;
  op: number;
  drift: number;
  dur: number;
  ry?: number;
}) {
  return (
    <ellipse
      cx={W / 2}
      cy={y}
      rx={rx * 1.15}
      ry={ry * 1.35}
      fill={`url(#${id}-mist)`}
      className="lp"
      opacity={op}
      style={lp('w-drift', dur, { '--x0': `${-drift}px`, '--x1': `${drift}px` })}
    />
  );
}

const WING = 'M0 0 q5 -5 10 0 q5 -5 10 0';

export function Gulls({ x, y }: { x: number; y: number }) {
  return (
    <g className="d-only">
      <g className="lp" style={lp('w-drift', 22, { '--x1': '34px', '--y1': '-8px' })}>
        <g transform={`translate(${x} ${y})`}>
          <path
            d={WING}
            className="s-ink lp fb"
            strokeWidth={1.6}
            fill="none"
            strokeLinecap="round"
            style={lp('w-flap', 1.7)}
          />
        </g>
        <g transform={`translate(${x + 26} ${y - 12}) scale(0.8)`}>
          <path
            d={WING}
            className="s-ink lp fb"
            strokeWidth={1.6}
            fill="none"
            strokeLinecap="round"
            style={lp('w-flap', 1.9, {}, 0.4)}
          />
        </g>
      </g>
    </g>
  );
}

/** A soft cloud, by day only, drifting a little. */
export function Cloud({
  x,
  y,
  s,
  drift,
  dur,
  op,
}: {
  x: number;
  y: number;
  s: number;
  drift: number;
  dur: number;
  op: number;
}) {
  return (
    <g className="d-only">
      <g className="lp" style={lp('w-drift', dur, { '--x0': `${-drift}px`, '--x1': `${drift}px` })}>
        <g transform={`translate(${x} ${y}) scale(${s})`} className="f-fog" opacity={op}>
          <ellipse cx={0} cy={0} rx={34} ry={11} />
          <ellipse cx={-18} cy={-4} rx={16} ry={10} />
          <ellipse cx={10} cy={-9} rx={19} ry={13} />
          <ellipse cx={28} cy={-2} rx={13} ry={8} />
        </g>
      </g>
    </g>
  );
}

/** A bottle afloat, bobbing, half under the water. A due one sends out amber rings. */
export function FloatingBottle({
  x,
  y,
  s,
  ring = false,
  i = 0,
}: {
  x: number;
  y: number;
  s: number;
  ring?: boolean;
  i?: number;
}) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      {ring &&
        [0, 1.4].map((dl) => (
          <ellipse
            key={dl}
            cx={0}
            cy={6}
            rx={26}
            ry={5}
            className="s-lamp lp w-ring"
            strokeWidth={2}
            fill="none"
            style={lp('w-ripple', 2.8, {}, dl, true)}
          />
        ))}
      <g
        className="lp"
        style={{
          ...lp(
            'w-bob',
            4.2 + (i % 3) * 0.7,
            { '--r0': '-26deg', '--r1': '-14deg', '--y1': '2.6px' },
            i * 0.5,
          ),
          transformOrigin: '0px 0px',
        }}
      >
        <rect
          x={-9}
          y={-22}
          width={18}
          height={30}
          rx={6}
          className="f-glass s-ink"
          opacity={0.9}
          strokeOpacity={0.5}
          strokeWidth={1.2}
        />
        <rect
          x={-4}
          y={-31}
          width={8}
          height={10}
          rx={2}
          className="f-glass s-ink"
          opacity={0.9}
          strokeOpacity={0.5}
          strokeWidth={1.2}
        />
        <rect x={-3.6} y={-37} width={7.2} height={7} rx={1.5} className="f-cork" />
        <rect x={-5} y={-16} width={10} height={17} rx={2} className="f-paper" opacity={0.95} />
        <path d="M-3 -11 h6 M-3 -7 h6 M-3 -3 h4" className="s-pencil" strokeWidth={0.8} />
        <rect x={5} y={-19} width={2} height={14} rx={1} className="f-shine" />
      </g>
      <rect x={-20} y={5} width={40} height={14} className="f-sea" opacity={0.72} />
      <ellipse
        cx={0}
        cy={5}
        rx={17}
        ry={2.2}
        className="s-skylow lp w-ring"
        strokeWidth={1}
        fill="none"
        style={lp('w-ripple', 3.4, {}, i * 0.6, true)}
      />
    </g>
  );
}

export function Lantern({ id, x, y, r = 30 }: { id: string; x: number; y: number; r?: number }) {
  return (
    <g>
      <circle
        cx={x}
        cy={y + 6}
        r={r}
        fill={`url(#${id}-glow)`}
        className="lp"
        style={lp('w-fade', 2.6, {
          '--o0': 'calc(var(--w-glow) * 0.65)',
          '--o1': 'calc(var(--w-glow) * 0.9)',
        })}
      />
      <g
        className="lp"
        style={{
          ...lp('w-turn', 4.2, { '--r0': '-3deg', '--r1': '3deg' }),
          transformOrigin: `${x}px ${y - 4}px`,
        }}
      >
        <line x1={x} y1={y - 4} x2={x} y2={y} className="s-ink" strokeWidth={1} />
        <path d={`M${x - 4} ${y} h8 l-1 -1.5 h-6 z`} className="f-ink" />
        <rect
          x={x - 3.5}
          y={y + 0.5}
          width={7}
          height={10}
          rx={1.5}
          className="f-lantern s-ink"
          strokeWidth={1}
        />
        <rect x={x - 4} y={y + 10} width={8} height={1.8} className="f-ink" />
      </g>
    </g>
  );
}

export function Cat({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`} className="f-ink">
      <ellipse
        cx={10}
        cy={0}
        rx={11}
        ry={6.5}
        className="lp"
        style={{ ...lp('w-breathe', 2.4), transformOrigin: '10px 6px' }}
      />
      <circle cx={0} cy={-1} r={5} />
      <path d="M-3.6 -4.4 L-2.6 -9.4 L0.6 -5.4 Z M1.4 -5.6 L4.2 -9.4 L5 -4.2 Z" />
      <path
        d="M20 2 q7 1 3 5.5 q-6 2.5 -16 0.5"
        className="s-ink"
        strokeWidth={3}
        fill="none"
        strokeLinecap="round"
      />
    </g>
  );
}

/** A window: warm and lit from dusk, pale by day. A cold one stays pale. */
export function Window({
  id,
  x,
  y,
  w,
  h,
  cold = false,
  glowR = 22,
}: {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  cold?: boolean;
  glowR?: number;
}) {
  return (
    <g>
      {!cold && (
        <circle
          cx={x + w / 2}
          cy={y + h / 2}
          r={glowR}
          fill={`url(#${id}-glow)`}
          className="lit-only lp"
          style={lp('w-fade', 3 + (x % 3), {
            '--o0': 'calc(var(--w-glow) * 0.45)',
            '--o1': 'calc(var(--w-glow) * 0.7)',
          })}
        />
      )}
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={1}
        className={cold ? 'f-skylow' : 'f-win'}
        opacity={cold ? 0.5 : undefined}
      />
    </g>
  );
}

export function Stars({ pts }: { pts: number[][] }) {
  return (
    <g className="n-only">
      {pts.map(([x, y], i) => (
        <circle
          key={i}
          cx={x}
          cy={y}
          r={i % 4 === 0 ? 1.3 : 0.9}
          className="f-paper lp"
          style={lp('w-fade', 3 + (i % 4), { '--o0': 0.2, '--o1': 0.75 }, i * 0.37)}
        />
      ))}
    </g>
  );
}

export function Snow({
  n,
  top,
  span,
  seed = 1,
  bleedX = 0,
}: {
  n: number;
  top: number;
  span: number;
  seed?: number;
  bleedX?: number;
}) {
  const width = Math.max(370, W + bleedX * 2 - 20);
  return (
    <g>
      {Array.from({ length: n }, (_, i) => (
        <circle
          key={i}
          cx={((i * 73 * seed + 17) % width) - bleedX + 10}
          cy={top + ((i * 131 + seed * 29) % span)}
          r={0.7 + (i % 3) * 0.45}
          className="f-line lp snow"
          style={lp('w-fall', 15 + (i % 5) * 3, {}, i * 0.55, true)}
        />
      ))}
    </g>
  );
}

export function Crab({ x, y, s = 1 }: { x: number; y: number; s?: number }) {
  return (
    <g className="lp" style={lp('w-drift', 9, { '--x1': '46px' })}>
      <g transform={`translate(${x} ${y}) scale(${s})`} className="f-ink">
        <ellipse cx={0} cy={0} rx={9} ry={5.5} />
        <path
          d="M-8 -2 L-14 -8 L-17 -5 M8 -2 L14 -8 L17 -5"
          className="s-ink"
          strokeWidth={1.6}
          fill="none"
          strokeLinecap="round"
        />
        <circle cx={-17} cy={-6} r={2.6} />
        <circle cx={17} cy={-6} r={2.6} />
        <path
          d="M-6 3 l-5 5 M-2 4 l-3 6 M2 4 l3 6 M6 3 l5 5"
          className="s-ink"
          strokeWidth={1.2}
          strokeLinecap="round"
        />
      </g>
    </g>
  );
}

export function Kelp({ x, h, phase, lean = 1 }: { x: number; h: number; phase: number; lean?: number }) {
  const segs = Math.max(3, Math.round(h / 70));
  let d = `M${x} ${H}`;
  const leaves: number[][] = [];
  for (let k = 1; k <= segs; k++) {
    const y = H - (h * k) / segs;
    const cx = x + (k % 2 === 0 ? -16 : 16) * lean;
    const ex = x + (k % 2 === 0 ? 6 : -6) * lean;
    d += ` Q${cx} ${y + h / segs / 2} ${ex} ${y}`;
    leaves.push([ex, y, k % 2 === 0 ? 1 : -1]);
  }
  return (
    <g
      className="lp"
      style={{
        ...lp('w-turn', 6.5 + phase, { '--r0': '-2.4deg', '--r1': '2.4deg' }, phase),
        transformOrigin: `${x}px ${H}px`,
      }}
    >
      <path d={d} className="s-kelp" strokeWidth={5} fill="none" strokeLinecap="round" />
      {leaves.map(([lx, ly, dir], i) => (
        <ellipse
          key={i}
          cx={lx + dir * 11}
          cy={ly + 8}
          rx={13}
          ry={4.5}
          className="f-kelp"
          transform={`rotate(${dir * 28} ${lx + dir * 11} ${ly + 8})`}
        />
      ))}
    </g>
  );
}

/** Light falling into the water, by day only. */
export function Shafts({ id }: { id: string }) {
  return (
    <g className="d-only">
      {[
        [40, 90, 150, 520],
        [170, 210, 270, 640],
        [300, 330, 400, 560],
      ].map(([a, b, c, len], k) => (
        <path
          key={k}
          d={`M${a} 0 L${b} 0 L${c + 30} ${len} L${c - 40} ${len} Z`}
          fill={`url(#${id}-shaft)`}
          className="lp"
          style={lp('w-fade', 5 + k * 1.3, { '--o0': 0.35, '--o1': 0.8 }, k * 0.9)}
        />
      ))}
    </g>
  );
}

/** Thin glints on the water. */
export function Glints({ rows, o1 = 0.4 }: { rows: number[][]; o1?: number }) {
  return (
    <g>
      {rows.map(([x, y, w], i) => (
        <rect
          key={i}
          x={x}
          y={y}
          width={w}
          height={1.4}
          rx={0.7}
          className="f-skylow lp"
          style={lp('w-fade', 3.2 + (i % 3), { '--o0': 0.06, '--o1': o1 }, i * 0.7)}
        />
      ))}
    </g>
  );
}
