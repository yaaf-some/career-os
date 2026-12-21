// Contact check for studio models: every primitive must touch the rest of the model (or the water
// line), so nothing floats. A spire a few centimetres above its roof is the classic miss: each
// primitive was placed by hand, so only a geometric check notices.
//
// Primitives are the connected vertex components of Sculta's parts GLB (one per box, cylinder...).
// Two touch when a triangle edge of one passes through a triangle of the other, or the surfaces come
// within `tol` game units. Components that connect to nothing on the ground (y <= tol) are islands.

import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Distance from point p to triangle (a, b, c) (Ericson, Real-Time Collision Detection). */
function pointTri(p, a, b, c) {
  const ab = sub(b, a);
  const ac = sub(c, a);
  const ap = sub(p, a);
  const d1 = dot(ab, ap);
  const d2 = dot(ac, ap);
  let q;
  if (d1 <= 0 && d2 <= 0) q = a;
  else {
    const bp = sub(p, b);
    const d3 = dot(ab, bp);
    const d4 = dot(ac, bp);
    const cp = sub(p, c);
    const d5 = dot(ab, cp);
    const d6 = dot(ac, cp);
    if (d3 >= 0 && d4 <= d3) q = b;
    else if (d1 * d4 - d3 * d2 <= 0 && d1 >= 0 && d3 <= 0) q = a.map((x, i) => x + ab[i] * (d1 / (d1 - d3)));
    else if (d6 >= 0 && d5 <= d6) q = c;
    else if (d5 * d2 - d1 * d6 <= 0 && d2 >= 0 && d6 <= 0) q = a.map((x, i) => x + ac[i] * (d2 / (d2 - d6)));
    else if (d3 * d6 - d5 * d4 <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
      const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
      q = b.map((x, i) => x + (c[i] - x) * w);
    } else {
      const n = cross(ab, ac);
      const l = Math.hypot(...n) || 1;
      return Math.abs(dot(ap, n)) / l;
    }
  }
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** Does segment p-q pass through triangle (a, b, c)? Moller-Trumbore on the segment. */
function segTri(p, q, a, b, c) {
  const d = sub(q, p);
  const e1 = sub(b, a);
  const e2 = sub(c, a);
  const h = cross(d, e2);
  const det = dot(e1, h);
  if (Math.abs(det) < 1e-12) return false;
  const f = 1 / det;
  const s = sub(p, a);
  const u = f * dot(s, h);
  if (u < 0 || u > 1) return false;
  const qv = cross(s, e1);
  const v = f * dot(d, qv);
  if (v < 0 || u + v > 1) return false;
  const t = f * dot(e2, qv);
  return t >= 0 && t <= 1;
}

/** The piece a Sculta part belongs to: parts are named <piece>__<material>_<rrggbb>_j<n>_<chunk>. */
export function pieceOf(part) {
  return part.includes('__') ? part.slice(0, part.indexOf('__')) : '';
}

/** Load the parts GLB into primitives: {tris: [[a,b,c]...], min, max, part}. Y up, world space. */
export async function loadPrimitives(path) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const doc = await io.read(path);
  const out = [];
  for (const node of doc.getRoot().listNodes()) {
    const mesh = node.getMesh();
    if (!mesh) continue;
    const w = node.getWorldMatrix();
    const xf = (x, y, z) => [
      w[0] * x + w[4] * y + w[8] * z + w[12],
      w[1] * x + w[5] * y + w[9] * z + w[13],
      w[2] * x + w[6] * y + w[10] * z + w[14],
    ];
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION').getArray();
      const idx = prim.getIndices()?.getArray() ?? Uint32Array.from({ length: pos.length / 3 }, (_, i) => i);
      // union-find over vertices that share a position (flat shading splits them): one component per solid
      const parent = new Int32Array(pos.length / 3).map((_, i) => i);
      const seen = new Map();
      for (let i = 0; i < pos.length / 3; i++) {
        const key = `${Math.round(pos[i * 3] * 1e4)},${Math.round(pos[i * 3 + 1] * 1e4)},${Math.round(pos[i * 3 + 2] * 1e4)}`;
        if (seen.has(key)) parent[i] = seen.get(key);
        else seen.set(key, i);
      }
      const find = (i) => {
        while (parent[i] !== i) i = parent[i] = parent[parent[i]];
        return i;
      };
      for (let t = 0; t < idx.length; t += 3) {
        parent[find(idx[t + 1])] = find(idx[t]);
        parent[find(idx[t + 2])] = find(idx[t]);
      }
      const groups = new Map();
      for (let t = 0; t < idx.length; t += 3) {
        const r = find(idx[t]);
        if (!groups.has(r)) groups.set(r, []);
        groups
          .get(r)
          .push(
            [0, 1, 2].map((k) => xf(pos[idx[t + k] * 3], pos[idx[t + k] * 3 + 1], pos[idx[t + k] * 3 + 2])),
          );
      }
      for (const tris of groups.values()) {
        const min = [Infinity, Infinity, Infinity];
        const max = [-Infinity, -Infinity, -Infinity];
        for (const tri of tris)
          for (const v of tri)
            for (let k = 0; k < 3; k++) {
              min[k] = Math.min(min[k], v[k]);
              max[k] = Math.max(max[k], v[k]);
            }
        out.push({
          tris,
          min,
          max,
          part: node.getName(),
          material: prim.getMaterial()?.getName(),
          center: min.map((x, k) => Number(((x + max[k]) / 2).toFixed(3))),
        });
      }
    }
  }
  return out;
}

function touches(A, B, tol) {
  for (let k = 0; k < 3; k++) if (A.min[k] > B.max[k] + tol || B.min[k] > A.max[k] + tol) return false;
  for (const [X, Y] of [
    [A, B],
    [B, A],
  ]) {
    for (const t of X.tris) {
      for (const [i, j] of [
        [0, 1],
        [1, 2],
        [2, 0],
      ])
        for (const u of Y.tris) if (segTri(t[i], t[j], u[0], u[1], u[2])) return true;
      for (const v of t) for (const u of Y.tris) if (pointTri(v, u[0], u[1], u[2]) <= tol) return true;
    }
  }
  return false;
}

/** Smallest vertex-to-surface distance between two primitives (for the report). */
function gap(A, B) {
  let best = Infinity;
  for (const [X, Y] of [
    [A, B],
    [B, A],
  ])
    for (const t of X.tris)
      for (const v of t) for (const u of Y.tris) best = Math.min(best, pointTri(v, u[0], u[1], u[2]));
  return best;
}

/**
 * @returns {{primitives:number, floating:{part:string, center:number[], size:number[], nearest:number, near:number[]}[]}}
 * Y-up world coordinates; the ground is the water plane y = 0.
 */
export async function checkContacts(path, { tol = 0.015, nearMiss = 0.05, piece = null } = {}) {
  const prims = (await loadPrimitives(path)).filter((p) => piece === null || pieceOf(p.part) === piece);
  const n = prims.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const ground = n; // virtual node
  parent.push(ground);
  for (let i = 0; i < n; i++) if (prims[i].min[1] <= tol) parent[find(i)] = find(ground);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      if (find(i) === find(j)) continue;
      if (touches(prims[i], prims[j], tol)) parent[find(i)] = find(j);
    }
  }
  // near misses: pairs that do not touch but come within nearMiss of each other. Not an error (a
  // lantern hung under a roof is fine), but a gap this small is the kind that reads as a floating part.
  const nearMisses = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      let apart = false;
      for (let k = 0; k < 3; k++)
        if (prims[i].min[k] > prims[j].max[k] + nearMiss || prims[j].min[k] > prims[i].max[k] + nearMiss)
          apart = true;
      if (apart || touches(prims[i], prims[j], tol)) continue;
      const d = gap(prims[i], prims[j]);
      if (d <= nearMiss)
        nearMisses.push({ a: prims[i].center, b: prims[j].center, gap: Number(d.toFixed(3)) });
    }
  }
  nearMisses.sort((p, q) => p.gap - q.gap);
  const floating = [];
  const g = find(ground);
  const islands = new Map();
  for (let i = 0; i < n; i++)
    if (find(i) !== g) (islands.get(find(i)) ?? islands.set(find(i), []).get(find(i))).push(i);
  for (const members of islands.values()) {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (const i of members)
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], prims[i].min[k]);
        max[k] = Math.max(max[k], prims[i].max[k]);
      }
    let nearest = Infinity;
    let near = null;
    for (const i of members) {
      for (let j = 0; j < n; j++) {
        if (find(j) !== g) continue;
        for (let k = 0; k < 3; k++)
          if (prims[i].min[k] > prims[j].max[k] + 0.6 || prims[j].min[k] > prims[i].max[k] + 0.6) break;
        const d = gap(prims[i], prims[j]);
        if (d < nearest) {
          nearest = d;
          near = prims[j].min.map((x, k) => (x + prims[j].max[k]) / 2);
        }
      }
    }
    floating.push({
      part: prims[members[0]].part,
      primitives: members.length,
      center: min.map((x, k) => Number(((x + max[k]) / 2).toFixed(3))),
      size: min.map((x, k) => Number((max[k] - x).toFixed(3))),
      nearest: Number(nearest.toFixed(3)),
      near: near?.map((x) => Number(x.toFixed(3))),
    });
  }
  return { primitives: n, floating, nearMisses };
}

if (process.argv[1]?.endsWith('contact.mjs')) {
  const r = await checkContacts(process.argv[2], { tol: Number(process.argv[3] ?? 0.03) });
  console.log(JSON.stringify(r, null, 1));
  process.exit(r.floating.length ? 1 : 0);
}
