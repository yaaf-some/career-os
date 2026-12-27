import { describe, expect, it } from 'vitest';
import { createApproachIntent } from '../app/world/approachIntent';
import { CAST_RANGE, placeBottles, placeBuoys } from '../app/world/stage/bay';
import { application, job } from './harness';

const buoy = placeBuoys([job({ id: 'opening', matchScore: 91 })])[0];
const bottle = placeBottles(
  [{ app: application({ jobId: 'waiting', stage: 'applied' }), days: 5, due: false }],
  null,
)[0];

describe('exclusive deferred world approach', () => {
  it('takes the exact cast once, only after the existing range is reached', () => {
    const approach = createApproachIntent();
    approach.request({ kind: 'cast', buoy });
    expect(approach.takeReached({ x: buoy.x + CAST_RANGE + 0.01, z: buoy.z }, null)).toBeNull();
    expect(approach.pending()).toBeTruthy();
    expect(approach.takeReached({ x: buoy.x + CAST_RANGE, z: buoy.z }, null)).toEqual({ kind: 'cast', buoy });
    expect(approach.takeReached(buoy, null)).toBeNull();
    expect(approach.pending()).toBeNull();
  });

  it('supersedes another action atomically, including two different target kinds', () => {
    const approach = createApproachIntent();
    approach.request({ kind: 'cast', buoy });
    approach.request({ kind: 'bottle', bottle });
    expect(approach.takeReached(buoy, null)).toBeNull();
    expect(approach.pending()).toEqual({ kind: 'bottle', bottle });
    approach.request({ kind: 'building', id: 'office', town: 'content' });
    expect(approach.takeReached(bottle, 'settings')).toBeNull();
    expect(approach.takeReached(bottle, 'content')).toEqual({
      kind: 'building',
      id: 'office',
      town: 'content',
    });
    expect(approach.takeReached(bottle, 'content')).toBeNull();
  });

  it('keeps bottle reach distinct and never opens a building at another town', () => {
    const approach = createApproachIntent();
    approach.request({ kind: 'bottle', bottle });
    expect(approach.takeReached({ x: bottle.x, z: bottle.z + CAST_RANGE + 0.81 }, null)).toBeNull();
    expect(approach.takeReached({ x: bottle.x, z: bottle.z + CAST_RANGE + 0.79 }, null)).toEqual({
      kind: 'bottle',
      bottle,
    });
    approach.request({ kind: 'building', id: 'lighthouse', town: 'settings' });
    expect(approach.takeReached(buoy, 'content')).toBeNull();
    expect(approach.takeReached(buoy, null)).toBeNull();
    expect(approach.takeReached(buoy, 'settings')).toEqual({
      kind: 'building',
      id: 'lighthouse',
      town: 'settings',
    });
  });

  it('cancellation is idempotent and a late renderer position cannot reopen a cancelled action', () => {
    const approach = createApproachIntent();
    for (const intent of [
      { kind: 'cast', buoy },
      { kind: 'bottle', bottle },
      { kind: 'building', id: 'signal', town: 'settings' },
    ] as const) {
      approach.request(intent);
      approach.cancel();
      approach.cancel();
      expect(approach.takeReached(buoy, 'settings')).toBeNull();
      expect(approach.takeReached(bottle, null)).toBeNull();
    }
    expect(approach.pending()).toBeNull();
  });
});
