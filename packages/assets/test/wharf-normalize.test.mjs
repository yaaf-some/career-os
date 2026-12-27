import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { optimize } from '../scripts/optimize.mjs';
import { normalizeWharf, WHARF_DONOR, WHARF_DYNAMIC } from '../studio/projects/wharf-normalize.mjs';

const parents = {
  bollard_tie: 'dock_shell',
  lamp_wharf: 'dock_shell',
  coat_hook: 'dock_shell',
  lamp_desk: 'dock_station_desk',
  mug_steam: 'dock_station_desk',
  specimen_jar: 'dock_station_desk',
  drip_origin: 'dock_station_haul',
};
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const png = await sharp(Buffer.from(Array.from({ length: 8 * 8 * 3 }, (_, i) => (i * 31) % 256)), {
  raw: { width: 8, height: 8, channels: 3 },
})
  .png()
  .toBuffer();
async function fixture(donor, mutation) {
  const doc = new Document(),
    buffer = doc.createBuffer(),
    scene = doc.createScene('fixture');
  const texture = doc.createTexture('atlas').setImage(png).setMimeType('image/png');
  const material = doc.createMaterial(donor ? 'paint_atlas' : 'paint');
  if (donor) material.setBaseColorTexture(texture).setNormalTexture(texture);
  if (mutation === 'real-normal')
    material.setNormalTexture(doc.createTexture('normal').setImage(png).setMimeType('image/png'));
  const roots = donor ? WHARF_DONOR : [...WHARF_DONOR, ...WHARF_DYNAMIC];
  const nodes = new Map();
  for (const name of roots) {
    if (mutation === 'missing' && name === 'dock_coat') continue;
    const attr = (type, arr) => doc.createAccessor().setType(type).setArray(arr).setBuffer(buffer);
    const position = attr('VEC3', new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]));
    const normal = attr('VEC3', new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]));
    const uv = attr('VEC2', new Float32Array([0, 0, 1, 0, 0, 1]));
    const color = attr('VEC4', new Float32Array([0.5, 0.5, 0.5, 1, 0.5, 0.5, 0.5, 1, 0.5, 0.5, 0.5, 1]));
    const index = attr(
      'SCALAR',
      new Uint16Array(
        mutation === 'degenerate-board' && name === 'dock_station_board' ? [0, 0, 0] : [0, 1, 2],
      ),
    );
    const prim = doc
      .createPrimitive()
      .setAttribute('POSITION', position)
      .setAttribute('NORMAL', normal)
      .setAttribute('COLOR_0', color)
      .setIndices(index)
      .setMaterial(material);
    if (mutation !== 'missing-uv') prim.setAttribute('TEXCOORD_0', uv);
    const node = doc.createNode(name).setMesh(doc.createMesh().addPrimitive(prim));
    scene.addChild(node);
    nodes.set(name, node);
    if (name === 'dock_station_board' || name === 'dock_fish_1') {
      if (mutation === 'empty-board' && name === 'dock_station_board') node.setMesh(null);
      if (mutation === 'empty-dynamic' && name === 'dock_fish_1') node.setMesh(null);
      if (mutation === 'zero-board' && name === 'dock_station_board') node.setScale([0, 0, 0]);
      if (['nested', 'zero-child', 'zero-ancestor'].includes(mutation)) {
        const mesh = node.getMesh();
        const child = doc.createNode(`${name}_child`).setMesh(mesh);
        node.setMesh(null).addChild(child);
        if (name === 'dock_station_board') {
          if (mutation === 'zero-child') child.setScale([1, 0, 1]);
          if (mutation === 'zero-ancestor') node.setScale([0, 1, 1]);
        }
      }
      if (mutation === 'shared' && name === 'dock_station_board')
        node.setMesh(nodes.get('dock_station_desk').getMesh());
    }
  }
  for (const [name, parent] of Object.entries(parents)) {
    const x = mutation === 'anchor' && name === 'lamp_desk' ? 2 : 1;
    nodes.get(parent).addChild(doc.createNode(name).setTranslation([x, 0, 0]));
  }
  return io.writeBinary(doc);
}
const stock = (await optimize(await fixture(false))).glb;
const normalize = (donor) =>
  normalizeWharf({ stock, donor, stockSha256: hash(stock), donorSha256: hash(donor) });
test('donor/stock normalization retains all state roots and anchors, deterministic bytes', async () => {
  const donor = await fixture(true),
    a = await normalize(donor),
    b = await normalize(donor);
  assert.deepEqual(a.glb, b.glb);
  assert.equal(a.receipt.triangles, WHARF_DONOR.length + WHARF_DYNAMIC.length);
  assert.equal(Object.keys(a.receipt.dynamic).length, WHARF_DYNAMIC.length);
  assert(a.glb.length < 350000);
});
test('reject mismatched pin, missing donor root, changed anchor and independent normal map', async () => {
  const donor = await fixture(true);
  await assert.rejects(
    normalizeWharf({ stock, donor, stockSha256: hash(stock), donorSha256: '0'.repeat(64) }),
    /pin\/size/,
  );
  await assert.rejects(normalize(await fixture(true, 'missing')), /root set/);
  await assert.rejects(normalize(await fixture(true, 'anchor')), /anchor changed/);
  await assert.rejects(normalize(await fixture(true, 'real-normal')), /independent normal map/);
  await assert.rejects(normalize(await fixture(true, 'missing-uv')), /requires normals and UVs/);
});

test('reject named empty donor and stock roots, including empty dynamic roots', async () => {
  await assert.rejects(
    normalize(await fixture(true, 'empty-board')),
    /empty wharf root geometry: dock_station_board/,
  );
  await assert.rejects(
    normalize(await fixture(true, 'degenerate-board')),
    /empty wharf root geometry: dock_station_board/,
  );
  const donor = await fixture(true);
  for (const [mutation, name] of [
    ['empty-board', 'dock_station_board'],
    ['empty-dynamic', 'dock_fish_1'],
  ]) {
    const empty = await fixture(false, mutation);
    await assert.rejects(
      normalizeWharf({ stock: empty, donor, stockSha256: hash(empty), donorSha256: hash(donor) }),
      new RegExp(`empty wharf root geometry: ${name}`),
    );
  }
});
test('reachable child mesh and shared instance roots count without loss', async () => {
  const nested = (await optimize(await fixture(false, 'nested'))).glb,
    donor = await fixture(true, 'nested');
  const a = await normalizeWharf({
    stock: nested,
    donor,
    stockSha256: hash(nested),
    donorSha256: hash(donor),
  });
  const b = await normalize(await fixture(true, 'shared'));
  for (const r of [a, b]) assert.equal(r.receipt.triangles, WHARF_DONOR.length + WHARF_DYNAMIC.length);
});

test('reject collapsed mesh world transforms, including collapsed ancestors', async () => {
  for (const mutation of ['zero-board', 'zero-child', 'zero-ancestor']) {
    await assert.rejects(
      normalize(await fixture(true, mutation)),
      /singular wharf world transform: dock_station_board/,
    );
  }
  const donor = await fixture(true);
  const collapsedStock = await fixture(false, 'zero-board');
  await assert.rejects(
    normalizeWharf({
      stock: collapsedStock,
      donor,
      stockSha256: hash(collapsedStock),
      donorSha256: hash(donor),
    }),
    /singular wharf world transform: dock_station_board/,
  );
});
