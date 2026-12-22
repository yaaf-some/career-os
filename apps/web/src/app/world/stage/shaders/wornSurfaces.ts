import {
  abs,
  cross,
  dFdx,
  dFdy,
  float,
  floor,
  fract,
  fwidth,
  mix,
  normalize,
  positionLocal,
  positionWorld,
  select,
  sin,
  smoothstep,
  texture,
  vec2,
  vec3,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { getWearTexture } from './wearTexture';

/**
 * The S5-03 worn look: broken-up stone and timber drawn in the shader, so it costs no triangles,
 * draw calls or downloads. Every seam widens by its own screen derivative and fades out once it is
 * thinner than a pixel, so distant cliffs and towns don't shimmer on a phone.
 */

/** How far stone, boards, water and sky go from clean toward fully weathered (0 to 1). */
export const WEAR_STRENGTH = 0.65;

const hash = (n: Node<'float'>) => fract(sin(n.mul(127.1)).mul(43758.5453));

/** 0 while a cell of `q` covers several pixels, 1 once it is too small to draw. */
const tooFine = (q: Node<'float'>) => smoothstep(float(0.16), float(0.5), fwidth(q));

/** A dark seam at every integer of `q`, `width` cells wide on each side. */
const seam = (q: Node<'float'>, width: number) => {
  const aa = fwidth(q).max(0.001);
  const toEdge = float(0.5).sub(abs(fract(q).sub(0.5)));
  return smoothstep(float(width).add(aa), float(width), toEdge).mul(float(1).sub(tooFine(q)));
};

/** The face's horizontal coordinate, chosen per facet so diagonal walls never smear. */
const along = (p: typeof positionWorld | typeof positionLocal) => {
  // The tiny upward term keeps a degenerate derivative from producing NaN.
  const n = normalize(cross(dFdx(p), dFdy(p)).add(vec3(0, 1e-9, 0)));
  return { u: select(abs(n.x).greaterThan(abs(n.z)), p.z, p.x), up: abs(n.y) };
};

/**
 * Columnar, ledged, rain-streaked rock: each column and block takes its own tone, joints are dark
 * cracks with a pale lip under each ledge, water runs down the faces and lichen grows in patches.
 */
export function weatheredStone(colour: Node<'vec3'>): Node<'vec3'> {
  const wear = getWearTexture();
  if (!wear) return colour;
  const p = positionWorld;
  const { u, up } = along(p);
  const face = float(1).sub(smoothstep(float(0.55), float(0.85), up));

  const rough = texture(wear, vec2(u.mul(0.09), p.y.mul(0.11)));
  const column = u
    .add(rough.g.sub(0.5).mul(1.1))
    .add(sin(p.y.mul(0.31)).mul(0.22))
    .mul(0.42);
  const id = floor(column);
  const ledge = p.y.add(rough.r.sub(0.5).mul(1.3)).mul(0.3).add(hash(id).mul(3.7));
  const block = hash(id.add(floor(ledge).mul(17.31)));

  const tone = float(0.42).add(mix(block, float(0.5), tooFine(column)).mul(1.25));
  const joint = seam(column, 0.075).mul(0.78);
  const crack = seam(ledge, 0.07).mul(0.72);
  // The lit edge of the block below each ledge.
  const lip = smoothstep(float(0.72), float(0.93), fract(ledge)).mul(float(1).sub(crack));

  const run = texture(wear, vec2(u.mul(0.23), p.y.mul(0.018))).a;
  const streak = smoothstep(float(0.45), float(0.85), run);
  const patch = texture(wear, vec2(u.mul(0.31), p.y.mul(0.37)));
  const lichen = smoothstep(float(0.66), float(0.9), patch.b.mul(0.6).add(rough.b.mul(0.5)));

  const cut = colour
    .mul(tone)
    .mul(float(1).add(lip.mul(0.9)))
    .mul(float(1).sub(joint.max(crack)))
    .mul(float(1).sub(streak.mul(0.55)))
    .mul(float(0.55).add(patch.g.mul(0.95)));
  const grown = mix(cut, vec3(0.13, 0.14, 0.095), lichen.mul(0.5));
  // Turf and rock tops keep their colour and only take the grain.
  const worn = mix(colour.mul(float(0.7).add(patch.g.mul(0.6))), grown, face);
  return mix(colour, worn, float(WEAR_STRENGTH));
}

/**
 * Weathered boards for timber and patched sheet: courses on walls, planks on decks and roofs,
 * each a slightly different age, with dark gaps and staggered butt joints.
 */
export function weatheredBoards(colour: Node<'vec3'>): Node<'vec3'> {
  const p = positionLocal;
  const { u, up } = along(p);
  const flat = smoothstep(float(0.35), float(0.75), up);
  const course = mix(p.y.mul(8.5), p.x.mul(7), flat);
  const run = mix(u, p.z, flat);
  const id = floor(course);
  const length = run.mul(1.6).add(hash(id).mul(5.3));
  const board = hash(id.add(floor(length).mul(31.7)));
  const gap = seam(course, 0.09).mul(0.5).max(seam(length, 0.035).mul(0.4));
  // A few boards have gone grey and bare.
  const bare = smoothstep(float(0.84), float(0.9), board);
  // Distant boards settle to their average tone, so far towns don't crawl on a phone.
  const fine = tooFine(course);
  const aged = colour
    .mul(float(0.74).add(mix(board, float(0.5), fine).mul(0.5)))
    .add(vec3(0.028, 0.03, 0.027).mul(bare).mul(float(1).sub(fine)));
  return mix(colour, aged.mul(float(1).sub(gap)), float(WEAR_STRENGTH));
}
