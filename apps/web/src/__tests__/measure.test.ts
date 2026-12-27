/** The `?measure` speed test (S9-02). */
import { expect, it, vi } from 'vitest';
import { formatMeasureReport, MEASURE_STEPS, type MeasureRow, runMeasure } from '@/app/world/measure';
import { createMeasureSwitches } from '@/app/world/stage/measureSwitches';

function drive(
  supports: (off: string) => boolean,
  observe?: (serial: number) => { serial: number; width: number; height: number; dpr: number } | null,
  requested = { width: 390, height: 844, dpr: 2 },
) {
  let callback: FrameRequestCallback | undefined;
  const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((next) => {
    callback = next;
    return 1;
  });
  const cancelFrame = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {
    callback = undefined;
  });
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const applied: Array<string | null> = [];
  const done = vi.fn<(rows: MeasureRow[]) => void>();
  const stopped = vi.fn();
  let count = 0;
  const cancel = runMeasure({
    apply: (off) => applied.push(off),
    supports,
    onProgress: () => {},
    onDone: done,
    readFrame: () => count,
    readCanvas: () => ({
      requested,
      applied: observe ? observe(count) : { serial: count, width: 780, height: 1688, dpr: 2 },
    }),
    onFailure: stopped,
  });
  return {
    applied,
    done,
    stopped,
    /** Plays frames `ms` apart until the run ends. */
    play(ms: number) {
      for (let at = 0; callback && at < 600_000; at += ms) {
        const next = callback;
        callback = undefined;
        count++;
        next(at);
      }
    },
    hide() {
      hidden.mockReturnValue(true);
      document.dispatchEvent(new Event('visibilitychange'));
    },
    running: () => callback !== undefined,
    restore() {
      cancel.cancel();
      request.mockRestore();
      cancelFrame.mockRestore();
      hidden.mockRestore();
    },
  };
}

it('turns each part off in turn and times 20 seconds of frames for every one', () => {
  const run = drive(() => true);
  try {
    run.play(20);
    expect(run.applied).toEqual(MEASURE_STEPS.map((step) => step.off));
    expect(run.done).toHaveBeenCalledTimes(1);
    const rows = run.done.mock.calls[0]![0];
    expect(rows).toHaveLength(MEASURE_STEPS.length);
    for (const row of rows) expect(row.timing).toEqual({ samples: 1000, p50: 20, p95: 20 });
  } finally {
    run.restore();
  }
});

it('rejects wrong applied DPR even while render returns advance', () => {
  const run = drive(
    () => true,
    (serial) => ({ serial, width: 585, height: 1266, dpr: 1.5 }),
  );
  try {
    run.play(20);
    expect(run.done).not.toHaveBeenCalled();
    expect(run.stopped.mock.calls[0]?.[0]).toMatchObject({
      step: 0,
      phase: 'settling',
      reason: 'Canvas backing mismatch: requested DPR 2, 780x1688; applied DPR 1.5, 585x1266',
    });
  } finally {
    run.restore();
  }
});

it('allows the requested-to-applied transition during settling, and records actual dimensions', () => {
  const run = drive(
    () => true,
    (serial) =>
      serial < 5 ? { serial, width: 390, height: 844, dpr: 1 } : { serial, width: 780, height: 1688, dpr: 2 },
  );
  try {
    run.play(20);
    expect(run.stopped).not.toHaveBeenCalled();
    expect(run.done).toHaveBeenCalledTimes(1);
    const rows = run.done.mock.calls[0]?.[0] ?? [];
    expect(rows).toHaveLength(MEASURE_STEPS.length);
    expect(rows[0]?.canvas).toMatchObject({ dpr: 2, width: 780, height: 1688 });
    expect(formatMeasureReport(rows, 'Requested DPR 2')).toContain('applied DPR 2, backing 780x1688');
  } finally {
    run.restore();
  }
});

it('rejects a backing change during timing even if applied DPR is still correct', () => {
  const run = drive(
    () => true,
    (serial) => ({ serial, width: serial < 200 ? 780 : 779, height: 1688, dpr: 2 }),
  );
  try {
    run.play(20);
    expect(run.done).not.toHaveBeenCalled();
    expect(run.stopped.mock.calls[0]?.[0]).toMatchObject({
      step: 0,
      phase: 'timing',
      reason: 'Canvas backing mismatch: requested DPR 2, 780x1688; applied DPR 2, 779x1688',
    });
  } finally {
    run.restore();
  }
});

it('accepts fractional DPR with Three’s exact floor rounding of odd logical dimensions', () => {
  const run = drive(
    () => true,
    (serial) => ({ serial, width: 603, height: 1021, dpr: 1.5 }),
    { width: 402, height: 681, dpr: 1.5 },
  );
  try {
    run.play(20);
    expect(run.stopped).not.toHaveBeenCalled();
    expect(run.done.mock.calls[0]?.[0][0]?.canvas).toMatchObject({ width: 603, height: 1021, dpr: 1.5 });
  } finally {
    run.restore();
  }
});

it('rejects a stale backing observation from a previous renderer return', () => {
  const run = drive(
    () => true,
    (serial) => ({ serial: serial - 1, width: 780, height: 1688, dpr: 2 }),
  );
  try {
    run.play(20);
    expect(run.done).not.toHaveBeenCalled();
    expect(run.stopped.mock.calls[0]?.[0]).toMatchObject({
      reason: 'No backing size observation for this renderer return',
    });
  } finally {
    run.restore();
  }
});

it('marks a part this device never draws instead of timing it', () => {
  const run = drive((off) => off !== 'shadows');
  try {
    run.play(20);
    expect(run.applied).not.toContain('shadows');
    const report = formatMeasureReport(run.done.mock.calls[0]![0], 'WebGL 2');
    expect(report).toContain('Shadows off: not drawn on this device');
    expect(report).toContain('Everything on: 20.0 / 20.0 (1000 observed intervals)');
  } finally {
    run.restore();
  }
});

it('stops without a report when the page is hidden', () => {
  const run = drive(() => true);
  try {
    run.hide();
    expect(run.stopped).toHaveBeenCalledTimes(1);
    expect(run.done).not.toHaveBeenCalled();
    expect(run.running()).toBe(false);
  } finally {
    run.restore();
  }
});

/** Just enough of a scene object: tests outside `stage/` may not import `three`. */
type Visitable = { traverse: (visit: (o: unknown) => void) => void };

function node(userData: Record<string, string> = {}, children: Visitable[] = []) {
  let layer = 0;
  const self = {
    userData,
    layers: {
      set: (next: number) => {
        layer = next;
      },
    },
    drawn: () => layer === 0,
    traverse(visit: (o: unknown) => void): void {
      visit(self);
      for (const child of children) child.traverse(visit);
    },
  };
  return self;
}

it('hides marked scenery from the camera and puts everything back', () => {
  const rock = node();
  const cliffs = node({ measure: 'cliffs' }, [rock]);
  const seaMaterial = {};
  const sea = Object.assign(node(), { material: seaMaterial as unknown });
  const scene = Object.assign(node({}, [sea, cliffs]), { fogNode: null });
  const sun = { castShadow: true };
  const setFeatures = vi.fn();
  const switches = createMeasureSwitches({
    scene,
    sea,
    sun,
    pipeline: { pipeline: {}, setFeatures },
  } as unknown as Parameters<typeof createMeasureSwitches>[0]);

  switches.apply('cliffs');
  expect(rock.drawn()).toBe(false);
  expect(sea.drawn()).toBe(true);
  switches.apply('sea');
  expect(rock.drawn()).toBe(true);
  expect(sea.material).not.toBe(seaMaterial);
  switches.apply('shadows');
  expect(sea.material).toBe(seaMaterial);
  expect(sun.castShadow).toBe(false);
  switches.apply('glow');
  expect(setFeatures).toHaveBeenLastCalledWith({ smoothing: true, glow: false });
  switches.apply(null);
  expect(sun.castShadow).toBe(true);
  expect(setFeatures).toHaveBeenLastCalledWith({ smoothing: true, glow: true });
  switches.dispose();
});

/** Independent monotonic wall clock and renderer returns, both controlled. */
function faultRun(fault: 'apply' | 'raf' | 'renderer' | 'deadline' | 'replaced' | 'hidden') {
  vi.useFakeTimers({ toFake: ['performance', 'setInterval', 'clearInterval'] });
  let callback: FrameRequestCallback | undefined;
  const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((next) => {
    callback = next;
    return 1;
  });
  const cancelled = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {
    callback = undefined;
  });
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  let count = 0;
  let sky = false;
  const failed = vi.fn();
  const done = vi.fn();
  const run = runMeasure({
    timing: { settleMs: 10, settleFrames: 1, sampleMs: 30 },
    apply: (off) => {
      sky = off === 'sky';
      if (sky && fault === 'apply') throw new Error('shader variant failed');
    },
    readFrame: () => {
      if (sky && fault === 'replaced') throw new Error('Renderer replaced');
      return count;
    },
    readCanvas: () => ({
      requested: { width: 390, height: 844, dpr: 2 },
      applied: { serial: count, width: 780, height: 1688, dpr: 2 },
    }),
    supports: () => true,
    onProgress: () => {},
    onDone: done,
    onFailure: failed,
  });
  let at = 0;
  const frame = (increment = true, advance = true, wall = 10) => {
    vi.advanceTimersByTime(wall);
    const next = callback;
    callback = undefined;
    if (increment) count++;
    if (advance) at += wall;
    next?.(at);
  };
  try {
    // Complete the preceding two real steps, then stop only the requested resource.
    for (let i = 0; i < 100 && !sky && callback; i++) frame();
    expect(sky).toBe(true);
    if (fault === 'raf') vi.advanceTimersByTime(15_000);
    if (fault === 'hidden') {
      hidden.mockReturnValue(true);
      document.dispatchEvent(new Event('visibilitychange'));
    }
    if (fault === 'replaced') frame();
    if (fault === 'renderer') for (let i = 0; i < 15 && callback; i++) frame(false, true, 1000);
    if (fault === 'deadline') for (let i = 0; i < 25 && callback; i++) frame(true, false, 1000);
    expect(done).not.toHaveBeenCalled();
    expect(failed).toHaveBeenCalledTimes(1);
    expect(failed.mock.calls[0]?.[0]).toMatchObject({
      step: 2,
      rows: [
        expect.objectContaining({ label: 'Everything on' }),
        expect.objectContaining({ label: 'Sea detail off' }),
      ],
    });
    expect(callback).toBeUndefined();
    vi.advanceTimersByTime(60_000);
    expect(failed).toHaveBeenCalledTimes(1);
    return failed.mock.calls[0]?.[0];
  } finally {
    run.cancel();
    request.mockRestore();
    cancelled.mockRestore();
    hidden.mockRestore();
    vi.useRealTimers();
  }
}

it.each([
  ['apply', 'shader variant failed', 'applying'],
  ['raf', 'No new renderer return for 12 seconds', 'settling'],
  ['renderer', 'No new renderer return for 12 seconds', 'settling'],
  ['deadline', 'Step exceeded its time limit', 'settling'],
  ['replaced', 'Renderer replaced', 'settling'],
  ['hidden', 'Page hidden', 'settling'],
] as const)('invalidates step 3 after %s and never reports a success', (fault, reason, phase) => {
  const failure = faultRun(fault);
  expect(failure).toMatchObject({ reason, phase });
});
