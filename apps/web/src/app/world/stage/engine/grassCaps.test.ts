import { readFileSync } from 'node:fs';
import manifest from '@career-os/assets/manifest.json';
import { Ray, Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { readKit } from '../pipelineGlb';

/** A grass cap sits on its rock: looking straight down through any part of it, there is rock
 * close underneath. A cap turned or grown past its crag hangs over open air. */
const file = manifest.assets.landscape.export.file.split('/').pop() as string;
const glb = readFileSync('public/models/' + file);
const kit = await readKit(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength) as ArrayBuffer);

function overhang(name: string) {
  const moss: Vector3[][] = [];
  const rock: Vector3[][] = [];
  for (const p of kit.primitives.filter((p) => p.name === name)) {
    for (let t = 0; t < p.index.length; t += 3) {
      const ids = [p.index[t], p.index[t + 1], p.index[t + 2]];
      const tri = ids.map((i) => new Vector3().fromArray(p.position, i * 3));
      let [r, g, b] = [0, 0, 0];
      for (const i of ids) {
        r += p.color?.[i * 4] ?? 0;
        g += p.color?.[i * 4 + 1] ?? 0;
        b += p.color?.[i * 4 + 2] ?? 0;
      }
      (g > r * 1.08 && g > b * 1.3 ? moss : rock).push(tri);
    }
  }
  const ray = new Ray(new Vector3(), new Vector3(0, -1, 0));
  const hit = new Vector3();
  let [samples, hanging] = [0, 0];
  for (const [a, b, c] of moss) {
    const normal = new Vector3().subVectors(b, a).cross(new Vector3().subVectors(c, a));
    const area = normal.length() / 2;
    if (area < 1e-5 || normal.y / (area * 2) < 0.7) continue;
    for (const [u, v] of [
      [1 / 3, 1 / 3],
      [0.8, 0.1],
      [0.1, 0.8],
      [0.1, 0.1],
    ]) {
      ray.origin
        .copy(a)
        .multiplyScalar(1 - u - v)
        .addScaledVector(b, u)
        .addScaledVector(c, v);
      ray.origin.y -= 0.01;
      samples += area;
      const seated = rock.some(
        ([d, e, f]) => ray.intersectTriangle(d, e, f, false, hit) && ray.origin.y - hit.y < 0.6,
      );
      if (!seated) hanging += area;
    }
  }
  return { samples, share: hanging / samples };
}

describe('grass caps', () => {
  it.each(['cliff_face_a', 'cliff_face_b', 'cliff_corner', 'cliff_corner_lod1'])(
    'seats the turf of %s on its rock',
    (name) => {
      const { samples, share } = overhang(name);
      expect(samples).toBeGreaterThan(0);
      expect(share).toBeLessThan(0.05);
    },
  );
});
