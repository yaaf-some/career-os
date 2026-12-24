import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import {
  clamp,
  dot,
  float,
  fract,
  length,
  mrt,
  output,
  pass,
  pow,
  renderOutput,
  screenUV,
  sin,
  smoothstep,
  emissive as tslEmissive,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import {
  ACESFilmicToneMapping,
  type Camera,
  HalfFloatType,
  type Mesh,
  type Node,
  type NodeMaterial,
  type Object3D,
  PCFShadowMap,
  RenderPipeline,
  type Scene,
  SRGBColorSpace,
  UnsignedByteType,
  type WebGPURenderer,
} from 'three/webgpu';
import type { Backend } from '../engine/bridge';

/**
 * Single-Pass MRT RenderPipeline (`ADR-049`, `ADR-050`, `exp/ocean-lut-gpu-opt`):
 * - `mrt({ output, emissive })` renders scene color & isolated emissive glow buffer in 1 pass
 * - 4x desktop MSAA, single-sampled mobile MRT. WebGPU supports 1 or 4 samples.
 * - Zero full-res RGB neighbor ink taps (silhouettes rely on baked `aAo` + Fresnel rim)
 * - Half-res 4-mip selective HDR bloom (`resolutionScale = 0.5`) on the `emissive` target only
 * - Peripheral dread vignette + ACES Filmic + sRGB conversion BEFORE `fxaa()` (only without MSAA) + OLED dithering
 * - `PCFShadowMap` (`1024x1024`).
 */

export type BayRenderPipeline = {
  pipeline: RenderPipeline | null;
  samples: number;
  render: () => void;
  setDread: (swell: number) => void;
  /** Rebuilds the passes without edge smoothing or glow, for the `?measure` speed test. */
  setFeatures: (next: PipelineFeatures) => void;
  dispose: () => void;
};

export type PipelineFeatures = { smoothing: boolean; glow: boolean };

export function resolveDesiredSamples(backend: Backend, isMobile: boolean, param: string | null) {
  if (param === '0') return 0;
  if (param === '2') return backend === 'webgpu' ? 0 : 2;
  if (param === '4') return 4;
  return isMobile ? 0 : 4;
}

/**
 * Without the MRT pass, three draws a material's `mrtNode` in place of its colour, and an
 * emissive-only one leaves it black (windows, lamps, the sea). The direct path drops them.
 */
export function dropMrtNodes(scene: Object3D) {
  scene.traverse((o) => {
    const { material } = o as Mesh;
    for (const m of Array.isArray(material) ? material : [material]) {
      const node = m as NodeMaterial | undefined;
      if (!node?.mrtNode) continue;
      node.mrtNode = null;
      node.needsUpdate = true;
    }
  });
}

export function createBayRenderPipeline(
  renderer: WebGPURenderer,
  scene: Scene,
  camera: Camera,
  backend: Backend,
  software = false,
  cozy = false,
): BayRenderPipeline {
  renderer.shadowMap.enabled = !software;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = cozy ? 1.0 : 0.94;

  const uDread = uniform(0);

  // On WebGL2 SwiftShader / low-power fallback, UnsignedByteType MRT is safe, while WebGPU uses HalfFloatType HDR
  const targetType = backend === 'webgpu' ? HalfFloatType : UnsignedByteType;
  const isMobile =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(pointer: coarse)').matches ||
      (typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)));
  const desiredSamples = resolveDesiredSamples(
    backend,
    isMobile,
    new URLSearchParams(globalThis.location?.search).get('msaa'),
  );

  let features: PipelineFeatures = { smoothing: true, glow: true };
  let disposeNodes = () => {};

  const buildPipeline = (requested: number): RenderPipeline => {
    const samples = features.smoothing ? requested : 0;
    const scenePass = pass(scene, camera, { samples, type: targetType });
    scenePass.setMRT(
      mrt({
        output,
        emissive: tslEmissive,
      }),
    );

    const sceneColor = scenePass.getTextureNode('output');
    const emissiveColor = scenePass.getTextureNode('emissive');

    // Half-resolution selective bloom (75% less fragment work than full-res bloom)
    const bloomPass = features.glow
      ? cozy
        ? bloom(emissiveColor, 0.56, 0.26, 0.14).setResolutionScale(0.5)
        : bloom(emissiveColor, 0.72, 0.34, 0.08).setResolutionScale(0.5)
      : null;

    // Peripheral dread vignette in linear HDR space (zero full-res RGB neighbor ink fetches)
    const baseUv = uv();
    const centered = baseUv.sub(0.5);
    const rad = length(centered);
    const vigAmount = cozy
      ? smoothstep(float(0.3), float(0.84), rad).mul(float(0.14).add(uDread.mul(0.38)))
      : smoothstep(float(0.24), float(0.78), rad).mul(float(0.32).add(uDread.mul(0.34)));
    // Cool and deepen shadows before adding selective bloom so warm lamp cores stay vivid.
    const shade = float(1).sub(
      smoothstep(float(0.02), float(0.46), dot(sceneColor.rgb, vec3(0.21, 0.72, 0.07))),
    );
    const graded = cozy
      ? sceneColor.rgb
      : sceneColor.rgb.mul(vec3(1).sub(vec3(0.22, 0.09, 0.045).mul(shade)));
    const lit = bloomPass ? graded.add(bloomPass.rgb) : graded;
    const preAa = vec4(
      clamp(lit.mul(float(1).sub(pow(vigAmount, float(1.15)))), vec3(0), vec3(4)),
      sceneColor.a,
    );

    // Convert linear HDR -> tone-mapped sRGB, then FXAA wherever there is no hardware MSAA. A phone
    // needs it too: it draws at 2x or less and is stretched to a 3x screen, so edges stair-step.
    const tonemapped = renderOutput(preAa, ACESFilmicToneMapping, SRGBColorSpace) as unknown as Node<'vec4'>;
    const antialiased = samples === 0 ? (fxaa(tonemapped) as unknown as Node<'vec4'>) : tonemapped;
    const smoothed = features.smoothing ? antialiased : tonemapped;

    // Fine 1/255 screen-space OLED dithering applied once post-AA
    const ditherHash = fract(sin(dot(screenUV, vec2(12.9898, 78.233))).mul(43758.5453));
    const dither = ditherHash.sub(0.5).mul(1 / 255);

    const pipeline = new RenderPipeline(renderer);
    pipeline.outputColorTransform = false;
    pipeline.outputNode = vec4(
      clamp(smoothed.rgb.add(vec3(dither, dither, dither)), vec3(0), vec3(1)),
      smoothed.a,
    );
    disposeNodes = () => {
      scenePass.dispose();
      bloomPass?.dispose();
    };
    return pipeline;
  };

  let activePipeline: RenderPipeline | null = null;
  // CPU rasterization uses the same direct scene path as an unsupported MRT target.
  let currentSamples = software ? 0 : desiredSamples;
  try {
    if (!software) activePipeline = buildPipeline(desiredSamples);
  } catch {
    currentSamples = 0;
    try {
      activePipeline = buildPipeline(0);
    } catch {
      activePipeline = null;
    }
  }

  // Per frame, because models load after the first one. Only the software or failed-pipeline path pays.
  const renderDirect = () => {
    dropMrtNodes(scene);
    renderer.render(scene, camera);
  };

  return {
    get pipeline() {
      return activePipeline;
    },
    get samples() {
      return currentSamples;
    },
    render: () => {
      if (!activePipeline) {
        renderDirect();
        return;
      }
      try {
        activePipeline.render();
      } catch {
        activePipeline.dispose();
        if (currentSamples > 0) {
          currentSamples = 0;
          try {
            activePipeline = buildPipeline(0);
            activePipeline.render();
            return;
          } catch {
            activePipeline = null;
          }
        } else {
          activePipeline = null;
        }
        renderDirect();
      }
    },
    setDread: (swell) => {
      uDread.value = Math.max(0, Math.min(1, swell * 0.65));
    },
    setFeatures: (next) => {
      if (!activePipeline || (next.smoothing === features.smoothing && next.glow === features.glow)) return;
      features = { ...next };
      activePipeline.dispose();
      disposeNodes();
      activePipeline = buildPipeline(currentSamples);
    },
    dispose: () => {
      activePipeline?.dispose();
      disposeNodes();
      activePipeline = null;
    },
  };
}
