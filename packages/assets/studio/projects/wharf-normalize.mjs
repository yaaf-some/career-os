// Opt-in authoring bridge: keep original dynamic stock roots, replace only the
// reviewed authored donor roots. Direct Blender roundtrip changes legacy
// geometry and exceeds the model budget. Do not call this from the game.
import { createHash } from 'node:crypto';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { mergeDocuments, unpartition } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { optimize } from '../../scripts/optimize.mjs';

export const WHARF_DONOR = [
  'dock_shell',
  'dock_station_desk',
  'dock_station_haul',
  'dock_station_board',
  'dock_coat',
  ...Array.from({ length: 5 }, (_, i) => `dock_slip_${i + 1}`),
  ...Array.from({ length: 4 }, (_, i) => `dock_stack_${i + 1}`),
];
export const WHARF_DYNAMIC = [
  'dock_tentacle',
  'dock_ichor',
  ...Array.from({ length: 4 }, (_, i) => `dock_fish_${i + 1}`),
  ...['a', 'b', 'c'].map((id) => `dock_fish_strange_${id}`),
];
const ANCHOR_PARENTS = {
  bollard_tie: 'dock_shell',
  lamp_wharf: 'dock_shell',
  coat_hook: 'dock_shell',
  lamp_desk: 'dock_station_desk',
  mug_steam: 'dock_station_desk',
  specimen_jar: 'dock_station_desk',
  drip_origin: 'dock_station_haul',
};
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const fail = (message) => {
  throw new Error(message);
};
function checkBytes(bytes, pin, sizeLimit, label) {
  if (
    !(bytes instanceof Uint8Array) ||
    bytes.length > sizeLimit ||
    bytes.length < 20 ||
    !/^[a-f0-9]{64}$/.test(pin) ||
    sha256(bytes) !== pin
  )
    fail(`${label} byte pin/size mismatch`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    view.getUint32(0, true) !== 0x46546c67 ||
    view.getUint32(4, true) !== 2 ||
    view.getUint32(8, true) !== bytes.length ||
    view.getUint32(16, true) !== 0x4e4f534a
  )
    fail('invalid GLB envelope');
  const size = view.getUint32(12, true);
  if (size > bytes.length - 20) fail('invalid GLB JSON length');
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + size)));
  if ([...(json.buffers ?? []), ...(json.images ?? [])].some((entry) => entry.uri !== undefined))
    fail('external GLB resource rejected');
}
function sceneOf(doc, names) {
  const root = doc.getRoot();
  if (root.listScenes().length !== 1 || root.listAnimations().length || root.listSkins().length)
    fail('static single-scene wharf required');
  const scene = root.listScenes()[0];
  const actual = scene
    .listChildren()
    .map((node) => node.getName())
    .sort();
  if (actual.join(',') !== [...names].sort().join(',')) fail('unexpected wharf root set');
  const named = root
    .listNodes()
    .map((n) => n.getName())
    .filter(Boolean);
  if (new Set(named).size !== named.length) fail('duplicate node names');
  const meshCounts = new Map();
  const visited = new Set();
  function countMesh(mesh) {
    if (meshCounts.has(mesh)) return meshCounts.get(mesh);
    let triangles = 0,
      surface = false;
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION'),
        indices = prim.getIndices();
      if (
        prim.getMode() !== 4 ||
        prim.listTargets().length ||
        !pos ||
        pos.getType() !== 'VEC3' ||
        !indices ||
        indices.getType() !== 'SCALAR' ||
        indices.getCount() % 3 ||
        !pos.getArray().every(Number.isFinite) ||
        !indices.getArray().every((i) => Number.isInteger(i) && i >= 0 && i < pos.getCount())
      )
        fail('invalid indexed static geometry');
      for (const accessor of prim.listAttributes())
        if (!accessor.getArray().every(Number.isFinite)) fail('invalid vertex attribute');
      triangles += indices.getCount() / 3;
      if (!surface) {
        const v = pos.getArray(),
          ids = indices.getArray();
        for (let i = 0; i < ids.length; i += 3) {
          const a = ids[i] * 3,
            b = ids[i + 1] * 3,
            c = ids[i + 2] * 3;
          const ux = v[b] - v[a],
            uy = v[b + 1] - v[a + 1],
            uz = v[b + 2] - v[a + 2];
          const vx = v[c] - v[a],
            vy = v[c + 1] - v[a + 1],
            vz = v[c + 2] - v[a + 2];
          if (uy * vz - uz * vy || uz * vx - ux * vz || ux * vy - uy * vx) {
            surface = true;
            break;
          }
        }
      }
    }
    const result = { triangles, surface };
    meshCounts.set(mesh, result);
    return result;
  }
  function checkWorldTransform(node) {
    const matrix = node.getWorldMatrix();
    if (!matrix.every(Number.isFinite)) fail(`nonfinite wharf world transform: ${node.getName()}`);
    // Relative determinant is invariant to axis units and rejects a collapsed
    // parent or mesh without imposing a minimum scale on valid instances.
    const columns = [0, 4, 8].map((i) => {
      const column = matrix.slice(i, i + 3);
      const length = Math.hypot(...column);
      if (!Number.isFinite(length) || !length) fail(`singular wharf world transform: ${node.getName()}`);
      return column.map((v) => v / length);
    });
    const [[ax, ay, az], [bx, by, bz], [cx, cy, cz]] = columns;
    const determinant = ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
    if (!Number.isFinite(determinant) || Math.abs(determinant) <= 1e-12)
      fail(`singular wharf world transform: ${node.getName()}`);
  }
  function countTree(node) {
    if (visited.has(node)) fail('duplicate reachable wharf node');
    visited.add(node);
    const mesh = node.getMesh();
    if (mesh) checkWorldTransform(node);
    const own = mesh ? countMesh(mesh) : { triangles: 0, surface: false };
    let { triangles, surface } = own;
    for (const child of node.listChildren()) {
      const nested = countTree(child);
      triangles += nested.triangles;
      surface ||= nested.surface;
    }
    if (triangles > 100000) fail('wharf triangle validation limit');
    return { triangles, surface };
  }
  // Validate the scene's actual reachable instances, not unreferenced data.
  // A mesh shared by two nodes is validated once and counted once per instance.
  const rootTriangles = Object.fromEntries(
    scene.listChildren().map((node) => {
      const { triangles, surface } = countTree(node);
      if (!surface) fail(`empty wharf root geometry: ${node.getName()}`);
      return [node.getName(), triangles];
    }),
  );
  if (visited.size !== root.listNodes().length) fail('unreachable wharf node');
  const triangles = Object.values(rootTriangles).reduce((sum, count) => sum + count, 0);
  if (triangles > 100000) fail('wharf triangle validation limit');
  return { root, scene, triangles, rootTriangles };
}

function anchors(root) {
  return Object.fromEntries(
    Object.entries(ANCHOR_PARENTS).map(([name, parent]) => {
      const node = root.listNodes().find((n) => n.getName() === name);
      if (!node || node.getParentNode()?.getName() !== parent || node.getMesh())
        fail(`invalid wharf anchor: ${name}`);
      return [name, node.getWorldMatrix()];
    }),
  );
}
function compareAnchors(a, b) {
  for (const [name, m] of Object.entries(a)) {
    if (m.some((x, i) => !Number.isFinite(b[name][i]) || Math.abs(x - b[name][i]) > 1e-6))
      fail(`wharf anchor changed: ${name}`);
  }
}
function removeTree(node) {
  for (const child of node.listChildren()) removeTree(child);
  // A stock mesh may be shared with a retained dynamic node. Prune orphaned
  // meshes after merging; never dispose shared data through a removed root.
  node.dispose();
}
// Canonical oriented triangle corners, decoded in world coordinates (microunit
// comparison), with material semantics and retained vertex colors/normals.
function dynamicDigest(root, name) {
  const node = root.listNodes().find((n) => n.getName() === name);
  if (!node) fail(`missing dynamic root: ${name}`);
  const tris = [];
  function digestNode(current) {
    const m = current.getWorldMatrix();
    for (const prim of current.getMesh()?.listPrimitives() ?? []) {
      const pos = prim.getAttribute('POSITION'),
        color = prim.getAttribute('COLOR_0'),
        normal = prim.getAttribute('NORMAL');
      const vertices = [];
      for (let i = 0; i < pos.getCount(); i++) {
        const [x, y, z] = pos.getElement(i, []);
        const world = [
          m[0] * x + m[4] * y + m[8] * z + m[12],
          m[1] * x + m[5] * y + m[9] * z + m[13],
          m[2] * x + m[6] * y + m[10] * z + m[14],
        ];
        vertices.push(
          [...world, ...(color?.getElement(i, []) ?? []), ...(normal?.getElement(i, []) ?? [])]
            .map((v) => Math.round(v * 1e6))
            .join(','),
        );
      }
      const indexes = prim.getIndices().getArray(),
        material = prim.getMaterial();
      const signature = JSON.stringify([
        material?.getName(),
        material?.getBaseColorFactor(),
        material?.getEmissiveFactor(),
        material?.getMetallicFactor(),
        material?.getRoughnessFactor(),
      ]);
      for (let i = 0; i < indexes.length; i += 3) {
        const [a, b, c] = [vertices[indexes[i]], vertices[indexes[i + 1]], vertices[indexes[i + 2]]];
        tris.push(signature + [`${a};${b};${c}`, `${b};${c};${a}`, `${c};${a};${b}`].sort()[0]);
      }
    }
    for (const child of current.listChildren()) digestNode(child);
  }
  digestNode(node);
  if (!tris.length) fail(`empty dynamic root geometry: ${name}`);
  return { triangles: tris.length, sha256: sha256(tris.sort().join('\n')) };
}
export async function normalizeWharf({ stock, donor, stockSha256, donorSha256 }) {
  checkBytes(stock, stockSha256, 350000, 'stock');
  checkBytes(donor, donorSha256, 8 * 1024 * 1024, 'donor');
  await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready]);
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
  const oldDoc = await io.readBinary(stock),
    newDoc = await io.readBinary(donor);
  const allNames = [...WHARF_DONOR, ...WHARF_DYNAMIC];
  const old = sceneOf(oldDoc, allNames),
    next = sceneOf(newDoc, WHARF_DONOR);
  const originalAnchors = anchors(old.root);
  compareAnchors(originalAnchors, anchors(next.root));
  const dynamic = Object.fromEntries(WHARF_DYNAMIC.map((name) => [name, dynamicDigest(old.root, name)]));
  // The previously authored diffuse atlas mistakenly exports as its own
  // normal texture. Remove that specific known alias; never discard a real
  // independent normal map.
  const atlasMaterials = next.root.listMaterials().filter((m) => m.getName().startsWith('paint_atlas'));
  if (!atlasMaterials.length) fail('authored donor atlas missing');
  for (const material of atlasMaterials) {
    const texture = material.getBaseColorTexture();
    if (!texture) fail('authored donor base image missing');
    if (material.getNormalTexture() && material.getNormalTexture() !== texture)
      fail('unexpected independent normal map; review separately');
    if (material.getNormalTexture() === texture) material.setNormalTexture(null);
  }
  const atlasTextures = new Set(atlasMaterials.map((m) => m.getBaseColorTexture()));
  if (atlasTextures.size !== 1) fail('expected one authored shared atlas');
  for (const mesh of next.root.listMeshes())
    for (const prim of mesh.listPrimitives()) {
      if (
        atlasMaterials.includes(prim.getMaterial()) &&
        (!prim.getAttribute('NORMAL') || !prim.getAttribute('TEXCOORD_0'))
      ) {
        fail('authored atlas primitive requires normals and UVs');
      }
    }
  for (const n of old.scene.listChildren()) if (WHARF_DONOR.includes(n.getName())) removeTree(n);
  const map = mergeDocuments(oldDoc, newDoc);
  for (const n of next.scene.listChildren()) old.scene.addChild(map.get(n));
  map.get(next.scene).dispose();
  old.root.setDefaultScene(old.scene);
  await oldDoc.transform(unpartition());
  const raw = await io.writeBinary(oldDoc);
  const result = await optimize(raw, { profile: 'wharf-donor' });
  if (result.glb.length > 350000) fail('normalized wharf exceeds existing 350000-byte model budget');
  const decoded = sceneOf(await io.readBinary(result.glb), allNames);
  const decodedAnchors = anchors(decoded.root);
  compareAnchors(originalAnchors, decodedAnchors);
  for (const [name, previous] of Object.entries(dynamic)) {
    const found = dynamicDigest(decoded.root, name);
    if (found.sha256 !== previous.sha256 || found.triangles !== previous.triangles)
      fail(`dynamic stock geometry changed: ${name}`);
  }
  const expectedTriangles = Object.values(dynamic).reduce(
    (sum, item) => sum + item.triangles,
    next.triangles,
  );
  if (decoded.triangles !== expectedTriangles) fail('donor/stock triangle count changed');
  for (const name of allNames) {
    const expected = WHARF_DONOR.includes(name) ? next.rootTriangles[name] : old.rootTriangles[name];
    if (decoded.rootTriangles[name] !== expected) fail(`wharf root triangle count changed: ${name}`);
  }
  const textures = decoded.root.listTextures();
  if (textures.length !== 1) fail('expected one shared wharf atlas');
  const texture = textures[0];
  const [width, height] = texture.getSize() ?? [];
  if (
    texture.getMimeType() !== 'image/webp' ||
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    width > 768 ||
    height > 768
  )
    fail('normalized atlas dimensions/format invalid');
  return {
    ...result,
    receipt: {
      bytes: result.glb.length,
      sha256: sha256(result.glb),
      triangles: decoded.triangles,
      stockSha256,
      donorSha256,
      dynamic,
      anchors: Object.fromEntries(
        Object.entries(decodedAnchors).map(([name, matrix]) => [
          name,
          { parent: ANCHOR_PARENTS[name], world: matrix.slice(12, 15) },
        ]),
      ),
      atlas: { width, height, bytes: texture.getImage().length },
    },
  };
}
