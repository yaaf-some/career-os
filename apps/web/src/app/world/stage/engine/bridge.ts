/**
 * Throttled (~15 Hz) telemetry bridge from the 60 Hz simulation/render loop to React UI (`ADR-049`)
 * so React never re-renders mid-frame.
 *
 * Pure TypeScript — zero `three` imports.
 */

export type Backend = 'webgpu' | 'webgl2';

export type SceneTelemetry = {
  backend: Backend | 'none';
  fps: number;
  frameMs: number;
  dpr: number;
  drawCalls: number;
  paused: boolean;
};

export type TelemetryBridge = {
  maybeEmit: (nowMs: number, snapshot: SceneTelemetry, force?: boolean) => void;
  reset: () => void;
};

export function createTelemetryBridge(
  onEmit: (snapshot: SceneTelemetry) => void,
  intervalMs = 1000 / 15,
): TelemetryBridge {
  let lastEmit = Number.NEGATIVE_INFINITY;
  return {
    maybeEmit: (nowMs, snapshot, force = false) => {
      if (force || nowMs - lastEmit >= intervalMs) {
        lastEmit = nowMs;
        onEmit(snapshot);
      }
    },
    reset: () => {
      lastEmit = Number.NEGATIVE_INFINITY;
    },
  };
}
