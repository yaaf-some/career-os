// blender/uv_wear.py relies on the optimizer keeping UVs that no embedded texture uses.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Document, NodeIO } from '@gltf-transform/core';
import { optimize } from '../scripts/optimize.mjs';

async function triangle() {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const accessor = (type, values) =>
    doc.createAccessor().setType(type).setArray(new Float32Array(values)).setBuffer(buffer);
  const prim = doc
    .createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', [0, 0, 0, 1, 0, 0, 0, 1, 0]))
    .setAttribute('TEXCOORD_0', accessor('VEC2', [0, 0, 2.5, 0, 0, 2.5]))
    .setMaterial(doc.createMaterial('paint'));
  const node = doc.createNode('thing').setMesh(doc.createMesh('thing').addPrimitive(prim));
  doc.createScene().addChild(node);
  return new NodeIO().writeBinary(doc);
}

const attributes = (glb) => {
  const json = JSON.parse(Buffer.from(glb).subarray(20, 20 + Buffer.from(glb).readUInt32LE(12)));
  return Object.keys(json.meshes[0].primitives[0].attributes).sort();
};

describe('optimize keepUvs', () => {
  it('drops unused UVs by default', async () => {
    const { glb } = await optimize(await triangle());
    assert.deepEqual(attributes(glb), ['POSITION']);
  });

  it('keeps them when asked', async () => {
    const { glb } = await optimize(await triangle(), { keepUvs: true });
    assert.deepEqual(attributes(glb), ['POSITION', 'TEXCOORD_0']);
  });
});
