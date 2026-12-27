// Engine-neutral offline static-surface checks. Continuous swept disk is not a rigid-hull sweep.

import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { assetPath, decodeTriangles, loader, run } from './calibrate.mjs';

const EPS = 1e-8,
  MAX_TRIANGLES = 250000,
  MAX_TESTS = 8_000_000;
const ok = (v, m) => {
  if (!v) throw Error(m);
};
const sha = (b) => createHash('sha256').update(b).digest('hex');
const finite = (v, n) =>
  Array.isArray(v) && v.length === n && v.every((x) => Number.isFinite(x) && Math.abs(x) <= 1e5);
const sub = (a, b) => a.map((x, i) => x - b[i]);
const add = (a, b) => a.map((x, i) => x + b[i]);
const mul = (a, k) => a.map((x) => x * k);
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(...a);
const clamp = (t) => Math.max(0, Math.min(1, t));
const pseg = (p, a, b) => {
  const d = sub(b, a);
  return len(sub(p, add(a, mul(d, clamp(dot(sub(p, a), d) / (dot(d, d) || 1))))));
};
const orient = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
function seg2(a, b, c, d) {
  const ca = orient(a, b, c),
    da = orient(a, b, d),
    ac = orient(c, d, a),
    bc = orient(c, d, b);
  if (((ca > 0 && da < 0) || (ca < 0 && da > 0)) && ((ac > 0 && bc < 0) || (ac < 0 && bc > 0))) return 0;
  return Math.min(pseg(a, c, d), pseg(b, c, d), pseg(c, a, b), pseg(d, a, b));
}
function insideConvex(p, poly) {
  let pos = false,
    neg = false,
    area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length],
      v = orient(a, b, p);
    pos ||= v > EPS;
    neg ||= v < -EPS;
    area += orient(poly[0], a, b);
  }
  return area !== 0 && !(pos && neg);
}
function distancePoly(a, b, poly) {
  if (insideConvex(a, poly) || insideConvex(b, poly)) return 0;
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) d = Math.min(d, seg2(a, b, poly[i], poly[(i + 1) % poly.length]));
  return d;
}
// Clip the original exact decoded triangle against parallel horizontal planes.
// Projection after clipping avoids falsely treating a bridge above the band as a wall.
function clipPlane(poly, y, above) {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length],
      ina = above ? a[1] >= y - EPS : a[1] <= y + EPS,
      inb = above ? b[1] >= y - EPS : b[1] <= y + EPS;
    if (ina) out.push(a);
    if (ina !== inb) {
      const t = (y - a[1]) / (b[1] - a[1]);
      out.push(add(a, mul(sub(b, a), clamp(t))));
    }
  }
  return out;
}
const bounds = (v) =>
  [0, 1, 2].map((i) => [Math.min(...v.map((p) => p[i])), Math.max(...v.map((p) => p[i]))]);
const overlap = (a, b) => a.every((v, i) => v[0] <= b[i][1] + EPS && v[1] >= b[i][0] - EPS);
function rayTriangle(from, to, v) {
  const [a, b, c] = v,
    n = cross(sub(b, a), sub(c, a)),
    size = len(n),
    d = sub(to, from);
  // A zero-area triangle has no opaque surface. It remains in route checks, including projected lines.
  if (size === 0) return false;
  const unit = mul(n, 1 / size),
    f = dot(unit, sub(from, a)),
    g = dot(unit, sub(to, a));
  if (Math.abs(f) <= EPS && Math.abs(g) <= EPS) {
    const i = unit.map(Math.abs).indexOf(Math.max(...unit.map(Math.abs))),
      project = (p) => p.filter((_, k) => k !== i);
    return distancePoly(project(from), project(to), v.map(project)) <= EPS;
  }
  if ((f > EPS && g > EPS) || (f < -EPS && g < -EPS)) return false;
  if (Math.abs(f - g) <= EPS) return false;
  const t = f / (f - g);
  if (t < -EPS || t > 1 + EPS) return false;
  const p = add(from, mul(d, clamp(t)));
  return [a, b, c].every((x, i) => dot(unit, cross(sub(v[(i + 1) % 3], x), sub(p, x))) >= -EPS);
}
/** Instances specify actual scene placement; decoded mesh records are independent of either engine. */
export function createScene(instances, decoded) {
  ok(Array.isArray(instances) && instances.length > 0 && instances.length <= 128, 'instance count limit');
  const ids = new Set(),
    tri = [];
  for (const i of instances) {
    ok(
      typeof i.id === 'string' &&
        !ids.has(i.id) &&
        finite(i.position, 3) &&
        Number.isFinite(i.yaw) &&
        Math.abs(i.yaw) <= Math.PI * 2 &&
        Number.isFinite(i.scale) &&
        i.scale > 0 &&
        i.scale <= 100,
      'invalid placement',
    );
    ids.add(i.id);
    const source = decoded.get(i.asset);
    ok(Array.isArray(source) && source.length > 0, 'unknown placement asset');
    ok(source.length <= MAX_TRIANGLES, 'source triangle limit');
    const nodeNames = new Set(source.map((t) => t.node));
    const skip = i.excludeNodes ?? [];
    ok(
      Array.isArray(skip) &&
        skip.length <= 128 &&
        skip.every((n) => nodeNames.has(n)) &&
        new Set(skip).size === skip.length,
      'unknown/duplicate excluded node',
    );
    const cos = Math.cos(i.yaw),
      sin = Math.sin(i.yaw),
      start = tri.length;
    for (const t of source) {
      if (skip.includes(t.node)) continue;
      ok(Array.isArray(t.v) && t.v.length === 3 && t.v.every((p) => finite(p, 3)), 'invalid triangle');
      const v = t.v.map(([x, y, z]) =>
        add(i.position, mul([cos * x + sin * z, y, -sin * x + cos * z], i.scale)),
      );
      ok(
        v.every((p) => finite(p, 3)),
        'invalid transformed vertex',
      );
      tri.push({ instance: i.id, node: t.node, v, b: bounds(v) });
      ok(tri.length <= MAX_TRIANGLES, 'scene triangle limit');
    }
    ok(tri.length > start, 'empty placed geometry');
  }
  let operations = 0;
  function charge(n) {
    operations += n;
    ok(operations <= MAX_TESTS, 'spatial operation budget');
  }
  // Fixed grid with explicit conservative inclusion of every touched AABB cell.
  // Large spans fail closed rather than generating unbounded maps.
  const cellSize = 4,
    grid = new Map();
  function* cells(box) {
    const loX = Math.floor((box[0][0] - EPS) / cellSize),
      hiX = Math.floor((box[0][1] + EPS) / cellSize),
      loZ = Math.floor((box[2][0] - EPS) / cellSize),
      hiZ = Math.floor((box[2][1] + EPS) / cellSize);
    const count = (hiX - loX + 1) * (hiZ - loZ + 1);
    ok(count <= 100000, 'spatial cell span');
    charge(count);
    for (let x = loX; x <= hiX; x++) for (let z = loZ; z <= hiZ; z++) yield `${x},${z}`;
  }
  for (let k = 0; k < tri.length; k++)
    for (const cell of cells(tri[k].b)) {
      let bucket = grid.get(cell);
      if (!bucket) {
        bucket = [];
        grid.set(cell, bucket);
      }
      bucket.push(k);
    }
  function query(box) {
    const ids = new Set();
    for (const cell of cells(box)) {
      const bucket = grid.get(cell) ?? [];
      charge(bucket.length);
      for (const k of bucket) ids.add(k);
    }
    return [...ids]
      .sort((a, b) => a - b)
      .map((k) => tri[k])
      .filter((t) => overlap(box, t.b));
  }
  function checkRoute({ points, radius, yBand }) {
    ok(
      Array.isArray(points) &&
        points.length >= 2 &&
        points.length <= 2048 &&
        points.every((p) => finite(p, 2)) &&
        Number.isFinite(radius) &&
        radius > 0 &&
        radius <= 1e4 &&
        finite(yBand, 2) &&
        yBand[0] < yBand[1],
      'invalid route',
    );
    const touched = new Set();
    let candidates = 0,
      tests = 0,
      nearest = null;
    for (let j = 1; j < points.length; j++) {
      const a = points[j - 1],
        b = points[j];
      const swept = [
        [Math.min(a[0], b[0]) - radius, Math.max(a[0], b[0]) + radius],
        yBand,
        [Math.min(a[1], b[1]) - radius, Math.max(a[1], b[1]) + radius],
      ];
      for (const t of query(swept)) {
        candidates++;
        const poly = clipPlane(clipPlane(t.v, yBand[0], true), yBand[1], false).map((p) => [p[0], p[2]]);
        if (!poly.length) continue;
        touched.add(t);
        tests++;
        const d = distancePoly(a, b, poly);
        if (d <= radius + EPS && (!nearest || d < nearest.distance))
          nearest = { segment: j - 1, instance: t.instance, node: t.node, distance: d };
      }
    }
    return {
      clear: nearest === null,
      segments: points.length - 1,
      sceneTriangles: tri.length,
      bandTriangles: touched.size,
      candidates,
      tests,
      hit: nearest,
    };
  }
  function checkSight({ from, to }) {
    ok(finite(from, 3) && finite(to, 3) && len(sub(from, to)) > EPS, 'invalid sight segment');
    const box = bounds([from, to]);
    let candidates = 0,
      hit = null;
    for (const t of query(box)) {
      candidates++;
      if (rayTriangle(from, to, t.v) && !hit) hit = { instance: t.instance, node: t.node };
    }
    return { clear: hit === null, sceneTriangles: tri.length, candidates, hit };
  }
  return {
    checkRoute,
    checkSight,
    triangleCount: tri.length,
    get operations() {
      return operations;
    },
  };
}
function readJson(path, digest) {
  ok(statSync(path).size <= 1 << 20, 'scene file limit');
  const bytes = readFileSync(path);
  ok(sha(bytes) === digest, 'reviewed scene definition hash mismatch');
  return JSON.parse(bytes);
}
export async function verifyScene({ project, assets, policy, record, recordSha, scene, sceneSha }) {
  const definition = readJson(scene, sceneSha),
    verified = await run({
      project,
      assets,
      policy,
      expected: record,
      expectedSha: recordSha,
      mode: 'verify',
    });
  ok(
    definition.schema === 1 &&
      definition.calibrationSha256 === recordSha &&
      Array.isArray(definition.routes) &&
      Array.isArray(definition.sights) &&
      definition.routes.length + definition.sights.length > 0 &&
      definition.routes.length + definition.sights.length <= 256,
    'scene contract',
  );
  const p = JSON.parse(readFileSync(policy)),
    { io } = await loader(project),
    decoded = new Map();
  for (const id of new Set(definition.instances.map((i) => i.asset))) {
    ok(Object.hasOwn(verified.assets, id), 'unreviewed asset instance');
    const b = readFileSync(assetPath(assets, p.assets[id].file));
    ok(sha(b) === verified.assets[id].sha256, 'asset changed since calibration');
    decoded.set(id, await decodeTriangles(io, b));
  }
  const s = createScene(definition.instances, decoded),
    ids = new Set();
  const check = (x, f) => {
    ok(typeof x.id === 'string' && !ids.has(x.id), 'duplicate check id');
    ids.add(x.id);
    return { id: x.id, ...f(x) };
  };
  const routes = definition.routes.map((x) => check(x, s.checkRoute)),
    sights = definition.sights.map((x) => check(x, s.checkSight));
  return {
    schema: 1,
    sceneSha256: sceneSha,
    calibrationSha256: recordSha,
    assetSha256: Object.fromEntries([...decoded.keys()].sort().map((id) => [id, verified.assets[id].sha256])),
    clear: [...routes, ...sights].every((x) => x.clear),
    routes,
    sights,
    operations: s.operations,
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [project, assets, policy, record, recordSha, scene, sceneSha] = process.argv.slice(2);
    ok(sceneSha, 'usage: spatial.mjs PROJECT ASSET_DIR POLICY RECORD RECORD_SHA SCENE SCENE_SHA');
    const r = await verifyScene({ project, assets, policy, record, recordSha, scene, sceneSha });
    console.log(JSON.stringify(r, null, 2));
    if (!r.clear) process.exitCode = 1;
  } catch (e) {
    console.error('DENIED: ' + e.message);
    process.exitCode = 1;
  }
}
