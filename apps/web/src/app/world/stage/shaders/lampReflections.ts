// The one lamp-reflection effect every place shares (S8-04): soft amber columns on the water, laid
// from each lit window toward the camera. It lives inside the ocean material, so it adds no draw.
// Cost per water pixel: one distance test per place, and up to five short iterations near a place.

import { abs, clamp, dot, Fn, float, fract, If, int, Loop, max, sin, uniformArray } from 'three/tsl';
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
  type LampColumn,
  type LampEmitter,
  lampNight,
  lampSeed,
  litColumns,
  withOpenings,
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
    // a dark pane on a lit material throws nothing
    const lit = o.geometry.getAttribute('aLit');
    for (let n = 0; n < count; n++) {
      world.copy(o.matrixWorld);
      if (o instanceof InstancedMesh) {
        o.getMatrixAt(n, instance);
        world.multiply(instance);
      }
      for (let i = 0; i + 2 < corners; i += 3) {
        if (lit && lit.getX(index ? index.getX(i) : i) <= 0) continue;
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
  // xy: the lamp on the map, z: how far its light carries, w: its strength.
  const lamps = Array.from({ length: slots }, () => new Vector4());
  // Each column's own shape. x, y: bend rate and phase; z: dash phase; w: how the sea's ripple moves it.
  const shapes = Array.from({ length: slots }, () => new Vector4());
  // xy: the disc the place's columns stay inside, z: its radius squared, w: how many there are.
  const places = LAMP_PLACES.map(() => new Vector4());
  const uLamps = uniformArray(lamps, 'vec4');
  const uShapes = uniformArray(shapes, 'vec4');
  const uPlaces = uniformArray(places, 'vec4');
  let columns: LampColumn[][] = [];

  /**
   * Light at a water point. `toCam` is the flat unit direction to the camera; `ripple` is the sea's
   * own roughness there, which bends and breaks each column its own way.
   */
  const sample = (at: Vec2Node, toCam: Vec2Node, ripple: FloatNode): FloatNode =>
    Fn(() => {
      const sum = float(0).toVar();
      LAMP_PLACES.forEach((_, p) => {
        const place = uPlaces.element(p) as unknown as Node<'vec4'>;
        const from = at.sub(place.xy);
        // Water outside the disc, and every place by day, costs only this test.
        If(dot(from, from).lessThan(place.z), () => {
          Loop(int(place.w), ({ i }) => {
            const slot = i.add(p * LAMPS_PER_PLACE);
            const lamp = uLamps.element(slot) as unknown as Node<'vec4'>;
            const shape = uShapes.element(slot) as unknown as Node<'vec4'>;
            const rel = at.sub(lamp.xy);
            const along = dot(rel, toCam);
            const bend = sin(along.mul(shape.x).add(shape.y));
            const across = rel.x
              .mul(toCam.y)
              .sub(rel.y.mul(toCam.x))
              .add(bend.mul(0.09))
              .add(ripple.mul(shape.w));
            // Narrow and bright at the foot, wider and fainter as it runs out.
            const width = max(along, float(0)).mul(0.04).add(shape.x.mul(0.05).add(0.08));
            const soft = clamp(float(1).sub(across.div(width).pow2()), 0, 1);
            // Broken at uneven places: the spacing is pushed about by the bend and the sea's ripple,
            // so the breaks never stack up into rungs.
            const phase = along
              .mul(shape.x.mul(0.21))
              .add(shape.z)
              .add(bend.mul(0.28))
              .add(ripple.mul(2.6).mul(shape.w));
            const dash = clamp(abs(fract(phase).sub(0.5)).mul(3.2).sub(0.35), 0.16, 1);
            sum.addAssign(
              soft
                .mul(soft)
                .mul(dash)
                .mul(clamp(along.mul(1.1).add(0.3), 0, 1))
                .mul(clamp(lamp.z.sub(along).div(lamp.z.mul(0.55)), 0, 1))
                .mul(lamp.w),
            );
          });
        });
      });
      // Neighbouring columns merge without burning out.
      return sum.div(sum.add(1));
    })() as unknown as FloatNode;

  return {
    sample,
    /** Reads the lamps that are in the scene now. Call again whenever a model arrives. */
    rebuild(root: Object3D, glow: ReadonlySet<Material>) {
      columns = buildLampColumns(withOpenings(collectLampEmitters(root, glow)));
      return columns.map((c) => c.length);
    },
    /** Once a frame: picks the columns this camera sees and moves them with the water. */
    aim(camX: number, camZ: number, day: number, seconds: number) {
      const night = lampNight(day);
      columns.forEach((all, p) => {
        const lit = litColumns(all, camX, camZ);
        lit.columns.forEach((c, i) => {
          const slot = p * LAMPS_PER_PLACE + i;
          const rate = 2 + lampSeed(c.x, c.z, 1) * 2.4;
          const drift = seconds * (0.7 + lampSeed(c.x, c.z, 2) * 0.8);
          const sway = lampSeed(c.x, c.z, 3) - 0.5;
          lamps[slot].set(c.x, c.z, c.length, c.gain * Math.min(night, LAMP_PLACES[p].ceiling ?? 1));
          shapes[slot].set(
            rate,
            (lampSeed(c.x, c.z, 4) * Math.PI * 2 - drift) % (Math.PI * 2),
            (lampSeed(c.x, c.z, 5) - drift * 0.12) % 1,
            Math.sign(sway) * (0.25 + Math.abs(sway) * 0.7),
          );
        });
        places[p].set(lit.x, lit.z, night > 0 ? lit.radius ** 2 : 0, lit.columns.length);
      });
    },
  };
}

export type LampReflections = ReturnType<typeof createLampReflections>;
