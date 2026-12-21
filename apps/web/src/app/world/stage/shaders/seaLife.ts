import {
  BufferAttribute,
  BufferGeometry,
  DoubleSide,
  InstancedMesh,
  Matrix4,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  Quaternion,
  type Scene,
  Vector3,
} from 'three/webgpu';

/** Small ambient life from the concept boards: gulls circling by day, and rain streaks in a storm. */

const GULLS = 6;
const DROPS = 280;
const RAIN_BOX = { w: 26, h: 16, d: 26 };

const hash = (n: number) => {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** How hard it is raining, 0..1, from the swell: none below 0.55, full at 0.9. */
export const rainAmount = (swell: number) => Math.min(1, Math.max(0, (swell - 0.55) / 0.35));

export type SeaLife = {
  /** `eye` is the camera position; rain stays in a box around it. */
  update: (seconds: number, day: number, swell: number, eye: Vector3, yaw: number) => void;
  dispose: () => void;
};

export function createSeaLife(scene: Scene): SeaLife {
  const m4 = new Matrix4();
  const q = new Quaternion();
  const one = new Vector3(1, 1, 1);

  // a gull: a flat V seen from below and the side, wings tipped up
  const vGeo = new BufferGeometry();
  vGeo.setAttribute(
    'position',
    new BufferAttribute(
      new Float32Array([
        0, 0, 0.08, -0.34, 0.1, -0.04, 0, 0, -0.06, 0, 0, 0.08, 0.34, 0.1, -0.04, 0, 0, -0.06,
      ]),
      3,
    ),
  );
  const gullMat = new MeshBasicNodeMaterial({ side: DoubleSide, transparent: true });
  gullMat.color.setRGB(0.86, 0.87, 0.84);
  const gulls = new InstancedMesh(vGeo, gullMat, GULLS);
  gulls.frustumCulled = false;
  scene.add(gulls);

  const dropGeo = new PlaneGeometry(0.014, 0.7);
  const dropMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
  dropMat.color.setRGB(0.7, 0.78, 0.84);
  dropMat.opacity = 0.32;
  const drops = new InstancedMesh(dropGeo, dropMat, DROPS);
  drops.frustumCulled = false;
  drops.renderOrder = 5;
  scene.add(drops);

  return {
    update: (seconds, day, swell, eye, yaw) => {
      const showGulls = day > 0.35 && swell < 0.5;
      gulls.visible = showGulls;
      if (showGulls) {
        for (let i = 0; i < GULLS; i++) {
          const a = seconds * (0.12 + hash(i) * 0.06) + i * 1.1;
          // A close pair wheels above the channel while the rest range over the cliffs.
          const r = i < 2 ? 4 + i : 9 + hash(i + 4) * 14;
          const flap = Math.sin(seconds * (5 + hash(i + 9) * 2) + i) * 0.45;
          q.setFromAxisAngle(new Vector3(0, 1, 0), -a + Math.PI / 2);
          m4.compose(
            new Vector3(
              Math.cos(a) * r,
              (i < 2 ? 5 + i * 0.6 : 7 + hash(i + 2) * 4) + Math.sin(seconds * 0.4 + i),
              Math.sin(a) * r - 12,
            ),
            q,
            new Vector3(1.55, 1.6 + flap, 1.35),
          );
          gulls.setMatrixAt(i, m4);
        }
        gulls.instanceMatrix.needsUpdate = true;
      }

      const rain = rainAmount(swell);
      drops.visible = rain > 0.02;
      if (!drops.visible) return;
      dropMat.opacity = 0.34 * rain;
      q.setFromAxisAngle(new Vector3(0, 1, 0), yaw);
      for (let i = 0; i < DROPS; i++) {
        const fall = (seconds * (9 + hash(i) * 4) + hash(i + 50) * RAIN_BOX.h) % RAIN_BOX.h;
        m4.compose(
          new Vector3(
            eye.x + (hash(i + 7) - 0.5) * RAIN_BOX.w,
            eye.y + RAIN_BOX.h * 0.5 - fall,
            eye.z + (hash(i + 13) - 0.5) * RAIN_BOX.d,
          ),
          q,
          one,
        );
        drops.setMatrixAt(i, m4);
      }
      drops.instanceMatrix.needsUpdate = true;
    },
    dispose: () => {
      scene.remove(gulls);
      scene.remove(drops);
      vGeo.dispose();
      dropGeo.dispose();
      gullMat.dispose();
      dropMat.dispose();
    },
  };
}
