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
 * Unified Painterly TSL Material System (`ADR-050` Round 17 / PR A):
 * - Procedural `256×256` seamless brushstroke/canvas-tooth texture generated once at boot (0 KB network)
 * - Warm-key / cool-shadow value split driven by live `uSunDir`
 * - Crisp Fresnel sky-horizon rim highlight + optional baked `aAo` crevice darkening
 */

/** Generates a seamless `256×256` painterly brushstroke + canvas-tooth `Texture` at boot. */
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

      // Deterministic PRNG for repeatable painterly dabs & canvas tooth
      let seed = 0x5f3759df;
      const nextRand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };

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
};

/**
 * Creates a painterly `MeshStandardNodeMaterial` with world-space brushstroke breakup,
 * warm-key / cool-shadow value splitting, Fresnel rim tint, and optional baked `aAo` crevices.
 */
export function createStylizedMaterial(opts: StylizedMaterialOptions): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({
    roughness: opts.roughness ?? 0.84,
    metalness: opts.metalness ?? 0.04,
    side: opts.side ?? FrontSide,
  });

  if (opts.roughnessNode) {
    mat.roughnessNode = opts.roughnessNode;
  }

  const baseNode =
    typeof opts.baseColor === 'number' || opts.baseColor instanceof Color
      ? uniform(opts.baseColor instanceof Color ? opts.baseColor.clone() : new Color(opts.baseColor))
      : opts.baseColor;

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
  const shadowCool = float(1).sub(smoothstep(float(-0.75), float(0.18), ndotl));
  const splitTint = mix(vec3(1.0, 1.0, 1.0), vec3(1.08, 1.03, 0.94), keyWarm.mul(0.75)).mul(
    mix(vec3(1.0, 1.0, 1.0), vec3(0.72, 0.84, 0.96), shadowCool.mul(0.7)),
  );

  let shaded = baseNode.mul(float(1).add(brushDelta)).mul(splitTint);

  // Baked vertex AO (`aAo`) darkens crevices & waterline overhangs toward cool deep slate
  if (opts.useVertexAo) {
    const ao = clamp(attribute('aAo', 'float'), float(0.22), float(1.0));
    const coolCrevice = shaded.mul(vec3(0.42, 0.5, 0.6));
    shaded = mix(coolCrevice, shaded, ao);
  }

  // Crisp Fresnel rim highlight in `colorNode` (keeps silhouettes readable without triggering HDR bloom)
  const uRimStrength = uniform(opts.rimStrength ?? 0.22);
  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const fresnel = pow(float(1).sub(clamp(abs(dot(nW, viewDir)), float(0), float(1))), float(3.2));
  const rimTint = opts.uSkyHor.mul(fresnel.mul(uRimStrength).mul(mix(float(0.45), float(0.8), opts.uDay)));
  shaded = shaded.add(rimTint);

  mat.colorNode = clamp(shaded, vec3(0), vec3(2.5));
  return mat;
}
