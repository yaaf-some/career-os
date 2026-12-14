import type { CSSProperties } from 'react';
import { type Job, useFit } from '@/api/api';
import { Crab, Defs, Kelp, lp, Shafts, svgBox, useSvgIds } from './art';
import { H, NEAR_SLOTS, pxToSvgX, pxToSvgY, type Slot, stoneOf, type ViewportFit, W } from './scene';

const SCHOOL = [
  [0, 720],
  [16, 712],
  [14, 730],
  [30, 722],
  [-14, 726],
];
const SMALL_FISH = 'M0 0 c4 -4 12 -4 16 0 c-4 4 -12 4 -16 0 Z M16 0 l5 -3 l0 6 Z';

interface ShallowsProps {
  fit: ViewportFit;
  near: Job[];
  total: number;
  /** A touch on a job or its stone shows the job as the wet note. */
  onStone: (job: Job) => void;
}

const place = (j: Job) => [j.company, j.location].filter(Boolean).join(' · ');

/** A job floating just under your line, a role-only tag over the stone that holds it down. */
function Near({
  job,
  left,
  top,
  width,
  onStone,
}: {
  job: Job;
  left: number;
  top: number;
  width: number;
  onStone: ShallowsProps['onStone'];
}) {
  const fit = useFit(job.id);
  const stone = stoneOf(fit.data);
  const label = fit.isPending
    ? 'Reading what holds it'
    : stone
      ? `${stone.skill} holds it under`
      : 'Nothing found holding it';
  return (
    <button
      type="button"
      className="w-near"
      style={{ left, top, width } as CSSProperties}
      onClick={() => onStone(job)}
    >
      <span className="w-float-card w-near-tag">
        <span className="w-float-role">{job.title}</span>
      </span>
      {/* The requirement is inked on the stone, small; the wet note has the rest. */}
      <span className="w-stone" data-found={stone ? 'yes' : 'no'}>
        {stone && <span className="w-stone-ink">{stone.skill}</span>}
      </span>{' '}
      {/* The visible words are the name (WCAG 2.5.3); the hidden ones only add where it is and what holds it. */}
      <span className="vh">
        {place(job) ? `at ${place(job)}. ` : ''}
        {label}.
      </span>
    </button>
  );
}

/** The Shallows: openings just under your line, each held down by the stone that keeps it there. */
export function Shallows({ fit, near, total, onStone }: ShallowsProps) {
  const { id, url } = useSvgIds();
  const box = svgBox(fit);
  const rightX = box.x0 + box.fullW;
  const bottomY = box.y0 + box.fullH;
  const cardW = Math.round((fit.colW - 52) / 2);
  const rectFor = (slot: Slot) => ({
    left: slot.side === 'L' ? fit.colOx + 16 : fit.colOx + Math.round(fit.colW / 2) + 10,
    top: Math.round(slot.y * fit.sy),
  });

  return (
    <>
      <svg viewBox={box.viewBox} className="w-art" aria-hidden="true">
        <Defs id={id} />
        <rect x={box.x0} y={box.y0} width={box.fullW} height={box.fullH} fill={url('uw')} />
        <Shafts id={id} />
        <Kelp x={18} h={560} phase={0} />
        <Kelp x={44} h={420} phase={1.2} lean={-1} />
        <Kelp x={360} h={600} phase={0.6} lean={-1} />
        <Kelp x={384} h={380} phase={1.8} />
        <Kelp x={150} h={150} phase={0.9} />
        <Kelp x={250} h={180} phase={1.5} lean={-1} />

        <g className="lp" style={lp('w-drift', 40, { '--x0': '-120px', '--x1': '520px' }, 0, true)}>
          {SCHOOL.map(([dx, y], i) => (
            <path
              key={i}
              d={SMALL_FISH}
              transform={`translate(${dx} ${y})`}
              className="f-ink"
              opacity={0.4}
            />
          ))}
        </g>
        {[0, 1, 2, 3].map((k) => (
          <circle
            key={k}
            cx={30 + k * 110}
            cy={800}
            r={2.2 + (k % 2)}
            className="s-line lp"
            strokeWidth={0.8}
            fill="none"
            style={lp('w-rise', 7 + k, {}, k * 1.7, true)}
          />
        ))}
        <path
          d={`M${box.x0} ${H - 26} L0 ${H - 26} Q120 ${H - 40} 220 ${H - 30} T${W} ${H - 34} L${rightX} ${H - 34} L${rightX} ${bottomY} L${box.x0} ${bottomY} Z`}
          className="f-floor"
          opacity={0.45}
        />
        <Crab x={300} y={H - 40} s={0.8} />

        {near.map((j, i) => {
          const { left, top } = rectFor(NEAR_SLOTS[i]);
          const cx = pxToSvgX(fit, left + cardW / 2);
          // The tag hangs from your line; a thread runs from it down to the stone's top.
          const lineTopY = pxToSvgY(fit, top + 52);
          const stoneTopY = pxToSvgY(fit, top + 86);
          return (
            <g key={j.id}>
              <line
                x1={cx}
                y1={lineTopY}
                x2={cx}
                y2={stoneTopY}
                className="s-line"
                strokeWidth={1}
                opacity={0.7}
              />
            </g>
          );
        })}
      </svg>

      {near.map((j, i) => {
        const { left, top } = rectFor(NEAR_SLOTS[i]);
        return <Near key={j.id} job={j} left={left} top={top} width={cardW} onStone={onStone} />;
      })}
      {total > near.length && (
        <p className="w-below light" style={{ top: Math.round(730 * fit.sy) }}>
          {total - near.length} more further down
        </p>
      )}
    </>
  );
}
