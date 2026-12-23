import { coveShelter } from './sdf';

/**
 * Where the sea props kit sits in the bay (preview: `?props=sea`). Pure TypeScript, zero `three`.
 *
 * The models come from one GLB (`packages/assets`, id `seaprops`); this file only says which prop goes
 * where. Marks lead into both towns (a pair of can buoys and a mooring dolphin at each approach), a
 * bell buoy sits on the fairway, nets, pot floats and spar markers work the fishing grounds, and awash
 * basalt hugs the shore and the sea stacks so it never stands in open water the boat can sail through.
 */

export const SEA_PROP_KINDS = [
  'can_buoy',
  'bell_buoy',
  'spar_marker',
  'float_line',
  'pot_floats',
  'rock_a',
  'rock_b',
  'rock_c',
  'mooring_dolphin',
  'flotsam',
] as const;

export type SeaPropKind = (typeof SEA_PROP_KINDS)[number];

/** Props that ride the swell. Rocks and the piled dolphin stand still. */
export const FLOATING_PROPS: ReadonlySet<SeaPropKind> = new Set<SeaPropKind>([
  'can_buoy',
  'bell_buoy',
  'spar_marker',
  'float_line',
  'pot_floats',
  'flotsam',
]);

/** Floating marks big enough to stop a hull, with their radius at scale 1. They heave on the swell but
 * never drift, so contact is a fixed disk. Fixed props (rocks, dolphins) are solid by their mesh. */
export const SOLID_FLOATS: Partial<Record<SeaPropKind, number>> = { bell_buoy: 0.3 };

export const isRock = (kind: SeaPropKind) => kind.startsWith('rock_');

export type SeaPropPlacement = {
  readonly kind: SeaPropKind;
  readonly x: number;
  readonly z: number;
  /** Rotation about the vertical axis, radians. */
  readonly yaw: number;
  readonly scale: number;
};

const p = (kind: SeaPropKind, x: number, z: number, yaw = 0, scale = 1): SeaPropPlacement => ({
  kind,
  x,
  z,
  yaw,
  scale,
});

export const SEA_PROPS: readonly SeaPropPlacement[] = [
  // Bellwatch approach: a gate of can buoys and a lit dolphin off the berth.
  p('can_buoy', -3.2, -19.5, 0.4),
  p('can_buoy', -6.6, -18.8, 2.1),
  p('mooring_dolphin', -3.0, -22.6, 0.9),
  // Millhaven approach, a gate and a lost crate. No posts near the quay, where they
  // caught hulls sliding along it.
  p('can_buoy', 3.4, -19.2, 1.3),
  p('can_buoy', 7.0, -18.6, 4.0),
  // The fairway between the two towns and the open bay.
  p('bell_buoy', 2.5, -11.0, 0.3),
  p('flotsam', 1.8, -16.0, 0.8),
  // The bell that names Bell Marsh, moored off its reeds.
  p('bell_buoy', -19.5, 15.5, 1.1, 1.25),
  // Fishing grounds: drift nets with their spar markers, and lines of creels.
  p('float_line', -8.0, -6.0, 0.4),
  p('spar_marker', -9.0, -6.8, 0.2),
  p('float_line', 9.0, -9.0, -0.3),
  p('spar_marker', 10.0, -8.0, 1.9),
  p('float_line', -12.0, 6.0, 1.2),
  p('spar_marker', -14.0, 4.0, 2.8),
  p('spar_marker', -11.0, -12.0, 0.9),
  p('spar_marker', 12.5, -14.0, 3.5),
  p('pot_floats', 6.5, -13.0, 0.5),
  p('pot_floats', -7.5, -15.5, 2.2),
  p('pot_floats', 4.0, 8.0, 1.0),
  p('pot_floats', -6.0, 10.0, 4.4),
  p('flotsam', -15.0, -3.0, 2.7),
  // Awash basalt along the shore and around the sea stacks.
  p('rock_a', -22.8, 5.1, 0.6, 1.3),
  p('rock_b', -23.6, 8.2, 2.0, 1.4),
  p('rock_c', 24.7, 7.2, 1.1, 1.2),
  p('rock_a', 25.5, 10.3, 3.0, 1.0),
  p('rock_b', -15.2, 24.7, 0.3, 1.2),
  p('rock_c', 16.3, 23.7, 2.4, 1.3),
  p('rock_b', 13.6, -24.9, 0.9, 1.0),
  p('rock_c', -19.2, -26.9, 4.1, 1.6),
  p('rock_a', -20.4, 24.0, 5.2, 1.1),
  p('rock_b', 28.4, 4.6, 1.4, 1.2),
  p('rock_c', -26.9, 2.8, 0.2, 1.3),
];

/**
 * How strongly a prop rides the swell: the same cove shelter that calms the ocean shader near land,
 * so a buoy by a town barely rocks while one on the fairway rolls with the open water. 0 = fixed.
 */
export function seaPropBob(prop: SeaPropPlacement): number {
  return FLOATING_PROPS.has(prop.kind) ? coveShelter(prop.x, prop.z) : 0;
}
