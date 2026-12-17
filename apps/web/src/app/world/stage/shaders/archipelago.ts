import {
  abs,
  clamp,
  float,
  mix,
  mrt,
  normalWorld,
  positionWorld,
  sin,
  smoothstep,
  uniform,
  vec3,
} from 'three/tsl';
import {
  BufferAttribute,
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  ExtrudeGeometry,
  Group,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  OctahedronGeometry,
  PlaneGeometry,
  Quaternion,
  Shape,
  type Texture,
  Vector2,
  Vector3,
} from 'three/webgpu';
import { BAY_ISLANDS, CONTENT_TOWN, COVE_WALL_RADIUS, type IslandDisk, SETTINGS_TOWN } from '../engine/sdf';
import { createStylizedMaterial } from './stylizedMaterial';

/**
 * Procedural Sculpted Terraced Cliff Cove, 3-Tier Pines & Two Towns (`ADR-049`, `ADR-050`, `#544`):
 * - Zero `CylinderGeometry` rock stacks: subdivided ridged-multifractal faceted basalt cliffs & sea stacks
 * - Baked `aAo` vertex attribute (concavity + overhang + tide proximity) at 0 runtime cost
 * - TSL cliff shader: animated glistening wet basalt waterline -> striated slate/ochre ledges -> mossy caps
 * - 3-tier faceted conifers + trunk in 1 `InstancedMesh` draw call
 * - **Settings Town** (west cove) & **Content Town** (east cove) shaded via `createStylizedMaterial`
 */

// --- Deterministic Pure-TS Ridged Multifractal Noise for Sculpted Faceted Basalt ---

function hash2(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function valueNoise2(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz);
  const b = hash2(ix + 1, iz);
  const c = hash2(ix, iz + 1);
  const d = hash2(ix + 1, iz + 1);
  return (a + (b - a) * ux) * (1 - uz) + (c + (d - c) * ux) * uz;
}

function ridgedMultifractal2(x: number, z: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.55;
  let freq = 1;
  let px = x;
  let pz = z;
  for (let i = 0; i < octaves; i++) {
    const n = valueNoise2(px * freq, pz * freq);
    const ridge = 1 - Math.abs(n * 2 - 1);
    sum += ridge * ridge * amp;
    // Rotate domain per octave to prevent axis alignment
    const rx = px * 0.8 - pz * 0.6 + 13.7;
    const rz = px * 0.6 + pz * 0.8 + 29.1;
    px = rx;
    pz = rz;
    freq *= 2.08;
    amp *= 0.5;
  }
  return sum;
}

type TriVert = { x: number; y: number; z: number; ao: number };

function createFacetedRockGeometry(tris: readonly (readonly [TriVert, TriVert, TriVert])[]): BufferGeometry {
  const positions = new Float32Array(tris.length * 9);
  const aos = new Float32Array(tris.length * 3);
  for (let i = 0; i < tris.length; i++) {
    const [a, b, c] = tris[i];
    const po = i * 9;
    positions[po] = a.x;
    positions[po + 1] = a.y;
    positions[po + 2] = a.z;
    positions[po + 3] = b.x;
    positions[po + 4] = b.y;
    positions[po + 5] = b.z;
    positions[po + 6] = c.x;
    positions[po + 7] = c.y;
    positions[po + 8] = c.z;
    const ao = i * 3;
    aos[ao] = a.ao;
    aos[ao + 1] = b.ao;
    aos[ao + 2] = c.ao;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('aAo', new BufferAttribute(aos, 1));
  geo.computeVertexNormals();
  return geo;
}

function pushRockQuad(tris: [TriVert, TriVert, TriVert][], a: TriVert, b: TriVert, c: TriVert, d: TriVert) {
  tris.push([a, b, c], [a, c, d]);
}

/**
 * Sculpted multi-ring faceted basalt headland or craggy sea stack with terraced strata ledges,
 * non-flat crown peaks on stacks, and baked `aAo` vertex occlusion.
 */
function buildSculptedIslandGeometry(isl: IslandDisk): BufferGeometry {
  const radialSegs = 24;
  const heightSegs = 10;
  const isTown = isl.kind === 'settings' || isl.kind === 'content';
  const yBase = -2.5;
  const yTop = isl.height;
  const ringGrid: TriVert[][] = [];

  for (let v = 0; v <= heightSegs; v++) {
    const t = v / heightSegs;
    const ring: TriVert[] = [];
    // Terraced strata step modulation
    const terrace = Math.floor(t * 4.5) / 4.5;
    const stepFrac = t * 4.5 - Math.floor(t * 4.5);
    const ledgeLip = Math.sin(stepFrac * Math.PI) * 0.08;
    const slopeTaper = isTown ? 1.24 - t * 0.36 : 1.26 - t * 0.58;

    for (let u = 0; u < radialSegs; u++) {
      const theta = (u / radialSegs) * Math.PI * 2;
      const ca = Math.cos(theta);
      const sa = Math.sin(theta);
      const nx = isl.x + ca * isl.radius * 0.65;
      const nz = isl.z + sa * isl.radius * 0.65;
      const ridge = ridgedMultifractal2(nx * 0.42 + t * 0.9, nz * 0.42 - t * 0.7, 3);
      const crag = ridgedMultifractal2(ca * 2.1 + isl.x * 0.3, sa * 2.1 + isl.z * 0.3, 2);

      // Town headlands taper into stepped rock platforms for buildings; sea stacks form jagged spires
      const rScale = slopeTaper * (0.86 + ridge * 0.28 + crag * 0.12 - terrace * 0.06 + ledgeLip);
      const rx = ca * isl.radius * Math.max(0.18, rScale);
      const rz = sa * isl.radius * Math.max(0.18, rScale);
      const worldY =
        yBase +
        (yTop - yBase) * t +
        (isTown ? (t > 0.85 ? 0 : (ridge - 0.45) * 0.35) : (ridge - 0.35) * 0.75 * t);

      // Bake local AO: lower at waterline, strata overhangs, and recessed gullies (low crag)
      const waterAo = worldY < 0.75 ? 0.52 + 0.48 * Math.max(0, (worldY + 0.8) / 1.55) : 1.0;
      const gullyAo = 0.56 + Math.min(0.44, ridge * 0.55);
      const overhangAo = stepFrac < 0.22 && v > 0 ? 0.78 : 1.0;
      const ao = Math.max(0.24, Math.min(1.0, waterAo * gullyAo * overhangAo));

      ring.push({ x: isl.x + rx, y: worldY, z: isl.z + rz, ao });
    }
    ringGrid.push(ring);
  }

  const tris: [TriVert, TriVert, TriVert][] = [];
  for (let v = 0; v < heightSegs; v++) {
    for (let u = 0; u < radialSegs; u++) {
      const uNext = (u + 1) % radialSegs;
      const a = ringGrid[v][u];
      const b = ringGrid[v][uNext];
      const c = ringGrid[v + 1][uNext];
      const d = ringGrid[v + 1][u];
      // Outward-facing normals on island walls
      pushRockQuad(tris, a, d, c, b);
    }
  }

  // Crown closure: flat stepped plateau on town headlands, off-center craggy spire peak on sea stacks
  const topRing = ringGrid[heightSegs];
  const crownCenter: TriVert = isTown
    ? { x: isl.x, y: yTop + 0.08, z: isl.z, ao: 0.96 }
    : {
        x: isl.x + Math.cos(isl.x) * isl.radius * 0.22,
        y: yTop + 0.65 + ridgedMultifractal2(isl.x * 0.5, isl.z * 0.5, 2) * 1.15,
        z: isl.z + Math.sin(isl.z) * isl.radius * 0.22,
        ao: 1.0,
      };
  for (let u = 0; u < radialSegs; u++) {
    const uNext = (u + 1) % radialSegs;
    tris.push([topRing[uNext], topRing[u], crownCenter]);
  }

  return createFacetedRockGeometry(tris);
}

/**
 * Continuous subdivided encircling cliff amphitheater around `COVE_WALL_RADIUS = 52`,
 * with ridged basalt buttresses, horizontal strata ledges, craggy skyline ridges, and baked `aAo`.
 */
type PineSpot = [number, number, number, number];

export function buildCoveCliffRingGeometry(rimPines?: PineSpot[]): BufferGeometry {
  const radialSegs = 240;
  const grid: TriVert[][] = [];
  // Low-angle ledges between steep faces create a terraced profile above the SDF shore.
  const profile = [
    { height: 0, run: 0 },
    { height: 0.24, run: 0.15 },
    { height: 0.27, run: 0.32 },
    { height: 0.55, run: 0.42 },
    { height: 0.59, run: 0.64 },
    { height: 0.79, run: 0.72 },
    { height: 0.82, run: 0.85 },
    { height: 1, run: 1 },
  ];

  for (const { height, run } of profile) {
    const ring: TriVert[] = [];
    for (let u = 0; u < radialSegs; u++) {
      const theta = (u / radialSegs) * Math.PI * 2;
      const ca = Math.cos(theta);
      const sa = Math.sin(theta);

      const macroRidge = ridgedMultifractal2(ca * 3.2 + 4.1, sa * 3.2 - 2.3, 3);
      const detailRidge = ridgedMultifractal2(ca * 8.4 - 1.7, sa * 8.4 + 5.9, 2);

      const skyline = 0.5 + 0.5 * Math.cos(theta * 3 + 0.8);
      const flute = Math.sin(theta * 67 + 2 * Math.sin(theta * 13));
      const rOut =
        COVE_WALL_RADIUS +
        run * (4.5 + macroRidge * 6 + detailRidge * 2.8) +
        Math.min(1, height * 5) * (1 + flute) * (1.15 + 0.6 * Math.sin(height * 8 + theta * 19));
      const peakHeight = 10 + skyline * 8 + macroRidge * 9 + detailRidge * 4 + flute * 0.85;
      const worldY = height * peakHeight;
      if (height === 1 && (u * 17) % 11 < 6) {
        rimPines?.push([ca * rOut, worldY - 0.32, sa * rOut, 0.75 + detailRidge * 1.45]);
      }
      const ao = height === 0 ? 0.7 : 0.64 - flute * 0.25 + detailRidge * 0.16;

      ring.push({ x: ca * rOut, y: worldY, z: sa * rOut, ao });
    }
    grid.push(ring);
  }
  // Extend the same shoreline vertically under the waves.
  grid.unshift(grid[0].map((v) => ({ ...v, y: -2.6, ao: 0.48 })));
  const heightSegs = grid.length - 1;

  // Outer back-slope rim so top skyline ridges close cleanly instead of terminating in a knife-edge
  const backRing: TriVert[] = [];
  for (let u = 0; u < radialSegs; u++) {
    const topV = grid[heightSegs][u];
    const theta = (u / radialSegs) * Math.PI * 2;
    backRing.push({
      x: topV.x + Math.cos(theta) * 9.5,
      y: topV.y - 3.8,
      z: topV.z + Math.sin(theta) * 9.5,
      ao: 0.72,
    });
  }

  const tris: [TriVert, TriVert, TriVert][] = [];
  for (let v = 0; v < heightSegs; v++) {
    for (let u = 0; u < radialSegs; u++) {
      const uNext = (u + 1) % radialSegs;
      // Inward-facing cove wall (normals point toward bay origin)
      pushRockQuad(tris, grid[v][u], grid[v][uNext], grid[v + 1][uNext], grid[v + 1][u]);
    }
  }
  for (let u = 0; u < radialSegs; u++) {
    const uNext = (u + 1) % radialSegs;
    // Upward-facing ridge cap
    pushRockQuad(tris, grid[heightSegs][u], grid[heightSegs][uNext], backRing[uNext], backRing[u]);
  }

  return createFacetedRockGeometry(tris);
}

/** 3-tier faceted coastal conifer + trunk merged into 1 single draw-call geometry. */
function buildPineGeometry(): BufferGeometry {
  const tris: [TriVert, TriVert, TriVert][] = [];

  const addConeTier = (
    yBot: number,
    yTop: number,
    rad: number,
    segs: number,
    twist: number,
    aoBase: number,
  ) => {
    const apex: TriVert = { x: 0, y: yTop, z: 0, ao: Math.min(1, aoBase + 0.25) };
    const centerBot: TriVert = { x: 0, y: yBot, z: 0, ao: aoBase * 0.75 };
    for (let i = 0; i < segs; i++) {
      const a0 = twist + (i / segs) * Math.PI * 2;
      const a1 = twist + ((i + 1) / segs) * Math.PI * 2;
      const v0: TriVert = { x: Math.cos(a0) * rad, y: yBot, z: Math.sin(a0) * rad, ao: aoBase };
      const v1: TriVert = { x: Math.cos(a1) * rad, y: yBot, z: Math.sin(a1) * rad, ao: aoBase };
      tris.push([v1, v0, apex]);
      tris.push([v0, v1, centerBot]);
    }
  };

  // Tapered trunk base
  const trunkSegs = 5;
  for (let i = 0; i < trunkSegs; i++) {
    const a0 = (i / trunkSegs) * Math.PI * 2;
    const a1 = ((i + 1) / trunkSegs) * Math.PI * 2;
    const rB = 0.065;
    const rT = 0.045;
    pushRockQuad(
      tris,
      { x: Math.cos(a0) * rB, y: -0.08, z: Math.sin(a0) * rB, ao: 0.45 },
      { x: Math.cos(a1) * rB, y: -0.08, z: Math.sin(a1) * rB, ao: 0.45 },
      { x: Math.cos(a1) * rT, y: 0.26, z: Math.sin(a1) * rT, ao: 0.55 },
      { x: Math.cos(a0) * rT, y: 0.26, z: Math.sin(a0) * rT, ao: 0.55 },
    );
  }

  addConeTier(0.22, 0.64, 0.34, 7, 0.0, 0.68);
  addConeTier(0.48, 0.9, 0.27, 7, 0.35, 0.82);
  addConeTier(0.74, 1.18, 0.19, 6, 0.7, 0.96);

  return createFacetedRockGeometry(tris);
}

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
  scene: { add: (obj: Group | InstancedMesh | Mesh) => void },
  uLampColor: ReturnType<typeof uniform<'color'>>,
  uDay: ReturnType<typeof uniform<'float'>>,
  uSunDir: ReturnType<typeof uniform<'vec3'>>,
  uSkyHor: ReturnType<typeof uniform<'color'>>,
  uTime: ReturnType<typeof uniform<'float'>>,
  uSwell: ReturnType<typeof uniform<'float'>>,
  brushTex: Texture,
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

  // --- Sculpted Terraced Basalt Cliffs, Headlands & Sea Stacks (baked aAo + wet waterline) ---
  const wy = positionWorld.y;
  const slopeUp = clamp(normalWorld.y, float(0), float(1));
  const wetLine = float(0.62)
    .add(sin(positionWorld.x.mul(0.45).add(positionWorld.z.mul(0.38)).add(uTime.mul(1.35))).mul(0.08))
    .add(uSwell.mul(0.22));
  const wetBand = smoothstep(wetLine, wetLine.sub(0.5), wy);
  const strataOsc = sin(wy.mul(4.4).add(positionWorld.x.mul(0.14)).add(positionWorld.z.mul(0.11)))
    .mul(0.5)
    .add(0.5);
  const strataElev = smoothstep(float(1.2), float(6.2), wy);
  const mossPatch = sin(positionWorld.x.mul(0.63).add(positionWorld.z.mul(0.39)).add(wy.mul(0.7)));
  const mossMask = smoothstep(float(0.54), float(0.84), slopeUp)
    .mul(smoothstep(float(0.85), float(1.75), wy))
    .mul(smoothstep(float(-0.45), float(0.85), mossPatch));
  const cliffBase = mix(vec3(0.06, 0.09, 0.15), vec3(0.14, 0.12, 0.21), strataElev);
  const cliffStrata = mix(cliffBase, vec3(0.25, 0.2, 0.24), strataOsc.mul(0.14));
  const rockWet = mix(cliffStrata, vec3(0.035, 0.068, 0.09), wetBand);
  const rockMoss = mix(rockWet, vec3(0.13, 0.24, 0.16), mossMask);
  const submerged = smoothstep(float(-0.05), float(-0.85), wy);
  // Two narrow cascades follow the north wall's actual facets. Break the
  // ribbons into strands, fading to spray above the waterline.
  const wallX = positionWorld.x.add(sin(wy.mul(0.36)).mul(0.18));
  const spray = smoothstep(float(0.2), float(3), wy);
  const cascade = smoothstep(float(0.98), float(0.15), abs(wallX.add(6.7)))
    .add(smoothstep(float(0.48), float(0.05), abs(wallX.sub(10.8))))
    .mul(smoothstep(float(-47), float(-51), positionWorld.z))
    .mul(spray)
    .mul(
      sin(wallX.mul(17).add(wy.mul(0.85)).add(uTime.mul(3)))
        .mul(0.16)
        .add(0.52),
    );
  const cliffColorNode = mix(
    mix(rockMoss, vec3(0.014, 0.046, 0.068), submerged),
    vec3(0.6, 0.72, 0.84),
    cascade,
  );
  const cliffRoughnessNode = mix(float(0.88), float(0.2), wetBand);

  const cliffMat = trackMat(
    createStylizedMaterial({
      baseColor: cliffColorNode,
      roughnessNode: cliffRoughnessNode,
      metalness: 0.06,
      brushTex,
      brushScale: 0.24,
      brushStrength: 0.22,
      uSunDir,
      uSkyHor,
      uDay,
      rimStrength: 0.26,
      useVertexAo: true,
    }),
  );

  for (const isl of BAY_ISLANDS) {
    const islandMesh = new Mesh(trackGeo(buildSculptedIslandGeometry(isl)), cliffMat);
    islandMesh.castShadow = true;
    islandMesh.receiveShadow = true;
    scene.add(islandMesh);
  }

  const rimPines: PineSpot[] = [];
  const coveRingMesh = new Mesh(trackGeo(buildCoveCliffRingGeometry(rimPines)), cliffMat);
  coveRingMesh.receiveShadow = true;
  scene.add(coveRingMesh);

  // --- Instanced 3-Tier Coastal Pines across towns & sea stack ledges (1 draw call!) ---
  const pineGeo = trackGeo(buildPineGeometry());
  const pineMat = trackMat(
    createStylizedMaterial({
      baseColor: 0x17322d,
      roughness: 0.88,
      brushTex,
      brushScale: 0.75,
      brushStrength: 0.16,
      uSunDir,
      uSkyHor,
      uDay,
      rimStrength: 0.22,
      useVertexAo: true,
    }),
  );
  const pineSpots: PineSpot[] = [
    ...rimPines,
    [SETTINGS_TOWN.x - 1.45, 2.24, SETTINGS_TOWN.z + 0.55, 1.08],
    [SETTINGS_TOWN.x - 0.8, 2.22, SETTINGS_TOWN.z + 1.35, 0.92],
    [SETTINGS_TOWN.x + 1.05, 2.22, SETTINGS_TOWN.z - 1.15, 1.02],
    [CONTENT_TOWN.x + 1.45, 1.12, CONTENT_TOWN.z + 0.55, 1.08],
    [CONTENT_TOWN.x + 0.8, 1.12, CONTENT_TOWN.z + 1.35, 0.92],
    [CONTENT_TOWN.x - 1.05, 1.12, CONTENT_TOWN.z - 1.15, 1.02],
    [-26.1, 3.65, 5.9, 1.28],
    [-18.0, 3.1, 26.0, 1.12],
    [-17, 6.4, -34, 1.36],
    [28.0, 3.45, 8.0, 1.22],
    [19.0, 2.9, 25.0, 1.06],
  ];
  const mat4 = new Matrix4();
  const pos = new Vector3();
  const quat = new Quaternion();
  const scl = new Vector3();
  const yAxis = new Vector3(0, 1, 0);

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

  // --- Shared Stylized Building Materials & Independent MRT Window Glows ---
  const stylizedOpts = {
    brushTex,
    brushScale: 0.45,
    brushStrength: 0.16,
    uSunDir,
    uSkyHor,
    uDay,
    rimStrength: 0.22,
  };
  const dockMat = trackMat(createStylizedMaterial({ baseColor: 0x5c4734, roughness: 0.88, ...stylizedOpts }));
  const woodHouseMat = trackMat(
    createStylizedMaterial({ baseColor: 0x415561, roughness: 0.85, ...stylizedOpts }),
  );
  const officeWallMat = trackMat(
    createStylizedMaterial({ baseColor: 0x53666d, roughness: 0.82, ...stylizedOpts }),
  );
  const roofMat = trackMat(createStylizedMaterial({ baseColor: 0x24343e, roughness: 0.88, ...stylizedOpts }));
  const towerMat = trackMat(
    createStylizedMaterial({ baseColor: 0xd1c7b2, roughness: 0.82, ...stylizedOpts }),
  );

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
  sDock.position.set(sDockOffX - 0.84, 0.18, sDockOffZ - 0.7);
  sDock.rotation.y = Math.atan2(sDockOffX, sDockOffZ);
  sDock.castShadow = true;
  sDock.receiveShadow = true;
  settingsGroup.add(sDock);

  const sPosts = new InstancedMesh(postGeo, dockMat, 3);
  [
    [-0.32, 0.12],
    [0.06, -0.36],
    [-1.4, -0.8],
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

  // Raise the beacon above the trees and keep its light and sweep on the same axis.
  for (const part of [lhShaft, lhSlit, lhLantern, lhCap, lighthouseBeamPivot]) {
    part.position.y += 0.86;
  }
  for (const part of [signalShed, signalRoof, signalWin, signalLamp]) {
    part.position.x += 0.25;
    part.position.z += 0.24;
  }

  // --- Town 2: Content Town (East Cove: Boathouse + Harbour Office + Timber Dock + Milestones) ---
  const contentGroup = new Group();
  contentGroup.position.set(CONTENT_TOWN.x, 0, CONTENT_TOWN.z);
  scene.add(contentGroup);

  const cDockOffX = CONTENT_TOWN.dockX - CONTENT_TOWN.x;
  const cDockOffZ = CONTENT_TOWN.dockZ - CONTENT_TOWN.z;
  const cDock = new Mesh(dockGeo, dockMat);
  cDock.position.set(cDockOffX + 0.84, 0.18, cDockOffZ - 0.7);
  cDock.rotation.y = Math.atan2(cDockOffX, cDockOffZ);
  cDock.castShadow = true;
  cDock.receiveShadow = true;
  contentGroup.add(cDock);

  const cPosts = new InstancedMesh(postGeo, dockMat, 3);
  [
    [0.32, 0.12],
    [-0.06, -0.36],
    [1.4, -0.8],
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

  // The low eastern terrace carries the boathouse above the tide line.
  for (const part of [boathouse, bhRoof, bhWin]) {
    part.position.y += 0.86;
    part.position.x += 0.7;
    part.scale.x *= 1.45;
    part.scale.z *= 1.45;
  }
  bhWin.position.x -= 0.16;
  bhWin.position.z += 0.14;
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
  const pennantMat = trackMat(
    createStylizedMaterial({ baseColor: 0xd98a36, roughness: 0.72, ...stylizedOpts }),
  );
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
