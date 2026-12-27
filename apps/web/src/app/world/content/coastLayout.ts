import {
  type CoastPoint,
  createClearance,
  isPoint,
  point,
  polygonStrictInterior,
  segmentDistance,
  validatePolygon,
} from './coastGeometry.ts';

export type CoastLayout = typeof import('./broken-coast-v1.json');
export type ReadonlyCoastLayout = DeepReadonly<CoastLayout>;
export type DeepReadonly<T> = T extends object ? { readonly [K in keyof T]: DeepReadonly<T[K]> } : T;
const fail = (reason: string): never => {
  throw Error(reason);
};
function ensure(condition: unknown, reason: string): asserts condition {
  if (!condition) fail(reason);
}
const ids = (rows: readonly { id: string }[]) => new Set(rows.map((r) => r.id));
const same = (a: readonly number[] | undefined, b: readonly number[] | undefined) =>
  !!a && !!b && a[0] === b[0] && a[1] === b[1];
const id = (s: unknown): s is string => typeof s === 'string' && /^[a-z][a-z0-9.-]*$/.test(s);
const xyz = (p: unknown): p is readonly [number, number, number] =>
  Array.isArray(p) && p.length === 3 && p.every(Number.isFinite);
const digest = (s: unknown) => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
const stationIdentity: Readonly<Record<string, readonly string[]>> = {
  'wheelhouse.cast-off': ['wheelhouse', 'cast-off'],
  'wheelhouse.desk': ['wheelhouse', 'desk'],
  'wheelhouse.haul': ['wheelhouse', 'haul'],
  'wheelhouse.board': ['wheelhouse', 'board'],
  'bellwatch.landing': ['bellwatch', 'visit', 'bellwatch_landing'],
  'millhaven.landing': ['millhaven', 'visit', 'millhaven_landing'],
};
// Fixed v1 content inventory. Adding/removing/reassigning a location, harbor piece or existing POI
// is a deliberate future content/schema revision, not a permissive fallback.
const locationIdentity: Readonly<Record<string, readonly (string | null)[]>> = {
  wheelhouse: ['wharf', 'represented'],
  bellwatch: ['bellwatch', 'represented'],
  millhaven: ['millhaven', 'central-only'],
  'last-watch': [null, 'marker-only'],
  'sunken-sun': [null, 'marker-only'],
  'bell-marsh': [null, 'marker-only'],
};
const requiredLocations = Object.keys(locationIdentity);
const unplacedPois = ['saltworks-cannery', 'galewatch-wreck', 'cindercliff-hamlet'];
const profileIdentity: Readonly<Record<string, string>> = {
  wharf: 'wheelhouse-wharf-contact-v1',
  bellwatch: 'bellwatch-offshore-cluster-v1',
  millhaven: 'millhaven-central-waterfront-v1',
  trawler: 'trawler-textured-rig-v1',
};
const terrainInventory: Readonly<Record<string, string>> = {
  'west-mainland': 'mainland',
  'last-watch-rock': 'island',
  'last-watch-skerries': 'island',
  'east-upper-spine': 'island',
  'east-lower-spine': 'island',
  'sunken-sun-reef': 'island',
  'southeast-rocks': 'island',
  'southern-skerries': 'island',
  'marsh-reed-terrace': 'wetland',
  'wheelhouse-deck': 'dock',
};
const harborInventory: Readonly<Record<string, readonly string[]>> = {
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
export const routeKey = (a: string, b: string) => [a, b].sort().join('/');
export function directedPath(layout: ReadonlyCoastLayout, from: string, to: string): CoastPoint[] {
  const route = layout.routes.find((r) => routeKey(r.from, r.to) === routeKey(from, to));
  ensure(route && from !== to, 'unknown route');
  const path = route.path.map((p) => {
    ensure(isPoint(p), 'invalid route point');
    return [p[0], p[1]] as const;
  });
  return route.from === from ? path : path.reverse();
}
export function berthPath(layout: ReadonlyCoastLayout, from: string, to: string): CoastPoint[] {
  const a = layout.locations.find((l) => l.id === from);
  const b = layout.locations.find((l) => l.id === to);
  ensure(a?.berth && b?.berth && a.approach && b.approach, 'unrepresented berth');
  const path = (rows: readonly (readonly number[])[]) =>
    rows.map((p) => {
      ensure(isPoint(p), 'invalid approach point');
      return [p[0], p[1]] as const;
    });
  return path(a.approach)
    .reverse()
    .concat(directedPath(layout, from, to).slice(1), path(b.approach).slice(1));
}

/** Strict v1 geometry contract. This verifies content shape and filled geometry, not model bytes or finished art. */
export function validateLayout(layout: CoastLayout): CoastLayout {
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
  const contained = (p: unknown): p is CoastPoint =>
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
    layout.terrain.length === Object.keys(terrainInventory).length &&
      layout.terrain.every((m) => terrainInventory[m.id] === m.kind),
    'terrain inventory',
  );
  ensure(
    layout.plannedHarborPieces.length === Object.keys(harborInventory).length &&
      layout.plannedHarborPieces.every(
        (p) => harborInventory[p.id]?.[0] === p.group && harborInventory[p.id]?.[1] === p.role,
      ),
    'harbor piece inventory',
  );
  const mainland = layout.terrain.find((s) => s.id === 'west-mainland');
  ensure(mainland, 'missing west mainland');
  const mainlandOutline = mainland.outline.map(point);
  const geology = createClearance(layout, { terrainOnly: true });
  for (const piece of layout.plannedHarborPieces) {
    const points = piece.outline.map(point);
    if (piece.role === 'dry') {
      ensure(polygonStrictInterior(points, mainlandOutline), 'dry harbor piece outside mainland');
    } else if (piece.group === 'millhaven' && (piece.role === 'wet-deck' || piece.role === 'working-water')) {
      for (let i = 0; i < points.length; i++)
        ensure(!geology.sweep(points[i], points[(i + 1) % points.length], 0.35), 'wet harbor piece on land');
    } else if (piece.role === 'transition') {
      const wet = points.some((p) => !geology.sweep(p, p, 0)),
        dry = points.some((p) => geology.sweep(p, p, 0) === 'west-mainland');
      ensure(wet && dry, 'shore transition does not cross mainland boundary');
    }
  }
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
  const checked = (p: unknown): CoastPoint => {
    ensure(isPoint(p), 'invalid point');
    return p;
  };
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
        !clearance.sweep(checked(l.marker), checked(l.marker), layout.routeReserve),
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
          typeof l.berthYaw === 'number' &&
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
      const approach = l.approach;
      approach.slice(1).forEach((b, i) => {
        ensure(
          !clearance.sweep(
            checked(approach[i]),
            checked(b),
            i === approach.length - 2 ? layout.hullRadius : layout.routeReserve,
          ),
          'blocked approach',
        );
      });
    }
  }
  ensure(
    locations.get('bellwatch')?.legacyAlias === 'settings' &&
      locations.get('millhaven')?.legacyAlias === 'content',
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
        !same(route.path[i], p) && !clearance.sweep(checked(route.path[i]), checked(p), layout.routeReserve),
        'blocked chart route',
      );
    });
    ensure(
      contained(route.fishingPocket) &&
        route.path
          .slice(1)
          .some(
            (p, i) =>
              segmentDistance(
                checked(route.fishingPocket),
                checked(route.fishingPocket),
                checked(route.path[i]),
                checked(p),
              ) <= 0.01,
          ) &&
        !clearance.sweep(checked(route.fishingPocket), checked(route.fishingPocket), 8) &&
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
