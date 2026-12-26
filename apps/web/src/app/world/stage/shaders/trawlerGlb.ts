import { attribute, clamp, float, length, mix, mrt, smoothstep, type uniform, uv, vec3 } from 'three/tsl';
import {
  type BufferGeometry,
  type Group,
  InstancedMesh,
  LoadingManager,
  type Material,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  type Object3D,
  PlaneGeometry,
  type Quaternion,
  type Texture,
  TextureLoader,
  Vector3,
} from 'three/webgpu';
import { addHullGhost } from './hullGhost';
import { createStylizedMaterial } from './stylizedMaterial';
import type { TrawlerRig } from './trawlerMesh';

/**
 * The steam trawler the owner picked (design A, S5-07) as one optimized GLB (#554).
 *
 * Source: `packages/assets/src/trawler/trawler.studio.mjs` (Sculta geometry, colour fields and ray-cast AO). The file is texture-free:
 * per-face painted colours with baked AO ride in `COLOR_0`, flat facets are rebuilt here, so it
 * draws as four meshes (hull and fittings, window glow, lantern frame, lantern glow). Named
 * empties carry the attachment points: `lantern` (swing pivot), `smoke`, `pennant`, `line_tip`.
 * The procedural rig is the fallback when the file fails to load.
 */

/** Hashed name written by `pnpm assets build trawler`; a test keeps it equal to the manifest. */
export const TRAWLER_GLB_URL = '/models/trawler.22df4db0b15f.glb';

/** The GLB hull is about 2.0 long; the procedural one, the dry-hull mask and the camera rig 1.86. */
const GLB_SCALE = 0.93;

type Uniforms = {
  uLampColor: ReturnType<typeof uniform<'color'>>;
  uLampPower: ReturnType<typeof uniform<'float'>>;
  uDay: ReturnType<typeof uniform<'float'>>;
  uSunDir: ReturnType<typeof uniform<'vec3'>>;
  uSkyHor: ReturnType<typeof uniform<'color'>>;
  brushTex: Texture;
};

export type GlbTrawler = {
  /** Chimney smoke, in world space: call every frame with scene seconds, wind and camera facing. */
  update: (seconds: number, wind: number, facing: Quaternion) => void;
  /** Sets occluded hull silhouette strength (0 hides the silhouette). */
  setGhost: (strength: number) => void;
  geos: BufferGeometry[];
  mats: { dispose: () => void }[];
};

/**
 * Remaps the trawler's muted studio vertex colors in-place (under `?style=cozy`) to match the
 * concept-art palette: crimson-red hull, dark navy keel, warm cream cabin, mint-teal roof,
 * bright vermilion funnel, and warm ochre gunwale — keeping big flat painted tone variation.
 */
function applyCozyTrawlerPalette(geo: BufferGeometry, matrixWorld: Matrix4): void {
  const col = geo.getAttribute('color');
  const pos = geo.getAttribute('position');
  if (!col || !pos) return;
  const toSrgb = (v: number) => Math.max(0, Math.min(1, v)) ** (1 / 2.2);
  const toLin = (v: number) => Math.max(0, Math.min(1, v)) ** 2.2;
  const hexLin = (h: number): [number, number, number] => [
    toLin(((h >> 16) & 255) / 255),
    toLin(((h >> 8) & 255) / 255),
    toLin((h & 255) / 255),
  ];

  const redHull = hexLin(0xa3322a);
  const darkKeel = hexLin(0x1f2834);
  const creamCabin = hexLin(0xe8dcc0);
  const mintRoof = hexLin(0x469e90);
  const redFunnel = hexLin(0xcc4329);
  const darkBand = hexLin(0x23252a);
  const rustPatch = hexLin(0x5c2c16);
  const va = new Vector3();
  const vb = new Vector3();
  const vc = new Vector3();

  // Per-triangle palette remap keeps flat-faceted rust & paint patches clean (zero diagonal smears).
  for (let i = 0; i + 2 < col.count; i += 3) {
    va.fromBufferAttribute(pos, i).applyMatrix4(matrixWorld);
    vb.fromBufferAttribute(pos, i + 1).applyMatrix4(matrixWorld);
    vc.fromBufferAttribute(pos, i + 2).applyMatrix4(matrixWorld);
    const cx = (va.x + vb.x + vc.x) / 3;
    const cy = (va.y + vb.y + vc.y) / 3;
    const cz = (va.z + vb.z + vc.z) / 3;
    const r = toSrgb((col.getX(i) + col.getX(i + 1) + col.getX(i + 2)) / 3);
    const g = toSrgb((col.getY(i) + col.getY(i + 1) + col.getY(i + 2)) / 3);
    const b = toSrgb((col.getZ(i) + col.getZ(i + 1) + col.getZ(i + 2)) / 3);
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;

    let target: [number, number, number] | null = null;
    let refLum = 0.42;

    // 1. Smokestack (vertical cylinder at x ~ 0.12, y ~ 0.5..0.98)
    if (cx > 0.02 && cx < 0.22 && Math.abs(cz) < 0.11 && cy > 0.5 && cy < 1.0 && lum > 0.14) {
      target = cy > 0.85 ? darkBand : redFunnel;
      refLum = 0.34;
    }
    // 2. Wheelhouse & engine roof (seafoam-mint teal)
    else if (
      ((cx > 0.16 && cx < 0.76 && cy > 0.6 && cy < 0.76 && Math.abs(cz) < 0.31) ||
        (cx > -0.08 && cx < 0.26 && cy > 0.478 && cy < 0.515 && Math.abs(cz) < 0.22)) &&
      lum > 0.18
    ) {
      target = mintRoof;
      refLum = 0.38;
    }
    // 3. Wheelhouse & engine casing walls (warm weathered cream; skip dark timber window frames)
    else if (
      ((cx > 0.22 && cx < 0.7 && cy > 0.22 && cy < 0.61 && Math.abs(cz) < 0.24) ||
        (cx > -0.04 && cx < 0.26 && cy > 0.2 && cy < 0.478 && Math.abs(cz) < 0.19)) &&
      lum > 0.18
    ) {
      target = creamCabin;
      refLum = 0.32;
    }
    // 4. Lower hull below waterline (dark navy charcoal)
    else if (cy < 0.135 && Math.abs(cz) > 0.08 && lum > 0.08) {
      target = darkKeel;
      refLum = 0.24;
    }
    // 5. Hull topsides (outer sides -> weathered crimson red; preserve ochre cap, tyres & stern net)
    else if (
      cy >= 0.135 &&
      cy < 0.54 &&
      cx > -0.78 &&
      (Math.abs(cz) > 0.24 || cx > 0.65) &&
      b >= r - 0.015 &&
      lum > 0.13
    ) {
      // One bold asymmetric rust/rub patch on the mid-forward hull side (clean shape, zero grain)
      const dx = (cx - 0.32) / 0.3;
      const dy = (cy - 0.24) / 0.095;
      const isRust = dx * dx + dy * dy < 0.92;
      target = isRust ? rustPatch : redHull;
      refLum = 0.26;
    }

    if (target) {
      const shade = Math.max(0.76, Math.min(1.16, lum / refLum));
      const cr = target[0] * shade;
      const cg = target[1] * shade;
      const cb = target[2] * shade;
      col.setXYZ(i, cr, cg, cb);
      col.setXYZ(i + 1, cr, cg, cb);
      col.setXYZ(i + 2, cr, cg, cb);
    }
  }
  col.needsUpdate = true;
}

/**
 * Loads the GLB and swaps it into an existing procedural rig in place: the procedural parts are
 * hidden, the lantern pivot, rod tip and pennant move to the GLB's points, and the chimney gets a
 * smoke plume. Rejects (leaving the procedural boat untouched) if the file can't be loaded.
 * `keep` lists boat children added after the rig (the dry-hull mask) that must stay visible.
 */
export async function swapInGlbTrawler(
  rig: TrawlerRig,
  scene: Object3D,
  u: Uniforms,
  keep: readonly Object3D[] = [],
  recovered = false,
  recoveredReport?: (owned: number, released: number) => void,
): Promise<GlbTrawler> {
  const [{ GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
    import('three/addons/loaders/GLTFLoader.js'),
    import('three/addons/libs/meshopt_decoder.module.js'),
  ]);
  // No setWorkers(): CSP keeps Wasm on the main thread.
  const textures = new Set<Texture>(),
    released = new WeakSet<Texture>();
  let countReleased = 0,
    failed = false,
    resourceFailed = false;
  const report = () => recoveredReport?.(textures.size, countReleased);
  const releaseTexture = (t: Texture) => {
    if (!released.has(t)) {
      released.add(t);
      t.dispose();
      countReleased++;
    }
  };
  const disposeLoaded = (r: Group | null) => {
    const geos = new Set<BufferGeometry>(),
      mats = new Set<Material>();
    r?.traverse((o) => {
      if (o instanceof Mesh) {
        geos.add(o.geometry);
        for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
          mats.add(m);
          for (const v of Object.values(m))
            if (v && typeof v === 'object' && 'isTexture' in v) textures.add(v as Texture);
        }
      }
    });
    for (const g of geos) g.dispose();
    for (const m of mats) m.dispose();
    for (const t of textures) releaseTexture(t);
    textures.clear();
    report();
  };
  const manager = recovered ? new LoadingManager() : undefined;
  if (manager) {
    manager.onError = () => {
      resourceFailed = true;
    };
    const textureLoader = new TextureLoader(manager),
      originalLoad = textureLoader.load.bind(textureLoader);
    textureLoader.load = (url, onLoad, onProgress, onError) => {
      const t = originalLoad(url, onLoad, onProgress, onError);
      if (failed) {
        releaseTexture(t);
        report();
      } else {
        textures.add(t);
        report();
      }
      return t;
    };
    manager.addHandler(/trawler-recovered-pilot-texture-\d+\.jpg$/, textureLoader);
  }
  let recoveredRoot: Group | null = null,
    watchdog: number | undefined;
  const load = new GLTFLoader(manager)
    .setMeshoptDecoder(MeshoptDecoder)
    .loadAsync(recovered ? '/models/trawler-recovered-pilot.glb' : TRAWLER_GLB_URL)
    .then((gltf) => {
      const r = gltf.scene as unknown as Group;
      if (recovered) {
        if (failed) {
          disposeLoaded(r);
          throw Error('Late recovered hull');
        }
        recoveredRoot = r;
      }
      return r;
    });
  let root: Group;
  if (recovered) {
    try {
      root = await Promise.race([
        load,
        new Promise<never>((_, reject) => {
          watchdog = window.setTimeout(() => reject(Error('Recovered hull timed out')), 7000);
        }),
      ]);
      // Validate while everything is still owned by the loader, before any rig mutation or new materials.
      if (resourceFailed || textures.size < 1) throw Error('Recovered hull atlas unavailable');
      for (const name of ['lantern', 'line_tip', 'pennant', 'smoke'])
        if (!root.getObjectByName(name)) throw Error('Recovered hull missing ' + name);
    } catch (e) {
      failed = true;
      disposeLoaded(recoveredRoot);
      throw e;
    } finally {
      window.clearTimeout(watchdog);
    }
  } else root = await load;

  const geos: BufferGeometry[] = [];
  const mats: { dispose: () => void }[] = [];

  const paint = createStylizedMaterial({
    marshMoss: false,
    baseColor: attribute('color', 'vec3'),
    roughness: 0.9,
    metalness: 0,
    brushTex: u.brushTex,
    brushScale: 0.95,
    brushStrength: 0.1,
    uSunDir: u.uSunDir,
    uSkyHor: u.uSkyHor,
    uDay: u.uDay,
    rimStrength: 0.3,
  });
  mats.push(paint);

  // Same day fade and MRT emissive as the procedural windows, so bloom and dusk behave alike.
  const dayLampFade = clamp(
    float(1).sub(clamp(u.uDay.sub(0.38).div(0.42), float(0), float(1))),
    float(0),
    float(1),
  );
  const glowMat = (gain: number) => {
    const m = new MeshBasicNodeMaterial();
    const glow = u.uLampColor.rgb
      .mul(vec3(1.0, 0.76, 0.36))
      .mul(u.uLampPower)
      .mul(gain * 1.55)
      .mul(dayLampFade);
    m.colorNode = mix(
      recovered ? vec3(0.14, 0.24, 0.24) : attribute('color', 'vec3').mul(0.5),
      glow,
      dayLampFade,
    );
    m.mrtNode = mrt({ emissive: glow });
    mats.push(m);
    return m;
  };
  const windowGlow = glowMat(1);
  const lampGlow = glowMat(1.35);

  const ownedMaterials = new Set<Material>();
  root.updateMatrixWorld(true);
  root.traverse((o) => {
    if (!(o instanceof Mesh)) return;
    if (recovered) {
      const source = Array.isArray(o.material) ? o.material : [o.material];
      const glow = source[0]?.name === 'glow';
      geos.push(o.geometry);
      for (const m of source) {
        ownedMaterials.add(m);
        for (const v of Object.values(m))
          if (v && typeof v === 'object' && 'isTexture' in v) textures.add(v as Texture);
      }
      if (glow) o.material = o.name.startsWith('lantern') ? lampGlow : windowGlow;
      o.castShadow = !glow;
      o.receiveShadow = !glow;
      return;
    }
    // Flat facets from the face colours: un-index and take face normals (no normals shipped).
    const flat = (o.geometry as BufferGeometry).toNonIndexed();
    flat.computeVertexNormals();
    const glow = (Array.isArray(o.material) ? o.material[0] : o.material)?.name === 'glow';
    if (!glow && o.name !== 'lantern' && !o.name.startsWith('lantern')) {
      applyCozyTrawlerPalette(flat, o.matrixWorld);
    }
    (o.geometry as BufferGeometry).dispose();
    o.geometry = flat;
    geos.push(flat);
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.dispose();
    o.material = glow ? (o.name.startsWith('lantern') ? lampGlow : windowGlow) : paint;
    o.castShadow = !glow;
    o.receiveShadow = !glow;
  });
  mats.push(...ownedMaterials);
  if (recovered)
    mats.push({
      dispose: () => {
        for (const t of textures) releaseTexture(t);
        textures.clear();
        report();
      },
    });
  else mats.push(...textures);
  root.scale.setScalar(GLB_SCALE);
  root.updateMatrixWorld(true);

  const point = (name: string) => {
    const node = root.getObjectByName(name);
    if (!node) throw new Error(`trawler GLB has no ${name} node`);
    return node.getWorldPosition(new Vector3());
  };

  // Find every attachment point before touching the procedural boat, so a bad file changes nothing.
  const lantern = root.getObjectByName('lantern');
  if (!lantern) throw new Error('trawler GLB has no lantern node');
  const lanternPos = point('lantern');
  const lineTip = point('line_tip');
  const pennantPos = point('pennant');
  const smokeLocal = point('smoke');

  // Hide the procedural boat (its milestone pennant and lantern pivot stay, re-homed below).
  for (const child of rig.boatGroup.children) {
    if (child !== rig.pennant && child !== rig.lanternPivot && !keep.includes(child)) child.visible = false;
  }
  for (const child of rig.lanternPivot.children) child.visible = false;

  rig.lanternPivot.position.copy(lanternPos);
  rig.lanternPivot.scale.setScalar(GLB_SCALE);
  for (const part of [...lantern.children]) rig.lanternPivot.add(part);
  lantern.removeFromParent();

  rig.rodTipLocal.copy(lineTip);
  rig.pennant.position.copy(pennantPos);
  rig.boatGroup.add(root);
  const hullGhost = addHullGhost(rig.boatGroup, root);
  mats.push(hullGhost.material);

  // Chimney smoke: a handful of soft puffs in one instanced draw, rising and leaning downwind.
  const puffMat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false });
  const softEdge = smoothstep(0.49, 0.04, length(uv().sub(0.5)));
  puffMat.opacityNode = softEdge.mul(softEdge).mul(0.34);
  puffMat.colorNode = mix(
    u.uSkyHor.rgb.mul(vec3(0.58, 0.64, 0.68)),
    vec3(0.5, 0.54, 0.56),
    u.uDay.mul(0.4).add(0.24),
  );
  mats.push(puffMat);
  const puffGeo = new PlaneGeometry(1, 1);
  geos.push(puffGeo);
  const count = 9;
  const puffs = new InstancedMesh(puffGeo, puffMat, count);
  puffs.frustumCulled = false;
  puffs.renderOrder = 3;
  mats.push(puffs);
  scene.add(puffs);

  const base = new Vector3();
  const pos = new Vector3();
  const scl = new Vector3();
  const mat4 = new Matrix4();
  const update = (seconds: number, wind: number, facing: Quaternion) => {
    base.copy(smokeLocal).applyMatrix4(rig.boatGroup.matrixWorld);
    for (let j = 0; j < count; j++) {
      // Absolute scene time keeps still mode and look-dev captures deterministic.
      const age = (seconds * 0.42 + j / count) % 1;
      const sway = Math.sin(j * 13 + seconds * 1.1);
      const size = Math.sin(Math.min(1, age * 1.4) * Math.PI * 0.5) * (0.07 + age * 0.3);
      pos.set(
        base.x + age * (0.3 + wind * 0.9) + sway * age * 0.06,
        base.y + age * 0.95,
        base.z + age * 0.18 + sway * age * 0.06,
      );
      scl.set(size, size, 1);
      puffs.setMatrixAt(j, mat4.compose(pos, facing, scl));
    }
    puffs.instanceMatrix.needsUpdate = true;
  };

  return { update, setGhost: hullGhost.setStrength, geos, mats };
}
