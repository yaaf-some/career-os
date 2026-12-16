import { clamp, float, mix, mrt, normalWorld, positionWorld, smoothstep, uniform, vec3 } from 'three/tsl';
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
import { BAY_ISLANDS, CONTENT_TOWN, COVE_WALL_RADIUS, SETTINGS_TOWN } from '../engine/sdf';

/**
 * Procedural Enclosed Cliff Cove & Two Towns (`ADR-049`, `ADR-050`, `#537`):
 * - Height/slope-shaded basalt cliffs ringing the ~52u cove + dramatic mid-cove sea stacks (1 `InstancedMesh` draw call)
 * - **Settings Town** (west cove): timber dock, Lighthouse (`lighthouse` + rotating beam), Signal shed (`signal`)
 * - **Content Town** (east cove): timber dock, Boathouse (`boathouse`), Harbour office (`office`), dock milestones
 * - Instanced coastal pines (`InstancedMesh`) + `PCFShadowMap` shadow casters + MRT emissive windows
 */

function buildLighthouseGeometry(): BufferGeometry {
  const pts = [
    new Vector2(0.46, 0),
    new Vector2(0.39, 0.45),
    new Vector2(0.3, 1.55),
    new Vector2(0.24, 2.2),
    new Vector2(0.33, 2.28),
    new Vector2(0.26, 2.38),
  ];
  return new LatheGeometry(pts, 12);
}

function buildDockGeometry(): BufferGeometry {
  const shape = new Shape();
  shape.moveTo(-0.42, -1.15);
  shape.lineTo(0.42, -1.15);
  shape.lineTo(0.42, 1.15);
  shape.lineTo(-0.42, 1.15);
  shape.closePath();
  const geo = new ExtrudeGeometry(shape, {
    depth: 0.14,
    bevelEnabled: true,
    bevelThickness: 0.03,
    bevelSize: 0.03,
    bevelSegments: 1,
  });
  geo.rotateX(Math.PI / 2);
  return geo;
}

export type ArchipelagoRig = {
  settingsGroup: Group;
  contentGroup: Group;
  dockMilestone: Group;
  dockPennant: Group;
  lighthouseBeamPivot: Group;
  winMat: MeshBasicNodeMaterial;
  setBuildingGlow: (opts: {
    lighthouse: number;
    signal: number;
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

  // --- Height & Slope-Shaded Basalt Cliff Ring, Town Headlands & Sea Stacks (1 draw call!) ---
  const cliffGeo = trackGeo(new CylinderGeometry(0.68, 0.94, 1.0, 7));
  const cliffMat = trackMat(new MeshStandardNodeMaterial({ roughness: 0.88, metalness: 0.05 }));
  const wy = positionWorld.y;
  const slopeUp = clamp(normalWorld.y, float(0), float(1));
  const wetBand = smoothstep(float(0.55), float(-0.12), wy);
  const strata = smoothstep(float(1.6), float(5.5), wy);
  const mossMask = smoothstep(float(0.54), float(0.84), slopeUp).mul(smoothstep(float(0.75), float(1.6), wy));
  const cliffFace = mix(vec3(0.14, 0.23, 0.28), vec3(0.22, 0.31, 0.35), strata);
  const rockWet = mix(cliffFace, vec3(0.04, 0.09, 0.12), wetBand);
  const rockMoss = mix(rockWet, vec3(0.16, 0.28, 0.21), mossMask);
  const submerged = smoothstep(float(-0.05), float(-0.85), wy);
  cliffMat.colorNode = mix(rockMoss, vec3(0.012, 0.048, 0.068), submerged);
  cliffMat.roughnessNode = mix(float(0.88), float(0.34), wetBand);

  const rockTransforms: {
    x: number;
    y: number;
    z: number;
    sx: number;
    sy: number;
    sz: number;
    ry: number;
  }[] = [];

  // Headland & sea stack foundations (deep skirts below -2.5 so no underwater rim shows through shallow water)
  for (const isl of BAY_ISLANDS) {
    const sy = isl.height + 2.6;
    rockTransforms.push({
      x: isl.x,
      y: sy * 0.5 - 2.6,
      z: isl.z,
      sx: isl.radius * 1.02,
      sy,
      sz: isl.radius * 1.02,
      ry: (isl.x + isl.z) * 0.31,
    });
    if (isl.kind === 'stack') {
      const spurH = isl.height * 0.68 + 2.4;
      rockTransforms.push({
        x: isl.x + Math.cos(isl.x) * isl.radius * 0.52,
        y: spurH * 0.5 - 2.4,
        z: isl.z + Math.sin(isl.z) * isl.radius * 0.52,
        sx: isl.radius * 0.56,
        sy: spurH,
        sz: isl.radius * 0.56,
        ry: isl.x * 0.9,
      });
    }
  }

  // Encircling cliff amphitheater around COVE_WALL_RADIUS (52u)
  const cliffCount = 34;
  for (let i = 0; i < cliffCount; i++) {
    const theta = (i / cliffCount) * Math.PI * 2;
    const radialJitter = ((i % 3) - 1) * 1.1;
    const r = COVE_WALL_RADIUS + 2.8 + radialJitter;
    const h = 7.4 + ((i * 5) % 6) * 1.45;
    const w = 6.4 + (i % 3) * 1.15;
    const sy = h + 2.6;
    rockTransforms.push({
      x: Math.cos(theta) * r,
      y: sy * 0.5 - 2.6,
      z: Math.sin(theta) * r,
      sx: w,
      sy,
      sz: w * (0.85 + (i % 2) * 0.25),
      ry: theta + i * 0.45,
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

  // --- Instanced Coastal Pines across both towns, stacks, and cliff ledges (1 draw call!) ---
  const pineGeo = trackGeo(new ConeGeometry(0.32, 0.96, 6));
  const pineMat = trackMat(new MeshStandardNodeMaterial({ color: 0x162c30, roughness: 0.9 }));
  const pineSpots: [number, number, number, number][] = [
    [SETTINGS_TOWN.x - 1.5, 1.9, SETTINGS_TOWN.z + 0.6, 1.12],
    [SETTINGS_TOWN.x - 0.8, 1.8, SETTINGS_TOWN.z + 1.4, 0.94],
    [SETTINGS_TOWN.x + 1.0, 1.85, SETTINGS_TOWN.z - 1.2, 1.05],
    [CONTENT_TOWN.x + 1.5, 1.9, CONTENT_TOWN.z + 0.6, 1.12],
    [CONTENT_TOWN.x + 0.8, 1.8, CONTENT_TOWN.z + 1.4, 0.94],
    [CONTENT_TOWN.x - 1.0, 1.85, CONTENT_TOWN.z - 1.2, 1.05],
    [-26.0, 3.7, 6.0, 1.3],
    [-18.0, 3.1, 26.0, 1.15],
    [0.0, 4.4, -28.0, 1.4],
    [28.0, 3.5, 8.0, 1.25],
    [19.0, 2.9, 25.0, 1.1],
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

  // --- Shared Building Materials & Independent MRT Window Glows ---
  const dockMat = trackMat(new MeshStandardNodeMaterial({ color: 0x4b3c2c, roughness: 0.88 }));
  const woodHouseMat = trackMat(new MeshStandardNodeMaterial({ color: 0x3b4d58, roughness: 0.85 }));
  const officeWallMat = trackMat(new MeshStandardNodeMaterial({ color: 0x4b5c63, roughness: 0.82 }));
  const roofMat = trackMat(new MeshStandardNodeMaterial({ color: 0x22323c, roughness: 0.9 }));

  const uLighthouseLit = uniform(0.7);
  const uSignalLit = uniform(0.5);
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
  const sigWinMat = makeWindowMat(uSignalLit);
  const bhWinMat = makeWindowMat(uBoathouseLit);
  const offWinMat = makeWindowMat(uOfficeLit);

  const postGeo = trackGeo(new CylinderGeometry(0.065, 0.075, 0.72, 6));
  const dockGeo = trackGeo(buildDockGeometry());

  // --- Town 1: Settings Town (West Cove: Lighthouse + Signal Shed + Timber Dock) ---
  const settingsGroup = new Group();
  settingsGroup.position.set(SETTINGS_TOWN.x, 0, SETTINGS_TOWN.z);
  scene.add(settingsGroup);

  const sDockOffX = SETTINGS_TOWN.dockX - SETTINGS_TOWN.x;
  const sDockOffZ = SETTINGS_TOWN.dockZ - SETTINGS_TOWN.z;
  const sDock = new Mesh(dockGeo, dockMat);
  sDock.position.set(sDockOffX - 0.35, 0.18, sDockOffZ - 0.3);
  sDock.rotation.y = -0.68;
  sDock.castShadow = true;
  sDock.receiveShadow = true;
  settingsGroup.add(sDock);

  const sPosts = new InstancedMesh(postGeo, dockMat, 3);
  [
    [-0.4, -0.6],
    [0.4, 0.5],
    [-0.1, 0.65],
  ].forEach(([ox, oz], i) => {
    pos.set(sDockOffX + ox, 0.24, sDockOffZ + oz);
    quat.identity();
    scl.set(1, 1, 1);
    mat4.compose(pos, quat, scl);
    sPosts.setMatrixAt(i, mat4);
  });
  sPosts.instanceMatrix.needsUpdate = true;
  sPosts.castShadow = true;
  settingsGroup.add(sPosts);

  const towerMat = trackMat(new MeshStandardNodeMaterial({ color: 0xc8c0ae, roughness: 0.84 }));
  const lhShaft = new Mesh(trackGeo(buildLighthouseGeometry()), towerMat);
  lhShaft.position.set(-0.5, 1.35, -0.5);
  lhShaft.castShadow = true;
  lhShaft.receiveShadow = true;
  settingsGroup.add(lhShaft);

  const lhSlit = new Mesh(trackGeo(new PlaneGeometry(0.14, 0.26)), winMat);
  lhSlit.position.set(-0.2, 2.6, -0.2);
  lhSlit.rotation.y = 0.78;
  settingsGroup.add(lhSlit);

  const lhLantern = new Mesh(trackGeo(new CylinderGeometry(0.25, 0.25, 0.32, 10)), winMat);
  lhLantern.position.set(-0.5, 3.88, -0.5);
  settingsGroup.add(lhLantern);

  const lhCap = new Mesh(trackGeo(new ConeGeometry(0.32, 0.28, 10)), roofMat);
  lhCap.position.set(-0.5, 4.18, -0.5);
  lhCap.castShadow = true;
  settingsGroup.add(lhCap);

  const lighthouseBeamPivot = new Group();
  lighthouseBeamPivot.position.set(-0.5, 3.88, -0.5);
  settingsGroup.add(lighthouseBeamPivot);

  // Signal shed (app preferences: lamp colour & solar light)
  const signalShed = new Mesh(trackGeo(new CylinderGeometry(0.46, 0.5, 0.54, 4)), woodHouseMat);
  signalShed.rotation.y = Math.PI / 4 + 0.32;
  signalShed.position.set(2.45, 0.46, 2.05);
  signalShed.castShadow = true;
  signalShed.receiveShadow = true;
  settingsGroup.add(signalShed);

  const signalRoof = new Mesh(trackGeo(new ConeGeometry(0.55, 0.35, 4)), roofMat);
  signalRoof.rotation.y = Math.PI / 4 + 0.32;
  signalRoof.position.set(2.45, 0.9, 2.05);
  signalRoof.castShadow = true;
  settingsGroup.add(signalRoof);

  const signalWin = new Mesh(trackGeo(new PlaneGeometry(0.24, 0.17)), sigWinMat);
  signalWin.position.set(2.74, 0.5, 2.32);
  signalWin.rotation.y = 0.72;
  settingsGroup.add(signalWin);

  const signalLamp = new Mesh(trackGeo(new OctahedronGeometry(0.1, 0)), sigWinMat);
  signalLamp.position.set(2.45, 1.16, 2.05);
  settingsGroup.add(signalLamp);

  // --- Town 2: Content Town (East Cove: Boathouse + Harbour Office + Timber Dock + Milestones) ---
  const contentGroup = new Group();
  contentGroup.position.set(CONTENT_TOWN.x, 0, CONTENT_TOWN.z);
  scene.add(contentGroup);

  const cDockOffX = CONTENT_TOWN.dockX - CONTENT_TOWN.x;
  const cDockOffZ = CONTENT_TOWN.dockZ - CONTENT_TOWN.z;
  const cDock = new Mesh(dockGeo, dockMat);
  cDock.position.set(cDockOffX + 0.35, 0.18, cDockOffZ - 0.3);
  cDock.rotation.y = 0.68;
  cDock.castShadow = true;
  cDock.receiveShadow = true;
  contentGroup.add(cDock);

  const cPosts = new InstancedMesh(postGeo, dockMat, 3);
  [
    [0.4, -0.6],
    [-0.4, 0.5],
    [0.1, 0.65],
  ].forEach(([ox, oz], i) => {
    pos.set(cDockOffX + ox, 0.24, cDockOffZ + oz);
    quat.identity();
    scl.set(1, 1, 1);
    mat4.compose(pos, quat, scl);
    cPosts.setMatrixAt(i, mat4);
  });
  cPosts.instanceMatrix.needsUpdate = true;
  cPosts.castShadow = true;
  contentGroup.add(cPosts);

  const boathouse = new Mesh(trackGeo(new CylinderGeometry(0.52, 0.56, 0.6, 4)), woodHouseMat);
  boathouse.rotation.y = Math.PI / 4 - 0.35;
  boathouse.position.set(-1.5, 0.62, 1.2);
  boathouse.castShadow = true;
  boathouse.receiveShadow = true;
  contentGroup.add(boathouse);

  const bhRoof = new Mesh(trackGeo(new ConeGeometry(0.62, 0.4, 4)), roofMat);
  bhRoof.rotation.y = Math.PI / 4 - 0.35;
  bhRoof.position.set(-1.5, 1.12, 1.2);
  bhRoof.castShadow = true;
  contentGroup.add(bhRoof);

  const bhWin = new Mesh(trackGeo(new PlaneGeometry(0.25, 0.18)), bhWinMat);
  bhWin.position.set(-1.82, 0.66, 1.48);
  bhWin.rotation.y = -0.72;
  contentGroup.add(bhWin);

  const officeBase = new Mesh(trackGeo(new CylinderGeometry(0.58, 0.62, 0.4, 4)), dockMat);
  officeBase.rotation.y = Math.PI / 4 - 0.52;
  officeBase.position.set(-2.35, 0.12, 2.35);
  officeBase.receiveShadow = true;
  contentGroup.add(officeBase);

  const officeBody = new Mesh(trackGeo(new CylinderGeometry(0.46, 0.5, 0.52, 4)), officeWallMat);
  officeBody.rotation.y = Math.PI / 4 - 0.52;
  officeBody.position.set(-2.35, 0.56, 2.35);
  officeBody.castShadow = true;
  officeBody.receiveShadow = true;
  contentGroup.add(officeBody);

  const officeRoof = new Mesh(trackGeo(new ConeGeometry(0.54, 0.36, 4)), roofMat);
  officeRoof.rotation.y = Math.PI / 4 - 0.52;
  officeRoof.position.set(-2.35, 1.0, 2.35);
  officeRoof.castShadow = true;
  contentGroup.add(officeRoof);

  const officeWin = new Mesh(trackGeo(new PlaneGeometry(0.24, 0.17)), offWinMat);
  officeWin.position.set(-2.62, 0.6, 2.6);
  officeWin.rotation.y = -0.78;
  contentGroup.add(officeWin);

  const officeLantern = new Mesh(trackGeo(new OctahedronGeometry(0.09, 0)), offWinMat);
  officeLantern.position.set(-2.74, 0.7, 2.2);
  contentGroup.add(officeLantern);

  // Cozy dock crate milestone group (unlocked purely when sentCount >= 1)
  const dockMilestone = new Group();
  dockMilestone.position.set(cDockOffX + 0.1, 0.3, cDockOffZ + 0.1);
  const crateMesh = new Mesh(trackGeo(new CylinderGeometry(0.15, 0.17, 0.22, 4)), dockMat);
  crateMesh.castShadow = true;
  const crateLantern = new Mesh(trackGeo(new OctahedronGeometry(0.09, 0)), offWinMat);
  crateLantern.position.set(-0.22, 0.15, 0);
  dockMilestone.add(crateMesh, crateLantern);
  dockMilestone.visible = sentCount >= 1;
  contentGroup.add(dockMilestone);

  // Cozy signal pennant & quay bollard milestone (unlocked at sentCount >= 3 or repliedCount >= 1)
  const dockPennant = new Group();
  dockPennant.position.set(cDockOffX - 0.38, 0.26, cDockOffZ - 0.38);
  const mast = new Mesh(trackGeo(new CylinderGeometry(0.028, 0.034, 0.84, 6)), dockMat);
  mast.position.y = 0.42;
  const pennantMat = trackMat(new MeshStandardNodeMaterial({ color: 0xd98a36, roughness: 0.7 }));
  const pennant = new Mesh(trackGeo(new ConeGeometry(0.12, 0.3, 3)), pennantMat);
  pennant.rotation.z = -Math.PI / 2;
  pennant.position.set(0.14, 0.74, 0);
  dockPennant.add(mast, pennant);
  dockPennant.visible = sentCount >= 3 || repliedCount >= 1;
  contentGroup.add(dockPennant);

  return {
    settingsGroup,
    contentGroup,
    dockMilestone,
    dockPennant,
    lighthouseBeamPivot,
    winMat,
    setBuildingGlow: (o) => {
      uLighthouseLit.value = o.lighthouse;
      uSignalLit.value = o.signal;
      uBoathouseLit.value = o.boathouse;
      uOfficeLit.value = o.office;
      dockMilestone.visible = o.sentCount >= 1;
      dockPennant.visible = o.sentCount >= 3 || o.repliedCount >= 1;
    },
    geos,
    mats,
  };
}
