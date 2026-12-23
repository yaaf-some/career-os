import { describe, expect, it } from 'vitest';
import {
  CORAL_CENTRE,
  CORAL_CLIFF,
  CORAL_PLACE,
  CORAL_SKY,
  coralReach,
} from '@/app/world/stage/engine/coral';
import { POI_LANDMARKS } from '@/app/world/stage/engine/pois';
import { BAY_ISLANDS, CONTENT_TOWN, SETTINGS_TOWN } from '@/app/world/stage/engine/sdf';
import { MARSH_ZONE } from '@/app/world/stage/shaders/marshZone';

describe('Sunken Sun coral sunset', () => {
  it('is centred on the village', () => {
    const site = BAY_ISLANDS.find((i) => i.id === 'stack-e');
    expect(CORAL_CENTRE).toEqual({ x: site?.x, z: site?.z });
  });

  it('never reaches Bellwatch, Millhaven or Last Watch', () => {
    const lastWatch = BAY_ISLANDS.find((i) => i.id === 'bell-rise') ?? SETTINGS_TOWN;
    for (const place of [SETTINGS_TOWN, CONTENT_TOWN, lastWatch])
      for (const range of [CORAL_PLACE, CORAL_SKY]) expect(coralReach(place.x, place.z, range)).toBe(0);
  });

  it('rises without a step as the boat sails in', () => {
    let last = 0;
    for (let d = 40; d >= 0; d -= 0.25) {
      const now = coralReach(CORAL_CENTRE.x - d, CORAL_CENTRE.z, CORAL_SKY);
      expect(now).toBeGreaterThanOrEqual(last);
      expect(now - last).toBeLessThan(0.03);
      last = now;
    }
    expect(last).toBe(1);
  });
});

describe('the lit cliff behind Sunken Sun', () => {
  it('stays on the east wall, far from the other places', () => {
    const lastWatch = BAY_ISLANDS.find((i) => i.id === 'bell-rise') ?? SETTINGS_TOWN;
    for (const place of [SETTINGS_TOWN, CONTENT_TOWN, lastWatch, MARSH_ZONE])
      expect(Math.hypot(place.x - CORAL_CLIFF.x, place.z - CORAL_CLIFF.z)).toBeGreaterThan(CORAL_CLIFF.outer);
  });
});

describe('the Saltworks Cannery', () => {
  it('keeps its dreary dusk', () => {
    const cannery = POI_LANDMARKS.find((p) => p.id === 'saltworks-cannery') ?? CORAL_CENTRE;
    for (const range of [CORAL_PLACE, CORAL_SKY])
      expect(coralReach(cannery.x, cannery.z, range)).toBeLessThan(0.02);
  });
});
