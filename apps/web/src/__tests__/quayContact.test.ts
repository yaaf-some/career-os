import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import manifest from '@career-os/assets/manifest.json';
import { beforeAll, describe, expect, it } from 'vitest';
import { createBoatState, stepBoat } from '@/app/world/stage/engine/boatController';
import { quayCollision } from '@/app/world/stage/shaders/landmarkClearance';

let field: Awaited<ReturnType<typeof quayCollision>>;
beforeAll(async () => {
  const file = manifest.assets.sunken.export.file.split('/').pop() as string;
  field = await quayCollision(new Uint8Array(readFileSync(resolve(__dirname, '../../public/models', file))));
});

/** Holds the stick at `angle` off head-on into the quay, which faces -x, for five seconds. */
function sail(angle: number, fromZ: number) {
  const a = (angle * Math.PI) / 180;
  const joy = { active: true, dx: Math.cos(a), dy: Math.sin(a) };
  let boat = { ...createBoatState(), x: 21, z: fromZ, yaw: -a };
  const zs: number[] = [];
  for (let i = 0; i < 300; i++) {
    boat = stepBoat(boat, joy, null, 0, 1 / 60, i / 60, 0, undefined, [field]);
    zs.push(boat.z);
  }
  return { boat, zs };
}

describe('hull contact at the Sunken Sun quay', () => {
  it.each([-60, -45, -30, -20, 20, 30, 45, 60])('slides along it at %i degrees', (angle) => {
    for (const offset of [-1.5, -0.5, 0.5, 1.5]) {
      const from = 8.2 + offset - Math.sign(angle) * 1.5;
      const { boat, zs } = sail(angle, from);
      // Either it is still travelling, or it has already run past an end of the quay.
      const past = boat.z < 4.6 || boat.z > 11.6;
      const moving = Math.abs(zs[299] - zs[269]) > 0.1;
      expect(
        past || moving,
        `from z=${from.toFixed(1)} stuck at ${boat.x.toFixed(2)},${boat.z.toFixed(2)}`,
      ).toBe(true);
    }
  });
});
