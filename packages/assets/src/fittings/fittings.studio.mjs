// Harbour fittings: the small things that used to be plain boxes, cylinders and spheres (S5-05).
// The job buoys' lamp, the message bottle's cork and note, and the dock milestones (fish crate,
// hurricane lamp, signal mast and pennant). Each piece is one node the game places itself.
// Axes: Z up, +X forward; units are game units.

import { PAL, Piece } from '../../studio/kit.mjs';

const WORN = { cloth: 0xb4662c, cloth_dark: 0x93501f, cork: 0xb8915f, paper: 0xc2ad82, wax: 0x6e2a20 };
const TAU = Math.PI * 2;

/** The small masthead light on a job buoy's cap: an iron collar and hood. The kit can buoy already
 * carries a lantern, so this stays a knob. */
function beacon() {
  const p = new Piece('beacon', 11);
  p.cyl(PAL.iron, [0, 0, -0.028], 0.04, 0.034, 0.016, { seg: 6 });
  for (const x of [-1, 1])
    p.cylBetween(PAL.iron, [x * 0.03, 0, -0.022], [x * 0.03, 0, 0.023], 0.004, 0.004, { seg: 4 });
  p.cyl(PAL.rust, [0, 0, 0.033], 0.036, 0.008, 0.024, { seg: 6, jit: 0.1 });
  return p;
}

/** Its glass is a piece of its own so the game can blink and tint it. */
function beaconGlass() {
  const p = new Piece('beacon_glass', 12);
  p.cyl(PAL.glow, [0, 0, 0], 0.028, 0.025, 0.044, { seg: 6, mat: 'glow', jit: 0 });
  return p;
}

/** A squat stopper bound with tarred twine. Centre at the origin, 0.065 tall. */
function cork() {
  const p = new Piece('cork', 13);
  p.cyl(WORN.cork, [0, 0, -0.006], 0.025, 0.031, 0.05, { seg: 7, jit: 0.14 });
  p.cyl(WORN.cork, [0, 0, 0.025], 0.036, 0.031, 0.016, { seg: 7, jit: 0.14 });
  p.ring(PAL.tar, [0, 0, 0.006], 0.03, 0.005, { seg: 7, tseg: 3 });
  p.box(PAL.tar, [0.031, 0, -0.008], [0.006, 0.006, 0.032], { rot: [0, 0.3, 0] });
  return p;
}

/** A rolled letter, tied and sealed. Centre at the origin, standing, 0.14 tall. */
function note() {
  const p = new Piece('note', 14);
  p.cyl(WORN.paper, [0, 0, 0], 0.029, 0.029, 0.136, { seg: 8, jit: 0.1 });
  p.cyl(0x8d7b58, [0, 0, 0.069], 0.02, 0.02, 0.006, { seg: 8 });
  p.cyl(WORN.paper, [0.004, 0, 0.069], 0.009, 0.009, 0.014, { seg: 6 });
  p.box(WORN.paper, [0.029, 0.007, -0.004], [0.006, 0.02, 0.126], { rot: [0, 0, 0.25], jit: 0.08 });
  p.ring(PAL.tar, [0, 0, -0.008], 0.031, 0.004, { seg: 8, tseg: 3 });
  p.cyl(WORN.wax, [0.035, 0.004, -0.008], 0.013, 0.01, 0.009, { seg: 6, rot: [0, Math.PI / 2, 0] });
  return p;
}

/** A slatted fish crate with a coil of line on the lid. Sits on z = -0.11, centred. */
function crate() {
  const p = new Piece('crate', 15);
  p.box(PAL.timber_dark, [0, 0, -0.01], [0.25, 0.25, 0.18], { jit: 0.05 });
  for (const z of [-0.075, -0.012, 0.051]) {
    for (const s of [-1, 1]) {
      p.box(PAL.timber_grey, [0, s * 0.132, z], [0.27, 0.018, 0.048], { jit: 0.14 });
      p.box(PAL.timber_grey, [s * 0.132, 0, z + 0.004], [0.018, 0.25, 0.048], { jit: 0.14 });
    }
  }
  for (const x of [-1, 1])
    for (const y of [-1, 1])
      p.box(PAL.timber, [x * 0.13, y * 0.13, -0.008], [0.036, 0.036, 0.2], { lean: 0.02, jit: 0.1 });
  for (let i = 0; i < 4; i++)
    p.box(PAL.timber, [-0.102 + i * 0.068, 0, 0.088], [0.06, 0.27, 0.022], { jit: 0.16 });
  p.ring(PAL.rope, [0.02, 0.01, 0.107], 0.066, 0.014, { seg: 9, tseg: 4, jit: 0.1 });
  p.ring(PAL.rope, [0.027, 0.014, 0.125], 0.048, 0.012, { seg: 9, tseg: 4, jit: 0.1 });
  return p;
}

/** A hurricane lamp: tin foot, glass, four guards, hood and bail. Centre of the glass at the origin. */
function lamp() {
  const p = new Piece('lamp', 16);
  p.cyl(PAL.rust_dark, [0, 0, -0.066], 0.056, 0.048, 0.034, { seg: 7, jit: 0.1 });
  p.cyl(PAL.glow, [0, 0, -0.008], 0.032, 0.032, 0.088, { seg: 6, mat: 'glow', jit: 0 });
  for (let i = 0; i < 4; i++) {
    const a = (TAU * i) / 4 + 0.6;
    const at = [0.043 * Math.cos(a), 0.043 * Math.sin(a)];
    p.cylBetween(PAL.iron, [...at, -0.054], [...at, 0.044], 0.006, 0.006, { seg: 4 });
  }
  p.cyl(PAL.iron, [0, 0, 0.044], 0.052, 0.052, 0.012, { seg: 7 });
  p.cyl(PAL.rust, [0, 0, 0.067], 0.048, 0.016, 0.036, { seg: 7, jit: 0.1 });
  p.ring(PAL.iron, [0, 0, 0.108], 0.026, 0.005, { seg: 8, tseg: 3, rot: [Math.PI / 2, 0, 0] });
  return p;
}

/** A weathered signal post with iron bands, a cleat and a rope lashing. Foot at z = 0, 0.86 tall. */
function mast() {
  const p = new Piece('mast', 17);
  p.cyl(PAL.stone_dark, [0, 0, 0.03], 0.085, 0.066, 0.06, { seg: 7, jit: 0.1 });
  p.cyl(PAL.wet, [0, 0, 0.16], 0.04, 0.036, 0.22, { seg: 7, jit: 0.08 });
  p.cyl(PAL.timber_dark, [0, 0, 0.54], 0.036, 0.026, 0.54, { seg: 7, jit: 0.12 });
  for (const z of [0.27, 0.62]) p.cyl(PAL.rust_dark, [0, 0, z], 0.043, 0.043, 0.024, { seg: 7 });
  p.box(PAL.iron, [0, -0.046, 0.36], [0.022, 0.03, 0.026]);
  p.box(PAL.iron, [0, -0.062, 0.36], [0.018, 0.014, 0.09]);
  for (let i = 0; i < 3; i++)
    p.ring(PAL.rope, [0, 0, 0.318 + i * 0.022], 0.037, 0.01, { seg: 8, tseg: 3, jit: 0.12 });
  p.cyl(PAL.iron, [0, 0, 0.82], 0.033, 0.033, 0.024, { seg: 7 });
  p.cyl(PAL.copper_dark, [0, 0, 0.848], 0.03, 0.006, 0.036, { seg: 7 });
  return p;
}

/** A frayed swallow-tailed signal flag, flying along +X from its hoist at x = 0. */
function pennant() {
  const p = new Piece('pennant', 18);
  const slab = (color, poly, y = 0) =>
    p.extrude(color, poly, -0.006, 0.006, { rot: [Math.PI / 2, 0, 0], center: [0, y, 0], jit: 0.14 });
  slab(WORN.cloth, [
    [0, -0.085],
    [0.11, -0.07],
    [0.11, 0.072],
    [0, 0.085],
  ]);
  slab(
    WORN.cloth_dark,
    [
      [0.105, -0.07],
      [0.19, -0.062],
      [0.19, 0.058],
      [0.105, 0.072],
    ],
    0.006,
  );
  slab(WORN.cloth, [
    [0.185, 0.002],
    [0.31, 0.046],
    [0.25, 0.05],
    [0.265, 0.07],
    [0.185, 0.058],
  ]);
  slab(WORN.cloth, [
    [0.185, -0.062],
    [0.232, -0.058],
    [0.222, -0.04],
    [0.285, -0.052],
    [0.185, -0.002],
  ]);
  p.box(PAL.rope, [0.006, 0, 0], [0.016, 0.02, 0.19], { jit: 0.08 });
  return p;
}

export default function make() {
  return [beacon(), beaconGlass(), cork(), note(), crate(), lamp(), mast(), pennant()];
}
