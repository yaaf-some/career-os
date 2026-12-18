import { CONTENT_TOWN, SETTINGS_TOWN } from './sdf';

// Local coordinates shared by the waterfront meshes and the navigation layer.
// Timber is solid to the boat but must not change the ocean's depth or foam.
export const SIGNAL_SHED = [2.7, 0.36, 2.29, 1.04, 0.75, 0.88] as const;
export const BOATHOUSE = [-2.35, 0.34, 2.35, 1.03, 0.78, 0.97] as const;
export const WHEEL = [0.69, 0.99, 4.12] as const;

function landing(town: typeof SETTINGS_TOWN | typeof CONTENT_TOWN, side: number) {
  const dx = town.dockX - town.x;
  const dz = town.dockZ - town.z;
  const pier = { x: dx - side * 0.84, z: dz - 0.7, yaw: Math.atan2(dx, dz) };
  const shed = side === 1 ? SIGNAL_SHED : BOATHOUSE;
  const posts = [
    [-0.32 * side, 0.12],
    [0.06 * side, -0.36],
    [-1.4 * side, -0.8],
  ];
  const boxes = [
    // Pier including bevel, and platform including the roof overhang.
    box(pier.x, pier.z, 0.45, 1.18, pier.yaw),
    box(shed[0], shed[2], shed[3] / 2 + 0.12, shed[5] / 2 + 0.15),
    ...posts.map(([x, z]) => box(dx + x, dz + z, 0.075, 0.075)),
  ];
  if (side === 1) {
    boxes.push(box(1.33, 2.92, 1.0, 0.54)); // Bellwatch stair treads and piles
  } else {
    boxes.push(box(WHEEL[0], WHEEL[2], 1.03, 0.23), box(WHEEL[0], 3.15, 0.13, 1), box(2.53, 3.2, 0.8, 1.13));
  }
  return { town, pier, posts, boxes };
}

function box(x: number, z: number, w: number, h: number, yaw = 0) {
  return { x, z, w, h, c: Math.cos(yaw), s: Math.sin(yaw) };
}

export const WEST_LANDING = landing(SETTINGS_TOWN, 1);
export const EAST_LANDING = landing(CONTENT_TOWN, -1);

export function nearLanding(x: number, z: number) {
  const { town } = x < 0 ? WEST_LANDING : EAST_LANDING;
  return Math.abs(x - town.x) < 6 && Math.abs(z - town.z) < 6;
}

// Round contact discs cover the stem, fenders and transom as the hull turns.
const hull = [
  [0.73, 0.43],
  [0.22, 0.59],
  [-0.26, 0.59],
  [-0.6, 0.47],
] as const;

export function slidePastLanding(boat: { x: number; z: number; vx: number; vz: number; yaw: number }) {
  const { town, boxes } = boat.x < 0 ? WEST_LANDING : EAST_LANDING;
  const cos = Math.cos(boat.yaw),
    sin = Math.sin(boat.yaw);
  // Revisit contacts where the landing meets the pier at an angle.
  for (let pass = 0; pass < 4; pass++) {
    let touched = false;
    for (const [offset, radius] of hull) {
      for (const b of boxes) {
        const dx = boat.x - town.x + cos * offset - b.x,
          dz = boat.z - town.z - sin * offset - b.z;
        const x = dx * b.c - dz * b.s,
          z = dx * b.s + dz * b.c;
        const u = Math.abs(x) - b.w,
          v = Math.abs(z) - b.h;
        if (u >= radius || v >= radius) continue;
        const len = Math.hypot(Math.max(0, u), Math.max(0, v));
        const depth = radius - len - Math.min(0, Math.max(u, v));
        if (depth < 1e-6) continue;
        // Inside a box, take its nearest face. Outside, follow the rounded corner.
        const a = (x < 0 ? -1 : 1) * (len ? Math.max(0, u) / len : Number(u >= v));
        const d = (z < 0 ? -1 : 1) * (len ? Math.max(0, v) / len : Number(v > u));
        const nx = a * b.c + d * b.s,
          nz = d * b.c - a * b.s;
        boat.x += nx * depth;
        boat.z += nz * depth;
        const into = Math.min(0, boat.vx * nx + boat.vz * nz);
        boat.vx -= into * nx;
        boat.vz -= into * nz;
        touched = true;
      }
    }
    if (!touched) break;
  }
}
