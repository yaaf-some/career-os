import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import {
  clamp,
  dot,
  float,
  fract,
  length,
  mix,
  mrt,
  output,
  pass,
  pow,
  renderOutput,
  screenSize,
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
  type Node,
  PCFShadowMap,
  RenderPipeline,
  type Scene,
  SRGBColorSpace,
  UnsignedByteType,
  type WebGPURenderer,
} from 'three/webgpu';
import type { Backend } from '../engine/bridge';

/**
 * Single-Pass MRT RenderPipeline (`ADR-049`, `ADR-050`):
 * - `mrt({ output, emissive })` renders scene color & isolated emissive glow buffer in 1 pass
 * - Hardware MSAA (`samples: 4` desktop / `2` mobile, falling back to `0` if unsupported)
 * - Half-res 4-mip selective HDR bloom (`resolutionScale = 0.5`) on the `emissive` target only
 * - Peripheral dread vignette + ACES Filmic + sRGB conversion BEFORE TSL `fxaa()` + OLED dithering
 * - `PCFShadowMap` (`1024x1024`).
 */

export type BayRenderPipeline = {
  pipeline: RenderPipeline | null;
  render: () => void;
  setDread: (swell: number) => void;
  dispose: () => void;
};

export function createBayRenderPipeline(
  renderer: WebGPURenderer,
  scene: Scene,
  camera: Camera,
  backend: Backend,
): BayRenderPipeline {
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  renderer.toneMapping = ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;

  const uDread = uniform(0);

  // On WebGL2 SwiftShader / low-power fallback, UnsignedByteType MRT is safe, while WebGPU uses HalfFloatType HDR
  const targetType = backend === 'webgpu' ? HalfFloatType : UnsignedByteType;
  const isMobile =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(pointer: coarse)').matches ||
      (typeof navigator !== 'undefined' && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)));
  const desiredSamples = isMobile ? 2 : 4;

  const buildPipeline = (samples: number): RenderPipeline => {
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
    const bloomPass = bloom(emissiveColor, 0.72, 0.34, 0.08).setResolutionScale(0.5);

    // Subtle distance-faded edge-contour ink tint (fades out toward upper horizon so distant cliffs stay atmospheric)
    const texel = vec2(1, 1).div(screenSize);
    const baseUv = uv();
    const cN = sceneColor.sample(baseUv.add(vec2(0, texel.y))).rgb;
    const cS = sceneColor.sample(baseUv.sub(vec2(0, texel.y))).rgb;
    const cE = sceneColor.sample(baseUv.add(vec2(texel.x, 0))).rgb;
    const cW = sceneColor.sample(baseUv.sub(vec2(texel.x, 0))).rgb;
    const edgeMag = length(cN.sub(cS)).add(length(cE.sub(cW)));
    const horizonFade = smoothstep(float(0.84), float(0.28), baseUv.y);
    const inkWeight = smoothstep(float(0.18), float(0.46), edgeMag).mul(horizonFade).mul(0.24);
    const inkedRgb = mix(sceneColor.rgb, vec3(0.025, 0.055, 0.08), inkWeight);

    // Peripheral dread vignette in linear HDR space
    const centered = baseUv.sub(0.5);
    const rad = length(centered);
    const vigAmount = smoothstep(float(0.38), float(0.88), rad).mul(float(0.22).add(uDread.mul(0.22)));
    const preAa = vec4(
      clamp(inkedRgb.add(bloomPass.rgb).mul(float(1).sub(pow(vigAmount, float(1.15)))), vec3(0), vec3(4)),
      sceneColor.a,
    );

    // Convert linear HDR -> tone-mapped sRGB; run FXAA strictly on the `samples === 0` fallback
    // path so hardware MSAA (`samples: 2`/`4`) stays crisp without FXAA smearing (ADR-050).
    const tonemapped = renderOutput(preAa, ACESFilmicToneMapping, SRGBColorSpace) as unknown as Node<'vec4'>;
    const antialiased = samples === 0 ? (fxaa(tonemapped) as unknown as Node<'vec4'>) : tonemapped;

    // Fine 1/255 screen-space OLED dithering applied post-AA
    const ditherHash = fract(sin(dot(screenUV, vec2(12.9898, 78.233))).mul(43758.5453));
    const dither = ditherHash.sub(0.5).mul(1 / 255);

    const pipeline = new RenderPipeline(renderer);
    pipeline.outputColorTransform = false;
    pipeline.outputNode = vec4(
      clamp(antialiased.rgb.add(vec3(dither, dither, dither)), vec3(0), vec3(1)),
      antialiased.a,
    );
    return pipeline;
  };

  let activePipeline: RenderPipeline | null = null;
  let currentSamples = desiredSamples;
  try {
    activePipeline = buildPipeline(desiredSamples);
  } catch {
    currentSamples = 0;
    try {
      activePipeline = buildPipeline(0);
    } catch {
      activePipeline = null;
    }
  }

  return {
    get pipeline() {
      return activePipeline;
    },
    render: () => {
      if (!activePipeline) {
        renderer.render(scene, camera);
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
        renderer.render(scene, camera);
      }
    },
    setDread: (swell) => {
      uDread.value = Math.max(0, Math.min(1, swell * 0.65));
    },
    dispose: () => {
      activePipeline?.dispose();
      activePipeline = null;
    },
  };
}
