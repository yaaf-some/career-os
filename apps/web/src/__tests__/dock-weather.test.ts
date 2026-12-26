import { describe, expect, it } from 'vitest';
import { BOAT_WATERLINE_OFFSET, dockBoatWaterPose } from '@/app/world/stage/engine/boatController';
import { DOCK_RAIN_NEAR_Z, dockWeather, easeWeatherValue } from '@/app/world/stage/engine/dockWeather';
import { dayWaveBoost, waveHeight } from '@/app/world/stage/engine/swells';

describe('dock weather', () => {
  it('keeps normal calm daylight and nights free of rain and flashes', () => {
    expect(dockWeather(0, 1, 1, false, false)).toEqual({
      waterSwell: 0,
      waveBoost: 1,
      rain: 0,
      lightning: 0,
    });
    expect(dockWeather(0, 2.5, 0, false, false)).toEqual({
      waterSwell: 0,
      waveBoost: 1.55,
      rain: 0,
      lightning: 0,
    });
  });

  it('expresses true storm swell, without automatic lightning, and respects reduced motion', () => {
    expect(dockWeather(1, 0.8, 0.5, false, false)).toMatchObject({ waterSwell: 0.8, rain: 1, lightning: 0 });
    expect(dockWeather(1, 2.5, 0, true, true)).toMatchObject({ waterSwell: 1, rain: 0, lightning: 0 });
    expect(dockWeather(0, 1, 0, false, true)).toMatchObject({ rain: 0, lightning: 0.96 });
    expect(DOCK_RAIN_NEAR_Z).toBeLessThan(-4.44);
  });

  it('uses one swell and day amplitude for the moored hull and the shared Gerstner sample', () => {
    const boat = { x: -2.62, z: -7.95, yaw: 0 };
    const time = 9.38;
    const { waterSwell, waveBoost } = dockWeather(0.7, 0.8, 0, false, false);
    const bow = waveHeight(boat.x + 0.68, boat.z, time, waterSwell, waveBoost);
    const sternPort = waveHeight(boat.x - 0.58, boat.z - 0.32, time, waterSwell, waveBoost);
    const sternStarboard = waveHeight(boat.x - 0.58, boat.z + 0.32, time, waterSwell, waveBoost);
    const pose = dockBoatWaterPose(boat, time, waterSwell, waveBoost);
    expect(pose.y).toBeCloseTo((bow + sternPort + sternStarboard) / 3 + BOAT_WATERLINE_OFFSET, 12);
    expect(pose.pitch).toBeCloseTo(Math.atan2(bow - (sternPort + sternStarboard) / 2, 1.26), 12);
    expect(pose.roll).toBeCloseTo(Math.atan2(sternPort - sternStarboard, 0.64), 12);
    expect(dayWaveBoost(0.5)).toBeCloseTo(1.275);
    expect(waveHeight(boat.x, boat.z, time, 0.7)).toBe(waveHeight(boat.x, boat.z, time, 0.7, 1));
  });
});

it('visual rain reaches the same truthful swell at low frame rate as at 60 Hz', () => {
  const reach = (frames: number) => {
    let swell = 0;
    for (let i = 0; i < frames; i++) swell = easeWeatherValue(swell, 1, 3 / frames, 2.5, false);
    return dockWeather(swell, 1, 1, false, false).rain;
  };
  expect(reach(3)).toBeCloseTo(reach(180), 12);
  expect(reach(3)).toBeGreaterThan(0.9);
  expect(easeWeatherValue(0, 1, 0, 2.5, true)).toBe(1);
  expect(easeWeatherValue(0, 1, -1, 2.5, false)).toBe(0);
});
