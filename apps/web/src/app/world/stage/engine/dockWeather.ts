import { dayWaveBoost } from './swells';

/** Visual transitions follow elapsed time even when physics is deliberately clamped. */
export function easeWeatherValue(
  current: number,
  target: number,
  elapsed: number,
  rate: number,
  still: boolean,
): number {
  return still ? target : current + (target - current) * (1 - Math.exp(-rate * Math.max(0, elapsed)));
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

// Front of the current roof projects to about -4.44; its deck ends at -3.85.
// Rain planes rotate in XY only, so this Z boundary also clears the full streak.
export const DOCK_RAIN_NEAR_Z = -4.65;

/** The dock inherits search weather, not a second storm clock. */
export function dockWeather(
  swell: number,
  waveTuning: number,
  day: number,
  still: boolean,
  flashPreview: boolean,
) {
  return {
    waterSwell: clamp01(swell * waveTuning),
    waveBoost: dayWaveBoost(day),
    rain: still ? 0 : clamp01((swell - 0.45) / 0.55),
    // An opt-in demo-only lighting still, never periodic lightning or a production URL override.
    lightning: flashPreview && !still ? 0.96 : 0,
  };
}
