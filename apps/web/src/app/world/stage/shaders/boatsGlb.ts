import manifest from '@career-os/assets/manifest.json';
import { attribute, clamp, float, mix, mrt, type uniform, vec3 } from 'three/tsl';
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  type Scene,
  type Texture,
} from 'three/webgpu';
import type { KitCollision } from '../engine/collision';
import { registerKitMesh } from '../engine/kitCollisionMesh';
import { waveHeight, waveSlope } from '../engine/swells';
import { readKit } from '../pipelineGlb';
import { createStylizedMaterial } from './stylizedMaterial';

/** The town boats (S2-07): a rowing skiff, a moored sailing dory and a harbour ferry in one GLB. */
export const BOATS_URL = `/models/${manifest.assets.boats.export.file.split('/').pop()}`;

type BoatKind = 'skiff' | 'dory' | 'ferry';

/** Where each hull lies: beside the docks of the two towns, on their outer sides, clear of the straight
 * runs the trawler is steered along between the two landings and in from the bay. */
export const TOWN_BOATS: readonly { kind: BoatKind; x: number; z: number; yaw: number }[] = [
  { kind: 'skiff', x: -8.9, z: -19.4, yaw: 0.5 },
  { kind: 'dory', x: -6.9, z: -21.2, yaw: -0.35 },
  { kind: 'dory', x: -7.9, z: -20.3, yaw: 0.2 },
  { kind: 'ferry', x: 6.7, z: -21.7, yaw: Math.PI / 2 + 0.12 },
  { kind: 'dory', x: 9.7, z: -21.0, yaw: -0.5 },
  { kind: 'skiff', x: 8.2, z: -20.2, yaw: 2.6 },
];

type Uniforms = {
  uLampColor: ReturnType<typeof uniform<'color'>>;
  uLampPower: ReturnType<typeof uniform<'float'>>;
  uDay: ReturnType<typeof uniform<'float'>>;
  uSunDir: ReturnType<typeof uniform<'vec3'>>;
  uSkyHor: ReturnType<typeof uniform<'color'>>;
  brushTex: Texture;
  /** The moored hulls are solid: their edges at the waterline join the bay's contact field. */
  collision: KitCollision;
};

export type TownBoats = {
  /** Ride the swell: call every frame with scene seconds and the swell amount. */
  update: (seconds: number, swell: number, amplitude?: number) => void;
  dispose: () => void;
};

const flatten = (prims: Awaited<ReturnType<typeof readKit>>['primitives']): BufferGeometry => {
  const verts = prims.reduce((n, p) => n + p.position.length / 3, 0);
  const position = new Float32Array(verts * 3);
  const color = new Float32Array(verts * 3);
  const index: number[] = [];
  let v0 = 0;
  for (const p of prims) {
    position.set(p.position, v0 * 3);
    const n = p.position.length / 3;
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) color[(v0 + i) * 3 + c] = p.color ? p.color[i * 4 + c] : 0.6;
    }
    for (const i of p.index) index.push(i + v0);
    v0 += n;
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(position, 3));
  geo.setAttribute('color', new BufferAttribute(color, 3));
  geo.setIndex(index);
  const flat = geo.toNonIndexed();
  geo.dispose();
  flat.computeVertexNormals(); // flat facets: the file ships no normals
  return flat;
};

/** Adds the boats to the scene, or resolves null when the file cannot be read (the docks stay bare). */
export async function createTownBoats(scene: Scene, u: Uniforms, url = BOATS_URL): Promise<TownBoats | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const kit = await readKit(await res.arrayBuffer());
    const kinds: BoatKind[] = ['skiff', 'dory', 'ferry'];
    const paintGeo = new Map<BoatKind, BufferGeometry>();
    const glowGeo = new Map<BoatKind, BufferGeometry>();
    for (const kind of kinds) {
      const mine = kit.primitives.filter((p) => p.name === kind);
      const paint = mine.filter((p) => !p.material.includes('glow'));
      const glow = mine.filter((p) => p.material.includes('glow'));
      if (paint.length === 0) return null;
      paintGeo.set(kind, flatten(paint));
      if (glow.length > 0) glowGeo.set(kind, flatten(glow));
    }

    const paintMat = createStylizedMaterial({
      marshMoss: false,
      boards: true,
      baseColor: attribute('color', 'vec3'),
      roughness: 0.9,
      metalness: 0,
      brushTex: u.brushTex,
      brushScale: 0.95,
      brushStrength: 0.1,
      uSunDir: u.uSunDir,
      uSkyHor: u.uSkyHor,
      uDay: u.uDay,
      rimStrength: 0.2,
    });
    const dayLampFade = clamp(
      float(1).sub(clamp(u.uDay.sub(0.38).div(0.42), float(0), float(1))),
      float(0),
      float(1),
    );
    const glowMat = new MeshBasicNodeMaterial();
    const glow = u.uLampColor.rgb
      .mul(vec3(1.0, 0.66, 0.36))
      .mul(u.uLampPower)
      .mul(1.18)
      .mul(dayLampFade);
    glowMat.colorNode = mix(attribute('color', 'vec3').mul(0.5), glow, dayLampFade);
    glowMat.mrtNode = mrt({ emissive: glow });

    const root = new Group();
    const boats = TOWN_BOATS.map((b) => {
      const g = new Group();
      const hull = new Mesh(paintGeo.get(b.kind), paintMat);
      hull.castShadow = true;
      hull.receiveShadow = true;
      g.add(hull);
      const lit = glowGeo.get(b.kind);
      if (lit) g.add(new Mesh(lit, glowMat));
      g.position.set(b.x, 0, b.z);
      g.rotation.y = b.yaw;
      root.add(g);
      return { g, b };
    });
    // Registered before the first swell moves them: they only heave and tilt, never drift.
    registerKitMesh(u.collision, root);
    scene.add(root);

    return {
      update: (seconds, swell, amplitude = 1) => {
        for (const { g, b } of boats) {
          const h = waveHeight(b.x, b.z, seconds, swell, amplitude);
          const s = waveSlope(b.x, b.z, seconds, swell, amplitude);
          g.position.y = h - 0.02;
          // pitch and roll follow the local slope, gently
          g.rotation.x = -s.dz * 0.35;
          g.rotation.z = s.dx * 0.35;
        }
      },
      dispose: () => {
        scene.remove(root);
        for (const geo of [...paintGeo.values(), ...glowGeo.values()]) geo.dispose();
        paintMat.dispose();
        glowMat.dispose();
      },
    };
  } catch (err) {
    console.warn('town boats did not load', err);
    return null;
  }
}
