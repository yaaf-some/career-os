import manifest from '@career-os/assets/manifest.json';
import {
  attribute,
  clamp,
  cos,
  float,
  length,
  max,
  mix,
  mrt,
  positionLocal,
  pow,
  sin,
  smoothstep,
  uniform,
  uv,
  vec3,
} from 'three/tsl';
import {
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  CylinderGeometry,
  DoubleSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicNodeMaterial,
  PlaneGeometry,
  PointLight,
  SphereGeometry,
  type Texture,
  Vector3,
} from 'three/webgpu';
import type { HeldCatch } from '../../haulSession';
import { DOCK_BOLLARD_TIE, DOCK_DECK_Y, type DockStationId } from '../dockPose';
import { DOCK_RAIN_NEAR_Z } from '../engine/dockWeather';
import { type KitPart, type KitPiece, readKitPieces } from '../pipelineGlb';
import {
  type AuthoredBlueprint,
  createAuthoredHaul,
  type HaulPresentation,
  loadAuthoredHaul,
} from './haulAuthored';
import { createHaulFolio, loadHaulFolio } from './haulFolio';
import { createStylizedMaterial } from './stylizedMaterial';

/**
 * Sheltered Wheelhouse foreman's hut (`?wheelhouse=dock`), loaded from the Sculta + Hullyeah
 * studio GLB (`packages/assets/src/wheelhouse-dock/wheelhouse-dock.studio.mjs`, `ADR-051`).
 *
 * Dynamic live elements driven in Three.js:
 * - Anchors read straight from GLB `extras.waterline_anchor` (`bollard_tie`, `lamp_desk`,
 *   `lamp_wharf`, `mug_steam`, `drip_origin`, `coat_hook`)
 * - ONE big warm amber hero desk lamp pool (+ gentle wharf accent outside the hut)
 * - Hover/focus/tap warm amber highlight on `dock_station_desk`, `dock_station_haul`, `dock_station_board`
 * - In-place vertex-updated catenary mooring rope (zero per-frame TubeGeometry GC)
 * - Swaying mustard-ochre oilskin coat (`dock_coat`), steaming crimson mug wisps, dripping haul-box
 *   droplets into a subtle rippling puddle, live data counts (`fish_1..4`, `slip_1..5`, `stack_1..4`),
 *   and light slanted harbour rain strictly past the roof eaves
 */

export const WHEELHOUSE_DOCK_URL = `/models/${manifest.assets['wheelhouse-dock'].export.file.split('/').pop()}`;

export type DockCounts = {
  fish: number;
  kept: number;
  open: number;
};

export type DockWharfUniforms = {
  uLampColor: ReturnType<typeof uniform<'color'>>;
  uLampPower: ReturnType<typeof uniform<'float'>>;
  uDay: ReturnType<typeof uniform<'float'>>;
  uSunDir: ReturnType<typeof uniform<'vec3'>>;
  uSkyHor: ReturnType<typeof uniform<'color'>>;
  brushTex: Texture;
};

export type DockWharfRig = {
  group: Group;
  setMoored: (moored: boolean) => void;
  setHover: (station: DockStationId | null) => void;
  setCounts: (counts: DockCounts) => void;
  setHaulSlots: (
    slots: readonly boolean[],
    selected: number | null,
    presentation?: readonly (HaulPresentation | null)[],
  ) => void;
  setStrange: (strange: boolean) => void;
  hasFolio: () => boolean;
  beginHaulOutcome: (owner: HeldCatch, fate: 'hold' | 'back') => boolean;
  haulOutcomeActive: () => boolean;
  haulOutcomeState: () => { fate: 'hold' | 'back'; progress: number } | null;
  update: (
    seconds: number,
    dt: number,
    bowX: number,
    bowY: number,
    bowZ: number,
    boatY: number,
    dayMix: number,
    lampPower: number,
    still: boolean,
    rain: number,
    lightning?: number,
  ) => void;
  weatherDiagnostics: () => {
    moored: boolean;
    rainVisible: boolean;
    rainStrength: number;
    rainNearZ: number;
    lightningVisible: boolean;
    haulWet: boolean;
  };
  dispose: () => void;
};

const toGeo = (part: KitPart): BufferGeometry => {
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(part.position, 3));
  geo.setAttribute('normal', new BufferAttribute(part.normal, 3));
  geo.setAttribute('color', new BufferAttribute(part.paint, 3));
  geo.setAttribute('aAo', new BufferAttribute(part.ao, 1));
  geo.setIndex(new BufferAttribute(part.index, 1));
  return geo;
};

/** Builds a fixed-topology tube mesh whose vertices update strictly in-place (zero GC churn). */
function createDynamicRope(radialSegs: number, tubularSegs: number) {
  const rings = tubularSegs + 1;
  const cols = radialSegs + 1;
  const positions = new Float32Array(rings * cols * 3);
  const normals = new Float32Array(rings * cols * 3);
  const indices: number[] = [];
  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * cols + j;
      const b = (i + 1) * cols + j;
      const c = (i + 1) * cols + j + 1;
      const d = i * cols + j + 1;
      indices.push(a, b, d, b, c, d);
    }
  }
  const geo = new BufferGeometry();
  const posAttr = new BufferAttribute(positions, 3);
  const nrmAttr = new BufferAttribute(normals, 3);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('normal', nrmAttr);
  geo.setIndex(indices);

  const curvePts = Array.from({ length: 10 }, () => new Vector3());
  const pTmp = new Vector3();
  const pNext = new Vector3();
  const pPrev = new Vector3();
  const tang = new Vector3();
  const n1 = new Vector3();
  const n2 = new Vector3();
  const up = new Vector3(0, 1, 0);
  const altUp = new Vector3(1, 0, 0);

  const update = (
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    sag: number,
    r = 0.028,
  ) => {
    for (let k = 0; k < curvePts.length; k++) {
      const t = k / (curvePts.length - 1);
      curvePts[k].set(
        x0 + (x1 - x0) * t,
        y0 + (y1 - y0) * t - Math.sin(t * Math.PI) * sag,
        z0 + (z1 - z0) * t,
      );
    }
    const curve = new CatmullRomCurve3(curvePts);
    for (let i = 0; i < rings; i++) {
      const t = i / tubularSegs;
      curve.getPoint(t, pTmp);
      curve.getPoint(Math.min(1, t + 0.03), pNext);
      curve.getPoint(Math.max(0, t - 0.03), pPrev);
      tang.subVectors(pNext, pPrev).normalize();
      n1.crossVectors(tang, Math.abs(tang.y) < 0.9 ? up : altUp).normalize();
      n2.crossVectors(tang, n1).normalize();
      for (let j = 0; j < cols; j++) {
        const ang = (j / radialSegs) * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const nx = n1.x * ca + n2.x * sa;
        const ny = n1.y * ca + n2.y * sa;
        const nz = n1.z * ca + n2.z * sa;
        const vi = (i * cols + j) * 3;
        positions[vi] = pTmp.x + nx * r;
        positions[vi + 1] = pTmp.y + ny * r;
        positions[vi + 2] = pTmp.z + nz * r;
        normals[vi] = nx;
        normals[vi + 1] = ny;
        normals[vi + 2] = nz;
      }
    }
    posAttr.needsUpdate = true;
    nrmAttr.needsUpdate = true;
  };

  return { geo, update };
}

type DockBlueprint = {
  pieces: Map<string, KitPiece>;
  anchors: Map<string, [number, number, number]>;
  authored?: Awaited<ReturnType<typeof loadAuthoredHaul>>;
  folio?: Awaited<ReturnType<typeof loadHaulFolio>>;
};

export async function loadDockBlueprint(signal?: AbortSignal): Promise<DockBlueprint> {
  try {
    const res = await fetch(WHEELHOUSE_DOCK_URL, { signal });
    if (!res.ok) throw new Error('Wharf request failed: ' + res.status);
    const pieces = await readKitPieces(await res.arrayBuffer());
    signal?.throwIfAborted();
    for (const name of ['dock_shell', 'dock_station_desk', 'dock_station_board', 'dock_station_haul']) {
      const paint = pieces.get(name)?.parts.paint;
      if (!paint || paint.index.length === 0) throw new Error('Missing wharf geometry: ' + name);
    }
    const anchors = new Map<string, [number, number, number]>();
    for (const piece of pieces.values()) {
      for (const [k, v] of Object.entries(piece.anchors)) anchors.set(k, v);
    }
    for (const name of [
      'bollard_tie',
      'lamp_desk',
      'lamp_wharf',
      'mug_steam',
      'drip_origin',
      'coat_hook',
      'specimen_jar',
    ]) {
      if (!anchors.get(name)?.every(Number.isFinite)) throw new Error('Missing wharf anchor: ' + name);
    }
    const authored = import.meta.env.VITE_HAUL_ART === 'true' ? await loadAuthoredHaul(signal) : undefined;
    const folio = authored ? await loadHaulFolio(signal) : undefined;
    return { pieces, anchors, authored, folio };
  } catch (err) {
    if (!signal?.aborted) console.warn('wheelhouse dock GLB did not load', err);
    throw err;
  }
}

export function createDockWharf(
  u: DockWharfUniforms,
  blueprint: Omit<DockBlueprint, 'authored' | 'folio'> & {
    authored?: AuthoredBlueprint;
    folio?: AuthoredBlueprint;
  },
): DockWharfRig | null {
  const geos: BufferGeometry[] = [];
  const mats: { dispose: () => void }[] = [];
  let authored: ReturnType<typeof createAuthoredHaul> | null = null;
  let folio: ReturnType<typeof createHaulFolio> | null = null;
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    const cleanups = [
      () => folio?.dispose(),
      () => blueprint.folio?.dispose(),
      () => authored?.dispose(),
      () => blueprint.authored?.dispose(),
      ...geos.map((g) => () => g.dispose()),
      ...mats.map((m) => () => m.dispose()),
    ];
    for (const cleanup of cleanups)
      try {
        cleanup();
      } catch (error) {
        console.warn('Dock resource cleanup failed', error);
      }
  };
  try {
    const { pieces, anchors } = blueprint;
    const anchorOr = (name: string, fallback: readonly [number, number, number]): [number, number, number] =>
      anchors.get(name) ?? [fallback[0], fallback[1], fallback[2]];

    const bollardTie = anchorOr('bollard_tie', DOCK_BOLLARD_TIE);
    const lampDeskAt = anchorOr('lamp_desk', [-0.54, DOCK_DECK_Y + 0.96, -2.78]);
    const lampWharfAt = anchorOr('lamp_wharf', [-2.52, DOCK_DECK_Y + 1.85, -3.48]);
    const mugSteamAt = anchorOr('mug_steam', [-0.02, DOCK_DECK_Y + 0.84, -2.53]);
    const dripAt = anchorOr('drip_origin', [0.82, DOCK_DECK_Y + 0.42, -2.2]);
    const coatHookAt = anchorOr('coat_hook', [2.42, 2.16, -3.38]);
    const jarAt = anchorOr('specimen_jar', [0.02, DOCK_DECK_Y + 0.86, -2.85]);

    const group = new Group();
    group.name = 'wheelhouse-dock-wharf';

    const makePaintedMat = (hoverAmount?: { value: number }) => {
      const mat = createStylizedMaterial({
        marshMoss: false,
        worn: false,
        baseColor: attribute('color', 'vec3'),
        roughness: 0.86,
        metalness: 0,
        brushTex: u.brushTex,
        brushScale: 0.65,
        brushStrength: 0.08,
        uSunDir: u.uSunDir,
        uSkyHor: u.uSkyHor,
        uDay: u.uDay,
        rimStrength: 0.28,
        useVertexAo: true,
      });
      if (hoverAmount) {
        mat.emissive.set(0xf5a638);
        mat.emissiveIntensity = 0;
      }
      mats.push(mat);
      return mat;
    };

    const staticMat = makePaintedMat();
    const deskHover = { value: 0 };
    const haulHover = { value: 0 };
    const boardHover = { value: 0 };
    const deskMat = makePaintedMat(deskHover);
    const haulMat = makePaintedMat(haulHover);
    const boardMat = makePaintedMat(boardHover);

    // Wet glossy tentacle material with base-pinned TSL sway + occasional tip twitch (0 extra draw calls!)
    const uTentacleTime = uniform(0);
    const tentacleMat = createStylizedMaterial({
      marshMoss: false,
      worn: false,
      baseColor: attribute('color', 'vec3'),
      roughness: 0.2,
      metalness: 0.1,
      brushTex: u.brushTex,
      brushScale: 0.8,
      brushStrength: 0.06,
      uSunDir: u.uSunDir,
      uSkyHor: u.uSkyHor,
      uDay: u.uDay,
      rimStrength: 0.54,
      useVertexAo: true,
    });
    const tH = clamp(positionLocal.y.sub(float(1.08)).div(float(0.84)), float(0), float(1));
    const tBend = tH.mul(tH);
    const tSwayX = sin(uTentacleTime.mul(0.95)).mul(0.14).mul(tBend);
    const tSwayY = sin(uTentacleTime.mul(0.8)).mul(0.04).mul(tBend);
    const tSwayZ = cos(uTentacleTime.mul(0.75)).mul(0.065).mul(tBend);
    const tTwitchEnv = pow(
      max(float(0), sin(uTentacleTime.mul(0.82).add(sin(uTentacleTime.mul(0.35)).mul(1.2)))),
      float(10),
    );
    const tTwitch = smoothstep(float(0.48), float(1.0), tH)
      .mul(tTwitchEnv)
      .mul(sin(uTentacleTime.mul(28.0)))
      .mul(0.085);
    tentacleMat.positionNode = positionLocal.add(vec3(tSwayX.add(tTwitch), tSwayY, tSwayZ));
    mats.push(tentacleMat);

    // Per-fish wet material with TSL eye-blink (unique yellow `#f7f56c`), jaw open/close, and tail flick (0 extra draws!)
    const strangeFishBlink = [uniform(0), uniform(0), uniform(0)];
    const strangeFishTail = [uniform(0), uniform(0), uniform(0)];
    const strangeFishJaw = [uniform(0), uniform(0), uniform(0)];
    const strangeFishMats = [0, 1, 2].map((i) => {
      const vCol = attribute('color', 'vec3');
      const isYellow = smoothstep(float(0.58), float(0.8), vCol.r)
        .mul(smoothstep(float(0.58), float(0.8), vCol.g))
        .mul(smoothstep(float(0.54), float(0.28), vCol.b));
      // Keep angler's forward glowing lure bulb (`positionLocal.x > 0.145`) lit steady while eyes blink shut dark!
      const isEye =
        i === 0 ? isYellow.mul(smoothstep(float(0.145), float(0.115), positionLocal.x)) : isYellow;
      const fishBase = mix(vCol, vec3(0.05, 0.04, 0.05), isEye.mul(strangeFishBlink[i]));
      const fMat = createStylizedMaterial({
        marshMoss: false,
        worn: false,
        baseColor: fishBase,
        roughness: 0.34,
        metalness: 0.04,
        brushTex: u.brushTex,
        brushScale: 0.9,
        brushStrength: 0.05,
        uSunDir: u.uSunDir,
        uSkyHor: u.uSkyHor,
        uDay: u.uDay,
        rimStrength: 0.38,
        useVertexAo: true,
      });
      fMat.emissive.set(0xf5a638);
      fMat.emissiveIntensity = 0;
      // Tail flick region (`x < -0.02`, strongest at tail tip)
      const tailMask = smoothstep(float(-0.01), float(-0.18), positionLocal.x);
      const tailDY = tailMask.mul(strangeFishTail[i]).mul(0.075);
      const tailDZ = tailMask.mul(strangeFishTail[i]).mul(0.045);
      // Lower-jaw open/close region (`x > 0` snout & `z > 0.005` front-lower jaw, hinged at cheek!)
      const jawMask =
        i === 0
          ? smoothstep(float(-0.01), float(0.14), positionLocal.x).mul(
              smoothstep(float(0.006), float(0.05), positionLocal.z),
            )
          : float(0);
      const jawDY = jawMask.mul(strangeFishJaw[i]).mul(-0.036);
      const jawDZ = jawMask.mul(strangeFishJaw[i]).mul(0.052);
      fMat.positionNode = positionLocal.add(vec3(float(0), tailDY.add(jawDY), tailDZ.add(jawDZ)));
      mats.push(fMat);
      return fMat;
    });
    const strangeFishBases: Vector3[] = [new Vector3(), new Vector3(), new Vector3()];

    // Bright warm gas-lamp mantle core (selective HDR bloom, always legible on iPhone!)
    const dayFade = clamp(
      float(1).sub(clamp(u.uDay.sub(0.6).div(0.38), float(0), float(1))),
      float(0.38),
      float(1),
    );
    const glowMat = new MeshBasicNodeMaterial();
    const glowEmit = u.uLampColor.rgb
      .mul(vec3(1.32, 0.86, 0.42))
      .mul(u.uLampPower)
      .mul(2.35)
      .mul(dayFade);
    glowMat.colorNode = mix(vec3(1.0, 0.9, 0.68), vec3(1.0, 0.94, 0.76), dayFade);
    glowMat.mrtNode = mrt({ emissive: glowEmit });
    mats.push(glowMat);

    // Track data-driven & calm/strange pieces (all strange pieces default hidden until toggled!)
    const fishMeshes: Mesh[] = [];
    const strangeFishMeshes: Mesh[] = [];
    const slipMeshes: Mesh[] = [];
    const stackMeshes: Mesh[] = [];
    const strangeMeshes: Mesh[] = [];
    const coatPivot = new Group();
    coatPivot.position.set(coatHookAt[0], coatHookAt[1], coatHookAt[2]);
    group.add(coatPivot);

    const pickMat = (name: string) => {
      if (name === 'dock_station_desk' || name.startsWith('dock_stack_')) return deskMat;
      if (name === 'dock_station_haul' || /^dock_fish_[1-4]$/.test(name)) return haulMat;
      if (name === 'dock_station_board' || name.startsWith('dock_slip_')) return boardMat;
      if (name === 'dock_tentacle') return tentacleMat;
      return staticMat;
    };

    for (const [name, piece] of pieces.entries()) {
      if (blueprint.authored && (name === 'dock_station_haul' || /^dock_fish_[1-4]$/.test(name))) continue;
      const paint = piece.parts.paint;
      if (paint) {
        const g = toGeo(paint);
        geos.push(g);
        const sFishIdx =
          name === 'dock_fish_strange_a'
            ? 0
            : name === 'dock_fish_strange_b'
              ? 1
              : name === 'dock_fish_strange_c'
                ? 2
                : -1;
        const m = new Mesh(g, sFishIdx >= 0 ? strangeFishMats[sFishIdx] : pickMat(name));
        m.name = name;
        m.castShadow = true;
        m.receiveShadow = true;
        if (name === 'dock_coat') {
          g.translate(-coatHookAt[0], -coatHookAt[1], -coatHookAt[2]);
          coatPivot.add(m);
        } else {
          group.add(m);
          if (sFishIdx >= 0) {
            g.computeBoundingBox();
            if (g.boundingBox) {
              g.boundingBox.getCenter(strangeFishBases[sFishIdx]);
              g.translate(
                -strangeFishBases[sFishIdx].x,
                -strangeFishBases[sFishIdx].y,
                -strangeFishBases[sFishIdx].z,
              );
              m.position.copy(strangeFishBases[sFishIdx]);
            }
            strangeFishMeshes[sFishIdx] = m;
            m.visible = false;
          } else if (name === 'dock_tentacle' || name === 'dock_ichor') {
            strangeMeshes.push(m);
            m.visible = false;
          } else if (name.startsWith('dock_fish_')) {
            const idx = Number.parseInt(name.slice('dock_fish_'.length), 10) - 1;
            fishMeshes[idx] = m;
          } else if (name.startsWith('dock_slip_')) {
            const idx = Number.parseInt(name.slice('dock_slip_'.length), 10) - 1;
            slipMeshes[idx] = m;
          } else if (name.startsWith('dock_stack_')) {
            const idx = Number.parseInt(name.slice('dock_stack_'.length), 10) - 1;
            stackMeshes[idx] = m;
          }
        }
      }
      const glow = piece.parts.glow;
      if (glow) {
        const g = toGeo(glow);
        geos.push(g);
        const glowMesh = new Mesh(g, glowMat);
        glowMesh.name = name + '_glow';
        group.add(glowMesh);
      }
    }

    // --- 1. Cozy Warm Amber Pool Around the Desk Lamp + Lifted Cold Shadows Beyond ---
    const deskLight = new PointLight(0xf79d32, 9.8, 6.8, 1.62);
    deskLight.position.set(lampDeskAt[0] + 0.08, lampDeskAt[1] + 0.24, lampDeskAt[2] + 0.24);
    const deskWallFill = new PointLight(0x8cbcd4, 2.2, 8.2, 1.45);
    deskWallFill.position.set(1.25, 2.08, -1.9);
    const wharfLight = new PointLight(0xf09a32, 4.2, 7.8, 1.55);
    wharfLight.position.set(lampWharfAt[0] + 0.12, lampWharfAt[1] + 0.12, lampWharfAt[2] - 0.18);
    group.add(deskLight, deskWallFill, wharfLight);

    // --- 2. In-Place Wet Dark Catenary Mooring Rope (Zero Per-Frame GC) ---
    const ropeMat = createStylizedMaterial({
      marshMoss: false,
      worn: false,
      baseColor: 0x4c3d28,
      roughness: 0.46,
      brushTex: u.brushTex,
      brushScale: 0.9,
      uSunDir: u.uSunDir,
      uSkyHor: u.uSkyHor,
      uDay: u.uDay,
      rimStrength: 0.3,
    });
    mats.push(ropeMat);
    authored = blueprint.authored ? createAuthoredHaul(u, blueprint.authored, group) : null;
    if (authored) fishMeshes.push(...authored.fishMeshes);
    folio = blueprint.folio ? createHaulFolio(u, blueprint.folio, group) : null;
    const rope = createDynamicRope(6, 12);
    geos.push(rope.geo);
    const mooringRope = new Mesh(rope.geo, ropeMat);
    mooringRope.castShadow = true;
    group.add(mooringRope);

    // --- 3. Steaming Crimson Mug Wisps (soft radial-fade planes — zero hard edges!) ---
    const steamGeo = new PlaneGeometry(0.11, 0.11);
    geos.push(steamGeo);
    const steamMask = pow(smoothstep(float(1.0), float(0.0), length(uv().sub(0.5)).mul(2.0)), float(2.0));
    const steamMat = new MeshBasicNodeMaterial({
      color: 0xf5ead2,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    });
    steamMat.opacityNode = steamMask.mul(float(0.15));
    mats.push(steamMat);
    const steamWisps = Array.from({ length: 3 }, () => {
      const mesh = new Mesh(steamGeo, steamMat);
      mesh.position.set(mugSteamAt[0], mugSteamAt[1], mugSteamAt[2]);
      group.add(mesh);
      return mesh;
    });

    // --- 4. Dripping Haul Box Droplet (subtle translucent meltwater drip) + Rippling Dark Wet Spot Below ---
    const dropGeo = new SphereGeometry(0.009, 5, 4);
    dropGeo.scale(0.85, 1.5, 0.85);
    geos.push(dropGeo);
    const dropMat = new MeshBasicNodeMaterial({ color: 0x7cb6c6, transparent: true, opacity: 0.44 });
    mats.push(dropMat);
    const droplet = new Mesh(dropGeo, dropMat);
    droplet.position.set(dripAt[0], dripAt[1], dripAt[2]);
    group.add(droplet);

    const puddleGeo = new PlaneGeometry(0.32, 0.24);
    puddleGeo.rotateX(-Math.PI / 2);
    geos.push(puddleGeo);
    const puddleMat = new MeshBasicNodeMaterial({
      color: 0x16313b,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    mats.push(puddleMat);
    const dripSpot = new Mesh(puddleGeo, puddleMat);
    dripSpot.position.set(dripAt[0], DOCK_DECK_Y + 0.008, dripAt[2]);
    group.add(dripSpot);

    const rippleGeo = new PlaneGeometry(0.18, 0.18);
    rippleGeo.rotateX(-Math.PI / 2);
    geos.push(rippleGeo);
    const rippleMat = new MeshBasicNodeMaterial({
      color: 0x8ad0e0,
      transparent: true,
      opacity: 0.35,
      depthWrite: false,
      side: DoubleSide,
    });
    mats.push(rippleMat);
    const dripRipple = new Mesh(rippleGeo, rippleMat);
    dripRipple.position.set(dripAt[0], DOCK_DECK_Y + 0.012, dripAt[2]);
    group.add(dripRipple);

    // --- 5. Light Slanted Harbour Rain STRICTLY Past the Eaves (`z < -4.2`, clearly legible, no grey wash!) ---
    const rainCount = 88;
    const uRainStrength = uniform(0);
    const rainGeo = new PlaneGeometry(0.0085, 0.9);
    geos.push(rainGeo);
    const rainTaper = pow(
      smoothstep(float(0.0), float(0.28), uv().y).mul(smoothstep(float(1.0), float(0.18), uv().y)),
      float(1.15),
    );
    const rainMat = new MeshBasicNodeMaterial({
      color: 0xd0e9f5,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
    });
    rainMat.opacityNode = rainTaper.mul(uRainStrength.mul(0.34));
    mats.push(rainMat);
    const rainMesh = new InstancedMesh(rainGeo, rainMat, rainCount);
    rainMesh.frustumCulled = false;
    const rainSeeds = Array.from({ length: rainCount }, (_, i) => ({
      x: -4.6 + ((i * 73) % 100) * 0.084,
      z: DOCK_RAIN_NEAR_Z - ((i * 41) % 100) * 0.056,
      phase: (i * 0.37) % 1,
      speed: 1.45 + ((i * 19) % 10) * 0.08,
    }));
    const rainNearZ = Math.max(...rainSeeds.map((seed) => seed.z));
    const rainMat4 = new Matrix4();
    const rainTilt = new Matrix4().makeRotationZ(0.21);
    group.add(rainMesh);

    // --- 6. Transparent Glass Specimen Jar (calm empty glass by default; watching eye on `&strange=1`!) ---
    const jarGroup = new Group();
    jarGroup.name = 'dock-specimen-jar';
    jarGroup.position.set(jarAt[0], jarAt[1], jarAt[2]);
    const watcherGroup = new Group();
    watcherGroup.name = 'dock-jar-watcher';
    watcherGroup.visible = false;
    const coilMat = new MeshBasicNodeMaterial({ color: 0x3b7a62 });
    const eyeWhiteMat = new MeshBasicNodeMaterial({ color: 0xf4f0dc });
    const irisMat = new MeshBasicNodeMaterial({ color: 0xdcf064 });
    const pupilMat = new MeshBasicNodeMaterial({ color: 0x0d090a });
    const liquidMat = new MeshBasicNodeMaterial({
      color: 0x5ed69c,
      transparent: true,
      opacity: 0.2,
      depthWrite: false,
    });
    const glassMat = new MeshBasicNodeMaterial({
      color: 0xc2f5e2,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      side: DoubleSide,
    });
    const glintMat = new MeshBasicNodeMaterial({
      color: 0xf6fffb,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    });
    mats.push(coilMat, eyeWhiteMat, irisMat, pupilMat, liquidMat, glassMat, glintMat);

    const gBody = new SphereGeometry(0.044, 8, 6);
    geos.push(gBody);
    const eyeBall = new Mesh(gBody, eyeWhiteMat);
    eyeBall.position.set(0, 0.014, 0.0);
    watcherGroup.add(eyeBall);

    const gIris = new SphereGeometry(0.025, 7, 5);
    gIris.scale(0.92, 0.96, 0.4);
    geos.push(gIris);
    const iris = new Mesh(gIris, irisMat);
    iris.position.set(0, 0.014, 0.039);
    watcherGroup.add(iris);

    const gPupil = new SphereGeometry(0.014, 6, 4);
    gPupil.scale(0.45, 1.38, 0.35);
    geos.push(gPupil);
    const pupil = new Mesh(gPupil, pupilMat);
    pupil.position.set(0, 0.014, 0.048);
    watcherGroup.add(pupil);

    // Two tiny dark coiled appendages hanging beneath the watching eye
    const gTail = new CylinderGeometry(0.008, 0.018, 0.088, 6);
    geos.push(gTail);
    const tL = new Mesh(gTail, coilMat);
    tL.position.set(-0.022, -0.056, 0.0);
    tL.rotation.z = 0.28;
    const tR = new Mesh(gTail, coilMat);
    tR.position.set(0.024, -0.058, 0.008);
    tR.rotation.z = -0.32;
    watcherGroup.add(tL, tR);
    jarGroup.add(watcherGroup);

    // Translucent seafoam liquid + clear glass jar wall + vertical specular highlight strip (always visible!)
    const gLiq = new CylinderGeometry(0.068, 0.068, 0.22, 12);
    geos.push(gLiq);
    const liq = new Mesh(gLiq, liquidMat);
    liq.position.set(0, -0.008, 0);
    jarGroup.add(liq);

    const gWall = new CylinderGeometry(0.075, 0.075, 0.265, 14, 1, true);
    geos.push(gWall);
    jarGroup.add(new Mesh(gWall, glassMat));

    const gGlint = new PlaneGeometry(0.014, 0.21);
    geos.push(gGlint);
    const glint = new Mesh(gGlint, glintMat);
    glint.position.set(-0.046, 0.008, 0.062);
    glint.rotation.y = -0.58;
    jarGroup.add(glint);
    group.add(jarGroup);

    // --- 7. Storm Lightning Bolt & Cold Sky Flash (NO creature in the harbor!) ---
    const flashBackGeo = new PlaneGeometry(48, 28);
    geos.push(flashBackGeo);
    const flashBackMask = pow(
      smoothstep(float(1.0), float(0.0), length(uv().sub(0.5)).mul(1.85)),
      float(1.35),
    );
    const flashBackMat = new MeshBasicNodeMaterial({
      color: 0xaed6ff,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false,
    });
    flashBackMat.opacityNode = flashBackMask.mul(float(0.76));
    mats.push(flashBackMat);
    const flashBack = new Mesh(flashBackGeo, flashBackMat);
    flashBack.position.set(1.2, 8.8, -40.0);
    flashBack.visible = false;
    group.add(flashBack);

    const boltMat = new MeshBasicNodeMaterial({
      color: 0xf4faff,
      transparent: true,
      opacity: 0.96,
      fog: false,
      depthWrite: false,
    });
    mats.push(boltMat);
    const boltGroup = new Group();
    boltGroup.position.set(1.4, 0.2, -37.0);
    const boltSegs: [number, number, number, number, number][] = [
      [1.2, 16.0, 0.34, 0.22, 4.9],
      [0.05, 12.2, 0.3, -0.32, 4.9],
      [0.85, 8.6, 0.26, 0.26, 4.9],
      [-0.05, 5.2, 0.2, -0.22, 4.8],
      [-1.35, 10.6, 0.16, 0.62, 4.2],
      [2.05, 10.0, 0.16, -0.58, 4.2],
    ];
    for (const [bx, by, bw, br, bh] of boltSegs) {
      const bg = new PlaneGeometry(bw, bh);
      geos.push(bg);
      const bm = new Mesh(bg, boltMat);
      bm.position.set(bx, by, 0);
      bm.rotation.z = br;
      boltGroup.add(bm);
    }
    boltGroup.visible = false;
    group.add(boltGroup);

    let hoverStation: DockStationId | null = null;
    let lastRopeKey = '';
    let isStrange = false;
    let physicalSlots: readonly boolean[] | null = null;
    let liftedSlot: number | null = null;
    let lastCounts: DockCounts = { fish: 0, kept: 0, open: 0 };

    const applyVisibility = () => {
      const fishCount = Math.max(0, Math.min(4, lastCounts.fish));
      if (!authored)
        fishMeshes.forEach((m, i) => {
          if (m)
            m.visible = (i < 3 ? !isStrange : true) && (physicalSlots ? !!physicalSlots[i] : i < fishCount);
        });
      strangeFishMeshes.forEach((m, i) => {
        if (m) m.visible = isStrange && i < fishCount;
      });
      for (const m of strangeMeshes) m.visible = isStrange;
      watcherGroup.visible = isStrange;
      slipMeshes.forEach((m, i) => {
        if (m) m.visible = i < Math.max(0, Math.min(5, lastCounts.open));
      });
      stackMeshes.forEach((m, i) => {
        if (m) m.visible = i < Math.max(0, Math.min(4, lastCounts.kept));
      });
    };
    applyVisibility();

    return {
      group,
      setMoored: (moored) => {
        mooringRope.visible = moored;
      },
      setHover: (station) => {
        hoverStation = station;
      },
      setCounts: (counts) => {
        lastCounts = counts;
        applyVisibility();
      },
      setHaulSlots: (slots, selected, presentation) => {
        authored?.setSlots(slots, selected, presentation);
        physicalSlots = slots;
        liftedSlot = selected;
        applyVisibility();
      },
      hasFolio: () => !!folio,
      beginHaulOutcome: (owner, fate) => authored?.beginOutcome(owner, fate) ?? false,
      haulOutcomeActive: () => !!authored?.outcomeState(),
      haulOutcomeState: () => authored?.outcomeState() ?? null,
      setStrange: (strange) => {
        isStrange = strange;
        authored?.setStrange(strange);
        applyVisibility();
      },
      weatherDiagnostics: () => ({
        moored: mooringRope.visible,
        rainVisible: rainMesh.visible,
        rainStrength: uRainStrength.value,
        rainNearZ,
        lightningVisible: flashBack.visible || boltGroup.visible,
        haulWet: dripSpot.visible || droplet.visible || dripRipple.visible,
      }),
      update: (seconds, dt, bowX, bowY, bowZ, boatY, dayMix, lampPower, still, rain, lightning = 0) => {
        authored?.update(dt, still);
        const action = authored?.outcomeState();
        folio?.pose(action?.fate ?? null, action?.progress ?? 0);
        if (!authored)
          for (let i = 0; i < fishMeshes.length; i++) {
            const fish = fishMeshes[i];
            if (!fish) continue;
            const target = i === liftedSlot ? 0.11 : 0;
            fish.position.y += (target - fish.position.y) * (still || dt <= 0 ? 1 : Math.min(1, dt * 12));
          }
        const nightGlow = Math.max(0.36, 1 - dayMix * 0.52);
        const flick = still ? 1 : 0.94 + 0.04 * Math.sin(seconds * 6.3) + 0.02 * Math.sin(seconds * 15.1);
        deskLight.color.copy(u.uLampColor.value);
        deskWallFill.color.setHex(lightning > 0.1 ? 0xaad2f5 : 0x8cbcd4);
        wharfLight.color.copy(u.uLampColor.value);
        deskLight.intensity = 9.8 * nightGlow * lampPower * flick;
        deskWallFill.intensity = (2.2 + lightning * 2.1) * nightGlow * (0.98 + 0.02 * flick);
        wharfLight.intensity = 4.2 * nightGlow * lampPower * flick;

        // Living animations ONLY when `&strange=1` and NOT reduced-motion (`still`)!
        const liveStrange = isStrange && !still;
        uTentacleTime.value = liveStrange ? seconds : 0;

        // Per-fish independent unsettling motion: visible jaw open/close, tail flick, slow long blink, damped flop!
        // [tailPeriod, tailPhase, blinkPeriod, blinkPhase, breatheRate, jawPeriod]
        const fishSpecs: [number, number, number, number, number, number][] = [
          [4.2, 0.4, 3.8, 0.8, 1.35, 3.4], // A: angler — slow jaw open/close, tail flick, long blink
          [5.4, 2.1, 4.9, 2.4, 1.1, 4.6], // B: eel-cod
          [4.6, 3.3, 4.3, 1.5, 1.55, 3.9], // C: crab-leg cod
        ];
        for (let i = 0; i < 3; i++) {
          const fm = strangeFishMeshes[i];
          const base = strangeFishBases[i];
          if (!fm) continue;
          if (!liveStrange) {
            fm.position.copy(base);
            fm.rotation.set(0, 0, 0);
            fm.scale.set(1, 1, 1);
            strangeFishBlink[i].value = 0;
            strangeFishTail[i].value = 0;
            strangeFishJaw[i].value = 0;
            continue;
          }
          const [tPer, tPhase, bPer, bPhase, rRate, jPer] = fishSpecs[i];
          // Slow unsettling tail flick: clean double-swish settling calmly back onto the ice
          const tp = (seconds + tPhase) % tPer;
          const tail = tp < 1.15 ? Math.sin((tp / 1.15) * Math.PI * 2.5) * (1 - tp / 1.15) ** 1.35 : 0;
          // Long noticeable slow blink (0.14s close -> 0.44s held shut dark -> 0.14s reopen = 0.72s total!)
          const bp = (seconds + bPhase) % bPer;
          let blink = 0;
          if (bp < 0.14) blink = bp / 0.14;
          else if (bp < 0.58) blink = 1;
          else if (bp < 0.72) blink = 1 - (bp - 0.58) / 0.14;
          // Slow jaw opening/closing (angler hinges visibly wide!) + gentle gill heave
          const jawOpen = 0.5 - 0.5 * Math.cos((seconds * Math.PI * 2) / jPer);
          const breathe = 0.5 + 0.5 * Math.sin(seconds * rRate + i * 1.9);
          strangeFishBlink[i].value = blink;
          strangeFishTail[i].value = tail;
          strangeFishJaw[i].value = jawOpen;
          fm.position.set(base.x, base.y + Math.abs(tail) * 0.028, base.z);
          fm.rotation.set(tail * 0.08 + breathe * 0.028, tail * 0.09, tail * 0.14);
          fm.scale.set(1 + breathe * 0.02, 1 + breathe * 0.072, 1 + breathe * 0.045);
        }

        // Subtle eerie sway & stare inside the clear glass specimen jar
        const eyeTurn = still ? 0 : Math.sin(seconds * 0.65) * 0.14;
        eyeBall.position.y = 0.014 + (still ? 0 : Math.sin(seconds * 0.9) * 0.008);
        iris.position.x = eyeTurn * 0.05;
        pupil.position.x = eyeTurn * 0.062;
        iris.position.y = eyeBall.position.y;
        pupil.position.y = eyeBall.position.y;
        tL.rotation.z = 0.28 + (still ? 0 : Math.sin(seconds * 1.1) * 0.08);
        tR.rotation.z = -0.32 + (still ? 0 : Math.cos(seconds * 0.9) * 0.08);

        // Storm lightning flash (no creature in the harbor!)
        const flash = Math.max(0, Math.min(1, lightning));
        flashBack.visible = flash > 0.05;
        boltGroup.visible = flash > 0.18;
        flashBackMat.opacity = flash;
        boltMat.opacity = flash;

        // Smooth station hover/focus/tap warm amber glow
        const step = still || dt <= 0 ? 1 : Math.min(1, dt * 10);
        const targetDesk = hoverStation === 'desk' ? 0.34 : 0;
        const targetHaul = hoverStation === 'haul' ? 0.34 : 0;
        const targetBoard = hoverStation === 'board' ? 0.34 : 0;
        deskHover.value += (targetDesk - deskHover.value) * step;
        haulHover.value += (targetHaul - haulHover.value) * step;
        boardHover.value += (targetBoard - boardHover.value) * step;
        deskMat.emissiveIntensity = deskHover.value;
        haulMat.emissiveIntensity = haulHover.value;
        for (const fm of strangeFishMats) fm.emissiveIntensity = haulHover.value;
        boardMat.emissiveIntensity = boardHover.value;

        // Gentle coat sway on the right wall peg
        coatPivot.rotation.z = still ? 0 : Math.sin(seconds * 1.15) * 0.032 + Math.sin(seconds * 2.3) * 0.01;
        coatPivot.rotation.x = still ? 0 : Math.cos(seconds * 0.85) * 0.016;

        // Update catenary mooring line in-place (zero allocations!)
        const ropeKey = mooringRope.visible
          ? `${bowX.toFixed(2)}:${bowY.toFixed(2)}:${bowZ.toFixed(2)}`
          : lastRopeKey;
        if (mooringRope.visible && ropeKey !== lastRopeKey) {
          lastRopeKey = ropeKey;
          const span = Math.hypot(bowX - bollardTie[0], bowZ - bollardTie[2]);
          const sag = Math.max(0.08, 0.22 - (span - 2.4) * 0.08 - (boatY > 0.06 ? 0.04 : 0));
          rope.update(bollardTie[0], bollardTie[1], bollardTie[2], bowX, bowY, bowZ, sag, 0.028);
        }

        // Steaming crimson mug wisps (subtle, curling tightly above the mug)
        for (let i = 0; i < steamWisps.length; i++) {
          const m = steamWisps[i];
          if (still) {
            m.visible = i === 0;
            m.position.set(mugSteamAt[0], mugSteamAt[1] + 0.07, mugSteamAt[2]);
            m.scale.setScalar(0.75);
          } else {
            m.visible = true;
            const p = (seconds * 0.38 + i * 0.33) % 1;
            m.position.set(
              mugSteamAt[0] + Math.sin(seconds * 1.4 + i * 2.1) * 0.022 * p,
              mugSteamAt[1] + 0.02 + p * 0.22,
              mugSteamAt[2] + Math.cos(seconds * 1.1 + i) * 0.015 * p,
            );
            m.scale.setScalar(0.55 + p * 0.72);
          }
        }

        // Dripping haul-box droplet + soft ripple on deck below
        const dropCycle = still ? 0.35 : (seconds * 0.72) % 1;
        dripSpot.visible = lastCounts.fish > 0;
        if (!dripSpot.visible) {
          droplet.visible = false;
          dripRipple.visible = false;
        } else if (dropCycle < 0.65) {
          const fall = (dropCycle / 0.65) ** 2;
          droplet.visible = true;
          droplet.position.set(dripAt[0], dripAt[1] - fall * (dripAt[1] - (DOCK_DECK_Y + 0.02)), dripAt[2]);
          dripRipple.visible = false;
        } else {
          const rt = (dropCycle - 0.65) / 0.35;
          droplet.visible = false;
          dripRipple.visible = !still;
          dripRipple.scale.setScalar(0.4 + rt * 1.45);
          rippleMat.opacity = (1 - rt) * 0.38;
        }

        // Slanted light harbour rain outside the roof eaves (never greys out hut interior)
        uRainStrength.value = still ? 0 : rain;
        rainMesh.visible = uRainStrength.value > 0;
        if (rainMesh.visible) {
          for (let i = 0; i < rainCount; i++) {
            const rs = rainSeeds[i];
            const t = (rs.phase + seconds * rs.speed * 0.35) % 1;
            const y = 4.05 - t * 4.2;
            const x = rs.x - t * 0.92;
            rainMat4.makeTranslation(x, y, rs.z);
            rainMat4.multiply(rainTilt);
            rainMesh.setMatrixAt(i, rainMat4);
          }
          rainMesh.instanceMatrix.needsUpdate = true;
        }
      },
      dispose,
    };
  } catch (err) {
    dispose();
    console.warn('wheelhouse dock GLB did not load', err);
    return null;
  }
}
