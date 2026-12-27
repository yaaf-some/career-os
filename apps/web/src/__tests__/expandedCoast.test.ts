import { describe, expect, it } from 'vitest';
import { replayVoyage } from '../../../../experiments/world-layout/replay';
import timing from '../../../../experiments/world-layout/timing-v1.json';
import mapData from '../app/world/content/broken-coast-v1.json';
import { type CoastPoint, createClearance, type GeometryLayout } from '../app/world/content/coastGeometry';
import { createExpandedCoast } from '../app/world/content/expandedCoast';
import { createBoatState, stepBoat } from '../app/world/stage/engine/boatController';
import { KitCollision } from '../app/world/stage/engine/collision';
import { DEFAULT_WORLD_TUNING } from '../app/world/stage/engine/worldConfig';

const coast = createExpandedCoast();
const brute = createClearance(mapData, { indexed: false });
const p = (x: number, z: number): CoastPoint => [x, z];
const motion = (x: number, z: number, vx = 0, vz = 0) => ({ x, z, vx, vz });
const idle = { active: false, dx: 0, dy: 0 };

describe('resident expanded coast domain (not default rendering)', () => {
  it('uses immutable versioned data, stable location routes and unknown offshore boundary', () => {
    expect(coast.bounds).toEqual({ minX: -192, maxX: 208, minZ: -224, maxZ: 296 });
    expect(coast.definition.locations).toHaveLength(6);
    const route = coast.route('wheelhouse', 'bellwatch');
    expect(route[0]).toEqual([0, 0]);
    expect(route.at(-1)).toEqual([-116, -108]);
    route.pop();
    expect(coast.route('wheelhouse', 'bellwatch').at(-1)).toEqual([-116, -108]);
    expect(Object.isFrozen(coast.definition.locations[0])).toBe(true);
    expect(() => coast.berthRoute('wheelhouse', 'last-watch')).toThrow('unrepresented berth');
    expect(coast.shoreDistance(p(209, 0))).toBeNull();
    expect(coast.diagnostics.polygons).toBeGreaterThan(20);
    expect(coast.diagnostics.sectors).toBeLessThanOrEqual(64);
  });
  it('replays all 30 directed chart crossings and six continuous physical berths at exact prior timings', () => {
    const options = {
      ...timing.tuning,
      hullRadius: coast.hullRadius,
      motion: coast.resolveMotion,
      sweep: brute.sweep,
    };
    for (const row of timing.markerRoutes) {
      const result = replayVoyage(coast.route(row.from, row.to), options);
      expect(result.hit).toBeNull();
      expect(result.ticks).toBe(row.ticks);
      expect(result.timedTicks).toBe(row.timedTicks);
    }
    for (const row of timing.berthRoutes) {
      const source = coast.definition.locations.find((l) => l.id === row.from),
        dest = coast.definition.locations.find((l) => l.id === row.to);
      if (source?.berthYaw === undefined || dest?.berthYaw === undefined) throw Error('missing berth');
      const result = replayVoyage(coast.berthRoute(row.from, row.to), {
        ...options,
        startYaw: source.berthYaw,
        arrivalYaw: dest.berthYaw,
      });
      expect(result.hit).toBeNull();
      expect(result.ticks).toBe(row.ticks);
      expect(result.residual).toBeLessThan(timing.tuning.berthResidual);
      expect(result.speed).toBeLessThan(timing.tuning.berthSpeed);
    }
  });
  it('shore is geology only, not flat harbor decks or fake domain edges', () => {
    expect(coast.shoreDistance(p(-156, 76))).toBe(0);
    expect(coast.shoreDistance(p(-155, 76))).toBeGreaterThan(0);
    expect(coast.shoreDistance(p(-157, 76))).toBeLessThan(0);
    expect(coast.shoreDistance(p(-192, -100))).toBeLessThan(-20); // mainland closure is not a shoreline.
    expect(coast.shoreDistance(p(-192, -224))).toBeLessThan(-100);
    expect(coast.shoreDistance(p(208, 0))).toBeGreaterThan(10); // outer map boundary is open water.
    expect(coast.sweep(p(208, 0), p(208, 0))).toBe('boundary');
    expect(coast.shoreDistance(p(0, 5))).toBeGreaterThan(56);
    expect(coast.sweep(p(0, 5), p(0, 5))).toBe('wheelhouse-deck');
  });
  it('dry harbor solids cannot be moved offshore or bridge a concave mainland recess', () => {
    const offshore = structuredClone(mapData);
    const street = offshore.plannedHarborPieces.find((p) => p.id === 'millhaven-upper-street');
    if (!street) throw Error('missing street');
    const dx = 20 - street.outline[0].x,
      dz = 20 - street.outline[0].z;
    street.outline = street.outline.map((v) => ({ x: v.x + dx, z: v.z + dz }));
    // Even raw geometry never treats a declared dry structure as open water.
    expect(createClearance(offshore).sweep(p(20, 20), p(20, 20), 0)).toBe(street.id);
    expect(() => createExpandedCoast(offshore)).toThrow('dry harbor piece outside mainland');

    // Actual west-mainland has a water recess at z=-84. Every vertex here
    // lies strictly on land at z=-104/-64, but vertical edges cross the water.
    const concave = structuredClone(mapData);
    const crossing = concave.plannedHarborPieces.find((p) => p.id === 'millhaven-upper-street');
    if (!crossing) throw Error('missing street');
    crossing.outline = [
      { x: -146, z: -104 },
      { x: -144, z: -104 },
      { x: -144, z: -64 },
      { x: -146, z: -64 },
    ];
    const geology = createClearance(mapData, { terrainOnly: true });
    for (const v of crossing.outline)
      expect(geology.sweep(p(v.x, v.z), p(v.x, v.z), 0)).toBe('west-mainland');
    expect(geology.sweep(p(-145, -84), p(-145, -84), 0)).toBeNull();
    expect(() => createExpandedCoast(concave)).toThrow('dry harbor piece outside mainland');
  });
  it('v1 terrain kinds, wet districts and shoreline transitions cannot be erased or relabelled', () => {
    const relabel = structuredClone(mapData);
    const mainland = relabel.terrain.find((t) => t.id === 'west-mainland');
    if (!mainland) throw Error('missing mainland');
    mainland.kind = 'dock';
    expect(() => createExpandedCoast(relabel)).toThrow('terrain inventory');
    const missing = structuredClone(mapData);
    missing.terrain = missing.terrain.filter((t) => t.id !== 'last-watch-rock');
    expect(() => createExpandedCoast(missing)).toThrow('terrain inventory');
    const wet = structuredClone(mapData);
    const pier = wet.plannedHarborPieces.find((t) => t.id === 'millhaven-landing');
    if (!pier) throw Error('missing landing');
    pier.outline = pier.outline.map((v) => ({ x: v.x - 30, z: v.z }));
    expect(() => createExpandedCoast(wet)).toThrow('wet harbor piece on land');
    const transition = structuredClone(mapData);
    const steps = transition.plannedHarborPieces.find((t) => t.id === 'millhaven-south-stairs');
    if (!steps) throw Error('missing steps');
    steps.outline = steps.outline.map((v) => ({ x: v.x + 20, z: v.z }));
    expect(() => createExpandedCoast(transition)).toThrow(
      'shore transition does not cross mainland boundary',
    );
  });
  it('a wet district cannot enclose a whole geological island while its perimeter misses the shore', () => {
    const outline = [p(142, -38), p(198, -38), p(198, 10), p(142, 10)];
    const geology = createClearance(mapData, { terrainOnly: true });
    // The actual island outline is strictly inside the proposed deck. An edge-only
    // gate sees nothing wrong, but the filled surfaces overlap.
    for (let i = 0; i < outline.length; i++)
      expect(geology.sweep(outline[i], outline[(i + 1) % outline.length], 1.5)).toBeNull();
    expect(geology.polygonBlocked(outline, 1.5)).toBe('east-lower-spine');
    for (const [pieceId, reason] of [
      ['bellwatch-north-homes', 'Bellwatch on land'],
      ['millhaven-wheel-race', 'wet harbor piece on land'],
    ]) {
      const invalid = structuredClone(mapData),
        piece = invalid.plannedHarborPieces.find((x) => x.id === pieceId);
      if (!piece) throw Error('missing harbor piece');
      piece.outline = outline.map(([x, z]) => ({ x, z }));
      expect(() => createExpandedCoast(invalid)).toThrow(reason);
    }
    expect(geology.polygonBlocked([p(20, 20), p(24, 20), p(24, 24), p(20, 24)], 1.5)).toBeNull();
  });
  it('sector broadphase agrees with independent unindexed geometry and rejects tunneling/interior', () => {
    let seed = 0x73eac249;
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 12000; i++) {
      const a = p(-192 + rand() * 400, -224 + rand() * 520),
        d = i % 15 === 0 ? 180 : 0.24;
      const b = p(a[0] + (rand() - 0.5) * d, a[1] + (rand() - 0.5) * d),
        r = i % 2 === 0 ? 1.01 : 2.25;
      expect(coast.sweep(a, b, r)).toBe(brute.sweep(a, b, r));
    }
    const square: GeometryLayout = {
      bounds: { minX: 0, maxX: 192, minZ: 0, maxZ: 192 },
      terrain: [
        {
          id: 'wall',
          kind: 'island',
          outline: [
            { x: 63, z: 20 },
            { x: 129, z: 20 },
            { x: 129, z: 130 },
            { x: 63, z: 130 },
          ],
        },
      ],
      plannedHarborPieces: [],
    };
    const c = createClearance(square);
    expect(c.sweep(p(10, 64), p(180, 64), 1)).toBe('wall'); // endpoints clear, segment crosses.
    expect(c.sweep(p(96, 64), p(96, 64), 1)).toBe('wall'); // whole interior sector.
    expect(c.sweep(p(62, 20), p(62, 130), 1)).toBe('wall'); // exact radius, touches adjacent sector.
    expect(c.sweep(p(61.99, 20), p(61.99, 130), 1)).toBeNull();
  });
  it('real resolver blocks boundary, mainland and direct wharf tunneling without snapping', () => {
    for (const [from, to] of [
      [motion(0, 0), motion(0, 12, 0, 3.6)],
      [motion(206, 18), motion(211, 18, 3.6, 0)],
      [motion(-100, 76), motion(-170, 76, -3.6, 0)],
    ]) {
      const resolved = coast.resolveMotion(from, to);
      expect(resolved).toEqual(from);
      expect(coast.sweep(p(from.x, from.z), p(resolved.x, resolved.z))).toBeNull();
    }
    const diagonal = coast.resolveMotion(motion(0, 3), motion(1, 8, 1, 3.6));
    expect(diagonal).toEqual(motion(1, 3, 1, 0)); // tangent axis remains free.
    expect(() => coast.resolveMotion(motion(0, 5), motion(0, 0))).toThrow('boat starts outside');
    expect(() => coast.resolveMotion(motion(0, 0), motion(NaN, 0))).toThrow('invalid coast motion');
  });
  it('actual fixed-step controller cannot drive through filled geometry or out of map', () => {
    for (const [start, target] of [
      [p(0, 0), p(0, 12)],
      [p(204, 30), p(220, 30)],
      [p(-118, 76), p(-175, 76)],
    ]) {
      let state = { ...createBoatState(), x: start[0], z: start[1] };
      for (let i = 0; i < 800; i++) {
        const prior = state;
        state = stepBoat(
          state,
          idle,
          { x: target[0], z: target[1] },
          0,
          1 / 60,
          i / 60,
          0.2,
          DEFAULT_WORLD_TUNING.boat,
          [],
          false,
          false,
          undefined,
          coast.resolveMotion,
        );
        expect(brute.sweep(p(prior.x, prior.z), p(state.x, state.z), coast.hullRadius)).toBeNull();
      }
      expect(Math.hypot(state.x - target[0], state.z - target[1])).toBeGreaterThan(1);
    }
    const state = createBoatState();
    expect(() =>
      stepBoat(
        state,
        idle,
        null,
        0,
        1 / 60,
        0,
        0.2,
        DEFAULT_WORLD_TUNING.boat,
        [],
        true,
        false,
        undefined,
        coast.resolveMotion,
      ),
    ).toThrow('incompatible coast motion');
    expect(() =>
      stepBoat(
        state,
        idle,
        null,
        0,
        1 / 60,
        0,
        0.2,
        DEFAULT_WORLD_TUNING.boat,
        [],
        false,
        true,
        undefined,
        coast.resolveMotion,
      ),
    ).toThrow('incompatible coast motion');
    expect(() =>
      stepBoat(
        state,
        idle,
        null,
        0,
        1 / 60,
        0,
        0.2,
        DEFAULT_WORLD_TUNING.boat,
        [new KitCollision()],
        false,
        false,
        undefined,
        coast.resolveMotion,
      ),
    ).toThrow('incompatible coast motion');
  });
});
