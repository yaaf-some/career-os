// The one lamp-reflection effect every place shares (S8-04): soft amber columns on the water, laid
// from each lit window toward the camera. It lives inside the ocean material, so it adds no draw.
// Cost per water pixel: one distance test per place, and eight short iterations near a place.

import { abs, dot, Fn, float, If, Loop, max, smoothstep, uniform, uniformArray, vec2 } from 'three/tsl';
import {
  InstancedMesh,
  type Material,
  Matrix4,
  Mesh,
  type Node,
  type Object3D,
  Vector3,
  Vector4,
} from 'three/webgpu';
import {
  buildLampColumns,
  LAMP_PLACES,
  LAMPS_PER_PLACE,
  type LampEmitter,
  lampNight,
} from '../engine/lampPaths';

type FloatNode = Node<'float'>;
type Vec2Node = Node<'vec2'>;

/** Every lit triangle under `root` that wears one of the window materials, in world space. */
export function collectLampEmitters(root: Object3D, glow: ReadonlySet<Material>): LampEmitter[] {
  const out: LampEmitter[] = [];
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const world = new Matrix4();
  const instance = new Matrix4();
  const shown = (o: Object3D | null): boolean => !o || (o.visible && shown(o.parent));
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!(o instanceof Mesh) || !glow.has(o.material as Material)) return;
    // Kit meshes hide by distance, so their own flag says nothing; a hidden parent or stand-in does.
    if (o.name.endsWith(':lod') || !shown(o.name.startsWith('kit:') ? o.parent : o)) return;
    const at = o.geometry.getAttribute('position');
    if (!at) return;
    const index = o.geometry.index;
    const corners = index ? index.count : at.count;
    const count = o instanceof InstancedMesh ? o.count : 1;
    for (let n = 0; n < count; n++) {
      world.copy(o.matrixWorld);
      if (o instanceof InstancedMesh) {
        o.getMatrixAt(n, instance);
        world.multiply(instance);
      }
      for (let i = 0; i + 2 < corners; i += 3) {
        for (const [k, v] of [a, b, c].entries())
          v.fromBufferAttribute(at, index ? index.getX(i + k) : i + k).applyMatrix4(world);
        const x = (a.x + b.x + c.x) / 3;
        const y = (a.y + b.y + c.y) / 3;
        const z = (a.z + b.z + c.z) / 3;
        const area = b.sub(a).cross(c.sub(a)).length() / 2;
        out.push({ x, y, z, area });
      }
    }
  });
  return out;
}

export function createLampReflections() {
  const slots = LAMP_PLACES.length * LAMPS_PER_PLACE;
  // xy: the lamp on the map, z: how far its light carries, w: its strength (0 = empty slot).
  const lamps = Array.from({ length: slots }, () => new Vector4());
  // xy: the way out of its place.
  const facings = Array.from({ length: slots }, () => new Vector4());
  const uLamps = uniformArray(lamps, 'vec4');
  const uFacings = uniformArray(facings, 'vec4');
  const uNight = uniform(0);

  /** Light at a water point. `toCam` is the flat unit direction to the camera; `ripple` bends it. */
  const sample = (at: Vec2Node, toCam: Vec2Node, ripple: FloatNode): FloatNode =>
    Fn(() => {
      const sum = float(0).toVar();
      LAMP_PLACES.forEach((place, p) => {
        const reach = place.radius + 9;
        const from = at.sub(vec2(place.x, place.z));
        If(uNight.greaterThan(0).and(dot(from, from).lessThan(reach * reach)), () => {
          Loop(LAMPS_PER_PLACE, ({ i }) => {
            const lamp = uLamps.element(i.add(p * LAMPS_PER_PLACE)) as unknown as Node<'vec4'>;
            const out = uFacings.element(i.add(p * LAMPS_PER_PLACE)) as unknown as Node<'vec4'>;
            const rel = at.sub(lamp.xy);
            const along = dot(rel, toCam);
            const across = abs(rel.x.mul(toCam.y).sub(rel.y.mul(toCam.x)).add(ripple));
            // Narrow and bright at the foot, wider and fainter as it runs out.
            const width = max(along, float(0)).mul(0.045).add(0.24);
            const soft = smoothstep(width, float(0), across);
            sum.addAssign(
              soft
                .mul(soft)
                .mul(smoothstep(float(-0.3), float(0.8), along))
                .mul(smoothstep(lamp.z, lamp.z.mul(0.45), along))
                .mul(smoothstep(float(-0.35), float(0.6), dot(out.xy, toCam)))
                .mul(lamp.w),
            );
          });
        });
      });
      // Neighbouring columns merge without burning out.
      return sum.div(sum.add(1)).mul(uNight);
    })() as unknown as FloatNode;

  return {
    sample,
    /** Reads the lamps that are in the scene now. Call again whenever a model arrives. */
    rebuild(root: Object3D, glow: ReadonlySet<Material>) {
      const places = buildLampColumns(collectLampEmitters(root, glow));
      places.forEach((columns, p) => {
        for (let i = 0; i < LAMPS_PER_PLACE; i++) {
          const column = columns[i];
          const slot = p * LAMPS_PER_PLACE + i;
          lamps[slot].set(column?.x ?? 0, column?.z ?? 0, column?.length ?? 1, column?.gain ?? 0);
          facings[slot].set(column?.outX ?? 0, column?.outZ ?? 1, 0, 0);
        }
      });
      return places.map((columns) => columns.length);
    },
    setDay(day: number) {
      uNight.value = lampNight(day);
    },
  };
}

export type LampReflections = ReturnType<typeof createLampReflections>;
