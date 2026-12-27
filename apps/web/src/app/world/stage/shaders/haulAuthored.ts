import { clamp, texture, uniform, uv, vec3 } from 'three/tsl';
import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  Texture,
  Vector3,
} from 'three/webgpu';
import type { HeldCatch } from '../../haulSession';
import { type SceneAssetPool, withSceneAssets } from '../engine/sceneAssetPool';
import { type Kit, readKit } from '../pipelineGlb';
import type { DockWharfUniforms } from './dockWharf';
import { createStylizedMaterial } from './stylizedMaterial';

export type HaulPresentation = HeldCatch & { band: 60 | 70 | 80 | 90 | null; title: string; company: string };
const sameOwner = (a: HeldCatch | null, b: HeldCatch | null) =>
  a === b || (!!a && !!b && a.jobId === b.jobId && a.occurrence === b.occurrence);
export type AuthoredBlueprint = { kit: Kit; atlas: Texture; dispose: () => void };
const origin = new Vector3(0.72, 1.11, -2.44);
const rest = new Vector3(0.06, 0.0755, 0.295);
const slots = [
  { pos: new Vector3(-0.22, 0.0215, -0.159), yaw: 0.105 },
  { pos: new Vector3(0.218, 0.0215, -0.169), yaw: -0.09 },
  { pos: new Vector3(-0.218, 0.0215, 0.068), yaw: -0.09 },
  { pos: new Vector3(0.218, 0.0215, 0.058), yaw: 0.073 },
] as const;
const offsets = { 60: 0.046115724, 70: 0.05675454, 80: 0.06147401, 90: 0.070934834 } as const;
const smooth = (t: number) => {
  const v = Math.max(0, Math.min(1, t));
  return v * v * (3 - 2 * v);
};
export async function loadAuthoredHaul(signal?: AbortSignal, pool?: SceneAssetPool): Promise<Kit> {
  // Same manifest-bounded verified byte lease as every scene asset. CPU decode only
  // before renderer admission; no ImageBitmap or Texture can escape abandoned boot.
  return withSceneAssets(
    ['receiving'],
    async ([bytes]) => {
      const kit = await readKit(bytes.buffer);
      signal?.throwIfAborted();
      if (!kit.image) throw Error('Missing receiving pigment atlas');
      return kit;
    },
    pool,
    signal,
  );
}
export async function prepareAuthoredHaul(
  kit: Kit,
  signal?: AbortSignal,
  lost: () => boolean = () => false,
): Promise<AuthoredBlueprint> {
  signal?.throwIfAborted();
  if (lost()) throw new DOMException('Scene renderer lost', 'AbortError');
  const image = kit.image;
  if (!image) throw Error('Missing receiving pigment atlas');
  const bitmap = await createImageBitmap(new Blob([image.bytes as BlobPart], { type: image.mimeType }));
  let atlas: Texture | null = null;
  let released = false;
  const dispose = () => {
    if (released) return;
    released = true;
    try {
      atlas?.dispose();
    } finally {
      bitmap.close();
    }
  };
  try {
    signal?.throwIfAborted();
    if (lost()) throw new DOMException('Scene renderer lost', 'AbortError');
    atlas = new Texture(bitmap);
    atlas.flipY = false;
    atlas.colorSpace = SRGBColorSpace;
    atlas.generateMipmaps = true;
    atlas.minFilter = LinearMipmapLinearFilter;
    atlas.magFilter = LinearFilter;
    atlas.anisotropy = 4;
    atlas.needsUpdate = true;
    return { kit, atlas, dispose };
  } catch (err) {
    dispose();
    throw err;
  }
}
export function createAuthoredHaul(u: DockWharfUniforms, blueprint: AuthoredBlueprint, group: Group) {
  const geo = new Map<string, BufferGeometry>();
  const disposals: (() => void)[] = [blueprint.dispose];
  const children = new Set(group.children);
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const child of [...group.children])
      if (!children.has(child) && /^dock_haul_|^dock_station_haul$|^haul-resolved-fish$/.test(child.name))
        group.remove(child);
    for (const clean of disposals.reverse())
      try {
        clean();
      } catch (error) {
        console.warn('Receiving resource cleanup failed', error);
      }
  };
  try {
    for (const p of blueprint.kit.primitives) {
      if (geo.has(p.name)) throw Error('Duplicate authored receiving primitive');
      const g = new BufferGeometry();
      disposals.push(() => g.dispose());
      g.name = p.name;
      g.setAttribute('position', new BufferAttribute(p.position, 3));
      g.setAttribute('normal', new BufferAttribute(p.normal, 3));
      g.setAttribute('uv', new BufferAttribute(p.uv, 2));
      g.setAttribute('aAo', new BufferAttribute(new Float32Array(p.position.length / 3).fill(1), 1));
      g.setIndex(new BufferAttribute(p.index, 1));
      g.computeBoundingBox();
      g.computeBoundingSphere();
      geo.set(p.name, g);
    }
    const needed = (name: string) => {
      const g = geo.get(name);
      if (!g) throw Error('Missing authored mesh ' + name);
      return g;
    };
    const base = texture(blueprint.atlas, uv()).rgb;
    const material = (roughness: number) =>
      createStylizedMaterial({
        baseColor: base,
        roughness,
        metalness: 0,
        marshMoss: false,
        worn: false,
        brushTex: u.brushTex,
        brushScale: 0.7,
        brushStrength: 0.04,
        uSunDir: u.uSunDir,
        uSkyHor: u.uSkyHor,
        uDay: u.uDay,
        rimStrength: 0.14,
        useVertexAo: true,
      });
    const wood = material(0.75);
    disposals.push(() => wood.dispose());
    // Fish skin has a different material response than worn timber: retain painted
    // pigment, receive the actual warm/cool dock key, faint wet sheen not plastic.
    const fishMat = new MeshStandardNodeMaterial({ roughness: 0.43, metalness: 0 });
    fishMat.colorNode = clamp(base.mul(vec3(1.15, 1.13, 1.12)), vec3(0), vec3(1.2));
    fishMat.emissiveNode = base.mul(0.035);

    disposals.push(() => fishMat.dispose());
    const neutral = createStylizedMaterial({
      baseColor: uniform(new Vector3(0.23, 0.28, 0.24)),
      roughness: 0.48,
      marshMoss: false,
      worn: false,
      brushTex: u.brushTex,
      uSunDir: u.uSunDir,
      uSkyHor: u.uSkyHor,
      uDay: u.uDay,
      rimStrength: 0.12,
      useVertexAo: true,
    });
    disposals.push(() => neutral.dispose());
    const bench = new Mesh(needed('haul_bench'), wood);
    bench.name = 'dock_station_haul';
    bench.position.copy(origin);
    bench.castShadow = true;
    bench.receiveShadow = true;
    group.add(bench);
    const roots = slots.map((s, i) => {
      const root = new Group();
      root.name = 'dock_haul_slot_' + (i + 1);
      root.position.copy(origin).add(s.pos);
      root.rotation.y = s.yaw;
      const cradle = new Mesh(needed('haul_cradle'), wood);
      cradle.name = 'dock_haul_cradle_' + (i + 1);
      cradle.castShadow = true;
      cradle.receiveShadow = true;
      root.add(cradle);
      const fish = new Mesh(needed('haul_grade_60'), neutral);
      fish.name = 'dock_fish_' + (i + 1);
      fish.position.y = offsets[60];
      fish.castShadow = true;
      fish.receiveShadow = true;
      root.add(fish);
      group.add(root);
      fish.visible = false;
      return {
        root,
        cradle,
        fish,
        progress: 0,
        band: null as HaulPresentation['band'],
        pendingBand: null as HaulPresentation['band'],
        owner: null as HeldCatch | null,
        pendingOwner: null as HeldCatch | null,
        retiredOwner: null as HeldCatch | null,
      };
    });
    // Actual horizontal paper surface at its calibrated authored location, no billboard.
    const canvas = document.createElement('canvas');
    canvas.width = 768;
    canvas.height = 360;
    const ctx = canvas.getContext('2d');
    const ink = new CanvasTexture(canvas);
    disposals.push(() => ink.dispose());
    ink.colorSpace = SRGBColorSpace;
    ink.minFilter = LinearFilter;
    ink.magFilter = LinearFilter;
    const paperGeo = new PlaneGeometry(0.205, 0.081);
    disposals.push(() => paperGeo.dispose());
    const paperMat = new MeshBasicNodeMaterial({ map: ink, transparent: true, depthWrite: false });
    disposals.push(() => paperMat.dispose());
    const label = new Mesh(paperGeo, paperMat);
    label.name = 'dock_haul_ink';
    label.rotation.x = -Math.PI / 2;
    label.position.copy(origin).add(new Vector3(-0.327, 0.072, 0.265));
    label.visible = false;
    group.add(label);
    let selected: number | null = null;
    let strange = false;
    let outcome: {
      mesh: Mesh;
      origin: Vector3;
      slot: number;
      fate: 'hold' | 'back';
      progress: number;
    } | null = null;
    let textKey = '';
    let lastLabel: HaulPresentation | undefined;
    const drawLabel = () => {
      if (!ctx || disposed) return;
      ctx.clearRect(0, 0, 768, 360);
      if (!lastLabel) {
        label.visible = false;
        ink.needsUpdate = true;
        return;
      }
      label.visible = true;
      ctx.fillStyle = '#203e3a';
      ctx.textBaseline = 'top';
      ctx.font = '600 82px ScrapPencil, Georgia, serif';
      const words = lastLabel.title.trim().split(/\s+/);
      const lines: string[] = [];
      let line = '';
      for (const word of words) {
        const next = line ? line + ' ' + word : word;
        if (line && ctx.measureText(next).width > 695) {
          lines.push(line);
          line = word;
        } else line = next;
      }
      if (line) lines.push(line);
      for (let i = 0; i < Math.min(2, lines.length); i++) ctx.fillText(lines[i], 30, 23 + i * 93, 695);
      ctx.font = '600 65px ScrapPencil, Georgia, serif';
      ctx.fillText(lastLabel.company, 30, 220, 695);
      ink.needsUpdate = true;
    };
    void document.fonts.load('600 82px ScrapPencil').then(drawLabel, () => undefined);
    const expose = (r: (typeof roots)[number], i: number) => {
      r.fish.visible = !!r.owner && sameOwner(r.owner, r.pendingOwner) && (!strange || i === 3);
    };
    const seat = (r: (typeof roots)[number], i: number) => {
      if (r.progress !== 0) return;
      r.owner = r.pendingOwner;
      if (r.band !== r.pendingBand) {
        const target = r.pendingBand;
        r.band = target;
        r.fish.geometry = needed('haul_grade_' + (target ?? 60));
        r.fish.material = target ? fishMat : neutral;
        r.fish.position.y = offsets[target ?? 60];
      }
      expose(r, i);
    };
    const setSlots = (
      occupied: readonly boolean[],
      next: number | null,
      presentation: readonly (HaulPresentation | null)[] = [],
    ) => {
      selected = next;
      roots.forEach((r, i) => {
        let token = occupied[i] ? (presentation[i] ?? null) : null;
        if (r.retiredOwner && token) {
          if (sameOwner(r.retiredOwner, token)) token = null;
          else r.retiredOwner = null;
        }
        r.pendingOwner = token ? { jobId: token.jobId, occurrence: token.occurrence } : null;
        r.pendingBand = token?.band ?? null;
        // Membership changed while moving: retire immediately; never let an old fish
        // carry a new occurrence's current revision. Empty cradle may return physically.
        if (!sameOwner(r.owner, r.pendingOwner)) r.owner = null;
        seat(r, i);
        expose(r, i);
      });
      const token = next === null ? null : presentation[next];
      const key = token ? JSON.stringify([token.jobId, token.occurrence, token.title, token.company]) : '';
      if (key !== textKey) {
        textKey = key;
        lastLabel = token ?? undefined;
        drawLabel();
      }
    };
    const beginOutcome = (owner: HeldCatch, fate: 'hold' | 'back') => {
      if (outcome || selected === null) return false;
      const r = roots[selected];
      if (!r || !r.fish.visible || !sameOwner(r.owner, owner)) return false;
      const mesh = new Mesh(r.fish.geometry, r.fish.material);
      mesh.name = 'haul-resolved-fish';
      mesh.position.copy(r.root.position).add(r.fish.position);
      mesh.rotation.copy(r.root.rotation);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      outcome = { mesh, origin: mesh.position.clone(), slot: selected, fate, progress: 0 };
      r.retiredOwner = { ...owner };
      r.owner = null;
      r.pendingOwner = null;
      r.fish.visible = false;
      return true;
    };
    const outcomeState = () => (outcome ? { fate: outcome.fate, progress: outcome.progress } : null);
    const update = (dt: number, still: boolean) => {
      if (outcome) {
        const o = outcome;
        o.progress = still ? 1 : Math.min(1, o.progress + Math.max(0, dt) / 1.15);
        const move = smooth(
          (o.progress - (o.fate === 'hold' ? 0.4 : 0.15)) / (o.fate === 'hold' ? 0.6 : 0.85),
        );
        o.mesh.position.copy(o.origin);
        const lift = smooth(move / 0.24),
          travel = smooth((move - 0.24) / 0.56),
          lower = smooth((move - 0.8) / 0.2);
        o.mesh.position.y += 0.17 * lift - (o.fate === 'back' ? 0.34 : 0) * lower;
        o.mesh.position.x += (o.fate === 'hold' ? -0.72 : 0) * travel;
        o.mesh.position.z += (o.fate === 'back' ? 1.03 : 0.28) * travel;
        if (o.progress >= 1) {
          group.remove(o.mesh);
          outcome = null;
        }
      }
      const returning = roots.some(
        (r, i) => r.progress > 0 && (i !== selected || !sameOwner(r.owner, r.pendingOwner)),
      );
      for (let i = 0; i < roots.length; i++) {
        const r = roots[i],
          s = slots[i];
        seat(r, i);
        const target =
          (outcome?.slot === i && outcome.progress < 0.62) ||
          (i === selected && !returning && r.owner !== null)
            ? 1
            : 0;
        r.progress = still
          ? target
          : Math.max(0, Math.min(1, r.progress + (target === 1 ? 1 : -1) * Math.max(0, dt) * 2.35));
        const t = r.progress,
          travel = smooth((t - 0.24) / 0.49);
        r.root.position.x = origin.x + s.pos.x + (rest.x - s.pos.x) * travel;
        r.root.position.z = origin.z + s.pos.z + (rest.z - s.pos.z) * travel;
        r.root.position.y =
          origin.y +
          (t < 0.24
            ? s.pos.y + 0.16 * smooth(t / 0.24)
            : t < 0.73
              ? s.pos.y + 0.16 + (rest.y + 0.1 - s.pos.y - 0.16) * travel
              : rest.y + 0.1 * (1 - smooth((t - 0.73) / 0.27)));
        r.root.rotation.y = s.yaw * (1 - travel);
        seat(r, i);
        expose(r, i);
      }
    };
    return {
      fishMeshes: roots.map((r) => r.fish),
      setSlots,
      beginOutcome,
      outcomeState,
      setStrange: (value: boolean) => {
        strange = value;
        roots.forEach(expose);
      },
      update,
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
