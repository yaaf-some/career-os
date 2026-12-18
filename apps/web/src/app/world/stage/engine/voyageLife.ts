export const LANTERN_POOL = { x: -11, z: 12 };
export const JELLY_DRIFT = { x: -7, z: 29, radius: 7, night: 0.12 };
export const DRIFT_APPROACH = { x: JELLY_DRIFT.x, z: JELLY_DRIFT.z - 3 };

export function seesMoonJellies(x: number, z: number, daylight: number) {
  const drift = JELLY_DRIFT;
  return daylight <= drift.night && (x - drift.x) ** 2 + (z - drift.z) ** 2 <= drift.radius ** 2;
}

// Just beyond the chart's southern stop, visible over the bow in either twilight.
export const TIDE_EYE = { x: -1.5, z: 42, radius: 5.5, low: 0.26, high: 0.51 };

export function seesTideEye(x: number, z: number, daylight: number) {
  const eye = TIDE_EYE;
  return (
    daylight >= eye.low && daylight <= eye.high && (x - eye.x) ** 2 + (z - eye.z) ** 2 <= eye.radius ** 2
  );
}
export const BELL_PERIOD = 18;
export const HAMMER_PERIOD = 3.6;
export function workCycle(seconds: number) {
  const bell = seconds % BELL_PERIOD;
  const hammer = seconds % HAMMER_PERIOD;
  const pull = Math.max(0, 1 - Math.abs(bell - 1) / 0.64);
  const stroke = Math.max(0, 1 - Math.min(Math.abs(hammer - 0.65), Math.abs(hammer - 1.45)) / 0.38);
  return { pull, stroke };
}

// The first close pass is rewarded. Later passes need a full minute of quiet.
export function surfacing(seconds: number, started: number, near: boolean, still: boolean) {
  if (still) return { started, ripple: 0, shadow: Number(near), rise: Number(near) };
  if (near && seconds - started > 70) started = seconds;
  const age = seconds - started;
  const ramp = (from: number, to: number) => Math.min(1, Math.max(0, (age - from) / (to - from)));
  return {
    started,
    ripple: ramp(0, 1) * (1 - ramp(7, 10)),
    shadow: ramp(1, 3) * (1 - ramp(7, 10)),
    rise: ramp(2.8, 4.5) * (1 - ramp(6.2, 8)),
  };
}
