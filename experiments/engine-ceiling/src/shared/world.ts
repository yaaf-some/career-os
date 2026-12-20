// The WaterLine test world, shared by the Three.js and Babylon.js pages: the same terrain,
// the same Bellwatch, Millhaven, towns, props and lights, generated from fixed seeds.
// Engines only wrap these arrays; looks and speed differences come from the engines.

import { GeoBuilder, type MeshData } from './geo';
import { clamp, fbm, mulberry32, smoothstep, trs } from './util';

export const CHUNK = 128; // metres per streamed chunk
export const WORLD_CHUNKS = 10; // world spans -5..4 chunks on each axis (1280 m square)

// ---------- palette (Dredge-like dusk: muted, cold water, warm lamps) ----------
type RGB = [number, number, number];
export const PAL = {
  wood: [0.32, 0.22, 0.15] as RGB,
  woodDark: [0.17, 0.12, 0.09] as RGB,
  deck: [0.33, 0.26, 0.19] as RGB,
  stone: [0.3, 0.31, 0.33] as RGB,
  white: [0.86, 0.84, 0.78] as RGB,
  walls: [
    [0.55, 0.24, 0.2],
    [0.24, 0.42, 0.42],
    [0.72, 0.6, 0.38],
    [0.42, 0.45, 0.5],
    [0.62, 0.58, 0.52],
    [0.33, 0.4, 0.28],
  ] as RGB[],
  roofs: [
    [0.2, 0.2, 0.24],
    [0.42, 0.2, 0.16],
    [0.26, 0.3, 0.28],
  ] as RGB[],
  lamp: [1.0, 0.66, 0.3] as RGB,
  festival: [
    [1.0, 0.45, 0.2],
    [1.0, 0.8, 0.35],
    [0.4, 0.75, 1.0],
    [0.95, 0.35, 0.55],
  ] as RGB[],
};

// ---------- sky / light state shared by both engines ----------
export interface Env {
  sunDir: [number, number, number];
  sunColor: RGB;
  skyZenith: RGB;
  skyHorizon: RGB;
  fogColor: RGB;
  fogDensity: number;
  fogHeight: number;
  ambient: RGB;
  waterShallow: RGB;
  waterDeep: RGB;
  storm: number;
}

const mix3 = (a: RGB, b: RGB, t: number): RGB => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

/** tod 0 = overcast afternoon, 1 = deep dusk. storm 0..1 darkens and thickens the fog. */
export function envAt(tod: number, storm: number): Env {
  const t = clamp(tod, 0, 1);
  const elev = 0.32 - 0.3 * t; // radians above horizon
  const az = -0.35; // sun sets toward the bay mouth (south-west)
  const sunDir: [number, number, number] = [
    Math.sin(az) * Math.cos(elev),
    Math.sin(elev),
    Math.cos(az) * Math.cos(elev),
  ];
  // Dredge reads as cold green-grey murk with a low warm band at the horizon, never a pale sky.
  let fog = mix3([0.4, 0.46, 0.46], [0.2, 0.25, 0.28], t);
  let horizon = mix3([0.58, 0.6, 0.56], [0.62, 0.4, 0.3], t);
  let zenith = mix3([0.28, 0.35, 0.4], [0.06, 0.09, 0.15], t);
  fog = mix3(fog, [0.16, 0.19, 0.21], storm * 0.8);
  horizon = mix3(horizon, [0.24, 0.27, 0.29], storm * 0.85);
  zenith = mix3(zenith, [0.1, 0.12, 0.14], storm * 0.8);
  return {
    sunDir,
    sunColor: mix3([1.0, 0.93, 0.82], [1.0, 0.56, 0.3], t).map((v) => v * (1 - 0.75 * storm)) as RGB,
    skyZenith: zenith,
    skyHorizon: horizon,
    fogColor: fog,
    fogDensity: 0.009 + 0.012 * storm,
    fogHeight: 9 + 8 * storm,
    ambient: mix3([0.38, 0.42, 0.44], [0.17, 0.2, 0.26], t),
    waterShallow: mix3([0.16, 0.38, 0.36], [0.09, 0.24, 0.25], t),
    waterDeep: mix3([0.03, 0.11, 0.14], [0.015, 0.045, 0.07], t),
    storm,
  };
}

// ---------- terrain ----------
export const BELLWATCH = { x: -44, z: -6 };
export const MILLHAVEN = { x: 44, z: -16, r: 17 };
export const TOWNS = [
  { name: 'Saltreach', x: -420, z: 310, r: 30, festival: false },
  { name: 'Gannet Rock', x: 390, z: 380, r: 26, festival: true },
  { name: 'Coldwater', x: 360, z: -400, r: 34, festival: false },
];
export const STORM = { x: -300, z: -420, r: 260 };

function bayHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const a = Math.atan2(x, z); // 0 toward +z (the bay mouth)
  const mouth = 1 - smoothstep(0.32, 0.75, Math.abs(a));
  const n = fbm(x * 0.035, z * 0.035, 4, 7);
  const rim = smoothstep(64, 88, r) * (13 + 14 * n) * (1 - 0.92 * mouth);
  const floor = -8.5 + 6 * smoothstep(40, 72, r) * (1 - mouth * 0.7) + 2.5 * fbm(x * 0.06, z * 0.06, 2, 3);
  // Bellwatch headland on the west wall, reaching under the stilts as a shallow shelf.
  const hb = Math.hypot((x - BELLWATCH.x + 14) * 0.7, (z - BELLWATCH.z) * 1.1);
  const head = 9 * smoothstep(20, 6, hb) + 6.5 * smoothstep(30, 14, hb);
  // Millhaven island.
  const hm = Math.hypot(x - MILLHAVEN.x, z - MILLHAVEN.z);
  const isle = 14 * smoothstep(MILLHAVEN.r + 4, MILLHAVEN.r - 10, hm) * (0.75 + 0.5 * n);
  return Math.max(floor, -9) + rim + head + isle;
}

function openSeaHeight(x: number, z: number): number {
  const n = fbm(x / 210, z / 210, 5, 11);
  const ridge = 1 - Math.abs(fbm(x / 90, z / 90, 3, 23) * 2 - 1);
  let h = (n - 0.6) * 95 + ridge * 6;
  for (const t of TOWNS) {
    const d = Math.hypot(x - t.x, z - t.z);
    h = Math.max(h, 12 * smoothstep(t.r + 22, t.r - 12, d) - 9 + 6 * fbm(x * 0.05, z * 0.05, 2, 5));
  }
  return clamp(h, -14, 48);
}

export function worldHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const w = smoothstep(120, 170, r);
  if (w <= 0) return bayHeight(x, z);
  if (w >= 1) return openSeaHeight(x, z);
  return bayHeight(x, z) * (1 - w) + openSeaHeight(x, z) * w;
}

function terrainColor(h: number, slope: number, x: number, z: number): RGB {
  const n = fbm(x * 0.15, z * 0.15, 2, 9);
  const sand: RGB = [0.46, 0.42, 0.33];
  const rock: RGB = [0.2 + 0.06 * n, 0.21 + 0.05 * n, 0.23 + 0.04 * n];
  const moss: RGB = [0.19 + 0.08 * n, 0.27 + 0.1 * n, 0.16 + 0.04 * n];
  const wet: RGB = [0.1, 0.12, 0.12];
  if (h < -0.4) return mix3(wet, [0.16, 0.22, 0.2], smoothstep(-6, -0.5, h));
  if (h < 1.2 && slope < 0.6) return mix3(sand, rock, n * 0.5);
  const grassy = smoothstep(0.75, 0.45, slope) * smoothstep(2, 6, h);
  return mix3(rock, moss, grassy);
}

/** A terrain patch for one chunk at the given grid resolution; deep-water quads are dropped. */
export function terrainChunk(cx: number, cz: number, res: number): MeshData | null {
  const x0 = cx * CHUNK;
  const z0 = cz * CHUNK;
  const step = CHUNK / res;
  const n = res + 1;
  const hs = new Float32Array(n * n);
  let any = false;
  for (let j = 0; j < n; j++)
    for (let i = 0; i < n; i++) {
      const h = worldHeight(x0 + i * step, z0 + j * step);
      hs[j * n + i] = h;
      if (h > -5) any = true;
    }
  if (!any) return null;
  const pos: number[] = [];
  const nor: number[] = [];
  const col: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const vid = new Int32Array(n * n).fill(-1);
  const H = (i: number, j: number) => hs[clamp(j, 0, res) * n + clamp(i, 0, res)];
  const need = (i: number, j: number) => {
    const k = j * n + i;
    if (vid[k] >= 0) return vid[k];
    const x = x0 + i * step;
    const z = z0 + j * step;
    const h = hs[k];
    // Smooth normal from neighbours; colour keeps the faceted, painted feel via the texture.
    const dx = H(i + 1, j) - H(i - 1, j);
    const dz = H(i, j + 1) - H(i, j - 1);
    const nx = -dx;
    const ny = 2 * step;
    const nz = -dz;
    const l = Math.hypot(nx, ny, nz);
    const slope = 1 - ny / l;
    const c = terrainColor(h, slope * 2.2, x, z);
    vid[k] = pos.length / 3;
    pos.push(x, h, z);
    nor.push(nx / l, ny / l, nz / l);
    col.push(c[0], c[1], c[2]);
    uv.push(x * 0.12, z * 0.12);
    return vid[k];
  };
  for (let j = 0; j < res; j++)
    for (let i = 0; i < res; i++) {
      const a = hs[j * n + i];
      const b = hs[j * n + i + 1];
      const c = hs[(j + 1) * n + i];
      const d = hs[(j + 1) * n + i + 1];
      if (Math.max(a, b, c, d) < -4.5) continue;
      const ia = need(i, j);
      const ib = need(i + 1, j);
      const ic = need(i, j + 1);
      const id = need(i + 1, j + 1);
      idx.push(ia, ic, ib, ib, ic, id);
    }
  if (idx.length === 0) return null;
  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(nor),
    colors: new Float32Array(col),
    uvs: new Float32Array(uv),
    indices: new Uint32Array(idx),
  };
}

// ---------- prototype meshes ----------
export type MaterialKind = 'toon' | 'glow' | 'foliage';
export interface Proto {
  name: string;
  mesh: MeshData;
  kind: MaterialKind;
  castShadow: boolean;
}

export function buildProtos(): Proto[] {
  const out: Proto[] = [];
  const add = (name: string, kind: MaterialKind, g: GeoBuilder, castShadow = true) =>
    out.push({ name, kind, mesh: g.build(), castShadow });
  let g = new GeoBuilder();
  g.cyl(0, 0, 0, 1, 0.2, 0.17, 6, PAL.woodDark, false);
  add('piling', 'toon', g);
  g = new GeoBuilder();
  g.box(0, -0.06, 0, 1, 0.12, 1, PAL.deck, false);
  add('board', 'toon', g);
  g = new GeoBuilder();
  g.box(0, 0.5, 0, 1, 1, 1, [1, 1, 1]);
  g.box(0, 0.06, 0, 1.06, 0.12, 1.06, [0.55, 0.52, 0.48]); // sill
  add('house_body', 'toon', g);
  g = new GeoBuilder();
  g.gable(0, 1, 0, 1, 1, 0.62, [1, 1, 1]);
  g.box(0.25, 1.45, 0.18, 0.14, 0.6, 0.14, [0.45, 0.4, 0.38]); // chimney stack
  add('house_roof', 'toon', g);
  g = new GeoBuilder();
  for (const sx of [-0.25, 0.25]) {
    g.box(sx, 0.55, 0.505, 0.16, 0.22, 0.02, [1, 1, 1]);
    g.box(sx, 0.55, -0.505, 0.16, 0.22, 0.02, [1, 1, 1]);
  }
  g.box(0.505, 0.55, 0, 0.02, 0.22, 0.16, [1, 1, 1]);
  add('house_windows', 'glow', g, false);
  g = new GeoBuilder();
  g.cyl(0, 0, 0, 2.6, 0.06, 0.05, 5, [0.1, 0.1, 0.1], true);
  g.box(0, 2.7, 0, 0.32, 0.06, 0.32, [0.12, 0.12, 0.12]);
  g.cyl(0, 0, 2.95, 3.12, 0.2, 0.0, 4, [0.12, 0.12, 0.12]);
  add('lamp_post', 'toon', g);
  g = new GeoBuilder();
  g.box(0, 2.82, 0, 0.22, 0.24, 0.22, [1, 1, 1]);
  add('lamp_glow', 'glow', g, false);
  g = new GeoBuilder();
  g.cyl(0, 0, -0.2, 0.9, 0.12, 0.1, 5, [0.25, 0.17, 0.11]);
  g.cyl(0, 0, 0.7, 2.6, 0.95, 0.0, 8, [0.16, 0.25, 0.17]);
  g.cyl(0, 0, 1.6, 3.4, 0.72, 0.0, 8, [0.18, 0.28, 0.19]);
  g.cyl(0, 0, 2.5, 4.2, 0.48, 0.0, 7, [0.2, 0.31, 0.21]);
  add('pine_hi', 'foliage', g);
  g = new GeoBuilder();
  g.cyl(0, 0, 0.3, 4.2, 0.9, 0.0, 4, [0.17, 0.27, 0.18]);
  add('pine_lo', 'foliage', g);
  g = new GeoBuilder();
  {
    const rnd = mulberry32(5);
    const v: [number, number, number][] = [];
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const r = 0.8 + rnd() * 0.4;
      v.push([Math.cos(a) * r, rnd() * 0.3, Math.sin(a) * r]);
    }
    const top: [number, number, number] = [0.1, 0.9 + rnd() * 0.3, -0.1];
    const bot: [number, number, number] = [0, -0.5, 0];
    for (let i = 0; i < 6; i++) {
      const a = v[i];
      const b = v[(i + 1) % 6];
      g.tri(a, top, b, PAL.stone);
      g.tri(b, bot, a, [0.2, 0.21, 0.22]);
    }
  }
  add('rock', 'toon', g);
  g = new GeoBuilder();
  g.box(0, 0.35, 0, 0.7, 0.7, 0.7, [0.45, 0.33, 0.2]);
  add('crate', 'toon', g);
  g = new GeoBuilder();
  g.cyl(0, 0, 0, 0.9, 0.3, 0.3, 7, [0.36, 0.25, 0.16]);
  add('barrel', 'toon', g);
  g = new GeoBuilder();
  boatGeometry(g);
  add('boat', 'toon', g);
  g = new GeoBuilder();
  g.box(0.5, 1.55, 0.62, 0.5, 0.26, 0.02, [1, 1, 1]);
  g.box(0.5, 1.55, -0.62, 0.5, 0.26, 0.02, [1, 1, 1]);
  g.box(0.0, 3.05, 0, 0.14, 0.14, 0.14, [1, 1, 1]);
  add('boat_glow', 'glow', g, false);
  g = new GeoBuilder();
  // Bell tower: stone base, timber belfry, pyramid roof.
  g.box(0, 2.5, 0, 2.6, 5, 2.6, PAL.stone);
  g.box(0, 6.2, 0, 2.2, 2.4, 2.2, PAL.wood);
  g.cyl(0, 0, 7.4, 9.8, 1.9, 0.0, 4, [0.2, 0.18, 0.2]);
  add('belltower', 'toon', g);
  g = new GeoBuilder();
  g.box(0, 6.3, 0, 1.2, 1.2, 2.25, [1, 1, 1]);
  g.box(0, 6.3, 0, 2.25, 1.2, 1.2, [1, 1, 1]);
  add('belltower_glow', 'glow', g, false);
  g = new GeoBuilder();
  for (let i = 0; i < 6; i++) {
    const c: RGB = i % 2 === 0 ? PAL.white : [0.6, 0.18, 0.15];
    g.cyl(0, 0, i * 2.2, (i + 1) * 2.2, 2.2 - i * 0.16, 2.2 - (i + 1) * 0.16, 10, c, i === 5);
  }
  g.cyl(0, 0, 14.6, 16.4, 0.9, 0.0, 8, [0.14, 0.14, 0.16]);
  add('lighthouse', 'toon', g);
  g = new GeoBuilder();
  g.cyl(0, 0, 13.3, 14.6, 1.0, 1.0, 8, [1, 1, 1], false);
  add('lighthouse_glow', 'glow', g, false);
  g = new GeoBuilder();
  g.tri([-0.9, 0.1, 0.1], [0, 0, 0.3], [0, 0, -0.2], [0.85, 0.85, 0.82]);
  g.tri([0.9, 0.1, 0.1], [0, 0, -0.2], [0, 0, 0.3], [0.85, 0.85, 0.82]);
  g.tri([0, 0, 0.4], [0.08, -0.02, -0.3], [-0.08, -0.02, -0.3], [0.7, 0.7, 0.7]);
  add('gull', 'toon', g, false);
  g = new GeoBuilder();
  g.box(0, 0, 0, 0.16, 0.16, 0.16, [1, 1, 1]);
  add('bulb', 'glow', g, false);
  return out;
}

function boatGeometry(g: GeoBuilder): void {
  // A small fishing boat, bow toward +x, waterline at y = 0.
  const L = 3.2;
  const W = 1.1;
  const hull: RGB = [0.1, 0.11, 0.12];
  const band: RGB = [0.55, 0.2, 0.15];
  const xs = [-L, -L * 0.6, 0, L * 0.6, L * 1.05];
  const ws = [0.85, 1.0, 1.0, 0.75, 0.0];
  for (let i = 0; i < xs.length - 1; i++) {
    const a0 = xs[i];
    const a1 = xs[i + 1];
    const w0 = W * ws[i];
    const w1 = W * ws[i + 1];
    for (const s of [1, -1]) {
      const p = (x: number, y: number, z: number): [number, number, number] => [x, y, z * s];
      const c = s > 0 ? hull : [hull[0] * 0.8, hull[1] * 0.8, hull[2] * 0.8];
      if (s > 0) {
        g.quad(p(a0, -0.6, w0 * 0.6), p(a1, -0.6, w1 * 0.6), p(a1, 0.7, w1), p(a0, 0.7, w0), c as RGB);
        g.quad(p(a0, 0.7, w0), p(a1, 0.7, w1), p(a1, 1.0, w1 * 1.02), p(a0, 1.0, w0 * 1.02), band);
      } else {
        g.quad(p(a1, -0.6, w1 * 0.6), p(a0, -0.6, w0 * 0.6), p(a0, 0.7, w0), p(a1, 0.7, w1), c as RGB);
        g.quad(p(a1, 0.7, w1), p(a0, 0.7, w0), p(a0, 1.0, w0 * 1.02), p(a1, 1.0, w1 * 1.02), band);
      }
    }
  }
  g.box(0, 0.9, 0, L * 1.6, 0.1, W * 1.7, PAL.deck, false); // deck
  g.box(0.5, 1.55, 0, 1.4, 1.2, 1.2, [0.24, 0.36, 0.3]); // wheelhouse
  g.gable(0.5, 2.15, 0, 1.4, 1.2, 0.35, [0.3, 0.16, 0.12]);
  g.cyl(-0.6, 0, 1.0, 2.9, 0.16, 0.14, 6, [0.42, 0.13, 0.08]); // chimney
  g.cyl(1.7, 0, 0.9, 3.1, 0.05, 0.04, 4, PAL.wood); // mast
}

// ---------- placed instances ----------
export interface Placed {
  proto: string;
  x: number;
  y: number;
  z: number;
  ry: number;
  sx: number;
  sy: number;
  sz: number;
  rx?: number;
  rz?: number;
  color?: RGB;
}

export interface LampLight {
  x: number;
  y: number;
  z: number;
  color: RGB;
  intensity: number;
  range: number;
}

export interface WalkRect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  y: number;
}

interface Layout {
  placed: Placed[];
  lights: LampLight[];
  walk: WalkRect[];
  blockers: WalkRect[];
}

function house(out: Layout, rnd: () => number, x: number, y: number, z: number, ry: number, scale = 1): void {
  const w = (2.6 + rnd() * 1.6) * scale;
  const d = (2.2 + rnd() * 1.2) * scale;
  const h = (2.2 + rnd() * 1.6) * scale;
  const wall = PAL.walls[Math.floor(rnd() * PAL.walls.length)];
  const roof = PAL.roofs[Math.floor(rnd() * PAL.roofs.length)];
  out.placed.push({ proto: 'house_body', x, y, z, ry, sx: w, sy: h, sz: d, color: wall });
  out.placed.push({ proto: 'house_roof', x, y, z, ry, sx: w, sy: h, sz: d, color: roof });
  const lit = rnd() < 0.72;
  const glow: RGB = lit ? [2.4, 1.45, 0.55] : [0.05, 0.06, 0.07];
  out.placed.push({ proto: 'house_windows', x, y, z, ry, sx: w, sy: h, sz: d, color: glow });
  const r = Math.max(w, d) / 2 + 0.3;
  out.blockers.push({ x0: x - r, x1: x + r, z0: z - r, z1: z + r, y });
}

function deck(
  out: Layout,
  rnd: () => number,
  cx: number,
  cz: number,
  w: number,
  d: number,
  y: number,
  walk = true,
): void {
  // Boards run along x, pilings every ~2.2 m leaning a little.
  const boards = Math.max(1, Math.round(d / 0.9));
  for (let b = 0; b < boards; b++) {
    const z = cz - d / 2 + (b + 0.5) * (d / boards);
    const tint = 0.85 + rnd() * 0.3;
    out.placed.push({
      proto: 'board',
      x: cx,
      y: y + (rnd() - 0.5) * 0.03,
      z,
      ry: (rnd() - 0.5) * 0.01,
      sx: w,
      sy: 1,
      sz: (d / boards) * 0.94,
      color: [tint, tint * 0.97, tint * 0.92],
    });
  }
  const nx = Math.max(2, Math.round(w / 2.2) + 1);
  const nz = Math.max(2, Math.round(d / 2.2) + 1);
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < nz; j++) {
      const x = cx - w / 2 + (i / (nx - 1)) * w;
      const z = cz - d / 2 + (j / (nz - 1)) * d;
      const ground = Math.min(worldHeight(x, z), 0) - 0.5;
      out.placed.push({
        proto: 'piling',
        x,
        y: ground,
        z,
        ry: rnd() * 6,
        sx: 1,
        sy: y - ground + 0.35,
        sz: 1,
        rx: (rnd() - 0.5) * 0.08,
        rz: (rnd() - 0.5) * 0.08,
      });
    }
  if (walk) out.walk.push({ x0: cx - w / 2, x1: cx + w / 2, z0: cz - d / 2, z1: cz + d / 2, y });
}

function lamp(out: Layout, x: number, y: number, z: number, power = 1, color: RGB = PAL.lamp): void {
  out.placed.push({ proto: 'lamp_post', x, y, z, ry: 0, sx: 1, sy: 1, sz: 1 });
  out.placed.push({
    proto: 'lamp_glow',
    x,
    y,
    z,
    ry: 0,
    sx: 1,
    sy: 1,
    sz: 1,
    color: [color[0] * 4 * power, color[1] * 4 * power, color[2] * 4 * power],
  });
  out.lights.push({ x, y: y + 2.85, z, color, intensity: 6 * power, range: 14 });
}

/** Bellwatch on its stilts, Millhaven and the bay's lamps: fixed and hand-placed. */
function bayLayout(): Layout {
  const out: Layout = { placed: [], lights: [], walk: [], blockers: [] };
  const rnd = mulberry32(42);
  const B = BELLWATCH;
  const y = 2.6;
  deck(out, rnd, B.x, B.z, 16, 11, y);
  deck(out, rnd, B.x + 11, B.z + 6, 7, 5, y - 0.15);
  deck(out, rnd, B.x - 2, B.z - 8.5, 9, 6, y + 0.1);
  deck(out, rnd, B.x - 15, B.z + 1, 14, 3, y + 0.25); // walkway to the headland
  deck(out, rnd, B.x + 9, B.z - 1, 9, 2.4, y - 0.1); // jetty
  house(out, rnd, B.x - 4, y, B.z - 2.5, 0.05);
  house(out, rnd, B.x + 2.5, y, B.z - 2.8, -0.08);
  house(out, rnd, B.x - 3.5, y, B.z + 3.2, 0.1);
  house(out, rnd, B.x - 2, y + 0.1, B.z - 10, 0.0, 1.2);
  house(out, rnd, B.x + 11.5, y - 0.15, B.z + 6.5, 0.3, 0.9);
  out.placed.push({ proto: 'belltower', x: B.x + 4.5, y, z: B.z + 3, ry: 0.12, sx: 1, sy: 1, sz: 1 });
  out.placed.push({
    proto: 'belltower_glow',
    x: B.x + 4.5,
    y,
    z: B.z + 3,
    ry: 0.12,
    sx: 1,
    sy: 1,
    sz: 1,
    color: [3.2, 1.9, 0.7],
  });
  out.lights.push({ x: B.x + 4.5, y: y + 6.3, z: B.z + 3, color: PAL.lamp, intensity: 10, range: 22 });
  for (const [dx, dz] of [
    [-7.6, -5.2],
    [7.6, -5.2],
    [-7.6, 5.2],
    [7.6, 5.2],
    [13, -1.8],
    [-20, 2.2],
    [-12, 2.2],
    [14, 8.2],
  ])
    lamp(out, B.x + dx, y, B.z + dz);
  for (let i = 0; i < 14; i++) {
    const a = rnd() * 6.28;
    const r = 2 + rnd() * 5;
    out.placed.push({
      proto: rnd() < 0.5 ? 'crate' : 'barrel',
      x: B.x + 4 + Math.cos(a) * r * 0.8,
      y,
      z: B.z - 4 + Math.sin(a) * r * 0.25,
      ry: rnd() * 6,
      sx: 1,
      sy: 1,
      sz: 1,
    });
  }
  // Millhaven: houses on the island's shore ring, a pier and the lighthouse.
  const M = MILLHAVEN;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + rnd() * 0.2;
    const r = M.r - 6 + rnd() * 4;
    const x = M.x + Math.cos(a) * r;
    const z = M.z + Math.sin(a) * r;
    const h = worldHeight(x, z);
    if (h < 1) continue;
    house(out, rnd, x, h - 0.2, z, -a + Math.PI / 2);
  }
  deck(out, rnd, M.x - M.r - 4, M.z + 4, 12, 2.6, 2.2, false);
  lamp(out, M.x - M.r - 9, 2.2, M.z + 5.2, 0.8);
  lamp(out, M.x - M.r + 1, 2.2, M.z + 5.2, 0.8);
  const lx = M.x + 6;
  const lz = M.z + M.r - 3;
  const lh = worldHeight(lx, lz);
  out.placed.push({ proto: 'lighthouse', x: lx, y: lh - 0.5, z: lz, ry: 0, sx: 1, sy: 1, sz: 1 });
  out.placed.push({
    proto: 'lighthouse_glow',
    x: lx,
    y: lh - 0.5,
    z: lz,
    ry: 0,
    sx: 1,
    sy: 1,
    sz: 1,
    color: [7, 5, 2.6],
  });
  out.lights.push({ x: lx, y: lh + 13.4, z: lz, color: [1, 0.8, 0.5], intensity: 22, range: 40 });
  return out;
}

/** A town on one of the outer islands: a ring of houses, a few piers, lamps (and festival lights). */
function townLayout(t: (typeof TOWNS)[number], idx: number): Layout {
  const out: Layout = { placed: [], lights: [], walk: [], blockers: [] };
  const rnd = mulberry32(900 + idx);
  const rings = [t.r * 0.35, t.r * 0.62, t.r * 0.85];
  for (const rr of rings) {
    const n = Math.round(rr * 0.9);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + rnd() * 0.15;
      const x = t.x + Math.cos(a) * rr;
      const z = t.z + Math.sin(a) * rr;
      const h = worldHeight(x, z);
      if (h < 0.8) continue;
      house(out, rnd, x, h - 0.2, z, -a + Math.PI / 2, 0.9 + rnd() * 0.3);
    }
  }
  for (let p = 0; p < 4; p++) {
    const a = (p / 4) * Math.PI * 2 + 0.4;
    const r = t.r + 6;
    const x = t.x + Math.cos(a) * r;
    const z = t.z + Math.sin(a) * r;
    const horizontal = Math.abs(Math.cos(a)) > 0.7;
    deck(out, rnd, x, z, horizontal ? 14 : 2.6, horizontal ? 2.6 : 14, 2.2, false);
    lamp(
      out,
      x + (horizontal ? Math.sign(Math.cos(a)) * 6 : 1.6),
      2.2,
      z + (horizontal ? 1.6 : Math.sign(Math.sin(a)) * 6),
      0.9,
    );
  }
  for (let i = 0; i < 10; i++) {
    const a = rnd() * 6.28;
    const r = t.r * 0.5 * rnd();
    const x = t.x + Math.cos(a) * r;
    const z = t.z + Math.sin(a) * r;
    lamp(out, x, worldHeight(x, z), z, 0.8);
  }
  if (t.festival) {
    // Strings of coloured bulbs between poles across the town: hundreds of glowing instances.
    for (let s = 0; s < 24; s++) {
      const a0 = rnd() * 6.28;
      const a1 = a0 + 0.6 + rnd() * 1.2;
      const r0 = t.r * (0.2 + rnd() * 0.7);
      const r1 = t.r * (0.2 + rnd() * 0.7);
      const xa = t.x + Math.cos(a0) * r0;
      const za = t.z + Math.sin(a0) * r0;
      const xb = t.x + Math.cos(a1) * r1;
      const zb = t.z + Math.sin(a1) * r1;
      const ya = worldHeight(xa, za) + 4.5;
      const yb = worldHeight(xb, zb) + 4.5;
      const n = 20;
      for (let k = 0; k <= n; k++) {
        const f = k / n;
        const c = PAL.festival[(s + k) % PAL.festival.length];
        const sag = Math.sin(f * Math.PI) * 1.4;
        const x = xa + (xb - xa) * f;
        const z = za + (zb - za) * f;
        const yy = ya + (yb - ya) * f - sag;
        out.placed.push({
          proto: 'bulb',
          x,
          y: yy,
          z,
          ry: 0,
          sx: 1,
          sy: 1,
          sz: 1,
          color: [c[0] * 5, c[1] * 5, c[2] * 5],
        });
        if (k % 5 === 2) out.lights.push({ x, y: yy, z, color: c, intensity: 4, range: 10 });
      }
    }
  }
  return out;
}

// ---------- chunks ----------
export interface InstanceBatch {
  proto: string;
  matrices: Float32Array;
  colors: Float32Array | null; // rgb per instance
  count: number;
}

export interface ChunkContent {
  key: string;
  cx: number;
  cz: number;
  terrain: MeshData | null;
  batches: InstanceBatch[];
  lights: LampLight[];
  triangles: number;
}

let fixedCache: Layout | null = null;
function fixedLayout(): Layout {
  if (fixedCache) return fixedCache;
  const all: Layout = bayLayout();
  TOWNS.forEach((t, i) => {
    const l = townLayout(t, i);
    all.placed.push(...l.placed);
    all.lights.push(...l.lights);
  });
  fixedCache = all;
  return all;
}

export function walkRects(): WalkRect[] {
  return fixedLayout().walk;
}

export function walkBlockers(): WalkRect[] {
  return fixedLayout().blockers;
}

/** Deck height under (x, z) if it is walkable, else null. */
export function walkableY(x: number, z: number): number | null {
  for (const b of fixedLayout().blockers) if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) return null;
  let y: number | null = null;
  for (const r of fixedLayout().walk)
    if (x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1) y = Math.max(y ?? -1e9, r.y);
  return y;
}

export function allFixedLights(): LampLight[] {
  return fixedLayout().lights;
}

export const chunkKey = (cx: number, cz: number) => `${cx},${cz}`;

export interface ChunkDetail {
  terrainRes: number;
  pineDensity: number; // per 1000 m² of suitable ground
  pineProto: 'pine_hi' | 'pine_lo';
}

/** Generates everything in one chunk. Pure CPU; the caller times it to measure streaming cost. */
export function buildChunk(
  cx: number,
  cz: number,
  detail: ChunkDetail,
  protoTris: Map<string, number>,
): ChunkContent {
  const x0 = cx * CHUNK;
  const z0 = cz * CHUNK;
  const terrain = terrainChunk(cx, cz, detail.terrainRes);
  const groups = new Map<string, Placed[]>();
  const push = (p: Placed) => {
    let a = groups.get(p.proto);
    if (!a) {
      a = [];
      groups.set(p.proto, a);
    }
    a.push(p);
  };
  for (const p of fixedLayout().placed)
    if (p.x >= x0 && p.x < x0 + CHUNK && p.z >= z0 && p.z < z0 + CHUNK) push(p);
  const lights = fixedLayout().lights.filter(
    (l) => l.x >= x0 && l.x < x0 + CHUNK && l.z >= z0 && l.z < z0 + CHUNK,
  );
  // Pines and rocks scattered by rule.
  const rnd = mulberry32(((cx + 100) * 7919) ^ ((cz + 100) * 104729));
  const tries = Math.round(detail.pineDensity * 16.4);
  for (let i = 0; i < tries; i++) {
    const x = x0 + rnd() * CHUNK;
    const z = z0 + rnd() * CHUNK;
    const h = worldHeight(x, z);
    if (h < 3 || h > 40) continue;
    const s = worldHeight(x + 1.5, z) - h;
    const t = worldHeight(x, z + 1.5) - h;
    if (Math.hypot(s, t) > 1.6) continue;
    if (Math.hypot(x - BELLWATCH.x, z - BELLWATCH.z) < 16) continue;
    if (TOWNS.some((tw) => Math.hypot(x - tw.x, z - tw.z) < tw.r * 0.9)) continue;
    if (Math.hypot(x - MILLHAVEN.x, z - MILLHAVEN.z) < MILLHAVEN.r - 4) continue;
    const sc = 0.8 + rnd() * 0.9;
    push({
      proto: detail.pineProto,
      x,
      y: h - 0.2,
      z,
      ry: rnd() * 6.28,
      sx: sc,
      sy: sc * (0.9 + rnd() * 0.5),
      sz: sc,
    });
  }
  for (let i = 0; i < tries * 0.4; i++) {
    const x = x0 + rnd() * CHUNK;
    const z = z0 + rnd() * CHUNK;
    const h = worldHeight(x, z);
    if (h < -1.5 || h > 2.5) continue;
    const sc = 0.5 + rnd() * 1.6;
    push({
      proto: 'rock',
      x,
      y: h - 0.1,
      z,
      ry: rnd() * 6.28,
      sx: sc,
      sy: sc * (0.6 + rnd() * 0.6),
      sz: sc * 1.2,
    });
  }
  const batches: InstanceBatch[] = [];
  let triangles = terrain ? terrain.indices.length / 3 : 0;
  for (const [proto, list] of groups) {
    const m = new Float32Array(list.length * 16);
    const hasColor = list.some((p) => p.color);
    const c = hasColor ? new Float32Array(list.length * 3) : null;
    list.forEach((p, i) => {
      trs(m, i * 16, p.x, p.y, p.z, p.ry, p.sx, p.sy, p.sz, p.rx ?? 0, p.rz ?? 0);
      if (c) {
        const col = p.color ?? [1, 1, 1];
        c[i * 3] = col[0];
        c[i * 3 + 1] = col[1];
        c[i * 3 + 2] = col[2];
      }
    });
    batches.push({ proto, matrices: m, colors: c, count: list.length });
    triangles += (protoTris.get(proto) ?? 0) * list.length;
  }
  return { key: chunkKey(cx, cz), cx, cz, terrain, batches, lights, triangles };
}

// ---------- moving things ----------
export interface BoatRoute {
  cx: number;
  cz: number;
  r: number;
  speed: number;
  phase: number;
}

export function boatRoutes(count: number): BoatRoute[] {
  const rnd = mulberry32(77);
  const out: BoatRoute[] = [];
  let guard = 0;
  while (out.length < count && guard++ < count * 50) {
    const cx = (rnd() - 0.5) * CHUNK * WORLD_CHUNKS * 0.85;
    const cz = (rnd() - 0.5) * CHUNK * WORLD_CHUNKS * 0.85;
    const r = 20 + rnd() * 60;
    // Keep routes on open water: check a few points on the loop.
    let ok = true;
    for (let k = 0; k < 8 && ok; k++) {
      const a = (k / 8) * Math.PI * 2;
      if (worldHeight(cx + Math.cos(a) * r, cz + Math.sin(a) * r) > -2.5) ok = false;
    }
    if (!ok) continue;
    out.push({ cx, cz, r, speed: (2 + rnd() * 3) / r, phase: rnd() * 6.28 });
  }
  return out;
}

/** Hero trawler loop inside the bay. */
export function trawlerPose(t: number): { x: number; z: number; heading: number } {
  const a = t * 0.045;
  const x = 4 + Math.cos(a) * 26;
  const z = 18 + Math.sin(a) * 15;
  // Yaw that turns the bow (+x) along the direction of travel.
  const heading = Math.atan2(-Math.cos(a) * 15, -Math.sin(a) * 26);
  return { x, z, heading };
}

export function boatPose(b: BoatRoute, t: number): { x: number; z: number; heading: number } {
  const a = b.phase + t * b.speed;
  return {
    x: b.cx + Math.cos(a) * b.r,
    z: b.cz + Math.sin(a) * b.r,
    heading: Math.atan2(-Math.cos(a), -Math.sin(a)),
  };
}

// ---------- stylised swell (same formula in both engines' water shaders) ----------
// Four long, gentle waves: readable Dredge-like bobbing, not a simulated ocean.
export const WAVES: [number, number, number, number][] = [
  // dirX, dirZ, wavelength, amplitude
  [0.8, 0.6, 22, 0.32],
  [-0.4, 0.92, 13, 0.18],
  [0.95, -0.3, 8, 0.1],
  [0.1, 1.0, 5, 0.06],
];

export function waveHeight(x: number, z: number, t: number): number {
  let h = 0;
  for (const [dx, dz, wl, amp] of WAVES) {
    const k = (Math.PI * 2) / wl;
    const c = Math.sqrt(9.8 / k) * 0.6;
    h += amp * Math.sin(k * (dx * x + dz * z) - k * c * t);
  }
  return h;
}

export function pilingPositions(): [number, number][] {
  return fixedLayout()
    .placed.filter((p) => p.proto === 'piling')
    .map((p) => [p.x, p.z] as [number, number]);
}

/** Chimneys that smoke: the bay's houses (a few) and the hero trawler (handled per frame). */
export function chimneyPositions(): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (const p of fixedLayout().placed) {
    if (p.proto !== 'house_roof') continue;
    if (Math.hypot(p.x, p.z) > 120) continue;
    const c = Math.cos(p.ry);
    const s = Math.sin(p.ry);
    const lx = 0.25 * p.sx;
    const lz = 0.18 * p.sz;
    out.push([p.x + c * lx + s * lz, p.y + 1.75 * p.sy, p.z - s * lx + c * lz]);
  }
  return out.filter((_, i) => i % 2 === 0);
}
