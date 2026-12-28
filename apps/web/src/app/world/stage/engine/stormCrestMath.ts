import { WAVE_COMPONENTS } from './swells';

/** Visual breaking-crest eligibility, not a hydrodynamic breaking simulation. */
export const STORM_CREST = {
  weatherLow: 0.55,
  weatherHigh: 0.95,
  curvatureLow: 0.075,
  curvatureHigh: 0.155,
  ridgeInner: 0.12,
  ridgeOuter: 0.45,
  tangentLow: 0.45,
  tangentHigh: 0.9,
  anisotropyLow: 0.018,
  anisotropyHigh: 0.05,
  breakupLow: 0.36,
  breakupHigh: 0.66,
  fineBreakupLow: 0.42,
  fineBreakupHigh: 0.58,
  maxStrength: 0.8,
  offshoreLow: 9.3,
  offshoreHigh: 10.4,
  vertexFullLow: 0.999,
  vertexFullHigh: 1,
} as const;

export type CrestGeometry = readonly [gx: number, gz: number, cxx: number, cxz: number, czz: number];

/** Constant-shelter local parametric Gerstner derivatives in physical XZ, not the shading normal.
 * X(p) = p - sum(A q cos(phi) direction); J = I + sum(A q sin(phi) direction⊗k).
 * Chain rule H_y(p)=Jᵀ H_y(X) J + grad_y(X)·H_X(p). Curvature is -H_y(X).
 * The rendered crest mask only admits the constant-shelter grid, excluding stretched rim/breaker.
 */
export function sampleCrestGeometry(px: number, pz: number, t: number, scale: number) {
  let x = px;
  let z = pz;
  let y = 0;
  let gx = 0;
  let gz = 0;
  let jxx = 1;
  let jxz = 0;
  let jzz = 1;
  const hy = [0, 0, 0];
  const hx = [0, 0, 0];
  const hz = [0, 0, 0];
  for (const w of WAVE_COMPONENTS) {
    const k = Math.hypot(w.kx, w.kz);
    const dx = w.kx / k;
    const dz = w.kz / k;
    const amp = w.amp * scale;
    const phase = px * w.kx + pz * w.kz + t * w.speed;
    const s = Math.sin(phase);
    const c = Math.cos(phase);
    x -= amp * w.steepness * c * dx;
    z -= amp * w.steepness * c * dz;
    y += amp * s;
    gx += amp * c * w.kx;
    gz += amp * c * w.kz;
    const j = amp * w.steepness * s;
    jxx += j * dx * w.kx;
    jxz += j * dx * w.kz;
    jzz += j * dz * w.kz;
    const outer = [w.kx * w.kx, w.kx * w.kz, w.kz * w.kz];
    for (let i = 0; i < 3; i++) {
      hy[i] -= amp * s * outer[i];
      hx[i] += amp * w.steepness * c * dx * outer[i];
      hz[i] += amp * w.steepness * c * dz * outer[i];
    }
  }
  const determinant = jxx * jzz - jxz * jxz;
  const invDet = 1 / Math.max(determinant, 0.5);
  const a = jzz * invDet;
  const b = -jxz * invDet;
  const c = jxx * invDet;
  const worldGx = a * gx + b * gz;
  const worldGz = b * gx + c * gz;
  const [hxx, hxz, hzz] = hy.map((value, i) => value - worldGx * hx[i] - worldGz * hz[i]);
  const geometry: CrestGeometry = [
    worldGx,
    worldGz,
    -(hxx * a * a + 2 * hxz * a * b + hzz * b * b),
    -(hxx * a * b + hxz * (a * c + b * b) + hzz * b * c),
    -(hxx * b * b + 2 * hxz * b * c + hzz * c * c),
  ];
  return { x, y, z, geometry, determinant };
}

const smooth = (lo: number, hi: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - lo) / (hi - lo)));
  return t * t * (3 - 2 * t);
};

/** Same saturated LUT/vertex support contract as the renderer. */
export function crestOffshoreAdmission(sdf: number, fullVertexShare: number) {
  const c = STORM_CREST;
  return (
    smooth(c.offshoreLow, c.offshoreHigh, sdf) * smooth(c.vertexFullLow, c.vertexFullHigh, fullVertexShare)
  );
}

/** Sign-invariant principal curvature axis; |slope|/curvature approximates distance from ridge. */
export function crestRidgeMetrics([gx, gz, cxx, cxz, czz]: CrestGeometry) {
  const center = (cxx + czz) * 0.5;
  const delta = (cxx - czz) * 0.5;
  const radius = Math.hypot(delta, cxz);
  const curvature = center + radius;
  const tangent = center - radius;
  const slope2 = Math.max(
    0,
    (gx * gx + gz * gz) * 0.5 +
      (delta * (gx * gx - gz * gz) + 2 * cxz * gx * gz) / (2 * Math.max(radius, 0.001)),
  );
  return { curvature, tangent, radius, distance: Math.sqrt(slope2) / Math.max(curvature, 0.01) };
}

/** Unit-strength geometric mask, before stable breakup, physical-domain admission and visibility fade. */
export function crestGeometryMask(geometry: CrestGeometry, swell: number) {
  const c = STORM_CREST;
  const m = crestRidgeMetrics(geometry);
  return (
    smooth(c.weatherLow, c.weatherHigh, swell) *
    smooth(c.curvatureLow, c.curvatureHigh, m.curvature) *
    (1 - smooth(c.ridgeInner, c.ridgeOuter, m.distance)) *
    (1 - smooth(c.tangentLow, c.tangentHigh, m.tangent / Math.max(m.curvature, 0.01))) *
    smooth(c.anisotropyLow, c.anisotropyHigh, m.radius)
  );
}
