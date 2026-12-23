/**
 * The `?measure` speed test (S9-02): one run turns each costly part of the scene off in turn and
 * times the frames with it off. These are animation callbacks, not GPU presentation times, so a
 * phone holding 60 fps reads about 16.7 ms on every row. Pure TypeScript, no `three` imports.
 */
import { summarizeIntervals } from './frameCapture';

export type MeasureSwitch = 'sea' | 'sky' | 'far' | 'cliffs' | 'smoothing' | 'shadows' | 'glow';

export const MEASURE_STEPS: ReadonlyArray<{ label: string; off: MeasureSwitch | null }> = [
  { label: 'Everything on', off: null },
  { label: 'Sea detail off', off: 'sea' },
  { label: 'Sky and mist off', off: 'sky' },
  { label: 'Far places off', off: 'far' },
  { label: 'Cliffs off', off: 'cliffs' },
  { label: 'Edge smoothing off', off: 'smoothing' },
  { label: 'Shadows off', off: 'shadows' },
  { label: 'Glow off', off: 'glow' },
  { label: 'Everything on again', off: null },
];

/** Each switch rebuilds shaders, so the first frames after it are left out. */
export const SETTLE_MS = 3000;
const SETTLE_FRAMES = 30;
export const SAMPLE_MS = 20_000;
const TIMING = { settleMs: SETTLE_MS, settleFrames: SETTLE_FRAMES, sampleMs: SAMPLE_MS };
/** `?measure=quick`: the browser test walks every switch without waiting minutes. Not for numbers. */
export const QUICK_TIMING = { settleMs: 200, settleFrames: 2, sampleMs: 500 };

export type MeasureRow = {
  label: string;
  /** `null` when this device never draws that part, so there is nothing to time. */
  timing: { samples: number; p50: number | null; p95: number | null } | null;
};

export type MeasureProgress = { step: number; settling: boolean; secondsLeft: number };

export type MeasureHooks = {
  /** Turn one part off, or everything back on with `null`. */
  apply: (off: MeasureSwitch | null) => void;
  supports: (off: MeasureSwitch) => boolean;
  onProgress: (progress: MeasureProgress) => void;
  onDone: (rows: MeasureRow[]) => void;
  /** The page was hidden: frames stop, so the run cannot be finished. */
  onHidden: () => void;
  timing?: typeof TIMING;
};

/** Runs every step once and returns a cancel function. Ending the run in the scene is the caller's. */
export function runMeasure(hooks: MeasureHooks) {
  const { apply, supports, onProgress, onDone, onHidden, timing = TIMING } = hooks;
  const rows: MeasureRow[] = [];
  let step = -1;
  let callbackId = 0;
  let startedAt: number | undefined;
  let sampleFrom: number | undefined;
  let previous = 0;
  let settleFrames = 0;
  let intervals: number[] = [];

  function cancel() {
    cancelAnimationFrame(callbackId);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  }

  function onVisibilityChange() {
    if (!document.hidden) return;
    cancel();
    onHidden();
  }

  /** Moves to the next step this device draws; reports the run when there is none left. */
  function advance() {
    for (step++; step < MEASURE_STEPS.length; step++) {
      const { label, off } = MEASURE_STEPS[step]!;
      if (off && !supports(off)) {
        rows.push({ label, timing: null });
        continue;
      }
      apply(off);
      startedAt = undefined;
      sampleFrom = undefined;
      settleFrames = 0;
      intervals = [];
      return true;
    }
    cancel();
    onDone(rows);
    return false;
  }

  function frame(at: number) {
    startedAt ??= at;
    if (sampleFrom === undefined) {
      const left = timing.settleMs - (at - startedAt);
      if (left > 0 || ++settleFrames < timing.settleFrames) {
        onProgress({ step, settling: true, secondsLeft: Math.max(0, Math.ceil(left / 1000)) });
      } else {
        sampleFrom = at;
        previous = at;
      }
    } else {
      intervals.push(at - previous);
      previous = at;
      const left = timing.sampleMs - (at - sampleFrom);
      if (left > 0) {
        onProgress({ step, settling: false, secondsLeft: Math.ceil(left / 1000) });
      } else {
        const { samples, p50, p95 } = summarizeIntervals(intervals);
        rows.push({ label: MEASURE_STEPS[step]!.label, timing: { samples, p50, p95 } });
        if (!advance()) return;
      }
    }
    callbackId = requestAnimationFrame(frame);
  }

  document.addEventListener('visibilitychange', onVisibilityChange);
  if (document.hidden) onVisibilityChange();
  else if (advance()) callbackId = requestAnimationFrame(frame);
  return cancel;
}

export const formatMs = (ms: number | null) => (ms === null ? '–' : ms.toFixed(1));

/** Plain text for the Copy button. */
export function formatMeasureReport(rows: MeasureRow[], context: string) {
  const lines = rows.map(({ label, timing }) =>
    timing
      ? `${label}: ${formatMs(timing.p50)} / ${formatMs(timing.p95)} (${timing.samples} frames)`
      : `${label}: not drawn on this device`,
  );
  return ['WaterLine speed test', context, 'p50 / p95 ms per frame, lower is faster', ...lines].join('\n');
}
