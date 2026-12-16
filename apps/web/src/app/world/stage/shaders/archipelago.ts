import { clamp, float, mix, mrt, uniform, vec3 } from 'three/tsl';
import {
  type BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  OctahedronGeometry,
  PlaneGeometry,
  Quaternion,
  Shape,
  Vector2,
  Vector3,
} from 'three/webgpu';
import { BAY_ISLANDS, HARBOUR } from '../engine/sdf';

/**
 * Procedural 3D Archipelago (`ADR-049`):
 * - Harbour headland (beveled rocky masses, timber dock, Boathouse, tapered lighthouse, dock crates)
 * - 4 peripheral basalt sea stacks positioned 1:1 with `BAY_ISLANDS` (`sdf.ts`)
 * - Aggressive `InstancedMesh` batching for rocks, pines, and pilings (< 50 total scene draw calls)
 * - `PCFShadowMap` shadow casters/receivers + selective MRT emissive windows & lantern room
 */

function buildLighthouseGeometry(): BufferGeometry {
  const pts = [
    new Vector2(0.42, 0),
    new Vector2(0.36, 0.4),
    new Vector2(0.28, 1.4),
    new Vector2(0.23, 2.0),
    new Vector2(0.31, 2.08),
    new Vector2(0.24, 2.16),
  ];
  return new LatheGeometry(pts, 12);
}

function buildDockGeometry(): BufferGeometry {
  const shape = new Shape();
  shape.moveTo(-0.35, -0.95);
  shape.lineTo(0.35, -0.95);
  shape.lineTo(0.35, 0.95);
  shape.lineTo(-0.35, 0.95);
  shape.closePath();
  const geo = new ExtrudeGeometry(shape, {
    depth: 0.12,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.03,
    bevelSegments: 1,
  });
  geo.rotateX(Math.PI / 2);
  return geo;
}

export type ArchipelagoRig = {
  harbourGroup: Group;
  dockMilestone: Group;
  dockPennant: Group;
  lighthouseBeamPivot: Group;
  winMat: MeshBasicNodeMaterial;
  setBuildingGlow: (opts: {
    lighthouse: number;
    boathouse: number;
    office: number;
    sentCount: number;
    repliedCount: number;
  }) => void;
  geos: BufferGeometry[];
  mats: { dispose: () => void }[];
};

export function createArchipelago(
  scene: { add: (obj: Group | InstancedMesh) => void },
  uLampColor: ReturnType<typeof uniform<'color'>>,
  uDay: ReturnType<typeof uniform<'float'>>,
  sentCount: number,
  repliedCount = 0,
): ArchipelagoRig {
  const geos: BufferGeometry[] = [];
  const mats: { dispose: () => void }[] = [];
  const trackGeo = <T extends BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackMat = <T extends { dispose: () => void }>(m: T): T => {
    mats.push(m);
    return m;
  };

  // --- Instanced Basalt Sea Stacks & Headland Rock Masses (1 draw call!) ---
  const cliffGeo = trackGeo(new CylinderGeometry(0.68, 1.0, 1.0, 7));
  const cliffMat = trackMat(
    new MeshStandardNodeMaterial({ color: 0x263f4c, roughness: 0.92, metalness: 0.04 }),
  );

  const rockTransforms: {
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    ry: number;
  }[] = [];

  rockTransforms.push(
    { x: HARBOUR.x, y: 0.28, z: HARBOUR.z, sx: 2.85, sy: 1.65, sz: 2.85, ry: 0.2 },
    { x: -7.9, y: 0.08, z: -4.5, sx: 1.85, sy: 1.25, sz: 1.85, ry: 0.8 },
    { x: HARBOUR.x + 1.15, y: 0.0, z: HARBOUR.z - 0.65, sx: 1.65, sy: 1.1, sz: 1.65, ry: 1.4 },
    { x: HARBOUR.x + 0.5, y: -0.18, z: HARBOUR.z + 1.35, sx: 1.38, sy: 0.72, sz: 1.38, ry: 0.5 },
  );

  for (const isl of BAY_ISLANDS) {
    if (isl.kind !== 'stack') continue;
    rockTransforms.push({
      x: isl.x,
      y: isl.height * 0.5 - 0.52,
      z: isl.z,
      sx: isl.radius,
      sy: isl.height,
      sz: isl.radius,
      ry: (isl.x + isl.z) * 0.37,
    });
    rockTransforms.push({
      x: isl.x + Math.cos(isl.x) * isl.radius * 0.48,
      y: isl.height * 0.32 - 0.52,
      z: isl.z + Math.sin(isl.z) * isl.radius * 0.48,
      sx: isl.radius * 0.58,
      sy: isl.height * 0.66,
      sz: isl.radius * 0.58,
      ry: isl.x * 0.9,
    });
  }

  const rockInstances = new InstancedMesh(cliffGeo, cliffMat, rockTransforms.length);
  const mat4 = new Matrix4();
  const pos = new Vector3();
  const quat = new Quaternion();
  const scl = new Vector3();
  const yAxis = new Vector3(0, 1, 0);

  rockTransforms.forEach((rk, i) => {
    pos.set(rk.x, rk.y, rk.z);
    quat.setFromAxisAngle(yAxis, rk.ry);
    scl.set(rk.sx, rk.sy, rk.sz);
    mat4.compose(pos, quat, scl);
    rockInstances.setMatrixAt(i, mat4);
  });
  rockInstances.instanceMatrix.needsUpdate = true;
  rockInstances.castShadow = true;
  rockInstances.receiveShadow = true;
  scene.add(rockInstances);

  // --- Instanced Pine Silhouettes across Harbour & outer stacks (1 draw call!) ---
  const pineGeo = trackGeo(new ConeGeometry(0.28, 0.8, 6));
  const pineMat = trackMat(new MeshStandardNodeMaterial({ color: 0x162c30, roughness: 0.9 }));
  const pineSpots: [number, number, number, number][] = [
    [HARBOUR.x - 1.2, 1.12, HARBOUR.z + 0.3, 1.05],
    [HARBOUR.x - 0.7, 1.02, HARBOUR.z + 0.9, 0.88],
    [HARBOUR.x + 0.9, 1.06, HARBOUR.z - 1.0, 0.96],
    [-11.2, 1.56, 3.2, 1.1],
    [1.8, 1.82, -10.4, 1.18],
    [9.6, 1.38, 7.8, 0.95],
  ];
  const pineInstances = new InstancedMesh(pineGeo, pineMat, pineSpots.length);
  pineSpots.forEach(([px, py, pz, s], i) => {
    pos.set(px, py, pz);
    quat.setFromAxisAngle(yAxis, i * 0.7);
    scl.set(s, s, s);
    mat4.compose(pos, quat, scl);
    pineInstances.setMatrixAt(i, mat4);
  });
  pineInstances.instanceMatrix.needsUpdate = true;
  pineInstances.castShadow = true;
  scene.add(pineInstances);

  // --- Harbour Group: Dock, Pilings, Boathouse, Harbour office, Milestone Crates & Lighthouse ---
  const harbourGroup = new Group();
  harbourGroup.position.set(HARBOUR.x, 0, HARBOUR.z);
  scene.add(harbourGroup);

  const dockMat = trackMat(new MeshStandardNodeMaterial({ color: 0x4b3c2c, roughness: 0.88 }));
  const dockDeck = new Mesh(trackGeo(buildDockGeometry()), dockMat);
  dockDeck.position.set(HARBOUR.dockX - HARBOUR.x - 0.25, 0.16, HARBOUR.dockZ - HARBOUR.z - 0.25);
  dockDeck.rotation.y = -0.68;
  dockDeck.castShadow = true;
  dockDeck.receiveShadow = true;
  harbourGroup.add(dockDeck);

  const postGeo = trackGeo(new CylinderGeometry(0.06, 0.07, 0.65, 6));
  const postOffsets: [number, number][] = [
    [-0.35, -0.55],
    [0.35, 0.45],
    [-0.1, 0.6],
  ];
  const postInstances = new InstancedMesh(postGeo, dockMat, postOffsets.length);
  postOffsets.forEach(([ox, oz], i) => {
    pos.set(HARBOUR.dockX - HARBOUR.x + ox, 0.22, HARBOUR.dockZ - HARBOUR.z + oz);
    quat.identity();
    scl.set(1, 1, 1);
    mat4.compose(pos, quat, scl);
    postInstances.setMatrixAt(i, mat4);
  });
  postInstances.instanceMatrix.needsUpdate = true;
  postInstances.castShadow = true;
  harbourGroup.add(postInstances);

  // Independent warm window materials for Lighthouse, Boathouse, and Harbour office
  const woodHouseMat = trackMat(new MeshStandardNodeMaterial({ color: 0x3b4d58, roughness: 0.85 }));
  const officeWallMat = trackMat(new MeshStandardNodeMaterial({ color: 0x4b5c63, roughness: 0.82 }));
  const roofMat = trackMat(new MeshStandardNodeMaterial({ color: 0x22323c, roughness: 0.9 }));

  const uLighthouseLit = uniform(0.7);
  const uBoathouseLit = uniform(0.45);
  const uOfficeLit = uniform(0.45);

  const makeWindowMat = (uStrength: ReturnType<typeof uniform<'float'>>) => {
    const m = trackMat(new MeshBasicNodeMaterial({ color: 0xf3a73c }));
    const dayFade = clamp(
      float(1).sub(clamp(uDay.sub(0.35).div(0.45), float(0), float(1))),
      float(0),
      float(1),
    );
    const warmGlow = uLampColor.mul(uStrength).mul(dayFade.mul(1.22));
    const glassDay = vec3(0.15, 0.25, 0.29);
    m.colorNode = mix(glassDay, warmGlow, dayFade);
    m.mrtNode = mrt({ emissive: warmGlow });
    return m;
  };

  const winMat = makeWindowMat(uLighthouseLit);
  const bhWinMat = makeWindowMat(uBoathouseLit);
  const offWinMat = makeWindowMat(uOfficeLit);

  // Boathouse cabin + warm glowing window
  const boathouse = new Mesh(trackGeo(new CylinderGeometry(0.48, 0.52, 0.56, 4)), woodHouseMat);
  boathouse.rotation.y = Math.PI / 4 + 0.35;
  boathouse.position.set(1.2, 0.52, 0.9);
  boathouse.castShadow = true;
  boathouse.receiveShadow = true;
  harbourGroup.add(boathouse);

  const bhRoof = new Mesh(trackGeo(new ConeGeometry(0.56, 0.36, 4)), roofMat);
  bhRoof.rotation.y = Math.PI / 4 + 0.35;
  bhRoof.position.set(1.2, 0.98, 0.9);
  bhRoof.castShadow = true;
  harbourGroup.add(bhRoof);

  const bhWin = new Mesh(trackGeo(new PlaneGeometry(0.24, 0.17)), bhWinMat);
  bhWin.position.set(1.5, 0.56, 1.18);
  bhWin.rotation.y = 0.72;
  harbourGroup.add(bhWin);

  // Harbour office beside the timber dock (stilt plinth, cabin, slate roof, chimney & window)
  const officeBase = new Mesh(trackGeo(new CylinderGeometry(0.54, 0.58, 0.36, 4)), dockMat);
  officeBase.rotation.y = Math.PI / 4 + 0.55;
  officeBase.position.set(2.05, 0.08, 2.0);
  officeBase.receiveShadow = true;
  harbourGroup.add(officeBase);

  const officeBody = new Mesh(trackGeo(new CylinderGeometry(0.42, 0.45, 0.48, 4)), officeWallMat);
  officeBody.rotation.y = Math.PI / 4 + 0.55;
  officeBody.position.set(2.05, 0.48, 2.0);
  officeBody.castShadow = true;
  officeBody.receiveShadow = true;
  harbourGroup.add(officeBody);

  const officeRoof = new Mesh(trackGeo(new ConeGeometry(0.5, 0.32, 4)), roofMat);
  officeRoof.rotation.y = Math.PI / 4 + 0.55;
  officeRoof.position.set(2.05, 0.88, 2.0);
  officeRoof.castShadow = true;
  harbourGroup.add(officeRoof);

  const officeWin = new Mesh(trackGeo(new PlaneGeometry(0.22, 0.16)), offWinMat);
  officeWin.position.set(2.3, 0.52, 2.24);
  officeWin.rotation.y = 0.78;
  harbourGroup.add(officeWin);

  const officeLantern = new Mesh(trackGeo(new OctahedronGeometry(0.08, 0)), offWinMat);
  officeLantern.position.set(2.42, 0.62, 1.88);
  harbourGroup.add(officeLantern);

  // Cozy dock crate milestone group (unlocked purely when sentCount >= 1)
  const dockMilestone = new Group();
  dockMilestone.position.set(HARBOUR.dockX - HARBOUR.x - 0.1, 0.28, HARBOUR.dockZ - HARBOUR.z + 0.1);
  const crateMesh = new Mesh(trackGeo(new CylinderGeometry(0.14, 0.16, 0.2, 4)), dockMat);
  crateMesh.castShadow = true;
  const crateLantern = new Mesh(trackGeo(new OctahedronGeometry(0.09, 0)), offWinMat);
  crateLantern.position.set(0.2, 0.14, 0);
  dockMilestone.add(crateMesh, crateLantern);
  dockMilestone.visible = sentCount >= 1;
  harbourGroup.add(dockMilestone);

  // Cozy signal pennant & quay bollard milestone (unlocked at sentCount >= 3 or repliedCount >= 1)
  const dockPennant = new Group();
  dockPennant.position.set(HARBOUR.dockX - HARBOUR.x + 0.36, 0.24, HARBOUR.dockZ - HARBOUR.z - 0.36);
  const mast = new Mesh(trackGeo(new CylinderGeometry(0.025, 0.03, 0.78, 6)), dockMat);
  mast.position.y = 0.38;
  const pennantMat = trackMat(new MeshStandardNodeMaterial({ color: 0xd98a36, roughness: 0.7 }));
  const pennant = new Mesh(trackGeo(new ConeGeometry(0.11, 0.28, 3)), pennantMat);
  pennant.rotation.z = -Math.PI / 2;
  pennant.position.set(0.13, 0.68, 0);
  dockPennant.add(mast, pennant);
  dockPennant.visible = sentCount >= 3 || repliedCount >= 1;
  harbourGroup.add(dockPennant);

  // Tapered Lighthouse + Lantern room + Beam pivot
  const towerMat = trackMat(new MeshStandardNodeMaterial({ color: 0xc8c0ae, roughness: 0.84 }));
  const lhShaft = new Mesh(trackGeo(buildLighthouseGeometry()), towerMat);
  lhShaft.position.set(-0.35, 0.92, -0.35);
  lhShaft.castShadow = true;
  lhShaft.receiveShadow = true;
  harbourGroup.add(lhShaft);

  const lhSlit = new Mesh(trackGeo(new PlaneGeometry(0.12, 0.22)), winMat);
  lhSlit.position.set(-0.08, 2.1, -0.08);
  lhSlit.rotation.y = 0.78;
  harbourGroup.add(lhSlit);

  const lhLantern = new Mesh(trackGeo(new CylinderGeometry(0.22, 0.22, 0.28, 10)), winMat);
  lhLantern.position.set(-0.35, 3.22, -0.35);
  harbourGroup.add(lhLantern);

  const lhCap = new Mesh(trackGeo(new ConeGeometry(0.28, 0.24, 10)), roofMat);
  lhCap.position.set(-0.35, 3.48, -0.35);
  lhCap.castShadow = true;
  harbourGroup.add(lhCap);

  const lighthouseBeamPivot = new Group();
  lighthouseBeamPivot.position.set(-0.35, 3.22, -0.35);
  harbourGroup.add(lighthouseBeamPivot);

  return {
    harbourGroup,
    dockMilestone,
    dockPennant,
    lighthouseBeamPivot,
    winMat,
    setBuildingGlow: (o) => {
      uLighthouseLit.value = o.lighthouse;
      uBoathouseLit.value = o.boathouse;
      uOfficeLit.value = o.office;
      dockMilestone.visible = o.sentCount >= 1;
      dockPennant.visible = o.sentCount >= 3 || o.repliedCount >= 1;
    },
    geos,
    mats,
  };
}
