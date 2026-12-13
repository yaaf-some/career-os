import { describe, expect, it } from 'vitest';
import { paletteAt, paletteOf, sunAt, sunFromClock, timeOf } from '@/app/world/light';

const TEL_AVIV = { lat: 32.1, lon: 34.8 };

describe('the sun over a place', () => {
  it('stands about 35 degrees over Tel Aviv at a December noon', () => {
    // Local solar noon there is about 09:50 UTC.
    const sun = sunAt(new Date('2026-12-13T09:50:00Z'), TEL_AVIV);
    expect(sun.alt).toBeGreaterThan(31);
    expect(sun.alt).toBeLessThan(38);
  });

  it('is far below the horizon at 18:13 local time on a December evening in Tel Aviv', () => {
    const sun = sunAt(new Date('2026-12-13T16:13:00Z'), TEL_AVIV);
    expect(sun.alt).toBeLessThan(-12);
    expect(sun.rising).toBe(false);
    expect(timeOf(sun)).toBe('night');
  });

  it('is climbing in the morning and falling in the afternoon', () => {
    expect(sunAt(new Date('2026-12-13T05:00:00Z'), TEL_AVIV).rising).toBe(true);
    expect(sunAt(new Date('2026-12-13T12:00:00Z'), TEL_AVIV).rising).toBe(false);
  });
});

describe('the sun without a place', () => {
  it('rises at six, peaks at noon and sets at six on the clock', () => {
    expect(sunFromClock(new Date(2026, 11, 13, 12, 0)).alt).toBeCloseTo(50, 0);
    expect(Math.abs(sunFromClock(new Date(2026, 11, 13, 6, 0)).alt)).toBeLessThan(0.01);
    expect(Math.abs(sunFromClock(new Date(2026, 11, 13, 18, 0)).alt)).toBeLessThan(0.01);
    expect(timeOf(sunFromClock(new Date(2026, 11, 13, 23, 0)))).toBe('night');
    expect(timeOf(sunFromClock(new Date(2026, 11, 13, 10, 0)))).toBe('day');
  });
});

describe('the light', () => {
  it('names dawn and dusk by the side the sun is on', () => {
    expect(timeOf({ alt: 0, rising: true })).toBe('dawn');
    expect(timeOf({ alt: 0, rising: false })).toBe('dusk');
  });

  it('is the day palette in full sun and the night palette well below the horizon', () => {
    expect(paletteAt({ alt: 40, rising: false })).toEqual(paletteOf('day'));
    expect(paletteAt({ alt: -30, rising: false })).toEqual(paletteOf('night'));
  });

  it('is the twilight palette at the horizon, dawn on the way up and dusk on the way down', () => {
    expect(paletteAt({ alt: 1, rising: true })).toEqual(paletteOf('dawn'));
    expect(paletteAt({ alt: 1, rising: false })).toEqual(paletteOf('dusk'));
  });

  it('is a mix of two palettes in between, and its glow follows the dark', () => {
    const half = paletteAt({ alt: -4, rising: false });
    expect(String(half['--w-sky'])).toContain('color-mix(in oklab');
    const glow = Number(half['--w-glow']);
    expect(glow).toBeGreaterThan(Number(paletteOf('dusk')['--w-glow']));
    expect(glow).toBeLessThan(Number(paletteOf('night')['--w-glow']));
  });

  it('keeps the ink on the sky from passing through a grey the twilight sky matches', () => {
    // Sun heights from deep night up to the twilight: the ink is the night ink, then flips once.
    const inks = [-8, -6, -4, -3, -2, -1, 0, 1].map((alt) =>
      String(paletteAt({ alt, rising: false })['--w-hud']),
    );
    expect(inks[0]).toBe(String(paletteOf('night')['--w-hud']));
    expect(inks.at(-1)).toBe(String(paletteOf('dusk')['--w-hud']));
    // Only a narrow band is a mix; everything else is one ink or the other.
    expect(inks.filter((c) => c.includes('color-mix')).length).toBeLessThanOrEqual(1);
    // At 18:13 on the clock sun (about -3 degrees) the ink is already the dusk ink.
    expect(String(paletteAt({ alt: -2.9, rising: false })['--w-hud'])).toBe(
      String(paletteOf('dusk')['--w-hud']),
    );
  });

  it('names every token the stylesheet reads', () => {
    for (const key of ['sky', 'skylow', 'sea', 'deep', 'paper', 'lamp', 'wood', 'chalk', 'glow', 'snow']) {
      expect(paletteOf('day')).toHaveProperty(`--w-${key}`);
    }
  });
});
