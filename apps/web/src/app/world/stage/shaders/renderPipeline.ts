import { bloom } from 'three/addons/tsl/display/BloomNode.js';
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
  sin,
  smoothstep,
  emissive as tslEmissive,
  uniform,
  uv,
  vec3,
  vec4,
} from 'three/tsl';
import {
  ACESFilmicToneMapping,
  type Camera,
  HalfFloatType,
  PCFShadowMap,
  RenderPipeline,
  type Scene,
  UnsignedByteType,
  type WebGPURenderer,
} from 'three/webgpu';
import type { Backend } from '../engine/bridge';

/**
 * Single-Pass MRT RenderPipeline (`ADR-049`, `W3d`):
 * - `mrt({ output, emissive })` renders scene color & isolated emissive glow buffer in 1 pass
 * - Half-res 4-mip selective HDR bloom (`resolutionScale = 0.5`) on the `emissive` target only
 * - Peripheral dread vignette + fine OLED dithering + ACES Filmic tone mapping
 * - `PCFShadowMap` (`1024x1024`) with hardware MSAA disabled (`samples: 0`) for mobile bandwidth.
 */

export type BayRenderPipeline = {
  pipeline: RenderPipeline | null;
  render: () => void;
  setDread: (swell: number, belowMix: number) => void;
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

  try {
    const scenePass = pass(scene, camera, { samples: 0, type: targetType });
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

    // Subtle peripheral dread vignette + fine 1/255 OLED dithering
    const centered = uv().sub(0.5);
    const rad = length(centered);
    const vigAmount = smoothstep(float(0.38), float(0.88), rad).mul(float(0.22).add(uDread.mul(0.22)));
    const ditherHash = fract(sin(dot(uv(), vec3(12.9898, 78.233, 37.719).xy)).mul(43758.5453));
    const dither = ditherHash.sub(0.5).mul(1 / 255);

    const combined = sceneColor.rgb
      .add(bloomPass.rgb)
      .mul(float(1).sub(pow(vigAmount, float(1.15))))
      .add(dither);

    const pipeline = new RenderPipeline(renderer);
    pipeline.outputNode = vec4(clamp(combined, vec3(0), vec3(4)), sceneColor.a);

    return {
      pipeline,
      render: () => {
        pipeline.render();
      },
      setDread: (swell, belowMix) => {
        uDread.value = Math.max(0, Math.min(1, swell * 0.65 + belowMix * 0.7));
      },
      dispose: () => {
        pipeline.dispose();
      },
    };
  } catch {
    // Graceful direct-render fallback if MRT RenderPipeline is unsupported by a driver
    return {
      pipeline: null,
      render: () => {
        renderer.render(scene, camera);
      },
      setDread: (swell, belowMix) => {
        uDread.value = Math.max(0, Math.min(1, swell * 0.65 + belowMix * 0.7));
      },
      dispose: () => {},
    };
  }
}
