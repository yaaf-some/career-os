// glTF Transform stage: raw Blender GLB -> the one game-ready GLB the Three.js game ships.
//
// Geometry is quantized (KHR_mesh_quantization) and meshopt-compressed (EXT_meshopt_compression).
// three's MeshoptDecoder compiles its Wasm on the main thread, which the site CSP allows through
// 'wasm-unsafe-eval' (ADR-051); never call useWorkers(), since worker-src stays 'none'.
// Textures, when an asset has them, become WebP (max 2048 px), which the browser decodes itself.
// KTX2 is held: it needs a worker-src change and pays off only past about 30 MB of textures.
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, meshopt, prune, quantize, reorder, textureCompress, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const MAX_TEXTURE = 2048;

let io;
async function getIO() {
  if (!io) {
    await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
    io = new NodeIO()
      .setLogger(new Logger(Logger.Verbosity.WARN))
      .registerExtensions(ALL_EXTENSIONS)
      .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  }
  return io;
}

async function loadSharp() {
  try {
    return (await import('sharp')).default;
  } catch {
    throw new Error(
      'this asset has textures to re-encode, which needs sharp: run `pnpm install` in the repo',
    );
  }
}

/**
 * @param {Uint8Array} rawGlb raw export from Blender
 * @param {{ keepUvs?: boolean }} [options] keepUvs: keep UVs that no embedded texture uses
 * @returns {Promise<{ glb: Uint8Array, stats: { meshes: number, primitives: number, textures: number } }>}
 */
export async function optimize(rawGlb, { keepUvs = false } = {}) {
  const nodeIO = await getIO();
  const doc = await nodeIO.readBinary(rawGlb);
  doc.getRoot().getAsset().generator = 'career-os assets (glTF Transform)';

  // keepExtras: named anchor empties (a lamp, a chimney top, a wheel axle) carry extras so the
  // game can find them, and named empties (lantern pivot, smoke, line tip) are attachment points;
  // plain prune() drops empty leaf nodes.
  const steps = [dedup(), weld(), prune({ keepExtras: true, keepLeaves: true, keepAttributes: keepUvs })];
  if (doc.getRoot().listTextures().length > 0) {
    steps.push(
      textureCompress({
        encoder: await loadSharp(),
        targetFormat: 'webp',
        resize: [MAX_TEXTURE, MAX_TEXTURE],
      }),
    );
  }
  steps.push(
    reorder({ encoder: MeshoptEncoder, target: 'size' }),
    quantize(),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }),
  );
  await doc.transform(...steps);

  const root = doc.getRoot();
  const glb = await nodeIO.writeBinary(doc);
  return {
    glb,
    stats: {
      meshes: root.listMeshes().length,
      primitives: root.listMeshes().reduce((n, m) => n + m.listPrimitives().length, 0),
      textures: root.listTextures().length,
    },
  };
}

/** Extensions a GLB declares as required, recorded in the manifest. */
export async function requiredExtensions(glb) {
  const nodeIO = await getIO();
  return (await nodeIO.binaryToJSON(glb)).json.extensionsRequired ?? [];
}
