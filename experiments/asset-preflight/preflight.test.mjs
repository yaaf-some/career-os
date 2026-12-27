import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decodeTriangles, inspect, loader, run } from './calibrate.mjs';
import { createScene, verifyScene } from './spatial.mjs';

const project = process.env.CALIBRATION_PROJECT ?? join(dirname(fileURLToPath(import.meta.url)), '../..');
const req = createRequire(join(project, 'packages/assets/package.json'));
const { Document } = await import(pathToFileURL(req.resolve('@gltf-transform/core')).href);
const { EXTMeshGPUInstancing } = await import(pathToFileURL(req.resolve('@gltf-transform/extensions')).href);
const sha = (b) => createHash('sha256').update(b).digest('hex');
const spec = {
  file: 'wall.glb',
  roles: { wall: 'wall' },
  roleParents: { wall: null },
  anchors: { contact: ['anchor', 'wall'] },
  stations: { visit: 'anchor' },
  clips: { Cycle: { duration: 1, tracks: ['wall:rotation'] } },
  facing: [0, 0, 1],
  placementScale: 1,
  support: { kind: 'base', point: [0, 0, 0] },
};
async function model({
  anchor = 0.3,
  scale = 1,
  role = 'wall',
  clip = 'Cycle',
  duration = 1,
  offset = 0,
  outputType = 'VEC4',
  outputValues = [0, 0, 0, 1, 0, 1, 0, 0],
  interpolation = 'LINEAR',
  path = 'rotation',
  positionType = 'VEC3',
  indexValues = new Uint16Array([0, 1, 2, 0, 2, 3]),
  instanced = false,
} = {}) {
  const { io } = await loader(project),
    d = new Document(),
    b = d.createBuffer();
  const acc = (type, arr) => d.createAccessor().setType(type).setArray(arr).setBuffer(b);
  const p = d
    .createPrimitive()
    .setAttribute(
      'POSITION',
      acc(positionType, new Float32Array([offset, -1, -1, offset, 1, -1, offset, 1, 1, offset, -1, 1])),
    )
    .setIndices(acc('SCALAR', indexValues));
  const root = d.createNode(role).setScale([scale, scale, scale]).setMesh(d.createMesh().addPrimitive(p));
  root.addChild(d.createNode('anchor').setTranslation([anchor, 0.2, 0]));
  d.createScene().addChild(root);
  if (instanced) {
    const ext = d.createExtension(EXTMeshGPUInstancing).setRequired(true);
    root.setExtension(
      'EXT_mesh_gpu_instancing',
      ext.createInstancedMesh().setAttribute('TRANSLATION', acc('VEC3', new Float32Array([-5, 0, 0]))),
    );
  }
  const an = d.createAnimation(clip),
    sampler = d
      .createAnimationSampler()
      .setInput(acc('SCALAR', new Float32Array([0, duration])))
      .setOutput(acc(outputType, new Float32Array(outputValues)))
      .setInterpolation(interpolation);
  an.addSampler(sampler).addChannel(
    d.createAnimationChannel().setTargetNode(root).setTargetPath(path).setSampler(sampler),
  );
  return Buffer.from(await io.writeBinary(d));
}
const jsonWrite = (path, obj) => {
  const b = Buffer.from(JSON.stringify(obj));
  writeFileSync(path, b);
  return sha(b);
};
async function fixture(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'asset-preflight-'));
  try {
    const assets = dir,
      policy = join(dir, 'policy.json'),
      record = join(dir, 'record.json'),
      scene = join(dir, 'scene.json'),
      file = join(dir, spec.file);
    writeFileSync(file, await model());
    jsonWrite(policy, { schema: 1, assets: { wall: spec } });
    const a = await run({ project, assets, policy, mode: 'measure' }),
      recordSha = jsonWrite(record, a);
    const definition = {
      schema: 1,
      calibrationSha256: recordSha,
      instances: [{ id: 'harbor', asset: 'wall', position: [5, 0, 0], yaw: 0, scale: 1 }],
      routes: [
        {
          id: 'cross-cove',
          points: [
            [-2, 0],
            [2, 0],
          ],
          radius: 0.2,
          yBand: [-0.5, 0.5],
        },
      ],
      sights: [{ id: 'contact', from: [-2, 0, 0], to: [2, 0, 0] }],
    };
    const sceneSha = jsonWrite(scene, definition);
    await fn({ project, assets, policy, record, scene, recordSha, sceneSha, file, a, definition });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
test('exact calibration and scene pass, repeat deterministic', () =>
  fixture(async (f) => {
    const a = await verifyScene(f),
      b = await verifyScene(f);
    assert.deepEqual(a, b);
    assert.equal(a.clear, true);
    assert.equal(a.routes[0].sceneTriangles, 2);
    assert.ok(a.operations > 0 && a.operations < 100);
  }));
test('wrong valid asset SHA fails before decode', () =>
  fixture(async (f) => {
    writeFileSync(f.file, await model({ offset: 1 }));
    await assert.rejects(verifyScene(f), /asset hash mismatch/);
  }));
test('tampered reviewed record hash rejected', () =>
  fixture(async (f) => {
    writeFileSync(f.record, '{}');
    await assert.rejects(verifyScene(f), /record hash mismatch/);
  }));
for (const [label, options, reason] of [
  ['anchor drift', { anchor: 0.4 }, /calibration drift/],
  ['root scale drift', { scale: 2 }, /calibration drift/],
  ['semantic role drift', { role: 'wrong' }, /missing node/],
  ['named clip drift', { clip: 'Wrong' }, /named clip set/],
  ['decoded duration drift', { duration: 0.75 }, /clip duration/],
])
  test(label + ' even with explicitly repinned mutated asset', () =>
    fixture(async (f) => {
      const b = await model(options);
      writeFileSync(f.file, b);
      f.a.assets.wall.sha256 = sha(b);
      f.a.assets.wall.bytes = b.length;
      f.recordSha = jsonWrite(f.record, f.a);
      f.definition.calibrationSha256 = f.recordSha;
      f.sceneSha = jsonWrite(f.scene, f.definition);
      await assert.rejects(verifyScene(f), reason);
    }),
  );
test('incorrect placement digest fails, even if geometry would be clear', () =>
  fixture(async (f) => {
    f.definition.instances[0].position = [6, 0, 0];
    jsonWrite(f.scene, f.definition);
    await assert.rejects(verifyScene(f), /scene definition hash/);
  }));
test('moving wall into route and finite sight fails even on separately repinned definition', () =>
  fixture(async (f) => {
    f.definition.instances[0].position = [0, 0, 0];
    f.sceneSha = jsonWrite(f.scene, f.definition);
    const r = await verifyScene(f);
    assert.equal(r.clear, false);
    assert.equal(r.routes[0].clear, false);
    assert.equal(r.routes[0].hit.distance, 0);
    assert.equal(r.sights[0].clear, false);
    assert.equal(r.routes[0].hit.instance, 'harbor');
  }));
test('actual decoded crossing occurs between safe endpoints: rotate wall and approach diagonally', () =>
  fixture(async (f) => {
    f.definition.instances[0].position = [0, 0, 0];
    f.definition.instances[0].yaw = Math.PI / 2;
    f.definition.routes[0].points = [
      [-0.5, -2],
      [0.5, 2],
    ];
    f.sceneSha = jsonWrite(f.scene, f.definition);
    const r = await verifyScene(f);
    assert.equal(r.routes[0].clear, false);
    assert.equal(r.routes[0].hit.distance, 0);
  }));
test('overhead bridge outside vertical band is clear; coplanar ray hits', () =>
  fixture(async (f) => {
    f.definition.instances[0].position = [0, 2, 0];
    f.definition.instances[0].yaw = Math.PI / 2;
    f.definition.routes[0].points = [
      [0, -2],
      [0, 2],
    ];
    f.definition.sights[0].from = [-2, 2, 0];
    f.definition.sights[0].to = [2, 2, 0];
    f.sceneSha = jsonWrite(f.scene, f.definition);
    const r = await verifyScene(f);
    assert.equal(r.routes[0].clear, true);
    assert.equal(r.routes[0].bandTriangles, 0);
    assert.equal(r.sights[0].clear, false);
  }));
test('degenerate projected vertical edge at exact tangency fails', () => {
  const s = createScene(
    [{ id: 'wall', asset: 'w', position: [0, 0, 0], scale: 1, yaw: 0 }],
    new Map([
      [
        'w',
        [
          {
            node: 'wall',
            v: [
              [0, -1, 0],
              [0, 1, 0],
              [0, 1, 1],
            ],
          },
        ],
      ],
    ]),
  );
  assert.equal(
    s.checkRoute({
      points: [
        [0.2, -2],
        [0.2, 2],
      ],
      radius: 0.2,
      yBand: [-0.5, 0.5],
    }).clear,
    false,
  );
});
test('invalid placement and zero/negative radius reject', () => {
  const m = new Map([
    [
      'w',
      [
        {
          node: 'wall',
          v: [
            [0, -1, 0],
            [0, 1, 0],
            [0, 1, 1],
          ],
        },
      ],
    ],
  ]);
  assert.throws(
    () => createScene([{ id: 'wall', asset: 'w', position: [0, 0, 0], scale: -1, yaw: 0 }], m),
    /invalid placement/,
  );
  const s = createScene([{ id: 'wall', asset: 'w', position: [0, 0, 0], scale: 1, yaw: 0 }], m);
  assert.throws(
    () =>
      s.checkRoute({
        points: [
          [0, 0],
          [1, 0],
        ],
        radius: 0,
        yBand: [-0.5, 0.5],
      }),
    /invalid route/,
  );
});
test('invalid exclusion fails closed', () => {
  assert.throws(
    () =>
      createScene(
        [{ id: 'wall', asset: 'w', position: [0, 0, 0], scale: 1, yaw: 0, excludeNodes: ['wrong'] }],
        new Map([
          [
            'w',
            [
              {
                node: 'wall',
                v: [
                  [0, -1, 0],
                  [0, 1, 0],
                  [0, 1, 1],
                ],
              },
            ],
          ],
        ]),
      ),
    /excluded node/,
  );
});
test('direct decoder rejects a genuine renamed clip', async () => {
  const { io } = await loader(project);
  await assert.rejects(inspect(io, await model({ clip: 'other' }), spec), /named clip set/);
});
test('malformed VEC3 rotation output is refused rather than calibrated', async () => {
  const { io } = await loader(project);
  await assert.rejects(
    inspect(io, await model({ outputType: 'VEC3', outputValues: [0, 0, 0, 0, 1, 0] }), spec),
    /invalid animation output type/,
  );
});
test('zero quaternion and wrong scale shape rejected', async () => {
  const { io } = await loader(project);
  await assert.rejects(
    inspect(io, await model({ outputValues: [0, 0, 0, 0, 0, 1, 0, 0] }), spec),
    /nonunit rotation key/,
  );
  await assert.rejects(inspect(io, await model({ path: 'scale' }), spec), /invalid animation output type/);
});
test('unsupported weights and interpolation rejected', async () => {
  const { io } = await loader(project);
  await assert.rejects(inspect(io, await model({ path: 'weights' }), spec), /unsupported animation path/);
  const raw = await model();
  await assert.rejects(
    inspect(
      io,
      mutateGlb(raw, (j) => {
        j.animations[0].samplers[0].interpolation = 'SPLINE';
      }),
      spec,
    ),
    /unsupported animation interpolation/,
  );
});
const cubicValues = [0, 0, 0, 0, 0, 0, 0, 1, 3, 0, 0, 0, 0, 2, 0, 0, 0, 1, 0, 0, -2, 0, 0, 0];
test('real valid cubic rotation records values not arbitrary nonunit tangents', async () => {
  const { io } = await loader(project);
  const r = await inspect(io, await model({ interpolation: 'CUBICSPLINE', outputValues: cubicValues }), spec);
  const t = r.animations[0].tracks[0];
  assert.equal(t.keys, 2);
  assert.equal(t.interpolation, 'CUBICSPLINE');
  assert.deepEqual(t.first, [0, 0, 0, 1]);
  assert.deepEqual(t.last, [0, 1, 0, 0]);
});
test('cubic zero key and invalid triplet count rejected', async () => {
  const { io } = await loader(project),
    v = [...cubicValues];
  v[7] = 0;
  await assert.rejects(
    inspect(io, await model({ interpolation: 'CUBICSPLINE', outputValues: v }), spec),
    /nonunit rotation key/,
  );
  await assert.rejects(
    inspect(io, await model({ interpolation: 'CUBICSPLINE', outputValues: cubicValues.slice(0, -4) }), spec),
    /invalid animation output/,
  );
});
test('invalid position and index accessor semantics rejected', async () => {
  const { io } = await loader(project);
  await assert.rejects(inspect(io, await model({ positionType: 'VEC2' }), spec), /invalid POSITION type/);
  await assert.rejects(
    inspect(io, await model({ indexValues: new Float32Array([0, 1, 2, 0, 2, 3]) }), spec),
    /invalid index type/,
  );
});
function mutateGlb(buffer, modify) {
  const n = buffer.readUInt32LE(12),
    j = JSON.parse(buffer.subarray(20, 20 + n));
  modify(j);
  let data = Buffer.from(JSON.stringify(j));
  data = Buffer.concat([data, Buffer.alloc((4 - (data.length % 4)) % 4, 32)]);
  const head = Buffer.from(buffer.subarray(0, 20));
  head.writeUInt32LE(20 + data.length + buffer.length - 20 - n, 8);
  head.writeUInt32LE(data.length, 12);
  return Buffer.concat([head, data, buffer.subarray(20 + n)]);
}
test('actual valid GPU instancing geometry rejected before reader, including undeclared extension', async () => {
  const raw = await model({ offset: 5, instanced: true });
  const never = {
    readBinary() {
      throw Error('decoder must not execute');
    },
  };
  await assert.rejects(inspect(never, raw, spec), /unsupported extension EXT_mesh_gpu_instancing/);
  await assert.rejects(decodeTriangles(never, raw), /unsupported extension EXT_mesh_gpu_instancing/);
  const undeclared = mutateGlb(raw, (j) => {
    delete j.extensionsUsed;
    delete j.extensionsRequired;
  });
  await assert.rejects(inspect(never, undeclared, spec), /unsupported extension EXT_mesh_gpu_instancing/);
});
test('tiny meshopt count mismatch and invalid mode rejected before decoder allocation', async () => {
  const original = readFileSync(join(project, 'packages/assets/exports/trawler/trawler.22df4db0b15f.glb')),
    never = {
      readBinary() {
        throw Error('decoder must not execute');
      },
    };
  const get = (j) =>
    j.bufferViews.find((x) => x.extensions?.EXT_meshopt_compression).extensions.EXT_meshopt_compression;
  const bad = mutateGlb(original, (j) => {
    get(j).count += 1;
  });
  await assert.rejects(inspect(never, bad, spec), /meshopt decoded length mismatch/);
  await assert.rejects(decodeTriangles(never, bad), /meshopt decoded length mismatch/);
  const mode = mutateGlb(original, (j) => {
    get(j).mode = 'UNKNOWN';
  });
  await assert.rejects(inspect(never, mode, spec), /meshopt mode\/filter/);
});

test('seeded independent analytic wall distances at positive/negative grid boundaries', () => {
  const triangles = [
    {
      node: 'wall',
      v: [
        [0, -1, -1],
        [0, 1, -1],
        [0, 1, 1],
      ],
    },
    {
      node: 'wall',
      v: [
        [0, -1, -1],
        [0, 1, 1],
        [0, -1, 1],
      ],
    },
  ];
  let seed = 0x5a8757;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  for (const wallX of [-8, -4, 0, 4, 8]) {
    const scene = createScene(
      [{ id: 'test', asset: 'wall', position: [wallX, 0, 0], yaw: 0, scale: 1 }],
      new Map([['wall', triangles]]),
    );
    for (let k = 0; k < 80; k++) {
      const z = random() * 6 - 3,
        radius = 0.01 + random() * 0.8;
      // Route crosses the wall's x plane; true shortest distance to its z segment is analytic.
      const expected = Math.max(0, Math.abs(z) - 1) > radius + 1e-8;
      assert.equal(
        scene.checkRoute({
          points: [
            [wallX - 2, z],
            [wallX + 2, z],
          ],
          radius,
          yBand: [-0.5, 0.5],
        }).clear,
        expected,
      );
      assert.equal(
        scene.checkSight({ from: [wallX - 2, 0, z], to: [wallX + 2, 0, z] }).clear,
        Math.abs(z) > 1,
      );
      assert.equal(scene.checkSight({ from: [wallX - 2, 0, z], to: [wallX - 1, 0, z] }).clear, true);
    }
  }
});

test('oversized broadphase cell span is denied, not silently dropped', () => {
  const scene = createScene(
    [{ id: 'w', asset: 'wall', position: [0, 0, 0], yaw: 0, scale: 1 }],
    new Map([
      [
        'wall',
        [
          {
            node: 'wall',
            v: [
              [0, -1, 0],
              [0, 1, 0],
              [0, 1, 1],
            ],
          },
        ],
      ],
    ]),
  );
  assert.throws(
    () =>
      scene.checkRoute({
        points: [
          [-10000, -10000],
          [10000, 10000],
        ],
        radius: 1,
        yBand: [-1, 1],
      }),
    /spatial cell span/,
  );
});
