import { InstancedMesh, Matrix4, Mesh, type Object3D, Vector3 } from 'three/webgpu';
import type { KitCollision } from './collision';
import type { Skyline } from './skyline';

/** Register near geometry once after layout placement. A height-clipped edge
 * keeps separate piles, sloping rocks and gaps under tall spans distinct. */
export function registerKitMesh(field: KitCollision, root: Object3D) {
  root.updateWorldMatrix(true, true);
  const matrix = new Matrix4();
  const vertices = [new Vector3(), new Vector3(), new Vector3()];
  root.traverse((mesh) => {
    if (!(mesh instanceof Mesh) || mesh.name.endsWith(':lod')) return;
    const pos = mesh.geometry.getAttribute('position');
    const indices = mesh.geometry.index;
    const seaPivot = mesh.geometry.getAttribute('aPivot');
    const instances = mesh instanceof InstancedMesh ? mesh.count : 1;
    for (let instance = 0; instance < instances; instance++) {
      if (mesh instanceof InstancedMesh) {
        mesh.getMatrixAt(instance, matrix);
        matrix.premultiply(mesh.matrixWorld);
      } else matrix.copy(mesh.matrixWorld);
      for (let i = 0; i < (indices?.count ?? pos.count); i += 3) {
        if (seaPivot && seaPivot.getZ(indices?.getX(i) ?? i) > 0) continue;
        for (let k = 0; k < 3; k++)
          vertices[k].fromBufferAttribute(pos, indices?.getX(i + k) ?? i + k).applyMatrix4(matrix);
        if (vertices.every((v) => v.y > 0.65) || vertices.every((v) => v.y < -0.25)) continue;
        let polygon = vertices;
        for (const height of [-0.25, 0.65]) {
          const clipped: Vector3[] = [];
          for (let k = 0; k < polygon.length; k++) {
            const a = polygon[k],
              b = polygon[(k + 1) % polygon.length];
            const insideA = height < 0 ? a.y >= height : a.y <= height;
            const insideB = height < 0 ? b.y >= height : b.y <= height;
            if (insideA) clipped.push(a);
            if (insideA !== insideB) clipped.push(a.clone().lerp(b, (height - a.y) / (b.y - a.y)));
          }
          polygon = clipped;
        }
        for (let k = 0; k < polygon.length; k++) {
          const a = polygon[k],
            b = polygon[(k + 1) % polygon.length];
          field.addEdge({ x: a.x, z: a.z }, { x: b.x, z: b.z });
        }
      }
    }
  });
}

/** Adds everything under `root` to the heights the camera keeps clear of. */
export function registerSkyline(skyline: Skyline, root: Object3D) {
  root.updateWorldMatrix(true, true);
  const matrix = new Matrix4();
  const [a, b, c] = [new Vector3(), new Vector3(), new Vector3()];
  root.traverse((mesh) => {
    if (!(mesh instanceof Mesh) || mesh.name.endsWith(':lod') || mesh.name.endsWith(':glow')) return;
    const pos = mesh.geometry.getAttribute('position');
    const indices = mesh.geometry.index;
    const instances = mesh instanceof InstancedMesh ? mesh.count : 1;
    for (let instance = 0; instance < instances; instance++) {
      if (mesh instanceof InstancedMesh) {
        mesh.getMatrixAt(instance, matrix);
        matrix.premultiply(mesh.matrixWorld);
      } else matrix.copy(mesh.matrixWorld);
      for (let i = 0; i < (indices?.count ?? pos.count); i += 3) {
        a.fromBufferAttribute(pos, indices?.getX(i) ?? i).applyMatrix4(matrix);
        b.fromBufferAttribute(pos, indices?.getX(i + 1) ?? i + 1).applyMatrix4(matrix);
        c.fromBufferAttribute(pos, indices?.getX(i + 2) ?? i + 2).applyMatrix4(matrix);
        skyline.addTriangle(a, b, c);
      }
    }
  });
}
