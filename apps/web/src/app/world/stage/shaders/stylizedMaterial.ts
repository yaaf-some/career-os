import {
  abs,
  attribute,
  cameraPosition,
  clamp,
  dot,
  float,
  mix,
  normalize,
  normalWorld,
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
 * Unified Painterly TSL Material System (`ADR-050`):
 * - Broad procedural `256×256` brushstroke texture generated once at boot (0 KB network, no fine grain)
 * - Stepped 3-tone warm-key / cool-shadow value split driven by live `uSunDir`
 * - Big-shape tide/base wear band + baked `aAo` crevice darkening + Fresnel sky rim highlight
 */

/** Generates a seamless `256×256` broad-shape brushstroke `Texture` at boot. */
export function createBrushstrokeTexture(): Texture {
  const size = 256;
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#808080';
      ctx.fillRect(0, 0, size, size);

      // Deterministic PRNG for repeatable broad painted blotches (zero fine grain dots)
      let seed = 0x5f3759df;
      const nextRand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };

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
  /** Set false to keep a surface clean (glass, lamps). Default: big-shape tide/base wear. */
  worn?: boolean;
  /** Retained on callers for compatibility; board seams are retired in the cozy style. */
  boards?: boolean;
  /** Retained on callers for compatibility; stone attribute is unused in the cozy style. */
  stone?: Node<'float'>;
  /** Retained on callers for compatibility. */
  marshMoss?: boolean;
};

/**
 * Creates a Dredge-inspired `MeshStandardNodeMaterial` with big painted wear shapes,
 * stepped 3-tone warm-key / cool-shadow shading, baked `aAo` crevices, and Fresnel sky rim.
 */
export function createStylizedMaterial(opts: StylizedMaterialOptions): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({
    roughness: Math.max(0.84, opts.roughness ?? 0.9),
    metalness: 0.0,
    side: opts.side ?? FrontSide,
  });

  const baseNode =
    typeof opts.baseColor === 'number' || opts.baseColor instanceof Color
      ? uniform(opts.baseColor instanceof Color ? opts.baseColor.clone() : new Color(opts.baseColor))
      : opts.baseColor;

  // Big painted wear shapes (no fine grain, no play-dough flatness)
  const brushScale = uniform((opts.brushScale ?? 0.38) * 0.52);
  const brushUV = positionWorld.xz
    .add(vec2(positionWorld.y.mul(0.62), positionWorld.y.mul(-0.48)))
    .mul(brushScale);
  const blotchA = texture(opts.brushTex, brushUV).x.sub(0.5);
  const blotchB = texture(opts.brushTex, brushUV.mul(0.41).add(vec2(3.7, 1.9))).x.sub(0.5);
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

  // Big-shape tide / grounded base wear band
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
