/**
 * A small reader for WaterLine's own landmark GLBs (packages/assets, docs/design/model-style.md).
 *
 * Those files are simple on purpose: no textures, no skins, no animation; vertex paint in COLOR_0
 * (RGB paint, alpha baked AO) and two materials named "paint" and "glow", meshopt-compressed and
 * quantized by the asset pipeline. Reading them here, instead of through three's GLTFLoader,
 * keeps the loader out of the bundle and avoids a second copy of three's core (the addon imports
 * bare "three", the game runs on "three/webgpu").
 *
 * Every top-level node is one "piece" (the whole of Bellwatch, or one Millhaven kit piece). Its
 * meshes come back merged per material, in the piece's own space; named anchor empties (nodes
 * with `extras.waterline_anchor`) come back as points.
 */

export type MeshoptLike = {
  decodeGltfBuffer: (
    target: Uint8Array,
    count: number,
    size: number,
    source: Uint8Array,
    mode: string,
    filter: string,
  ) => void;
};

/** Plain arrays for one material of a piece: positions/normals xyz, paint rgb, ao, indices. */
export type KitPart = {
  position: Float32Array;
  normal: Float32Array;
  paint: Float32Array;
  ao: Float32Array;
  index: Uint32Array;
};

export type KitPiece = {
  name: string;
  parts: Partial<Record<string, KitPart>>;
  anchors: Record<string, [number, number, number]>;
  triangles: number;
};

type Mat4 = Float64Array;

type GltfJson = {
  scene?: number;
  scenes: { nodes: number[] }[];
  nodes: {
    name?: string;
    children?: number[];
    mesh?: number;
    matrix?: number[];
    translation?: number[];
    rotation?: number[];
    scale?: number[];
    extras?: Record<string, unknown>;
  }[];
  meshes: {
    name?: string;
    primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[];
  }[];
  materials?: { name?: string }[];
  images?: { bufferView?: number; mimeType?: string }[];
  extensionsRequired?: string[];
  accessors: {
    bufferView?: number;
    byteOffset?: number;
    componentType: number;
    normalized?: boolean;
    count: number;
    type: string;
  }[];
  bufferViews: {
    buffer: number;
    byteOffset?: number;
    byteLength: number;
    byteStride?: number;
    extensions?: {
      EXT_meshopt_compression?: {
        buffer: number;
        byteOffset?: number;
        byteLength: number;
        byteStride: number;
        count: number;
        mode: string;
        filter?: string;
      };
    };
  }[];
};

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

export function identity(): Mat4 {
  const m = new Float64Array(16);
  m[0] = m[5] = m[10] = m[15] = 1;
  return m;
}

/** Column-major a * b, as glTF and three store matrices. */
export function multiply(a: Mat4, b: Mat4): Mat4 {
  const out = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = s;
    }
  }
  return out;
}

/** Translation then turn about +y (yaw, radians): how the game places a kit piece. */
export function placeMatrix(at: readonly number[], yaw = 0): Mat4 {
  const m = identity();
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  m[0] = c;
  m[2] = -s;
  m[8] = s;
  m[10] = c;
  m[12] = at[0];
  m[13] = at[1];
  m[14] = at[2];
  return m;
}

function nodeMatrix(n: GltfJson['nodes'][number]): Mat4 {
  if (n.matrix) return Float64Array.from(n.matrix);
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  const [qx, qy, qz, qw] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  const m = identity();
  m[0] = (1 - 2 * (qy * qy + qz * qz)) * sx;
  m[1] = 2 * (qx * qy + qz * qw) * sx;
  m[2] = 2 * (qx * qz - qy * qw) * sx;
  m[4] = 2 * (qx * qy - qz * qw) * sy;
  m[5] = (1 - 2 * (qx * qx + qz * qz)) * sy;
  m[6] = 2 * (qy * qz + qx * qw) * sy;
  m[8] = 2 * (qx * qz + qy * qw) * sz;
  m[9] = 2 * (qy * qz - qx * qw) * sz;
  m[10] = (1 - 2 * (qx * qx + qy * qy)) * sz;
  m[12] = tx;
  m[13] = ty;
  m[14] = tz;
  return m;
}

/** Inverse-transpose of the upper 3x3, for normals. */
function normalMatrix(m: Mat4): number[] {
  const [a, b, c, d, e, f, g, h, i] = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]];
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C || 1;
  // cofactor matrix / det, which is the inverse-transpose
  return [
    A / det,
    B / det,
    C / det,
    -(b * i - c * h) / det,
    (a * i - c * g) / det,
    -(a * h - b * g) / det,
    (b * f - c * e) / det,
    -(a * f - c * d) / det,
    (a * e - b * d) / det,
  ];
}

class Reader {
  private views = new Map<number, Uint8Array>();
  constructor(
    private json: GltfJson,
    private bin: Uint8Array,
    private decoder: MeshoptLike | null,
  ) {}

  /** The decoded bytes of one buffer view (an embedded image, say). */
  raw(i: number): Uint8Array {
    return this.view(i).data;
  }

  private view(i: number): { data: Uint8Array; stride: number } {
    const bv = this.json.bufferViews[i];
    const ext = bv.extensions?.EXT_meshopt_compression;
    let data = this.views.get(i);
    if (!data) {
      if (ext) {
        if (!this.decoder) throw new Error('glbKit: meshopt data but no decoder');
        data = new Uint8Array(ext.count * ext.byteStride);
        const src = this.bin.subarray(ext.byteOffset ?? 0, (ext.byteOffset ?? 0) + ext.byteLength);
        this.decoder.decodeGltfBuffer(data, ext.count, ext.byteStride, src, ext.mode, ext.filter ?? 'NONE');
      } else {
        data = this.bin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
      }
      this.views.set(i, data);
    }
    return { data, stride: ext ? ext.byteStride : (bv.byteStride ?? 0) };
  }

  /** An accessor as floats (normalized integers scaled to -1..1 or 0..1), packed. */
  read(i: number): { values: Float32Array; size: number; count: number } {
    const acc = this.json.accessors[i];
    const size = COMPONENTS[acc.type];
    const out = new Float32Array(acc.count * size);
    if (acc.bufferView === undefined) return { values: out, size, count: acc.count };
    const { data, stride } = this.view(acc.bufferView);
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const bytes = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }[acc.componentType] ?? 4;
    const step = stride || bytes * size;
    const base = acc.byteOffset ?? 0;
    const norm = acc.normalized === true;
    for (let k = 0; k < acc.count; k++) {
      for (let c = 0; c < size; c++) {
        const o = base + k * step + c * bytes;
        let v: number;
        switch (acc.componentType) {
          case 5120:
            v = dv.getInt8(o);
            if (norm) v = Math.max(v / 127, -1);
            break;
          case 5121:
            v = dv.getUint8(o);
            if (norm) v /= 255;
            break;
          case 5122:
            v = dv.getInt16(o, true);
            if (norm) v = Math.max(v / 32767, -1);
            break;
          case 5123:
            v = dv.getUint16(o, true);
            if (norm) v /= 65535;
            break;
          case 5125:
            v = dv.getUint32(o, true);
            break;
          default:
            v = dv.getFloat32(o, true);
        }
        out[k * size + c] = v;
      }
    }
    return { values: out, size, count: acc.count };
  }
}

function parseContainer(glb: Uint8Array): { json: GltfJson; bin: Uint8Array } {
  const dv = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('glbKit: not a GLB');
  let offset = 12;
  let json: GltfJson | null = null;
  let bin: Uint8Array = new Uint8Array(0);
  while (offset < glb.byteLength) {
    const len = dv.getUint32(offset, true);
    const type = dv.getUint32(offset + 4, true);
    const body = glb.subarray(offset + 8, offset + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body)) as GltfJson;
    else if (type === 0x004e4942) bin = body;
    offset += 8 + len;
  }
  if (!json) throw new Error('glbKit: no JSON chunk');
  return { json, bin };
}

type Builder = { pos: number[]; nrm: number[]; paint: number[]; ao: number[]; idx: number[] };

/** Reads every piece of a landmark GLB. */
export function readKit(glb: Uint8Array, decoder: MeshoptLike | null): Map<string, KitPiece> {
  const { json, bin } = parseContainer(glb);
  const reader = new Reader(json, bin, decoder);
  const pieces = new Map<string, KitPiece>();
  const roots = json.scenes[json.scene ?? 0].nodes;

  for (const root of roots) {
    const name = json.nodes[root].name ?? `piece${root}`;
    const builders: Record<string, Builder> = {};
    const anchors: KitPiece['anchors'] = {};
    let triangles = 0;

    const visit = (ni: number, parent: Mat4) => {
      const node = json.nodes[ni];
      const world = multiply(parent, nodeMatrix(node));
      if (node.extras && 'waterline_anchor' in node.extras && node.name) {
        // Blender adds .001-style suffixes to repeated names; the game only wants the stem.
        const stem = node.name.replace(/\.?\d{3}$/, '');
        anchors[stem] = [world[12], world[13], world[14]];
      }
      if (node.mesh !== undefined) {
        const nm = normalMatrix(world);
        for (const prim of json.meshes[node.mesh].primitives) {
          if ((prim.mode ?? 4) !== 4) continue;
          const mat = json.materials?.[prim.material ?? -1]?.name ?? 'paint';
          if (!builders[mat]) builders[mat] = { pos: [], nrm: [], paint: [], ao: [], idx: [] };
          const b = builders[mat];
          const base = b.pos.length / 3;
          const P = reader.read(prim.attributes.POSITION);
          const N = prim.attributes.NORMAL !== undefined ? reader.read(prim.attributes.NORMAL) : null;
          const C = prim.attributes.COLOR_0 !== undefined ? reader.read(prim.attributes.COLOR_0) : null;
          for (let k = 0; k < P.count; k++) {
            const x = P.values[k * 3];
            const y = P.values[k * 3 + 1];
            const z = P.values[k * 3 + 2];
            b.pos.push(
              world[0] * x + world[4] * y + world[8] * z + world[12],
              world[1] * x + world[5] * y + world[9] * z + world[13],
              world[2] * x + world[6] * y + world[10] * z + world[14],
            );
            if (N) {
              const nx = N.values[k * 3];
              const ny = N.values[k * 3 + 1];
              const nz = N.values[k * 3 + 2];
              const tx = nm[0] * nx + nm[3] * ny + nm[6] * nz;
              const ty = nm[1] * nx + nm[4] * ny + nm[7] * nz;
              const tz = nm[2] * nx + nm[5] * ny + nm[8] * nz;
              const l = Math.hypot(tx, ty, tz) || 1;
              b.nrm.push(tx / l, ty / l, tz / l);
            } else b.nrm.push(0, 1, 0);
            if (C) {
              const s = C.size;
              b.paint.push(C.values[k * s], C.values[k * s + 1], C.values[k * s + 2]);
              b.ao.push(s === 4 ? C.values[k * s + 3] : 1);
            } else {
              b.paint.push(1, 1, 1);
              b.ao.push(1);
            }
          }
          if (prim.indices !== undefined) {
            const I = reader.read(prim.indices);
            for (let k = 0; k < I.count; k++) b.idx.push(base + I.values[k]);
            triangles += I.count / 3;
          } else {
            for (let k = 0; k < P.count; k++) b.idx.push(base + k);
            triangles += P.count / 3;
          }
        }
      }
      for (const c of node.children ?? []) visit(c, world);
    };
    visit(root, identity());

    const parts: KitPiece['parts'] = {};
    for (const [mat, b] of Object.entries(builders)) {
      parts[mat] = {
        position: Float32Array.from(b.pos),
        normal: Float32Array.from(b.nrm),
        paint: Float32Array.from(b.paint),
        ao: Float32Array.from(b.ao),
        index: Uint32Array.from(b.idx),
      };
    }
    pieces.set(name, { name, parts, anchors, triangles });
  }
  return pieces;
}

export type KitPlacement = { piece: string; at: readonly number[]; yaw?: number };

/**
 * Merges placed pieces into one part per material (one draw call each). Pieces named in `skip`
 * are left out (the mill wheel, which turns on its own). Anchors come back placed, keyed
 * `<piece>:<anchor>` in layout order.
 */
export function mergeKit(
  pieces: Map<string, KitPiece>,
  layout: readonly KitPlacement[],
  skip: readonly string[] = [],
): {
  parts: Record<string, KitPart>;
  anchors: { key: string; at: [number, number, number] }[];
  triangles: number;
} {
  const acc: Record<string, Builder> = {};
  const anchors: { key: string; at: [number, number, number] }[] = [];
  let triangles = 0;
  for (const e of layout) {
    const piece = pieces.get(e.piece);
    if (!piece) throw new Error(`glbKit: no piece "${e.piece}"`);
    const m = placeMatrix(e.at, e.yaw ?? 0);
    for (const [key, at] of Object.entries(piece.anchors)) {
      const [x, y, z] = at;
      anchors.push({
        key: `${e.piece}:${key}`,
        at: [m[0] * x + m[8] * z + m[12], y + m[13], m[2] * x + m[10] * z + m[14]],
      });
    }
    if (skip.includes(e.piece)) continue;
    triangles += piece.triangles;
    for (const [mat, part] of Object.entries(piece.parts)) {
      if (!part) continue;
      if (!acc[mat]) acc[mat] = { pos: [], nrm: [], paint: [], ao: [], idx: [] };
      const b = acc[mat];
      const base = b.pos.length / 3;
      const n = part.position.length / 3;
      for (let k = 0; k < n; k++) {
        const x = part.position[k * 3];
        const y = part.position[k * 3 + 1];
        const z = part.position[k * 3 + 2];
        b.pos.push(m[0] * x + m[8] * z + m[12], y + m[13], m[2] * x + m[10] * z + m[14]);
        const nx = part.normal[k * 3];
        const nz = part.normal[k * 3 + 2];
        b.nrm.push(m[0] * nx + m[8] * nz, part.normal[k * 3 + 1], m[2] * nx + m[10] * nz);
      }
      for (const v of part.paint) b.paint.push(v);
      for (const v of part.ao) b.ao.push(v);
      for (const v of part.index) b.idx.push(base + v);
    }
  }
  const parts: Record<string, KitPart> = {};
  for (const [mat, b] of Object.entries(acc)) {
    parts[mat] = {
      position: Float32Array.from(b.pos),
      normal: Float32Array.from(b.nrm),
      paint: Float32Array.from(b.paint),
      ao: Float32Array.from(b.ao),
      index: Uint32Array.from(b.idx),
    };
  }
  return { parts, anchors, triangles };
}

/** One triangle list from a pipeline GLB, in world space of its node chain, with UVs and RGBA paint. */
export type KitPrimitive = {
  /** Node name from Blender, e.g. `sp_can_buoy`. A node with two materials gives two primitives. */
  name: string;
  /** Material name, e.g. `seaprops` or `seaprops_lamp`. */
  material: string;
  /** Float32 xyz, already in the node's space (dequantized and node TRS applied). */
  position: Float32Array;
  normal: Float32Array;
  uv: Float32Array;
  /** rgba 0..1 (COLOR_0), or null when the primitive has none. */
  color: Float32Array | null;
  index: Uint32Array;
};

export type KitImage = { mimeType: string; bytes: Uint8Array };

export type Kit = { primitives: KitPrimitive[]; image: KitImage | null };

const SUPPORTED_EXTENSIONS = new Set([
  'EXT_meshopt_compression',
  'KHR_mesh_quantization',
  'EXT_texture_webp',
]);

/**
 * Reads a pipeline GLB as separate primitives plus its first embedded image, for models that keep
 * their own materials and texture atlas (the sea props kit). Same container, accessor and meshopt
 * code as `readKit`; fails loudly on a required extension it does not know.
 */
export function readPrimitives(glb: Uint8Array, decoder: MeshoptLike | null): Kit {
  const { json, bin } = parseContainer(glb);
  for (const ext of json.extensionsRequired ?? []) {
    if (!SUPPORTED_EXTENSIONS.has(ext)) throw new Error(`glbKit: unsupported required extension ${ext}`);
  }
  const reader = new Reader(json, bin, decoder);
  const primitives: KitPrimitive[] = [];

  const walk = (ni: number, parent: Mat4) => {
    const node = json.nodes[ni];
    if (!node) return;
    const world = multiply(parent, nodeMatrix(node));
    if (node.mesh !== undefined) {
      const mesh = json.meshes[node.mesh];
      const nm = normalMatrix(world);
      for (const prim of mesh?.primitives ?? []) {
        if ((prim.mode ?? 4) !== 4) throw new Error('glbKit: only triangle lists');
        const P = reader.read(prim.attributes.POSITION);
        const N = prim.attributes.NORMAL !== undefined ? reader.read(prim.attributes.NORMAL) : null;
        const T = prim.attributes.TEXCOORD_0 !== undefined ? reader.read(prim.attributes.TEXCOORD_0) : null;
        const C = prim.attributes.COLOR_0 !== undefined ? reader.read(prim.attributes.COLOR_0) : null;
        const count = P.count;
        const position = new Float32Array(count * 3);
        const normal = new Float32Array(count * 3);
        for (let v = 0; v < count; v++) {
          const x = P.values[v * 3];
          const y = P.values[v * 3 + 1];
          const z = P.values[v * 3 + 2];
          position[v * 3] = world[0] * x + world[4] * y + world[8] * z + world[12];
          position[v * 3 + 1] = world[1] * x + world[5] * y + world[9] * z + world[13];
          position[v * 3 + 2] = world[2] * x + world[6] * y + world[10] * z + world[14];
          const a = N?.values[v * 3] ?? 0;
          const b = N?.values[v * 3 + 1] ?? 0;
          const c = N?.values[v * 3 + 2] ?? 0;
          const nx = nm[0] * a + nm[3] * b + nm[6] * c;
          const ny = nm[1] * a + nm[4] * b + nm[7] * c;
          const nz = nm[2] * a + nm[5] * b + nm[8] * c;
          const l = Math.hypot(nx, ny, nz) || 1;
          normal[v * 3] = nx / l;
          normal[v * 3 + 1] = ny / l;
          normal[v * 3 + 2] = nz / l;
        }
        let color: Float32Array | null = null;
        if (C) {
          color = new Float32Array(count * 4);
          for (let v = 0; v < count; v++) {
            for (let c = 0; c < 4; c++) color[v * 4 + c] = c < C.size ? C.values[v * C.size + c] : 1;
          }
        }
        const index =
          prim.indices !== undefined
            ? Uint32Array.from(reader.read(prim.indices).values)
            : Uint32Array.from({ length: count }, (_, k) => k);
        primitives.push({
          name: node.name ?? mesh?.name ?? `node${ni}`,
          material: prim.material !== undefined ? (json.materials?.[prim.material]?.name ?? '') : '',
          position,
          normal,
          uv: T?.values ?? new Float32Array(count * 2),
          color,
          index,
        });
      }
    }
    for (const child of node.children ?? []) walk(child, world);
  };
  for (const root of json.scenes[json.scene ?? 0]?.nodes ?? []) walk(root, identity());

  const img = json.images?.[0];
  const image =
    img?.bufferView !== undefined
      ? { mimeType: img.mimeType ?? 'image/png', bytes: reader.raw(img.bufferView).slice() }
      : null;
  return { primitives, image };
}
