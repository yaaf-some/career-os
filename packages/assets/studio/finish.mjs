// Finish step of the studio pipeline: takes Sculta's one-part-per-colour GLB and writes the
// painted game master: one mesh with the two contract materials ("paint", "glow"), flat shading,
// per-face paint with a little jitter in COLOR_0 rgb, and ambient occlusion in COLOR_0 alpha.
// Anchors become named empty nodes marked with extras.waterline_anchor so prune keeps them.
//
// The look rules are docs/design/model-style.md; the numbers are the ones the Blender builder used
// (waterline_kit.py), so a model rebuilt here keeps the approved painted look.

import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { loadPrimitives, pieceOf } from './contact.mjs';
import { mulberry32 } from './kit.mjs';

const srgbToLin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const clamp01 = (x) => Math.min(1, Math.max(0, x));

/** Parse a Sculta part material name: <mat>_<rrggbb>_j<jit*100>. */
export function parsePaint(name) {
  const m = /^(paint|glow)_([0-9a-f]{6}|f[a-z0-9]+)_j(\d+)$/.exec(name);
  if (!m) throw new Error(`finish: material ${name} is not <mat>_<rrggbb|f<field>>_j<n>`);
  if (m[2].startsWith('f') && m[2].length !== 6)
    return { mat: m[1], field: m[2].slice(1), rgb: [0.5, 0.5, 0.5], jit: Number(m[3]) / 100 };
  const hex = parseInt(m[2], 16);
  return {
    mat: m[1],
    rgb: [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((v) => v / 255),
    jit: Number(m[3]) / 100,
  };
}

function jitter([r, g, b], amount, rng) {
  const v = 1 + (rng() * 2 - 1) * amount;
  const warm = (rng() * 2 - 1) * amount * 0.35;
  return [clamp01(r * v + warm), clamp01(g * v), clamp01(b * v - warm)];
}

// ---- a small BVH for ambient occlusion rays ---------------------------------------------------
function buildBvh(tris) {
  // tris: Float32Array, 9 floats per triangle
  const n = tris.length / 9;
  const cen = new Float32Array(n * 3);
  for (let i = 0; i < n; i++)
    for (let k = 0; k < 3; k++)
      cen[i * 3 + k] = (tris[i * 9 + k] + tris[i * 9 + 3 + k] + tris[i * 9 + 6 + k]) / 3;
  const order = Array.from({ length: n }, (_, i) => i);
  const nodes = []; // {min, max, left, right, start, count}
  const bounds = (a, b) => {
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = a; i < b; i++) {
      const t = order[i];
      for (let v = 0; v < 3; v++)
        for (let k = 0; k < 3; k++) {
          const x = tris[t * 9 + v * 3 + k];
          if (x < min[k]) min[k] = x;
          if (x > max[k]) max[k] = x;
        }
    }
    return { min, max };
  };
  const rec = (a, b) => {
    const { min, max } = bounds(a, b);
    const idx = nodes.length;
    const node = { min, max, left: -1, right: -1, start: a, count: b - a };
    nodes.push(node);
    if (b - a <= 4) return idx;
    const ext = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
    const axis = ext[0] > ext[1] && ext[0] > ext[2] ? 0 : ext[1] > ext[2] ? 1 : 2;
    const part = order.slice(a, b).sort((p, q) => cen[p * 3 + axis] - cen[q * 3 + axis]);
    for (let i = 0; i < part.length; i++) order[a + i] = part[i];
    const mid = (a + b) >> 1;
    node.left = rec(a, mid);
    node.right = rec(mid, b);
    node.count = 0;
    return idx;
  };
  rec(0, n);
  return { nodes, order, tris };
}

/** Nearest hit distance along a unit ray within tmax, or -1. */
function castRay(bvh, o, d, tmax) {
  const { nodes, order, tris } = bvh;
  let best = tmax;
  let hit = false;
  const stack = [0];
  const inv = [1 / (d[0] || 1e-12), 1 / (d[1] || 1e-12), 1 / (d[2] || 1e-12)];
  while (stack.length) {
    const nd = nodes[stack.pop()];
    let t0 = 0;
    let t1 = best;
    for (let k = 0; k < 3; k++) {
      let a = (nd.min[k] - o[k]) * inv[k];
      let b = (nd.max[k] - o[k]) * inv[k];
      if (a > b) [a, b] = [b, a];
      if (a > t0) t0 = a;
      if (b < t1) t1 = b;
      if (t0 > t1) break;
    }
    if (t0 > t1) continue;
    if (nd.left >= 0) {
      stack.push(nd.left, nd.right);
      continue;
    }
    for (let i = nd.start; i < nd.start + nd.count; i++) {
      const t = order[i] * 9;
      const e1 = [tris[t + 3] - tris[t], tris[t + 4] - tris[t + 1], tris[t + 5] - tris[t + 2]];
      const e2 = [tris[t + 6] - tris[t], tris[t + 7] - tris[t + 1], tris[t + 8] - tris[t + 2]];
      const p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
      const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
      if (Math.abs(det) < 1e-12) continue;
      const id = 1 / det;
      const s = [o[0] - tris[t], o[1] - tris[t + 1], o[2] - tris[t + 2]];
      const u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) * id;
      if (u < 0 || u > 1) continue;
      const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
      const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) * id;
      if (v < 0 || u + v > 1) continue;
      const dist = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) * id;
      if (dist > 1e-5 && dist < best) {
        best = dist;
        hit = true;
      }
    }
  }
  return hit ? best : -1;
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

function paintPiece(comps, { seed, aoSamples, aoDist, fields = {}, normals = true, levels = 0 }) {
  // a "face" is the triangles of one primitive that share a plane normal (a box side is two triangles):
  // they take one paint jitter and one set of corner positions for the AO, as the quad did in Blender
  const rng = mulberry32(seed * 7919 + 1);
  const faces = [];
  for (const comp of comps) {
    const { mat, rgb, jit, field } = parsePaint(comp.material);
    if (field && !fields[field]) throw new Error(`finish: no colour field named ${field}`);
    const byNormal = new Map();
    for (const t of comp.tris) {
      const n = norm(cross(sub(t[1], t[0]), sub(t[2], t[0])));
      if (!Number.isFinite(n[0])) continue;
      const key = n.map((x) => Math.round(x * 500)).join(',');
      if (!byNormal.has(key)) byNormal.set(key, { tris: [], n, mat, rgb: null });
      byNormal.get(key).tris.push(t);
    }
    for (const f of byNormal.values()) {
      let base = rgb;
      if (field) {
        // a colour field sees the face centre and normal in the source frame (Z up); glTF is (x, z, -y)
        const c = [0, 0, 0];
        for (const t of f.tris)
          for (const v of t) for (let k = 0; k < 3; k++) c[k] += v[k] / (3 * f.tris.length);
        base = fields[field]({ c: [c[0], -c[2], c[1]], n: [f.n[0], -f.n[2], f.n[1]], rng });
      }
      f.rgb = jit ? jitter(base, jit, rng) : base;
      faces.push(f);
    }
  }

  // ambient occlusion: the piece itself plus the water plane (y = 0) as a soft occluder
  const allTris = faces.flatMap((f) => f.tris);
  const tris = new Float32Array(allTris.length * 9);
  for (let i = 0; i < allTris.length; i++) for (let k = 0; k < 3; k++) tris.set(allTris[i][k], i * 9 + k * 3);
  const bvh = buildBvh(tris);
  const dirs = [];
  const drng = mulberry32(7);
  for (let i = 0; i < aoSamples; i++) {
    const u = drng();
    const v = drng();
    const r = Math.sqrt(u);
    const t = 2 * Math.PI * v;
    dirs.push([r * Math.cos(t), r * Math.sin(t), Math.sqrt(Math.max(0, 1 - u))]);
  }

  const mk = () => ({ pos: [], nrm: [], col: [], idx: [], map: new Map() });
  const out = { paint: mk(), glow: mk() };
  for (const f of faces) {
    const n = f.n;
    const up = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const tx = norm(cross(n, up));
    const ty = cross(n, tx);
    const pts = f.tris.flat();
    const centre = [0, 1, 2].map((k) => pts.reduce((s, v) => s + v[k], 0) / pts.length);
    // levels snaps colour and AO to a coarse ramp so neighbouring faces share vertices (no normals shipped)
    const snap = (x) => (levels ? Math.round(clamp01(x) * levels) / levels : x);
    const lin = f.rgb.map((x) => srgbToLin(snap(x)));
    const o = out[f.mat];
    const aoAt = new Map();
    for (const t of f.tris) {
      for (const v of t) {
        const vk = v.map((x) => Math.round(x * 1e5)).join(',');
        let ao = aoAt.get(vk);
        if (ao === undefined) {
          ao = 1;
          if (f.mat !== 'glow') {
            const origin = [0, 1, 2].map((k) => v[k] * 0.7 + centre[k] * 0.3 + n[k] * 0.004);
            let hit = 0;
            for (const dv of dirs) {
              const d = [0, 1, 2].map((k) => tx[k] * dv[0] + ty[k] * dv[1] + n[k] * dv[2]);
              const dist = castRay(bvh, origin, d, aoDist);
              if (dist >= 0) hit += 1 - (dist / aoDist) ** 2 * 0.6;
              else if (d[1] < 0 && origin[1] > 0 && origin[1] / -d[1] < aoDist) hit += 0.35;
            }
            ao = 0.25 + 0.75 * Math.max(0, 1 - hit / dirs.length) ** 1.4;
          }
          aoAt.set(vk, ao);
        }
        const aoQ = snap(ao);
        const key = `${vk}|${normals ? n.map((x) => x.toFixed(3)) : ''}|${lin.map((x) => x.toFixed(4))}|${aoQ.toFixed(4)}`;
        let id = o.map.get(key);
        if (id === undefined) {
          id = o.pos.length / 3;
          o.map.set(key, id);
          o.pos.push(...v);
          o.nrm.push(...n);
          o.col.push(lin[0], lin[1], lin[2], aoQ);
        }
        o.idx.push(id);
      }
    }
  }
  return { out, tris: allTris.length };
}

/**
 * @param {string} inPath Sculta GLB (Y up, one node per part)
 * @param {{fields?:Record<string,(f:{c:number[],n:number[],rng:()=>number})=>number[]>, name?:string, anchors?:Record<string,number[]>, seed?:number, pieces?:{name:string,seed?:number,anchors?:Record<string,number[]>}[], aoSamples?:number, aoDist?:number}} opt
 * One node per piece, each with its own mesh (paint and glow primitives) and anchor children.
 * Anchors are Z-up source coordinates. A single-piece model may use name/anchors/seed directly.
 */
export async function finish(
  inPath,
  outPath,
  {
    name,
    anchors = {},
    seed = 1,
    pieces,
    aoSamples = 18,
    aoDist = 0.9,
    fields = {},
    normals = true,
    levels = 0,
  },
) {
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const list = pieces ?? [{ name, anchors, seed }];
  const comps = await loadPrimitives(inPath);
  const doc = new Document();
  const buf = doc.createBuffer();
  const mats = {
    paint: doc
      .createMaterial('paint')
      .setBaseColorFactor([1, 1, 1, 1])
      .setRoughnessFactor(0.85)
      .setMetallicFactor(0)
      .setDoubleSided(true),
    glow: doc
      .createMaterial('glow')
      .setBaseColorFactor([srgbToLin(0xf3 / 255), srgbToLin(0xa7 / 255), srgbToLin(0x3c / 255), 1])
      .setEmissiveFactor([1, 0.55, 0.18])
      .setRoughnessFactor(0.5)
      .setMetallicFactor(0)
      .setDoubleSided(true),
  };
  const scene = doc.createScene(list[0].name);
  const total = { tris: 0, paint: 0, glow: 0, vertices: 0, pieces: {} };
  for (const piece of list) {
    const mine = comps.filter((c) => (list.length === 1 ? true : pieceOf(c.part) === piece.name));
    if (!mine.length) throw new Error(`finish: no parts for piece ${piece.name}`);
    const { out, tris } = paintPiece(mine, {
      seed: piece.seed ?? 1,
      aoSamples,
      aoDist,
      fields,
      normals,
      levels,
    });
    const mesh = doc.createMesh(piece.name);
    for (const key of ['paint', 'glow']) {
      const o = out[key];
      if (!o.pos.length) continue;
      const prim = doc
        .createPrimitive()
        .setMaterial(mats[key])
        .setIndices(doc.createAccessor().setType('SCALAR').setArray(new Uint32Array(o.idx)).setBuffer(buf))
        .setAttribute(
          'POSITION',
          doc.createAccessor().setType('VEC3').setArray(new Float32Array(o.pos)).setBuffer(buf),
        )
        .setAttribute(
          'COLOR_0',
          doc.createAccessor().setType('VEC4').setArray(new Float32Array(o.col)).setBuffer(buf),
        );
      if (normals)
        prim.setAttribute(
          'NORMAL',
          doc.createAccessor().setType('VEC3').setArray(new Float32Array(o.nrm)).setBuffer(buf),
        );
      mesh.addPrimitive(prim);
    }
    // a pivot piece is an empty at its origin with the mesh on a child (the game re-homes the children)
    const root = doc.createNode(piece.name);
    if (piece.pivot) root.addChild(doc.createNode(`${piece.name}_mesh`).setMesh(mesh));
    else root.setMesh(mesh);
    // a piece built around its own origin (a swinging lantern) sits at piece.origin (Z up source)
    if (piece.origin) root.setTranslation([piece.origin[0], piece.origin[2], -piece.origin[1]]);
    for (const [aname, [x, y, z]] of Object.entries(piece.anchors ?? {})) {
      // Z-up source to glTF Y-up
      root.addChild(doc.createNode(aname).setTranslation([x, z, -y]).setExtras({ waterline_anchor: 1 }));
    }
    scene.addChild(root);
    total.tris += tris;
    total.paint += out.paint.idx.length / 3;
    total.glow += out.glow.idx.length / 3;
    total.vertices += (out.paint.pos.length + out.glow.pos.length) / 3;
    total.pieces[piece.name] = tris;
  }
  await io.write(outPath, doc);
  return total;
}

if (process.argv[1]?.endsWith('finish.mjs')) {
  const [inPath, outPath, name, anchorsJson, seed] = process.argv.slice(2);
  const anchors = anchorsJson ? JSON.parse(anchorsJson) : {};
  console.log(await finish(inPath, outPath, { name, anchors, seed: Number(seed || 1) }));
}
