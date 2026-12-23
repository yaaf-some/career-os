import { float, length, max, positionWorld, sin, smoothstep, step, vec2, vec3 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { KitPlacement } from '../engine/glbKit';

/** The open sheds, in the studio's own units (see millhaven.studio.mjs): width, depth, eaves, arch
 * radius and where the lamps hang along the back wall. */
const SHEDS = {
  netshed: {
    w: 1.8,
    d: 1.5,
    wall: 0.72,
    r: 0.9,
    // the lamp, and a weaker spill on the left so the whole opening reads as one room
    lamps: [
      [0.15, 1],
      [-0.5, 0.6],
    ],
  },
  boatshed: {
    w: 2.2,
    d: 2.0,
    wall: 0.85,
    r: 1.1,
    lamps: [
      [-0.45, 1],
      [0.5, 1],
    ],
  },
} as const;

/**
 * Lamp light inside the two open sheds, worked out per pixel so it costs no triangles:
 * `pool` is warm light on the back wall and floor that fades unevenly into the upper corners,
 * `room` marks that lit part (for a cool daylight fill), and `front` marks what stands clear
 * of it (the hull), which stays dark against it. `yard` is the boatyard shed's part of `room`: its
 * wide wall takes less light by day than the net loft's.
 */
export function shedLight(pieces: readonly KitPlacement[], origin: { x: number; z: number }) {
  const p = positionWorld;
  let pool: Node<'float'> = float(0);
  let room: Node<'float'> = float(0);
  let front: Node<'float'> = float(0);
  let yard: Node<'float'> = float(0);
  for (const e of pieces) {
    const shed = SHEDS[e.piece as keyof typeof SHEDS];
    const [ax, ay, az] = e.at;
    if (!shed || ax === undefined || ay === undefined || az === undefined) continue;
    const s = e.scale ?? 1;
    // studio metres from the shed's centre: x across, y up from the floor, z toward the bay
    const x = p.x.sub(origin.x + ax).div(s);
    const y = p.y.sub(ay).div(s);
    const z = p.z.sub(origin.z + az).div(s);
    const under = max(
      step(y, float(shed.wall)),
      step(length(vec2(x, y.sub(shed.wall))), float(shed.r - 0.07)),
    );
    const inside = step(x.abs(), float(shed.w / 2 - 0.035))
      .mul(step(float(-shed.d / 2), z))
      .mul(step(z, float(shed.d / 2 - 0.02)))
      .mul(step(float(0), y))
      .mul(under);
    // The loft lights everything behind its opening. The boatyard lights only its walls, floor and
    // arch, so the hull standing in the middle of the floor stays dark against them.
    const behind = step(z, float(shed.d / 2 - 0.45));
    const shell = max(
      max(step(z, float(0.36 - shed.d / 2)), step(float(shed.w / 2 - 0.13), x.abs())),
      max(step(y, float(0.075)), step(float(shed.wall), y)),
    );
    const back = e.piece === 'boatshed' ? inside.mul(shell) : inside.mul(behind);
    for (const [lx, strength] of shed.lamps) {
      const lamp = vec3(
        x.sub(lx),
        y.sub(shed.wall * 0.82 - 0.14).mul(1.25),
        z.add(shed.d / 2 - 0.22).mul(0.6),
      );
      const fall = max(float(1).sub(length(lamp).div(1.15)), float(0));
      pool = pool.add(fall.mul(fall).mul(back).mul(strength));
    }
    room = max(room, back);
    if (e.piece === 'boatshed') yard = max(yard, back);
    // how much of the baked lamp spill is taken off what stands clear: more in the loft, where the
    // approved room is darker at the front, than on the ship, whose timbers are already near black
    front = max(front, inside.mul(float(1).sub(back)).mul(e.piece === 'boatshed' ? 0.3 : 0.7));
  }
  // blotchy, so the two pools never read as matching discs; dimmer high up under the roof
  const blotch = sin(p.x.mul(3.1).add(p.y.mul(1.7)))
    .mul(sin(p.y.mul(4.3).sub(p.x.mul(1.3))))
    .mul(0.2)
    .add(0.9);
  const roofShade = float(1).sub(smoothstep(float(1.5), float(2.7), p.y).mul(0.6));
  return { pool: pool.mul(blotch).mul(roofShade), room: room.mul(roofShade), front, yard };
}
