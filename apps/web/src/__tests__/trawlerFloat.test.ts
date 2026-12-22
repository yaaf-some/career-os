import { describe, expect, it } from 'vitest';
import { BOAT_WATERLINE_OFFSET } from '../app/world/stage/engine/boatController';

// The trawler's hull from packages/assets/src/trawler/trawler.studio.mjs, at the loader's 0.93 scale.
const KEEL = -0.13 * 0.93;
const DECK = 0.19 * 0.93;

describe('trawler float height', () => {
  const water = -BOAT_WATERLINE_OFFSET; // water height above the hull origin

  it('sits deep enough that the hull does not ride on top of the water', () => {
    expect(water - KEEL).toBeGreaterThanOrEqual(0.22);
  });

  it('keeps the lowest deck dry', () => {
    expect(DECK - water).toBeGreaterThanOrEqual(0.05);
  });
});
