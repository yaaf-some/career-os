const MINUTE_MS = 60_000;
const CAPTURE_MS = 10 * MINUTE_MS;
const FRAME_BUDGET_MS = 1000 / 30;

export function summarizeIntervals(intervals: number[]) {
  const sorted = [...intervals].sort((a, b) => a - b);
  const percentile = (p: number) => sorted[Math.ceil(sorted.length * p) - 1] ?? null;
  return {
    samples: sorted.length,
    p50: percentile(0.5),
    p95: percentile(0.95),
    missed: sorted.reduce((missed, ms) => missed + Math.max(0, Math.round(ms / FRAME_BUDGET_MS) - 1), 0),
  };
}

export type FrameCaptureReport = {
  first: ReturnType<typeof summarizeIntervals>;
  last: ReturnType<typeof summarizeIntervals>;
  backends: string[];
  resumes: number;
  slowestResumeMs: number | null;
};

/** Measure browser animation callbacks and exclude time spent in the background. */
export function captureFrameIntervals(
  getBackend: () => string,
  onComplete: (report: FrameCaptureReport) => void,
) {
  const first: number[] = [];
  const last: number[] = [];
  const backends = new Set<string>();
  let activeMs = 0;
  let visibleSince = performance.now();
  let previousFrame: number | undefined;
  let resumeAt: number | undefined;
  let resumeCount = 0;
  let slowestResumeMs: number | null = null;
  let callbackId = 0;

  function cancel() {
    cancelAnimationFrame(callbackId);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  }

  function sample(timestamp: number) {
    if (document.hidden) return;

    const now = performance.now();
    const elapsed = activeMs + now - visibleSince;
    backends.add(getBackend());
    if (resumeAt !== undefined) {
      resumeCount++;
      slowestResumeMs = Math.max(slowestResumeMs ?? 0, now - resumeAt);
      resumeAt = undefined;
    }

    if (previousFrame !== undefined) {
      const interval = timestamp - previousFrame;
      if (elapsed <= MINUTE_MS) first.push(interval);
      if (elapsed > CAPTURE_MS - MINUTE_MS) last.push(interval);
    }
    previousFrame = timestamp;

    if (elapsed < CAPTURE_MS) {
      callbackId = requestAnimationFrame(sample);
      return;
    }
    cancel();
    onComplete({
      first: summarizeIntervals(first),
      last: summarizeIntervals(last),
      backends: [...backends],
      resumes: resumeCount,
      slowestResumeMs,
    });
  }

  function onVisibilityChange() {
    const now = performance.now();
    previousFrame = undefined;
    if (document.hidden) {
      activeMs += now - visibleSince;
      cancelAnimationFrame(callbackId);
      return;
    }

    visibleSince = now;
    resumeAt = now;
    callbackId = requestAnimationFrame(sample);
  }

  document.addEventListener('visibilitychange', onVisibilityChange);
  if (!document.hidden) callbackId = requestAnimationFrame(sample);
  return cancel;
}
