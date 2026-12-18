import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  BoxGeometry,
  BufferAttribute,
  type BufferGeometry,
  Color,
  CylinderGeometry,
  TorusGeometry,
} from 'three/webgpu';
import { BOATHOUSE, SIGNAL_SHED, WHEEL } from '../engine/landings';

// Local metres about each headland. Bake the paint into the vertices so a
// whole street can share one material and keep its windows independently lit.
const timber = 0x633c2b;
const trim = 0xbd8750;
const copper = 0x377676;
const tar = 0x302833;
const rust = 0xa44728;
const brass = 0xc38c39;

export class Batch {
  private pieces: BufferGeometry[] = [];

  add(g: BufferGeometry, paint: number, x: number, y: number, z: number) {
    const color = new Color(paint);
    const tint = new Float32Array(g.getAttribute('position').count * 3);
    for (let i = 0; i < tint.length; i += 3) color.toArray(tint, i);
    g.setAttribute('aPaint', new BufferAttribute(tint, 3));
    this.pieces.push(g.translate(x, y, z));
  }

  box(paint: number, x: number, y: number, z: number, w: number, h: number, d: number, tilt = 0) {
    this.add(new BoxGeometry(w, h, d).rotateZ(tilt), paint, x, y, z);
  }

  finish() {
    const merged = mergeGeometries(this.pieces);
    for (const g of this.pieces) g.dispose();
    if (!merged) throw new Error('Mismatched waterfront geometry');
    return merged;
  }
}

export const BEACON = [-0.5, 5.55, -0.5] as const;
export { WHEEL };
export const CHIMNEYS = [
  [-1.92, 3.54, 0.74],
  [0.69, 3.31, 0.06],
] as const;

export function buildWaterfront(west: boolean) {
  const town = new Batch();
  const lamps = new Batch();
  const landing = new Batch();

  function house(
    x: number,
    y: number,
    z: number,
    w: number,
    h: number,
    d: number,
    paint: number,
    lights = lamps,
  ) {
    const ridge = y + h;
    const front = z + d / 2;
    town.box(paint, x, y + h / 2, z, w, h, d);
    town.box(timber, x, y - 0.08, z, w + 0.15, 0.2, d + 0.14);
    // A square rotated into the gable fills the space between the pitched boards.
    town.box(paint, x, ridge - 0.12, z, w * 0.69, w * 0.69, d * 0.98, Math.PI / 4);
    for (const side of [-1, 1]) {
      const roofX = x + side * w * 0.275;
      const tilt = (-side * Math.PI) / 4;
      town.box(west ? copper : rust, roofX, ridge + w * 0.21, z, w * 0.81, 0.1, d + 0.28, tilt);
      town.box(trim, roofX, ridge + w * 0.21, front + 0.15, w * 0.81, 0.07, 0.06, tilt);
      const post = x + side * w * 0.46;
      town.box(timber, post, ridge - h / 2, front, 0.08, h, 0.1);
      town.box(tar, post, y / 2, front, 0.1, y, 0.1);
      lights.box(brass, x + side * w * 0.24, y + h * 0.55, front + 0.015, w * 0.24, h * 0.38, 0.04);
      town.box(timber, x + side * w * 0.24, y + h * 0.55, front + 0.045, 0.033, h * 0.42, 0.03);
      lights.box(brass, x + side * w * 0.5, y + h * 0.55, z, 0.04, h * 0.37, d * 0.44);
    }
    town.box(tar, x, y + h * 0.33, front + 0.02, w * 0.17, h * 0.66, 0.05);
    town.box(trim, x, ridge - 0.09, front + 0.03, w, 0.06, 0.09);
    lights.box(brass, x, ridge + w * 0.13, front, w * 0.14, 0.14, 0.05);
  }

  if (west) {
    house(-2.28, 1.53, 1.14, 1.38, 1.14, 1.2, 0x93513c);
    house(-1.34, 2.21, -1.33, 1.16, 0.98, 1.1, 0x8f7255);
    house(0.98, 2.2, -0.6, 1.08, 0.88, 1.16, 0x883c2d);
    house(0.14, 2.19, 1.02, 1.04, 0.83, 0.88, 0x846149);
    house(...SIGNAL_SHED, 0x496065, landing);

    // A stepped walk links the signal landing to the upper gallery.
    for (let i = 0; i < 13; i++) {
      const x = 2.21 - i * 0.147;
      const y = 0.36 + i * 0.154;
      const z = 2.68 + Math.sin((i / 12) * Math.PI) * 0.48;
      town.box(trim, x, y, z, 0.19, 0.15, 0.54);
      if (i % 3 === 0) {
        town.box(timber, x, y / 2 + 0.2, z + 0.23, 0.068, y + 0.4, 0.068);
        landing.box(brass, x, y + 0.43, z + 0.23, 0.1, 0.11, 0.1);
      }
    }
    const [x, y, z] = BEACON;
    town.add(new CylinderGeometry(0.56, 0.85, 1.17, 8), 0xc9ad83, x, 2.72, z);
    for (const side of [-1, 1]) {
      for (const end of [-1, 1]) {
        town.box(timber, x + side * 0.51, 4.16, z + end * 0.46, 0.14, 2.03, 0.15, side * 0.13);
      }
      town.box(trim, x + side * 0.56, 4.86, z, 0.1, 0.85, 1.25, -side * 0.62);
    }
    town.add(new CylinderGeometry(0.21, 0.44, 0.65, 12), brass, x, 4.24, z);
    town.add(new CylinderGeometry(0.44, 0.55, 0.13, 12), brass, x, 3.86, z);
    town.add(new CylinderGeometry(0.1, 0.13, 0.32, 8), tar, x, 3.7, z);
    town.add(new CylinderGeometry(0.57, 0.94, 0.3, 8), copper, x, 5.13, z);
    lamps.add(new CylinderGeometry(0.38, 0.38, 0.56, 10), brass, x, y, z);
    town.add(new CylinderGeometry(0.05, 0.61, 0.5, 8), copper, x, 6.06, z);
    town.box(brass, x, 6.35, z, 0.06, 0.42, 0.06);
  } else {
    house(-0.87, 1.11, 1.08, 1.25, 0.95, 1.26, 0x8c432e);
    house(0.34, 1.11, 0.46, 1.62, 1.29, 1.73, 0x773526);
    house(2.15, 1.12, 0.96, 1.32, 0.95, 1.46, 0x536971);
    house(...BOATHOUSE, 0x416162, landing);
    town.box(timber, 0.66, 1.05, 2.12, 4.6, 0.18, 0.67);
    const axleStart = 2;
    town.box(tar, WHEEL[0], WHEEL[1], (axleStart + WHEEL[2]) / 2, 0.24, 0.24, WHEEL[2] - axleStart);
    // Exposed hull frames on the yard's slip.
    for (let rib = 0; rib < 5; rib++) {
      const z = 1.94 + rib * 0.2;
      for (const side of [-1, 1]) {
        town.box(trim, 2.16 + side * 0.25, 1.38, z, 0.07, 0.82, 0.065, -side * 0.68);
      }
    }
    for (let i = 0; i < 9; i++) town.box(tar, i * 0.55 - 1.48, 0.5, 2.32, 0.11, 1.23, 0.12);
    // Dock crane, trussed boom, hanging block and tackle.
    town.box(timber, -1.71, 1.67, 1.79, 0.19, 3.1, 0.19);
    town.box(trim, -2.31, 3.33, 1.79, 2.1, 0.14, 0.16, -0.37);
    town.box(tar, -2.23, 2.86, 1.8, 0.085, 1.67, 0.085, 0.69);
    town.box(tar, -3.18, 2.89, 1.79, 0.034, 1.52, 0.034);
    town.box(brass, -3.18, 2.12, 1.79, 0.18, 0.24, 0.17);
  }
  const [cx, cy, cz] = CHIMNEYS[west ? 0 : 1];
  town.box(tar, cx, cy - 0.46, cz, 0.19, 0.92, 0.21);
  town.box(rust, cx, cy, cz, 0.26, 0.11, 0.28);
  return { buildings: town.finish(), windows: lamps.finish(), landing: landing.finish() };
}

export function buildWaterwheel() {
  const wheel = new Batch();
  for (const z of [-0.14, 0.14]) {
    wheel.add(new TorusGeometry(0.94, 0.076, 5, 20), timber, 0, 0, z);
  }
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6;
    wheel.box(trim, Math.cos(a) * 0.94, Math.sin(a) * 0.94, 0, 0.17, 0.08, 0.45, a);
    if (i < 6) wheel.box(timber, 0, 0, 0, 1.88, 0.085, 0.09, a);
  }
  wheel.add(new CylinderGeometry(0.17, 0.17, 0.55, 8).rotateX(Math.PI / 2), brass, 0, 0, 0);
  return wheel.finish();
}
