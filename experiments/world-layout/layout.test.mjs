import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { createClearance, distance } from './geometry.mjs';
import { berthPath, directedPath, validateLayout } from './layout.mjs';

const layout = JSON.parse(readFileSync(new URL('./broken-coast-v1.json', import.meta.url)));
const timing = JSON.parse(readFileSync(new URL('./timing-v1.json', import.meta.url)));
const world = new URL('../../apps/web/src/app/world/', import.meta.url);
// Node's built-in TypeScript stripping; the source's extensionless local imports
// are resolved only inside the reviewed world subtree. No runtime bundle or TS duplicate.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL?.startsWith(world.href) &&
      /^\.\.?\/[\w/.-]+$/.test(specifier) &&
      !/\.[a-z]+$/.test(specifier)
    ) {
      const resolved = new URL(`${specifier}.ts`, context.parentURL);
      if (resolved.href.startsWith(world.href)) return nextResolve(resolved.href, context);
    }
    return nextResolve(specifier, context);
  },
});
const { stepBoat, createBoatState } = await import(new URL('stage/engine/boatController.ts', world).href);
const { DEFAULT_WORLD_TUNING } = await import(new URL('stage/engine/worldConfig.ts', world).href);
const { TEST_SAIL_MARKERS, TEST_SAIL_ARRIVAL_RADIUS } = await import(new URL('testSail.ts', world).href);
const { POI_LANDMARKS } = await import(new URL('stage/engine/pois.ts', world).href);
const { DOCK_APPROACH, DOCK_BOAT_POSE, DOCK_STATIONS } = await import(
  new URL('stage/dockPose.ts', world).href
);
const { dt, markerRing, berthResidual, berthSpeed, topSpeed } = timing.tuning;
const clearance = createClearance(layout);
const joy = { active: false, dx: 0, dy: 0 };
const loc = (id) => layout.locations.find((l) => l.id === id);
const mutation = (modify) => {
  const changed = structuredClone(layout);
  modify(changed);
  return changed;
};

function sail(path, { startYaw, arrivalYaw } = {}) {
  const p0 = path[0];
  let boat = {
    ...createBoatState(),
    x: p0[0],
    z: p0[1],
    yaw: startYaw ?? Math.atan2(-(path[1][1] - p0[1]), path[1][0] - p0[0]),
  };
  let index = 1,
    start = null;
  for (let tick = 1; tick <= 60 * 220; tick++) {
    let target = path[index];
    if (index < path.length - 1 && distance([boat.x, boat.z], target) < 0.7) target = path[++index];
    const final = index === path.length - 1;
    const previous = [boat.x, boat.z];
    boat = stepBoat(
      boat,
      joy,
      { x: target[0], z: target[1] },
      0,
      dt,
      (tick - 1) * dt,
      0.2,
      DEFAULT_WORLD_TUNING.boat,
      [],
      true,
      false,
      final ? arrivalYaw : undefined,
    );
    const next = [boat.x, boat.z];
    const hit = clearance.sweep(previous, next, layout.hullRadius);
    if (hit) return { hit, ticks: tick };
    if (start === null && distance(next, p0) > markerRing) start = tick;
    const residual = distance(next, target);
    const arrived =
      arrivalYaw === undefined
        ? residual <= markerRing
        : residual < berthResidual &&
          boat.speed < berthSpeed &&
          Math.abs(Math.sin(boat.yaw - arrivalYaw)) < 0.002 &&
          Math.cos(boat.yaw - arrivalYaw) > 0;
    if (final && arrived)
      return {
        hit: null,
        ticks: tick,
        timedTicks: start === null ? null : tick - start,
        residual,
        speed: boat.speed,
      };
  }
  throw Error('route timeout');
}

test('versioned layout preserves the actual Map B markers, translation and six distinct station anchors', () => {
  validateLayout(layout);
  for (const marker of TEST_SAIL_MARKERS) {
    assert.deepEqual(loc(marker.id).marker, [marker.x, marker.z]);
    assert.equal(loc(marker.id).name, marker.name);
  }
  assert.deepEqual([...layout.existingPoisUnplaced].sort(), POI_LANDMARKS.map((p) => p.id).sort());
  assert.equal(markerRing, TEST_SAIL_ARRIVAL_RADIUS);
  assert.equal(topSpeed, DEFAULT_WORLD_TUNING.boat.topSpeed);
  const wharf = layout.placements.find((a) => a.id === 'wharf');
  assert.deepEqual(wharf.position, [-DOCK_APPROACH.x, 0, -DOCK_APPROACH.z]);
  assert.deepEqual(loc('wheelhouse').berth, [
    DOCK_BOAT_POSE.x + wharf.position[0],
    DOCK_BOAT_POSE.z + wharf.position[2],
  ]);
  assert.equal(loc('wheelhouse').berthYaw, DOCK_BOAT_POSE.yaw);
  for (const s of DOCK_STATIONS) {
    const station = layout.stations.find((r) => r.id === `wheelhouse.${s.id === 'boat' ? 'cast-off' : s.id}`);
    station.anchor.forEach((n, i) => {
      assert(Math.abs(n - (s.anchor[i] + wharf.position[i])) < 1e-9);
    });
  }
  assert.deepEqual(
    layout.locations
      .filter((l) => l.state === 'marker-only')
      .map((l) => l.id)
      .sort(),
    ['bell-marsh', 'last-watch', 'sunken-sun'],
  );
  assert.notEqual(
    layout.placements.find((a) => a.id === 'bellwatch').sha256,
    layout.placements.find((a) => a.id === 'millhaven').sha256,
  );
});

test('all 30 directed marker routes match the pinned controller timings and swept hull clearance', () => {
  assert.equal(timing.schema, 1);
  assert.equal(timing.markerRoutes.length, 30);
  assert.equal(new Set(timing.markerRoutes.map((r) => `${r.from}/${r.to}`)).size, 30);
  for (const row of timing.markerRoutes) {
    const r = sail(directedPath(layout, row.from, row.to));
    assert.equal(r.hit, null, `${row.from} -> ${row.to}`);
    assert.equal(r.ticks, row.ticks);
    assert.equal(r.timedTicks, row.timedTicks);
    const route = layout.routes.find(
      (q) => (q.from === row.from && q.to === row.to) || (q.to === row.from && q.from === row.to),
    );
    assert(route.minimumRevealCount >= Math.floor((row.timedTicks * dt) / 20));
  }
});

test('all six represented berth-to-berth legs start in the actual berth heading and settle without a position snap', () => {
  assert.equal(timing.berthRoutes.length, 6);
  assert.equal(new Set(timing.berthRoutes.map((r) => `${r.from}/${r.to}`)).size, 6);
  for (const row of timing.berthRoutes) {
    const r = sail(berthPath(layout, row.from, row.to), {
      startYaw: loc(row.from).berthYaw,
      arrivalYaw: loc(row.to).berthYaw,
    });
    assert.equal(r.hit, null, `${row.from} -> ${row.to}`);
    assert.equal(r.ticks, row.ticks);
    assert(r.residual < berthResidual && r.speed < berthSpeed);
  }
});

test('exact tangency is blocked, and a genuinely separated segment clears', () => {
  const fixture = {
    bounds: { minX: -10, maxX: 10, minZ: -10, maxZ: 10 },
    terrain: [
      {
        id: 'square',
        outline: [
          { x: 0, z: 0 },
          { x: 2, z: 0 },
          { x: 2, z: 2 },
          { x: 0, z: 2 },
        ],
      },
    ],
    plannedHarborPieces: [],
  };
  const c = createClearance(fixture);
  assert.equal(c.sweep([-1, -1], [3, -1], 1), 'square'); // parallel tangent
  assert.equal(c.sweep([-1, -1], [-1, 3], 1), 'square'); // perpendicular tangent
  assert.equal(c.sweep([-1, 0], [-1, 0], 1), 'square'); // stationary hull tangent
  assert.equal(c.sweep([9, 0], [9, 1], 1), 'boundary'); // map edge tangent
  assert.equal(c.sweep([-1, -1.00001], [3, -1.00001], 1), null);
  assert.equal(c.sweep([-2, 1], [4, 1], 0), 'square'); // tunneling through filled solid
});

test('direct chart, berth-on-deck, edge escape and landward Bellwatch fail the actual geometry gate', () => {
  const direct = sail([loc('wheelhouse').marker, loc('sunken-sun').marker]);
  assert.deepEqual(direct, { hit: 'wheelhouse-deck', ticks: 120 });
  assert.equal(clearance.sweep([206, 0], [210, 0], layout.hullRadius), 'boundary');
  assert(clearance.sweep(loc('bellwatch').arrival, [-123, -104.5], layout.hullRadius));
  assert.throws(
    () =>
      validateLayout(
        mutation((d) => {
          for (const p of d.plannedHarborPieces.find((p) => p.id === 'bellwatch-north-homes').outline)
            p.x -= 12;
        }),
      ),
    /Bellwatch on land/,
  );
});

test('schema rejects a cloned town, wrong identity, fake marker berth, unsafe route and malformed geometry', () => {
  const bad = [
    [
      (d) => {
        d.placements.find((a) => a.id === 'millhaven').sha256 = d.placements.find(
          (a) => a.id === 'bellwatch',
        ).sha256;
      },
      /distinct asset/,
    ],
    [
      (d) => {
        d.locations[1].id = d.locations[0].id;
      },
      /six unique/,
    ],
    [
      (d) => {
        d.locations.find((l) => l.id === 'last-watch').berth = [88, -176];
      },
      /marker-only/,
    ],
    [
      (d) => {
        d.routes.find((r) => r.from === 'wheelhouse' && r.to === 'sunken-sun').path = [
          [0, 0],
          [116, 84],
        ];
      },
      /blocked chart/,
    ],
    [
      (d) => {
        d.terrain[0].outline.reverse();
      },
      /invalid polygon/,
    ],
    [
      (d) => {
        d.placements[0].yaw = NaN;
      },
      /invalid asset/,
    ],
    [
      (d) => {
        d.stations[1].id = d.stations[0].id;
      },
      /duplicate station/,
    ],
    [
      (d) => {
        d.stations[1].action = 'haul';
      },
      /invalid station/,
    ],
    [
      (d) => {
        d.routes[0].fishingPocket = [0, 100];
      },
      /discovery obligation/,
    ],
  ];
  for (const [adjust, reason] of bad) assert.throws(() => validateLayout(mutation(adjust)), reason);
});

test('v1 inventory cannot lose or reassign an existing location, harbor piece or unplaced POI', () => {
  const bad = [
    [
      (d) => {
        d.locations.find((l) => l.id === 'wheelhouse').assetId = 'bellwatch';
      },
      /location asset\/state identity/,
    ],
    [
      (d) => {
        d.locations.find((l) => l.id === 'wheelhouse').state = 'central-only';
      },
      /location asset\/state identity/,
    ],
    [
      (d) => {
        d.locations.find((l) => l.id === 'bellwatch').state = 'central-only';
      },
      /location asset\/state identity/,
    ],
    [
      (d) => {
        for (const p of d.plannedHarborPieces) if (p.group === 'bellwatch') p.group = 'millhaven';
      },
      /harbor piece inventory/,
    ],
    [
      (d) => {
        delete d.existingPoisUnplaced;
      },
      /unplaced POI inventory/,
    ],
    [
      (d) => {
        d.existingPoisUnplaced[0] = d.existingPoisUnplaced[1];
      },
      /unplaced POI inventory/,
    ],
    [
      (d) => {
        d.plannedHarborPieces.pop();
      },
      /harbor piece inventory/,
    ],
    [
      (d) => {
        d.plannedHarborPieces.find((p) => p.group === 'bellwatch').role = 'dry';
      },
      /harbor piece inventory/,
    ],
    [
      (d) => {
        d.stations.find((s) => s.id === 'bellwatch.landing').sourceNode = 'millhaven_landing';
      },
      /invalid station/,
    ],
    [
      (d) => {
        d.placements.find((a) => a.id === 'millhaven').profileId = 'unknown-harbor-v1';
      },
      /invalid asset profile/,
    ],
  ];
  for (const [adjust, reason] of bad) assert.throws(() => validateLayout(mutation(adjust)), reason);
});
