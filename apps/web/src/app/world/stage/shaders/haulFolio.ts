import { clamp as clampNode, texture, uv, vec3 } from 'three/tsl';
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Vector3,
} from 'three/webgpu';
import { type SceneAssetPool, withSceneAssets } from '../engine/sceneAssetPool';
import { type Kit, readKit } from '../pipelineGlb';
import type { DockWharfUniforms } from './dockWharf';
import type { AuthoredBlueprint } from './haulAuthored';
import { createStylizedMaterial } from './stylizedMaterial';

export const FOLIO_ORIGIN = new Vector3(0.72, 1.11, -2.44);
export const FOLIO_ANCHORS = {
  paper: [
    [-0.105, 0.0832123, 0.45090964],
    [0.225, 0.0832123, 0.45090964],
    [0.225, 0.01085902, 0.79130501],
    [-0.105, 0.01085902, 0.79130501],
  ],
  keep: [-0.048, 0.00755391, 0.86216635],
  release: [0.109, 0.007, 0.865],
  putBack: [0.06, 0.104, 0.401],
  stampContact: [0.153, 0.01836753, 0.77040952],
  stampHome: [-0.007, 0.01665024, 0.87227851],
} as const;
export async function loadHaulFolio(signal?: AbortSignal, pool?: SceneAssetPool): Promise<Kit> {
  return withSceneAssets(
    ['receiving-folio'],
    async ([bytes]) => {
      const kit = await readKit(bytes.buffer);
      signal?.throwIfAborted();
      const names = [
        'folio_body',
        'folio_paper',
        'folio_clip',
        'folio_keep',
        'folio_release',
        'folio_return',
        'folio_stamp',
      ];
      if (
        !kit.image ||
        kit.primitives.length !== names.length ||
        names.some((n) => kit.primitives.filter((p) => p.name === n).length !== 1)
      )
        throw Error('Invalid authored folio');
      return kit;
    },
    pool,
    signal,
  );
}
const clamp = (x: number) => Math.max(0, Math.min(1, x));
const smooth = (x: number) => {
  const t = clamp(x);
  return t * t * (3 - 2 * t);
};
export function createHaulFolio(u: DockWharfUniforms, b: AuthoredBlueprint, parent: Group) {
  const group = new Group();
  group.name = 'dock_haul_folio';
  group.position.copy(FOLIO_ORIGIN);
  parent.add(group);
  const cleanup: (() => void)[] = [b.dispose];
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    parent.remove(group);
    for (const fn of cleanup.reverse())
      try {
        fn();
      } catch (e) {
        console.warn('Folio teardown failed', e);
      }
  };
  try {
    const color = texture(b.atlas, uv()).rgb;
    const material = createStylizedMaterial({
      baseColor: color,
      roughness: 0.74,
      metalness: 0,
      marshMoss: false,
      worn: false,
      brushTex: u.brushTex,
      brushScale: 0.7,
      brushStrength: 0.025,
      uSunDir: u.uSunDir,
      uSkyHor: u.uSkyHor,
      uDay: u.uDay,
      rimStrength: 0.12,
      useVertexAo: true,
    });
    cleanup.push(() => material.dispose());
    // Paper is near-field rag stock, not the same saturated painterly timber shader.
    // Preserve the atlas grain and folded normals, with actual dock lights and a
    // restrained warm-neutral bounce so ink stays legible at dusk.
    const paperMat = new MeshStandardNodeMaterial({ roughness: 0.93, metalness: 0 });
    paperMat.colorNode = clampNode(color.mul(vec3(1.13, 1.18, 1.25)), vec3(0), vec3(1.2));
    paperMat.emissiveNode = color.mul(vec3(0.055, 0.058, 0.062));
    cleanup.push(() => paperMat.dispose());
    const pieces = new Map<string, Mesh>();
    for (const p of b.kit.primitives) {
      const g = new BufferGeometry();
      cleanup.push(() => g.dispose());
      g.name = p.name;
      g.setAttribute('position', new BufferAttribute(p.position, 3));
      g.setAttribute('normal', new BufferAttribute(p.normal, 3));
      g.setAttribute('uv', new BufferAttribute(p.uv, 2));
      g.setAttribute('aAo', new BufferAttribute(new Float32Array(p.position.length / 3).fill(1), 1));
      g.setIndex(new BufferAttribute(p.index, 1));
      g.computeBoundingBox();
      const mesh = new Mesh(g, p.name === 'folio_paper' ? paperMat : material);
      mesh.name = 'dock_' + p.name;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      pieces.set(p.name, mesh);
    }
    const need = (id: string) => {
      const mesh = pieces.get(id);
      if (!mesh) throw Error('Folio action anchors missing');
      return mesh;
    };
    const stamp = need('folio_stamp'),
      release = need('folio_release');
    // Real ink mark on the authored paper, hidden until durable Keep acknowledgement.
    const canvas = document.createElement('canvas');
    canvas.width = 384;
    canvas.height = 192;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.strokeStyle = '#843a24';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.ellipse(192, 96, 175, 78, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#843a24';
      ctx.font = 'bold 76px Georgia';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('KEPT', 192, 96);
    }
    const ink = new CanvasTexture(canvas);
    ink.colorSpace = SRGBColorSpace;
    cleanup.push(() => ink.dispose());
    const sealGeo = new PlaneGeometry(0.068, 0.032);
    cleanup.push(() => sealGeo.dispose());
    const sealMat = new MeshBasicNodeMaterial({ map: ink, transparent: true, depthWrite: false });
    cleanup.push(() => sealMat.dispose());
    const seal = new Mesh(sealGeo, sealMat);
    seal.name = 'dock_folio_seal';
    seal.rotation.x = -Math.PI / 2 + Math.PI / 15;
    seal.position.set(
      FOLIO_ANCHORS.stampContact[0],
      FOLIO_ANCHORS.stampContact[1] + 0.001,
      FOLIO_ANCHORS.stampContact[2],
    );
    seal.visible = false;
    group.add(seal);
    const from = new Vector3(...FOLIO_ANCHORS.stampHome),
      to = new Vector3(...FOLIO_ANCHORS.stampContact);
    const travel = to.clone().sub(from);
    function pose(fate: 'hold' | 'back' | null, t: number) {
      stamp.position.set(0, 0, 0);
      release.position.set(0, 0, 0);
      seal.visible = false;
      if (fate === 'hold') {
        const u = smooth(t / 0.23),
          v = smooth((t - 0.23) / 0.18),
          w = smooth((t - 0.62) / 0.25);
        stamp.position.copy(travel).multiplyScalar(u * (1 - w));
        stamp.position.y += 0.055 * u * (1 - v) + 0.055 * w * (1 - smooth((t - 0.85) / 0.15));
        seal.visible = t >= 0.4;
      } else if (fate === 'back') {
        release.position.z = 0.045 * Math.sin(Math.PI * smooth(t));
        release.position.y = 0.008 * Math.sin(Math.PI * smooth(t));
      }
    }
    return { group, pose, dispose };
  } catch (e) {
    dispose();
    throw e;
  }
}
