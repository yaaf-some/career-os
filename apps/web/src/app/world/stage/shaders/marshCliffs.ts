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
  const centred = uv().sub(vec2(0.5, 0.4)).mul(vec2(1, 1.35));
  const curl = texture(
    brushTex,
    uv()
      .mul(0.6)
      .add(vec2(positionWorld.x.mul(0.07), uTime.mul(-0.05))),
  ).x;
  material.colorNode = mix(vec3(0.12, 0.2, 0.25), vec3(0.62, 0.72, 0.75), uDay);
  material.opacityNode = smoothstep(0.52, 0.05, length(centred)).mul(curl.mul(1.5).sub(0.2)).mul(0.75).max(0);
  const puffs = FALLS.flatMap(([bearing, halfWidth], i) =>
    [-0.8, 0.1, 0.9].map((side, k) => ({
      bearing,
      side: side * halfWidth,
      // nearer puffs sit lower and wider, so the foot of the fall has depth
      radius: COVE_WALL_RADIUS - 1.4 - hash(i * 3 + k) * 1.6,
      width: halfWidth * (2.4 + hash(i + k * 5)),
    })),
  );
  const mesh = new InstancedMesh(geometry, material, puffs.length);
  const dummy = new Object3D();
  puffs.forEach(({ bearing, side, radius, width }, i) => {
    dummy.position.set(
      Math.cos(bearing) * radius + Math.sin(bearing) * side,
      0.15,
      Math.sin(bearing) * radius - Math.cos(bearing) * side,
    );
    dummy.lookAt(0, 0.15, 0);
    dummy.scale.set(width, width * 0.7, 1);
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

/** Drapes on the cliff's own ledges: the western wall only, spaced so the rock shows between them. */
export function lipDrapes(lips: readonly Lip[], limit = 46): Drape[] {
  const out: Drape[] = [];
  const order = lips
    .filter((l) => l.y > 3 && offBearing(l.x, l.z) < WALL_SPREAD && !inFall(l.x, l.z))
    .map((lip, i) => ({ lip, key: hash(i) }))
    .sort((a, b) => a.key - b.key);
  for (const { lip, key } of order) {
    if (out.length >= limit) break;
    const inward = new Vector3(-lip.x, 0, -lip.z).normalize();
    const top = new Vector3(lip.x, lip.y + 0.12, lip.z).addScaledVector(inward, 0.22);
    if (out.some((d) => d.top.distanceTo(top) < 2.4 + hash(out.length + 71) * 4)) continue;
    // Follow a face that slopes out below the lip; hang free where it is undercut.
    const out0 = Math.hypot(lip.x, lip.z) - Math.hypot(lip.footX, lip.footZ);
    const drop = Math.max(0.6, lip.y - lip.footY);
    const down = inward
      .clone()
      .multiplyScalar(Math.max(0, out0) / drop)
      .setY(-1);
    const length = Math.min(lip.y - 0.8, 1.6 + hash(out.length + 40) ** 2 * 7);
    const width = Math.min(3.6, Math.max(1.7, lip.width * (0.8 + key)));
    out.push({ top, matrix: hang(top, down, inward, width, length), variant: out.length % 2 ? 1 : 0 });
  }
  return out;
}

/** [bearing, height, width, depth, jut] of each overhanging ledge. The two big ones carry the skyline. */
const LEDGES: readonly (readonly [number, number, number, number, number])[] = [
  [3.04, 17, 6.6, 6.5, 9],
  [3.72, 13.5, 4.6, 4.6, 6.4],
  [2.62, 11, 3.2, 3, 3.8],
  [3.3, 9, 2.4, 2.2, 2.4],
  [3.52, 19, 2.6, 2.4, 2.6],
  [2.86, 6, 1.9, 1.8, 2],
  [3.95, 7.5, 2.3, 2, 2.4],
  [3.16, 13.5, 1.8, 1.7, 1.9],
];

export type Ledges = { matrices: Matrix4[]; drapes: Drape[]; pines: [number, number, number, number][] };

/** Sets each ledge into the wall where a ray from the bay centre meets it, and hangs drapes under its front. */
export function marshLedges(wall: BufferGeometry): Ledges {
  const probeMat = new MeshBasicMaterial({ side: DoubleSide });
  const probe = new Probe(wall, probeMat);
  const ray = new Raycaster();
  const result: Ledges = { matrices: [], drapes: [], pines: [] };
  LEDGES.forEach(([bearing, height, sx, sy, sz], i) => {
    const dir = new Vector3(Math.cos(bearing), 0, Math.sin(bearing));
    // The wall leans back, so meet it at the ledge's root or the ledge floats.
    ray.set(new Vector3(0, height - sy * 0.6, 0), dir);
    const hit = ray.intersectObject(probe)[0];
    if (!hit) return;
    const front = dir.clone().negate();
    const side = new Vector3().crossVectors(new Vector3(0, 1, 0), front);
    const origin = dir
      .clone()
      .multiplyScalar(hit.distance - sz * 0.3)
      .setY(height);
    result.matrices.push(
      new Matrix4()
        .makeBasis(side, new Vector3(0, 1, 0), front)
        .scale(new Vector3(sx, sy, sz))
        .setPosition(origin),
    );
    // Separate hanks with rock between them, so the underside of the overhang still shows.
    const hanks = Math.max(2, Math.round(sx * 0.8));
    for (let k = 0; k < hanks; k++) {
      const seed = i * 7 + k + 7;
      const across = ((k + 0.2 + hash(seed + 2) * 0.6) / hanks) * 2 - 1;
      const top = origin
        .clone()
        .addScaledVector(side, across * sx * 0.82)
        .addScaledVector(front, sz * (0.9 - Math.abs(across) * 0.3))
        .setY(height - sy * 0.12);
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
        .addScaledVector(front, sz * 0.3);
      result.pines.push([spot.x, height - 0.25, spot.z, sx * 0.14 + 0.5 + hash(i + k) * 0.9]);
    }
  });
  probeMat.dispose();
  return result;
}

/** One column crag set against the wall: which shape, its transform, and the stretch it covers. */
export type Crag = {
  variant: 0 | 1 | 2;
  matrix: Matrix4;
  bearing: number;
  /** Half its width, as an angle from the bay centre. */
  span: number;
  top: number;
  radius: number;
};

/** The wall behind the marsh and its falls, the one stretch rebuilt as columns so far. */
const CRAG_FROM = 2.45;
const CRAG_TO = 4.2;

/**
 * Columns standing on the cliff's face: a low apron at the waterline and taller ribs behind it, set
 * where a ray from the bay centre meets the wall. Where water falls they stay low. Every foot stays
 * beyond the sailing limit, so the boat meets the same wall as before.
 */
export function marshCrags(wall: BufferGeometry): Crag[] {
  const probeMat = new MeshBasicMaterial({ side: DoubleSide });
  const probe = new Probe(wall, probeMat);
  const ray = new Raycaster();
  const out: Crag[] = [];
  // [ray height, metres between crags, lowest and highest top]: an apron, ribs, and tall buttresses
  const tiers = [
    [1.2, 4.6, 3, 7.5],
    [5, 6, 9, 16],
    [8, 11, 17, 25],
  ] as const;
  tiers.forEach(([probeY, gap, low, high], tier) => {
    const foot = -0.6;
    let bearing = CRAG_FROM + tier * 0.04;
    for (let i = 0; bearing < CRAG_TO; i++) {
      const seed = tier * 31 + i;
      const half = 2.3 + hash(seed + 5) * 1.3;
      const dir = new Vector3(Math.cos(bearing), 0, Math.sin(bearing));
      ray.set(new Vector3(0, probeY, 0), dir);
      const hit = ray.intersectObject(probe)[0];
      const here = bearing;
      bearing += (gap / COVE_WALL_RADIUS) * (0.8 + hash(seed + 9) * 0.4);
      if (!hit) continue;
      const fall = inFall(dir.x * hit.distance, dir.z * hit.distance);
      // the tall ribs leave the falls their gully
      if (fall && tier > 0) continue;
      const height = (fall ? 1.6 : low + hash(seed + 1) ** 1.5 * (high - low)) - foot;
      // the crag reaches 0.55 of its depth in front of its origin
      const depth = half * 0.85;
      const radius = Math.max(hit.distance - 0.3, COVE_WALL_RADIUS + 0.4 + depth * 0.62);
      const front = dir.clone().negate();
      const side = new Vector3().crossVectors(new Vector3(0, 1, 0), front);
      out.push({
        variant: (seed % 3) as 0 | 1 | 2,
        matrix: new Matrix4()
          .makeBasis(side, new Vector3(0, 1, 0), front)
          .scale(new Vector3(half, height, depth))
          .setPosition(dir.x * radius, foot, dir.z * radius),
        bearing: here,
        span: half / radius,
        top: foot + height,
        radius,
      });
    }
  });
  probeMat.dispose();
  return out;
}

/** Ledges on the taller columns for the moss to hang from, where it would hang off the wall behind. */
export const cragLips = (crags: readonly Crag[]): Lip[] =>
  crags
    .filter((c) => c.top > 6)
    .map((c, i) => {
      // part way down the column, a little proud of its face
      const r = c.radius - c.span * c.radius * 0.22;
      const y = c.top * (0.45 + hash(i + 90) * 0.3);
      const x = Math.cos(c.bearing) * r;
      const z = Math.sin(c.bearing) * r;
      return { x, y, z, footX: x, footY: y - 2, footZ: z, width: c.span * c.radius * 0.8 };
    });

/** The wall's lips that a crag does not bury. */
export const openLips = (lips: readonly Lip[], crags: readonly Crag[]): Lip[] =>
  lips.filter((lip) => {
    const at = Math.atan2(lip.z, lip.x);
    const bearing = at < 0 ? at + Math.PI * 2 : at;
    return !crags.some(
      (c) =>
        Math.abs(bearing - c.bearing) < c.span && lip.y < c.top && Math.hypot(lip.x, lip.z) > c.radius - 1.5,
    );
  });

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
    const top = lip.clone().addScaledVector(away, 0.14);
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
 * Loads the kit and instances it: two drape shapes, the ledge and three crags, six draws. Ledges and
 * crags wear the cliff's own material so they read as the same rock.
 */
export async function loadMarshKit(
  drapes: readonly Drape[],
  ledges: readonly Matrix4[],
  cliffMat: MeshStandardNodeMaterial,
  u: Uniforms,
  crags: readonly Crag[] = [],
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

  // The ledge and the crags carry data for the cliff's shader in their colours.
  const rockGeo = (name: string) => {
    const geo = part(name);
    const paint = geo.getAttribute('color');
    const ao = new Float32Array(paint.count);
    const moss = new Float32Array(paint.count);
    for (let i = 0; i < paint.count; i++) {
      ao[i] = paint.getX(i);
      moss[i] = paint.getY(i);
    }
    geo.setAttribute('aAo', new Float32BufferAttribute(ao, 1));
    geo.setAttribute('aMoss', new Float32BufferAttribute(moss, 1));
    return geo;
  };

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
      instanced(rockGeo('ledge'), cliffMat, ledges),
      ...(['crag_a', 'crag_b', 'crag_c'] as const).map((name, variant) =>
        instanced(
          rockGeo(name),
          cliffMat,
          crags.filter((c) => c.variant === variant).map((c) => c.matrix),
        ),
      ),
    ],
  };
}
