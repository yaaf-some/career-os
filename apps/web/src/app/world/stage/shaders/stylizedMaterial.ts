import {
  abs,
  attribute,
  cameraPosition,
  clamp,
  dot,
  float,
  mix,
  normalize,
  normalLocal,
  normalWorld,
  positionLocal,
  positionWorld,
  pow,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
} from 'three/tsl';
import {
  CanvasTexture,
  Color,
  DataTexture,
  FrontSide,
  LinearFilter,
  LinearMipmapLinearFilter,
  MeshStandardNodeMaterial,
  type Node,
  RepeatWrapping,
  RGBAFormat,
  type Side,
  type Texture,
  UnsignedByteType,
} from 'three/webgpu';

/**
 * Unified Painterly TSL Material System (`ADR-050` Round 17 / PR A):
 * - Procedural `256×256` seamless brushstroke/canvas-tooth texture generated once at boot (0 KB network)
 * - Warm-key / cool-shadow value split driven by live `uSunDir`
 * - Crisp Fresnel sky-horizon rim highlight + optional baked `aAo` crevice darkening
 */

/** Generates a seamless `256×256` painterly brushstroke + canvas-tooth `Texture` at boot. */
export function createBrushstrokeTexture(cozy = false): Texture {
  const size = 256;
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, size, size);

      // Deterministic PRNG for repeatable painterly dabs & canvas tooth
      let seed = 0x5f3759df;
      const nextRand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };

      if (cozy) {
        // Cozy look-test: broad painted wear shapes only, zero fine grain dots.
        for (let i = 0; i < 42; i++) {
          const cx = nextRand() * size;
          const cy = nextRand() * size;
          const len = 56 + nextRand() * 72;
          const wid = 24 + nextRand() * 34;
          const angle = -0.22 + (nextRand() - 0.5) * 0.44;
          const val = Math.round(108 + nextRand() * 44);
          const alpha = 0.14 + nextRand() * 0.12;
          ctx.fillStyle = `rgba(${val},${val},${val},${alpha.toFixed(3)})`;
          for (const ox of [-size, 0, size]) {
            for (const oy of [-size, 0, size]) {
              ctx.save();
              ctx.translate(cx + ox, cy + oy);
              ctx.rotate(angle);
              ctx.fillRect(-len * 0.5, -wid * 0.5, len, wid);
              ctx.restore();
            }
          }
        }
      } else {
        // Broad tilted painterly lasso-style strokes wrapped seamlessly across 3x3 periodic offsets
        for (let i = 0; i < 220; i++) {
          const cx = nextRand() * size;
          const cy = nextRand() * size;
          const len = 18 + nextRand() * 34;
          const wid = 3.5 + nextRand() * 7.5;
          const angle = -0.35 + (nextRand() - 0.5) * 0.55;
          const val = Math.round(92 + nextRand() * 72);
          const alpha = 0.14 + nextRand() * 0.18;
          ctx.fillStyle = `rgba(${val},${val},${val},${alpha.toFixed(3)})`;
          for (const ox of [-size, 0, size]) {
            for (const oy of [-size, 0, size]) {
              ctx.save();
              ctx.translate(cx + ox, cy + oy);
              ctx.rotate(angle);
              ctx.fillRect(-len * 0.5, -wid * 0.5, len, wid);
              ctx.restore();
            }
          }
        }

        // Fine cross-grain canvas tooth
        for (let i = 0; i < 900; i++) {
          const x = nextRand() * size;
          const y = nextRand() * size;
          const v = nextRand() > 0.5 ? 168 : 88;
          ctx.fillStyle = `rgba(${v},${v},${v},0.08)`;
          ctx.fillRect(x, y, 2, 2);
        }
      }

      const tex = new CanvasTexture(canvas);
      tex.wrapS = RepeatWrapping;
      tex.wrapT = RepeatWrapping;
      tex.minFilter = LinearMipmapLinearFilter;
      tex.magFilter = LinearFilter;
      tex.needsUpdate = true;
      return tex;
    }
  }

  // Fallback for headless/non-canvas environments
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const v = Math.round(128 + 24 * Math.sin(x * 0.18 + y * 0.09) * Math.cos(y * 0.21));
      data[idx] = v;
      data[idx + 1] = v;
      data[idx + 2] = v;
      data[idx + 3] = 255;
    }
  }
  const tex = new DataTexture(data, size, size, RGBAFormat, UnsignedByteType);
  tex.wrapS = RepeatWrapping;
  tex.wrapT = RepeatWrapping;
  tex.minFilter = LinearFilter;
  tex.magFilter = LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

import { isCozyStyle } from '../engine/styleMode';
import { marshMask } from './marshZone';
import { getWearTexture } from './wearTexture';
import { weatheredBoards } from './wornSurfaces';

export type StylizedMaterialOptions = {
  baseColor: number | Color | Node<'vec3'>;
  roughness?: number;
  roughnessNode?: Node<'float'>;
  metalness?: number;
  brushTex: Texture;
  brushScale?: number;
  brushStrength?: number;
  uSunDir: ReturnType<typeof uniform<'vec3'>>;
  uSkyHor: ReturnType<typeof uniform<'color'>>;
  uDay: ReturnType<typeof uniform<'float'>>;
  rimStrength?: number;
  useVertexAo?: boolean;
  side?: Side;
  /** Set false to keep a surface clean (glass, lamps). Default: worn when the wear texture is loaded. */
  worn?: boolean;
  /** Timber and sheet: draw boards, gaps and butt joints (see `wornSurfaces.ts`). */
  boards?: boolean;
  /** With `boards`: 1 where the surface is stone, which keeps the plain worn surface instead. */
  stone?: Node<'float'>;
  /** False for things that travel (the boats): they don't grow moss on entering Bell Marsh. */
  marshMoss?: boolean;
  /** Override for `?style=cozy` look-test mode. */
  cozy?: boolean;
};

/**
 * Creates a painterly `MeshStandardNodeMaterial` with world-space brushstroke breakup,
 * warm-key / cool-shadow value splitting, Fresnel rim tint, and optional baked `aAo` crevices.
 */
export function createStylizedMaterial(opts: StylizedMaterialOptions): MeshStandardNodeMaterial {
  const cozy = opts.cozy ?? isCozyStyle();
  const mat = new MeshStandardNodeMaterial({
    roughness: cozy ? Math.max(0.84, opts.roughness ?? 0.9) : (opts.roughness ?? 0.9),
    metalness: cozy ? 0.0 : (opts.metalness ?? 0.04),
    side: opts.side ?? FrontSide,
  });

  if (opts.roughnessNode && !cozy) {
    mat.roughnessNode = opts.roughnessNode;
  }

  const baseNode =
    typeof opts.baseColor === 'number' || opts.baseColor instanceof Color
      ? uniform(opts.baseColor instanceof Color ? opts.baseColor.clone() : new Color(opts.baseColor))
      : opts.baseColor;

  if (cozy) {
    // Cozy Dredge-style pass: big painted wear shapes (no fine grain, no play-dough flatness),
    // crisp 3-tone warm-key / cool-shadow steps, rich weathered saturation, clean silhouette rim.
    const cozyScale = uniform((opts.brushScale ?? 0.38) * 0.52);
    const cozyBrushUV = positionWorld.xz
      .add(vec2(positionWorld.y.mul(0.62), positionWorld.y.mul(-0.48)))
      .mul(cozyScale);
    const blotchA = texture(opts.brushTex, cozyBrushUV).x.sub(0.5);
    const blotchB = texture(opts.brushTex, cozyBrushUV.mul(0.41).add(vec2(3.7, 1.9))).x.sub(0.5);
    const paintedShift = float(1).add(blotchA.mul(0.24)).add(blotchB.mul(0.2));

    // Moderate saturation lift keeps painted areas lively without turning plastic/pastel
    const baseVec = baseNode as Node<'vec3'>;
    const lum0 = dot(baseVec, vec3(0.299, 0.587, 0.114));
    const vivid = clamp(mix(vec3(lum0, lum0, lum0), baseVec, float(1.22)), vec3(0), vec3(1.25));

    // 3 clear tonal steps per surface (cool shadow / clean mid / warm lit key)
    const nW = normalize(normalWorld);
    const ndotl = dot(nW, normalize(opts.uSunDir));
    const midBand = smoothstep(float(-0.16), float(0.05), ndotl);
    const litBand = smoothstep(float(0.3), float(0.46), ndotl);
    const shadowTone = mix(vec3(0.28, 0.38, 0.58), vec3(0.56, 0.68, 0.88), opts.uDay);
    const keyTone = mix(vec3(0.76, 0.86, 1.04), vec3(1.18, 1.1, 0.94), opts.uDay);
    const celTint = mix(shadowTone, mix(vec3(1.0, 1.0, 1.0), keyTone, litBand), midBand);

    let shaded = vivid.mul(paintedShift).mul(celTint);

    // Big-shape tide / grounded base wear band + subtle broad weathered darkening
    if (opts.worn !== false) {
      const tideEdge = positionWorld.y.add(blotchA.mul(0.35)).add(blotchB.mul(0.25));
      const wetBase = float(1).sub(smoothstep(float(0.05), float(0.62), tideEdge));
      shaded = mix(shaded, shaded.mul(vec3(0.46, 0.54, 0.62)), wetBase.mul(0.68));
    }

    if (opts.useVertexAo) {
      const ao = clamp(attribute('aAo', 'float'), float(0.28), float(1.0));
      const coolCrevice = shaded.mul(vec3(0.32, 0.42, 0.58));
      shaded = mix(coolCrevice, shaded, ao);
    }

    // Restrained sky-colored Fresnel rim keeps silhouettes sharp against moody cliffs & night water
    const viewDir = normalize(cameraPosition.sub(positionWorld));
    const fresnel = pow(float(1).sub(clamp(abs(dot(nW, viewDir)), float(0), float(1))), float(3.1));
    const rimAmt = opts.rimStrength ?? 0.22;
    const rimTint = opts.uSkyHor.mul(fresnel.mul(rimAmt).mul(mix(float(0.42), float(0.32), opts.uDay)));
    mat.colorNode = clamp(shaded.add(rimTint), vec3(0), vec3(1.9));
    return mat;
  }

  // World-space triplanar-like brushstroke sampling to break up flat surfaces
  const uBrushScale = uniform(opts.brushScale ?? 0.38);
  const uBrushStrength = uniform(opts.brushStrength ?? 0.16);
  const brushUV = positionWorld.xz
    .add(vec2(positionWorld.y.mul(0.72), positionWorld.y.mul(-0.54)))
    .mul(uBrushScale);
  const brushSample = texture(opts.brushTex, brushUV).x;
  const brushDelta = brushSample.sub(0.5).mul(uBrushStrength);

  // Warm-key / cool-shadow value split driven by sun/moon vector
  const nW = normalize(normalWorld);
  const ndotl = dot(nW, normalize(opts.uSunDir));
  const keyWarm = smoothstep(float(-0.15), float(0.65), ndotl);
  const shadowCool = smoothstep(float(0.18), float(-0.75), ndotl);
  const splitTint = mix(vec3(1.0, 1.0, 1.0), vec3(1.04, 1.0, 0.94), keyWarm.mul(0.72)).mul(
    mix(vec3(1.0, 1.0, 1.0), vec3(0.62, 0.74, 0.88), shadowCool.mul(0.78)),
  );

  let shaded = baseNode.mul(float(1).add(brushDelta)).mul(splitTint);

  // One shared CC0 wear atlas, two fetches per pixel. Project vertical faces along the dominant
  // axis so diagonal walls never collapse onto one texel, and stretch rain streaks downward.
  const wearTex = opts.worn === false ? null : getWearTexture();
  if (wearTex) {
    const nL = normalize(normalLocal);
    const top = smoothstep(float(0.35), float(0.75), abs(nL.y));
    const side = mix(
      positionLocal.x,
      positionLocal.z,
      smoothstep(float(-0.04), float(0.04), abs(nL.x).sub(abs(nL.z))),
    );
    const sideUV = vec2(side.mul(0.56), positionLocal.y.mul(0.24));
    const w = mix(texture(wearTex, sideUV), texture(wearTex, positionLocal.xz.mul(0.36)), top);
    const lum = dot(shaded, vec3(0.299, 0.587, 0.114));
    const grime = smoothstep(float(0.26), float(0.82), w.a);
    const grain = w.g.sub(0.5);
    // Darker, colder, desaturated base grade with vertical rain grime and weathered grain
    shaded = mix(shaded, vec3(lum, lum, lum), float(0.32))
      .mul(vec3(0.84, 0.89, 0.92))
      .mul(float(1).add(grain.mul(0.58)).sub(grime.mul(0.48)));

    // Peeling paint chips expose dark aged timber/iron with a pale chalky edge lip;
    // weight by value so dark rigging, hull bellies and pine needles never sprout white flecks.
    const edge = w.a.add(grain.mul(0.3));
    const chips = smoothstep(float(0.72), float(0.8), edge);
    const lip = smoothstep(float(0.62), float(0.72), edge).sub(chips);
    const painted = smoothstep(float(0.1), float(0.48), lum);
    const rust = smoothstep(float(0.6), float(0.9), w.r).mul(grime.mul(0.45).add(0.18));
    const exposed = vec3(0.28, 0.145, 0.07).mul(lum.add(0.09));
    shaded = mix(shaded, exposed, rust.max(chips.mul(painted))).add(lip.mul(painted).mul(0.13));

    // World elevation keeps the tide line, wet darkening, salt crust and moss continuous across
    // scaled kit pieces; texture coordinates stay local so grain travels with moving hulls.
    const height = positionWorld.y.add(w.b.sub(0.5).mul(0.32)).add(grain.mul(0.16));
    const wet = float(1).sub(smoothstep(float(0.06), float(0.58), height));
    const salt = float(1).sub(smoothstep(float(0.02), float(0.16), abs(height.sub(0.48))));
    const moss = smoothstep(float(0.36), float(0.76), w.b)
      .mul(float(1).sub(smoothstep(float(0.26), float(0.96), height)))
      .mul(float(0.55).add(nL.y.max(0).mul(0.45)));
    shaded = mix(shaded, vec3(0.09, 0.14, 0.046).mul(lum.add(0.24)), moss.mul(0.86))
      .mul(float(1).sub(wet.mul(0.52)))
      .add(vec3(0.19, 0.21, 0.18).mul(salt).mul(w.g));

    if (opts.marshMoss !== false) {
      // Bell Marsh: moss hangs in ragged olive strands from whatever stands in it.
      const strandUV = vec2(positionWorld.x.add(positionWorld.z).mul(0.21), positionWorld.y.mul(0.03));
      const strand = texture(opts.brushTex, strandUV).x;
      const hanging = smoothstep(float(0.47), float(0.62), strand.add(grain.mul(0.3)))
        .mul(float(1).sub(smoothstep(float(0.5), float(3.2), height)))
        .mul(marshMask(positionWorld.xz));
      shaded = mix(shaded, vec3(0.17, 0.25, 0.04).mul(lum.add(0.32)), hanging.mul(0.85));
    }
  }

  if (wearTex && opts.boards) {
    const boarded = weatheredBoards(shaded);
    shaded = opts.stone ? mix(boarded, shaded, opts.stone) : boarded;
  }

  // Baked vertex AO (`aAo`) darkens crevices & waterline overhangs toward cold deep slate
  if (opts.useVertexAo) {
    const ao = clamp(attribute('aAo', 'float'), float(0.22), float(1.0));
    const coolCrevice = shaded.mul(vec3(0.24, 0.32, 0.4));
    shaded = mix(coolCrevice, shaded, ao);
  }

  // Restrained Fresnel rim highlight in `colorNode` (keeps silhouettes readable without plastic shine)
  const uRimStrength = uniform(opts.rimStrength ?? 0.2);
  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const fresnel = pow(float(1).sub(clamp(abs(dot(nW, viewDir)), float(0), float(1))), float(3.4));
  const rimTint = opts.uSkyHor.mul(fresnel.mul(uRimStrength).mul(mix(float(0.24), float(0.44), opts.uDay)));
  shaded = shaded.add(rimTint);

  mat.colorNode = clamp(shaded, vec3(0), vec3(2.5));
  return mat;
}
