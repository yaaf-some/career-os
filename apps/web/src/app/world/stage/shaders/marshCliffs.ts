import manifest from '@career-os/assets/manifest.json';
import {
  abs,
  attribute,
  clamp,
  float,
  floor,
  fract,
  length,
  mix,
  positionGeometry,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import {
  type BufferGeometry,
  DoubleSide,
  Float32BufferAttribute,
  InstancedMesh,
  Matrix4,
  type Mesh,
  MeshBasicMaterial,
  MeshBasicNodeMaterial,
  type MeshStandardNodeMaterial,
  type Node,
  Object3D,
  PlaneGeometry,
  Mesh as Probe,
  Raycaster,
  type Texture,
  Vector3,
} from 'three/webgpu';
import { COVE_WALL_RADIUS } from '../engine/sdf';
import { createStylizedMaterial } from './stylizedMaterial';

/** Bell Marsh (concept board C): long moss drapes and overhanging ledges on the cliffs round the marsh. */
export const MARSH_KIT_URL = `/models/${manifest.assets.marshkit.export.file.split('/').pop()}`;

/** A rock edge facing the water: where it is, how wide, and a point lower down the same face. */
export type Lip = {
  x: number;
  y: number;
  z: number;
  footX: number;
  footY: number;
  footZ: number;
  width: number;
};

export type Drape = { top: Vector3; matrix: Matrix4; variant: 0 | 1 };

const hash = (n: number) => {
  const s = Math.sin(n * 91.7 + 47.3) * 24634.6345;
  return s - Math.floor(s);
};

/** Bearing from the bay centre to the stretch of western wall the marsh view looks at. */
const WALL_BEARING = 3.3;
const WALL_SPREAD = 0.95;

/** Western cascades: [bearing from the bay centre, half width, height they start at]. */
export const FALLS: readonly (readonly [number, number, number])[] = [
  [3.42, 2.4, 21],
  [3.12, 1.35, 15],
  [3.82, 2, 19],
];

/** Height between the rock steps a fall breaks over. */
const STEP = 5.2;

/**
 * The western cascades, painted on the cliff: broken white strands over a thinner blue sheet, thrown
 * sideways and into foam at each ledge step, boiling where they meet the water.
 */
export function westFalls(uTime: Node<'float'>, brushTex: Texture) {
  const x = positionWorld.x;
  const y = positionWorld.y;
  const z = positionWorld.z;
  let cover: Node<'float'> = float(0);
  let white: Node<'float'> = float(0);
  for (const [bearing, halfWidth, top] of FALLS) {
    const ragged = texture(brushTex, vec2(x.add(z).mul(0.11), y.mul(0.09))).x.sub(0.5);
    // Each step down the wall knocks the water to one side.
    const step = floor(y.add(bearing).div(STEP));
    const fall = fract(y.add(bearing).div(STEP));
    const knock = sin(step.mul(2.4).add(bearing * 7)).mul(halfWidth * 0.55);
    const across = x
      .mul(Math.sin(bearing))
      .sub(z.mul(Math.cos(bearing)))
      .add(knock)
      .add(ragged.mul(1.2));
    const facing = smoothstep(36, 41, x.mul(Math.cos(bearing)).add(z.mul(Math.sin(bearing))));
    const crown = smoothstep(top, top - 2.5, y.add(ragged.mul(5)));
    // Water leaves a lip narrow and white, then fans out as it drops to the next one.
    const width = mix(float(1.05), float(0.55), fall).mul(halfWidth);
    const body = smoothstep(width, width.mul(0.65), abs(across));
    // Separate threads with dark rock between, each broken into falling slugs of water.
    const threads = sin(across.mul(5.6).add(sin(y.mul(0.8)).mul(0.7)))
      .mul(0.6)
      .add(sin(across.mul(11.3).add(1.7)).mul(0.4));
    const thread = smoothstep(-0.15, 0.55, threads);
    const slugs = smoothstep(
      -0.5,
      0.6,
      sin(
        y
          .mul(1.6)
          .add(uTime.mul(4.6))
          .add(sin(across.mul(8)).mul(3)),
      ),
    );
    const lip = smoothstep(0.72, 0.98, fall.add(ragged.mul(0.5)));
    const sheet = body.mul(crown).mul(facing);
    const splash = smoothstep(width.mul(1.7), 0, abs(across)).mul(lip).mul(crown).mul(facing);
    const boil = smoothstep(halfWidth * 2.6, 0, abs(across.add(ragged.mul(3))))
      .mul(smoothstep(2.8, 0.1, y.add(ragged.mul(4))))
      .mul(facing);
    cover = cover
      .add(sheet.mul(thread.mul(0.72).add(0.16)))
      .add(splash.mul(0.8))
      .add(boil);
    white = white
      .add(sheet.mul(thread).mul(slugs.mul(0.65).add(0.4)))
      .add(splash)
      .add(boil);
  }
  return {
    cover: clamp(cover.mul(smoothstep(0, 0.6, y)), 0, 1),
    colour: mix(vec3(0.3, 0.45, 0.52), vec3(0.9, 0.97, 0.98), clamp(white, 0, 1)),
  };
}

/** Soft spray standing where each fall meets the water: a few cards facing the bay, one draw. */
export function fallMist(
  uTime: Node<'float'>,
  uDay: Node<'float'>,
  brushTex: Texture,
): { mesh: InstancedMesh; material: MeshBasicNodeMaterial } {
  const geometry = new PlaneGeometry(1, 1).translate(0, 0.3, 0);
  const material = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: DoubleSide });
  const centred = uv().sub(vec2(0.5, 0.48)).mul(vec2(1, 1.25));
  const curl = texture(
    brushTex,
    uv()
      .mul(0.6)
      .add(vec2(positionWorld.x.mul(0.07), uTime.mul(-0.05))),
  ).x;
  material.colorNode = mix(vec3(0.12, 0.2, 0.25), vec3(0.62, 0.72, 0.75), uDay);
  // Fade before the water intersects the card (otherwise a diagonal hard cut is visible
  // during camera turns). The opaque rock shader already supplies contact spray.
  const waterFade = smoothstep(0.18, 0.78, positionWorld.y);
  material.opacityNode = smoothstep(0.48, 0.08, length(centred))
    .mul(curl.mul(1.5).sub(0.2).max(0))
    .mul(waterFade)
    .mul(0.32);
  const puffs = FALLS.flatMap(([bearing, halfWidth], i) =>
    [-0.8, 0.1, 0.9].map((side, k) => ({
      bearing,
      side: side * halfWidth,
      // nearer puffs sit lower and wider, so the foot of the fall has depth
      radius: COVE_WALL_RADIUS - 0.55 - hash(i * 3 + k) * 0.65,
      width: halfWidth * (1.15 + hash(i + k * 5) * 0.45),
    })),
  );
  const mesh = new InstancedMesh(geometry, material, puffs.length);
  const dummy = new Object3D();
  puffs.forEach(({ bearing, side, radius, width }, i) => {
    dummy.position.set(
      Math.cos(bearing) * radius + Math.sin(bearing) * side,
      0.4,
      Math.sin(bearing) * radius - Math.cos(bearing) * side,
    );
    dummy.lookAt(0, 0.4, 0);
    dummy.scale.set(width, width * 0.58, 1);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  });
  mesh.renderOrder = 4;
  return { mesh, material };
}

/** True where a drape would hang across one of the falls. */
const inFall = (x: number, z: number) =>
  FALLS.some(([bearing, width]) => {
    const across = x * Math.sin(bearing) - z * Math.cos(bearing);
    return x * Math.cos(bearing) + z * Math.sin(bearing) > 0 && Math.abs(across) < width + 1;
  });

const offBearing = (x: number, z: number) => {
  const d = Math.atan2(z, x) - WALL_BEARING;
  return Math.abs(Math.atan2(Math.sin(d), Math.cos(d)));
};

/** A drape's transform: hangs from `top` along `down`, its face turned towards `front`. */
function hang(top: Vector3, down: Vector3, front: Vector3, width: number, length: number): Matrix4 {
  const y = down.clone().normalize().negate();
  const z = front.clone().addScaledVector(y, -front.dot(y)).normalize();
  const x = new Vector3().crossVectors(y, z);
  return new Matrix4()
    .makeBasis(x, y, z)
    .scale(new Vector3(width, length, width))
    .setPosition(top);
}

/** Drapes on the cliff's own ledges: the western wall only, tucked into solid rock so none hang in sky. */
export function lipDrapes(lips: readonly Lip[], wall?: BufferGeometry, limit = 46): Drape[] {
  const probeMat = wall ? new MeshBasicMaterial({ side: DoubleSide }) : null;
  const probe = wall && probeMat ? new Probe(wall, probeMat) : null;
  const ray = probe ? new Raycaster() : null;
  const out: Drape[] = [];
  const order = lips
    .filter((l) => l.y > 3.2 && offBearing(l.x, l.z) < WALL_SPREAD && !inFall(l.x, l.z))
    .map((lip, i) => ({ lip, key: hash(i) }))
    .sort((a, b) => a.key - b.key);
  for (const { lip, key } of order) {
    if (out.length >= limit) break;
    const inward = new Vector3(-lip.x, 0, -lip.z).normalize();
    const back = inward.clone().negate();
    const top = new Vector3(lip.x, lip.y - 0.16, lip.z).addScaledVector(inward, -0.08);
    if (out.some((d) => d.top.distanceTo(top) < 2.4 + hash(out.length + 71) * 4)) continue;
    // Verify solid cliff sits immediately behind the anchor point (never hang moss off empty sky).
    if (probe && ray) {
      let supported = true;
      for (const dy of [0, -0.45]) {
        ray.set(new Vector3(lip.x, lip.y - 0.16 + dy, lip.z).addScaledVector(inward, 0.35), back);
        const hit = ray.intersectObject(probe)[0];
        if (!hit || hit.distance > 1.2) {
          supported = false;
          break;
        }
      }
      if (!supported) continue;
    }
    // Follow a face that slopes out below the lip; hang free where it is undercut.
    const out0 = Math.hypot(lip.x, lip.z) - Math.hypot(lip.footX, lip.footZ);
    const drop = Math.max(0.6, lip.y - lip.footY);
    const down = inward
      .clone()
      .multiplyScalar(Math.max(0, out0) / drop)
      .setY(-1);
    // Skip wispy thin tufts high on distant ridges so only bold, readable clumps remain.
    const length = Math.min(lip.y - 0.8, 2.2 + hash(out.length + 40) ** 2 * 6.4);
    if (lip.y > 16.5 && length < 3.6) continue;
    const width = Math.min(3.8, Math.max(2.1, lip.width * (0.9 + key)));
    out.push({ top, matrix: hang(top, down, inward, width, length), variant: out.length % 2 ? 1 : 0 });
  }
  probeMat?.dispose();
  return out;
}

/** [bearing, height, width, depth, jut] of each overhanging ledge. The two big ones carry the skyline. */
const LEDGES: readonly (readonly [number, number, number, number, number])[] = [
  [2.99, 17, 5.1, 6.5, 8.2],
  [3.7, 13.5, 4.1, 4.8, 5.4],
  [2.62, 11, 3.2, 3, 3.8],
  [3.3, 9, 2.4, 2.2, 2.4],
  [3.52, 19, 2.6, 2.4, 2.6],
  [2.86, 6, 1.9, 1.8, 2],
  [3.95, 7.5, 2.3, 2, 2.4],
  [3.16, 13.5, 1.8, 1.7, 1.9],
];

/** Front profile of `marshkit.py`'s `ledge` mesh (`across` in -1..1 -> glTF +Z jut factor). */
const LEDGE_FRONT: readonly (readonly [number, number])[] = [
  [-1.0, 0.25],
  [-0.68, 0.74],
  [-0.2, 1.0],
  [0.3, 0.86],
  [0.74, 0.96],
  [1.0, 0.3],
];

function ledgeFrontAt(across: number): number {
  const a = Math.max(-1, Math.min(1, across));
  for (let i = 1; i < LEDGE_FRONT.length; i++) {
    const [x0, z0] = LEDGE_FRONT[i - 1];
    const [x1, z1] = LEDGE_FRONT[i];
    if (a <= x1) {
      const t = (a - x0) / (x1 - x0);
      return z0 + (z1 - z0) * t;
    }
  }
  return 0.3;
}

export type Ledges = { matrices: Matrix4[]; drapes: Drape[]; pines: [number, number, number, number][] };

/**
 * Roots each ledge solidly into the cliff wall across its full back footprint (width and height),
 * skipping any position without solid rock behind it, and anchors drapes/pines to its real rim.
 */
export function marshLedges(wall: BufferGeometry): Ledges {
  const probeMat = new MeshBasicMaterial({ side: DoubleSide });
  const probe = new Probe(wall, probeMat);
  const ray = new Raycaster();
  const result: Ledges = { matrices: [], drapes: [], pines: [] };
  LEDGES.forEach(([bearing, height, sx, sy, sz], i) => {
    const dir = new Vector3(Math.cos(bearing), 0, Math.sin(bearing));
    const front = dir.clone().negate();
    const side = new Vector3().crossVectors(new Vector3(0, 1, 0), front);
    // Probe both flanks and center at top, mid, and root so no corner hangs out in open air.
    let minDist = Infinity;
    let maxDist = 0;
    let misses = 0;
    for (const across of [-0.65, 0, 0.65]) {
      const lat = side.clone().multiplyScalar(across * sx);
      for (const yOff of [0.1, -0.45, -0.85]) {
        ray.set(new Vector3(lat.x, height + sy * yOff, lat.z), dir);
        const hit = ray.intersectObject(probe)[0];
        if (!hit) {
          misses++;
          continue;
        }
        minDist = Math.min(minDist, hit.distance);
        maxDist = Math.max(maxDist, hit.distance);
      }
    }
    // Hero shelves (wide/deep silhouettes) carry a thick angled basalt wedge root so they can span
    // natural cliff contours without gaps; smaller accent shelves must sit flush across all 9 rays.
    const isHero = sx >= 3.0 || sz >= 3.5;
    if (!Number.isFinite(minDist)) return;
    if (isHero) {
      if (misses > 2 || maxDist - minDist > 12) return;
    } else if (misses > 0 || maxDist - minDist > 2.5) {
      return;
    }
    // The ledge back face sits at local -Z = -0.25 * sz (along +dir). Stretch depth only if needed
    // so the back wall is always buried solidly behind the deepest hit across the rock face.
    const buryDepth = maxDist + (isHero ? 1.8 : 1.2);
    const minTipDist = minDist - sz * (isHero ? 0.62 : 0.45);
    const rootSz = Math.max(sz, (buryDepth - minTipDist) / 1.25);
    const originDist = buryDepth - 0.25 * rootSz;
    const origin = dir.clone().multiplyScalar(originDist).setY(height);
    result.matrices.push(
      new Matrix4()
        .makeBasis(side, new Vector3(0, 1, 0), front)
        .scale(new Vector3(sx, sy, rootSz))
        .setPosition(origin),
    );
    // Hang separate hanks tucked directly under the ledge's actual curved front rim.
    const hanks = Math.max(2, Math.round(sx * 0.8));
    for (let k = 0; k < hanks; k++) {
      const seed = i * 7 + k + 7;
      const across = ((k + 0.2 + hash(seed + 2) * 0.6) / hanks) * 2 - 1;
      const rim = Math.max(0.15, ledgeFrontAt(across) - 0.14);
      const top = origin
        .clone()
        .addScaledVector(side, across * sx * 0.82)
        .addScaledVector(front, rootSz * rim)
        .setY(height - sy * 0.24);
      if (inFall(top.x, top.z)) continue;
      const length = Math.min(top.y - 1, 1 + sy * (0.25 + hash(seed) ** 2 * 0.95));
      result.drapes.push({
        top,
        matrix: hang(top, new Vector3(0, -1, 0), front, 1.1 + hash(seed + 5) * 1.3, length),
        variant: seed % 2 ? 1 : 0,
      });
    }
    for (const k of [-0.7, -0.35, 0.15, 0.62]) {
      const spot = origin
        .clone()
        .addScaledVector(side, k * sx)
        .addScaledVector(front, rootSz * Math.min(0.42, ledgeFrontAt(k) * 0.55));
      result.pines.push([spot.x, height - 0.18, spot.z, sx * 0.14 + 0.5 + hash(i + k) * 0.9]);
    }
  });
  probeMat.dispose();
  return result;
}

/** A ring of short drapes round the crown of the marsh's own rock. */
export function moundDrapes(
  mound: BufferGeometry,
  centre: { x: number; z: number },
  height: number,
): Drape[] {
  const probeMat = new MeshBasicMaterial({ side: DoubleSide });
  const probe = new Probe(mound, probeMat);
  const ray = new Raycaster();
  const out: Drape[] = [];
  const count = 8;
  for (let i = 0; i < count; i++) {
    const a = ((i + hash(i) * 0.5) / count) * Math.PI * 2;
    const away = new Vector3(Math.cos(a), 0, Math.sin(a));
    const at = (y: number) => {
      ray.set(new Vector3(centre.x, y, centre.z).addScaledVector(away, 12), away.clone().negate());
      return ray.intersectObject(probe)[0]?.point;
    };
    const y = height - 0.4 - hash(i + 3) * 1.5;
    const lip = at(y);
    const foot = at(y - 1.4);
    if (!lip || !foot) continue;
    const top = lip.clone().addScaledVector(away, -0.06);
    const down = foot.clone().sub(lip).setY(-1.4);
    out.push({
      top,
      matrix: hang(top, down, away, 0.8 + hash(i + 9) * 0.7, 0.9 + hash(i + 11) * 1.9),
      variant: i % 2 ? 1 : 0,
    });
  }
  probeMat.dispose();
  return out;
}

type Uniforms = {
  uDay: Node<'float'>;
  uSunDir: Node<'vec3'>;
  uSkyHor: Node<'color'>;
  uTime: Node<'float'>;
  brushTex: Texture;
};

/**
 * Extends `marshkit.py`'s ledge underside into a thick angled basalt wedge/corbel buried deep into
 * the cliff wall (local -Z), so large hero overhangs read as solidly carried from every angle with
 * zero gap or sky behind them. Same draw call and cliff material (aAo in R, aMoss = 0 in G).
 */
function appendCorbelWedge(base: BufferGeometry): BufferGeometry {
  type V = [number, number, number];
  const posList: number[] = Array.from(base.getAttribute('position').array as Float32Array);
  const colList: number[] = Array.from(base.getAttribute('color').array as Float32Array);
  const pushTri = (a: V, b: V, c: V, aoVal: number) => {
    posList.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    colList.push(aoVal, 0, 0, aoVal, 0, 0, aoVal, 0, 0);
  };
  const pushQuad = (a: V, b: V, c: V, d: V, aoVal: number) => {
    pushTri(a, b, c, aoVal);
    pushTri(a, c, d, aoVal);
  };

  // Three uneven cross-sections tucked under the ledge root and tapering down & back into the
  // cliff wall (local -Z), with per-vertex height steps so no flat horizontal shelf line appears.
  const rings: { front: readonly V[]; backZ: number; ao: number }[] = [
    {
      front: [
        [-0.84, -0.34, 0.22],
        [-0.54, -0.18, 0.62],
        [-0.12, -0.3, 0.72],
        [0.28, -0.16, 0.66],
        [0.64, -0.28, 0.68],
        [0.84, -0.36, 0.24],
      ],
      backZ: -0.55,
      ao: 0.72,
    },
    {
      front: [
        [-0.76, -1.35, 0.08],
        [-0.48, -1.52, 0.42],
        [-0.08, -1.28, 0.54],
        [0.26, -1.48, 0.44],
        [0.54, -1.32, 0.46],
        [0.76, -1.44, 0.1],
      ],
      backZ: -0.7,
      ao: 0.64,
    },
    {
      front: [
        [-0.62, -2.28, -0.18],
        [-0.4, -2.42, 0.02],
        [-0.08, -2.22, 0.08],
        [0.2, -2.38, 0.04],
        [0.44, -2.26, 0.02],
        [0.62, -2.36, -0.18],
      ],
      backZ: -0.82,
      ao: 0.56,
    },
  ];
  for (let r = 0; r < rings.length - 1; r++) {
    const hi = rings[r];
    const lo = rings[r + 1];
    for (let i = 0; i < hi.front.length - 1; i++) {
      pushQuad(hi.front[i], lo.front[i], lo.front[i + 1], hi.front[i + 1], (hi.ao + lo.ao) * 0.5);
    }
    // Side flanks closing the wedge straight back into the cliff wall (-Z).
    for (const idx of [0, hi.front.length - 1]) {
      const a = hi.front[idx];
      const b: V = [a[0], a[1], hi.backZ];
      const d = lo.front[idx];
      const c: V = [d[0], d[1], lo.backZ];
      if (idx === 0) pushQuad(b, c, d, a, hi.ao * 0.92);
      else pushQuad(a, d, c, b, hi.ao * 0.92);
    }
  }
  // Cap the top back bridge into the wall so steep upward views see no gap behind the overhang.
  const top = rings[0];
  for (let i = 0; i < top.front.length - 1; i++) {
    pushQuad(
      [top.front[i][0], 0.12, top.backZ],
      top.front[i],
      top.front[i + 1],
      [top.front[i + 1][0], 0.12, top.backZ],
      0.74,
    );
  }

  base.setAttribute('position', new Float32BufferAttribute(posList, 3));
  base.setAttribute('color', new Float32BufferAttribute(colList, 3));
  base.computeVertexNormals();
  return base;
}

/**
 * Loads the kit and instances it: two drape shapes and the ledge, three draws. Ledges wear the cliff's
 * own material so they read as the same rock.
 */
export async function loadMarshKit(
  drapes: readonly Drape[],
  ledges: readonly Matrix4[],
  cliffMat: MeshStandardNodeMaterial,
  u: Uniforms,
): Promise<{ meshes: InstancedMesh[]; material: MeshStandardNodeMaterial }> {
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ]);
  const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(MARSH_KIT_URL);
  const part = (name: string) => {
    const node = gltf.scene.getObjectByName(name) as Mesh | undefined;
    if (!node?.isMesh) throw new Error(`marsh kit is missing ${name}`);
    // The exporter quantizes positions under a node transform: bake it in before instancing.
    node.updateWorldMatrix(true, false);
    const source = node.geometry as BufferGeometry;
    const geo = source.clone();
    const pos = source.getAttribute('position');
    const flat = new Float32Array(pos.count * 3);
    const v = new Vector3();
    for (let i = 0; i < pos.count; i++)
      v.fromBufferAttribute(pos, i)
        .applyMatrix4(node.matrixWorld)
        .toArray(flat, i * 3);
    geo.setAttribute('position', new Float32BufferAttribute(flat, 3));
    const soup = geo.index ? geo.toNonIndexed() : geo;
    soup.computeVertexNormals();
    return soup;
  };

  const material = createStylizedMaterial({
    baseColor: attribute('color', 'vec3'),
    roughness: 0.94,
    metalness: 0,
    brushTex: u.brushTex,
    brushScale: 0.5,
    brushStrength: 0.2,
    uSunDir: u.uSunDir as never,
    uSkyHor: u.uSkyHor as never,
    uDay: u.uDay as never,
    rimStrength: 0.2,
    marshMoss: false,
    side: DoubleSide,
  });
  // The hems stir in the wind; the lip stays put. After dark the moss keeps a little of its own colour.
  const hem = positionGeometry.y.negate().max(0);
  const gust = sin(u.uTime.mul(0.9).add(positionLocal.x.mul(0.7)).add(positionLocal.z.mul(0.5)));
  material.positionNode = positionLocal.add(vec3(0, 0, gust.mul(hem).mul(0.12)));
  material.emissiveNode = attribute('color', 'vec3')
    .mul(vec3(0.55, 0.8, 0.75))
    .mul(float(1).sub(u.uDay).mul(0.22));

  const instanced = (geo: BufferGeometry, mat: MeshStandardNodeMaterial, matrices: readonly Matrix4[]) => {
    const mesh = new InstancedMesh(geo, mat, matrices.length);
    matrices.forEach((m, i) => {
      mesh.setMatrixAt(i, m);
    });
    return mesh;
  };

  const ledgeGeo = appendCorbelWedge(part('ledge'));
  const paint = ledgeGeo.getAttribute('color');
  const ao = new Float32Array(paint.count);
  const moss = new Float32Array(paint.count);
  for (let i = 0; i < paint.count; i++) {
    ao[i] = paint.getX(i);
    moss[i] = paint.getY(i);
  }
  ledgeGeo.setAttribute('aAo', new Float32BufferAttribute(ao, 1));
  ledgeGeo.setAttribute('aMoss', new Float32BufferAttribute(moss, 1));

  // Faceted normals make each hank a hard strip. One soft normal lets a clump shade as a mass.
  const drapeGeo = (name: string) => {
    const geo = part(name);
    const soft = new Vector3(0, 0.45, 1).normalize();
    const normals = new Float32Array(geo.getAttribute('position').count * 3);
    for (let i = 0; i < normals.length; i += 3) soft.toArray(normals, i);
    geo.setAttribute('normal', new Float32BufferAttribute(normals, 3));
    return geo;
  };

  return {
    material,
    meshes: [
      instanced(
        drapeGeo('drape_a'),
        material,
        drapes.filter((d) => d.variant === 0).map((d) => d.matrix),
      ),
      instanced(
        drapeGeo('drape_b'),
        material,
        drapes.filter((d) => d.variant === 1).map((d) => d.matrix),
      ),
      instanced(ledgeGeo, cliffMat, ledges),
    ],
  };
}
