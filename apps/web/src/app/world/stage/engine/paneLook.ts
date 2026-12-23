// Which lit parts of a kit-built place are windows, where each vertex sits on its pane, and which
// panes are lit tonight. Pure TypeScript: the kit painter puts windows and lanterns on one glow
// material, so they are told apart here by shape, once, when the place is loaded.

export type PaneLight = {
  /** Share of the window panes that are lit, 0 to 1. Any share above 0 lights at least one. */
  panes: number;
  /** How bright a lit pane or lantern burns. */
  level: number;
  /** Lanterns standing higher than this stay dark (world height). */
  lampCeiling?: number;
};

export type PaneLook = {
  /** Per vertex: across and up the pane, each -1 to 1. Lanterns sit at (0.5, -0.5). */
  pane: Float32Array;
  /** Per vertex: 0 is dark glass at every hour, above 0 is how bright it burns after dusk. */
  lit: Float32Array;
};

/** A window's glass is a thin upright slab; a lantern's is about as deep as it is wide. */
const PANE_THICKNESS = 0.035;
/** Door lanterns are smaller than this and stay dark: at a distance they read as loose squares. */
const LAMP_HEIGHT = 0.07;

/** Stable 0..1 from a position, so the same windows are lit on every visit. */
function seed(x: number, y: number, z: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}

/** Vertices that share a corner belong to one primitive: the glass of one window or lantern. */
function primitives(position: Float32Array, index: Uint32Array | Uint16Array): number[][] {
  const count = position.length / 3;
  const parent = Array.from({ length: count }, (_, i) => i);
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  const join = (a: number, b: number) => {
    parent[find(a)] = find(b);
  };
  const corners = new Map<string, number>();
  for (let i = 0; i < count; i++) {
    const key = [0, 1, 2].map((k) => Math.round(position[i * 3 + k] * 1000)).join(',');
    const first = corners.get(key);
    if (first === undefined) corners.set(key, i);
    else join(i, first);
  }
  for (let i = 0; i + 2 < index.length; i += 3) {
    join(index[i], index[i + 1]);
    join(index[i], index[i + 2]);
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < count; i++) {
    const root = find(i);
    const group = groups.get(root);
    if (group) group.push(i);
    else groups.set(root, [i]);
  }
  return [...groups.values()];
}

/** The level face normal with the most area: the way a pane looks. Null for a shape with none. */
function facing(position: Float32Array, index: Uint32Array | Uint16Array, mine: Set<number>) {
  let best: [number, number] | null = null;
  let largest = 0;
  for (let i = 0; i + 2 < index.length; i += 3) {
    if (!mine.has(index[i])) continue;
    const [a, b, c] = [0, 1, 2].map((k) => index[i + k] * 3);
    const u = [0, 1, 2].map((k) => position[b + k] - position[a + k]);
    const v = [0, 1, 2].map((k) => position[c + k] - position[a + k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const flat = Math.hypot(n[0], n[2]);
    if (flat > largest && Math.abs(n[1]) < flat * 0.5) {
      largest = flat;
      best = [n[0] / flat, n[2] / flat];
    }
  }
  return best;
}

export function paneLook(
  position: Float32Array,
  index: Uint32Array | Uint16Array,
  light: PaneLight,
): PaneLook {
  const count = position.length / 3;
  const pane = new Float32Array(count * 2);
  const lit = new Float32Array(count);
  const windows: { verts: number[]; order: number }[] = [];

  for (const verts of primitives(position, index)) {
    const mine = new Set(verts);
    const n = facing(position, index, mine);
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    const coords = verts.map((i) => {
      const x = position[i * 3];
      const y = position[i * 3 + 1];
      const z = position[i * 3 + 2];
      // across the face, up, and through it
      const at = n ? [x * -n[1] + z * n[0], y, x * n[0] + z * n[1]] : [x, y, z];
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], at[k]);
        hi[k] = Math.max(hi[k], at[k]);
      }
      return at;
    });
    const isWindow = n !== null && hi[2] - lo[2] < PANE_THICKNESS && hi[0] - lo[0] > hi[2] - lo[2];
    const mid = verts[0] * 3;
    const roll = seed(position[mid], position[mid + 1], position[mid + 2]);
    if (!isWindow) {
      const burns = hi[1] - lo[1] > LAMP_HEIGHT && lo[1] <= (light.lampCeiling ?? Infinity);
      for (const i of verts) {
        lit[i] = burns ? light.level : 0;
        // off the glazing bars and below the shade, so a lantern burns evenly
        pane.set([0.5, -0.5], i * 2);
      }
      continue;
    }
    verts.forEach((i, k) => {
      for (let axis = 0; axis < 2; axis++) {
        const span = hi[axis] - lo[axis];
        pane[i * 2 + axis] = span > 0 ? ((coords[k][axis] - lo[axis]) / span) * 2 - 1 : 0;
      }
    });
    windows.push({ verts, order: roll });
  }

  const burning = light.panes > 0 ? Math.max(1, Math.round(windows.length * light.panes)) : 0;
  windows.sort((a, b) => a.order - b.order);
  for (const [k, w] of windows.slice(0, burning).entries()) {
    // no two windows burn alike
    const level = light.level * (1 - 0.5 * ((k * 0.618) % 1));
    for (const i of w.verts) lit[i] = level;
  }
  return { pane, lit };
}

/** The triangles that burn, for baking their light onto the walls and drawing it on the water. */
export function burningCorners(position: Float32Array, index: Uint32Array | Uint16Array, lit: Float32Array) {
  const out: number[] = [];
  for (let i = 0; i + 2 < index.length; i += 3) {
    if (lit[index[i]] <= 0) continue;
    for (let k = 0; k < 3; k++) {
      const v = index[i + k] * 3;
      out.push(position[v], position[v + 1], position[v + 2]);
    }
  }
  return new Float32Array(out);
}
