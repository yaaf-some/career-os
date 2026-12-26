import type { BufferGeometry } from 'three/webgpu';

/** Soften individual triangles in a single rock face, while preserving actual ledge creases.
 * The non-indexed geometry, all positions and collision/attribute data stay untouched. */
export function smoothRockNormals(geometry: BufferGeometry, creaseDeg = 38) {
  const positions = geometry.getAttribute('position');
  const normals = geometry.getAttribute('normal');
  if (geometry.index || !positions || !normals) return;
  const groups = new Map<string, number[]>();
  const original = Float32Array.from(normals.array);
  for (let i = 0; i < positions.count; i++) {
    const key = `${positions.getX(i)},${positions.getY(i)},${positions.getZ(i)}`;
    const group = groups.get(key);
    if (group) group.push(i);
    else groups.set(key, [i]);
  }
  const threshold = Math.cos((creaseDeg * Math.PI) / 180);
  for (const group of groups.values()) {
    for (const i of group) {
      const ix = i * 3;
      let x = 0;
      let y = 0;
      let z = 0;
      for (const j of group) {
        const jx = j * 3;
        const nx = original[jx];
        const ny = original[jx + 1];
        const nz = original[jx + 2];
        if (nx * original[ix] + ny * original[ix + 1] + nz * original[ix + 2] < threshold) continue;
        x += nx;
        y += ny;
        z += nz;
      }
      const magnitude = Math.hypot(x, y, z);
      if (magnitude > 1e-6) normals.setXYZ(i, x / magnitude, y / magnitude, z / magnitude);
    }
  }
  normals.needsUpdate = true;
}
