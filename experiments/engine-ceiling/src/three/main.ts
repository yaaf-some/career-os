// Three.js r187 side of the ceiling test: WebGPURenderer (WebGL2 fallback) with TSL node materials.
// The look is Dredge-like: banded toon light, painted brush texture, stylised banded water with
// painted foam lines, thick height fog with lamps glowing through it, bloom on lanterns.

import { CSMShadowNode } from 'three/addons/csm/CSMShadowNode.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { ClusteredLighting } from 'three/addons/lighting/ClusteredLighting.js';
import { DynamicLighting } from 'three/addons/lighting/DynamicLighting.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { godrays } from 'three/addons/tsl/display/GodraysNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import {
  abs,
  atan,
  cameraPosition,
  clamp,
  dot,
  exp,
  float,
  floor,
  fract,
  getViewPosition,
  hash,
  instanceIndex,
  Loop,
  length,
  max,
  min,
  mix,
  normalize,
  pass,
  positionGeometry,
  positionLocal,
  positionWorld,
  pow,
  screenUV,
  sin,
  smoothstep,
  step,
  texture,
  time,
  uniform,
  uniformArray,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import {
  ACESFilmicToneMapping,
  AmbientLight,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  DirectionalLight,
  DynamicDrawUsage,
  type Group,
  InstancedBufferAttribute,
  InstancedMesh,
  LinearFilter,
  type Material,
  Mesh,
  MeshBasicNodeMaterial,
  MeshToonNodeMaterial,
  NearestFilter,
  type Object3D,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  REVISION,
  RenderPipeline,
  RepeatWrapping,
  RGBAFormat,
  Scene,
  SphereGeometry,
  Sprite,
  SpriteNodeMaterial,
  SRGBColorSpace,
  Vector3,
  WebGPURenderer,
} from 'three/webgpu';
import trawlerUrl from '../../../../packages/assets/exports/trawler/trawler.a4c8c9465cec.glb?url';
import type { MeshData } from '../shared/geo';
import type { Config, EngineAdapter, EngineStats, HeroPose, V3 } from '../shared/harness';
import { runHarness } from '../shared/harness';
import { BAY_MAP, brushTexture, depthMap, surfaceGrain, type TexData, WORLD_MAP } from '../shared/textures';
import {
  type ChunkContent,
  type Env,
  type InstanceBatch,
  type LampLight,
  type Proto,
  pilingPositions,
  WAVES,
} from '../shared/world';

// biome-ignore lint/suspicious/noExplicitAny: TSL node graphs are typed loosely on purpose
type N = any;

const MAX_FOG_LIGHTS = 16;

function geometryOf(m: MeshData): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(m.positions, 3));
  g.setAttribute('normal', new BufferAttribute(m.normals, 3));
  g.setAttribute('color', new BufferAttribute(m.colors, 3));
  g.setAttribute('uv', new BufferAttribute(m.uvs, 2));
  g.setIndex(new BufferAttribute(m.indices, 1));
  g.computeBoundingSphere();
  return g;
}

function dataTexture(t: TexData, srgb: boolean, nearest = false): DataTexture {
  const tex = new DataTexture(t.data, t.width, t.height, RGBAFormat);
  tex.wrapS = tex.wrapT = RepeatWrapping;
  tex.magFilter = nearest ? NearestFilter : LinearFilter;
  tex.minFilter = LinearFilter;
  if (srgb) tex.colorSpace = SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

class ThreeAdapter implements EngineAdapter {
  readonly engine = 'three' as const;
  readonly version = `r${REVISION}`;
  backend = 'webgpu';
  private renderer!: WebGPURenderer;
  private scene = new Scene();
  private camera = new PerspectiveCamera(55, 1, 0.3, 2400);
  private pipeline!: RenderPipeline;
  private cfg!: Config;
  private geos = new Map<string, BufferGeometry>();
  private protoKind = new Map<string, Proto['kind']>();
  private protoShadow = new Map<string, boolean>();
  private mats: Record<string, Material> = {};
  private chunks = new Map<string, Object3D[]>();
  private dynamic = new Map<string, InstancedMesh>();
  private sun = new DirectionalLight(0xffffff, 2);
  private ambient = new AmbientLight(0xffffff, 1);
  private points: PointLight[] = [];
  private hero: Group | null = null;
  private heroPos = new Vector3();
  private water!: Mesh;
  private sky!: Mesh;
  private csm: CSMShadowNode | null = null;
  private gpuMs: number | null = null;
  private frame = 0;
  private camTarget = new Vector3();
  // uniforms
  private u: Record<string, N> = {
    sunDir: uniform(new Vector3(0, 1, 0)),
    sunColor: uniform(new Color()),
    zenith: uniform(new Color()),
    horizon: uniform(new Color()),
    fogColor: uniform(new Color()),
    fogDensity: uniform(0.012),
    fogHeight: uniform(6),
    shallow: uniform(new Color()),
    deep: uniform(new Color()),
    storm: uniform(0),
    ambient: uniform(new Color()),
    heroPos: uniform(new Vector3()),
    heroDir: uniform(new Vector3(1, 0, 0)),
    chimney: uniform(new Vector3()),
    waterOffset: uniform(new Vector3()),
    fogCount: uniform(0),
    fogPos: uniformArray(
      Array.from({ length: MAX_FOG_LIGHTS }, () => new Vector3()),
      'vec3',
    ),
    fogCol: uniformArray(
      Array.from({ length: MAX_FOG_LIGHTS }, () => new Vector3()),
      'vec3',
    ),
  };

  async init(canvas: HTMLCanvasElement, cfg: Config, protos: Proto[]): Promise<void> {
    this.cfg = cfg;
    const tier = cfg.tier;
    const renderer = new WebGPURenderer({
      canvas,
      antialias: false,
      forceWebGL: cfg.forceWebGL,
      trackTimestamp: true,
    });
    await renderer.init();
    this.renderer = renderer;
    // biome-ignore lint/suspicious/noExplicitAny: backend flag is not in the public types
    this.backend = (renderer.backend as any).isWebGPUBackend ? 'webgpu' : 'webgl2';
    renderer.toneMapping = ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = tier.shadowSize > 0;
    if (tier.realLights > 0) {
      renderer.lighting =
        this.backend === 'webgpu' && tier.realLights > 24
          ? new ClusteredLighting(256, 32, 24, 32)
          : new DynamicLighting({ maxPointLights: tier.realLights, maxDirectionalLights: 1 });
    }

    // painted brush texture shared by every surface
    const brush = dataTexture(brushTexture(256), false);
    const grain = dataTexture(surfaceGrain(256), false);
    const brushN: N = texture(grain, uv().mul(0.6)).r.mul(2.0);
    const gradient = new DataTexture(
      new Uint8Array([60, 60, 60, 255, 150, 150, 150, 255, 255, 255, 255, 255]),
      3,
      1,
      RGBAFormat,
    );
    gradient.magFilter = gradient.minFilter = NearestFilter;
    gradient.needsUpdate = true;

    const toon = new MeshToonNodeMaterial({ vertexColors: true, gradientMap: gradient });
    toon.colorNode = vec4(vec3(brushN), 1);
    const foliage = new MeshToonNodeMaterial({ vertexColors: true, gradientMap: gradient });
    foliage.colorNode = vec4(vec3(brushN.mul(0.9)), 1);
    // a gentle sway for pines, scaled by height
    foliage.positionNode = positionLocal.add(
      vec3(
        sin(time.mul(1.3).add(hash(float(instanceIndex)).mul(6.28)))
          .mul(positionLocal.y)
          .mul(0.025),
        0,
        0,
      ),
    );
    const glow = new MeshBasicNodeMaterial({ vertexColors: true });
    glow.fog = false;
    this.mats = { toon, foliage, glow };

    for (const p of protos) {
      this.geos.set(p.name, geometryOf(p.mesh));
      this.protoKind.set(p.name, p.kind);
      this.protoShadow.set(p.name, p.castShadow);
    }

    // lights
    this.scene.add(this.ambient);
    this.sun.castShadow = tier.shadowSize > 0;
    this.sun.shadow.mapSize.set(tier.shadowSize || 512, tier.shadowSize || 512);
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.04;
    const sc = this.sun.shadow.camera;
    sc.left = -60;
    sc.right = 60;
    sc.top = 60;
    sc.bottom = -60;
    sc.near = 1;
    sc.far = 400;
    if (tier.cascades > 1) {
      this.csm = new CSMShadowNode(this.sun, {
        cascades: tier.cascades,
        maxFar: 260,
        mode: 'practical',
        lightMargin: 60,
      });
      this.csm.fade = true;
      this.sun.shadow.shadowNode = this.csm;
    }
    this.scene.add(this.sun, this.sun.target);
    for (let i = 0; i < tier.realLights; i++) {
      const pl = new PointLight(0xffaa55, 0, 14, 1.6);
      this.points.push(pl);
      this.scene.add(pl);
    }

    this.buildSky();
    this.buildWater(tier.water, brush);
    await this.loadHero();
    this.buildSmoke(tier.smoke);
    this.buildPost();
  }

  private buildSky(): void {
    const u = this.u;
    const mat = new MeshBasicNodeMaterial({ side: BackSide, depthWrite: false });
    const dir: N = normalize(positionWorld.sub(cameraPosition));
    const up: N = clamp(dir.y, 0, 1);
    const grad: N = mix(u.horizon, u.zenith, pow(up, 0.55));
    const sunDot: N = max(dot(dir, u.sunDir), 0);
    const halo: N = u.sunColor.mul(pow(sunDot, 6).mul(0.55).add(pow(sunDot, 64).mul(1.4)));
    // painted cloud bands: noise from screen-stable direction
    const cloud: N = smoothstep(
      0.45,
      0.75,
      hash(floor(dir.x.mul(40).add(dir.z.mul(13)).add(time.mul(0.05))).mul(0.001))
        .mul(0.25)
        .add(
          sin(dir.x.mul(9).add(dir.z.mul(5)).add(time.mul(0.02)))
            .mul(0.5)
            .add(0.5),
        ),
    );
    const sky: N = mix(grad, u.horizon.mul(1.08), cloud.mul(up.oneMinus()).mul(0.35)).add(halo);
    // fog bank hugging the horizon
    const bank: N = smoothstep(0.22, 0.0, up);
    const skyOut: N = mix(sky, u.fogColor, bank.mul(0.85));
    mat.colorNode = vec4(skyOut, 1);
    this.sky = new Mesh(new SphereGeometry(1800, 32, 16), mat);
    this.sky.frustumCulled = false;
    this.sky.renderOrder = -10;
    this.scene.add(this.sky);
  }

  private buildWater(seg: number, brush: DataTexture): void {
    const u = this.u;
    const piles = pilingPositions();
    const bay = depthMap(BAY_MAP.originX, BAY_MAP.originZ, BAY_MAP.size, BAY_MAP.res, piles);
    const world = depthMap(WORLD_MAP.originX, WORLD_MAP.originZ, WORLD_MAP.size, WORLD_MAP.res, []);
    const bayTex = dataTexture(bay.tex, false);
    const worldTex = dataTexture(world.tex, false);
    bayTex.wrapS = bayTex.wrapT = worldTex.wrapS = worldTex.wrapT = 1001; // clamp to edge

    const size = 900;
    const geo = new PlaneGeometry(size, size, seg, seg);
    geo.rotateX(-Math.PI / 2);
    const mat = new MeshBasicNodeMaterial();

    // waves identical to the CPU buoyancy in world.ts (sum of travelling sines)
    const waveAt = (p: N): N => {
      let h: N = float(0);
      for (const [dx, dz, wl, amp] of WAVES) {
        const k = (2 * Math.PI) / wl;
        const c = Math.sqrt(9.8 / k) * 0.6;
        h = h.add(
          sin(
            p.x
              .mul(dx * k)
              .add(p.y.mul(dz * k))
              .sub(time.mul(k * c)),
          ).mul(amp),
        );
      }
      return h;
    };
    // the plane follows the camera in whole grid steps so waves never swim
    const wxz: N = positionGeometry.xz.add(u.waterOffset.xz);
    mat.positionNode = vec3(positionGeometry.x, waveAt(wxz), positionGeometry.z);

    const xz: N = positionWorld.xz;
    const bayUV: N = xz.sub(vec2(BAY_MAP.originX, BAY_MAP.originZ)).div(BAY_MAP.size);
    const worldUV: N = xz.sub(vec2(WORLD_MAP.originX, WORLD_MAP.originZ)).div(WORLD_MAP.size);
    const inBay: N = step(0.001, bayUV.x)
      .mul(step(bayUV.x, 0.999))
      .mul(step(0.001, bayUV.y))
      .mul(step(bayUV.y, 0.999));
    const bayS: N = texture(bayTex, bayUV);
    const worldS: N = texture(worldTex, worldUV);
    const depth: N = mix(worldS.r, bayS.r, inBay);
    const pileFoam: N = bayS.g.mul(inBay);
    const n1: N = texture(brush, xz.mul(0.035).add(vec2(time.mul(0.012), time.mul(0.007)))).r;
    const n2: N = texture(brush, xz.mul(0.11).sub(vec2(time.mul(0.02), 0))).r;
    // banded depth tint (four painted bands)
    const dq: N = floor(clamp(depth.mul(1.4).add(n1.sub(0.5).mul(0.1)), 0, 0.999).mul(4)).div(3);
    let col: N = mix(u.shallow, u.deep, dq);
    // painted shore foam: two thin stripes that breathe with time
    const shore: N = depth.add(n2.sub(0.5).mul(0.05));
    const s1: N = smoothstep(0.012, 0.0, abs(shore.sub(0.035).sub(sin(time.mul(0.8)).mul(0.01))));
    const s2: N = smoothstep(0.01, 0.0, abs(shore.sub(0.1).sub(sin(time.mul(0.6).add(1.7)).mul(0.012)))).mul(
      0.6,
    );
    const ring: N = smoothstep(0.05, 0.0, abs(pileFoam.add(n2.sub(0.5).mul(0.2)).sub(0.45)));
    // hull foam ring and V wake behind the hero trawler
    const rel: N = xz.sub(u.heroPos.xz);
    const along: N = dot(rel, u.heroDir.xz);
    const side: N = abs(rel.x.mul(u.heroDir.z).sub(rel.y.mul(u.heroDir.x)));
    const hull: N = smoothstep(3.9, 3.4, length(rel.mul(vec2(0.75, 0.75))))
      .mul(smoothstep(2.6, 3.4, length(rel)))
      .mul(0.7);
    const behind: N = clamp(along.negate(), 0, 60);
    const wake: N = smoothstep(1.4, 0.2, abs(side.sub(behind.mul(0.32)).sub(1.0)))
      .mul(step(0.5, behind))
      .mul(smoothstep(60, 10, behind));
    const wakeCenter: N = smoothstep(1.2, 0.0, side)
      .mul(step(1.0, behind))
      .mul(smoothstep(30, 4, behind))
      .mul(0.5);
    const foamNoise: N = step(0.42, n2);
    const foam: N = clamp(s1.add(s2).add(ring).add(hull.add(wake).add(wakeCenter).mul(foamNoise)), 0, 1);
    // crests catch the light as thin painted lines, not patches
    const crest: N = smoothstep(0.03, 0.0, abs(waveAt(xz).add(n1.sub(0.5).mul(0.2)).sub(0.3)));
    col = col.add(u.sunColor.mul(crest.mul(0.05)));
    // stylised sun glint: a hard band, not a physical highlight
    const view: N = normalize(cameraPosition.sub(positionWorld));
    const refl: N = vec3(view.x.negate(), view.y, view.z.negate());
    const glint: N = step(0.996, dot(refl, u.sunDir).add(n2.sub(0.5).mul(0.01)));
    col = col.add(u.sunColor.mul(glint.mul(0.35)));
    const fres: N = pow(float(1).sub(clamp(view.y, 0, 1)), 4).mul(0.45);
    col = mix(col, u.horizon, fres);
    // lamp reflections: soft vertical streaks toward the viewer
    const lampRefl: N = vec3(0).toVar();
    Loop(u.fogCount, ({ i }: { i: N }) => {
      const lp: N = u.fogPos.element(i);
      const d: N = xz.sub(lp.xz);
      const toCam: N = normalize(cameraPosition.xz.sub(lp.xz));
      const a: N = dot(d, toCam);
      const s: N = abs(d.x.mul(toCam.y).sub(d.y.mul(toCam.x)));
      const streak: N = smoothstep(0.6, 0.0, s.add(n2.mul(0.4)))
        .mul(smoothstep(8, 0, abs(a)))
        .mul(step(0, a));
      lampRefl.addAssign(u.fogCol.element(i).mul(streak).mul(0.045));
    });
    col = col.add(lampRefl);
    col = mix(col, vec3(0.8, 0.84, 0.8).mul(u.ambient.mul(1.5).add(u.sunColor.mul(0.4))), foam);
    mat.colorNode = vec4(col, 1);
    this.water = new Mesh(geo, mat);
    this.water.frustumCulled = false;
    this.water.receiveShadow = false;
    this.scene.add(this.water);
  }

  private async loadHero(): Promise<void> {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const gltf = await loader.loadAsync(trawlerUrl);
    const root = gltf.scene;
    const gradient = (this.mats.toon as MeshToonNodeMaterial).gradientMap;
    const brushCol = (this.mats.toon as MeshToonNodeMaterial).colorNode;
    root.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      // biome-ignore lint/suspicious/noExplicitAny: glTF materials are standard materials
      const src = m.material as any;
      if (src.name === 'glow' || (src.emissiveIntensity ?? 0) > 1) {
        const g = new MeshBasicNodeMaterial();
        g.color = new Color(1.0, 0.66, 0.3).multiplyScalar(6);
        m.material = g;
      } else {
        const t = new MeshToonNodeMaterial({ gradientMap: gradient, color: src.color });
        t.colorNode = (vec4(src.color.r, src.color.g, src.color.b, 1) as N).mul(brushCol);
        m.material = t;
        m.castShadow = true;
        m.receiveShadow = true;
      }
    });
    root.matrixAutoUpdate = false;
    this.hero = root;
    this.scene.add(root);
  }

  private buildSmoke(count: number): void {
    const u = this.u;
    const mat = new SpriteNodeMaterial({ transparent: true, depthWrite: false });
    const id: N = float(instanceIndex);
    const seed: N = hash(id);
    const life: N = fract(time.mul(0.22).add(seed));
    const rise: N = life.mul(9);
    const drift: N = vec3(
      life.mul(life).mul(7).add(seed.sub(0.5).mul(1.2)),
      rise,
      hash(id.add(7)).sub(0.5).mul(1.5).add(life.mul(2)),
    );
    mat.positionNode = u.chimney.add(drift);
    mat.scaleNode = vec2(life.mul(3.2).add(0.4));
    // soft painted puff: a disc with a brushed edge
    const d: N = length(uv().sub(0.5)).mul(2);
    const edge: N = smoothstep(1.0, 0.55, d.add(hash(floor(uv().mul(9)).add(id)).mul(0.15)));
    const tint: N = mix(vec3(0.55, 0.55, 0.56), u.fogColor, life);
    mat.colorNode = vec4(tint.mul(u.ambient.mul(1.4).add(u.sunColor.mul(0.35))), 1);
    mat.opacityNode = edge
      .mul(smoothstep(0, 0.08, life))
      .mul(float(1).sub(life))
      .mul(0.55);
    const sp = new Sprite(mat);
    sp.count = count;
    sp.frustumCulled = false;
    this.scene.add(sp);
  }

  private buildPost(): void {
    const u = this.u;
    const tier = this.cfg.tier;
    const scenePass = pass(this.scene, this.camera, { samples: tier.msaa });
    const color: N = scenePass.getTextureNode('output');
    const depthTex: N = scenePass.getTextureNode('depth');
    let base: N = color;
    if (tier.ao) {
      const aoPass: N = ao(depthTex, null as N, this.camera);
      aoPass.resolutionScale = 0.5;
      aoPass.radius.value = 1.2;
      base = base.mul(vec4(vec3(mix(float(0.55), float(1), aoPass.getTextureNode().r)), 1));
    }
    // reconstruct the world position of every pixel
    // the post pass draws a full-screen quad with its own camera, so the camera built-ins would
    // describe that quad; bind the scene camera's matrices explicitly (they update in place)
    const projInv: N = uniform(this.camera.projectionMatrixInverse);
    const camWorld: N = uniform(this.camera.matrixWorld);
    const viewPos: N = getViewPosition(screenUV, depthTex.r, projInv);
    const worldPos: N = camWorld.mul(vec4(viewPos, 1)).xyz;
    const ro: N = camWorld.mul(vec4(0, 0, 0, 1)).xyz;
    const toP: N = worldPos.sub(ro);
    const dist: N = min(length(toP), float(1600));
    const rd: N = normalize(toP);
    // height fog: density falls off above sea level; integrate analytically along the ray
    const H: N = u.fogHeight;
    const dy: N = rd.y.mul(dist);
    const a0: N = exp(max(ro.y, 0).div(H).negate());
    const heightTerm: N = abs(dy)
      .lessThan(0.01)
      .select(a0, a0.mul(float(1).sub(exp(dy.div(H).negate()))).div(dy.div(H)));
    // thick rolling fog: noise drifting across the bay modulates the density
    const roll: N = sin(worldPos.x.mul(0.021).add(time.mul(0.11)))
      .mul(sin(worldPos.z.mul(0.017).sub(time.mul(0.07))))
      .mul(0.35)
      .add(1);
    const optical: N = u.fogDensity
      .mul(dist)
      .mul(clamp(heightTerm, 0.02, 1.0))
      .mul(roll);
    const fogAmt: N = float(1).sub(exp(optical.negate()));
    const sunScatter: N = pow(max(dot(rd, u.sunDir), 0), 5);
    const fogCol: N = u.fogColor.add(u.sunColor.mul(sunScatter.mul(0.45)));
    let fogged: N = mix(base.rgb, fogCol, fogAmt);
    // lamps glowing through the fog: closed-form in-scatter of a point light along the ray
    const glowSum: N = vec3(0).toVar();
    Loop(u.fogCount, ({ i }: { i: N }) => {
      const L: N = u.fogPos.element(i).sub(ro);
      const b: N = dot(L, rd);
      const h: N = max(length(L.sub(rd.mul(b))), 0.35);
      const integ: N = atan(dist.sub(b).div(h))
        .sub(atan(b.negate().div(h)))
        .div(h);
      glowSum.addAssign(u.fogCol.element(i).mul(integ));
    });
    fogged = fogged.add(glowSum.mul(u.fogDensity.mul(2.0)));
    let out: N = vec4(fogged, 1);
    if (tier.godrays && this.backend === 'webgpu') {
      const gr: N = godrays(depthTex, this.camera, this.sun);
      out = out.add(vec4(gr.getTextureNode().rrr.mul(u.sunColor).mul(0.35), 0));
    }
    const bl: N = bloom(out, 0.7, 0.45, 0.85);
    out = out.add(bl);
    const pipeline = new RenderPipeline(this.renderer);
    pipeline.outputNode = out;
    this.pipeline = pipeline;
  }

  // ---------- content ----------
  private matFor(proto: string): Material {
    const k = this.protoKind.get(proto) ?? 'toon';
    return this.mats[k];
  }

  private instanced(b: InstanceBatch, capacity = b.count): InstancedMesh {
    const geo = this.geos.get(b.proto);
    if (!geo) throw new Error(`unknown proto ${b.proto}`);
    const im = new InstancedMesh(geo, this.matFor(b.proto), capacity);
    im.instanceMatrix.array.set(b.matrices.subarray(0, b.count * 16));
    im.count = b.count;
    if (b.colors) {
      im.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
      (im.instanceColor.array as Float32Array).set(b.colors.subarray(0, b.count * 3));
    }
    const kind = this.protoKind.get(b.proto);
    im.castShadow = kind !== 'glow' && (this.protoShadow.get(b.proto) ?? true);
    im.receiveShadow = kind !== 'glow';
    im.computeBoundingSphere();
    return im;
  }

  addChunk(c: ChunkContent): void {
    const objs: Object3D[] = [];
    if (c.terrain) {
      const m = new Mesh(geometryOf(c.terrain), this.mats.toon);
      m.receiveShadow = true;
      m.castShadow = true;
      objs.push(m);
    }
    for (const b of c.batches) if (b.count > 0) objs.push(this.instanced(b));
    for (const o of objs) {
      o.matrixAutoUpdate = false;
      this.scene.add(o);
    }
    this.chunks.set(c.key, objs);
  }

  removeChunk(key: string): void {
    const objs = this.chunks.get(key);
    if (!objs) return;
    for (const o of objs) {
      this.scene.remove(o);
      const m = o as Mesh;
      if (!(o as InstancedMesh).isInstancedMesh) m.geometry.dispose();
      else (o as InstancedMesh).dispose();
    }
    this.chunks.delete(key);
  }

  setDynamic(key: string, b: InstanceBatch): void {
    let im = this.dynamic.get(key);
    if (!im || im.instanceMatrix.count < b.count) {
      if (im) {
        this.scene.remove(im);
        im.dispose();
      }
      im = this.instanced(b, Math.max(b.count, 8));
      im.instanceMatrix.setUsage(DynamicDrawUsage);
      im.frustumCulled = false;
      this.dynamic.set(key, im);
      this.scene.add(im);
      return;
    }
    im.instanceMatrix.array.set(b.matrices.subarray(0, b.count * 16));
    im.instanceMatrix.needsUpdate = true;
    if (b.colors && im.instanceColor) {
      (im.instanceColor.array as Float32Array).set(b.colors.subarray(0, b.count * 3));
      im.instanceColor.needsUpdate = true;
    }
    im.count = b.count;
  }

  setHero(p: HeroPose): void {
    if (this.hero) {
      this.hero.matrix.fromArray(p.matrix);
      this.hero.matrixWorldNeedsUpdate = true;
    }
    const m = p.matrix;
    this.heroPos.set(m[12], m[13], m[14]);
    this.u.heroPos.value.copy(this.heroPos);
    this.u.heroDir.value.set(m[0], 0, m[2]).normalize();
    this.u.chimney.value.set(p.chimney[0], p.chimney[1], p.chimney[2]);
  }

  setCamera(pos: V3, target: V3, fovDeg: number): void {
    this.camera.position.set(pos[0], pos[1], pos[2]);
    this.camTarget.set(target[0], target[1], target[2]);
    this.camera.lookAt(this.camTarget);
    if (this.camera.fov !== fovDeg) {
      this.camera.fov = fovDeg;
      this.camera.updateProjectionMatrix();
    }
    // water and sky follow the camera; water snaps to its grid so the waves stay put
    const step = 900 / this.cfg.tier.water;
    this.water.position.set(Math.round(pos[0] / step) * step, 0, Math.round(pos[2] / step) * step);
    this.u.waterOffset.value.copy(this.water.position);
    this.sky.position.set(pos[0], pos[1], pos[2]);
    // keep the sun's shadow box around what the camera looks at
    if (!this.csm) {
      const d = this.u.sunDir.value;
      const c = this.camTarget;
      this.sun.target.position.copy(c);
      this.sun.position.set(c.x + d.x * 150, c.y + d.y * 150, c.z + d.z * 150);
    }
  }

  setLights(real: LampLight[], fog: LampLight[]): void {
    for (let i = 0; i < this.points.length; i++) {
      const pl = this.points[i];
      const l = real[i];
      if (!l) {
        pl.intensity = 0;
        pl.visible = false;
        continue;
      }
      pl.visible = true;
      pl.position.set(l.x, l.y, l.z);
      pl.color.setRGB(l.color[0], l.color[1], l.color[2]);
      pl.intensity = l.intensity * 6;
      pl.distance = l.range;
    }
    const n = Math.min(fog.length, MAX_FOG_LIGHTS);
    const fp = this.u.fogPos.array as Vector3[];
    const fc = this.u.fogCol.array as Vector3[];
    for (let i = 0; i < n; i++) {
      const l = fog[i];
      fp[i].set(l.x, l.y, l.z);
      fc[i].set(l.color[0] * l.intensity, l.color[1] * l.intensity, l.color[2] * l.intensity);
    }
    this.u.fogCount.value = n;
  }

  setEnv(env: Env, _time: number): void {
    const u = this.u;
    u.sunDir.value.set(env.sunDir[0], env.sunDir[1], env.sunDir[2]).normalize();
    u.sunColor.value.setRGB(...env.sunColor);
    u.zenith.value.setRGB(...env.skyZenith);
    u.horizon.value.setRGB(...env.skyHorizon);
    u.fogColor.value.setRGB(...env.fogColor);
    u.fogDensity.value = env.fogDensity;
    u.fogHeight.value = env.fogHeight;
    u.shallow.value.setRGB(...env.waterShallow);
    u.deep.value.setRGB(...env.waterDeep);
    u.ambient.value.setRGB(...env.ambient);
    u.storm.value = env.storm;
    this.sun.color.setRGB(...env.sunColor);
    this.sun.intensity = 2.2;
    this.ambient.color.setRGB(...env.ambient);
    this.ambient.intensity = 1.1;
  }

  resize(w: number, h: number, pr: number): void {
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  async compile(): Promise<void> {
    await this.renderer.compileAsync(this.scene, this.camera);
  }

  render(): void {
    this.pipeline.render();
    this.frame++;
    if (this.frame % 30 === 0 && this.renderer.hasFeature('timestamp-query')) {
      this.renderer
        .resolveTimestampsAsync('render')
        .then((v) => {
          if (typeof v === 'number' && v > 0) this.gpuMs = v;
        })
        .catch(() => {
          // A failed GPU timing read leaves the last value; frame times still come from the CPU clock.
        });
    }
  }

  stats(): EngineStats {
    const info = this.renderer.info;
    return {
      drawCalls: info.render.drawCalls,
      triangles: info.render.triangles,
      gpuMs: this.gpuMs,
      textures: info.memory.textures,
      geometries: info.memory.geometries,
    };
  }
}

runHarness(new ThreeAdapter()).catch((e) => {
  const out = document.getElementById('out');
  if (out) out.textContent = `three failed: ${e?.stack ?? e}`;
  console.error('WL_ERROR', e);
});
