// Offline calibration of trusted authored GLB snapshots. This is not a general glTF validator.

import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const sha = (b) => createHash('sha256').update(b).digest('hex');
const insist = (v, msg) => {
  if (!v) throw Error(msg);
};
const num = (n) => {
  insist(Number.isFinite(n), 'nonfinite coordinate');
  return Number(n.toFixed(6));
};
const vec = (xs) => Array.from(xs, num);
const sort = (xs) => [...xs].sort();
const same = (a, b) => stable(a) === stable(b);
function stable(x) {
  return JSON.stringify(x, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
}
function read(path, max) {
  const s = statSync(path);
  insist(s.isFile() && s.size <= max, 'file limit: ' + path);
  return readFileSync(path);
}
function json(path) {
  return JSON.parse(read(path, 1 << 20));
}
const supportedExtensions = new Set([
  'EXT_meshopt_compression',
  'KHR_mesh_quantization',
  'EXT_texture_webp',
  'KHR_texture_transform',
  'KHR_materials_emissive_strength',
  'KHR_materials_unlit',
  'KHR_materials_clearcoat',
  'KHR_materials_ior',
  'KHR_materials_specular',
  'KHR_materials_transmission',
  'KHR_materials_volume',
  'KHR_materials_sheen',
  'KHR_materials_iridescence',
  'KHR_materials_anisotropy',
]);
const safeInt = (n) => Number.isSafeInteger(n) && n >= 0;
function checkExtensions(d) {
  for (const name of [...(d.extensionsUsed ?? []), ...(d.extensionsRequired ?? [])])
    insist(supportedExtensions.has(name), `unsupported extension ${name}`);
  // A malformed file can carry an undeclared extension on a node. Reject it before NodeIO.
  function walk(v) {
    if (!v || typeof v !== 'object') return;
    for (const [k, x] of Object.entries(v)) {
      if (k === 'extras') continue;
      if (k === 'extensions') {
        insist(x && typeof x === 'object' && !Array.isArray(x), 'invalid extension object');
        for (const name of Object.keys(x))
          insist(supportedExtensions.has(name), `unsupported extension ${name}`);
      } else walk(x);
    }
  }
  walk(d);
}
function checkViews(d, binLength) {
  insist(
    safeInt(d.buffers[0].byteLength) &&
      d.buffers[0].byteLength <= binLength &&
      binLength - d.buffers[0].byteLength < 4,
    'invalid GLB buffer length',
  );
  for (const b of d.buffers)
    insist(safeInt(b.byteLength) && b.byteLength <= 64 * 1024 * 1024, 'declared buffer budget');
  let decoded = 0;
  for (const view of d.bufferViews ?? []) {
    const len = view.byteLength,
      offset = view.byteOffset ?? 0,
      buffer = d.buffers[view.buffer];
    insist(
      safeInt(len) && len > 0 && safeInt(offset) && buffer && offset + len <= buffer.byteLength,
      'invalid view range',
    );
    decoded += len;
    insist(decoded <= 64 * 1024 * 1024, 'decoded view budget');
    const m = view.extensions?.EXT_meshopt_compression;
    if (!m) continue;
    const stride = m.byteStride,
      count = m.count,
      filter = m.filter ?? 'NONE';
    // The installed reader allocates count*stride, NOT the declared view.byteLength.
    insist(
      Number.isSafeInteger(count) &&
        count > 0 &&
        Number.isSafeInteger(stride) &&
        stride > 0 &&
        stride <= 256 &&
        Number.isSafeInteger(count * stride) &&
        count * stride === len,
      'meshopt decoded length mismatch',
    );
    insist(
      m.buffer === 0 &&
        safeInt(m.byteOffset ?? 0) &&
        safeInt(m.byteLength) &&
        m.byteLength > 0 &&
        (m.byteOffset ?? 0) + m.byteLength <= d.buffers[0].byteLength,
      'meshopt encoded range',
    );
    if (m.mode === 'ATTRIBUTES') {
      insist(
        stride % 4 === 0 && ['NONE', 'OCTAHEDRAL', 'QUATERNION', 'EXPONENTIAL', 'COLOR'].includes(filter),
        'meshopt mode/filter',
      );
      if (filter === 'OCTAHEDRAL' || filter === 'COLOR')
        insist([4, 8].includes(stride), 'meshopt filter stride');
      if (filter === 'QUATERNION') insist(stride === 8, 'meshopt filter stride');
    } else
      insist(
        ['TRIANGLES', 'INDICES'].includes(m.mode) &&
          [2, 4].includes(stride) &&
          filter === 'NONE' &&
          (m.mode !== 'TRIANGLES' || count % 3 === 0),
        'meshopt mode/filter',
      );
  }
}
function header(bytes) {
  insist(
    bytes.length >= 20 &&
      bytes.readUInt32LE(0) === 0x46546c67 &&
      bytes.readUInt32LE(4) === 2 &&
      bytes.readUInt32LE(8) === bytes.length,
    'invalid GLB header',
  );
  const n = bytes.readUInt32LE(12);
  insist(n % 4 === 0 && n <= bytes.length - 20 && bytes.readUInt32LE(16) === 0x4e4f534a, 'invalid GLB JSON');
  const d = JSON.parse(bytes.subarray(20, 20 + n));
  insist(
    d.scenes?.length === 1 &&
      (d.buffers?.length === 1 ||
        (d.buffers?.length === 2 && d.buffers[1].extensions?.EXT_meshopt_compression?.fallback === true)) &&
      d.nodes?.length <= 512,
    'unsupported scene layout',
  );
  insist(
    [...(d.buffers ?? []), ...(d.images ?? [])].every((x) => x.uri === undefined),
    'external URI forbidden',
  );
  insist(
    !d.skins?.length && !(d.meshes ?? []).some((m) => m.primitives.some((p) => p.targets?.length)),
    'skin/morph unsupported',
  );
  checkExtensions(d);
  const bin = 20 + n;
  insist(
    bin + 8 <= bytes.length &&
      bytes.readUInt32LE(bin + 4) === 0x004e4942 &&
      bin + 8 + bytes.readUInt32LE(bin) === bytes.length,
    'invalid GLB BIN chunk',
  );
  checkViews(d, bytes.readUInt32LE(bin));
  insist(
    (d.accessors ?? []).every((a) => Number.isSafeInteger(a.count) && a.count > 0 && a.count <= 500000),
    'accessor count limit',
  );
  insist((d.accessors ?? []).reduce((s, a) => s + a.count, 0) <= 2_000_000, 'aggregate accessor budget');
  return d;
}
function primitiveGeometry(p, quantized) {
  const pa = p.getAttribute('POSITION'),
    ia = p.getIndices();
  insist(pa && ia && p.getMode() === 4 && ia.getCount() % 3 === 0, 'indexed triangle mesh required');
  insist(
    pa.getType() === 'VEC3' &&
      ((pa.getComponentType() === 5126 && !pa.getNormalized()) ||
        (quantized && [5120, 5121, 5122, 5123].includes(pa.getComponentType()))),
    'invalid POSITION type',
  );
  insist(
    ia.getType() === 'SCALAR' && [5121, 5123, 5125].includes(ia.getComponentType()) && !ia.getNormalized(),
    'invalid index type',
  );
  return { pa, indices: ia.getArray() };
}
export async function loader(project) {
  const req = createRequire(join(realpathSync(project), 'packages/assets/package.json'));
  const imp = async (name) => import(pathToFileURL(req.resolve(name)).href);
  const decoderPath = join(
    realpathSync(join(project, 'packages/assets/node_modules/meshoptimizer')),
    'meshopt_decoder.mjs',
  );
  const decoderSha = sha(read(decoderPath, 1 << 20));
  insist(
    decoderSha === '10b313edaa0e322b0c1b46443f6c8b186b42139fe1eca189d50c09511d0ebedc',
    'unapproved MeshoptDecoder bytes',
  );
  const { MeshoptDecoder } = await import(pathToFileURL(decoderPath).href);
  await MeshoptDecoder.ready;
  for (const pkg of ['@gltf-transform/core', '@gltf-transform/extensions'])
    insist(
      json(join(project, 'packages/assets/node_modules', pkg, 'package.json')).version === '4.5.1',
      'unapproved gltf-transform version',
    );
  const { NodeIO } = await imp('@gltf-transform/core');
  const { ALL_EXTENSIONS } = await imp('@gltf-transform/extensions');
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
  return { io, decoderSha };
}
function position(m, p) {
  return [
    m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
    m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
    m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
  ];
}
function recordNode(node) {
  return {
    name: node.getName(),
    parent: node.getParentNode()?.getName() ?? null,
    localTranslation: vec(node.getTranslation()),
    worldTranslation: vec(node.getWorldTranslation()),
    worldMatrix: vec(node.getWorldMatrix()),
    scale: vec(node.getScale()),
    rotation: vec(node.getRotation()),
  };
}
function bounds(roots, quantized) {
  const min = [Infinity, Infinity, Infinity],
    max = [-Infinity, -Infinity, -Infinity];
  let vertices = 0,
    triangles = 0;
  function visit(n) {
    for (const p of n.getMesh()?.listPrimitives() ?? []) {
      const { pa: positionAccessor, indices } = primitiveGeometry(p, quantized);
      const count = positionAccessor.getCount();
      vertices += count;
      triangles += indices.length / 3;
      insist(vertices <= 500000 && triangles <= 500000, 'geometry budget');
      for (const i of indices) insist(Number.isInteger(i) && i >= 0 && i < count, 'decoded index range');
      const m = n.getWorldMatrix();
      const point = [];
      for (let i = 0; i < count; i++)
        for (const [axis, value] of position(m, positionAccessor.getElement(i, point)).entries()) {
          insist(Number.isFinite(value), 'nonfinite position');
          min[axis] = Math.min(min[axis], value);
          max[axis] = Math.max(max[axis], value);
        }
    }
    for (const c of n.listChildren()) visit(c);
  }
  for (const n of roots) visit(n);
  insist(vertices > 0, 'empty visual geometry');
  return { min: vec(min), max: vec(max), vertices, triangles };
}
function clips(root) {
  return root
    .listAnimations()
    .map((animation) => {
      const tracks = animation
        .listChannels()
        .map((channel) => {
          const sampler = channel.getSampler(),
            input = sampler?.getInput(),
            output = sampler?.getOutput();
          insist(
            input &&
              output &&
              input.getType() === 'SCALAR' &&
              input.getComponentType() === 5126 &&
              !input.getNormalized(),
            'invalid animation input accessor',
          );
          const times = Array.from(input.getArray());
          insist(
            times.length > 1 &&
              times.length < 10000 &&
              times.every((x, i) => Number.isFinite(x) && x >= 0 && (!i || x > times[i - 1])),
            'invalid decoded animation time',
          );
          const target = channel.getTargetNode()?.getName();
          insist(target, 'animation target missing');
          const interpolation = sampler.getInterpolation(),
            path = channel.getTargetPath();
          insist(
            ['LINEAR', 'STEP', 'CUBICSPLINE'].includes(interpolation),
            'unsupported animation interpolation',
          );
          insist(['translation', 'rotation', 'scale'].includes(path), 'unsupported animation path');
          const rotation = path === 'rotation',
            cubic = interpolation === 'CUBICSPLINE',
            ctype = output.getComponentType();
          insist(
            output.getType() === (rotation ? 'VEC4' : 'VEC3') &&
              ((ctype === 5126 && !output.getNormalized()) ||
                (rotation && [5120, 5121, 5122, 5123].includes(ctype) && output.getNormalized())),
            'invalid animation output type',
          );
          insist(!cubic || ctype === 5126, 'cubic animation output must be float');
          const expected = times.length * (interpolation === 'CUBICSPLINE' ? 3 : 1);
          insist(
            output.getCount() === expected && Array.from(output.getArray()).every(Number.isFinite),
            'invalid animation output',
          );
          // Cubic spline layout is [in-tangent, value, out-tangent] for every key;
          // only the rotation values are unit quaternions, tangents are derivatives.
          const keyIndex = (i) => (cubic ? 3 * i + 1 : i);
          if (rotation) {
            const tolerance = ctype === 5126 ? 1e-4 : [5120, 5121].includes(ctype) ? 0.012 : 0.0001;
            for (let i = 0; i < times.length; i++)
              insist(
                Math.abs(Math.hypot(...output.getElement(keyIndex(i), [])) - 1) <= tolerance,
                'nonunit rotation key',
              );
          }
          return {
            target,
            path,
            interpolation,
            start: num(times[0]),
            end: num(times.at(-1)),
            keys: times.length,
            first: vec(output.getElement(keyIndex(0), [])),
            last: vec(output.getElement(keyIndex(times.length - 1), [])),
            decodedTrackSha256: sha(stable([times, Array.from(output.getArray())])),
          };
        })
        .sort((a, b) => (a.target + ':' + a.path).localeCompare(b.target + ':' + b.path));
      insist(tracks.length > 0, 'empty clip');
      return {
        name: animation.getName(),
        duration: num(Math.max(...tracks.map((t) => t.end)) - Math.min(...tracks.map((t) => t.start))),
        tracks,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
export async function inspect(io, bytes, spec) {
  const source = header(bytes);
  const quantized = source.extensionsUsed?.includes('KHR_mesh_quantization') ?? false;
  const root = (await io.readBinary(bytes)).getRoot();
  const nodes = root.listNodes();
  const names = new Map();
  for (const node of nodes) {
    const n = node.getName();
    if (!n) continue;
    insist(!names.has(n), 'duplicate node name');
    names.set(n, node);
  }
  const scene = root.listScenes()[0],
    sceneRoots = scene.listChildren();
  insist(
    sceneRoots.every((n) => n.getName()),
    'missing semantic scene root name',
  );
  const reached = new Set();
  function reach(n) {
    insist(!reached.has(n), 'repeated or cyclic node');
    reached.add(n);
    for (const c of n.listChildren()) reach(c);
  }
  sceneRoots.forEach(reach);
  insist(reached.size === nodes.length, 'unreachable node');
  function lookup(n) {
    insist(names.has(n), 'missing node ' + n);
    return names.get(n);
  }
  insist(
    spec.roles &&
      Object.keys(spec.roles).length > 0 &&
      Object.keys(spec.roles).length <= 128 &&
      spec.anchors &&
      spec.clips,
    'required calibration policy fields',
  );
  const roles = {};
  for (const [role, name] of Object.entries(spec.roles)) {
    const node = lookup(name);
    const item = recordNode(node);
    if (spec.roleParents?.[role] !== undefined)
      insist(item.parent === spec.roleParents[role], 'semantic parent ' + role);
    roles[role] = { ...item, bounds: bounds([node], quantized) };
  }
  const anchors = {};
  for (const [role, [name, parent]] of Object.entries(spec.anchors)) {
    const node = lookup(name);
    insist(node.getParentNode()?.getName() === parent, 'anchor parent ' + role);
    insist(!node.getMesh(), 'anchor carries mesh ' + role);
    anchors[role] = recordNode(node);
  }
  const animations = clips(root);
  insist(same(sort(animations.map((a) => a.name)), sort(Object.keys(spec.clips))), 'named clip set');
  for (const clip of animations) {
    const expected = spec.clips[clip.name];
    insist(Math.abs(clip.duration - expected.duration) < 1e-5, 'clip duration ' + clip.name);
    insist(
      same(sort(clip.tracks.map((t) => t.target + ':' + t.path)), sort(expected.tracks)),
      'clip tracks ' + clip.name,
    );
  }
  const allBounds = bounds(sceneRoots, quantized);
  const support = spec.support.anchor ? anchors[spec.support.anchor]?.worldTranslation : spec.support.point;
  insist(support?.length === 3, 'support datum missing');
  insist(spec.facing.length === 3 && Math.abs(Math.hypot(...spec.facing) - 1) < 1e-5, 'invalid facing');
  insist(spec.placementScale > 0 && Number.isFinite(spec.placementScale), 'invalid placement scale');
  const stationNodes = new Set([...Object.values(roles), ...Object.values(anchors)].map((n) => n.name));
  insist(
    Object.values(spec.stations ?? {}).every((n) => stationNodes.has(n)),
    'station missing calibrated role/anchor',
  );
  return {
    sha256: sha(bytes),
    bytes: bytes.length,
    units: 'metres',
    up: [0, 1, 0],
    facing: spec.facing,
    placementScale: spec.placementScale,
    semanticRoots: sort(sceneRoots.map((x) => x.getName())),
    roles,
    anchors,
    stations: spec.stations ?? {},
    animations,
    bounds: allBounds,
    support: {
      kind: spec.support.kind,
      point: vec(support),
      groundOffsetY: num(allBounds.min[1] - support[1]),
    },
    extensionsRequired: sort(source.extensionsRequired ?? []),
  };
}
// Export exact decoded static surface triangles, with node name for explicit exclusions.
// No transformed output is cached or written to source assets.
export async function decodeTriangles(io, bytes) {
  const source = header(bytes),
    quantized = source.extensionsUsed?.includes('KHR_mesh_quantization') ?? false;
  const root = (await io.readBinary(bytes)).getRoot(),
    out = [];
  let vertices = 0;
  for (const [nodeIndex, node] of root.listNodes().entries())
    for (const p of node.getMesh()?.listPrimitives() ?? []) {
      const { pa, indices: ia } = primitiveGeometry(p, quantized);
      vertices += pa.getCount();
      insist(vertices <= 500000 && out.length + ia.length / 3 <= 500000, 'mesh geometry budget');
      const m = node.getWorldMatrix(),
        v = [];
      for (let i = 0; i < pa.getCount(); i++) {
        const pt = position(m, pa.getElement(i, []));
        insist(pt.every(Number.isFinite), 'nonfinite decoded position');
        v.push(pt);
      }
      for (let i = 0; i < ia.length; i += 3) {
        const ix = [ia[i], ia[i + 1], ia[i + 2]];
        insist(
          ix.every((k) => Number.isInteger(k) && k >= 0 && k < v.length),
          'decoded index range',
        );
        out.push({ node: node.getName() || `#unnamed-${nodeIndex}`, v: ix.map((k) => v[k]) });
      }
    }
  return out;
}
export function assetPath(assets, file) {
  insist(
    typeof file === 'string' &&
      file.length <= 240 &&
      file.split('/').every((p) => /^[a-z0-9][a-z0-9._-]*$/i.test(p)) &&
      file.endsWith('.glb'),
    'unsafe asset filename',
  );
  const root = realpathSync(assets),
    absolute = realpathSync(join(root, file));
  insist(absolute.startsWith(root + '/') && dirname(absolute).startsWith(root), 'asset escapes root');
  return absolute;
}
export async function run({ project, assets, policy, expected, expectedSha, mode }) {
  const p = json(policy),
    { io, decoderSha } = await loader(project),
    result = { schema: 1, policySha256: sha(read(policy, 1 << 20)), decoderSha256: decoderSha, assets: {} };
  insist(
    p.schema === 1 && p.assets && Object.keys(p.assets).length > 0 && Object.keys(p.assets).length <= 32,
    'policy schema',
  );
  if (mode === 'verify')
    insist(
      /^[a-f0-9]{64}$/.test(expectedSha ?? '') && sha(read(expected, 1 << 20)) === expectedSha,
      'reviewed record hash mismatch',
    );
  const frozen = mode === 'verify' ? json(expected) : null;
  if (frozen)
    insist(
      frozen.schema === 1 &&
        frozen.policySha256 === result.policySha256 &&
        frozen.decoderSha256 === decoderSha,
      'calibration policy/decoder hash mismatch',
    );
  for (const [id, spec] of Object.entries(p.assets)) {
    insist(/^[a-z][a-z0-9_-]*$/.test(id), 'invalid asset id');
    const file = assetPath(assets, spec.file),
      bytes = read(file, 2_000_000);
    if (frozen) insist(frozen.assets[id]?.sha256 === sha(bytes), 'asset hash mismatch ' + id);
    const measured = await inspect(io, bytes, spec);
    if (frozen) insist(same(frozen.assets[id], measured), 'calibration drift ' + id);
    result.assets[id] = measured;
  }
  if (frozen) insist(same(frozen, result), 'record mismatch');
  return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, project, assets, policy, expected, expectedSha] = process.argv.slice(2);
  try {
    insist(
      ['measure', 'verify'].includes(mode) &&
        project &&
        assets &&
        policy &&
        (mode === 'measure' || (expected && expectedSha)),
      'usage: calibrate.mjs measure|verify TRUSTED_PROJECT ASSET_DIR POLICY [REVIEWED_RECORD REVIEWED_SHA]',
    );
    const result = await run({ project, assets, policy, expected, expectedSha, mode });
    console.log(JSON.stringify(result, null, 2));
  } catch (e) {
    console.error('DENIED: ' + e.message);
    process.exitCode = 1;
  }
}
