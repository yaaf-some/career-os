import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Box3, Group, Mesh, Triangle, Vector3 } from 'three/webgpu';
import { KitCollision } from '@/app/world/stage/engine/collision';
import { type KitPlacement, mergeKit, readKit } from '@/app/world/stage/engine/glbKit';
import { registerKitMesh } from '@/app/world/stage/engine/kitCollisionMesh';
import { POI_LANDMARKS } from '@/app/world/stage/engine/pois';
import { BAY_ISLANDS, SETTINGS_TOWN } from '@/app/world/stage/engine/sdf';
import town from '@/app/world/stage/models/bellwatch-layout.json';
import watch from '@/app/world/stage/models/lastwatch-layout.json';
import village from '@/app/world/stage/models/sunken-layout.json';
import { buildSculptedIslandGeometry } from '@/app/world/stage/shaders/archipelago';
import { POI_LAYOUTS, type PoiKitPrefix } from '@/app/world/stage/shaders/poiGlb';
import { buildSunken, SUNKEN_SITE } from '@/app/world/stage/shaders/sunkenGlb';

function island(id: string) {
  const site = BAY_ISLANDS.find((i) => i.id === id);
  if (!site) throw new Error(id);
  return site;
}

/** Offline geometry check for the studio layouts. Never imported by the scene. */
export async function checkLandmarkClearance(
  bytes: Record<'lastwatch' | 'sunken' | 'bellwatch', Uint8Array>,
) {
  const problems: string[] = [];
  await MeshoptDecoder.ready;
  const terrain = ['bell-rise', 'stack-n', SUNKEN_SITE.islandId].flatMap((id) => {
    const geo = buildSculptedIslandGeometry(island(id));
    const pos = geo.getAttribute('position');
    const point = (i: number) => new Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
    const faces: Triangle[] = [];
    for (let i = 0; i < pos.count; i += 3) faces.push(new Triangle(point(i), point(i + 1), point(i + 2)));
    geo.dispose();
    return faces;
  });
  function check(
    id: 'lastwatch' | 'sunken' | 'bellwatch',
    placements: readonly (KitPlacement & { far?: string | null })[],
    site: { x: number; z: number; height: number },
    yaw = 0,
    scale = 1,
  ) {
    const kit = readKit(bytes[id], MeshoptDecoder);
    for (const placement of placements) {
      // Footings, terrace walls and piles deliberately seat into the supporting rock.
      if (
        !/^(house_|bell_tower|lighthouse|keeper|cottage_|shed_|villa|high_house|belfry|loggia)/.test(
          placement.piece,
        )
      )
        continue;
      for (const piece of new Set([placement.piece, placement.far])) {
        if (!piece) continue;
        const { parts } = mergeKit(kit, [{ ...placement, piece }]);
        const bounds = new Box3();
        for (const part of Object.values(parts)) {
          const p = part.position;
          for (let i = 0; i < p.length; i += 3) {
            const x = p[i] * scale,
              z = p[i + 2] * scale;
            bounds.expandByPoint(
              new Vector3(
                site.x + x * Math.cos(yaw) + z * Math.sin(yaw),
                site.height + p[i + 1] * scale,
                site.z + z * Math.cos(yaw) - x * Math.sin(yaw),
              ),
            );
          }
        }
        // Include walls, eaves and windows but exclude the subfloor plinth.
        bounds.min.y = Math.max(bounds.min.y, site.height + placement.at[1] * scale);
        if (bounds.isEmpty() || terrain.some((face) => bounds.intersectsTriangle(face)))
          problems.push(id + ':' + piece + ' at ' + placement.at.join(','));
      }
    }
  }
  check('lastwatch', watch.pieces, island('bell-rise'));
  check('sunken', village.pieces, island(SUNKEN_SITE.islandId), SUNKEN_SITE.yaw, SUNKEN_SITE.scale);
  check('bellwatch', town.pieces, { ...SETTINGS_TOWN, height: 0 });
  return problems;
}
/** The village's solid edges at the waterline, placed as the scene places them. */
export async function quayCollision(bytes: Uint8Array) {
  const model = await buildSunken(bytes);
  const site = island(SUNKEN_SITE.islandId);
  const group = new Group();
  group.position.set(site.x, site.height, site.z);
  group.rotation.y = SUNKEN_SITE.yaw;
  group.scale.setScalar(SUNKEN_SITE.scale);
  group.add(new Mesh(model.paint));
  const field = new KitCollision();
  registerKitMesh(field, group);
  return field;
}

/** World heights of each quay run: the bottom of its wall and its walking deck. */
export async function quayHeights(bytes: Uint8Array) {
  await MeshoptDecoder.ready;
  const kit = readKit(bytes, MeshoptDecoder);
  const { height } = island(SUNKEN_SITE.islandId);
  const toWorld = (y: number) => height + y * SUNKEN_SITE.scale;
  return village.pieces
    .filter((p) => /^quay(_end)?$/.test(p.piece))
    .map((run) => {
      let foot = Infinity;
      for (const part of Object.values(mergeKit(kit, [run]).parts))
        for (let i = 1; i < part.position.length; i += 3) foot = Math.min(foot, toWorld(part.position[i]));
      return { foot, deck: toWorld(run.at[1]) };
    });
}
/** Endpoints in the village frame, decoded from the shipped kit. */
export async function villagePaths(bytes: Uint8Array, distant: boolean) {
  await MeshoptDecoder.ready;
  const kit = readKit(bytes, MeshoptDecoder);
  const doors: Vector3[] = [];
  const paths: { start: Vector3; end: Vector3; halfWidth: number }[] = [];
  for (const entry of village.pieces) {
    const piece = distant ? entry.far : entry.piece;
    if (!piece) continue;
    const { anchors } = mergeKit(kit, [{ ...entry, piece }], [piece]);
    const points = new Map(anchors.map(({ key, at }) => [key, new Vector3(...at)]));
    const door = points.get(`${piece}:door`);
    if (door) doors.push(door);
    const start = points.get(`${piece}:start`);
    const end = points.get(`${piece}:end`);
    if (start && end) {
      const paving = kit.get(piece)?.parts.paint;
      if (!paving) throw new Error(piece);
      let halfWidth = 0;
      for (let i = 2; i < paving.position.length; i += 3)
        halfWidth = Math.max(halfWidth, Math.abs(paving.position[i]));
      paths.push({ start, end, halfWidth: halfWidth * (entry.scale ?? 1) });
    }
  }
  return { doors, paths };
}

/** Checks that every piece in every kit-built POI stays clear of all rendered BAY_ISLANDS faces. */
export async function checkPoiClearance(bytes: Record<PoiKitPrefix, Uint8Array>) {
  await MeshoptDecoder.ready;
  const terrain: Triangle[] = [];
  for (const isl of BAY_ISLANDS) {
    const geo = buildSculptedIslandGeometry(isl);
    const pos = geo.getAttribute('position');
    const pt = (i: number) => new Vector3(pos.getX(i), pos.getY(i), pos.getZ(i));
    for (let i = 0; i < pos.count; i += 3) terrain.push(new Triangle(pt(i), pt(i + 1), pt(i + 2)));
    geo.dispose();
  }
  const decoded = new Map(
    (Object.keys(bytes) as PoiKitPrefix[]).map((p) => [p, readKit(bytes[p], MeshoptDecoder)]),
  );
  const problems: string[] = [];
  for (const landmark of POI_LANDMARKS) {
    for (const placement of POI_LAYOUTS[landmark.id].pieces) {
      const [prefix, name] = placement.piece.split(':') as [PoiKitPrefix, string];
      const kit = decoded.get(prefix);
      if (!kit) throw new Error(`missing kit ${prefix}`);
      const { parts } = mergeKit(kit, [{ ...placement, piece: name }]);
      const bounds = new Box3();
      for (const part of Object.values(parts)) {
        const p = part.position;
        for (let i = 0; i < p.length; i += 3) bounds.expandByPoint(new Vector3(p[i], p[i + 1], p[i + 2]));
      }
      if (terrain.some((face) => bounds.intersectsTriangle(face))) {
        problems.push(`${landmark.id}:${placement.piece} at ${placement.at.join(',')}`);
      }
    }
  }
  return problems;
}

const GROUND_PREFIX =
  /^(bw:stilts_|mh:pier|mh:footing|mh:pontoon|mh:float|lw:footing|lw:landing|ls:cliff_|ls:sea_stack|ls:beach_strip|ls:rock_|ls:shingle)/;
const DECK_SUPPORTED_PREFIX =
  /^(bw:house_|bw:berth_props|bw:gallery_rail|mh:boatshed|mh:workshop|mh:house_|mh:stack|mh:awning|mh:crane|mh:crates|mh:barrels|mh:lamp|cn:|lw:keeper|lw:path|ss:return_wall)/;

/** Verifies every POI foundation touches the waterline and deck-supported pieces sit on decks. */
export async function checkPoiSeating(bytes: Record<PoiKitPrefix, Uint8Array>) {
  await MeshoptDecoder.ready;
  const decoded = new Map(
    (Object.keys(bytes) as PoiKitPrefix[]).map((p) => [p, readKit(bytes[p], MeshoptDecoder)]),
  );
  const problems: string[] = [];
  for (const landmark of POI_LANDMARKS) {
    for (const placement of POI_LAYOUTS[landmark.id].pieces) {
      const [prefix, name] = placement.piece.split(':') as [PoiKitPrefix, string];
      const kit = decoded.get(prefix);
      if (!kit) throw new Error(`missing kit ${prefix}`);
      const { parts } = mergeKit(kit, [{ ...placement, piece: name }]);
      let minY = Infinity;
      let maxY = -Infinity;
      for (const part of Object.values(parts)) {
        for (let i = 1; i < part.position.length; i += 3) {
          minY = Math.min(minY, part.position[i]);
          maxY = Math.max(maxY, part.position[i]);
        }
      }
      if (GROUND_PREFIX.test(placement.piece)) {
        if (minY > 0.05) {
          problems.push(`${landmark.id}:${placement.piece} floats above waterline (${minY.toFixed(2)})`);
        }
        if (maxY <= 0.05) {
          problems.push(`${landmark.id}:${placement.piece} submerged below waterline (${maxY.toFixed(2)})`);
        }
      } else if (DECK_SUPPORTED_PREFIX.test(placement.piece)) {
        if (placement.at[1] < 0.3 || placement.at[1] > 1.05) {
          problems.push(`${landmark.id}:${placement.piece} off deck height (${placement.at[1]})`);
        }
      }
    }
  }
  return problems;
}
