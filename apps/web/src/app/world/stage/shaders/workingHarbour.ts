import { BoxGeometry, CylinderGeometry, TorusGeometry } from 'three/webgpu';
import { Batch } from './waterfront';

const oak = 0x78402a;
const pitch = 0x231f22;
const hemp = 0xd3a45d;
const pine = 0xcc8552;
const bronze = 0xb26c28;
const enamel = 0xf1dcad;
const vermilion = 0xd44421;
const slate = 0x345059;

// One painted mesh per moving parent. Leave the existing wheel, lamp,
// pennant and interactive windows free to move or change brightness.
export function deckGear() {
  const b = new Batch();
  // Weathered deck strips above the sloping foredeck and beside the cabin.
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      b.box([oak, pine, 0x946741][i], -0.18, 0.221, side * (0.25 + i * 0.042), 0.69, 0.013, 0.039, 0.02);
    }
    b.box(pine, -0.29, 0.235, side * 0.293, 0.17, 0.012, 0.076, 0.02);
    for (const x of [-0.35, -0.23]) b.box(pitch, x, 0.243, side * 0.292, 0.009, 0.005, 0.01);
    // Hand-spliced lashings, alternating light and tarred strands.
    for (const [x, y, z] of [
      [-0.45, 0.33, 0.42],
      [0.08, 0.35, 0.44],
      [0.5, 0.41, 0.32],
    ]) {
      for (const strand of [-1, 1])
        b.box(hemp, x + strand * 0.016, y + 0.01, side * z, 0.012, 0.068, 0.081, strand * 0.22);
    }
    // Cream rubbing strip with old paint worn away between the fenders.
    for (const [x, y, z, w, angle] of [
      [-0.62, 0.31, 0.36, 0.37, -0.29],
      [-0.31, 0.32, 0.426, 0.18, -0.04],
      [-0.1, 0.329, 0.433, 0.21, -0.04],
      [0.28, 0.37, 0.38, 0.38, 0.3],
      [0.67, 0.437, 0.224, 0.31, 0.536],
    ]) {
      b.add(
        new BoxGeometry(w, 0.018, 0.023).rotateZ(x > 0 ? 0.15 : 0.035).rotateY(side * angle),
        enamel,
        x,
        y,
        side * z,
      );
    }
    // Rescue ring on the wheelhouse, with four white canvas bindings.
    const z = side * 0.287;
    b.add(new TorusGeometry(0.078, 0.019, 6, 16), vermilion, -0.32, 0.395, z);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      b.box(enamel, -0.32 + 0.078 * Math.cos(a), 0.395 + 0.078 * Math.sin(a), z, 0.041, 0.027, 0.041, a);
    }
    b.box(hemp, -0.32, 0.545, z, 0.011, 0.135, 0.012);
    b.box(bronze, -0.56, 0.292, 0.14 + side * 0.082, 0.146, 0.15, 0.019);
    b.add(
      new CylinderGeometry(0.078, 0.078, 0.018, 12).rotateX(Math.PI / 2),
      pitch,
      -0.56,
      0.334,
      0.14 + side * 0.067,
    );
  }
  for (let i = 0; i < 8; i++)
    b.add(new TorusGeometry(0.053, 0.009, 5, 12), i === 3 ? oak : hemp, -0.56, 0.334, 0.087 + i * 0.015);
  b.add(new CylinderGeometry(0.021, 0.021, 0.235, 8).rotateX(Math.PI / 2), bronze, -0.56, 0.334, 0.14);
  // Coiled line tied over the hatch. A loose tail drapes towards the bow.
  for (const r of [0.041, 0.06, 0.079, 0.098])
    b.add(new TorusGeometry(r, 0.01, 5, 18).rotateX(Math.PI / 2), hemp, 0.38, 0.367, 0);
  b.box(oak, 0.38, 0.378, 0.067, 0.023, 0.014, 0.083);
  b.add(new BoxGeometry(0.14, 0.014, 0.017).rotateZ(-0.62).rotateY(0.22), hemp, 0.55, 0.32, -0.016);
  // Aft stay, brass ferrules and aerial.
  b.box(pitch, -0.463, 0.876, 0, 0.009, 1.198, 0.01, -0.496);
  for (const y of [0.75, 1.14, 1.4]) b.add(new CylinderGeometry(0.035, 0.035, 0.031, 8), bronze, -0.18, y, 0);
  b.box(slate, -0.405, 0.862, 0.192, 0.012, 0.38, 0.012, 0.14);
  return b.finish();
}

export function bellwatchHeights() {
  const b = new Batch();
  const lights = new Batch();
  // Three salt-stained homes climb a retaining wall above the first row.
  for (const [x, y, z, paint] of [
    [-2.65, 3.02, -1.08, 0x91462b],
    [-2.02, 3.86, -2.32, 0xb68256],
    [-0.67, 3.38, -2.53, 0x633936],
  ]) {
    b.box(slate, x, y / 2, z, 1.37, y, 1.38);
    b.box(oak, x, y, z, 1.49, 0.16, 1.51);
    b.box(paint, x, y + 0.53, z, 1.12, 1.04, 1.09);
    b.box(paint, x, y + 0.96, z, 0.78, 0.78, 1.075, Math.PI / 4);
    b.box(pitch, x - 0.32, y + 1.44, z - 0.25, 0.18, 0.87, 0.22);
    b.box(vermilion, x - 0.32, y + 1.88, z - 0.25, 0.23, 0.1, 0.27);
    for (const s of [-1, 1]) {
      b.box(0x285962, x + s * 0.32, y + 1.215, z, 0.96, 0.12, 1.43, (-s * Math.PI) / 4);
      b.box(pine, x + s * 0.32, y + 1.215, z + 0.72, 0.96, 0.08, 0.06, (-s * Math.PI) / 4);
      lights.box(hemp, x + s * 0.26, y + 0.59, z + 0.55, 0.23, 0.36, 0.04);
      b.box(oak, x + s * 0.26, y + 0.59, z + 0.58, 0.028, 0.38, 0.03);
      lights.box(hemp, x + s * 0.565, y + 0.59, z, 0.04, 0.36, 0.34);
    }
  }
  // Two flights with a shared landing and lantern posts on the outer edge.
  for (let run = 0; run < 2; run++) {
    const sign = run === 0 ? -1 : 1;
    const z = 2.54 - run * 0.57;
    for (let i = 0; i <= 12; i++) {
      const x = 0.42 + sign * (i - 12 * run) * 0.21;
      const y = 2.2 + (i + run * 12) * 0.049;
      b.box(i % 4 === 0 ? pine : oak, x, y, z, 0.227, 0.11, 0.59);
      if (i % 4 === 0) {
        b.box(pitch, x, y / 2 + 0.18, z + 0.235, 0.065, y + 0.36, 0.065);
        lights.box(hemp, x, y + 0.395, z + 0.235, 0.09, 0.13, 0.09);
      }
    }
    b.box(pine, -0.84, 2.82 + run * 0.588, z + 0.235, 2.65, 0.052, 0.063, sign * 0.229);
  }
  // Turn the top step back towards the bell keeper’s gallery.
  b.box(oak, 0.42, 3.37, 1.03, 0.53, 0.12, 1.64);
  b.box(oak, -0.32, 3.37, 0.19, 1.93, 0.12, 0.59);
  for (const x of [-1.06, 0.49]) b.box(pitch, x, 2.77, 0.24, 0.11, 1.18, 0.12);
  // Bell crown, raised casting bands and a rope down to the gallery.
  for (const [r, y] of [
    [0.31, 4.13],
    [0.416, 3.94],
    [0.552, 3.82],
  ])
    b.add(new TorusGeometry(r, 0.028, 5, 16).rotateX(Math.PI / 2), bronze, -0.5, y, -0.5);
  b.box(oak, -0.5, 4.65, -0.5, 1.11, 0.18, 0.21);
  b.box(hemp, -0.03, 3.47, -0.16, 0.035, 2.34, 0.035);
  return { wood: b.finish(), lights: lights.finish() };
}

export function millhavenSlip() {
  const b = new Batch();
  // Skids and sleepers slope seaward underneath a partly planked cutter.
  for (let i = 0; i < 11; i++) {
    const z = 2.14 + i * 0.209;
    const y = 1.14 - i * 0.078;
    b.box(i % 3 ? oak : pine, 2.53, y, z, 1.58, 0.115, 0.15);
    if (i % 3 === 0) for (const side of [-1, 1]) b.box(pitch, 2.53 + side * 0.56, y / 2, z, 0.12, y, 0.13);
  }
  for (const x of [2.14, 2.92])
    b.add(new BoxGeometry(0.11, 0.12, 2.39).rotateX(0.357), pitch, x, 0.844, 3.18);
  // Timber cradle picks up the keel above the sloping rails.
  for (const z of [2.52, 3.44]) {
    const base = 1.24 - (z - 2.14) * 0.373;
    b.box(oak, 2.54, 1.14, z, 1.08, 0.12, 0.15);
    for (const side of [-1, 1])
      b.box(pitch, 2.54 + side * 0.39, (base + 1.18) / 2, z, 0.14, 1.2 - base, 0.14);
  }
  b.box(oak, 2.54, 1.23, 2.71, 0.16, 0.22, 1.95);
  for (let i = 0; i < 8; i++) {
    const z = 1.91 + i * 0.227;
    const width = 0.55 - 0.27 * ((i - 3) / 4) ** 2;
    for (const side of [-1, 1]) {
      b.box(
        pine,
        2.54 + (side * width) / 2,
        1.57,
        z,
        0.082,
        Math.hypot(width, 0.76),
        0.082,
        -side * Math.atan(width / 0.76),
      );
      b.box(hemp, 2.54 + side * width, 2.008, z, 0.085, 0.22, 0.078);
      for (let row = 0; row < (side === 1 ? 4 : 2); row++) {
        const t = 0.23 + row * 0.2;
        b.box(
          row % 2 ? oak : pine,
          2.54 + side * (width * t + 0.043),
          1.19 + t * 0.76,
          z,
          0.081,
          0.143,
          0.245,
        );
      }
    }
  }
  b.box(oak, 2.54, 1.68, 3.62, 0.145, 1.21, 0.14);
  // A temporary staging board brings the shipwright up to the stem.
  b.box(pine, 2.54, 1.08, 4.04, 1.18, 0.1, 0.57);
  for (const x of [2.14, 2.92]) b.box(pitch, x, 0.72, 4.06, 0.092, 0.74, 0.092);
  // Pulley cheeks, crane counterweight, a suspended sling and cargo.
  for (const z of [1.68, 1.92])
    b.add(new CylinderGeometry(0.18, 0.18, 0.06, 10).rotateX(Math.PI / 2), bronze, -3.18, 3.66, z);
  b.box(slate, -1.44, 2.93, 1.79, 0.55, 0.46, 0.46);
  for (const s of [-1, 1]) b.box(hemp, -3.18 + s * 0.18, 1.85, 1.79, 0.035, 0.62, 0.04, s * 0.67);
  b.box(oak, -3.18, 1.51, 1.79, 0.93, 0.28, 0.48);
  for (const x of [-3.51, -2.85]) b.box(hemp, x, 1.51, 1.79, 0.052, 0.31, 0.51);
  return b.finish();
}
