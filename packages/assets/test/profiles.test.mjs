// Re-runs each profile on the trawler and loads the result in the same Three.js the app
// ships (r187), so a profile change that breaks loading fails here, not on the phone.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { Box3 } from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadManifest, PKG_DIR, sha256 } from '../scripts/manifest.mjs';
import { inspect, optimize } from '../scripts/optimize.mjs';
import { profileFor } from '../scripts/profiles.mjs';

const manifest = loadManifest();
const trawler = manifest.assets.trawler;
// The godot export is plain, lossless geometry: a stand-in for the raw Blender master.
const master = new Uint8Array(readFileSync(join(PKG_DIR, trawler.exports.godot.file)));

async function load(glb) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const buf = glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength);
  const gltf = await loader.parseAsync(buf, '');
  let meshes = 0;
  let vertices = 0;
  let triangles = 0;
  gltf.scene.traverse((o) => {
    if (o.isMesh) {
      meshes++;
      vertices += o.geometry.attributes.position.count;
      triangles += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3;
    }
  });
  const box = new Box3().setFromObject(gltf.scene);
  return {
    meshes,
    vertices,
    triangles,
    size: box.max
      .clone()
      .sub(box.min)
      .toArray()
      .map((v) => v.toFixed(2)),
  };
}

describe('profiles', () => {
  it('web uses meshopt and quantization; godot uses neither', async () => {
    const web = await inspect((await optimize(master, profileFor('web'))).glb);
    assert.deepEqual(web.required.sort(), ['EXT_meshopt_compression', 'KHR_mesh_quantization']);
    const embed = await inspect((await optimize(master, profileFor('embed'))).glb);
    assert.deepEqual(embed.required, ['KHR_mesh_quantization']);
    const godot = await inspect((await optimize(master, profileFor('godot'))).glb);
    assert.deepEqual(godot.required, []);
  });

  it('every profile loads in Three.js r187 with the same parts and shape', async () => {
    const { vertices: refVertices, ...reference } = await load(master);
    for (const profile of ['web', 'embed', 'godot']) {
      const { vertices, ...shape } = await load((await optimize(master, profileFor(profile))).glb);
      assert.deepEqual(shape, reference, profile);
      // Quantization can make some vertices identical, and meshopt then merges them. Triangles stay the same.
      assert.ok(vertices <= refVertices, `${profile}: ${vertices} vertices > ${refVertices}`);
    }
  });

  it('is deterministic, so content hashes are stable', async () => {
    const a = await optimize(master, profileFor('web'));
    const b = await optimize(master, profileFor('web'));
    assert.equal(sha256(a.glb), sha256(b.glb));
  });

  it('refuses texture formats it cannot ship yet', () => {
    assert.throws(() => profileFor('web', { textures: 'ktx2' }), /KTX2 is held/);
  });
});
