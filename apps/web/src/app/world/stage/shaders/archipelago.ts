import {
  abs,
  attribute,
  cameraPosition,
  clamp,
  float,
  length,
  max,
  mix,
  mrt,
  normalWorld,
  positionWorld,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  vec2,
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
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  type MeshStandardNodeMaterial,
  type Node,
  type Object3D,
  OctahedronGeometry,
  PlaneGeometry,
  Quaternion,
  Shape,
  type Texture,
  Vector3,
} from 'three/webgpu';
import {
  BAY_ISLANDS,
  CONTENT_TOWN,
  COVE_WALL_RADIUS,
  type IslandDisk,
  MOUTH_HALF_ANGLE,
  SETTINGS_TOWN,
} from '../engine/sdf';
import millhavenLayout from '../models/millhaven-layout.json';
import { createDetailLocationView } from './detailLocationView';
import {
  fallMist,
  type Lip,
  lipDrapes,
  loadMarshKit,
  marshLedges,
  moundDrapes,
  westFalls,
} from './marshCliffs';
import { MARSH_ZONE } from './marshZone';
import { loadPineGeometry } from './pinesGlb';
import { smoothRockNormals } from './rockNormals';
import { seeThroughFade } from './seeThrough';
import { shedLight } from './shedLight';
import { createStylizedMaterial } from './stylizedMaterial';
import { BEACON, buildWaterfront, buildWaterwheel, CHIMNEYS, WHEEL } from './waterfront';

/**
 * Procedural Sculpted Terraced Cliff Cove, 3-Tier Pines & Two Towns (`ADR-049`, `ADR-050`, `#544`):
 * - Zero `CylinderGeometry` rock stacks: subdivided ridged-multifractal faceted basalt cliffs & sea stacks
 * - Baked `aAo` vertex attribute (concavity + overhang + tide proximity) at 0 runtime cost
 * - TSL cliff shader: animated glistening wet basalt waterline -> striated slate/ochre ledges -> mossy caps
 * - 3-tier faceted conifers + trunk in 1 `InstancedMesh` draw call
 * - **Bellwatch** (west cove) & **Millhaven** (east cove) shaded via `createStylizedMaterial`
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

type TriVert = { x: number; y: number; z: number; ao: number; moss?: number };

function createFacetedRockGeometry(tris: readonly (readonly [TriVert, TriVert, TriVert])[]): BufferGeometry {
  const positions = new Float32Array(tris.length * 9);
  const aos = new Float32Array(tris.length * 3);
  const moss = new Float32Array(tris.length * 3);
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
    moss[ao] = a.moss ?? 0;
    moss[ao + 1] = b.moss ?? 0;
    moss[ao + 2] = c.moss ?? 0;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.setAttribute('aAo', new BufferAttribute(aos, 1));
  geo.setAttribute('aMoss', new BufferAttribute(moss, 1));
  geo.computeVertexNormals();
  smoothRockNormals(geo);
  return geo;
}

function pushRockQuad(tris: [TriVert, TriVert, TriVert][], a: TriVert, b: TriVert, c: TriVert, d: TriVert) {
  tris.push([a, b, c], [a, c, d]);
}

/**
 * Sculpted multi-ring faceted basalt headland or craggy sea stack with terraced strata ledges,
 * non-flat crown peaks on stacks, and baked `aAo` vertex occlusion.
 */
export function buildSculptedIslandGeometry(isl: IslandDisk): BufferGeometry {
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

      // Cut a flat quay behind the wheel. Keep both overlapping headlands
      // clear of the axle hub and both rims through the full tidal range.
      const front = CONTENT_TOWN.z + WHEEL[2] - 0.4;
      const z = isl.kind === 'content' ? Math.min(isl.z + rz, front) : isl.z + rz;
      ring.push({ x: isl.x + rx, y: worldY, z, ao });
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

type PineSpot = [number, number, number, number];

/** `aSpill`: how much window or lamp light reaches each vertex, from the nearest glowing triangles. */
export function bakeSpill(paint: BufferGeometry, glow: BufferGeometry, reach = 0.9) {
  const lamps = glow.getAttribute('position');
  const at = paint.getAttribute('position');
  const spill = new Float32Array(at.count);
  for (let i = 0; i < at.count; i++) {
    let near = reach * reach;
    for (let j = 0; j < lamps.count; j += 3) {
      const d =
        (at.getX(i) - lamps.getX(j)) ** 2 +
        (at.getY(i) - lamps.getY(j)) ** 2 +
        (at.getZ(i) - lamps.getZ(j)) ** 2;
      if (d < near) near = d;
    }
    spill[i] = (1 - Math.sqrt(near) / reach) ** 2;
  }
  paint.setAttribute('aSpill', new BufferAttribute(spill, 1));
}

function lipBetween(a: TriVert, b: TriVert, footA: TriVert, footB: TriVert): Lip {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    z: (a.z + b.z) / 2,
    footX: (footA.x + footB.x) / 2,
    footY: (footA.y + footB.y) / 2,
    footZ: (footA.z + footB.z) / 2,
    width: Math.hypot(a.x - b.x, a.z - b.z),
  };
}

// Broken hexagonal prisms lean out of the continuous wall. Their narrow feet
// disappear into the slope. Every tier stays on the land side of the wet ring.
function addButtress(
  tris: [TriVert, TriVert, TriVert][],
  angle: number,
  seed: number,
  height: number,
  width: number,
  pines?: PineSpot[],
  overhang = 0,
  lips?: Lip[],
) {
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const lean = hash2(seed, 72) * 3.2 - 1.6 + overhang;
  const toe = COVE_WALL_RADIUS + 0.3 + width + hash2(seed, 53) * 1.6;
  const joint = overhang > 0 ? 0.6 + hash2(seed, 55) * 0.2 : 0.28 + hash2(seed, 55) * 0.47;
  const turf = Math.max(hash2(seed, 22), overhang * 0.24);
  const cap = { x: ca * toe - sa * lean, z: sa * toe + ca * lean, y: height, ao: 1, moss: turf };
  const rings = [
    { h: 0.001, depth: 0, scale: 1.08, light: overhang > 0 ? 0.42 : 0.28 },
    { h: joint, depth: 0.6 + overhang, scale: 0.84, light: overhang > 0 ? 0.54 : 0.34 },
    { h: joint + 0.07, depth: 0.12, scale: 0.96, light: overhang > 0 ? 0.72 : 0.65 },
    { h: 1, depth: 0, scale: 1, light: 0.88 },
  ].map(({ h, depth, scale, light }) =>
    Array.from({ length: 6 }, (_, i) => {
      const a = (i * Math.PI) / 3 + hash2(seed, 88) * 0.7;
      const r = toe + depth + Math.cos(a) * width * scale;
      const lip = h > joint ? overhang * 0.36 : 0;
      const side = Math.sin(a) * (width + lip) * scale + lean * h;
      const grain = hash2(seed, i);
      return {
        x: ca * r - sa * side,
        z: sa * r + ca * side,
        y: h * (height - grain * (0.85 + overhang * 0.44)),
        ao: light * (0.55 + grain * 0.45),
        moss: h === 1 ? turf * (0.7 + grain) : 0,
      };
    }),
  );
  for (let i = 0; i < 6; i++) {
    const j = (i + 1) % 6;
    for (let row = 1; row < rings.length; row++) {
      const lo = rings[row - 1];
      const hi = rings[row];
      pushRockQuad(tris, lo[j], lo[i], hi[i], hi[j]);
    }
    tris.push([rings[3][j], rings[3][i], cap]);
    const edge = lipBetween(rings[3][i], rings[3][j], rings[2][i], rings[2][j]);
    if (Math.hypot(edge.x, edge.z) < Math.hypot(cap.x, cap.z) - width * 0.5) lips?.push(edge);
    // The toe is buried inside the continuous bank. Hang split mats of moss
    // from the sea-facing cap edges, in the same opaque mesh as the stone.
    if (turf > 0.48 && Math.cos((i * Math.PI) / 3 + 0.8) < 0) {
      const a = rings[3][i];
      const b = rings[3][j];
      const drop = Math.min(height * 0.33, 0.4 + hash2(seed, i + 10) * 2.1);
      const tip = {
        x: (a.x + b.x) / 2 - ca * 0.16,
        z: (a.z + b.z) / 2 - sa * 0.16,
        y: Math.max(0.2, Math.min(a.y, b.y) - drop),
        ao: 0.7,
        moss: 0.85,
      };
      tris.push([tip, { ...a, moss: 1 }, { ...b, moss: 1 }]);
    }
  }
  if (turf > 0.46 || (sa < 0 && height > 14)) {
    pines?.push([cap.x, cap.y - 0.2, cap.z, 0.6 + hash2(seed, 9) * 1.85]);
    if (turf > 0.68 && width > 1) {
      for (const i of [1, 4]) {
        const edge = rings[3][i];
        pines?.push([edge.x, edge.y - 0.16, edge.z, 0.48 + hash2(seed, i)]);
      }
    }
  }
}

/** Continuous basalt wall. Only the submerged strip and the shore share a fixed radius. */
export function buildCoveCliffRingGeometry(rimPines?: PineSpot[], lips?: Lip[]): BufferGeometry {
  const radialSegs = 240;
  const cut = Math.round((MOUTH_HALF_ANGLE * radialSegs) / (2 * Math.PI));
  const west = radialSegs / 4 + cut;
  const east = radialSegs / 4 - cut;
  const inPassage = (u: number) => u >= east && u < west;
  const grid = Array.from({ length: 8 }, (): TriVert[] => []);
  const ridges = Array.from({ length: radialSegs / 4 }, (_, column) => {
    const axis = ((column * 4 + 1) / radialSegs) * Math.PI * 2;
    return ridgedMultifractal2(Math.cos(axis) * 3.2 + 4.1, Math.sin(axis) * 3.2 - 2.3, 3);
  });

  for (let u = 0; u < radialSegs; u++) {
    const theta = (u / radialSegs) * Math.PI * 2;
    const ca = Math.cos(theta);
    const sa = Math.sin(theta);
    // Broad crowns share a height sample. The fourth vertex cuts a recessed cleft.
    const column = Math.floor(u / 4);
    const seam = u % 4 === 3;
    const ridge = ridges[column];
    const fracture = hash2(column, 23);
    const recess = seam ? 1 + 4 * fracture : 0;
    const shoulder = valueNoise2(ca * 5, sa * 5);
    const valley = Math.max(0, -sa) ** 24;
    // Cut notches along the two north-wall cascades. The crest sits about
    // ten units behind the wet foot, where the shader projects the streams.
    const crestX = ca * (COVE_WALL_RADIUS + 10);
    const streamDistance = Math.min(Math.abs(crestX + 6.7), Math.abs(crestX - 10.8));
    const channel = sa < 0 ? Math.max(0, 1 - streamDistance / 4) : 0;
    const peak = Math.max(
      5,
      13 + ridge * 8 + shoulder * 10 + fracture * 3 - recess * 0.24 - valley * 10 - channel * 4,
    );
    const face = 2 + ridge * 5 + 2 * fracture + recess + channel * 2 + valley ** 4 * 8;
    const shade = seam ? 0.34 : 0.59 + hash2(u, 6) * 0.29;
    const add = (row: number, height: number, setback: number, ao: number) => {
      const r = COVE_WALL_RADIUS + setback;
      grid[row].push({ x: ca * r, y: height * peak, z: sa * r, ao });
    };
    add(0, 0, 0, 0.7);
    // Stagger ledges and let some disappear into vertical faces. Projecting lips
    // stay landward of the collision boundary, even at the shallowest recess.
    for (let tier = 0; tier < 3; tier++) {
      const shelf = valueNoise2(ca * 9 + tier * 17, sa * 9);
      const h = 0.12 + tier * 0.27 + shelf * 0.17;
      const width = Math.max(0, shelf - 0.46) * 7 * hash2(column, tier);
      const lip = face + tier * 1.55 - width * 0.45;
      add(1 + tier * 2, h, lip, shade);
      add(2 + tier * 2, h + 0.024, lip + width, shade + 0.08);
      if (!inPassage(u) && width > 0.65 && !seam && channel === 0) {
        const ledge = grid[1 + tier * 2][u];
        rimPines?.push([ledge.x, ledge.y - 0.16, ledge.z, 0.55 + hash2(u, tier) * 0.65]);
      }
    }
    add(7, 1, face + 5.2, shade);
    // Seed 3 frames the north valley with groves on both shoulders.
    if (!inPassage(u) && !seam && channel < 0.35 && (valley > 0.6 || hash2(column, 3) < 0.51)) {
      const crown = grid[7][u];
      rimPines?.push([crown.x, crown.y - 0.32, crown.z, 0.65 + hash2(u, 4) * 1.4]);
    }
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

  // Ledge fronts and the crown edge, two columns wide, for whatever hangs off them.
  for (let u = 0; u < radialSegs; u += 2) {
    const next = (u + 2) % radialSegs;
    if (inPassage(u) || inPassage(next)) continue;
    for (const row of [4, 6, 8]) {
      lips?.push(lipBetween(grid[row][u], grid[row][next], grid[row - 1][u], grid[row - 1][next]));
    }
  }

  const tris: [TriVert, TriVert, TriVert][] = [];
  for (let v = 0; v < heightSegs; v++) {
    for (let u = 0; u < radialSegs; u++) {
      const uNext = (u + 1) % radialSegs;
      if (inPassage(u)) continue;
      // Inward-facing cove wall (normals point toward bay origin)
      pushRockQuad(tris, grid[v][u], grid[v][uNext], grid[v + 1][uNext], grid[v + 1][u]);
    }
  }
  for (let u = 0; u < radialSegs; u++) {
    const uNext = (u + 1) % radialSegs;
    if (inPassage(u)) continue;
    // Upward-facing ridge cap
    pushRockQuad(tris, grid[heightSegs][u], grid[heightSegs][uNext], backRing[uNext], backRing[u]);
  }

  // Turn the exposed ends seaward so the rock has a solid face from the channel.
  for (const edge of [east, west]) {
    const foot = grid[0][edge];
    const heel = { ...backRing[edge], x: foot.x, y: foot.y, z: foot.z + 23 };
    for (let row = 0; row < heightSegs; row++) {
      const a = grid[row][edge];
      const b = grid[row + 1][edge];
      tris.push(edge === west ? [a, b, heel] : [b, a, heel]);
    }
    const crown = grid[heightSegs][edge];
    tris.push(edge === west ? [crown, backRing[edge], heel] : [backRing[edge], crown, heel]);
  }

  // The saddle beyond the falls is visible between the nearer promontories.
  const divide = backRing.map((_, u) => {
    const theta = (u / radialSegs) * Math.PI * 2;
    const x = Math.cos(theta);
    const z = Math.sin(theta);
    const r = 86 + valueNoise2(x * 7, z * 7) * 9;
    const y = 10 + valueNoise2(x * 12, z * 12) * 10 + hash2(u, 63) * 2;
    return { x: x * r, z: z * r, y, ao: 0.82 };
  });
  for (let u = 0; u < radialSegs; u++) {
    const next = (u + 1) % radialSegs;
    if (inPassage(u)) continue;
    pushRockQuad(tris, backRing[u], backRing[next], divide[next], divide[u]);
    const theta = ((u + hash2(u, 71) * 0.6) / radialSegs) * Math.PI * 2;
    const x = Math.cos(theta);
    const z = Math.sin(theta);
    const mass = valueNoise2(x * 8, z * 8);
    // Short, wider outcrops carry groves down to the spray line. Leave
    // the two north channels clear so the falling water meets the shore.
    const stream = z < 0 && (Math.abs(x * 54 + 6.7) < 4.2 || Math.abs(x * 54 - 10.8) < 2.6);
    if (!stream && (u % 3 === 0 || (z < 0 && x > 0 && x < 0.32))) {
      const height = 1.25 + valueNoise2(x * 16, z * 16) * 1.8 + hash2(u, 68) ** 2 * 4;
      addButtress(tris, theta, u + radialSegs, height, 1.3 + hash2(u, 7), rimPines, 0, lips);
    }
    if (mass < 0.22 || (z < 0 && x > -0.18 && x < 0.25)) continue;
    // West of the broad fall, undercut a high shelf. Across the channel
    // the east shore steps down into a fan of much shorter broken teeth.
    const spur = z < 0 ? Math.max(0, 1 - Math.abs(x + 0.26) * 6) : 0;
    const east = z < 0 ? Math.max(0, 1 - Math.abs(x - 0.29) * 5) : 0;
    const height = Math.max(2, 2 + mass * 10 + hash2(u, 44) * 7 + spur * 15 - east * 4);
    addButtress(tris, theta, u, height, 0.65 + hash2(u, 5) * 1.12, rimPines, spur * 3.7, lips);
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
    const apex: TriVert = { x: 0.15 * yTop ** 2, y: yTop, z: 0, ao: Math.min(1, aoBase + 0.25) };
    const centerBot: TriVert = { x: 0, y: yBot, z: 0, ao: aoBase * 0.75 };
    // A ragged skirt and a bent leader give the same instanced tree different
    // silhouettes as it rotates. Share the corners with the underside.
    const skirt = Array.from({ length: segs }, (_, i) => {
      const a = twist + (i / segs) * Math.PI * 2;
      const reach = rad * (0.72 + hash2(i, segs) * 0.52);
      return {
        x: Math.cos(a) * reach + 0.1 * yBot ** 2,
        y: yBot - hash2(i, twist) * rad * 0.4,
        z: Math.sin(a) * reach,
        ao: aoBase * (0.54 + hash2(i, 57) * 0.46),
      };
    });
    for (let i = 0; i < segs; i++) {
      const v0 = skirt[i];
      const v1 = skirt[(i + 1) % segs];
      tris.push([v1, v0, apex]);
      tris.push([v0, v1, centerBot]);
    }
  };

  // Tapered trunk base
  const trunkSegs = 4;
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

  addConeTier(0.24, 0.66, 0.36, 6, 0.0, 0.68);
  addConeTier(0.51, 0.94, 0.29, 6, 0.58, 0.82);
  addConeTier(0.78, 1.22, 0.2, 5, 0.86, 0.96);

  return createFacetedRockGeometry(tris);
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

import { KitCollision } from '../engine/collision';
import type { DetailLocation } from '../engine/detailLocations';
import { registerKitMesh, registerSkyline } from '../engine/kitCollisionMesh';
import { SceneAssetPool } from '../engine/sceneAssetPool';
import { cleanupAll, type SceneComponent, SceneRegistry } from '../engine/sceneRegistry';
import { Skyline } from '../engine/skyline';

export type ArchipelagoRig = {
  collision: KitCollision;
  skyline: Skyline;
  wheel: Mesh;
  updateLandmarks: (x: number, y: number, z: number) => void;
  updatePlumes: (seconds: number, wind: number, facing: Quaternion) => void;
  updateLod: (cam: { x: number; y: number; z: number }) => void;
  settingsGroup: Group;
  contentGroup: Group;
  dockMilestone: Group;
  dockPennant: Group;
  /** The milestone meshes and the paint their kit pieces wear (`fitOut`). */
  dockFittings: { crate: Mesh; lantern: Mesh; mast: Mesh; pennant: Mesh };
  dockPaint: MeshStandardNodeMaterial;
  lighthouseBeamPivot: Group;
  watchBeamPivot: Group;
  winMat: MeshBasicNodeMaterial;
  /** Every material a lit window or lantern wears; the sea reflects what carries them. */
  windowMats: readonly MeshBasicNodeMaterial[];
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
  /** Near-field/skyline startup art settles to its existing authored geometry or fallback; distant sites stream independently. */
  initialArtReady: Promise<void>;
  /** Frees what the painted landmarks loaded after the scene started. */
  disposeLandmarks: () => void;
};

export function createArchipelago(
  scene: { add: (obj: Group | InstancedMesh | Mesh) => void },
  uBoatPos: ReturnType<typeof uniform<'vec2'>>,
  uLampColor: ReturnType<typeof uniform<'color'>>,
  uDay: ReturnType<typeof uniform<'float'>>,
  uSunDir: ReturnType<typeof uniform<'vec3'>>,
  uSkyHor: ReturnType<typeof uniform<'color'>>,
  uTime: ReturnType<typeof uniform<'float'>>,
  uSwell: ReturnType<typeof uniform<'float'>>,
  brushTex: Texture,
  sentCount: number,
  repliedCount = 0,
  /** Called once the painted models are in, so a frozen frame can draw again with them. */
  onLandmarksReady?: () => void,
): ArchipelagoRig {
  const collision = new KitCollision();
  const skyline = new Skyline();
  /** Scenery that is there to stay: the hull stops against it and the camera keeps out of it. */
  const solid = (root: Object3D) => {
    registerKitMesh(collision, root);
    registerSkyline(skyline, root);
  };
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
  // Mineral streaks follow the vertical fractures. Interpolate the baked turf
  // coverage down individual faces so moss hangs over the lip in broken tufts.
  const x = positionWorld.x;
  const z = positionWorld.z;
  const radius = length(positionWorld.xz);
  const rockUv = positionWorld.xz.mul(0.126).add(vec2(wy.mul(0.013), wy.mul(-0.026)));
  const grain = texture(brushTex, rockUv).x.sub(0.5);
  const stone = attribute('aAo', 'float').mul(0.88).add(grain.mul(0.28));
  const basalt = mix(vec3(0.024, 0.034, 0.048), vec3(0.115, 0.135, 0.162), smoothstep(0.18, 0.84, stone));
  const east = BAY_ISLANDS.find((island) => island.id === 'stack-e');
  const coral = mix(vec3(0.2, 0.095, 0.082), vec3(0.48, 0.25, 0.19), smoothstep(0.2, 0.88, stone));
  const coralZone = east
    ? smoothstep(east.radius * 2, east.radius, length(positionWorld.xz.sub(vec2(east.x, east.z))))
    : float(0);
  const bedrock = mix(basalt, coral, coralZone);
  // The wall behind the marsh is green-grey wet stone with turf on every shelf, not bare slate.
  const marshWall = float(1).sub(smoothstep(24, 44, length(positionWorld.xz.sub(vec2(-50, -10)))));
  const greenStone = mix(vec3(0.024, 0.042, 0.034), vec3(0.11, 0.155, 0.118), smoothstep(0.18, 0.84, stone));
  const seep = texture(brushTex, vec2(x.sub(z).mul(0.07), wy.mul(0.012))).x;
  const stain = smoothstep(0.48, 0.62, seep.add(grain.mul(0.3)));
  const wallStone = mix(bedrock, mix(greenStone, vec3(0.09, 0.18, 0.06), stain.mul(0.45)), marshWall);
  // Sun-baked coral carries only thin scrub, so the headland keeps its colour.
  const moss = smoothstep(0.62, 0.8, slopeUp.add(attribute('aMoss', 'float').mul(0.32)))
    .mul(smoothstep(0.85, 1.8, wy))
    .mul(float(1).sub(coralZone.mul(0.7)));
  const lichen = mix(
    vec3(0.052, 0.092, 0.036),
    vec3(0.145, 0.215, 0.074),
    smoothstep(0.2, 0.85, slopeUp.add(grain.mul(0.25))),
  );
  // Bell Marsh moss hangs in long olive strands: noise squeezed sideways and stretched down the face.
  // The cliffs behind the marsh wear it too, so this reach is wider than the water's zone.
  const strand = texture(brushTex, vec2(x.add(z).mul(0.19), wy.mul(0.018))).x;
  const nearMarsh = float(1).sub(
    smoothstep(22, 40, length(positionWorld.xz.sub(vec2(MARSH_ZONE.x, MARSH_ZONE.z)))),
  );
  const hanging = smoothstep(0.4, 0.56, strand.add(grain.mul(0.4)))
    .mul(float(1).sub(smoothstep(4, 13, wy.add(grain.mul(3)))))
    .mul(nearMarsh);
  const tide = mix(wallStone, lichen, moss);
  const mossed = mix(tide, vec3(0.09, 0.14, 0.042), hanging.mul(0.85));
  // Dark slate blocks with big painted wear shapes: broad block tonal variation, big dark rock-ledge
  // water stains, and bold moss drips (no horizontal stripes or lime fringes).
  const blockTone = texture(brushTex, vec2(x.mul(0.048).add(z.mul(0.038)), wy.mul(0.052))).x;
  const blockShade = mix(float(0.76), float(1.18), smoothstep(0.32, 0.7, blockTone));
  const verticalFace = float(1).sub(smoothstep(0.48, 0.72, slopeUp));
  // Big dark damp mineral stains running vertically down rock faces (zero fine grain).
  const stainPatch = texture(brushTex, vec2(x.sub(z).mul(0.088), wy.mul(0.013))).x;
  const ledgeStain = smoothstep(0.5, 0.72, stainPatch).mul(verticalFace).mul(0.68);
  // Big ragged moss drips hanging below cliff rims / upper ledges (irregular tongues, no straight band).
  const dripCol = texture(brushTex, vec2(x.add(z).mul(0.22), wy.mul(0.02))).x;
  const dripTongue = sin(x.mul(0.55).add(z.mul(0.42)))
    .mul(0.5)
    .add(sin(x.mul(1.18).sub(z.mul(0.86))).mul(0.32))
    .add(0.5);
  const dripReach = smoothstep(float(7.5), float(15.5), wy.add(dripTongue.mul(5.8)));
  const bigDrip = smoothstep(0.58, 0.72, dripCol.mul(0.7).add(dripTongue.mul(0.42)))
    .mul(verticalFace)
    .mul(dripReach)
    .mul(float(1).sub(coralZone.mul(0.85)));
  const slateBlocked = mossed.mul(blockShade);
  const stainedRock = mix(slateBlocked, slateBlocked.mul(vec3(0.36, 0.4, 0.48)), ledgeStain);
  const drippedRock = mix(
    stainedRock,
    mix(vec3(0.04, 0.075, 0.028), vec3(0.105, 0.16, 0.052), dripTongue),
    bigDrip.mul(0.84),
  );
  // Short chipped sediment bands cross triangle boundaries; patch interruption avoids a striped wall.
  const stratumY = wy.add(grain.mul(0.7)).add(sin(x.mul(0.37).add(z.mul(0.29))).mul(0.48));
  const seam = smoothstep(0.78, 0.97, sin(stratumY.mul(1.7).add(blockTone.mul(3.8))))
    .mul(smoothstep(0.43, 0.7, blockTone))
    .mul(verticalFace)
    .mul(0.36);
  const layeredRock = mix(drippedRock, drippedRock.mul(vec3(0.61, 0.66, 0.72)), seam);
  const rock = mix(layeredRock, vec3(0.018, 0.042, 0.068), wetBand.mul(0.82));

  // Wind carries fine spray east. Both plumes and their broken ribbons live
  // in the opaque rock pass, bounded to the near side of the north ridge.
  const north = smoothstep(-47, -51, z)
    .mul(smoothstep(76, 66, radius))
    .mul(smoothstep(16, 12, wy));
  const drift = sin(uTime.mul(0.74).add(wy.mul(1.3))).mul(0.16);
  const wallX = x.add(sin(wy.mul(0.36)).mul(0.18)).add(grain.mul(0.9));
  const fan = smoothstep(4.5, 0.2, wy);
  const width = fan.mul(0.85).add(1.45);
  const streams = smoothstep(width, 0.08, abs(wallX.add(6.7))).add(
    smoothstep(width.mul(0.48), 0.04, abs(wallX.sub(10.8))),
  );
  const streak = sin(wallX.mul(17).add(wy.mul(0.85)).add(uTime.mul(3)));
  const flow = streams.mul(streak.mul(0.22).add(0.75)).mul(smoothstep(0, 1.1, wy));
  const sprayX = x.sub(fan.mul(0.55)).add(drift);
  const billows = grain.mul(3).add(drift).add(0.72);
  const spray = smoothstep(4.6, 0, abs(sprayX.add(6.7)))
    .add(smoothstep(2.7, 0, abs(sprayX.sub(10.8))))
    .mul(fan)
    .mul(billows);
  const cascade = clamp(flow.add(spray), 0, 1).mul(north);
  const west = westFalls(uTime, brushTex);
  const falls = mix(mix(rock, vec3(0.52, 0.62, 0.68), cascade), west.colour, west.cover);

  // Paint low banks of cold spray on opaque rock, avoiding transparent fog planes.
  const range = length(cameraPosition.sub(positionWorld));
  const bank = wy.sub(sin(x.mul(0.34).add(z.mul(0.28))).mul(1.3));
  const veil = smoothstep(7.8, 0.4, bank)
    .mul(0.62)
    .add(smoothstep(2.4, 0, abs(bank.sub(7.2))).mul(0.2))
    .add(smoothstep(56, 86, radius).mul(0.78));
  const mist = clamp(veil.mul(smoothstep(4, 34, range)), 0, 0.62);
  const cliffColorNode = mix(falls, uSkyHor.rgb.mul(vec3(0.76, 0.84, 0.94)), mist);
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
  // Night and storm swallow the marsh wall. Let its stone, moss and water hold a faint cold light.
  // The coral headland holds a little of the day's warmth, so dusk does not turn it grey-brown.
  cliffMat.emissiveNode = cliffColorNode.mul(
    vec3(0.5, 0.76, 0.82)
      .mul(float(1).sub(uDay).mul(marshWall).mul(0.2))
      .add(
        vec3(0.36, 0.2, 0.16)
          .mul(coralZone)
          .mul(smoothstep(float(0.05), float(0.3), uDay)),
      ),
  );

  const fallSpray = fallMist(uTime, uDay, brushTex);
  trackGeo(fallSpray.mesh.geometry);
  trackMat(fallSpray.material);
  fallSpray.mesh.userData.measure = 'cliffs';
  scene.add(fallSpray.mesh);

  const islandMeshes = new Map<string, Mesh>();
  for (const isl of BAY_ISLANDS) {
    const islandMesh = new Mesh(trackGeo(buildSculptedIslandGeometry(isl)), cliffMat);
    islandMesh.castShadow = true;
    islandMesh.receiveShadow = true;
    islandMesh.userData.measure = 'cliffs';
    scene.add(islandMesh);
    islandMeshes.set(isl.id, islandMesh);
  }

  const rimPines: PineSpot[] = [];
  const lips: Lip[] = [];
  const coveRingMesh = new Mesh(trackGeo(buildCoveCliffRingGeometry(rimPines, lips)), cliffMat);
  coveRingMesh.receiveShadow = true;
  coveRingMesh.userData.measure = 'cliffs';
  scene.add(coveRingMesh);

  // Bell Marsh: overhanging ledges with pines, and moss drapes off them, the wall's lips and the mound.
  const ledges = marshLedges(coveRingMesh.geometry);
  rimPines.push(...ledges.pines);
  const drapes = [...ledges.drapes, ...lipDrapes(lips, coveRingMesh.geometry)];
  const moundIsle = BAY_ISLANDS.find((island) => island.id === 'stack-nw');
  const mound = islandMeshes.get('stack-nw');
  if (moundIsle && mound) drapes.push(...moundDrapes(mound.geometry, moundIsle, moundIsle.height));

  // --- Instanced 3-Tier Coastal Pines across towns & sea stack ledges (1 draw call!) ---
  const pineGeo = trackGeo(buildPineGeometry());
  const pineMat = trackMat(
    createStylizedMaterial({
      baseColor: 0x1b4c3c,
      roughness: 0.9,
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
    [-17, 6.4, -32, 1.36],
    // Last Watch's firs, climbing the rock behind the hamlet.
    [-15.7, 6.3, -29.4, 1.3],
    [-14.9, 6.3, -30.0, 1.7],
    [-14.1, 6.4, -30.5, 1.35],
    [-14.5, 6.55, -31.4, 1.9],
    [-15.8, 6.65, -30.9, 1.15],
    [-13.3, 5.5, -31.5, 1.4],
    [-16.2, 6.3, -28.9, 1.0],
    [11.6, 0.98, -29.5, 1.4],
    [12.8, 1.14, -29, 1.15],
    [10.6, 0.45, -30.3, 0.92],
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
    const spread = 0.6 + 0.52 * hash2(i, 8);
    scl.set(s * spread, s * (0.9 + hash2(i, 33) * 0.45), s * spread);
    mat4.compose(pos, quat, scl);
    pineInstances.setMatrixAt(i, mat4);
  });
  pineInstances.instanceMatrix.needsUpdate = true;
  pineInstances.castShadow = true;
  pineInstances.userData.measure = 'cliffs';
  scene.add(pineInstances);
  // The towns' own islands are hidden once the painted towns load, so those are left out.
  for (const [id, mesh] of islandMeshes)
    if (!id.startsWith('settings-') && !id.startsWith('content-')) registerSkyline(skyline, mesh);
  registerSkyline(skyline, coveRingMesh);
  registerSkyline(skyline, pineInstances);
  // The studio-built pine replaces the generated tree once it loads; the generated one is the fallback.
  let pinesGone = false;
  const pineModel: { geo: BufferGeometry | null } = { geo: null };
  const pineReady = loadPineGeometry()
    .then((geo) => {
      if (!geo) return;
      if (pinesGone) {
        geo.dispose();
        return;
      }
      pineModel.geo = geo;
      pineInstances.geometry = geo;
      onLandmarksReady?.();
    })
    .catch(() => {});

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
  const dockMat = trackMat(
    createStylizedMaterial({
      baseColor: 0x6b4f39,
      roughness: 0.9,
      boards: true,
      ...stylizedOpts,
    }),
  );
  const waterfrontMat = trackMat(
    createStylizedMaterial({
      ...stylizedOpts,
      baseColor: attribute('aPaint', 'vec3'),
      brushStrength: 0.56,
      roughness: 0.78,
      boards: true,
    }),
  );

  const uLighthouseLit = uniform(0.7);
  const uSignalLit = uniform(0.5);
  const uBoathouseLit = uniform(0.45);
  const uOfficeLit = uniform(0.45);

  const makeWindowMat = (
    uStrength: ReturnType<typeof uniform<'float'>>,
    glassDay: Node<'vec3'> = vec3(0.1, 0.15, 0.18),
  ) => {
    const m = trackMat(new MeshBasicNodeMaterial({ color: 0xf3a73c }));
    const dayFade = clamp(
      float(1).sub(clamp(uDay.sub(0.35).div(0.45), float(0), float(1))),
      float(0),
      float(1),
    );
    // Studio glow boxes are painted PAL.glow (g = 0.655) for a normal window; a dimmer paint scales the
    // emission down, which tames the one huge lit fan that bloomed to a white disc.
    const level = clamp(attribute('aPaint', 'vec3').y.div(0.655), float(0), float(1));
    const warmGlow = uLampColor.rgb
      .mul(vec3(1.0, 0.74, 0.34))
      .mul(uStrength)
      .mul(level)
      .mul(dayFade.mul(1.85));
    m.colorNode = mix(glassDay, warmGlow, dayFade);
    m.mrtNode = mrt({ emissive: warmGlow });
    return m;
  };

  const winMat = makeWindowMat(uLighthouseLit);
  const sigWinMat = makeWindowMat(uSignalLit);
  const bhWinMat = makeWindowMat(uBoathouseLit);
  // The painted shore's lamps and windows never go out; they brighten when the boathouse is lit.
  const uShoreLit = uniform(0.65);
  // Its day glass is near black: the yard's broad windows looked like pale cut-outs through the fog.
  // A faint, uneven sheen of sky keeps the dark panes from reading as holes.
  const sheen = sin(positionWorld.y.mul(17).add(positionWorld.x.add(positionWorld.z).mul(9)))
    .mul(0.5)
    .add(0.5)
    .mul(
      sin(positionWorld.x.mul(5.3).add(positionWorld.y.mul(2.9)))
        .mul(0.3)
        .add(0.7),
    );
  const shoreWinMat = makeWindowMat(
    uShoreLit,
    vec3(0.03, 0.038, 0.046).add(vec3(0.1, 0.128, 0.142).mul(sheen.mul(sheen))),
  );
  const offWinMat = makeWindowMat(uOfficeLit);
  // Kit-built places (POIs and outposts) say which panes burn, per vertex (`lightKitPlace`): dark
  // glass by day, and after dusk an uneven light behind glazing bars, or nothing where no one is home.
  const kitWinMat = (() => {
    const m = trackMat(new MeshBasicNodeMaterial({ color: 0xf3a73c }));
    const dayFade = float(1).sub(clamp(uDay.sub(0.35).div(0.45), float(0), float(1)));
    const u = attribute('aPane', 'vec2').x;
    const v = attribute('aPane', 'vec2').y;
    const lit = attribute('aLit', 'float');
    const bars = max(
      float(1).sub(step(float(0.09), abs(u))),
      float(1).sub(step(float(0.07), abs(v.sub(0.1)))),
    );
    // brightest low on one side, where the lamp stands
    const fall = mix(float(1), float(0.55), smoothstep(float(-0.4), float(1), v.add(u.mul(0.5))));
    const warm = uLampColor.rgb
      .mul(vec3(1.0, 0.58, 0.27))
      .mul(lit)
      .mul(fall)
      .mul(float(1).sub(bars.mul(0.7)))
      .mul(dayFade.mul(0.95));
    const glass = vec3(0.022, 0.03, 0.038).add(vec3(0.035, 0.048, 0.055).mul(sheen.mul(sheen)));
    m.colorNode = mix(glass, mix(glass.mul(0.4), warm, step(float(0.001), lit)), dayFade);
    m.mrtNode = mrt({ emissive: warm });
    return m;
  })();

  const postGeo = trackGeo(new CylinderGeometry(0.065, 0.075, 0.72, 6));
  const dockGeo = trackGeo(buildDockGeometry());

  // --- Town 1: Bellwatch (West Cove: Lighthouse + Signal Shed + Timber Dock) ---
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

  function addStreet(
    group: Group,
    west: boolean,
    windows: MeshBasicNodeMaterial,
    landing: MeshBasicNodeMaterial,
  ) {
    const street = buildWaterfront(west);
    const buildings = new Mesh(trackGeo(street.buildings), waterfrontMat);
    buildings.castShadow = true;
    buildings.receiveShadow = true;
    const meshes = [
      buildings,
      new Mesh(trackGeo(street.windows), windows),
      new Mesh(trackGeo(street.landing), landing),
    ];
    group.add(...meshes);
    return meshes;
  }
  const settingsStreet = addStreet(settingsGroup, true, winMat, sigWinMat);
  const lighthouseBeamPivot = new Group();
  lighthouseBeamPivot.position.set(...BEACON);
  settingsGroup.add(lighthouseBeamPivot);
  // Last Watch's lantern, placed once its model loads; the scene hangs a second beam on it.
  const watchBeamPivot = new Group();
  watchBeamPivot.visible = false;
  scene.add(watchBeamPivot);

  // --- Town 2: Millhaven (East Cove: Boathouse + Harbour Office + Timber Dock + Milestones) ---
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

  const contentStreet = addStreet(contentGroup, false, bhWinMat, offWinMat);
  const wheel = new Mesh(trackGeo(buildWaterwheel()), waterfrontMat);
  wheel.position.set(...WHEEL);
  contentGroup.add(wheel);

  // Two hearths and two impact plumes share a single transparent draw.
  // Absolute scene time keeps still mode and look-dev captures deterministic.
  const sources: [number, number, number][] = [
    [SETTINGS_TOWN.x + CHIMNEYS[0][0], CHIMNEYS[0][1], SETTINGS_TOWN.z + CHIMNEYS[0][2]],
    [CONTENT_TOWN.x + CHIMNEYS[1][0], CHIMNEYS[1][1], CONTENT_TOWN.z + CHIMNEYS[1][2]],
    [-6.7, 0.16, -51],
    [10.8, 0.16, -50],
    // Millhaven's second chimney, hidden under the water until the painted town loads.
    [CONTENT_TOWN.x, -9, CONTENT_TOWN.z],
  ];
  const puffMat = trackMat(new MeshBasicNodeMaterial({ transparent: true, depthWrite: false }));
  const softEdge = smoothstep(0.49, 0.04, length(uv().sub(0.5)));
  // Noise tears each billow into a ragged shape. The low banks thin out in the day and thicken
  // towards dusk, night and storm; chimney smoke, higher up, keeps one strength.
  const tear = texture(brushTex, positionWorld.xy.mul(vec2(0.21, 0.37)).add(positionWorld.z.mul(0.11))).x;
  const lowBank = float(1).sub(smoothstep(2.4, 3.6, positionWorld.y));
  const bankStrength = float(1.5).sub(uDay.mul(0.95)).add(uSwell.mul(0.35));
  puffMat.opacityNode = softEdge
    .mul(softEdge)
    .mul(0.3)
    .mul(smoothstep(0.3, 0.68, tear).mul(1.2).add(0.2))
    .mul(mix(float(1), bankStrength, lowBank))
    .mul(smoothstep(float(4.5), float(10.5), length(cameraPosition.sub(positionWorld))))
    .mul(seeThroughFade(uBoatPos));
  puffMat.colorNode = mix(
    uSkyHor.rgb.mul(vec3(0.58, 0.64, 0.68)),
    vec3(0.48, 0.54, 0.56),
    uDay.mul(0.4).add(0.2),
  );
  const count = 10;
  const banks = [
    [-16, -22],
    [-11, -19],
    [-4, -31],
    [14, -21],
  ];
  const puffs = new InstancedMesh(
    trackGeo(new PlaneGeometry(1, 1)),
    puffMat,
    count * (sources.length + banks.length),
  );
  puffs.frustumCulled = false;
  mats.push(puffs);
  scene.add(puffs);
  const updatePlumes = (seconds: number, wind: number, facing: Quaternion) => {
    for (let i = 0; i < sources.length; i++) {
      const [x, y, z] = sources[i];
      const spray = i === 2 || i === 3;
      for (let j = 0; j < count; j++) {
        const age = (seconds * (spray ? 0.56 : 0.24) + j / count + i * 0.37) % 1;
        const sway = Math.sin(j * 17 + seconds * 0.8);
        const size = Math.sin(age * Math.PI) * (spray ? 2.8 : 0.22 + age * 0.52);
        const drift = age * (0.65 + wind * 1.9);
        pos.set(
          x + drift + sway * (spray ? 1.2 : age * 0.16),
          y + (spray ? Math.sin(age * Math.PI) * (1 + sway * 0.6) : age * 1.55),
          z + age * (spray ? 1.25 : 0.25),
        );
        scl.set(size * (spray ? 1.4 : 1), size, 1);
        puffs.setMatrixAt(i * count + j, mat4.compose(pos, facing, scl));
      }
    }
    // Low ragged mist banks hug the water instead of rising as tall vertical smudges over islets.
    for (let i = 0; i < banks.length; i++) {
      const [x, z] = banks[i];
      for (let j = 0; j < count; j++) {
        const age = (seconds * (0.029 + wind * 0.018) + j / count + i * 0.27) % 1;
        const fade = Math.sin(age * Math.PI);
        const curl = Math.sin(j * 13 + seconds * 0.23);
        pos.set(x + (age - 0.5) * 12, 0.42 + 0.18 * curl, z + 2.2 * Math.cos(j * 7));
        scl.set((4.2 + 1.4 * Math.sin(j * 5)) * fade, (1.05 + 0.35 * curl) * fade, 1);
        puffs.setMatrixAt((sources.length + i) * count + j, mat4.compose(pos, facing, scl));
      }
    }
    puffs.instanceMatrix.needsUpdate = true;
  };
  // Cozy dock crate milestone group (unlocked purely when sentCount >= 1)
  const dockMilestone = new Group();
  dockMilestone.position.set(cDockOffX + 0.1, 0.3, cDockOffZ + 0.1);
  const crateMesh = new Mesh(trackGeo(new CylinderGeometry(0.15, 0.17, 0.22, 4)), dockMat);
  crateMesh.castShadow = true;
  const crateLantern = new Mesh(trackGeo(new OctahedronGeometry(0.09, 0)), offWinMat);
  crateLantern.position.set(-0.22, -0.02, 0);
  dockMilestone.add(crateMesh, crateLantern);
  dockMilestone.visible = sentCount >= 1;
  contentGroup.add(dockMilestone);

  // Cozy signal pennant & quay bollard milestone (unlocked at sentCount >= 3 or repliedCount >= 1)
  const dockPennant = new Group();
  dockPennant.position.set(cDockOffX - 0.38, 0.26, cDockOffZ - 0.38);
  const mast = new Mesh(trackGeo(new CylinderGeometry(0.028, 0.034, 0.84, 6)), dockMat);
  mast.position.y = 0.42;
  const pennantMat = trackMat(
    createStylizedMaterial({ baseColor: 0x9d6028, roughness: 0.78, ...stylizedOpts }),
  );
  const pennant = new Mesh(trackGeo(new ConeGeometry(0.12, 0.3, 3)), pennantMat);
  pennant.rotation.z = -Math.PI / 2;
  pennant.position.set(0.14, 0.74, 0);
  dockPennant.add(mast, pennant);
  dockPennant.visible = sentCount >= 3 || repliedCount >= 1;
  contentGroup.add(dockPennant);

  // --- The painted landmarks (docs/design/model-style.md) ---
  // Build concurrently with renderer startup. Reveal waits for this visual swap to settle:
  // the island collision field, docks and milestones keep their places.
  const late: { geos: BufferGeometry[]; mats: { dispose: () => void }[]; groups: Group[] } = {
    geos: [],
    mats: [],
    groups: [],
  };
  // All three sites use the same painted vertex format and shader.
  const townPaint = createStylizedMaterial({
    ...stylizedOpts,
    baseColor: attribute('aPaint', 'vec3'),
    brushStrength: 0.56,
    roughness: 0.78,
    useVertexAo: true,
    boards: true,
  });
  late.mats.push(townPaint);
  const shorePaint = createStylizedMaterial({
    ...stylizedOpts,
    baseColor: attribute('aPaint', 'vec3'),
    brushStrength: 0.56,
    roughness: 0.78,
    useVertexAo: true,
    boards: true,
  });
  const shoreNight = float(1).sub(smoothstep(float(0.35), float(0.9), uDay).mul(0.85));
  const shed = shedLight(millhavenLayout.pieces, CONTENT_TOWN);
  const shoreWarm = vec3(1.0, 0.56, 0.24)
    .mul(attribute('aSpill', 'float').mul(float(1).sub(shed.front)).add(shed.pool.mul(2.4)))
    .mul(shoreNight);
  // By day the back of an open shed still catches a little cool sky, and the boatyard's lamps barely
  // show on its wide wall.
  const shedSun = smoothstep(float(0.35), float(0.7), uDay);
  const yardSun = shed.yard.mul(shedSun);
  const shedDay = vec3(0.3, 0.38, 0.46)
    .mul(shed.room)
    .mul(shedSun)
    .mul(float(1).sub(yardSun.mul(0.35)));
  shorePaint.emissiveNode = (shorePaint.colorNode as Node<'vec3'>).mul(
    shoreWarm
      .mul(float(1).sub(yardSun.mul(0.75)))
      .add(shedDay)
      .add(vec3(0.1, 0.13, 0.17)),
  );
  late.mats.push(shorePaint);
  // Boulders, pines and beaches share the paint but must not be drawn as timber.
  const landPaint = createStylizedMaterial({
    ...stylizedOpts,
    baseColor: attribute('aPaint', 'vec3'),
    brushStrength: 0.56,
    roughness: 0.78,
    useVertexAo: true,
  });
  late.mats.push(landPaint);
  let gone = false;
  const assetPool = new SceneAssetPool();
  const locations = new SceneRegistry();
  const paintedTownsReady = import('./landmarks')
    .then(({ loadLandmarks }) => loadLandmarks(assetPool))
    .then((models) => {
      if (gone) {
        for (const g of [
          models.bellwatch.paint,
          models.bellwatch.glow,
          models.millhaven.paint,
          models.millhaven.glow,
          models.millhaven.wheel,
        ])
          g?.dispose();
        return;
      }
      const landmarkMat = townPaint;
      const add = (
        group: Group,
        paint: BufferGeometry,
        glow: BufferGeometry | null,
        glowMat: MeshBasicNodeMaterial,
        paintMat = landmarkMat,
      ) => {
        late.geos.push(paint);
        const body = new Mesh(paint, paintMat);
        body.castShadow = true;
        body.receiveShadow = true;
        group.add(body);
        solid(body);
        if (glow) {
          late.geos.push(glow);
          group.add(new Mesh(glow, glowMat));
        }
      };

      // Bellwatch stands on its own stilts; Millhaven's yard sits on piers and footings.
      for (const id of ['settings-main', 'settings-spur', 'content-main', 'content-spur']) {
        const m = islandMeshes.get(id);
        if (m) m.visible = false;
      }
      const town = rimPines.length;
      for (let i = town; i < town + 6; i++) pineInstances.setMatrixAt(i, mat4.makeScale(0, 0, 0));
      pineInstances.instanceMatrix.needsUpdate = true;
      for (const m of [...settingsStreet, ...contentStreet, sDock, sPosts, cDock, cPosts]) m.visible = false;
      // The milestones move from the old dock onto Millhaven's deck (0.445 above the water).
      dockMilestone.position.set(cDockOffX + 0.02, 0.55, cDockOffZ - 0.6);
      dockPennant.position.set(cDockOffX, 0.445, cDockOffZ - 0.1);

      add(settingsGroup, models.bellwatch.paint, models.bellwatch.glow, winMat);
      // The yard catches its own lamps as the villages do: baked per vertex, no lights, no draws.
      if (models.millhaven.glow) bakeSpill(models.millhaven.paint, models.millhaven.glow, 0.8);
      // The wheel turns, so it takes one even share of the hub lamp.
      const wheelVerts = models.millhaven.wheel.getAttribute('position').count;
      models.millhaven.wheel.setAttribute(
        'aSpill',
        new BufferAttribute(new Float32Array(wheelVerts).fill(0.18), 1),
      );
      add(contentGroup, models.millhaven.paint, models.millhaven.glow, shoreWinMat, shorePaint);

      // Tight, irregular contact-foam flecks centred on each vertical Bellwatch & Millhaven piling
      // (strict 0.16m merge radius at y in [-0.08, 0.08] with >= 4 verts so adjacent posts and
      // diagonal braces never create floating mid-water rings; 1 instanced draw).
      const pilingSpots: { x: number; z: number; n: number }[] = [];
      const addPilings = (geo: BufferGeometry, ox: number, oz: number) => {
        const pos = geo.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          const y = pos.getY(i);
          if (y < -0.08 || y > 0.08) continue;
          const x = pos.getX(i) + ox;
          const z = pos.getZ(i) + oz;
          let found = false;
          for (const p of pilingSpots) {
            if (Math.hypot(p.x - x, p.z - z) < 0.16) {
              p.x = (p.x * p.n + x) / (p.n + 1);
              p.z = (p.z * p.n + z) / (p.n + 1);
              p.n++;
              found = true;
              break;
            }
          }
          if (!found) pilingSpots.push({ x, z, n: 1 });
        }
      };
      addPilings(models.bellwatch.paint, SETTINGS_TOWN.x, SETTINGS_TOWN.z);
      addPilings(models.millhaven.paint, CONTENT_TOWN.x, CONTENT_TOWN.z);
      const exactPilings = pilingSpots.filter((p) => p.n >= 4);
      if (exactPilings.length > 0) {
        const collarGeo = new PlaneGeometry(1, 1);
        collarGeo.rotateX(-Math.PI / 2);
        const collarMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
        const centred = uv().sub(0.5);
        const brkA = texture(
          brushTex,
          uv()
            .mul(2.4)
            .add(vec2(positionWorld.x.mul(0.53), positionWorld.z.mul(0.41))),
        ).x;
        const brkB = texture(
          brushTex,
          uv()
            .mul(3.6)
            .add(vec2(positionWorld.z.mul(-0.67), positionWorld.x.mul(0.39))),
        ).x;
        // Warp the radial distance with noise so the collar is broken and irregular, never a donut.
        const dist = length(centred).add(brkA.sub(0.5).mul(0.24)).add(brkB.sub(0.5).mul(0.14));
        const collar = smoothstep(float(0.46), float(0.26), dist).mul(
          smoothstep(float(0.08), float(0.2), dist),
        );
        const flecks = smoothstep(float(0.36), float(0.72), brkA.mul(0.6).add(brkB.mul(0.4)));
        const pulse = sin(uTime.mul(1.3).add(positionWorld.x.mul(1.7)).add(positionWorld.z.mul(1.3)))
          .mul(0.14)
          .add(0.86);
        collarMat.colorNode = mix(vec3(0.34, 0.48, 0.58), vec3(0.82, 0.9, 0.94), uDay);
        collarMat.opacityNode = collar
          .mul(flecks)
          .mul(pulse)
          .mul(mix(float(0.22), float(0.38), uDay));
        const collars = new InstancedMesh(collarGeo, collarMat, exactPilings.length);
        exactPilings.forEach((p, idx) => {
          const r = 0.28 + hash2(idx, 17) * 0.12;
          collars.setMatrixAt(idx, mat4.makeScale(r, 1, r).setPosition(p.x, 0.03, p.z));
        });
        collars.renderOrder = 3;
        collars.userData.measure = 'towns';
        const collarGroup = new Group();
        collarGroup.add(collars);
        scene.add(collarGroup);
        late.geos.push(collarGeo);
        late.mats.push(collarMat);
        late.groups.push(collarGroup);
      }

      late.geos.push(models.millhaven.wheel);
      wheel.geometry = models.millhaven.wheel;
      wheel.material = shorePaint;
      wheel.position.set(
        models.millhaven.wheelAt[0],
        models.millhaven.wheelAt[1],
        models.millhaven.wheelAt[2],
      );

      const bw = new Map(models.bellwatch.anchors.map((a) => [a.key, a.at]));
      const beacon = bw.get('beacon');
      if (beacon) lighthouseBeamPivot.position.set(...beacon);
      const hearth = bw.get('chimney_0');
      if (hearth) sources[0] = [SETTINGS_TOWN.x + hearth[0], hearth[1], SETTINGS_TOWN.z + hearth[2]];
      // Both shed chimneys smoke, in layout order.
      const [netSmoke, yardSmoke] = models.millhaven.anchors.filter((a) => a.key === 'stack:stack_smoke');
      for (const [i, stack] of [
        [1, netSmoke],
        [4, yardSmoke],
      ] as const)
        if (stack) sources[i] = [CONTENT_TOWN.x + stack.at[0], stack.at[1], CONTENT_TOWN.z + stack.at[2]];

      onLandmarksReady?.();
      document.documentElement.dataset.landmarks = 'ready';
      document.documentElement.dataset.landmarksTris = String(
        models.bellwatch.triangles + models.millhaven.triangles,
      );
    })
    .catch((err: unknown) => {
      if (gone) return;
      document.documentElement.dataset.landmarks = 'failed';
      console.error(err);
    });
  const detailUpdates: ((x: number, y: number, z: number) => void)[] = [];
  function createSite(
    model: import('./landmarks').LandmarkKit,
    site: { x: number; height: number; z: number },
    location: DetailLocation,
  ): SceneComponent {
    const { far } = model;
    const sunken = location.appearance === 'coral';
    const lit = location.appearance === 'lit';
    let mat = townPaint;
    try {
      if (lit) {
        // Lamp and window light caught on the walls and roofs around them, plus a little cool fill, so
        // the dark houses keep their shapes on a small screen. Baked per vertex: no lights, no draws.
        bakeSpill(model.paint, model.glow);
        bakeSpill(far.paint, far.glow);
        mat = createStylizedMaterial({
          ...stylizedOpts,
          baseColor: attribute('aPaint', 'vec3'),
          brushStrength: 0.56,
          roughness: 0.8,
          useVertexAo: true,
          boards: true,
        });
        const night = float(1).sub(smoothstep(float(0.35), float(0.9), uDay).mul(0.85));
        const warm = vec3(1.0, 0.64, 0.26).mul(attribute('aSpill', 'float')).mul(night).mul(0.44);
        if (model.beacon) {
          // Big intentional wear shapes on Last Watch (weathered lighthouse base + rain run-off
          // stain + subtle broad chalk/wall wear — zero fine grain, zero wear.png).
          const bx = site.x + model.beacon[0];
          const bz = site.z + model.beacon[2];
          const baseY = site.height + (model.beacon[1] - 2.85);
          const relXZ = positionWorld.xz.sub(vec2(bx, bz));
          const towerDist = length(relXZ);
          const towerY = positionWorld.y.sub(baseY);
          const onTower = smoothstep(float(0.76), float(0.56), towerDist)
            .mul(smoothstep(float(-0.2), float(0.05), towerY))
            .mul(smoothstep(float(2.75), float(2.5), towerY));
          const wearShape = texture(
            brushTex,
            vec2(relXZ.x.mul(0.95).add(relXZ.y.mul(0.7)), towerY.mul(0.38)),
          ).x;
          // Big uneven damp slate-olive base skirt rising ~0.9–1.35 units up the lighthouse shaft
          const baseEdge = float(1.18)
            .add(wearShape.sub(0.5).mul(0.82))
            .add(sin(relXZ.x.mul(4.5)).mul(0.22));
          const towerBaseWear = onTower.mul(smoothstep(baseEdge.add(0.16), baseEdge.sub(0.1), towerY));
          // One bold vertical rain/salt stain on the left-facing upper shaft under the gallery rail
          const stainSide = smoothstep(float(0.12), float(-0.2), relXZ.x).mul(
            smoothstep(float(-0.12), float(0.28), relXZ.y),
          );
          const towerStreak = onTower
            .mul(stainSide)
            .mul(smoothstep(float(0.85), float(2.05), towerY))
            .mul(smoothstep(float(0.35), float(0.58), wearShape));
          // Subtle aged warm-ivory chalk tone + broad wall blotch on cottages & darker lower terrace slate
          const baseCol = mat.colorNode as Node<'vec3'>;
          const agedCol = mix(baseCol, baseCol.mul(vec3(0.86, 0.83, 0.76)), onTower.mul(0.65));
          const lowerRock = float(1)
            .sub(onTower)
            .mul(smoothstep(float(5.2), float(3.4), positionWorld.y));
          const cottageWear = float(1)
            .sub(onTower)
            .mul(smoothstep(float(0.52), float(0.74), texture(brushTex, positionWorld.xz.mul(0.24)).x))
            .mul(0.28);
          const wornSite = agedCol
            .mul(float(1).sub(cottageWear))
            .mul(mix(vec3(1, 1, 1), vec3(0.58, 0.62, 0.66), lowerRock.mul(0.55)));
          const wornTower = mix(wornSite, agedCol.mul(vec3(0.24, 0.27, 0.26)), towerBaseWear.mul(0.88));
          mat.colorNode = mix(wornTower, agedCol.mul(vec3(0.46, 0.44, 0.4)), towerStreak.mul(0.72));
        }
        mat.emissiveNode = (mat.colorNode as Node<'vec3'>).mul(warm.mul(4.4).add(vec3(0.025, 0.045, 0.075)));
      } else if (sunken) {
        const paint = attribute('aPaint', 'vec3');
        mat = createStylizedMaterial({
          ...stylizedOpts,
          baseColor: paint,
          brushStrength: 0.46,
          roughness: 0.84,
          useVertexAo: true,
        });
        // Tone down saturation boost on Sunken Sun so terracotta/limestone stays warm & natural
        // instead of neon orange/mustard/bubblegum pink (original-sunken-sun-full.webp).
        const sCol = mat.colorNode as Node<'vec3'>;
        const sLum = sCol.x.mul(0.299).add(sCol.y.mul(0.587)).add(sCol.z.mul(0.114));
        mat.colorNode = mix(sCol, vec3(sLum, sLum, sLum), float(0.22)).mul(vec3(0.92, 0.88, 0.84));
        // Warm reflected light on the limewash and coral, multiplied by the weathered color so grime
        // and salt crust stay readable while dark openings remain dark.
        mat.emissiveNode = paint
          .mul(mat.colorNode as Node<'vec3'>)
          .mul(vec3(0.21, 0.19, 0.17))
          .mul(mix(float(0.04), float(1), smoothstep(float(0.05), float(0.3), uDay)));
      }
      const view = createDetailLocationView(model, site, location, mat, sunken ? bhWinMat : winMat);
      const { group, body, updateDetail } = view;
      let registered = false;
      const detach = () => {
        group.removeFromParent();
        const index = detailUpdates.indexOf(updateDetail);
        if (index !== -1) detailUpdates.splice(index, 1);
        if (location.beacon) watchBeamPivot.visible = false;
      };
      return {
        attach: () => {
          // Today's collision/skyline field is static for a scene. Register once; live solid
          // locations are not streamed/disabled until those fields have removable ownership.
          if (!registered) {
            solid(body);
            registered = true;
          }
          detailUpdates.push(updateDetail);
          scene.add(group);
          // A redraw failure must not remove an already-registered static physical location.
          try {
            onLandmarksReady?.();
          } catch (error) {
            console.warn('Detail location redraw failed', error);
          }
          const beacon = location.beacon ? view.beacon() : undefined;
          if (beacon) {
            watchBeamPivot.position.copy(beacon);
            watchBeamPivot.visible = true;
          }
        },
        detach,
        dispose: () => {
          cleanupAll([
            detach,
            () => view.dispose(),
            () => {
              if (mat !== townPaint) mat.dispose();
            },
          ]);
        },
      };
    } catch (error) {
      cleanupAll([
        ...[model.paint, model.glow, model.far.paint, model.far.glow].map((g) => () => g.dispose()),
        () => {
          if (mat !== townPaint) mat.dispose();
        },
        () => {
          throw error;
        },
      ]);
      throw error;
    }
  }
  // The same authored kit/anchor/LOD path handles both current detail locations. Another data
  // definition can use the same path; the expanded map remains inactive.
  void Promise.all([import('../engine/detailLocations'), import('./landmarks')])
    .then(([{ DETAIL_LOCATIONS }, { loadDetailLocation }]) => {
      if (gone) return;
      for (const location of DETAIL_LOCATIONS) {
        const site = BAY_ISLANDS.find((i) => i.id === location.islandId);
        if (!site) continue;
        locations.register(location.id, async (signal) => {
          const model = await loadDetailLocation(location, assetPool, signal);
          if (signal.aborted) {
            cleanupAll([
              ...[model.paint, model.glow, model.far.paint, model.far.glow].map((g) => () => g.dispose()),
              () => signal.throwIfAborted(),
            ]);
          }
          return createSite(model, site, location);
        });
        void locations.enable(location.id).catch((err: unknown) => {
          if (!gone) console.warn(`${location.id} did not load`, err);
        });
      }
    })
    .catch((err: unknown) => {
      if (!gone) console.warn('Detail locations did not load', err);
    });
  const marshReady = loadMarshKit(drapes, ledges.matrices, cliffMat, {
    uDay,
    uSunDir,
    uSkyHor,
    uTime,
    brushTex,
  })
    .then(({ meshes, material }) => {
      if (gone) {
        for (const mesh of meshes) {
          mesh.dispose();
          mesh.geometry.dispose();
        }
        material.dispose();
        return;
      }
      late.mats.push(material);
      for (const mesh of meshes) {
        const group = new Group();
        group.add(mesh);
        registerSkyline(skyline, mesh);
        group.userData.measure = 'cliffs';
        scene.add(group);
        late.groups.push(group);
        late.geos.push(mesh.geometry);
      }
      onLandmarksReady?.();
    })
    .catch((err: unknown) => {
      if (!gone) console.warn('marsh kit did not load', err);
    });
  // Landscape kit: boulders, sea stacks, cliffs, beaches, pines, tufts, drift logs and shingle around the islands.
  const lodUpdaters: Array<(cam: { x: number; y: number; z: number }) => void> = [];
  let lastCam: { x: number; y: number; z: number } | null = null;
  const updateLod = (cam: { x: number; y: number; z: number }) => {
    lastCam = { x: cam.x, y: cam.y, z: cam.z };
    for (const fn of lodUpdaters) fn(lastCam);
  };
  const landscapeReady = Promise.all([import('./landscapeGlb'), import('./kitMeshes')])
    .then(async ([{ loadLandscape }, { buildKitGroup }]) => {
      const plan = await loadLandscape(assetPool);
      if (gone) return;
      const {
        group,
        geos,
        updateLod: updateLandscapeLod,
      } = buildKitGroup(plan, {
        paint: landPaint,
        glow: null,
      });
      solid(group);
      lodUpdaters.push(updateLandscapeLod);
      if (lastCam) updateLandscapeLod(lastCam);
      group.userData.measure = 'cliffs';
      scene.add(group);
      late.groups.push(group);
      late.geos.push(...geos);
      document.documentElement.dataset.landscapeTris = String(plan.triangles);
      onLandmarksReady?.();
    })
    .catch((err: unknown) => {
      if (!gone) console.warn('Landscape kit did not load', err);
    });
  // Kit-built places share one paint: the town's, plus the light of their own windows and lamps.
  const placePaint = createStylizedMaterial({
    ...stylizedOpts,
    baseColor: attribute('aPaint', 'vec3'),
    brushStrength: 0.56,
    roughness: 0.78,
    useVertexAo: true,
    boards: true,
    stone: attribute('aStone', 'float'),
  });
  const placeNight = float(1).sub(smoothstep(float(0.35), float(0.9), uDay).mul(0.85));
  const room = attribute('aRoom', 'float');
  // The lamp in the open hall: one pool per pixel (boards only have corner vertices), brightest on
  // what faces it. Far below the world until the hall loads.
  const uPool = uniform(new Vector3(0, -99, 0));
  const toLamp = uPool.sub(positionWorld);
  const reach = clamp(float(1).sub(length(toLamp).div(1.25)), float(0), float(1));
  const pool = reach
    .mul(reach)
    .mul(clamp(normalWorld.dot(toLamp.normalize()), float(0), float(1)).mul(0.6).add(0.4))
    .mul(room)
    .mul(placeNight);
  placePaint.emissiveNode = (placePaint.colorNode as Node<'vec3'>).mul(
    vec3(1.0, 0.56, 0.24)
      .mul(attribute('aSpill', 'float'))
      .mul(float(1).sub(room))
      .mul(placeNight)
      .mul(1.5)
      .add(vec3(1.0, 0.55, 0.22).mul(pool).mul(9))
      .add(vec3(0.16, 0.2, 0.25).mul(room)),
  );
  late.mats.push(placePaint);
  // Points of interest placed from kit pieces alone (outposts-layout.json).
  void Promise.all([import('./outpostGlb'), import('./kitMeshes')])
    .then(async ([{ loadOutposts }, { buildKitGroup, lightKitPlace }]) => {
      const plan = await loadOutposts(assetPool);
      if (gone) return;
      const { group, geos } = buildKitGroup(plan, { paint: placePaint, glow: kitWinMat });
      lightKitPlace(group, { panes: 0.65, level: 1 }, bakeSpill);
      solid(group);
      group.userData.measure = 'far';
      scene.add(group);
      late.groups.push(group);
      late.geos.push(...geos);
      onLandmarksReady?.();
    })
    .catch((err: unknown) => {
      if (!gone) console.warn('Outposts did not load', err);
    });
  // Additional points of interest built from kit pieces (saltworks-cannery, galewatch-wreck, cindercliff-hamlet).
  void Promise.all([import('./poiGlb'), import('./kitMeshes')])
    .then(async ([{ loadPois, poiRoom }, { buildKitGroup, lightKitPlace }]) => {
      const built = await loadPois(assetPool);
      if (gone) return;
      let totalTris = 0;
      for (const { landmark, plan } of built) {
        const { group, geos } = buildKitGroup(plan, { paint: placePaint, glow: kitWinMat });
        const hall = poiRoom(landmark.id);
        if (hall) uPool.value.set(hall.lamp.x, hall.lamp.y, hall.lamp.z);
        lightKitPlace(group, landmark.light, bakeSpill, hall);
        solid(group);
        group.name = `poi:${landmark.id}`;
        group.userData.measure = 'far';
        scene.add(group);
        late.groups.push(group);
        late.geos.push(...geos);
        totalTris += plan.triangles;
      }
      document.documentElement.dataset.pois = 'ready';
      document.documentElement.dataset.poisTris = String(totalTris);
      onLandmarksReady?.();
    })
    .catch((err: unknown) => {
      if (gone) return;
      document.documentElement.dataset.pois = 'failed';
      console.warn('POIs did not load', err);
    });
  const disposeLandmarks = () => {
    if (gone) return;
    gone = true;
    pinesGone = true;
    cleanupAll([
      () => locations.dispose(),
      () => assetPool.dispose(),
      ...late.groups.flatMap((g) => [
        ...g.children
          .filter((child): child is InstancedMesh => child instanceof InstancedMesh)
          .map((child) => () => child.dispose()),
        () => g.removeFromParent(),
      ]),
      () => pineModel.geo?.dispose(),
      ...late.geos.map((g) => () => g.dispose()),
      ...late.mats.map((m) => () => m.dispose()),
    ]);
  };

  return {
    wheel,
    disposeLandmarks,
    initialArtReady: Promise.all([pineReady, paintedTownsReady, marshReady, landscapeReady]).then(
      () => undefined,
    ),
    updatePlumes,
    updateLod,
    updateLandmarks: (x, y, z) => {
      for (const update of detailUpdates) update(x, y, z);
    },
    settingsGroup,
    contentGroup,
    collision,
    skyline,
    dockMilestone,
    dockPennant,
    dockFittings: { crate: crateMesh, lantern: crateLantern, mast, pennant },
    dockPaint: townPaint,
    lighthouseBeamPivot,
    watchBeamPivot,
    winMat,
    windowMats: [winMat, sigWinMat, bhWinMat, shoreWinMat, offWinMat, kitWinMat],
    setBuildingGlow: (o) => {
      uLighthouseLit.value = o.lighthouse;
      uSignalLit.value = o.signal;
      uBoathouseLit.value = o.boathouse;
      uShoreLit.value = o.boathouse > 1 ? 0.9 : 0.65;
      uOfficeLit.value = o.office;
      dockMilestone.visible = o.sentCount >= 1;
      dockPennant.visible = o.sentCount >= 3 || o.repliedCount >= 1;
    },
    geos,
    mats,
  };
}
