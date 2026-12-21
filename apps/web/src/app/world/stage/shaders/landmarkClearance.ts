import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { Box3, Triangle, Vector3 } from 'three/webgpu';
import { type KitPlacement, mergeKit, readKit } from '@/app/world/stage/engine/glbKit';
import { BAY_ISLANDS, SETTINGS_TOWN } from '@/app/world/stage/engine/sdf';
import town from '@/app/world/stage/models/bellwatch-layout.json';
import watch from '@/app/world/stage/models/lastwatch-layout.json';
import village from '@/app/world/stage/models/sunken-layout.json';
import { buildSculptedIslandGeometry } from '@/app/world/stage/shaders/archipelago';
import { SUNKEN_SITE } from '@/app/world/stage/shaders/sunkenGlb';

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
      if (!/^(house_|bell_tower|lighthouse|keeper|villa|high_house|belfry|loggia)/.test(placement.piece))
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
