/** The `?measure` speed test (S9-02). */
import { expect, it, vi } from 'vitest';
import { formatMeasureReport, MEASURE_STEPS, type MeasureRow, runMeasure } from '@/app/world/measure';
import { createMeasureSwitches } from '@/app/world/stage/measureSwitches';

function drive(supports: (off: string) => boolean) {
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
  const cancel = runMeasure({
    apply: (off) => applied.push(off),
    supports,
    onProgress: () => {},
    onDone: done,
    onHidden: stopped,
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
        next(at);
      }
    },
    hide() {
      hidden.mockReturnValue(true);
      document.dispatchEvent(new Event('visibilitychange'));
    },
    running: () => callback !== undefined,
    restore() {
      cancel();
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

it('marks a part this device never draws instead of timing it', () => {
  const run = drive((off) => off !== 'shadows');
  try {
    run.play(20);
    expect(run.applied).not.toContain('shadows');
    const report = formatMeasureReport(run.done.mock.calls[0]![0], 'WebGL 2');
    expect(report).toContain('Shadows off: not drawn on this device');
    expect(report).toContain('Everything on: 20.0 / 20.0 (1000 frames)');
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
