// glTF Transform stage: raw Blender GLB -> one game-ready GLB per profile.
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import {
  dedup,
  flatten,
  join,
  meshopt,
  prune,
  quantize,
  reorder,
  textureCompress,
  weld,
} from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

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
 * @param {Uint8Array} rawGlb raw master from Blender
 * @param {ReturnType<import('./profiles.mjs').profileFor>} profile
 * @returns {Promise<{ glb: Uint8Array, stats: { meshes: number, primitives: number, textures: number } }>}
 */
export async function optimize(rawGlb, profile) {
  const nodeIO = await getIO();
  const doc = await nodeIO.readBinary(rawGlb);
  doc.getRoot().getAsset().generator = 'career-os assets (glTF Transform)';

  const steps = [dedup(), weld()];
  if (profile.join) steps.push(flatten(), join());
  steps.push(prune());

  const textures = doc.getRoot().listTextures();
  if (textures.length > 0 && profile.textures !== 'keep') {
    steps.push(
      textureCompress({
        encoder: await loadSharp(),
        targetFormat: profile.textures,
        resize: [profile.maxTextureSize, profile.maxTextureSize],
      }),
    );
  }
  if (profile.reorder) steps.push(reorder({ encoder: MeshoptEncoder, target: 'size' }));
  if (profile.quantize) steps.push(quantize());
  if (profile.meshopt) steps.push(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));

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

/** Extensions a GLB declares as used / required, for checks and the README table. */
export async function inspect(glb) {
  const nodeIO = await getIO();
  const json = (await nodeIO.binaryToJSON(glb)).json;
  return { used: json.extensionsUsed ?? [], required: json.extensionsRequired ?? [] };
}
