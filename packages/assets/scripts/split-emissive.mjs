// Atlas-bake post step: moves lit faces onto a second material, `<name>_lamp`.
//
// Producers that bake one atlas (Kiln, Hullyeah, Blender) merge lamp glass into the same material as everything
// else and carry its glow in an emissive map. The game's loader wants the older convention instead: lamp glass on
// its own material named `*_lamp` (stage/glbKit.ts, shaders/seaProps.ts). Any triangle whose UV centroid lands on
// a lit pixel of the emissive atlas moves to a second primitive on that material. The maps the game never samples
// (normal, ORM, emissive) and the tangents are dropped here, so the optimizer only ships albedo plus the AO in COLOR_0.
//
//   node packages/assets/scripts/split-emissive.mjs in.glb out.glb [material-name=seaprops] [threshold=0.2]
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

const LAMP_EMISSIVE = [1, 0.74, 0.36];

async function loadSharp() {
  try {
    return (await import('sharp')).default;
  } catch {
    throw new Error('split-emissive needs sharp to read the emissive atlas: run `pnpm install` in the repo');
  }
}

/**
 * @param {Uint8Array} glb atlas-baked GLB
 * @param {{ name?: string, threshold?: number }} [opts]
 * @returns {Promise<{ glb: Uint8Array, moved: number, total: number }>}
 */
export async function splitEmissive(glb, { name = 'seaprops', threshold = 0.2 } = {}) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.readBinary(glb);
  const root = doc.getRoot();
  let moved = 0;
  let total = 0;

  for (const material of root.listMaterials()) {
    const emissiveTexture = material.getEmissiveTexture();
    if (!emissiveTexture) continue;
    const sharp = await loadSharp();
    const { data, info } = await sharp(Buffer.from(emissiveTexture.getImage()))
      .raw()
      .toBuffer({ resolveWithObject: true });
    const lit = (u, v) => {
      const x = Math.min(info.width - 1, Math.max(0, Math.floor((u - Math.floor(u)) * info.width)));
      const y = Math.min(info.height - 1, Math.max(0, Math.floor((v - Math.floor(v)) * info.height)));
      const o = (y * info.width + x) * info.channels;
      return Math.max(data[o], data[o + 1], data[o + 2]) / 255 > threshold;
    };
    // A distinct emissive factor stops the optimizer's dedup() from merging the lamp material back into the base one.
    const lamp = material.clone().setName(`${name}_lamp`).setEmissiveFactor(LAMP_EMISSIVE);
    material.setName(name);

    for (const mesh of root.listMeshes()) {
      for (const prim of mesh.listPrimitives()) {
        if (prim.getMaterial() !== material) continue;
        const uv = prim.getAttribute('TEXCOORD_0');
        const index = prim.getIndices();
        const keep = [];
        const glow = [];
        const e = [0, 0];
        for (let t = 0; t < index.getCount(); t += 3) {
          const tri = [index.getScalar(t), index.getScalar(t + 1), index.getScalar(t + 2)];
          let su = 0;
          let sv = 0;
          for (const i of tri) {
            uv.getElement(i, e);
            su += e[0];
            sv += e[1];
          }
          (lit(su / 3, sv / 3) ? glow : keep).push(...tri);
          total++;
        }
        moved += glow.length / 3;
        const accessor = (arr) =>
          doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(arr)).setBuffer(index.getBuffer());
        prim.setIndices(accessor(keep));
        if (glow.length) mesh.addPrimitive(prim.clone().setIndices(accessor(glow)).setMaterial(lamp));
      }
    }
  }

  for (const material of root.listMaterials()) {
    material
      .setNormalTexture(null)
      .setEmissiveTexture(null)
      .setMetallicRoughnessTexture(null)
      .setOcclusionTexture(null);
  }
  for (const mesh of root.listMeshes())
    for (const prim of mesh.listPrimitives()) prim.setAttribute('TANGENT', null);
  for (const texture of root.listTextures()) {
    if (texture.listParents().every((p) => p.propertyType === 'Root')) texture.dispose();
  }
  return { glb: await io.writeBinary(doc), moved, total };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [input, output, name = 'seaprops', threshold = '0.2'] = process.argv.slice(2);
  if (!input || !output) {
    console.error('usage: split-emissive.mjs in.glb out.glb [material-name=seaprops] [threshold=0.2]');
    process.exit(2);
  }
  const { glb, moved, total } = await splitEmissive(new Uint8Array(readFileSync(input)), {
    name,
    threshold: Number(threshold),
  });
  writeFileSync(output, glb);
  console.log(`${output}: ${moved} of ${total} triangles moved to ${name}_lamp`);
}
