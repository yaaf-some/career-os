// Babylon.js 9 side of the ceiling test: WebGPUEngine (WebGL2 Engine fallback), StandardMaterial with a
// toon-banding MaterialPlugin, thin instances, CSM shadows, SSAO2, GPU particles, depth-based fog and
// lamp-glow post-process, DefaultRenderingPipeline bloom + ACES. Same world, same tiers as the Three page.

import { UniversalCamera } from '@babylonjs/core/Cameras/universalCamera';
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine';
import { Engine } from '@babylonjs/core/Engines/engine';
import { WebGPUEngine } from '@babylonjs/core/Engines/webgpuEngine';
import { DirectionalLight } from '@babylonjs/core/Lights/directionalLight';
import { PointLight } from '@babylonjs/core/Lights/pointLight';
import { CascadedShadowGenerator } from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator';
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator';
import { Scene } from '@babylonjs/core/scene';
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent';
import { ClusteredLightContainer } from '@babylonjs/core/Lights/Clustered/clusteredLightContainer';
import { Mesh } from '@babylonjs/core/Meshes/mesh';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import { TransformNode } from '@babylonjs/core/Meshes/transformNode';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import { ShaderStore } from '@babylonjs/core/Engines/shaderStore';
import type { Material } from '@babylonjs/core/Materials/material';
import type { MaterialDefines } from '@babylonjs/core/Materials/materialDefines';
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase';
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage';
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial';
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture';
import { Texture } from '@babylonjs/core/Materials/Textures/texture';
import { CreateGround } from '@babylonjs/core/Meshes/Builders/groundBuilder';
import { CreatePlane } from '@babylonjs/core/Meshes/Builders/planeBuilder';
import { PostProcess } from '@babylonjs/core/PostProcesses/postProcess';
import { DefaultRenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline';
import { SSAO2RenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/ssao2RenderingPipeline';
import '@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipelineManagerSceneComponent';
import { GPUParticleSystem } from '@babylonjs/core/Particles/gpuParticleSystem';
import { ParticleSystem } from '@babylonjs/core/Particles/particleSystem';
import { VolumetricLightScatteringPostProcess } from '@babylonjs/core/PostProcesses/volumetricLightScatteringPostProcess';
import '@babylonjs/core/Rendering/depthRendererSceneComponent';
import { Constants } from '@babylonjs/core/Engines/constants';
import { EngineInstrumentation } from '@babylonjs/core/Instrumentation/engineInstrumentation';
// GPU timer queries (captureGPUFrameTime) for both backends; deep imports leave them out otherwise.
import '@babylonjs/core/Engines/AbstractEngine/abstractEngine.timeQuery';
import '@babylonjs/core/Engines/Extensions/engine.query';
import '@babylonjs/core/Engines/WebGPU/Extensions/engine.query';
// GPUParticleSystem runs on compute shaders under WebGPU and needs this class registered.
import '@babylonjs/core/Particles/computeShaderParticleSystem';
import '@babylonjs/core/Particles/webgl2ParticleSystem';
import { ImportMeshAsync } from '@babylonjs/core/Loading/sceneLoader';
import { ImageProcessingConfiguration } from '@babylonjs/core/Materials/imageProcessingConfiguration';
import { Color3, Color4 } from '@babylonjs/core/Maths/math.color';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { DepthRenderer } from '@babylonjs/core/Rendering/depthRenderer';
import { registerBuiltInLoaders } from '@babylonjs/loaders/dynamic';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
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
import { emit, f, type Lang, type ShaderSpec } from './dialect';

const MAX_FOG_LIGHTS = 16;
// Babylon's StandardMaterial lights in gamma space, so palette colours are encoded to match Three's look.
const G = 1 / 2.2;

// ---------- the toon banding plugin ----------
class ToonPlugin extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, 'WlToon', 200, { WLTOON: false });
    this._enable(true);
  }
  override prepareDefines(defines: MaterialDefines): void {
    (defines as unknown as Record<string, boolean>).WLTOON = true;
  }
  override isCompatible(): boolean {
    return true;
  }
  override getClassName(): string {
    return 'WlToon';
  }
  override getCustomCode(shaderType: string, lang?: ShaderLanguage): Record<string, string> | null {
    if (shaderType !== 'fragment') return null;
    if (lang === ShaderLanguage.WGSL) {
      return {
        '!var emissiveColor: vec3f=uniforms\\.vEmissiveColor;':
          'var wlL: f32 = dot(diffuseBase, vec3f(0.3333)); var wlB: f32 = select(select(select(1.05, 0.82, wlL < 0.95), 0.5, wlL < 0.45), 0.18, wlL < 0.08); diffuseBase = diffuseBase * (wlB / max(wlL, 0.0001));\nvar emissiveColor: vec3f=uniforms.vEmissiveColor;',
      };
    }
    return {
      '!vec3 emissiveColor=vEmissiveColor;':
        'float wlL = dot(diffuseBase, vec3(0.3333)); float wlB = wlL < 0.08 ? 0.18 : (wlL < 0.45 ? 0.5 : (wlL < 0.95 ? 0.82 : 1.05)); diffuseBase *= wlB / max(wlL, 0.0001);\nvec3 emissiveColor=vEmissiveColor;',
    };
  }
}

// ---------- shared dialect shaders ----------
const waveFn = `FN waveH(p: V2, t: F) -> F {
  F h = 0.0;
${WAVES.map(([dx, dz, wl, amp]) => {
  const k = (2 * Math.PI) / wl;
  const c = Math.sqrt(9.8 / k) * 0.6;
  return `  h = h + ${f(amp)} * sin(p.x * ${f(dx * k)} + p.y * ${f(dz * k)} - t * ${f(k * c)});`;
}).join('\n')}
  return h;
}`;

const fogUniforms: ShaderSpec['uniforms'] = [
  ['fogCount', 'f'],
  ['fogPos', 'v4', MAX_FOG_LIGHTS],
  ['fogCol', 'v4', MAX_FOG_LIGHTS],
];

const WATER: ShaderSpec = {
  uniforms: [
    ['world', 'm4'],
    ['viewProjection', 'm4'],
    ['time', 'f'],
    ['sunDir', 'v3'],
    ['sunColor', 'v3'],
    ['horizon', 'v3'],
    ['ambient', 'v3'],
    ['shallow', 'v3'],
    ['deep', 'v3'],
    ['heroPos', 'v3'],
    ['heroDir', 'v3'],
    ['camPos', 'v3'],
    ...fogUniforms,
  ],
  samplers: ['bayMap', 'worldMap', 'brush'],
  attributes: [['position', 'v3']],
  varyings: [['vWorld', 'v3']],
  functions: waveFn,
  body: '',
};

const WATER_VERTEX = `
  V4 wp = U.world * vec4(ATTR(position), 1.0);
  wp.y = waveH(wp.xz, U.time);
  VARY(vWorld, wp.xyz);
  POS(U.viewProjection * wp);
`;

const WATER_FRAGMENT = `
  V2 xz = IN.vWorld.xz;
  V2 bayUV = (xz - vec2(${f(BAY_MAP.originX)}, ${f(BAY_MAP.originZ)})) / ${f(BAY_MAP.size)};
  V2 worldUV = (xz - vec2(${f(WORLD_MAP.originX)}, ${f(WORLD_MAP.originZ)})) / ${f(WORLD_MAP.size)};
  F inBay = step(0.001, bayUV.x) * step(bayUV.x, 0.999) * step(0.001, bayUV.y) * step(bayUV.y, 0.999);
  V4 bayS = TEX(bayMap, bayUV);
  V4 worldS = TEX(worldMap, worldUV);
  F depth = mix(worldS.r, bayS.r, inBay);
  F pileFoam = bayS.g * inBay;
  F n1 = TEX(brush, xz * 0.035 + vec2(U.time * 0.012, U.time * 0.007)).r;
  F n2 = TEX(brush, xz * 0.11 - vec2(U.time * 0.02, 0.0)).r;
  F dq = floor(clamp(depth * 1.4 + (n1 - 0.5) * 0.1, 0.0, 0.999) * 4.0) / 3.0;
  V3 col = mix(U.shallow, U.deep, dq);
  F shore = depth + (n2 - 0.5) * 0.05;
  F s1 = smoothstep(0.012, 0.0, abs(shore - 0.035 - sin(U.time * 0.8) * 0.01));
  F s2 = smoothstep(0.01, 0.0, abs(shore - 0.1 - sin(U.time * 0.6 + 1.7) * 0.012)) * 0.6;
  F ring = smoothstep(0.05, 0.0, abs(pileFoam + (n2 - 0.5) * 0.2 - 0.45));
  V2 rel = xz - U.heroPos.xz;
  F along = dot(rel, U.heroDir.xz);
  F side = abs(rel.x * U.heroDir.z - rel.y * U.heroDir.x);
  F hull = smoothstep(3.9, 3.4, length(rel * 0.75)) * smoothstep(2.6, 3.4, length(rel)) * 0.7;
  F behind = clamp(-along, 0.0, 60.0);
  F wake = smoothstep(1.4, 0.2, abs(side - behind * 0.32 - 1.0)) * step(0.5, behind) * smoothstep(60.0, 10.0, behind);
  F wakeC = smoothstep(1.2, 0.0, side) * step(1.0, behind) * smoothstep(30.0, 4.0, behind) * 0.5;
  F foamN = step(0.42, n2);
  F foam = clamp(s1 + s2 + ring + (hull + wake + wakeC) * foamN, 0.0, 1.0);
  F crest = smoothstep(0.03, 0.0, abs(waveH(xz, U.time) + (n1 - 0.5) * 0.2 - 0.3));
  col = col + U.sunColor * (crest * 0.05);
  V3 view = normalize(U.camPos - IN.vWorld);
  V3 refl = vec3(-view.x, view.y, -view.z);
  F glint = step(0.996, dot(refl, U.sunDir) + (n2 - 0.5) * 0.01);
  col = col + U.sunColor * (glint * 0.35);
  F fres = pow(1.0 - clamp(view.y, 0.0, 1.0), 4.0) * 0.45;
  col = mix(col, U.horizon, fres);
  LOOP(i, ${MAX_FOG_LIGHTS}) {
    if (FLT(i) >= U.fogCount) { break; }
    V4 lp = U.fogPos[i];
    V2 d = xz - lp.xz;
    V2 toCam = normalize(U.camPos.xz - lp.xz);
    F a = dot(d, toCam);
    F s = abs(d.x * toCam.y - d.y * toCam.x);
    F streak = smoothstep(0.6, 0.0, s + n2 * 0.4) * smoothstep(8.0, 0.0, abs(a)) * step(0.0, a);
    col = col + U.fogCol[i].rgb * (streak * 0.045);
  }
  V3 foamCol = vec3(0.8, 0.84, 0.8) * (U.ambient * 1.5 + U.sunColor * 0.4);
  col = mix(col, foamCol, foam);
  OUT(vec4(col, 1.0));
`;

const FOG: ShaderSpec = {
  uniforms: [
    ['invViewProj', 'm4'],
    ['camPos', 'v3'],
    ['camFwd', 'v3'],
    ['sunDir', 'v3'],
    ['sunColor', 'v3'],
    ['zenith', 'v3'],
    ['horizon', 'v3'],
    ['fogColor', 'v3'],
    ['fogDensity', 'f'],
    ['fogHeight', 'f'],
    ['time', 'f'],
    ...fogUniforms,
  ],
  samplers: ['textureSampler', 'depthSampler'],
  varyings: [['vUV', 'v2']],
  body: `
  V4 base = TEX(textureSampler, IN.vUV);
  // camera-space z, negative in the right-handed scene; the clear value 0 marks the sky
  F z = abs(TEX(depthSampler, IN.vUV).r);
  V4 farW = U.invViewProj * vec4(IN.vUV.x * 2.0 - 1.0, IN.vUV.y * 2.0 - 1.0, 1.0, 1.0);
  V3 rd = normalize(farW.xyz / farW.w - U.camPos);
  F isSky = 1.0 - step(0.0001, z);
  // abs: the camera's look axis flips sign with the right-handed scene
  F dist = mix(z / max(abs(dot(rd, U.camFwd)), 0.0001), 1600.0, isSky);
  dist = min(dist, 1600.0);
  F up = clamp(rd.y, 0.0, 1.0);
  V3 grad = mix(U.horizon, U.zenith, pow(up, 0.55));
  F sunDot = max(dot(rd, U.sunDir), 0.0);
  V3 sky = grad + U.sunColor * (pow(sunDot, 6.0) * 0.55 + pow(sunDot, 64.0) * 1.4);
  F cloud = smoothstep(0.45, 0.75, sin(rd.x * 9.0 + rd.z * 5.0 + U.time * 0.02) * 0.5 + 0.5);
  sky = mix(sky, U.horizon * 1.08, cloud * (1.0 - up) * 0.35);
  sky = mix(sky, U.fogColor, smoothstep(0.22, 0.0, up) * 0.85);
  V3 scene = mix(base.rgb, sky, isSky);
  F H = U.fogHeight;
  F dy = rd.y * dist;
  F a0 = exp(-max(U.camPos.y, 0.0) / H);
  F heightTerm = a0;
  if (abs(dy) > 0.01) { heightTerm = a0 * (1.0 - exp(-dy / H)) / (dy / H); }
  V3 wp = U.camPos + rd * dist;
  F roll = sin(wp.x * 0.021 + U.time * 0.11) * sin(wp.z * 0.017 - U.time * 0.07) * 0.35 + 1.0;
  F optical = U.fogDensity * dist * clamp(heightTerm, 0.02, 1.0) * roll;
  F fogAmt = 1.0 - exp(-optical);
  F sunScatter = pow(sunDot, 5.0);
  V3 fogTint = U.fogColor + U.sunColor * (sunScatter * 0.45);
  V3 col = mix(scene, fogTint, fogAmt);
  V3 glow = vec3(0.0);
  LOOP(i, ${MAX_FOG_LIGHTS}) {
    if (FLT(i) >= U.fogCount) { break; }
    V3 L = U.fogPos[i].xyz - U.camPos;
    F b = dot(L, rd);
    F h = max(length(L - rd * b), 0.35);
    F integ = (atan((dist - b) / h) - atan(-b / h)) / h;
    glow = glow + U.fogCol[i].rgb * integ;
  }
  col = col + glow * (U.fogDensity * 2.0);
  OUT(vec4(col, base.a));
`,
};

function vertexData(m: MeshData, gammaColors: boolean): VertexData {
  const vd = new VertexData();
  vd.positions = m.positions;
  vd.normals = m.normals;
  vd.uvs = m.uvs;
  // the shared meshes wind counter-clockwise for Three; this right-handed Babylon scene culls
  // them as back faces, so flip each triangle (the glTF loader does the same for the hero)
  const idx = new Uint32Array(m.indices.length);
  for (let i = 0; i < idx.length; i += 3) {
    idx[i] = m.indices[i];
    idx[i + 1] = m.indices[i + 2];
    idx[i + 2] = m.indices[i + 1];
  }
  vd.indices = idx;
  const n = m.colors.length / 3;
  const c = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) {
      const v = m.colors[i * 3 + k];
      c[i * 4 + k] = gammaColors ? v ** G : v;
    }
    c[i * 4 + 3] = 1;
  }
  vd.colors = c;
  return vd;
}

function rgba(rgb: Float32Array, count: number, gamma: boolean): Float32Array {
  const out = new Float32Array(count * 4);
  const n = Math.min(count, rgb.length / 3);
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) {
      const v = rgb[i * 3 + k];
      out[i * 4 + k] = gamma ? Math.max(v, 0) ** G : v;
    }
    out[i * 4 + 3] = 1;
  }
  return out;
}

function rawTexture(t: TexData, scene: Scene, wrap: boolean): RawTexture {
  const tex = new RawTexture(
    t.data,
    t.width,
    t.height,
    Constants.TEXTUREFORMAT_RGBA,
    scene,
    false,
    false,
    Texture.BILINEAR_SAMPLINGMODE,
  );
  tex.wrapU = tex.wrapV = wrap ? Texture.WRAP_ADDRESSMODE : Texture.CLAMP_ADDRESSMODE;
  return tex;
}

interface Dyn {
  mesh: Mesh;
  cap: number;
  m: Float32Array;
  c: Float32Array | null;
}

class BabylonAdapter implements EngineAdapter {
  readonly engine = 'babylon' as const;
  readonly version = Engine.Version;
  backend = 'webgpu';
  private eng!: AbstractEngine;
  private scene!: Scene;
  private camera!: UniversalCamera;
  private cfg!: Config;
  private lang: Lang = 'wgsl';
  private protos = new Map<string, Mesh>();
  private protoKind = new Map<string, Proto['kind']>();
  private protoShadow = new Map<string, boolean>();
  private mats: Record<string, StandardMaterial> = {};
  private chunks = new Map<string, Mesh[]>();
  private dynamic = new Map<string, Dyn>();
  private sun!: DirectionalLight;
  private shadow: ShadowGenerator | null = null;
  private points: PointLight[] = [];
  private hero!: TransformNode;
  private water!: Mesh;
  private waterMat!: ShaderMaterial;
  private depth!: DepthRenderer;
  private instr!: EngineInstrumentation;
  private env!: Env;
  private time = 0;
  private t0 = performance.now();
  private fogPos = new Float32Array(MAX_FOG_LIGHTS * 4);
  private fogCol = new Float32Array(MAX_FOG_LIGHTS * 4);
  private fogCount = 0;
  private heroPos = new Vector3();
  private heroDir = new Vector3(1, 0, 0);
  private chimney = new Vector3();
  private waterStep = 1;
  private tmpS = new Vector3();
  private tmpQ = new Quaternion();
  private tmpP = new Vector3();
  private tmpT = new Vector3();

  async init(canvas: HTMLCanvasElement, cfg: Config, protos: Proto[]): Promise<void> {
    this.cfg = cfg;
    const tier = cfg.tier;
    if (!cfg.forceWebGL && (await WebGPUEngine.IsSupportedAsync)) {
      // Upload raw textures with queue.writeTexture: the staging-buffer path maps a buffer at
      // creation, which SwiftShader (CI) refuses for our 256 KB maps.
      const e = new WebGPUEngine(canvas, {
        antialias: false,
        adaptToDeviceRatio: false,
        stencil: true,
        maxWriteTextureUploadSize: 1 << 26,
      });
      await e.initAsync();
      this.eng = e;
      this.backend = 'webgpu';
      this.lang = 'wgsl';
    } else {
      const gl = new Engine(
        canvas,
        false,
        { antialias: false, stencil: true, preserveDrawingBuffer: false },
        false,
      );
      this.eng = gl;
      this.backend = gl.webGLVersion >= 2 ? 'webgl2' : 'webgl1';
      this.lang = 'glsl';
    }
    const scene = new Scene(this.eng);
    this.scene = scene;
    scene.useRightHandedSystem = true;
    scene.clearColor = new Color4(0, 0, 0, 1);
    scene.skipPointerMovePicking = true;
    this.instr = new EngineInstrumentation(this.eng);
    this.instr.captureGPUFrameTime = true;

    const cam = new UniversalCamera('cam', new Vector3(0, 20, 80), scene);
    cam.minZ = 0.3;
    cam.maxZ = 2400;
    cam.inputs.clear();
    this.camera = cam;

    // glTF + meshopt without the CDN: hand Babylon the decoder ourselves
    (globalThis as unknown as { MeshoptDecoder: typeof MeshoptDecoder }).MeshoptDecoder = MeshoptDecoder;
    const { MeshoptCompression } = await import('@babylonjs/core/Meshes/Compression/meshoptCompression');
    MeshoptCompression.Configuration = { decoder: { url: 'data:text/javascript,' } };
    registerBuiltInLoaders();

    // materials
    const brush = rawTexture(surfaceGrain(256), scene, true);
    brush.uScale = brush.vScale = 0.6;
    brush.level = 2;
    const toon = (name: string, tint = 1) => {
      const m = new StandardMaterial(name, scene);
      m.diffuseColor = new Color3(tint, tint, tint);
      m.specularColor = Color3.Black();
      m.ambientColor = Color3.White();
      m.diffuseTexture = brush;
      m.maxSimultaneousLights = Math.min(tier.realLights, 12) + 2;
      new ToonPlugin(m);
      return m;
    };
    const glow = new StandardMaterial('glow', scene);
    glow.disableLighting = true;
    glow.emissiveColor = Color3.White();
    glow.diffuseColor = Color3.Black();
    glow.specularColor = Color3.Black();
    this.mats = { toon: toon('toon'), foliage: toon('foliage', 0.9), glow };

    for (const p of protos) {
      const m = new Mesh(`proto_${p.name}`, scene);
      vertexData(p.mesh, p.kind !== 'glow').applyToMesh(m, false);
      m.material = this.mats[p.kind];
      m.setEnabled(false);
      m.isPickable = false;
      this.protos.set(p.name, m);
      this.protoKind.set(p.name, p.kind);
      this.protoShadow.set(p.name, p.castShadow);
    }

    // lights
    this.sun = new DirectionalLight('sun', new Vector3(0, -1, 0), scene);
    this.sun.intensity = 1.2;
    this.sun.position = new Vector3(0, 150, 0);
    if (tier.shadowSize > 0) {
      if (tier.cascades > 1) {
        const csm = new CascadedShadowGenerator(tier.shadowSize, this.sun, undefined, cam);
        csm.numCascades = tier.cascades;
        csm.shadowMaxZ = 260;
        csm.lambda = 0.8;
        csm.stabilizeCascades = true;
        csm.cascadeBlendPercentage = 0.1;
        csm.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
        csm.usePercentageCloserFiltering = true;
        csm.bias = 0.002;
        csm.normalBias = 0.02;
        this.shadow = csm;
      } else {
        const sg = new ShadowGenerator(tier.shadowSize, this.sun);
        sg.usePercentageCloserFiltering = true;
        sg.filteringQuality = ShadowGenerator.QUALITY_MEDIUM;
        sg.bias = 0.002;
        sg.normalBias = 0.02;
        this.sun.autoUpdateExtends = false;
        this.sun.shadowMinZ = 1;
        this.sun.shadowMaxZ = 400;
        this.sun.orthoLeft = -60;
        this.sun.orthoRight = 60;
        this.sun.orthoTop = 60;
        this.sun.orthoBottom = -60;
        this.shadow = sg;
      }
    }
    const pts: PointLight[] = [];
    for (let i = 0; i < tier.realLights; i++) {
      const pl = new PointLight(`lamp${i}`, Vector3.Zero(), scene);
      pl.intensity = 0;
      pl.range = 14;
      pl.specular = Color3.Black();
      pl.shadowEnabled = false;
      pts.push(pl);
    }
    this.points = pts;
    if (tier.realLights > 12) {
      const container = new ClusteredLightContainer('lamps', [], scene);
      if (container.isSupported) for (const pl of pts) container.addLight(pl);
      else container.dispose();
    }

    this.buildWater(tier.water);
    await this.loadHero();
    this.buildSmoke(tier.smoke);
    this.buildPost();
  }

  private registerShader(name: string, spec: ShaderSpec, vertexBody: string | null): void {
    const store = this.lang === 'wgsl' ? ShaderStore.ShadersStoreWGSL : ShaderStore.ShadersStore;
    store[`${name}PixelShader`] = emit(spec, this.lang, 'fragment');
    store[`${name}FragmentShader`] = store[`${name}PixelShader`];
    if (vertexBody) store[`${name}VertexShader`] = emit({ ...spec, body: vertexBody }, this.lang, 'vertex');
  }

  private shaderLanguage(): ShaderLanguage {
    return this.lang === 'wgsl' ? ShaderLanguage.WGSL : ShaderLanguage.GLSL;
  }

  private buildWater(seg: number): void {
    const scene = this.scene;
    const piles = pilingPositions();
    const bay = depthMap(BAY_MAP.originX, BAY_MAP.originZ, BAY_MAP.size, BAY_MAP.res, piles);
    const world = depthMap(WORLD_MAP.originX, WORLD_MAP.originZ, WORLD_MAP.size, WORLD_MAP.res, []);
    this.registerShader('wlWater', { ...WATER, body: WATER_FRAGMENT }, WATER_VERTEX);
    const mat = new ShaderMaterial(
      'water',
      scene,
      { vertex: 'wlWater', fragment: 'wlWater' },
      {
        attributes: ['position'],
        uniforms: WATER.uniforms.map((u) => u[0]),
        samplers: WATER.samplers,
        shaderLanguage: this.shaderLanguage(),
      },
    );
    mat.setTexture('bayMap', rawTexture(bay.tex, scene, false));
    mat.setTexture('worldMap', rawTexture(world.tex, scene, false));
    mat.setTexture('brush', rawTexture(brushTexture(256), scene, true));
    mat.backFaceCulling = false;
    this.waterMat = mat;
    const size = 900;
    this.waterStep = size / seg;
    const water = CreateGround(
      'water',
      { width: size, height: size, subdivisions: seg, updatable: false },
      scene,
    );
    water.material = mat;
    water.alwaysSelectAsActiveMesh = true;
    water.isPickable = false;
    this.water = water;
  }

  private async loadHero(): Promise<void> {
    const scene = this.scene;
    this.hero = new TransformNode('hero', scene);
    this.hero.rotationQuaternion = new Quaternion();
    const res = await ImportMeshAsync(trawlerUrl, scene, { pluginExtension: '.glb' });
    const brush = this.mats.toon.diffuseTexture;
    for (const node of res.meshes) {
      if (!node.parent) node.parent = this.hero;
      const m = node as Mesh;
      if (!m.getTotalVertices || m.getTotalVertices() === 0) continue;
      // glTF node reuse loads as instances, which take their source mesh's material.
      if (m.getClassName() === 'InstancedMesh') continue;
      // biome-ignore lint/suspicious/noExplicitAny: glTF materials are PBR materials
      const src = m.material as any;
      const name: string = src?.name ?? '';
      if (name === 'glow') {
        const n = m.getTotalVertices();
        const c = new Float32Array(n * 4);
        for (let i = 0; i < n; i++) c.set([6.0, 3.96, 1.8, 1], i * 4);
        m.setVerticesData('color', c, false, 4);
        m.material = this.mats.glow;
        continue;
      }
      const t = new StandardMaterial(`hero_${name}`, scene);
      const a: Color3 = src?.albedoColor ?? new Color3(0.5, 0.5, 0.5);
      t.diffuseColor = a.toGammaSpace();
      t.specularColor = Color3.Black();
      t.ambientColor = Color3.White();
      t.diffuseTexture = brush;
      t.maxSimultaneousLights = this.mats.toon.maxSimultaneousLights;
      new ToonPlugin(t);
      m.material = t;
      m.receiveShadows = true;
      this.shadow?.addShadowCaster(m, false);
    }
  }

  private buildSmoke(count: number): void {
    const scene = this.scene;
    const size = 64;
    const data = new Uint8Array(size * size * 4);
    for (let j = 0; j < size; j++)
      for (let i = 0; i < size; i++) {
        const d = Math.hypot(i - size / 2 + 0.5, j - size / 2 + 0.5) / (size / 2);
        const a = Math.max(0, Math.min(1, (1 - d) / 0.45)) * (0.85 + 0.15 * Math.sin(i * 1.7 + j * 2.3));
        const k = (j * size + i) * 4;
        data[k] = data[k + 1] = data[k + 2] = 255;
        data[k + 3] = Math.round(a * 255);
      }
    const tex = new RawTexture(
      data,
      size,
      size,
      Constants.TEXTUREFORMAT_RGBA,
      scene,
      false,
      false,
      Texture.BILINEAR_SAMPLINGMODE,
    );
    const ps = GPUParticleSystem.IsSupported
      ? new GPUParticleSystem('smoke', { capacity: count }, scene)
      : new ParticleSystem('smoke', count, scene);
    ps.particleTexture = tex;
    ps.emitter = this.chimney;
    ps.minEmitBox = new Vector3(-0.2, 0, -0.2);
    ps.maxEmitBox = new Vector3(0.2, 0, 0.2);
    ps.minLifeTime = 3.5;
    ps.maxLifeTime = 5;
    ps.emitRate = count / 4.5;
    ps.minSize = 0.6;
    ps.maxSize = 1.2;
    ps.addSizeGradient(0, 0.5);
    ps.addSizeGradient(1, 3.6);
    ps.direction1 = new Vector3(-0.3, 1.6, -0.3);
    ps.direction2 = new Vector3(0.3, 2.2, 0.3);
    ps.minEmitPower = 0.8;
    ps.maxEmitPower = 1.2;
    ps.gravity = new Vector3(1.4, 0.2, 0.5);
    ps.color1 = new Color4(0.62, 0.62, 0.63, 0.5);
    ps.color2 = new Color4(0.5, 0.5, 0.52, 0.45);
    ps.colorDead = new Color4(0.45, 0.48, 0.5, 0);
    ps.blendMode = ParticleSystem.BLENDMODE_STANDARD;
    ps.start();
  }

  private buildPost(): void {
    const scene = this.scene;
    const cam = this.camera;
    const tier = this.cfg.tier;
    this.depth = scene.enableDepthRenderer(cam, false, true, Texture.NEAREST_SAMPLINGMODE, true);
    if (tier.ao) {
      const ssao = new SSAO2RenderingPipeline(
        'ssao',
        scene,
        { ssaoRatio: 0.5, blurRatio: 0.5 },
        [cam],
        false,
        Constants.TEXTURETYPE_HALF_FLOAT,
      );
      ssao.radius = 1.2;
      ssao.totalStrength = 1.0;
      ssao.samples = 12;
      ssao.expensiveBlur = false;
    }
    this.registerShader('wlFog', FOG, null);
    const fog = new PostProcess('fog', 'wlFog', {
      uniforms: FOG.uniforms.map((u) => u[0]),
      samplers: ['depthSampler'],
      camera: cam,
      size: 1,
      textureType: Constants.TEXTURETYPE_HALF_FLOAT,
      shaderLanguage: this.shaderLanguage(),
    });
    const invVP = new Matrix();
    const fwd = new Vector3();
    fog.onApply = (effect) => {
      const e = this.env;
      if (!e) return;
      cam.getTransformationMatrix().invertToRef(invVP);
      cam.getDirectionToRef(new Vector3(0, 0, -1), fwd);
      effect.setTexture('depthSampler', this.depth.getDepthMap());
      effect.setMatrix('invViewProj', invVP);
      effect.setVector3('camPos', cam.position);
      effect.setVector3('camFwd', fwd);
      effect.setFloat3('sunDir', e.sunDir[0], e.sunDir[1], e.sunDir[2]);
      effect.setFloat3('sunColor', e.sunColor[0], e.sunColor[1], e.sunColor[2]);
      effect.setFloat3('zenith', e.skyZenith[0], e.skyZenith[1], e.skyZenith[2]);
      effect.setFloat3('horizon', e.skyHorizon[0], e.skyHorizon[1], e.skyHorizon[2]);
      effect.setFloat3('fogColor', e.fogColor[0], e.fogColor[1], e.fogColor[2]);
      effect.setFloat('fogDensity', e.fogDensity);
      effect.setFloat('fogHeight', e.fogHeight);
      effect.setFloat('time', this.time);
      effect.setFloat('fogCount', this.fogCount);
      effect.setArray4('fogPos', Array.from(this.fogPos));
      effect.setArray4('fogCol', Array.from(this.fogCol));
    };
    if (tier.godrays) {
      const sunMesh = CreatePlane('sunDisc', { size: 120 }, scene);
      sunMesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
      const sm = new StandardMaterial('sunMat', scene);
      sm.disableLighting = true;
      sm.emissiveColor = new Color3(1, 0.8, 0.6);
      sunMesh.material = sm;
      sunMesh.isPickable = false;
      const vls = new VolumetricLightScatteringPostProcess(
        'godrays',
        0.5,
        cam,
        sunMesh,
        60,
        Texture.BILINEAR_SAMPLINGMODE,
        this.eng,
        false,
      );
      vls.exposure = 0.12;
      vls.decay = 0.96;
      vls.weight = 0.6;
      vls.density = 0.9;
      scene.onBeforeRenderObservable.add(() => {
        const d = this.env?.sunDir;
        if (!d) return;
        sunMesh.position.set(
          cam.position.x + d[0] * 1500,
          cam.position.y + d[1] * 1500,
          cam.position.z + d[2] * 1500,
        );
      });
    }
    const pipe = new DefaultRenderingPipeline('pipe', true, scene, [cam]);
    pipe.samples = Math.max(1, tier.msaa);
    pipe.bloomEnabled = true;
    pipe.bloomThreshold = 0.85;
    pipe.bloomWeight = 0.7;
    pipe.bloomKernel = 32;
    pipe.bloomScale = 0.5;
    pipe.imageProcessingEnabled = true;
    pipe.imageProcessing.toneMappingEnabled = true;
    pipe.imageProcessing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
    pipe.imageProcessing.exposure = 1.05;
    pipe.fxaaEnabled = false;
  }

  // ---------- content ----------
  private instanced(b: InstanceBatch, name: string, capacity = b.count, isStatic = true): Mesh {
    const proto = this.protos.get(b.proto);
    if (!proto) throw new Error(`unknown proto ${b.proto}`);
    const m = proto.clone(name, null, true) as Mesh;
    // Thin-instance buffers live on the geometry, and clones share their source's geometry, so
    // every chunk of a prop overwrote the others' matrices (WebKit: "vertex buffer is not big
    // enough"; Chromium: props stretched across the sky). Give each batch its own copy.
    m.makeGeometryUnique();
    m.setEnabled(true);
    const mats = new Float32Array(capacity * 16);
    mats.set(b.matrices.subarray(0, b.count * 16));
    m.thinInstanceSetBuffer('matrix', mats, 16, isStatic);
    if (b.colors)
      m.thinInstanceSetBuffer(
        'color',
        rgba(b.colors, capacity, this.protoKind.get(b.proto) !== 'glow'),
        4,
        isStatic,
      );
    m.thinInstanceCount = b.count;
    m.thinInstanceRefreshBoundingInfo(false);
    const kind = this.protoKind.get(b.proto);
    m.receiveShadows = kind !== 'glow';
    if (kind !== 'glow' && (this.protoShadow.get(b.proto) ?? true)) this.shadow?.addShadowCaster(m, false);
    m.freezeWorldMatrix();
    return m;
  }

  addChunk(c: ChunkContent): void {
    const meshes: Mesh[] = [];
    if (c.terrain) {
      const t = new Mesh(`terrain_${c.key}`, this.scene);
      vertexData(c.terrain, true).applyToMesh(t, false);
      t.material = this.mats.toon;
      t.receiveShadows = true;
      t.isPickable = false;
      this.shadow?.addShadowCaster(t, false);
      t.freezeWorldMatrix();
      meshes.push(t);
    }
    for (const b of c.batches) if (b.count > 0) meshes.push(this.instanced(b, `${c.key}_${b.proto}`));
    this.chunks.set(c.key, meshes);
  }

  removeChunk(key: string): void {
    const meshes = this.chunks.get(key);
    if (!meshes) return;
    for (const m of meshes) {
      this.shadow?.removeShadowCaster(m, false);
      m.dispose(false, false);
    }
    this.chunks.delete(key);
  }

  setDynamic(key: string, b: InstanceBatch): void {
    let d = this.dynamic.get(key);
    if (!d || d.cap < b.count) {
      if (d) {
        this.shadow?.removeShadowCaster(d.mesh, false);
        d.mesh.dispose(false, false);
      }
      const cap = Math.max(b.count, 8);
      const mesh = this.instanced(b, `dyn_${key}`, cap, false);
      mesh.unfreezeWorldMatrix();
      mesh.alwaysSelectAsActiveMesh = true;
      // biome-ignore lint/suspicious/noExplicitAny: thin instance storage is internal
      const st = (mesh as any)._thinInstanceDataStorage;
      d = { mesh, cap, m: st.matrixData as Float32Array, c: null };
      this.dynamic.set(key, d);
      return;
    }
    d.m.set(b.matrices.subarray(0, b.count * 16));
    d.mesh.thinInstanceBufferUpdated('matrix');
    if (b.colors) {
      if (!d.c) d.c = new Float32Array(d.cap * 4);
      d.c.set(rgba(b.colors, d.cap, this.protoKind.get(b.proto) !== 'glow'));
      d.mesh.thinInstanceSetBuffer('color', d.c, 4, false);
    }
    d.mesh.thinInstanceCount = b.count;
  }

  setHero(p: HeroPose): void {
    Matrix.FromArray(p.matrix).decompose(this.tmpS, this.tmpQ, this.tmpP);
    this.hero.position.copyFrom(this.tmpP);
    (this.hero.rotationQuaternion as Quaternion).copyFrom(this.tmpQ);
    this.heroPos.copyFrom(this.tmpP);
    this.heroDir.set(p.matrix[0], 0, p.matrix[2]).normalize();
    this.chimney.set(p.chimney[0], p.chimney[1], p.chimney[2]);
  }

  setCamera(pos: V3, target: V3, fovDeg: number): void {
    const cam = this.camera;
    cam.position.set(pos[0], pos[1], pos[2]);
    this.tmpT.set(target[0], target[1], target[2]);
    cam.setTarget(this.tmpT);
    cam.fov = (fovDeg * Math.PI) / 180;
    const s = this.waterStep;
    this.water.position.set(Math.round(pos[0] / s) * s, 0, Math.round(pos[2] / s) * s);
    if (this.shadow && !(this.shadow instanceof CascadedShadowGenerator) && this.env) {
      const d = this.env.sunDir;
      this.sun.position.set(target[0] + d[0] * 150, target[1] + d[1] * 150, target[2] + d[2] * 150);
    }
  }

  setLights(real: LampLight[], fog: LampLight[]): void {
    for (let i = 0; i < this.points.length; i++) {
      const pl = this.points[i];
      const l = real[i];
      if (!l) {
        pl.intensity = 0;
        continue;
      }
      pl.position.set(l.x, l.y, l.z);
      pl.diffuse.set(l.color[0], l.color[1], l.color[2]);
      pl.intensity = l.intensity * 1.4;
      pl.range = l.range;
    }
    const n = Math.min(fog.length, MAX_FOG_LIGHTS);
    for (let i = 0; i < n; i++) {
      const l = fog[i];
      this.fogPos.set([l.x, l.y, l.z, 1], i * 4);
      this.fogCol.set(
        [l.color[0] * l.intensity, l.color[1] * l.intensity, l.color[2] * l.intensity, 1],
        i * 4,
      );
    }
    this.fogCount = n;
  }

  setEnv(env: Env, _time: number): void {
    this.env = env;
    const d = env.sunDir;
    this.sun.direction.set(-d[0], -d[1], -d[2]);
    this.sun.diffuse.set(env.sunColor[0] ** G, env.sunColor[1] ** G, env.sunColor[2] ** G);
    this.scene.ambientColor.set(
      env.ambient[0] ** G * 0.75,
      env.ambient[1] ** G * 0.75,
      env.ambient[2] ** G * 0.75,
    );
  }

  resize(w: number, h: number, pr: number): void {
    this.eng.setHardwareScalingLevel(1 / pr);
    const canvas = this.eng.getRenderingCanvas();
    if (canvas) {
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }
    this.eng.resize(true);
  }

  async compile(): Promise<void> {
    this.updateWaterUniforms();
    await this.scene.whenReadyAsync();
  }

  private updateWaterUniforms(): void {
    const m = this.waterMat;
    const e = this.env;
    if (!e) return;
    m.setFloat('time', this.time);
    m.setVector3('sunDir', new Vector3(e.sunDir[0], e.sunDir[1], e.sunDir[2]));
    m.setColor3('sunColor', new Color3(...e.sunColor));
    m.setColor3('horizon', new Color3(...e.skyHorizon));
    m.setColor3('ambient', new Color3(...e.ambient));
    m.setColor3('shallow', new Color3(...e.waterShallow));
    m.setColor3('deep', new Color3(...e.waterDeep));
    m.setVector3('heroPos', this.heroPos);
    m.setVector3('heroDir', this.heroDir);
    m.setVector3('camPos', this.camera.position);
    m.setFloat('fogCount', this.fogCount);
    m.setArray4('fogPos', Array.from(this.fogPos));
    m.setArray4('fogCol', Array.from(this.fogCol));
  }

  render(): void {
    this.time = (performance.now() - this.t0) / 1000;
    this.updateWaterUniforms();
    this.scene.render();
  }

  stats(): EngineStats {
    // The engine adds to this counter without ever starting a new frame, so read it and reset it
    // here; the harness asks once per frame.
    // biome-ignore lint/suspicious/noExplicitAny: draw-call counter is internal
    const counter = (this.eng as any)._drawCalls;
    const draws = counter?.current ?? 0;
    counter?.fetchNewFrame?.();
    const gpu = this.instr.gpuFrameTimeCounter.lastSecAverage;
    return {
      drawCalls: draws,
      triangles: Math.round(this.scene.getActiveIndices() / 3),
      gpuMs: gpu > 0 ? gpu * 1e-6 : null,
      textures: this.scene.textures.length,
      geometries: this.scene.geometries.length,
    };
  }
}

runHarness(new BabylonAdapter()).catch((e) => {
  const out = document.getElementById('out');
  if (out) out.textContent = `babylon failed: ${e?.stack ?? e}`;
  console.error('WL_ERROR', e);
});
