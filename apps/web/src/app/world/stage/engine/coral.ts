// The coral sunset around Sunken Sun (Field Notes board "Sunken Sun"). It is a local place, not the
// bay's weather: haze and warm light are bound to world position, and the sky only turns as the boat
// sails in, only in the direction of the village. The rest of the bay keeps its dreary dusk.

/** The village's sea stack (`stack-e`). */
export const CORAL_CENTRE = { x: 28, z: 8 } as const;
/** World-space reach of the coral haze and light: full inside `inner`, gone at `outer`. */
export const CORAL_PLACE = { inner: 7, outer: 21 } as const;
/** Boat distance over which the sky turns. */
export const CORAL_SKY = { inner: 9, outer: 23 } as const;

/** The cove wall behind the village: the middle of the lit stretch and how far it carries. */
export const CORAL_CLIFF = { x: 50, z: 8, inner: 16, outer: 36, wall: 42 } as const;
/** How much of the lit cliff already shows before the boat arrives. */
export const CORAL_FROM_AFAR = 0.35;
/** The low sun: flat bearing (east, a little north) and height, in radians. It sits on the cliff rim
 * to the left of the lantern, where an upright phone can see it. */
export const CORAL_SUN = { bearing: -0.15, elevation: 0.28, radius: 0.045 } as const;

/** 1 near the village, easing to 0 at `outer` with no step at either end. */
export function coralReach(x: number, z: number, range: { inner: number; outer: number }): number {
  const d = Math.hypot(x - CORAL_CENTRE.x, z - CORAL_CENTRE.z);
  const t = Math.max(0, Math.min(1, (range.outer - d) / (range.outer - range.inner)));
  return t * t * (3 - 2 * t);
}
