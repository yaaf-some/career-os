/**
 * High-visibility maritime marker buoys for `?testsail` (S9-03). Built only when test-sail mode is
 * active so the normal game allocates zero extra meshes, geometries, or draw calls.
 */
import { mrt, uniform } from 'three/tsl';
import {
  Color,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  RingGeometry,
  type Scene,
  SphereGeometry,
} from 'three/webgpu';
import { TEST_SAIL_ARRIVAL_RADIUS, TEST_SAIL_MARKERS, type TestSailMarkerId } from '../testSail';
import { waveHeight } from './engine/swells';

export type TestSailBuoysRig = {
  /** Top of each buoy's lantern, in world Y relative to sea level, for HUD label projection. */
  labelHeight: number;
  setTarget: (id: TestSailMarkerId | null) => void;
  update: (s: number, swell: number) => void;
  dispose: () => void;
};

export function createTestSailBuoys(scene: Scene): TestSailBuoysRig {
  const floatGeo = new CylinderGeometry(0.68, 0.92, 0.72, 12);
  const collarGeo = new CylinderGeometry(0.76, 0.76, 0.24, 12);
  const mastGeo = new CylinderGeometry(0.08, 0.13, 2.8, 8);
  const daymarkGeo = new CylinderGeometry(0.42, 0.42, 0.55, 8);
  const lampGeo = new SphereGeometry(0.24, 12, 10);
  const ringGeo = new RingGeometry(TEST_SAIL_ARRIVAL_RADIUS - 0.14, TEST_SAIL_ARRIVAL_RADIUS, 36);
  ringGeo.rotateX(-Math.PI / 2);

  const ironMat = new MeshStandardNodeMaterial({ color: 0x1c2529, roughness: 0.78, metalness: 0.45 });
  const ringIdleMat = new MeshBasicNodeMaterial({
    color: 0x8cc8c0,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    side: DoubleSide,
  });
  const ringTargetMat = new MeshBasicNodeMaterial({
    color: 0xf3a73c,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    side: DoubleSide,
  });
  ringTargetMat.mrtNode = mrt({ emissive: uniform(new Color(0xf3a73c)).mul(0.85) });

  const disposables: { dispose: () => void }[] = [
    floatGeo,
    collarGeo,
    mastGeo,
    daymarkGeo,
    lampGeo,
    ringGeo,
    ironMat,
    ringIdleMat,
    ringTargetMat,
  ];

  const entries: Array<{
    id: TestSailMarkerId;
    x: number;
    z: number;
    group: Group;
    ring: Mesh;
    lamp: Mesh;
    lampIdleMat: MeshBasicNodeMaterial;
    lampActiveMat: MeshBasicNodeMaterial;
    phase: number;
  }> = [];

  TEST_SAIL_MARKERS.forEach((marker, idx) => {
    const group = new Group();
    group.name = `testsail-marker-${marker.id}`;
    group.position.set(marker.x, 0, marker.z);

    const base = new Mesh(floatGeo, ironMat);
    base.position.y = 0.08;
    const bandMat = new MeshStandardNodeMaterial({ color: marker.color, roughness: 0.62, metalness: 0.12 });
    const collar = new Mesh(collarGeo, bandMat);
    collar.position.y = 0.24;
    const mast = new Mesh(mastGeo, ironMat);
    mast.position.y = 1.6;
    const daymark = new Mesh(daymarkGeo, bandMat);
    daymark.position.y = 2.45;

    const uLamp = uniform(new Color(marker.color));
    const lampIdleMat = new MeshBasicNodeMaterial({ color: marker.color });
    lampIdleMat.mrtNode = mrt({ emissive: uLamp.mul(0.9) });
    const lampActiveMat = new MeshBasicNodeMaterial({ color: 0xffe09c });
    lampActiveMat.mrtNode = mrt({ emissive: uniform(new Color(0xffc966)).mul(1.8) });

    const lamp = new Mesh(lampGeo, lampIdleMat);
    lamp.position.y = 3.12;

    const ring = new Mesh(ringGeo, ringIdleMat);
    ring.position.y = 0.12;
    ring.renderOrder = 3;

    group.add(base, collar, mast, daymark, lamp);
    scene.add(group);
    scene.add(ring);
    ring.position.x = marker.x;
    ring.position.z = marker.z;

    disposables.push(bandMat, lampIdleMat, lampActiveMat);
    entries.push({
      id: marker.id,
      x: marker.x,
      z: marker.z,
      group,
      ring,
      lamp,
      lampIdleMat,
      lampActiveMat,
      phase: idx * 1.15,
    });
  });

  let targetId: TestSailMarkerId | null = null;

  return {
    labelHeight: 3.65,
    setTarget(id) {
      targetId = id;
      for (const e of entries) {
        const active = e.id === targetId;
        e.ring.material = active ? ringTargetMat : ringIdleMat;
        e.lamp.material = active ? e.lampActiveMat : e.lampIdleMat;
        e.lamp.scale.setScalar(active ? 1.35 : 1);
      }
    },
    update(s, swell) {
      for (const e of entries) {
        const y = waveHeight(e.x, e.z, s, swell);
        e.group.position.set(e.x, y, e.z);
        e.group.rotation.z = Math.sin(s * 1.1 + e.phase) * 0.05;
        e.group.rotation.x = Math.cos(s * 0.9 + e.phase) * 0.04;
        e.ring.position.y = Math.max(0.22, y + 0.24);
        if (e.id === targetId) {
          const pulse = 1 + 0.05 * Math.sin(s * 3.2);
          e.ring.scale.set(pulse, 1, pulse);
        } else {
          e.ring.scale.set(1, 1, 1);
        }
      }
    },
    dispose() {
      for (const e of entries) {
        scene.remove(e.group);
        scene.remove(e.ring);
      }
      for (const d of disposables) d.dispose();
    },
  };
}
