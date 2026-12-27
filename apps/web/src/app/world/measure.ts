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

export type MeasureCanvasRequest = { width: number; height: number; dpr: number };
export type MeasureCanvasReturn = { serial: number; width: number; height: number; dpr: number };
export type MeasureCanvasObservation = {
  requested: MeasureCanvasRequest;
  applied: MeasureCanvasReturn | null;
};

export type MeasureRow = {
  label: string;
  /** `null` when this device never draws that part, so there is nothing to time. */
  timing: { samples: number; p50: number | null; p95: number | null } | null;
  canvas?: MeasureCanvasReturn;
};

export type MeasureProgress = { step: number; settling: boolean; secondsLeft: number };

export type MeasureFailure = {
  reason: string;
  step: number;
  phase: 'applying' | 'settling' | 'timing';
  rows: MeasureRow[];
  renderReturns: number;
};

export type MeasureHooks = {
  /** Turn one part off, or everything back on with `null`. */
  apply: (off: MeasureSwitch | null) => void;
  supports: (off: MeasureSwitch) => boolean;
  /** Count of real renderer calls that returned, not a presentation/GPU fence. */
  readFrame: () => number;
  /** Backing attributes captured after the renderer return carrying this serial. */
  readCanvas: () => MeasureCanvasObservation;
  onProgress: (progress: MeasureProgress) => void;
  onDone: (rows: MeasureRow[]) => void;
  onFailure: (failure: MeasureFailure) => void;
  timing?: typeof TIMING;
};

const STALL_MS = 12_000;
const STEP_GRACE_MS = 20_000;

const failureMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Runs every step once; an independent watchdog also catches missing render callbacks. */
export function runMeasure(hooks: MeasureHooks) {
  const { apply, supports, readFrame, readCanvas, onProgress, onDone, onFailure, timing = TIMING } = hooks;
  const rows: MeasureRow[] = [];
  let step = 0;
  let callbackId = 0;
  let watchdog: ReturnType<typeof setInterval> | undefined;
  let active = true;
  let phase: MeasureFailure['phase'] = 'applying';
  let stepWall = performance.now();
  let lastRenderWall = stepWall;
  let lastCount = 0;
  let stepCount = 0;
  let startedAt: number | undefined;
  let sampleFrom: number | undefined;
  let previous = 0;
  let settleFrames = 0;
  let intervals: number[] = [];

  function cancel() {
    active = false;
    cancelAnimationFrame(callbackId);
    if (watchdog !== undefined) clearInterval(watchdog);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  }

  function abort(reason: string) {
    if (!active) return;
    cancel();
    onFailure({ reason, step, phase, rows: [...rows], renderReturns: Math.max(0, lastCount - stepCount) });
  }

  function onVisibilityChange() {
    if (document.hidden) abort('Page hidden');
  }

  function checkDeadline() {
    if (!active) return false;
    if (document.hidden) {
      abort('Page hidden');
      return false;
    }
    const now = performance.now();
    if (now - lastRenderWall >= STALL_MS) {
      abort('No new renderer return for 12 seconds');
      return false;
    }
    if (now - stepWall >= timing.settleMs + timing.sampleMs + STEP_GRACE_MS) {
      abort('Step exceeded its time limit');
      return false;
    }
    return true;
  }

  function validateCanvas(count: number) {
    const { requested, applied } = readCanvas();
    const width = Math.floor(requested.width * requested.dpr);
    const height = Math.floor(requested.height * requested.dpr);
    if (!applied || applied.serial !== count)
      throw new Error('No backing size observation for this renderer return');
    if (applied.dpr !== requested.dpr || applied.width !== width || applied.height !== height) {
      throw new Error(
        `Canvas backing mismatch: requested DPR ${requested.dpr}, ${width}x${height}; applied DPR ${applied.dpr}, ${applied.width}x${applied.height}`,
      );
    }
    return applied;
  }

  function guard(action: () => void) {
    try {
      action();
    } catch (error) {
      abort(failureMessage(error));
    }
  }

  /** Moves to the next supported step. Publish the new step before applying it. */
  function advance() {
    for (; step < MEASURE_STEPS.length; step++) {
      const { label, off } = MEASURE_STEPS[step]!;
      phase = 'applying';
      stepWall = lastRenderWall = performance.now();
      stepCount = lastCount;
      stepCount = lastCount = readFrame();
      if (off && !supports(off)) {
        rows.push({ label, timing: null });
        continue;
      }
      onProgress({ step, settling: true, secondsLeft: Math.ceil(timing.settleMs / 1000) });
      apply(off);
      phase = 'settling';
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
    if (!checkDeadline()) return;
    guard(() => {
      const count = readFrame();
      if (count < lastCount) throw new Error('Renderer counter reset');
      // Independent browser animation callbacks are not evidence the scene drew.
      if (count > lastCount) {
        lastCount = count;
        lastRenderWall = performance.now();
        startedAt ??= at;
        if (sampleFrom === undefined) {
          const left = timing.settleMs - (at - startedAt);
          if (left > 0 || ++settleFrames < timing.settleFrames) {
            onProgress({ step, settling: true, secondsLeft: Math.max(0, Math.ceil(left / 1000)) });
          } else {
            // A queued DPR application is allowed during settling, never in a measured row.
            validateCanvas(count);
            phase = 'timing';
            sampleFrom = previous = at;
          }
        } else {
          const canvas = validateCanvas(count);
          intervals.push(at - previous);
          previous = at;
          const left = timing.sampleMs - (at - sampleFrom);
          if (left > 0) {
            onProgress({ step, settling: false, secondsLeft: Math.ceil(left / 1000) });
          } else {
            const { samples, p50, p95 } = summarizeIntervals(intervals);
            rows.push({ label: MEASURE_STEPS[step]!.label, timing: { samples, p50, p95 }, canvas });
            step++;
            if (!advance()) return;
          }
        }
      }
      if (active) callbackId = requestAnimationFrame(frame);
    });
  }

  document.addEventListener('visibilitychange', onVisibilityChange);
  watchdog = setInterval(checkDeadline, 1000);
  if (document.hidden) onVisibilityChange();
  else
    guard(() => {
      if (advance()) callbackId = requestAnimationFrame(frame);
    });
  return { cancel, abort };
}

export const formatMs = (ms: number | null) => (ms === null ? '–' : ms.toFixed(1));

function appliedBackingLine(rows: MeasureRow[]) {
  const sizes = [
    ...new Set(
      rows.flatMap(({ canvas }) =>
        canvas ? [`applied DPR ${canvas.dpr}, backing ${canvas.width}x${canvas.height}`] : [],
      ),
    ),
  ];
  return sizes.length ? [`Timed rows: ${sizes.join('; ')}`] : [];
}

function formatRows(rows: MeasureRow[]) {
  return rows.map(({ label, timing }) =>
    timing
      ? `${label}: ${formatMs(timing.p50)} / ${formatMs(timing.p95)} (${timing.samples} observed intervals)`
      : `${label}: not drawn on this device`,
  );
}

/** Plain text for the Copy button. */
export function formatMeasureReport(rows: MeasureRow[], context: string) {
  return [
    'WaterLine speed test',
    context,
    ...appliedBackingLine(rows),
    'p50 / p95 ms between browser callbacks observing new renderer returns, not GPU presentation',
    ...formatRows(rows),
  ].join('\n');
}

/** A partial run is always marked invalid; completed rows are context for debugging only. */
export function formatMeasureFailure(failure: MeasureFailure, context: string) {
  const label = MEASURE_STEPS[failure.step]?.label ?? 'Unknown step';
  return [
    'WaterLine speed test — INCOMPLETE (invalid benchmark)',
    context,
    `Step ${failure.step + 1}: ${label} · ${failure.phase}`,
    `Reason: ${failure.reason}`,
    `Renderer returns in this step: ${failure.renderReturns}`,
    failure.rows.length ? 'Completed rows (diagnostic only):' : 'No completed rows.',
    ...appliedBackingLine(failure.rows),
    ...formatRows(failure.rows),
  ].join('\n');
}
