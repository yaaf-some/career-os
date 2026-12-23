import manifest from '@career-os/assets/manifest.json';
import {
  attribute,
  clamp,
  cos,
  float,
  mrt,
  positionLocal,
  sin,
  texture,
  type uniform,
  uv,
  vec3,
} from 'three/tsl';
import {
  BufferAttribute,
  BufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  type Node,
  type Scene,
  SRGBColorSpace,
  Texture,
} from 'three/webgpu';
import { SEA_PROPS, type SeaPropPlacement, SOLID_FLOATS, seaPropBob } from '../engine/seaPropsLayout';
import { WAVE_COMPONENTS } from '../engine/swells';
import { type Kit, type KitPrimitive, readKit } from '../pipelineGlb';
import { createStylizedMaterial } from './stylizedMaterial';

/**
 * Sea props kit in the scene : every placed buoy, net, rock and marker is baked
 * into ONE geometry with ONE painted-atlas material, so the whole kit costs one draw call (plus one in
 * the shadow pass), however many props the bay holds.
 *
 * Floating props ride the swell in the vertex stage: each vertex carries its prop's pivot
 * (`aPivot` = x, z, bob weight, phase), the same Gerstner sum the ocean and `waveHeight` use lifts the
 * prop, and the sea's slope tilts it about the pivot. Rocks and dolphins carry bob weight 0.
 * Vertex colour holds the baked AO (feeds `aAo`); faces on the `seaprops_lamp` material become the
 * `aGlow` mask. The net mesh is cut by the atlas alpha.
 */

/** The kit's app copy, named by the asset manifest (one hashed file, cached immutably). */
export const SEA_PROPS_URL = `/models/${manifest.assets.seaprops.export.file.split('/').pop()}`;

type U<T extends 'float' | 'vec3' | 'color'> = ReturnType<typeof uniform<T>>;

import type { KitCollision } from '../engine/collision';
import { registerKitMesh } from '../engine/kitCollisionMesh';

export type SeaPropsUniforms = {
  collision: KitCollision;
  uTime: U<'float'>;
  uSwell: U<'float'>;
  uDay: U<'float'>;
  uLampColor: U<'color'>;
  uSunDir: U<'vec3'>;
  uSkyHor: U<'color'>;
  brushTex: Texture;
};

export type SeaPropsRig = {
  mesh: Mesh;
  triangles: number;
  /** A fresh mesh of the can buoy (shared geometry and material) for the job-backed buoy pool. */
  buoy: () => Mesh;
  dispose: () => void;
};

/** Merges every placement into one geometry. Exported for tests (pure, no GPU). */
export function bakeSeaProps(kit: Kit, placements: readonly SeaPropPlacement[] = SEA_PROPS) {
  const byKind = new Map<string, KitPrimitive[]>();
  for (const p of kit.primitives) {
    const kind = p.name.replace(/^sp_/, '');
    byKind.set(kind, [...(byKind.get(kind) ?? []), p]);
  }

  let vCount = 0;
  let iCount = 0;
  for (const pl of placements) {
    const prims = byKind.get(pl.kind);
    if (!prims) throw new Error(`seaProps: kit has no ${pl.kind}`);
    for (const prim of prims) {
      vCount += prim.position.length / 3;
      iCount += prim.index.length;
    }
  }

  const position = new Float32Array(vCount * 3);
  const normal = new Float32Array(vCount * 3);
  const uvs = new Float32Array(vCount * 2);
  const ao = new Float32Array(vCount);
  const glow = new Float32Array(vCount);
  const pivot = new Float32Array(vCount * 4);
  const index = new Uint32Array(iCount);

  let v0 = 0;
  let i0 = 0;
  placements.forEach((pl, n) => {
    const c = Math.cos(pl.yaw);
    const s = Math.sin(pl.yaw);
    const bob = seaPropBob(pl);
    const phase = ((n * 0.618034) % 1) * Math.PI * 2;
    for (const prim of byKind.get(pl.kind) as KitPrimitive[]) {
      const count = prim.position.length / 3;
      // Lamp glass comes on its own material (`seaprops_lamp`); here it becomes a vertex mask.
      const lit = prim.material.endsWith('_lamp') ? 1 : 0;
      for (let k = 0; k < count; k++) {
        const x = prim.position[k * 3] * pl.scale;
        const y = prim.position[k * 3 + 1] * pl.scale;
        const z = prim.position[k * 3 + 2] * pl.scale;
        const o = (v0 + k) * 3;
        position[o] = pl.x + c * x + s * z;
        position[o + 1] = y;
        position[o + 2] = pl.z - s * x + c * z;
        const nx = prim.normal[k * 3];
        const nz = prim.normal[k * 3 + 2];
        normal[o] = c * nx + s * nz;
        normal[o + 1] = prim.normal[k * 3 + 1];
        normal[o + 2] = -s * nx + c * nz;
        uvs[(v0 + k) * 2] = prim.uv[k * 2];
        uvs[(v0 + k) * 2 + 1] = prim.uv[k * 2 + 1];
        ao[v0 + k] = prim.color ? prim.color[k * 4] : 1;
        glow[v0 + k] = lit;
        const p = (v0 + k) * 4;
        pivot[p] = pl.x;
        pivot[p + 1] = pl.z;
        pivot[p + 2] = bob;
        pivot[p + 3] = phase;
      }
      for (let k = 0; k < prim.index.length; k++) index[i0 + k] = prim.index[k] + v0;
      v0 += count;
      i0 += prim.index.length;
    }
  });

  return { position, normal, uv: uvs, ao, glow, pivot, index, triangles: iCount / 3 };
}

async function atlasTexture(kit: Kit): Promise<Texture> {
  const tex = new Texture();
  if (kit.image) {
    const blob = new Blob([kit.image.bytes as BlobPart], { type: kit.image.mimeType });
    tex.image = await createImageBitmap(blob, { imageOrientation: 'none', premultiplyAlpha: 'none' });
  }
  tex.flipY = false;
  tex.colorSpace = SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = LinearMipmapLinearFilter;
  tex.magFilter = LinearFilter;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Loads the kit GLB and adds the merged props to `scene`. Resolves once the mesh is in the scene. */
export async function createSeaProps(scene: Scene, url: string, u: SeaPropsUniforms): Promise<SeaPropsRig> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`seaProps: ${url} answered ${res.status}`);
  const kit = await readKit(await res.arrayBuffer());
  const baked = bakeSeaProps(kit);
  const atlas = await atlasTexture(kit);

  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(baked.position, 3));
  geo.setAttribute('normal', new BufferAttribute(baked.normal, 3));
  geo.setAttribute('uv', new BufferAttribute(baked.uv, 2));
  geo.setAttribute('aAo', new BufferAttribute(baked.ao, 1));
  geo.setAttribute('aGlow', new BufferAttribute(baked.glow, 1));
  geo.setAttribute('aPivot', new BufferAttribute(baked.pivot, 4));
  geo.setIndex(new BufferAttribute(baked.index, 1));
  geo.computeBoundingSphere();

  const atlasSample = texture(atlas, uv());
  const mat = createStylizedMaterial({
    baseColor: atlasSample.rgb,
    roughness: 0.86,
    brushTex: u.brushTex,
    brushStrength: 0.1,
    uSunDir: u.uSunDir,
    uSkyHor: u.uSkyHor,
    uDay: u.uDay,
    rimStrength: 0.18,
    useVertexAo: true,
  });
  mat.opacityNode = atlasSample.a;
  mat.alphaTest = 0.5;

  // Ride the swell: lift by the shared Gerstner sum at the pivot, tilt by its slope.
  const pv = attribute('aPivot', 'vec4');
  const swellScale = float(1)
    .add(clamp(u.uSwell, float(0), float(1)).mul(1.45))
    .mul(pv.z);
  let h: Node<'float'> = float(0);
  let dhx: Node<'float'> = float(0);
  let dhz: Node<'float'> = float(0);
  for (const w of WAVE_COMPONENTS) {
    const ph = pv.x.mul(w.kx).add(pv.y.mul(w.kz)).add(u.uTime.mul(w.speed));
    h = h.add(sin(ph).mul(w.amp));
    const d = cos(ph).mul(w.amp);
    dhx = dhx.add(d.mul(w.kx));
    dhz = dhz.add(d.mul(w.kz));
  }
  // Small own wobble so neighbouring marks never move in lockstep.
  const wob = sin(u.uTime.mul(1.3).add(pv.w)).mul(0.05).mul(pv.z);
  // Lean with the surface normal (-dh/dx, 1, -dh/dz), a little more than the sea itself, as a
  // tall mark on a short float does.
  const tiltX = dhz.mul(swellScale).mul(-1.6).add(wob); // about x: slope along z
  const tiltZ = dhx.mul(swellScale).mul(1.6).sub(wob.mul(0.6)); // about z: slope along x
  const rel = positionLocal.sub(vec3(pv.x, float(0), pv.y));
  // Small-angle rotation (rel + θ × rel), good to a few degrees, which is all the swell gives.
  const tilted = vec3(
    rel.x.sub(tiltZ.mul(rel.y)),
    rel.y.add(tiltZ.mul(rel.x)).sub(tiltX.mul(rel.z)),
    rel.z.add(tiltX.mul(rel.y)),
  );
  mat.positionNode = tilted.add(vec3(pv.x, h.mul(swellScale), pv.y));

  // Lamps on the dolphins and the bell buoy glow after dusk, like the harbour windows.
  const dayFade = clamp(
    float(1).sub(clamp(u.uDay.sub(0.35).div(0.45), float(0), float(1))),
    float(0),
    float(1),
  );
  const glowMask = attribute('aGlow', 'float');
  const lamp = u.uLampColor.mul(glowMask.mul(dayFade).mul(1.4));
  const baseColor = mat.colorNode as Node<'vec3'> | null;
  if (baseColor) mat.colorNode = baseColor.add(lamp);
  mat.mrtNode = mrt({ emissive: lamp });

  // The job buoys in the bay are a pooled gameplay object that moves on its own, so it gets the kit's
  // can buoy as a plain mesh (same atlas, AO and lamp glow, no swell: its group is placed by the pool).
  const buoyMat = mat.clone();
  buoyMat.positionNode = null;
  const buoyBake = bakeSeaProps(kit, [{ kind: 'can_buoy', x: 0, z: 0, yaw: 0, scale: 1 }]);
  const buoyGeo = new BufferGeometry();
  buoyGeo.setAttribute('position', new BufferAttribute(buoyBake.position, 3));
  buoyGeo.setAttribute('normal', new BufferAttribute(buoyBake.normal, 3));
  buoyGeo.setAttribute('uv', new BufferAttribute(buoyBake.uv, 2));
  buoyGeo.setAttribute('aAo', new BufferAttribute(buoyBake.ao, 1));
  buoyGeo.setAttribute('aGlow', new BufferAttribute(buoyBake.glow, 1));
  buoyGeo.setAttribute('aPivot', new BufferAttribute(buoyBake.pivot, 4));
  buoyGeo.setIndex(new BufferAttribute(buoyBake.index, 1));
  buoyGeo.computeBoundingSphere();

  const mesh = new Mesh(geo, mat);
  registerKitMesh(u.collision, mesh);
  for (const { kind, x, z, scale } of SEA_PROPS) {
    const radius = SOLID_FLOATS[kind];
    if (radius) u.collision.addEdge({ x, z }, { x, z }, radius * scale);
  }
  mesh.name = 'sea-props';
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false; // the swell moves vertices past the static bounds
  scene.add(mesh);

  return {
    mesh,
    triangles: baked.triangles,
    buoy: () => {
      const m = new Mesh(buoyGeo, buoyMat);
      m.castShadow = true;
      return m;
    },
    dispose: () => {
      scene.remove(mesh);
      geo.dispose();
      mat.dispose();
      buoyGeo.dispose();
      buoyMat.dispose();
      atlas.dispose();
    },
  };
}
