// Loads every export in the same Three.js the game ships (r187), so a change to the optimizer
// that breaks loading fails here, not on the phone.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { Box3 } from 'three';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { loadManifest, PKG_DIR, sha256 } from '../scripts/manifest.mjs';
import { optimize, requiredExtensions } from '../scripts/optimize.mjs';

async function load(glb) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const gltf = await loader.parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength), '');
  let meshes = 0;
  let triangles = 0;
  gltf.scene.traverse((o) => {
    if (o.isMesh) {
      meshes++;
      triangles += (o.geometry.index?.count ?? o.geometry.attributes.position.count) / 3;
    }
  });
  const box = new Box3().setFromObject(gltf.scene);
  const size = box.max
    .clone()
    .sub(box.min)
    .toArray()
    .map((v) => v.toFixed(2));
  return { meshes, triangles, size };
}

const manifest = loadManifest();

for (const [id, asset] of Object.entries(manifest.assets)) {
  if (asset.export?.store !== 'repo') continue;
  const glb = new Uint8Array(readFileSync(join(PKG_DIR, asset.export.file)));

  describe(`${id} export`, () => {
    it('loads in Three.js r187 with the meshopt decoder', async () => {
      const shape = await load(glb);
      assert.ok(shape.meshes > 0 && shape.triangles > 0);
    });

    it('uses meshopt and quantization, as recorded in the manifest', async () => {
      const required = await requiredExtensions(glb);
      assert.deepEqual([...required].sort(), ['EXT_meshopt_compression', 'KHR_mesh_quantization']);
      assert.deepEqual(required, asset.export.extensionsRequired);
    });

    it('keeps its shape and is deterministic when optimized again', async () => {
      const a = await optimize(glb);
      const b = await optimize(glb);
      assert.equal(sha256(a.glb), sha256(b.glb));
      assert.deepEqual(await load(a.glb), await load(glb));
    });

    if (id === 'trawler') {
      it('keeps the attachment points the game reads', async () => {
        const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
        const gltf = await loader.parseAsync(
          glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength),
          '',
        );
        for (const name of ['lantern', 'smoke', 'pennant', 'line_tip']) {
          assert.ok(gltf.scene.getObjectByName(name), `${name} node is missing`);
        }
      });
    }
  });
}
