import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

/**
 * A small reader for the GLB files our asset pipeline writes (`packages/assets`, ADR-051):
 * meshopt-compressed (`EXT_meshopt_compression`), quantized (`KHR_mesh_quantization`), one embedded
 * WebP texture. It returns plain typed arrays, so a kit can be baked into one merged draw.
 *
 * Why not `GLTFLoader`: it imports the classic `three` build, which would ship a second copy of the
 * core beside `three/webgpu`. This reads only what the pipeline writes and fails loudly on anything
 * else. No workers (`worker-src 'none'`): the meshopt Wasm compiles on the main thread.
 */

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

type Json = {
  asset?: { version?: string };
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: {
    name?: string;
    mesh?: number;
    children?: number[];
    translation?: number[];
    rotation?: number[];
    scale?: number[];
    matrix?: number[];
  }[];
  meshes?: {
    name?: string;
    primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[];
  }[];
  materials?: { name?: string }[];
  accessors?: {
    bufferView?: number;
    byteOffset?: number;
    componentType: number;
    normalized?: boolean;
    count: number;
    type: string;
  }[];
  bufferViews?: {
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
  images?: { bufferView?: number; mimeType?: string }[];
  extensionsRequired?: string[];
};

const SUPPORTED = new Set(['EXT_meshopt_compression', 'KHR_mesh_quantization', 'EXT_texture_webp']);
const SIZES: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };

export async function readKit(buffer: ArrayBuffer): Promise<Kit> {
  const dv = new DataView(buffer);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('glbKit: not a GLB');
  let offset = 12;
  let json: Json | null = null;
  let bin: Uint8Array | null = null;
  while (offset < buffer.byteLength) {
    const len = dv.getUint32(offset, true);
    const type = dv.getUint32(offset + 4, true);
    const body = new Uint8Array(buffer, offset + 8, len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(body)) as Json;
    else if (type === 0x004e4942) bin = body;
    offset += 8 + len;
  }
  if (!json || !bin) throw new Error('glbKit: GLB without JSON or BIN chunk');
  for (const ext of json.extensionsRequired ?? []) {
    if (!SUPPORTED.has(ext)) throw new Error(`glbKit: unsupported required extension ${ext}`);
  }
  const glbBin = bin;
  const gltf = json;

  await MeshoptDecoder.ready;
  const views = new Map<number, Uint8Array>();
  const view = (i: number): Uint8Array => {
    const hit = views.get(i);
    if (hit) return hit;
    const bv = gltf.bufferViews?.[i];
    if (!bv) throw new Error(`glbKit: missing bufferView ${i}`);
    const mo = bv.extensions?.EXT_meshopt_compression;
    let out: Uint8Array;
    if (mo) {
      const src = glbBin.subarray(mo.byteOffset ?? 0, (mo.byteOffset ?? 0) + mo.byteLength);
      out = new Uint8Array(mo.count * mo.byteStride);
      MeshoptDecoder.decodeGltfBuffer(out, mo.count, mo.byteStride, src, mo.mode, mo.filter ?? 'NONE');
    } else {
      out = glbBin.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
    }
    views.set(i, out);
    return out;
  };

  /** Reads an accessor as Float32 (normalized ints are scaled to 0..1 or -1..1). */
  const readFloat = (i: number): { data: Float32Array; size: number } => {
    const acc = gltf.accessors?.[i];
    if (!acc || acc.bufferView === undefined) throw new Error(`glbKit: bad accessor ${i}`);
    const size = SIZES[acc.type];
    if (!size) throw new Error(`glbKit: accessor type ${acc.type}`);
    const bytes = view(acc.bufferView);
    const bv = gltf.bufferViews?.[acc.bufferView];
    const mo = bv?.extensions?.EXT_meshopt_compression;
    const stride = mo?.byteStride ?? bv?.byteStride ?? 0;
    const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out = new Float32Array(acc.count * size);
    const comp = acc.componentType;
    const csize = comp === 5126 || comp === 5125 ? 4 : comp === 5122 || comp === 5123 ? 2 : 1;
    const step = stride || csize * size;
    const norm = acc.normalized === true;
    for (let e = 0; e < acc.count; e++) {
      const base = (acc.byteOffset ?? 0) + e * step;
      for (let c = 0; c < size; c++) {
        const at = base + c * csize;
        let v: number;
        switch (comp) {
          case 5126:
            v = d.getFloat32(at, true);
            break;
          case 5120:
            v = d.getInt8(at);
            if (norm) v = Math.max(v / 127, -1);
            break;
          case 5121:
            v = d.getUint8(at);
            if (norm) v /= 255;
            break;
          case 5122:
            v = d.getInt16(at, true);
            if (norm) v = Math.max(v / 32767, -1);
            break;
          case 5123:
            v = d.getUint16(at, true);
            if (norm) v /= 65535;
            break;
          default:
            throw new Error(`glbKit: component type ${comp}`);
        }
        out[e * size + c] = v;
      }
    }
    return { data: out, size };
  };

  const readIndex = (i: number): Uint32Array => {
    const acc = gltf.accessors?.[i];
    if (!acc || acc.bufferView === undefined) throw new Error(`glbKit: bad index accessor ${i}`);
    const bytes = view(acc.bufferView);
    const d = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const out = new Uint32Array(acc.count);
    const at = acc.byteOffset ?? 0;
    for (let e = 0; e < acc.count; e++) {
      out[e] =
        acc.componentType === 5125
          ? d.getUint32(at + e * 4, true)
          : acc.componentType === 5123
            ? d.getUint16(at + e * 2, true)
            : d.getUint8(at + e);
    }
    return out;
  };

  const primitives: KitPrimitive[] = [];
  const walk = (ni: number, parent: Float64Array) => {
    const node = gltf.nodes?.[ni];
    if (!node) return;
    const m = mul(parent, nodeMatrix(node));
    if (node.mesh !== undefined) {
      const mesh = gltf.meshes?.[node.mesh];
      for (const prim of mesh?.primitives ?? []) {
        if ((prim.mode ?? 4) !== 4) throw new Error('glbKit: only triangle lists');
        const pos = readFloat(prim.attributes.POSITION);
        // normals and UVs are optional (a flat-shaded, untextured model ships neither)
        const nrm = prim.attributes.NORMAL !== undefined ? readFloat(prim.attributes.NORMAL) : null;
        const uv = prim.attributes.TEXCOORD_0 !== undefined ? readFloat(prim.attributes.TEXCOORD_0) : null;
        const col = prim.attributes.COLOR_0 !== undefined ? readFloat(prim.attributes.COLOR_0) : null;
        const count = pos.data.length / 3;
        const position = new Float32Array(count * 3);
        const normal = new Float32Array(count * 3);
        const nm = normalMatrix(m);
        for (let v = 0; v < count; v++) {
          const x = pos.data[v * 3];
          const y = pos.data[v * 3 + 1];
          const z = pos.data[v * 3 + 2];
          position[v * 3] = m[0] * x + m[4] * y + m[8] * z + m[12];
          position[v * 3 + 1] = m[1] * x + m[5] * y + m[9] * z + m[13];
          position[v * 3 + 2] = m[2] * x + m[6] * y + m[10] * z + m[14];
          const a = nrm?.data[v * 3] ?? 0;
          const b = nrm?.data[v * 3 + 1] ?? 0;
          const c = nrm?.data[v * 3 + 2] ?? 0;
          const nx = nm[0] * a + nm[3] * b + nm[6] * c;
          const ny = nm[1] * a + nm[4] * b + nm[7] * c;
          const nz = nm[2] * a + nm[5] * b + nm[8] * c;
          const l = Math.hypot(nx, ny, nz) || 1;
          normal[v * 3] = nx / l;
          normal[v * 3 + 1] = ny / l;
          normal[v * 3 + 2] = nz / l;
        }
        let color: Float32Array | null = null;
        if (col) {
          color = new Float32Array(count * 4);
          for (let v = 0; v < count; v++) {
            for (let c = 0; c < 4; c++) color[v * 4 + c] = c < col.size ? col.data[v * col.size + c] : 1;
          }
        }
        const index =
          prim.indices !== undefined
            ? readIndex(prim.indices)
            : Uint32Array.from({ length: count }, (_, k) => k);
        primitives.push({
          name: node.name ?? mesh?.name ?? `node${ni}`,
          material: prim.material !== undefined ? (gltf.materials?.[prim.material]?.name ?? '') : '',
          position,
          normal,
          uv: uv?.data ?? new Float32Array(count * 2),
          color,
          index,
        });
      }
    }
    for (const child of node.children ?? []) walk(child, m);
  };
  const roots = gltf.scenes?.[gltf.scene ?? 0]?.nodes ?? [];
  for (const r of roots) walk(r, IDENTITY);

  const img = gltf.images?.[0];
  const image =
    img?.bufferView !== undefined
      ? { mimeType: img.mimeType ?? 'image/png', bytes: view(img.bufferView).slice() }
      : null;
  return { primitives, image };
}

const IDENTITY = new Float64Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);

/** Column-major 4x4 from a glTF node (matrix, or translation/rotation/scale). */
function nodeMatrix(node: {
  translation?: number[];
  rotation?: number[];
  scale?: number[];
  matrix?: number[];
}) {
  if (node.matrix) return Float64Array.from(node.matrix);
  const [tx, ty, tz] = node.translation ?? [0, 0, 0];
  const [x, y, z, w] = node.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = node.scale ?? [1, 1, 1];
  return new Float64Array([
    (1 - 2 * (y * y + z * z)) * sx,
    2 * (x * y + z * w) * sx,
    2 * (x * z - y * w) * sx,
    0,
    2 * (x * y - z * w) * sy,
    (1 - 2 * (x * x + z * z)) * sy,
    2 * (y * z + x * w) * sy,
    0,
    2 * (x * z + y * w) * sz,
    2 * (y * z - x * w) * sz,
    (1 - 2 * (x * x + y * y)) * sz,
    0,
    tx,
    ty,
    tz,
    1,
  ]);
}

function mul(a: Float64Array, b: Float64Array): Float64Array {
  const o = new Float64Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] =
        a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
    }
  }
  return o;
}

/** Inverse-transpose of the upper 3x3, column-major (normals stay right under non-uniform scale). */
function normalMatrix(m: Float64Array): Float64Array {
  const [a, b, c, , d, e, f, , g, h, i] = m;
  const A = e * i - f * h;
  const B = -(d * i - f * g);
  const C = d * h - e * g;
  const det = a * A + b * B + c * C || 1;
  // cofactor matrix / det = inverse-transpose
  return new Float64Array([
    A / det,
    B / det,
    C / det,
    -(b * i - c * h) / det,
    (a * i - c * g) / det,
    -(a * h - b * g) / det,
    (b * f - c * e) / det,
    -(a * f - c * d) / det,
    (a * e - b * d) / det,
  ]);
}
