import { BufferAttribute, BufferGeometry, Color } from 'three/webgpu';
import { waveHeight } from '../engine/swells';

// A travelling bend increases towards the caudal fin. Keep a single coloured
// mesh so the tail and fins stay attached through changes in direction.
export function gildedFish() {
  const vertices: number[] = [];
  const colors: number[] = [];
  type Point = [number, number, number];
  function face(a: Point, b: Point, c: Point, tint: number) {
    vertices.push(...a, ...b, ...c);
    const color = new Color(tint);
    for (let i = 0; i < 3; i++) colors.push(color.r, color.g, color.b);
  }
  const rings = [
    [0.39, 0.018],
    [0.28, 0.095],
    [0.09, 0.135],
    [-0.12, 0.101],
    [-0.34, 0.031],
  ];
  function point(i: number, j: number): Point {
    const [x, r] = rings[i];
    return [x, Math.cos((j * Math.PI) / 5) * r, Math.sin((j * Math.PI) / 5) * r * 0.72];
  }
  for (let i = 1; i < rings.length; i++) {
    for (let j = 0; j < 10; j++) {
      const tint = [0xc45e16, 0xffad1c, 0xffeb85, 0xffb834, 0xffdc91][Math.min(j, 9 - j)];
      face(point(i - 1, j), point(i, j), point(i, j + 1), tint);
      face(point(i - 1, j), point(i, j + 1), point(i - 1, j + 1), tint);
    }
  }
  face([0.08, 0.1, 0], [-0.12, 0.21, 0], [-0.19, 0.06, 0], 0xec7716);
  for (const side of [-1, 1]) {
    face([-0.29, side * 0.04, 0], [-0.57, side * 0.18, 0], [-0.43, 0, 0], 0xff9a18);
    face([-0.29, side * 0.04, 0], [-0.43, 0, 0], [-0.29, 0, 0], 0xffce45);
    face([0.12, 0, side * 0.08], [-0.1, -0.02, side * 0.22], [0, -0.06, side * 0.06], 0xff9824);
    face([0.29, 0.045, side * 0.071], [0.23, 0.045, side * 0.085], [0.26, -0.007, side * 0.081], 0x35291a);
  }
  const geometry = new BufferGeometry();
  const position = new BufferAttribute(new Float32Array(vertices), 3);
  geometry.setAttribute('position', position);
  geometry.setAttribute('color', new BufferAttribute(new Float32Array(colors), 3));
  function swim(time: number) {
    const beat = time * 10 + Math.sin(time * 1.8) * 1.7;
    for (let i = 0; i < position.count; i++) {
      const aft = 0.39 - vertices[3 * i];
      position.setZ(i, vertices[3 * i + 2] + Math.sin(beat - aft * 4.6) * aft * aft * 0.24);
    }
    position.needsUpdate = true;
  }
  return { geometry, swim };
}

export function swimPath(
  t: number,
  shoal: { x: number; z: number },
  boat: { x: number; z: number },
  swell: number,
) {
  const phase = t * 0.71 + Math.sin(t * 1.3) * 0.23;
  let x = shoal.x + 3.2 * Math.sin(phase);
  let z = shoal.z - 2.2 + 1.32 * Math.sin(phase * 2.1) + 0.69 * Math.cos(t * 0.57);
  const dx = x - boat.x,
    dz = z - boat.z;
  const distance = Math.hypot(dx, dz);
  const flee = Math.max(0, 1 - distance / 2.6);
  x += dx * flee * 1.7;
  z += dz * flee * 1.7;
  const depth = 0.026 + 0.047 * Math.sin(t * 2.3) - flee * flee * 0.56;
  return { x, z, y: waveHeight(x, z, t, swell) + depth, depth };
}
