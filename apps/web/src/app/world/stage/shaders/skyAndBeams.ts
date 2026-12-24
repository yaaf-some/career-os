import {
  abs,
  cameraPosition,
  clamp,
  dot,
  float,
  floor,
  fract,
  length,
  max,
  mix,
  mrt,
  normalize,
  normalWorld,
  positionLocal,
  positionWorld,
  pow,
  sin,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import {
  AdditiveBlending,
  BackSide,
  BufferAttribute,
  BufferGeometry,
  Color,
  ConeGeometry,
  DoubleSide,
  Mesh,
  MeshBasicNodeMaterial,
  type Node,
  Points,
  PointsNodeMaterial,
  type Scene,
  SphereGeometry,
} from 'three/webgpu';
import { CORAL_SUN } from '../engine/coral';
import { WEAR_STRENGTH } from './wornSurfaces';

/**
 * Analytic gradient sky dome with procedural 4-octave FBM clouds (1 draw call, `ADR-050`),
 * explicit opaque `scene.background`, twinkling/post-send starfield, moon & sun discs, and
 * Fresnel-faded additive lighthouse beam (`ADR-049`, `W7 #452`).
 */

type FloatNode = Node<'float'>;
type Vec2Node = Node<'vec2'>;

function hash21(p: Vec2Node): FloatNode {
  return fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453123));
}

export function valueNoise2D(p: Vec2Node): FloatNode {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(vec2(3, 3).sub(f.mul(2)));
  const a = hash21(i);
  const b = hash21(i.add(vec2(1, 0)));
  const c = hash21(i.add(vec2(0, 1)));
  const d = hash21(i.add(vec2(1, 1)));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

function fbmClouds(p: Vec2Node): FloatNode {
  const n1 = valueNoise2D(p).mul(0.5);
  const n2 = valueNoise2D(p.mul(2.03).add(vec2(17.1, 31.7))).mul(0.25);
  const n3 = valueNoise2D(p.mul(4.11).add(vec2(43.2, 11.4))).mul(0.15);
  const n4 = valueNoise2D(p.mul(8.17).add(vec2(7.8, 59.3))).mul(0.1);
  return n1.add(n2).add(n3).add(n4);
}

export type SkyRig = {
  skyDome: Mesh;
  stars: Points;
  moonMesh: Mesh;
  sunMesh: Mesh;
  beamMesh: Mesh;
  /** Not yet in the scene: the caller hangs it on Last Watch's lantern. */
  shaftMesh: Mesh;
  bgColor: Color;
  update: (s: number, dt: number, dayMix: number, twilightMix: number, swell: number) => void;
  geos: BufferGeometry[];
  mats: { dispose: () => void }[];
};

export function createSkyAndBeam(
  scene: Scene,
  beamParent: { add: (m: Mesh) => void },
  uSkyTop: ReturnType<typeof uniform<'color'>>,
  uSkyHor: ReturnType<typeof uniform<'color'>>,
  uStarAlpha: ReturnType<typeof uniform<'float'>>,
  uLampColor: ReturnType<typeof uniform<'color'>>,
  uDay: ReturnType<typeof uniform<'float'>>,
  /** xy: flat direction toward Sunken Sun, z: how far its coral sunset has risen (`engine/coral.ts`). */
  uCoralSky: ReturnType<typeof uniform<'vec3'>>,
  cozy = false,
): SkyRig {
  const geos: BufferGeometry[] = [];
  const mats: { dispose: () => void }[] = [];
  const trackGeo = <T extends BufferGeometry>(g: T): T => {
    geos.push(g);
    return g;
  };
  const trackMat = <T extends { dispose: () => void }>(m: T): T => {
    mats.push(m);
    return m;
  };

  // Explicit opaque scene.background prevents r185+ premultiplied-alpha blending artifacts.
  const bgColor = new Color(0x0b2026);
  scene.background = bgColor;

  const uCloudColor = uniform(new Color(0xd6e6e4));
  const uCloudPhase = uniform(0);
  const uCloudSwell = uniform(0);

  // Analytic gradient sky dome + procedural 4-octave FBM cloud layer in 1 draw call
  const skyDomeGeo = trackGeo(new SphereGeometry(108, 32, 20));
  const skyDomeMat = trackMat(new MeshBasicNodeMaterial());
  skyDomeMat.side = BackSide;
  skyDomeMat.depthWrite = false;
  skyDomeMat.fog = false;

  const skyDir = normalize(positionLocal);
  const skyH = clamp(skyDir.y.mul(1.85).add(0.15), 0, 1);
  const skyGrad = mix(uSkyHor, uSkyTop, pow(skyH, float(0.75)));

  // Project upper-hemisphere ray onto a soft dome plane; fade smoothly at low elevation to avoid stretching.
  const cloudPlane = skyDir.xz
    .div(max(skyDir.y, float(0.16)))
    .mul(1.18)
    .sub(vec2(uCloudPhase, uCloudPhase.mul(0.37)).mul(skyH.mul(0.55).add(0.75)));
  const cloudDensity = fbmClouds(cloudPlane);
  const horizonFade = smoothstep(float(0.03), float(0.24), skyDir.y);
  const zenithFade = smoothstep(float(0.95), float(0.32), skyDir.y);
  const coverLow = float(0.46).sub(uCloudSwell.mul(0.09));
  const cloudMask = smoothstep(coverLow, float(0.78), cloudDensity)
    .mul(horizonFade)
    .mul(zenithFade.mul(0.55).add(0.45))
    .mul(mix(float(0.36), float(0.72), clamp(uDay.add(uCloudSwell.mul(0.45)), 0, 1)));
  // Ragged overcast (S5-03): a finer octave tears the edges, and cloud bellies hang dark.
  if (cozy) {
    // Cozy look-test: clean 2-tone painted cloud ribbons, no muddy overcast darkening.
    const puff = smoothstep(float(0.44), float(0.58), cloudDensity).mul(horizonFade);
    const puffLit = smoothstep(float(0.54), float(0.72), cloudDensity);
    const cloudCol = mix(uSkyHor, uCloudColor, float(0.45).add(puffLit.mul(0.55)));
    const cleanMask = puff.mul(mix(float(0.55), float(0.86), uDay));
    const facing = smoothstep(float(-0.1), float(0.95), dot(normalize(skyDir.xz), uCoralSky.xy));
    const coralGrad = mix(vec3(0.95, 0.42, 0.24), vec3(0.32, 0.14, 0.34), pow(skyH, float(1.1)));
    const coralSky = mix(coralGrad, vec3(1.0, 0.72, 0.46), puff.mul(0.6));
    skyDomeMat.colorNode = mix(
      mix(skyGrad, cloudCol, cleanMask),
      coralSky,
      facing.mul(uCoralSky.z).mul(0.8),
    );
  } else {
    const torn = cloudDensity.add(
      fbmClouds(cloudPlane.mul(3.1))
        .sub(0.5)
        .mul(0.55 * WEAR_STRENGTH),
    );
    const belly = smoothstep(float(0.34), float(0.6), torn)
      .mul(smoothstep(float(0.74), float(0.56), torn))
      .mul(horizonFade);
    const cloudShade = mix(uSkyHor, uCloudColor, smoothstep(float(0.46), float(0.86), torn));
    // Sunken Sun's sunset fills only the sky behind the village and fades round to the bay's own.
    const facing = smoothstep(float(-0.1), float(0.95), dot(normalize(skyDir.xz), uCoralSky.xy));
    const coralGrad = mix(vec3(0.78, 0.23, 0.15), vec3(0.3, 0.09, 0.14), pow(skyH, float(1.3)));
    const coralSky = mix(coralGrad, coralGrad.mul(1.45), cloudMask);
    skyDomeMat.colorNode = mix(
      mix(skyGrad, cloudShade, cloudMask),
      coralSky,
      facing.mul(uCoralSky.z).mul(0.85),
    ).mul(float(1).sub(belly.mul(0.34 * WEAR_STRENGTH)));
  }
  // The sunken sun itself: a soft low disc east of the village, banded by the cloud in front of it.
  const sunDir = vec3(
    Math.cos(CORAL_SUN.bearing) * Math.cos(CORAL_SUN.elevation),
    Math.sin(CORAL_SUN.elevation),
    Math.sin(CORAL_SUN.bearing) * Math.cos(CORAL_SUN.elevation),
  );
  const off = length(normalize(positionWorld.sub(cameraPosition)).sub(sunDir));
  const disc = smoothstep(float(CORAL_SUN.radius * 1.08), float(CORAL_SUN.radius * 0.92), off);
  const halo = smoothstep(float(CORAL_SUN.radius * 4), float(CORAL_SUN.radius), off).mul(0.3);
  const veil = float(1).sub(cloudMask.mul(0.35));
  const sunsetSky = skyDomeMat.colorNode as Node<'vec3'>;
  skyDomeMat.colorNode = mix(
    sunsetSky,
    vec3(1.5, 0.3, 0.14),
    clamp(disc.mul(veil).add(halo), 0, 1).mul(clamp(uCoralSky.z.mul(1.3), 0, 1)),
  );

  const skyDome = new Mesh(skyDomeGeo, skyDomeMat);
  scene.add(skyDome);

  // Starfield (120 crisp stars brightening on clear post-send nights)
  const starCount = 120;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const theta = ((i * 137.5) % 360) * (Math.PI / 180);
    const phi = 0.1 + ((i * 29) % 52) / 100;
    const r = 92;
    starPos[i * 3] = Math.cos(theta) * Math.cos(phi) * r;
    starPos[i * 3 + 1] = Math.sin(phi) * r + 6;
    starPos[i * 3 + 2] = Math.sin(theta) * Math.cos(phi) * r;
  }
  const starGeo = trackGeo(new BufferGeometry());
  starGeo.setAttribute('position', new BufferAttribute(starPos, 3));
  const starMat = trackMat(new PointsNodeMaterial({ size: 2.3, sizeAttenuation: false, transparent: true }));
  starMat.depthWrite = false;
  starMat.fog = false;
  starMat.colorNode = vec3(0.92, 0.96, 0.95);
  starMat.opacityNode = uStarAlpha.mul(0.88);
  const stars = new Points(starGeo, starMat);
  scene.add(stars);

  // Moon disc (night & twilight)
  const moonMesh = new Mesh(
    trackGeo(new SphereGeometry(1.4, 14, 12)),
    trackMat(new MeshBasicNodeMaterial({ color: 0xeef3df, fog: false })),
  );
  moonMesh.position.set(-22, 22, -64);
  scene.add(moonMesh);

  // Sun disc arcing softly with dayMix & twilight
  const sunMat = trackMat(new MeshBasicNodeMaterial({ color: 0xfbe5af, fog: false }));
  sunMat.mrtNode = mrt({ emissive: vec3(0.72, 0.54, 0.28) });
  const sunMesh = new Mesh(trackGeo(new SphereGeometry(2.4, 14, 12)), sunMat);
  sunMesh.position.set(16, 20, -68);
  sunMesh.visible = false;
  scene.add(sunMesh);

  // Narrow Fresnel-faded additive volumetric lighthouse beam (apex at lantern, fading smoothly along cone; unlit in daytime)
  const beamGeo = trackGeo(new ConeGeometry(0.82, 13.5, 24, 1, true));
  beamGeo.translate(0, -6.75, 0);
  beamGeo.rotateZ(Math.PI / 2);
  beamGeo.rotateZ(-0.11);

  const beamMat = trackMat(new MeshBasicNodeMaterial());
  beamMat.transparent = true;
  beamMat.depthWrite = false;
  beamMat.blending = AdditiveBlending;
  beamMat.side = DoubleSide;
  beamMat.fog = false;

  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const edgeFade = pow(clamp(abs(dot(normalize(normalWorld), viewDir)), float(0), float(1)), float(2.2));
  const lengthFade = pow(clamp(uv().y, float(0), float(1)), float(1.7)).mul(
    smoothstep(float(1.0), float(0.95), uv().y),
  );

  beamMat.colorNode = uLampColor;
  beamMat.opacityNode = lengthFade
    .mul(edgeFade)
    .mul(mix(float(0.42), float(0.0), clamp(uDay.mul(1.25), 0, 1)));
  const beamMesh = new Mesh(beamGeo, beamMat);
  beamParent.add(beamMesh);

  // Last Watch's lantern throws the long soft shaft of its concept board.
  const shaftGeo = trackGeo(new ConeGeometry(1.9, 13, 32, 1, true));
  shaftGeo.translate(0, -6.5, 0);
  shaftGeo.rotateZ(Math.PI / 2);
  shaftGeo.rotateZ(-0.17);
  const shaftMat = trackMat(beamMat.clone());
  // Soft at the sides (a steep edge fade) and gone well before the cone ends, so it has no rim.
  shaftMat.opacityNode = pow(smoothstep(float(0.22), float(1.0), uv().y), float(1.3))
    .mul(smoothstep(float(1.0), float(0.96), uv().y))
    .mul(pow(edgeFade, float(1.8)))
    .mul(mix(float(0.62), float(0.0), clamp(uDay.mul(1.25), 0, 1)));
  const shaftMesh = new Mesh(shaftGeo, shaftMat);

  let cloudPhase = 0;

  for (const part of [skyDome, stars, moonMesh, sunMesh]) part.userData.measure = 'sky';

  return {
    skyDome,
    stars,
    moonMesh,
    sunMesh,
    beamMesh,
    shaftMesh,
    bgColor,
    update: (s, dt, d, tw, sw) => {
      if (dt > 0) {
        cloudPhase += dt * (0.018 + sw * 0.068);
      } else {
        cloudPhase = s * (0.018 + sw * 0.068);
      }
      uCloudPhase.value = cloudPhase;
      uCloudSwell.value = sw;

      // Tint clouds: cold night slate -> brooding copper-dusk -> overcast pearl, darkening under squalls
      if (cozy) {
        const cR = (0.14 + (0.96 - 0.14) * d) * (1 - tw * 0.55) + 0.98 * (tw * 0.55);
        const cG = (0.24 + (0.97 - 0.24) * d) * (1 - tw * 0.55) + 0.58 * (tw * 0.55);
        const cB = (0.38 + (1.0 - 0.38) * d) * (1 - tw * 0.55) + 0.44 * (tw * 0.55);
        const light = 1.0 - sw * 0.46;
        uCloudColor.value.setRGB(cR * light, cG * light, cB * light);
      } else {
        const cR = (0.14 + (0.72 - 0.14) * d) * (1 - tw * 0.55) + 0.72 * (tw * 0.55);
        const cG = (0.21 + (0.76 - 0.21) * d) * (1 - tw * 0.55) + 0.44 * (tw * 0.55);
        const cB = (0.26 + (0.78 - 0.26) * d) * (1 - tw * 0.55) + 0.28 * (tw * 0.55);
        const light = 0.72 - sw * 0.56;
        uCloudColor.value.setRGB(cR * light, cG * light, cB * light);
      }

      sunMesh.visible = d > 0.14 && sw < 0.78;
      sunMesh.position.set(-10 + d * 32, 14 + d * 22, -68);
      sunMat.color.setRGB(1.25, 0.72 - tw * 0.34, 0.42 - tw * 0.34);
      moonMesh.visible = d < 0.72 && sw < 0.78;
    },
    geos,
    mats,
  };
}
