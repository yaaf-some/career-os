// glTF Transform stage: raw Blender GLB -> the one game-ready GLB the Three.js game ships.
//
// Geometry is quantized (KHR_mesh_quantization) and meshopt-compressed (EXT_meshopt_compression).
// three's MeshoptDecoder compiles its Wasm on the main thread, which the site CSP allows through
// 'wasm-unsafe-eval' (ADR-051); never call useWorkers(), since worker-src stays 'none'.
// Textures, when an asset has them, become WebP (max 2048 px), which the browser decodes itself.
// KTX2 is held: it needs a worker-src change and pays off only past about 30 MB of textures.
import { Logger, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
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

// Raw static geometry only: a lock cannot recover coordinates from a quantized export.
function checkPositionLockInput(root) {
  if (root.listAnimations().length || root.listSkins().length) {
    throw new Error('position lock requires static geometry');
  }
  const primitives = root.listMeshes().flatMap((mesh) => mesh.listPrimitives());
  if (!primitives.length) throw new Error('position lock requires triangle geometry');
  for (const primitive of primitives) {
    if (primitive.getMode() !== 4 || primitive.listTargets().length) {
      throw new Error('position lock requires static triangle lists');
    }
    const position = primitive.getAttribute('POSITION');
    const normal = primitive.getAttribute('NORMAL');
    if (position?.getComponentType() !== 5126 || position.getType() !== 'VEC3' || position.getNormalized()) {
      throw new Error('position lock requires raw Float32 POSITION');
    }
    const vertexCount = position.getCount();
    const coordinates = position.getArray();
    if (
      !Number.isInteger(vertexCount) ||
      vertexCount < 3 ||
      coordinates?.length !== vertexCount * 3 ||
      !coordinates.every(Number.isFinite)
    ) {
      throw new Error('position lock requires finite, nonempty POSITION vertices');
    }
    if (
      normal?.getComponentType() !== 5126 ||
      normal.getType() !== 'VEC3' ||
      normal.getCount() !== position.getCount() ||
      normal.getNormalized()
    ) {
      throw new Error('position lock requires raw Float32 NORMAL per vertex');
    }
    const normals = normal.getArray();
    if (normals?.length !== vertexCount * 3 || !normals.every(Number.isFinite)) {
      throw new Error('position lock requires finite NORMAL per vertex');
    }
    // Blender's raw normals are unit vectors. Allow ordinary floating-point tolerance,
    // but do not quantize a zero or grossly unnormalized normal as if it were valid.
    for (let i = 0; i < normals.length; i += 3) {
      if (Math.abs(Math.hypot(normals[i], normals[i + 1], normals[i + 2]) - 1) > 0.02) {
        throw new Error('position lock requires unit NORMAL vectors');
      }
    }
    const indices = primitive.getIndices();
    if (indices) {
      const values = indices.getArray();
      const count = indices.getCount();
      if (
        indices.getType() !== 'SCALAR' ||
        ![5121, 5123, 5125].includes(indices.getComponentType()) ||
        indices.getNormalized() ||
        !Number.isInteger(count) ||
        count < 3 ||
        count % 3 !== 0 ||
        values?.length !== count ||
        !values.every((index) => Number.isInteger(index) && index >= 0 && index < vertexCount)
      ) {
        throw new Error('position lock requires valid triangle indices');
      }
    } else if (vertexCount % 3 !== 0) {
      throw new Error('position lock requires complete nonindexed triangles');
    }
  }
}

/**
 * @param {Uint8Array} rawGlb raw export from Blender
 * @param {{ lockPositions?: boolean, profile?: "default" | "wharf-donor" }} options opt-in exact shoreline positions or reviewed donor/stock compression
 * @returns {Promise<{ glb: Uint8Array, stats: { meshes: number, primitives: number, textures: number } }>}
 */
export async function optimize(rawGlb, { lockPositions = false, profile = 'default' } = {}) {
  if (!['default', 'wharf-donor'].includes(profile) || (lockPositions && profile !== 'default')) {
    throw new Error('unsupported asset optimizer profile');
  }
  const wharf = profile === 'wharf-donor';
  const nodeIO = await getIO();
  const doc = await nodeIO.readBinary(rawGlb);
  if (lockPositions) checkPositionLockInput(doc.getRoot());
  doc.getRoot().getAsset().generator = 'career-os assets (glTF Transform)';

  // keepExtras: named anchor empties (a lamp, a chimney top, a wheel axle) carry extras so the
  // game can find them, and named empties (lantern pivot, smoke, line tip) are attachment points;
  // plain prune() drops empty leaf nodes.
  const steps = [dedup(), weld(), prune({ keepExtras: true, keepLeaves: true })];
  if (doc.getRoot().listTextures().length > 0) {
    steps.push(
      textureCompress({
        encoder: await loadSharp(),
        targetFormat: 'webp',
        resize: wharf ? [768, 768] : [MAX_TEXTURE, MAX_TEXTURE],
        ...(wharf ? { quality: 75 } : {}),
      }),
    );
  }
  steps.push(reorder({ encoder: MeshoptEncoder, target: 'size' }));
  if (lockPositions) {
    steps.push(quantize({ pattern: /^(?!POSITION$).*/ }));
  } else {
    steps.push(
      wharf ? quantize({ quantizePosition: 14, quantizeNormal: 8, quantizeTexcoord: 11 }) : quantize(),
      meshopt({ encoder: MeshoptEncoder, level: wharf ? 'high' : 'medium' }),
    );
  }
  await doc.transform(...steps);

  const root = doc.getRoot();
  if (lockPositions) {
    // meshopt() would quantize POSITION again. Its extension can instead compress
    // float coordinates losslessly; the normal remains quantized.
    for (const mesh of root.listMeshes()) {
      for (const primitive of mesh.listPrimitives()) {
        const position = primitive.getAttribute('POSITION');
        const normal = primitive.getAttribute('NORMAL');
        if (
          position?.getComponentType() !== 5126 ||
          normal?.getComponentType() !== 5122 ||
          !normal.getNormalized()
        ) {
          throw new Error('position lock requires Float32 positions and normalized Int16 normals');
        }
      }
    }
    // glTF Transform 4.5.1's extension inference misses quantized normals when
    // POSITION stays Float32. Declare the required extensions explicitly.
    doc.createExtension(KHRMeshQuantization).setRequired(true);
    doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({
      method: EXTMeshoptCompression.EncoderMethod.QUANTIZE,
    });
  }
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
