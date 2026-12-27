import { cos, float, length, max, sin, smoothstep, sqrt, varying, vec2, vec3 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { STORM_CREST } from '../engine/stormCrestMath';
import { WAVE_COMPONENTS } from '../engine/swells';

type Scalar = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;

/** Evaluate derivatives at the original grid vertex (never the already displaced position).
 * Interpolate physical gradient and curvature, then threshold a thin ridge per fragment.
 * Only the constant-shelter wet grid is eligible; no geometry or normal changes. */
export function stormCrestGeometryNode(worldXZ: V2, time: Scalar, scale: Scalar, swell: Scalar): Scalar {
  let gradient: V2 = vec2(0);
  let jxx: Scalar = float(1);
  let jxz: Scalar = float(0);
  let jzz: Scalar = float(1);
  let hy: V3 = vec3(0);
  let hx: V3 = vec3(0);
  let hz: V3 = vec3(0);
  for (const w of WAVE_COMPONENTS) {
    const k = Math.hypot(w.kx, w.kz);
    const dx = w.kx / k;
    const dz = w.kz / k;
    const amp = float(w.amp).mul(scale);
    const phase = worldXZ.x.mul(w.kx).add(worldXZ.y.mul(w.kz)).add(time.mul(w.speed));
    const s = sin(phase);
    const c = cos(phase);
    const outer = vec3(w.kx * w.kx, w.kx * w.kz, w.kz * w.kz);
    gradient = gradient.add(vec2(w.kx, w.kz).mul(amp.mul(c)));
    const jac = amp.mul(w.steepness).mul(s);
    jxx = jxx.add(jac.mul(dx * w.kx));
    jxz = jxz.add(jac.mul(dx * w.kz));
    jzz = jzz.add(jac.mul(dz * w.kz));
    hy = hy.sub(outer.mul(amp.mul(s)));
    const h = amp.mul(w.steepness).mul(c);
    hx = hx.add(outer.mul(h.mul(dx)));
    hz = hz.add(outer.mul(h.mul(dz)));
  }
  const invDet = float(1).div(max(jxx.mul(jzz).sub(jxz.mul(jxz)), 0.5));
  const a = jzz.mul(invDet);
  const b = jxz.negate().mul(invDet);
  const c = jxx.mul(invDet);
  const gx = a.mul(gradient.x).add(b.mul(gradient.y));
  const gz = b.mul(gradient.x).add(c.mul(gradient.y));
  const h = hy.sub(hx.mul(gx)).sub(hz.mul(gz));
  const cxx = h.x
    .mul(a.mul(a))
    .add(h.y.mul(a.mul(b).mul(2)))
    .add(h.z.mul(b.mul(b)))
    .negate();
  const cxz = h.x
    .mul(a.mul(b))
    .add(h.y.mul(a.mul(c).add(b.mul(b))))
    .add(h.z.mul(b.mul(c)))
    .negate();
  const czz = h.x
    .mul(b.mul(b))
    .add(h.y.mul(b.mul(c).mul(2)))
    .add(h.z.mul(c.mul(c)))
    .negate();
  const g = varying(vec2(gx, gz));
  const curv = varying(vec3(cxx, cxz, czz));
  const center = curv.x.add(curv.z).mul(0.5);
  const delta = curv.x.sub(curv.z).mul(0.5);
  const radius = length(vec2(delta, curv.y));
  const lambda = center.add(radius);
  const tangent = center.sub(radius);
  const xx = g.x.mul(g.x);
  const zz = g.y.mul(g.y);
  const slope2 = max(
    xx
      .add(zz)
      .mul(0.5)
      .add(delta.mul(xx.sub(zz)).add(curv.y.mul(g.x).mul(g.y).mul(2)).div(max(radius, 0.001).mul(2))),
    0,
  );
  const safeLambda = max(lambda, 0.01);
  const distance = sqrt(slope2).div(safeLambda);
  const p = STORM_CREST;
  return smoothstep(p.weatherLow, p.weatherHigh, swell)
    .mul(smoothstep(p.curvatureLow, p.curvatureHigh, lambda))
    .mul(float(1).sub(smoothstep(p.ridgeInner, p.ridgeOuter, distance)))
    .mul(float(1).sub(smoothstep(p.tangentLow, p.tangentHigh, tangent.div(safeLambda))))
    .mul(smoothstep(p.anisotropyLow, p.anisotropyHigh, radius));
}
