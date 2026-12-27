import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Document, NodeIO } from '@gltf-transform/core';
import { Vector3 } from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { sha256 } from '../scripts/manifest.mjs';
import { optimize, requiredExtensions } from '../scripts/optimize.mjs';

// Two independent large meshes share exact wetline knots; their local quantization volumes differ.
// This is synthetic geometry, not a game model or a change to the authored coast.
const seam = [
  [-124.125, 0, -100.375],
  [-123.8125, 0, -91.1875],
];
async function fixture({ normals = true, indexed = true } = {}) {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene('shore');
  const material = doc.createMaterial('paint');
  const sides = [
    [seam[0], seam[1], [-1600, 10, -1600], [-1550, 15, -1500]],
    [seam[1], seam[0], [-1200, 5, 1600], [-1100, 30, 1500]],
  ];
  for (const [i, corners] of sides.entries()) {
    const name = `shore_${i}`;
    const triangleIndices = [0, 1, 2, 1, 3, 2];
    const points = indexed ? corners : triangleIndices.map((j) => corners[j]);
    const pos = doc
      .createAccessor()
      .setType('VEC3')
      .setArray(new Float32Array(points.flat()))
      .setBuffer(buffer);
    const index = doc
      .createAccessor()
      .setType('SCALAR')
      .setArray(new Uint16Array(triangleIndices))
      .setBuffer(buffer);
    const primitive = doc.createPrimitive().setAttribute('POSITION', pos).setMaterial(material);
    if (indexed) primitive.setIndices(index);
    if (normals) {
      const n = doc
        .createAccessor()
        .setType('VEC3')
        .setArray(new Float32Array(points.flatMap(() => [0, 1, 0])))
        .setBuffer(buffer);
      primitive.setAttribute('NORMAL', n);
    }
    scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(primitive)));
  }
  return new NodeIO().writeBinary(doc);
}

// Single-triangle raw exporter fixture, including genuinely malformed accessor bytes.
async function invalidFixture({
  position = [0, 0, 0, 1, 0, 0, 0, 0, 1],
  normal = [0, 1, 0, 0, 1, 0, 0, 1, 0],
  index = new Uint16Array([0, 1, 2]),
} = {}) {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  const attr = (array, type) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const primitive = doc
    .createPrimitive()
    .setAttribute('POSITION', attr(new Float32Array(position), 'VEC3'))
    .setAttribute('NORMAL', attr(new Float32Array(normal), 'VEC3'));
  if (index) primitive.setIndices(attr(index, 'SCALAR'));
  scene.addChild(doc.createNode('fixture').setMesh(doc.createMesh().addPrimitive(primitive)));
  return new NodeIO().writeBinary(doc);
}
function jsonChunk(glb) {
  const bytes = Buffer.from(glb);
  return JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)).toString('utf8'));
}
function withEmptyPositionCount(glb) {
  // Keep a real BIN chunk while declaring zero vertex count. This reaches the
  // accessor reader instead of failing on a missing buffer in an empty export.
  const bytes = Buffer.from(glb);
  const json = jsonChunk(bytes);
  const accessor = json.meshes[0].primitives[0].attributes.POSITION;
  json.accessors[accessor].count = 0;
  const data = Buffer.from(JSON.stringify(json));
  const padded = Buffer.alloc(Math.ceil(data.length / 4) * 4, 0x20);
  data.copy(padded);
  const header = Buffer.from(bytes.subarray(0, 20));
  const bin = bytes.subarray(20 + bytes.readUInt32LE(12));
  header.writeUInt32LE(padded.length, 12);
  header.writeUInt32LE(header.length + padded.length + bin.length, 8);
  return Buffer.concat([header, padded, bin]);
}
async function load(glb) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  return (await loader.parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength), ''))
    .scene;
}
function receipt(scene) {
  scene.updateMatrixWorld(true);
  const triangles = [];
  const pointsByMesh = new Map();
  scene.traverse((mesh) => {
    if (!mesh.isMesh) return;
    const position = mesh.geometry.attributes.position;
    const index = mesh.geometry.index;
    const points = [];
    for (let i = 0; i < position.count; i++) {
      points.push(new Vector3().fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).toArray());
    }
    pointsByMesh.set(mesh.name, points);
    for (let i = 0; i < (index?.count ?? position.count); i += 3) {
      const p = [0, 1, 2].map((j) => points[index ? index.getX(i + j) : i + j].join(','));
      // Canonical cyclic permutation preserves winding; reordering triangles is harmless.
      triangles.push([p.join('|'), [p[1], p[2], p[0]].join('|'), [p[2], p[0], p[1]].join('|')].sort()[0]);
    }
  });
  let maxKnot = 0;
  let maxGap = 0;
  for (const knot of seam) {
    const nearest = (points) =>
      points.reduce((best, p) => (distance(p, knot) < distance(best, knot) ? p : best));
    const a = nearest(pointsByMesh.get('shore_0'));
    const b = nearest(pointsByMesh.get('shore_1'));
    maxKnot = Math.max(maxKnot, distance(a, knot), distance(b, knot));
    maxGap = Math.max(maxGap, distance(a, b));
  }
  return { triangles: triangles.sort(), maxKnot, maxGap };
}
const distance = (a, b) => Math.hypot(...a.map((n, i) => n - b[i]));

describe('opt-in shoreline position lock', () => {
  it('keeps world-space triangles, winding and shared wetline knots exactly through real decoding', async () => {
    const raw = await fixture();
    const before = receipt(await load(raw));
    const { glb } = await optimize(raw, { lockPositions: true });
    const locked = receipt(await load(glb));
    assert.deepEqual(locked, before);
    assert.equal(locked.maxGap, 0);
    assert.equal(locked.maxKnot, 0);
    assert.deepEqual([...(await requiredExtensions(glb))].sort(), [
      'EXT_meshopt_compression',
      'KHR_mesh_quantization',
    ]);
    const json = jsonChunk(glb);
    for (const mesh of json.meshes) {
      for (const primitive of mesh.primitives) {
        assert.equal(json.accessors[primitive.attributes.POSITION].componentType, 5126);
        const normal = json.accessors[primitive.attributes.NORMAL];
        assert.equal(normal.componentType, 5122);
        assert.equal(normal.normalized, true);
      }
    }
    assert.equal(sha256(glb), sha256((await optimize(raw, { lockPositions: true })).glb));
  });

  it('detects both independent quantization and a shifted shared seam', async () => {
    const raw = await fixture();
    const expected = receipt(await load(raw));
    const regular = receipt(await load((await optimize(raw)).glb));
    assert.notDeepEqual(regular.triangles, expected.triangles);
    assert.ok(regular.maxKnot > 0.001 && regular.maxGap > 0.001);
    const scene = await load((await optimize(raw, { lockPositions: true })).glb);
    scene.getObjectByName('shore_1').position.x += 0.1;
    const shifted = receipt(scene);
    assert.notDeepEqual(shifted.triangles, expected.triangles);
    assert.ok(shifted.maxGap > 0.09);
  });

  it('rejects pre-quantized positions and omitted normals rather than promising recovered precision', async () => {
    await assert.rejects(
      async () => optimize(await fixture({ normals: false }), { lockPositions: true }),
      /normal/i,
    );
    const raw = await fixture();
    const regular = await optimize(raw);
    await assert.rejects(() => optimize(regular.glb, { lockPositions: true }), /position/i);
  });

  it('rejects nonfinite or empty POSITION and invalid NORMAL data before optimizing', async () => {
    const cases = [
      [{ position: [0, NaN, 0, 1, 0, 0, 0, 0, 1] }, /position/i],
      [{ position: [0, Infinity, 0, 1, 0, 0, 0, 0, 1] }, /position/i],
      [{ position: [0, 0, 0, 1, 0, 0], normal: [0, 1, 0, 0, 1, 0] }, /position/i],
      [{ normal: [0, NaN, 0, 0, 1, 0, 0, 1, 0] }, /normal/i],
      [{ normal: [0, -Infinity, 0, 0, 1, 0, 0, 1, 0] }, /normal/i],
      // NodeIO may already reject malformed interleaved accessor bounds before our guard.
      [{ normal: [0, 1, 0, 0, 1, 0] }, /normal|outside the bounds/i],
      [{ normal: [0, 0, 0, 0, 1, 0, 0, 1, 0] }, /normal/i],
      [{ normal: [0, 10, 0, 0, 1, 0, 0, 1, 0] }, /normal/i],
    ];
    for (const [data, message] of cases) {
      const raw = await invalidFixture(data);
      await assert.rejects(() => optimize(raw, { lockPositions: true }), message);
    }
    const zero = withEmptyPositionCount(await invalidFixture());
    await assert.rejects(() => optimize(zero, { lockPositions: true }), /position/i);
  });

  it('rejects out-of-range, noninteger and incomplete indexed triangles', async () => {
    const cases = [
      new Uint16Array([0, 1, 7]),
      new Float32Array([0, 1, 1.5]),
      new Uint16Array([0, 1, 2, 0]),
      new Uint16Array(),
    ];
    for (const index of cases) {
      const raw = await invalidFixture({ index });
      await assert.rejects(() => optimize(raw, { lockPositions: true }), /index|triangle/i);
    }
  });

  it('preserves valid nonindexed triangles and rejects incomplete nonindexed triangles', async () => {
    const raw = await fixture({ indexed: false });
    assert.deepEqual(
      receipt(await load((await optimize(raw, { lockPositions: true })).glb)),
      receipt(await load(raw)),
    );
    const malformed = await invalidFixture({
      position: [0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1],
      normal: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
      index: null,
    });
    await assert.rejects(() => optimize(malformed, { lockPositions: true }), /triangle/i);
  });
});
