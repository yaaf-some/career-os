import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Document, NodeIO } from '@gltf-transform/core';
import { splitEmissive } from '../scripts/split-emissive.mjs';

let sharp = null;
try {
  sharp = (await import('sharp')).default;
} catch {
  // sharp is an optional dependency; the test is skipped without it
}

/** Two triangles on a 2x1 atlas: the left one samples a dark pixel, the right one an orange (lit) pixel. */
async function atlasGlb() {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const position = doc
    .createAccessor()
    .setType('VEC3')
    .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0, 0, 3, 0, 0, 2, 1, 0]))
    .setBuffer(buffer);
  const uv = doc
    .createAccessor()
    .setType('VEC2')
    .setArray(new Float32Array([0.2, 0.5, 0.25, 0.5, 0.2, 0.55, 0.75, 0.5, 0.8, 0.5, 0.75, 0.55]))
    .setBuffer(buffer);
  const indices = doc
    .createAccessor()
    .setType('SCALAR')
    .setArray(new Uint16Array([0, 1, 2, 3, 4, 5]))
    .setBuffer(buffer);
  const emissive = await sharp(Buffer.from([0, 0, 0, 255, 120, 60, 20, 255]), {
    raw: { width: 2, height: 1, channels: 4 },
  })
    .png()
    .toBuffer();
  const texture = doc.createTexture('emissive').setImage(new Uint8Array(emissive)).setMimeType('image/png');
  const material = doc.createMaterial('atlas').setEmissiveTexture(texture);
  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', position)
    .setAttribute('TEXCOORD_0', uv)
    .setIndices(indices)
    .setMaterial(material);
  const mesh = doc.createMesh('sp_test').addPrimitive(prim);
  doc.createScene().addChild(doc.createNode('sp_test').setMesh(mesh));
  return new NodeIO().writeBinary(doc);
}

test('moves lit triangles to a <name>_lamp material and drops unused maps', { skip: !sharp }, async () => {
  const { glb, moved, total } = await splitEmissive(await atlasGlb(), { name: 'kit' });
  assert.equal(total, 2);
  assert.equal(moved, 1);

  const out = await new NodeIO().readBinary(glb);
  const [mesh] = out.getRoot().listMeshes();
  const prims = mesh.listPrimitives();
  assert.equal(prims.length, 2);
  const names = prims.map((p) => p.getMaterial().getName()).sort();
  assert.deepEqual(names, ['kit', 'kit_lamp']);
  for (const p of prims) assert.equal(p.getIndices().getCount(), 3);
  for (const m of out.getRoot().listMaterials()) assert.equal(m.getEmissiveTexture(), null);
  assert.equal(out.getRoot().listTextures().length, 0);
});

test('leaves a GLB with no emissive map alone', { skip: !sharp }, async () => {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const position = doc
    .createAccessor()
    .setType('VEC3')
    .setArray(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]))
    .setBuffer(buffer);
  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', position)
    .setMaterial(doc.createMaterial('plain'));
  doc.createScene().addChild(doc.createNode('n').setMesh(doc.createMesh('m').addPrimitive(prim)));
  const { moved, total } = await splitEmissive(await new NodeIO().writeBinary(doc));
  assert.equal(moved, 0);
  assert.equal(total, 0);
});
