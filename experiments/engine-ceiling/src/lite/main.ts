// Babylon Lite size probe: the pieces the harbour needs from a WebGPU-first, tree-shakable Babylon
// (engine, glTF trawler, CSM sun shadows, thin-instanced pilings, clustered lamp lights, height
// volumetric fog lit by the sun and the lamps; bloom needs frame-graph wiring and is left out). It is not a full port of the scene: it exists
// to measure what Lite costs to ship and whether it starts on each browser. WebGPU only.
import {
  addClusteredLightContainer,
  addThinInstance,
  addToScene,
  createBox,
  createClusteredLightContainer,
  createClusteredPointLight,
  createCsmDirectionalShadowGenerator,
  createDirectionalLight,
  createEngine,
  createFreeCamera,
  createGround,
  createSceneContext,
  enableVolumetricFog,
  enableVolumetricFogClusteredLights,
  loadGltf,
  registerScene,
  startEngine,
} from '@babylonjs/lite';
import { MeshoptDecoder } from 'meshoptimizer/decoder';
import trawlerUrl from '../../../../packages/assets/exports/trawler/trawler.a4c8c9465cec.glb?url';

type Any = never;

async function main(): Promise<void> {
  const out = document.getElementById('out') as HTMLElement;
  const canvas = document.getElementById('c') as HTMLCanvasElement;
  const t0 = performance.now();
  // Lite looks for a global decoder before it injects its CDN script; ship the bundled one instead.
  (globalThis as unknown as { MeshoptDecoder: typeof MeshoptDecoder }).MeshoptDecoder = MeshoptDecoder;
  if (!('gpu' in navigator)) {
    out.textContent = 'Babylon Lite needs WebGPU; this browser has none.';
    (window as unknown as { wlLoad: unknown }).wlLoad = { backend: 'none', timeToFirstFrameMs: null };
    return;
  }
  canvas.width = innerWidth * Math.min(devicePixelRatio, 2);
  canvas.height = innerHeight * Math.min(devicePixelRatio, 2);
  const engine = await createEngine(canvas);
  const scene = createSceneContext(engine as Any);

  const camera = createFreeCamera([34, 9, 30] as Any, [0, 2, 0] as Any);
  addToScene(scene, camera as Any);

  const sun = createDirectionalLight([-0.5, -0.45, -0.6], 1.6);
  addToScene(scene, sun as Any);
  const shadows = createCsmDirectionalShadowGenerator(engine, sun, {
    mapSize: 1024,
    numCascades: 3,
    stabilizeCascades: true,
    shadowMaxZ: 200,
  });
  addToScene(scene, shadows as Any);

  const trawler = await loadGltf(engine, trawlerUrl);
  addToScene(scene, trawler);

  const ground = createGround(engine, { width: 400, height: 400, subdivisions: 4 });
  ground.receiveShadows = true;
  addToScene(scene, ground);

  const piling = createBox(engine, { size: 0.5 } as Any);
  for (let i = 0; i < 400; i++) {
    const m = new Float32Array(16);
    m[0] = 1;
    m[5] = 6;
    m[10] = 1;
    m[15] = 1;
    m[12] = -30 + (i % 20) * 3;
    m[13] = 0;
    m[14] = -30 + Math.floor(i / 20) * 3;
    addThinInstance(piling, m as unknown as Any);
  }
  addToScene(scene, piling);

  const lamps = createClusteredLightContainer();
  for (let i = 0; i < 64; i++) {
    createClusteredPointLight(lamps, {
      position: [-30 + (i % 8) * 8, 4, -30 + Math.floor(i / 8) * 8],
      diffuse: [1, 0.66, 0.3],
      range: 12,
      intensity: 2,
    });
  }
  addClusteredLightContainer(scene, lamps);

  const fog = enableVolumetricFog(scene, engine, {
    density: 0.03,
    height: 6,
    heightFalloff: 0.15,
    albedo: [0.62, 0.66, 0.64],
    sun,
    anisotropy: 0.55,
    maxDistance: 250,
  });
  enableVolumetricFogClusteredLights(fog, lamps);

  await registerScene(scene);
  await startEngine(engine);
  const load = {
    backend: 'webgpu',
    timeToFirstFrameMs: Math.round(performance.now()),
    initMs: Math.round(performance.now() - t0),
  };
  (window as unknown as { wlLoad: unknown }).wlLoad = load;
  out.textContent = `Babylon Lite probe running: ${JSON.stringify(load)}`;
}

main().catch((e) => {
  const out = document.getElementById('out');
  if (out) out.textContent = `lite failed: ${e?.stack ?? e}`;
  console.error('WL_ERROR', e);
});
