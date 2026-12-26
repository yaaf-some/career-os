/** Filled footprint of the published foreman's hut deck in the hull clearance band.
 * Unlike unsigned mesh edges this also excludes the interior. The additional margin
 * covers both hull ends at ANY yaw, including the swept turn between fixed steps.
 */
export const WHARF_DECK = { minX: -3.8, maxX: 3.68, minZ: -3.89, maxZ: 1.68 } as const;
export const WHARF_HULL_MARGIN = 1.01;
export const WHARF_BLOCK = {
  minX: WHARF_DECK.minX - WHARF_HULL_MARGIN,
  maxX: WHARF_DECK.maxX + WHARF_HULL_MARGIN,
  minZ: WHARF_DECK.minZ - WHARF_HULL_MARGIN,
  maxZ: WHARF_DECK.maxZ + WHARF_HULL_MARGIN,
} as const;

export type WharfPoint = { x: number; z: number };
type Motion = WharfPoint & { vx: number; vz: number };

export function wharfClear(p: WharfPoint): boolean {
  return (
    p.x <= WHARF_BLOCK.minX || p.x >= WHARF_BLOCK.maxX || p.z <= WHARF_BLOCK.minZ || p.z >= WHARF_BLOCK.maxZ
  );
}

/** Slab intersection of the *open* expanded rectangle with the whole center segment.
 * No hull part can overlap the actual deck anywhere during a clear segment, regardless of yaw.
 */
export function wharfSegmentClear(a: WharfPoint, b: WharfPoint): boolean {
  let enter = 0;
  let exit = 1;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  if (dx === 0) {
    if (a.x <= WHARF_BLOCK.minX || a.x >= WHARF_BLOCK.maxX) return true;
  } else {
    const p = (WHARF_BLOCK.minX - a.x) / dx;
    const q = (WHARF_BLOCK.maxX - a.x) / dx;
    enter = Math.max(enter, Math.min(p, q));
    exit = Math.min(exit, Math.max(p, q));
  }
  if (dz === 0) {
    if (a.z <= WHARF_BLOCK.minZ || a.z >= WHARF_BLOCK.maxZ) return true;
  } else {
    const p = (WHARF_BLOCK.minZ - a.z) / dz;
    const q = (WHARF_BLOCK.maxZ - a.z) / dz;
    enter = Math.max(enter, Math.min(p, q));
    exit = Math.min(exit, Math.max(p, q));
  }
  return enter >= exit;
}

/** Slide against the filled wharf, retaining whichever tangential component remains safe. */
export function slideWharf(next: Motion, previous: WharfPoint): void {
  if (!wharfClear(previous)) throw new Error('Boat starts inside the wharf');
  if (wharfSegmentClear(previous, next)) return;
  const x = next.x;
  const z = next.z;
  if (wharfSegmentClear(previous, { x, z: previous.z })) {
    next.z = previous.z;
    next.vz = 0;
  } else if (wharfSegmentClear(previous, { x: previous.x, z })) {
    next.x = previous.x;
    next.vx = 0;
  } else {
    next.x = previous.x;
    next.z = previous.z;
    next.vx = 0;
    next.vz = 0;
  }
}

/** Minimal visibility router around this one filled obstacle, not a world pathfinder. */
export function wharfRoute(start: WharfPoint, target: WharfPoint): WharfPoint[] | null {
  if (!wharfClear(start) || !wharfClear(target)) return null;
  if (wharfSegmentClear(start, target)) return [target];
  const m = 0.6;
  const nodes = [
    start,
    target,
    { x: WHARF_BLOCK.minX - m, z: WHARF_BLOCK.minZ - m },
    { x: WHARF_BLOCK.maxX + m, z: WHARF_BLOCK.minZ - m },
    { x: WHARF_BLOCK.minX - m, z: WHARF_BLOCK.maxZ + m },
    { x: WHARF_BLOCK.maxX + m, z: WHARF_BLOCK.maxZ + m },
  ];
  const dist = nodes.map(() => Infinity);
  const prev = nodes.map(() => -1);
  const done = nodes.map(() => false);
  dist[0] = 0;
  for (let i = 0; i < nodes.length; i++) {
    let a = -1;
    for (let j = 0; j < nodes.length; j++) if (!done[j] && (a < 0 || dist[j] < dist[a])) a = j;
    if (a < 0 || !Number.isFinite(dist[a])) break;
    if (a === 1) {
      const path = [];
      for (let j = 1; j > 0; j = prev[j]) path.unshift(nodes[j]);
      return path;
    }
    done[a] = true;
    for (let b = 1; b < nodes.length; b++) {
      if (done[b] || !wharfSegmentClear(nodes[a], nodes[b])) continue;
      const next = dist[a] + Math.hypot(nodes[a].x - nodes[b].x, nodes[a].z - nodes[b].z);
      if (next < dist[b]) {
        dist[b] = next;
        prev[b] = a;
      }
    }
  }
  return null;
}
