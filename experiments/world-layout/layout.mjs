import { createClearance, isPoint, point, segmentDistance, validatePolygon } from './geometry.mjs';

const fail = (reason) => {
  throw Error(reason);
};
const ensure = (condition, reason) => {
  if (!condition) fail(reason);
};
const ids = (rows) => new Set(rows.map((r) => r.id));
const same = (a, b) => a[0] === b[0] && a[1] === b[1];
const id = (s) => typeof s === 'string' && /^[a-z][a-z0-9.-]*$/.test(s);
const xyz = (p) => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
const digest = (s) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const stationIdentity = {
  'wheelhouse.cast-off': ['wheelhouse', 'cast-off'],
  'wheelhouse.desk': ['wheelhouse', 'desk'],
  'wheelhouse.haul': ['wheelhouse', 'haul'],
  'wheelhouse.board': ['wheelhouse', 'board'],
  'bellwatch.landing': ['bellwatch', 'visit', 'bellwatch_landing'],
  'millhaven.landing': ['millhaven', 'visit', 'millhaven_landing'],
};
// Fixed v1 content inventory. Adding/removing/reassigning a location, harbor piece or existing POI
// is a deliberate future content/schema revision, not a permissive fallback.
const locationIdentity = {
  wheelhouse: ['wharf', 'represented'],
  bellwatch: ['bellwatch', 'represented'],
  millhaven: ['millhaven', 'central-only'],
  'last-watch': [null, 'marker-only'],
  'sunken-sun': [null, 'marker-only'],
  'bell-marsh': [null, 'marker-only'],
};
const requiredLocations = Object.keys(locationIdentity);
const unplacedPois = ['saltworks-cannery', 'galewatch-wreck', 'cindercliff-hamlet'];
const profileIdentity = {
  wharf: 'wheelhouse-wharf-contact-v1',
  bellwatch: 'bellwatch-offshore-cluster-v1',
  millhaven: 'millhaven-central-waterfront-v1',
  trawler: 'trawler-textured-rig-v1',
};
const harborInventory = {
  'bellwatch-north-homes': ['bellwatch', 'wet-deck'],
  'bellwatch-north-walk': ['bellwatch', 'wet-deck'],
  'bellwatch-bell-gallery': ['bellwatch', 'wet-deck'],
  'bellwatch-landing': ['bellwatch', 'wet-deck'],
  'bellwatch-covered-bridge': ['bellwatch', 'wet-deck'],
  'bellwatch-workshop': ['bellwatch', 'wet-deck'],
  'bellwatch-north-rear-home': ['bellwatch', 'wet-deck'],
  'bellwatch-north-rear-step': ['bellwatch', 'wet-deck'],
  'bellwatch-north-rear-walk': ['bellwatch', 'wet-deck'],
  'bellwatch-south-rear-loft': ['bellwatch', 'wet-deck'],
  'bellwatch-south-rear-step': ['bellwatch', 'wet-deck'],
  'bellwatch-south-rear-homes': ['bellwatch', 'wet-deck'],
  'bellwatch-south-side-step': ['bellwatch', 'wet-deck'],
  'millhaven-main-quay': ['millhaven', 'wet-deck'],
  'millhaven-stores': ['millhaven', 'wet-deck'],
  'millhaven-receiving': ['millhaven', 'wet-deck'],
  'millhaven-landing': ['millhaven', 'wet-deck'],
  'millhaven-shipwright': ['millhaven', 'wet-deck'],
  'millhaven-crane': ['millhaven', 'wet-deck'],
  'millhaven-race-walk': ['millhaven', 'wet-deck'],
  'millhaven-wheel-race': ['millhaven', 'working-water'],
  'millhaven-south-quay': ['millhaven', 'wet-deck'],
  'millhaven-upper-street': ['millhaven', 'dry'],
  'millhaven-dry-north': ['millhaven', 'dry'],
  'millhaven-dry-center': ['millhaven', 'dry'],
  'millhaven-dry-south': ['millhaven', 'dry'],
  'millhaven-north-stairs': ['millhaven', 'transition'],
  'millhaven-south-stairs': ['millhaven', 'transition'],
};
export const routeKey = (a, b) => [a, b].sort().join('/');
export function directedPath(layout, from, to) {
  const route = layout.routes.find((r) => routeKey(r.from, r.to) === routeKey(from, to));
  if (!route || from === to) fail('unknown route');
  return route.from === from ? route.path : [...route.path].reverse();
}
export function berthPath(layout, from, to) {
  const a = layout.locations.find((l) => l.id === from);
  const b = layout.locations.find((l) => l.id === to);
  if (!a?.berth || !b?.berth) fail('unrepresented berth');
  return [...a.approach].reverse().concat(directedPath(layout, from, to).slice(1), b.approach.slice(1));
}

/** Strict v1 geometry contract. This verifies content shape and filled geometry, not model bytes or finished art. */
export function validateLayout(layout) {
  ensure(
    layout?.schema === 1 && layout.status === 'geometry-foundation-only',
    'unsupported layout schema/status',
  );
  const { bounds, coordinateSystem } = layout;
  ensure(
    bounds?.minX === -192 && bounds?.maxX === 208 && bounds?.minZ === -224 && bounds?.maxZ === 296,
    'map B bounds',
  );
  ensure(
    coordinateSystem?.up === 'Y' &&
      coordinateSystem?.east === 'X' &&
      coordinateSystem?.south === 'Z' &&
      coordinateSystem?.units === 'world-unit' &&
      coordinateSystem?.yaw === 'radians-about-positive-Y',
    'coordinate convention',
  );
  ensure(layout.hullRadius === 1.01 && layout.routeReserve === 2.25, 'clearance contract');
  const contained = (p) =>
    isPoint(p) && p[0] >= bounds.minX && p[0] <= bounds.maxX && p[1] >= bounds.minZ && p[1] <= bounds.maxZ;
  for (const list of [
    layout.terrain,
    layout.plannedHarborPieces,
    layout.placements,
    layout.locations,
    layout.stations,
    layout.routes,
  ])
    ensure(Array.isArray(list) && list.length > 0 && list.length <= 128, 'bounded rows');
  const shapes = [...layout.terrain, ...layout.plannedHarborPieces];
  ensure(ids(shapes).size === shapes.length, 'unique polygons');
  for (const shape of shapes) {
    ensure(
      id(shape.id) &&
        Array.isArray(shape.outline) &&
        shape.outline.every((p) => p && contained(point(p))) &&
        validatePolygon(shape.outline.map(point)),
      'invalid polygon',
    );
  }
  ensure(
    layout.terrain.every((m) => ['mainland', 'island', 'wetland', 'dock'].includes(m.kind)),
    'unknown terrain kind',
  );
  ensure(
    layout.plannedHarborPieces.length === Object.keys(harborInventory).length &&
      layout.plannedHarborPieces.every(
        (p) => harborInventory[p.id]?.[0] === p.group && harborInventory[p.id]?.[1] === p.role,
      ),
    'harbor piece inventory',
  );
  const assets = [...layout.placements, layout.boat];
  ensure(
    assets.length === Object.keys(profileIdentity).length &&
      ids(assets).size === assets.length &&
      new Set(assets.map((a) => a.profileId)).size === assets.length &&
      new Set(assets.map((a) => a.sha256)).size === assets.length,
    'distinct asset identities',
  );
  for (const a of assets) {
    ensure(
      id(a.id) &&
        id(a.profileId) &&
        profileIdentity[a.id] === a.profileId &&
        digest(a.sha256) &&
        Number.isSafeInteger(a.bytes) &&
        a.bytes > 0 &&
        a.bytes <= 350000 &&
        xyz(a.position) &&
        contained([a.position[0], a.position[2]]) &&
        Number.isFinite(a.yaw) &&
        Math.abs(a.yaw) <= Math.PI * 2 &&
        Number.isFinite(a.scale) &&
        a.scale > 0 &&
        a.scale <= 100,
      'invalid asset profile',
    );
  }
  ensure(
    layout.boat.id === 'trawler' && xyz(layout.boat.facing) && layout.boat.facing.join(',') === '1,0,0',
    'boat facing',
  );
  const locations = new Map(layout.locations.map((l) => [l.id, l]));
  ensure(
    locations.size === requiredLocations.length &&
      layout.locations.length === requiredLocations.length &&
      requiredLocations.every((key) => locations.has(key)),
    'six unique destinations',
  );
  ensure(
    Array.isArray(layout.existingPoisUnplaced) &&
      layout.existingPoisUnplaced.length === unplacedPois.length &&
      new Set(layout.existingPoisUnplaced).size === unplacedPois.length &&
      unplacedPois.every((id) => layout.existingPoisUnplaced.includes(id)),
    'unplaced POI inventory',
  );
  const clearance = createClearance(layout);
  for (const l of layout.locations) {
    ensure(
      locationIdentity[l.id]?.[0] === l.assetId && locationIdentity[l.id]?.[1] === l.state,
      'location asset/state identity',
    );
    ensure(
      id(l.id) &&
        typeof l.name === 'string' &&
        contained(l.marker) &&
        contained(l.arrival) &&
        !clearance.sweep(l.marker, l.marker, layout.routeReserve),
      'invalid marker',
    );
    if (l.state === 'marker-only') {
      ensure(
        l.assetId === null &&
          !Object.hasOwn(l, 'berth') &&
          !Object.hasOwn(l, 'approach') &&
          !Object.hasOwn(l, 'berthYaw') &&
          same(l.arrival, l.marker),
        'marker-only location claims berth',
      );
    } else {
      ensure(
        ['represented', 'central-only'].includes(l.state) &&
          layout.placements.some((a) => a.id === l.assetId) &&
          contained(l.berth) &&
          Number.isFinite(l.berthYaw) &&
          Math.abs(l.berthYaw) <= Math.PI * 2,
        'invalid represented berth',
      );
      ensure(
        Array.isArray(l.approach) &&
          l.approach.length >= 2 &&
          l.approach.length <= 32 &&
          l.approach.every(contained) &&
          same(l.approach[0], l.marker) &&
          same(l.approach.at(-2), l.arrival) &&
          same(l.approach.at(-1), l.berth) &&
          !same(l.marker, l.berth),
        'invalid approach',
      );
      l.approach.slice(1).forEach((b, i) => {
        ensure(
          !clearance.sweep(
            l.approach[i],
            b,
            i === l.approach.length - 2 ? layout.hullRadius : layout.routeReserve,
          ),
          'blocked approach',
        );
      });
    }
  }
  ensure(
    locations.get('bellwatch').legacyAlias === 'settings' &&
      locations.get('millhaven').legacyAlias === 'content',
    'distinct harbor profiles and aliases',
  );
  ensure(ids(layout.stations).size === layout.stations.length, 'duplicate station identity');
  for (const s of layout.stations) {
    ensure(
      id(s.id) &&
        stationIdentity[s.id]?.[0] === s.locationId &&
        stationIdentity[s.id]?.[1] === s.action &&
        locations.get(s.locationId)?.berth &&
        xyz(s.anchor) &&
        contained([s.anchor[0], s.anchor[2]]) &&
        s.sourceNode === stationIdentity[s.id]?.[2],
      'invalid station',
    );
  }
  ensure(layout.stations.length === Object.keys(stationIdentity).length, 'station set');
  const pairs = new Set();
  for (const route of layout.routes) {
    const a = locations.get(route.from),
      b = locations.get(route.to),
      key = routeKey(route.from, route.to);
    ensure(a && b && a !== b && !pairs.has(key), 'duplicate/unknown route');
    pairs.add(key);
    ensure(
      Array.isArray(route.path) &&
        route.path.length >= 2 &&
        route.path.length <= 64 &&
        route.path.every(contained) &&
        same(route.path[0], a.marker) &&
        same(route.path.at(-1), b.marker),
      'invalid path',
    );
    route.path.slice(1).forEach((p, i) => {
      ensure(
        !same(route.path[i], p) && !clearance.sweep(route.path[i], p, layout.routeReserve),
        'blocked chart route',
      );
    });
    ensure(
      contained(route.fishingPocket) &&
        route.path
          .slice(1)
          .some(
            (p, i) => segmentDistance(route.fishingPocket, route.fishingPocket, route.path[i], p) <= 0.01,
          ) &&
        !clearance.sweep(route.fishingPocket, route.fishingPocket, 8) &&
        Number.isSafeInteger(route.minimumRevealCount) &&
        route.minimumRevealCount >= 1,
      'invalid discovery obligation',
    );
  }
  ensure(pairs.size === 15, 'complete route matrix');
  const terrain = createClearance(layout, { terrainOnly: true });
  for (const piece of layout.plannedHarborPieces.filter((p) => p.group === 'bellwatch')) {
    const points = piece.outline.map(point);
    points.forEach((a, i) => {
      ensure(!terrain.sweep(a, points[(i + 1) % points.length], 1.5), 'Bellwatch on land');
    });
  }
  return layout;
}
