import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, MeshBasicNodeMaterial } from 'three/webgpu';

/**
 * Watertight invisible interior deck depth pre-pass (`ADR-049`):
 * `colorWrite = false`, `depthWrite = true`, `renderOrder = 1` (below ocean `renderOrder = 2`)
 * so steep coastal swells never poke through the trawler's floorboards.
 */

export function buildDryHullMask(): {
  mesh: Mesh;
  geometry: BufferGeometry;
  material: MeshBasicNodeMaterial;
} {
  const stations = [
    { x: -0.78, halfW: 0.25, y: 0.21 },
    { x: -0.42, halfW: 0.36, y: 0.21 },
    { x: 0.08, halfW: 0.38, y: 0.22 },
    { x: 0.54, halfW: 0.25, y: 0.26 },
    { x: 0.86, halfW: 0.08, y: 0.3 },
    { x: 1.0, halfW: 0.012, y: 0.33 },
  ];
  const positions: number[] = [];
  const pushTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };

  for (let i = 0; i < stations.length - 1; i++) {
    const s0 = stations[i];
    const s1 = stations[i + 1];
    const p0: [number, number, number] = [s0.x, s0.y, -s0.halfW];
    const p1: [number, number, number] = [s1.x, s1.y, -s1.halfW];
    const q0: [number, number, number] = [s0.x, s0.y, s0.halfW];
    const q1: [number, number, number] = [s1.x, s1.y, s1.halfW];
    pushTri(p0, p1, q1);
    pushTri(p0, q1, q0);
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(positions), 3));
  geometry.computeVertexNormals();

  const material = new MeshBasicNodeMaterial();
  material.colorWrite = false;
  material.depthWrite = true;
  material.depthTest = true;
  material.side = DoubleSide;

  const mesh = new Mesh(geometry, material);
  mesh.renderOrder = 1;
  return { mesh, geometry, material };
}
