import { CylinderGeometry } from 'three/webgpu';
import { Batch } from './waterfront';

// Separate shoulder and body origins let the tools follow the worker's hands.
export function worker(keeper: boolean) {
  const body = new Batch(),
    arm = new Batch();
  const coat = keeper ? 0xd29437 : 0x42757f;
  const boot = 0x241d22,
    skin = 0xb77652;
  for (const side of [-1, 1]) {
    body.box(0x273142, side * 0.052, 0.112, 0, 0.075, 0.21, 0.09, 0.08 * side);
    body.box(boot, side * 0.061, 0.034, 0.022, 0.082, 0.065, 0.14);
  }
  body.add(new CylinderGeometry(0.104, 0.092, 0.218, 8), coat, 0, 0.275, 0);
  body.add(new CylinderGeometry(0.088, 0.107, 0.06, 8), coat, 0, 0.183, 0);
  body.add(new CylinderGeometry(0.099, 0.099, 0.027, 8), 0x422d25, 0, 0.225, 0);
  body.add(new CylinderGeometry(0.081, 0.104, 0.045, 8), 0xb67430, 0, 0.384, 0);
  body.box(keeper ? 0x772e26 : 0x68402c, 0, 0.263, 0.092, 0.143, keeper ? 0.042 : 0.224, 0.036);
  body.box(coat, -0.119, 0.268, 0.02, 0.068, 0.184, 0.088, -0.18);
  body.box(skin, -0.14, 0.166, 0.032, 0.06, 0.064, 0.065);
  body.add(new CylinderGeometry(0.083, 0.061, 0.138, 7), skin, 0, 0.454, 0.012);
  body.add(new CylinderGeometry(0.078, 0.065, 0.084, 8), 0x452b22, 0, 0.463, -0.017);
  body.add(new CylinderGeometry(0.068, 0.036, 0.073, 8), 0x59352b, 0, 0.415, 0.036);
  for (const side of [-1, 1]) {
    body.box(boot, side * 0.031, 0.47, 0.079, 0.014, 0.014, 0.012);
    body.box(0x452b22, side * 0.035, 0.483, 0.081, 0.035, 0.009, 0.01);
  }
  body.box(skin, 0, 0.457, 0.089, 0.035, 0.035, 0.038);
  body.add(new CylinderGeometry(0.063, 0.091, 0.084, 8), keeper ? coat : 0x992d19, 0, 0.54, 0);
  body.add(
    new CylinderGeometry(keeper ? 0.132 : 0.097, keeper ? 0.135 : 0.099, 0.03, 9),
    keeper ? 0xac6326 : 0xc34221,
    0,
    0.508,
    0,
  );
  arm.box(coat, 0, 0, 0.1, 0.071, 0.084, 0.218);
  arm.box(skin, 0, 0, 0.232, 0.068, 0.072, 0.071);
  if (!keeper) {
    arm.box(0xbf743c, 0, 0, 0.32, 0.03, 0.03, 0.28);
    arm.box(0x35303b, 0, 0, 0.445, 0.082, 0.14, 0.064);
  }
  return { body: body.finish(), arm: arm.finish() };
}
