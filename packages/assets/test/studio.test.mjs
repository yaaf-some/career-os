import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Document, NodeIO } from '@gltf-transform/core';
import { checkContacts } from '../studio/contact.mjs';
import { finish, parsePaint } from '../studio/finish.mjs';
import { PAL, Piece } from '../studio/kit.mjs';
import { previewJob } from '../studio/preview.mjs';
import { RegionPiece } from '../studio/regions.mjs';

test('kit writes one Sculta part per material, colour and jitter, applying rotations x, y then z', () => {
  const p = new Piece('t', 1);
  p.box(PAL.timber, [1, 2, 3], [0.1, 0.2, 0.3], { rot: [Math.PI / 2, 0, Math.PI], jit: 0.05 });
  p.box(PAL.glow, [0, 0, 0], [1, 1, 1], { mat: 'glow', jit: 0 });
  const src = p.sculta();
  assert.match(
    src,
    /t__paint_5e3b2a_j5_0 = \[box\(0\.1,0\.2,0\.3\) \| rot\(90,0,0\) \| rot\(0,0,180\) \| move\(1,2,3\)\]/,
  );
  assert.match(src, /mat\("glow_f3a73c_j0", color=/);
});

test('kit chunks parts under the Sculta list limit', () => {
  const p = new Piece('t', 1);
  for (let i = 0; i < 1000; i++) p.box(PAL.timber, [i, 0, 0], [1, 1, 1], { jit: 0 });
  assert.equal(
    p
      .sculta()
      .split('\n')
      .filter((l) => l.startsWith('t__paint')).length,
    3,
  );
});

test('parsePaint reads a part material name', () => {
  assert.deepEqual(parsePaint('glow_f3a73c_j0').mat, 'glow');
  assert.equal(parsePaint('paint_5e3b2a_j8').jit, 0.08);
  assert.throws(() => parsePaint('timber'));
});

/** A plank on the water line and a slab above it, as one part each. */
async function partsGlb(dir) {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const box = (name, matName, y0, y1) => {
    const v = [];
    const f = [];
    for (const x of [0, 1]) for (const y of [y0, y1]) for (const z of [0, 1]) v.push(x, y, z);
    for (const q of [
      [0, 1, 3, 2],
      [4, 6, 7, 5],
      [0, 4, 5, 1],
      [2, 3, 7, 6],
      [0, 2, 6, 4],
      [1, 5, 7, 3],
    ])
      f.push(q[0], q[1], q[2], q[0], q[2], q[3]);
    const prim = doc
      .createPrimitive()
      .setMaterial(doc.createMaterial(matName))
      .setAttribute(
        'POSITION',
        doc.createAccessor().setType('VEC3').setArray(new Float32Array(v)).setBuffer(buffer),
      )
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(f)).setBuffer(buffer));
    return doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim));
  };
  const scene = doc.createScene();
  scene.addChild(box('p_paint_5e3b2a_j5_0', 'paint_5e3b2a_j5', 0, 0.2));
  scene.addChild(box('p_glow_f3a73c_j0_0', 'glow_f3a73c_j0', 1, 1.2));
  const path = join(dir, 'parts.glb');
  await new NodeIO().write(path, doc);
  return path;
}

test('finish merges parts into paint and glow, paints COLOR_0 with AO in alpha and keeps anchors', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-'));
  try {
    const out = join(dir, 'out.glb');
    const stats = await finish(await partsGlb(dir), out, {
      name: 'thing',
      anchors: { beacon: [1, 2, 3] },
      seed: 3,
    });
    assert.equal(stats.tris, 24);
    const doc = await new NodeIO().read(out);
    const root = doc.getRoot();
    assert.deepEqual(
      root
        .listMaterials()
        .map((m) => m.getName())
        .sort(),
      ['glow', 'paint'],
    );
    const prims = root.listMeshes()[0].listPrimitives();
    const paint = prims.find((p) => p.getMaterial().getName() === 'paint');
    const col = paint.getAttribute('COLOR_0').getArray();
    for (let i = 3; i < col.length; i += 4) assert.ok(col[i] >= 0.25 && col[i] <= 1);
    const glow = prims.find((p) => p.getMaterial().getName() === 'glow');
    assert.equal(glow.getAttribute('COLOR_0').getArray()[3], 1);
    const anchor = root.listNodes().find((n) => n.getName() === 'beacon');
    assert.deepEqual(anchor.getTranslation(), [1, 3, -2]);
    assert.equal(anchor.getExtras().waterline_anchor, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Parts GLB with a post on the water line, a slab touching its top and a spire hovering above the slab. */
async function stackGlb(dir, spireY) {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene();
  const box = (name, y0, y1) => {
    const v = [];
    for (const x of [0, 1]) for (const y of [y0, y1]) for (const z of [0, 1]) v.push(x, y, z);
    const f = [];
    for (const q of [
      [0, 1, 3, 2],
      [4, 6, 7, 5],
      [0, 4, 5, 1],
      [2, 3, 7, 6],
      [0, 2, 6, 4],
      [1, 5, 7, 3],
    ])
      f.push(q[0], q[1], q[2], q[0], q[2], q[3]);
    const prim = doc
      .createPrimitive()
      .setMaterial(doc.createMaterial('paint_5e3b2a_j5'))
      .setAttribute(
        'POSITION',
        doc.createAccessor().setType('VEC3').setArray(new Float32Array(v)).setBuffer(buffer),
      )
      .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint16Array(f)).setBuffer(buffer));
    scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(prim)));
  };
  box('post', -0.5, 1);
  box('slab', 1, 1.1);
  box('spire', spireY, spireY + 0.4);
  const path = join(dir, `stack-${spireY}.glb`);
  await new NodeIO().write(path, doc);
  return path;
}

test('contact check flags a spire that hovers above its roof and passes one built into it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-'));
  try {
    const hover = await checkContacts(await stackGlb(dir, 1.18));
    assert.equal(hover.floating.length, 1);
    assert.ok(Math.abs(hover.floating[0].nearest - 0.08) < 0.01);
    const seated = await checkContacts(await stackGlb(dir, 0.9));
    assert.equal(seated.floating.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a colour field names its own part and parses back; loftX, tube and chain write Sculta shapes', () => {
  assert.deepEqual(parsePaint('paint_fhull_j4'), {
    mat: 'paint',
    field: 'hull',
    rgb: [0.5, 0.5, 0.5],
    jit: 0.04,
  });
  const p = new Piece('boat', 1);
  p.loftX(
    0,
    [
      {
        x: 0,
        poly: [
          [0, 0],
          [1, 0],
          [0, 1],
        ],
      },
      {
        x: 1,
        poly: [
          [0, 0],
          [1, 0],
          [0, 1],
        ],
      },
    ],
    { field: 'hull' },
  );
  p.tube(
    PAL.rope,
    [
      [0, 0, 0],
      [1, 0, 0],
    ],
    0.02,
  );
  p.chain(
    PAL.rope,
    [
      [0, 0, 0],
      [0.1, 0, 0],
      [0.1, 0.1, 0],
    ],
    0.01,
  );
  const src = p.sculta();
  assert.match(
    src,
    /boat__paint_fhull_j5_0 = \[loft\(.*\| rot\(90,0,0\) \| rot\(0,0,90\) \| move\(0,0,0\)\]/,
  );
  assert.match(src, /tube\(\[\(0,0,0\),\(1,0,0\)\],r=0\.02\)/);
  assert.match(src, /mat\("paint_fhull_j5", color=\(0\.5020,0\.5020,0\.5020\)\)/);
});

test('finish paints a field per face and seats a pivot piece on an empty with the mesh on a child', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'studio-field-'));
  try {
    const doc = new Document();
    const buf = doc.createBuffer();
    const mat = doc.createMaterial('paint_fhull_j0');
    const pos = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    const prim = doc
      .createPrimitive()
      .setMaterial(mat)
      .setAttribute('POSITION', doc.createAccessor().setType('VEC3').setArray(pos).setBuffer(buf));
    const mesh = doc.createMesh('lamp__lamp_0').addPrimitive(prim);
    doc.createScene('s').addChild(doc.createNode('lamp__lamp_0').setMesh(mesh));
    const inPath = join(dir, 'in.glb');
    const outPath = join(dir, 'out.glb');
    await new NodeIO().write(inPath, doc);
    await finish(inPath, outPath, {
      pieces: [{ name: 'lamp', origin: [1, 2, 3], pivot: true }],
      fields: { hull: () => [1, 0, 0] },
    });
    const out = await new NodeIO().read(outPath);
    const root = out
      .getRoot()
      .listNodes()
      .find((n) => n.getName() === 'lamp');
    assert.deepEqual(root.getTranslation(), [1, 3, -2]);
    assert.equal(root.getMesh(), null);
    const child = root.listChildren()[0];
    const col = child.getMesh().listPrimitives()[0].getAttribute('COLOR_0').getElement(0, []);
    assert.ok(col[0] > 0.9 && col[1] < 0.05, 'the field colour (red) reaches COLOR_0');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('region pieces write one Sculta part per paint region, named for the texture step', () => {
  const p = new RegionPiece('can_buoy');
  p.band('rust_paint', [0.2, 0], [0.1, 0.4], 9);
  p.aim('iron', [0, 0, 0], [0, 0, 1], 0.01);
  p.add('lamp', 'cyl(0.07,0.06,segs=6)', { move: [0, 0, 0.65] });
  const src = p.sculta();
  assert.match(src, /^can_buoy__iron_0 = \[cyl\(0\.01,1,segs=4\) \| move\(0,0,0\.5\)\]/m);
  assert.match(src, /can_buoy__rust_paint_0 = \[cone\(0\.2,0\.1,0\.4,segs=9\) \| move\(0,0,0\.2\)\]/);
  assert.match(src, /can_buoy__lamp_0 = .*mat\("lamp"/);
});

test('preview job lists the models oldest first with the game wear texture', () => {
  const job = previewJob(['/tmp/old.glb', '/tmp/new.glb'], '/tmp/sheet.png', { pieces: ['rock_*'] });
  assert.deepEqual(job.models, [{ glb: '/tmp/old.glb' }, { glb: '/tmp/new.glb' }]);
  assert.deepEqual(job.pieces, ['rock_*']);
  assert.match(job.wear, /textures\/wear\.png$/);
  assert.equal(job.out, '/tmp/sheet.png');
});
