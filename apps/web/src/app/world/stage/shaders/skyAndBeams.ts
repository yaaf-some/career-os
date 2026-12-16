import {
  abs,
  cameraPosition,
  clamp,
  dot,
  float,
  mix,
  mrt,
  normalize,
  normalLocal,
  positionLocal,
  positionWorld,
  pow,
  uniform,
  uv,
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
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  Points,
  PointsNodeMaterial,
  type Scene,
  SphereGeometry,
} from 'three/webgpu';

/**
 * Analytic gradient sky dome, explicit opaque `scene.background`, twinkling/post-send starfield,
 * moon & sun discs, weather-responsive drifting horizon clouds, and Fresnel-faded additive
 * lighthouse beam (`ADR-049`, `W7 #452`).
 */

export type SkyRig = {
  skyDome: Mesh;
  stars: Points;
  moonMesh: Mesh;
  sunMesh: Mesh;
  cloudGroup: Group;
  beamMesh: Mesh;
  bgColor: Color;
  update: (
    s: number,
    dt: number,
    dayMix: number,
    twilightMix: number,
    swell: number,
    belowMix: number,
  ) => void;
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
  uBelow: ReturnType<typeof uniform<'float'>>,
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

  // Analytic gradient sky dome
  const skyDomeGeo = trackGeo(new SphereGeometry(68, 24, 14));
  const skyDomeMat = trackMat(new MeshBasicNodeMaterial());
  skyDomeMat.side = BackSide;
  skyDomeMat.depthWrite = false;
  skyDomeMat.fog = false;
  const skyH = clamp(normalize(positionLocal).y.mul(1.85).add(0.15), 0, 1);
  skyDomeMat.colorNode = mix(uSkyHor, uSkyTop, pow(skyH, float(0.75)));
  const skyDome = new Mesh(skyDomeGeo, skyDomeMat);
  scene.add(skyDome);

  // Starfield (120 crisp stars brightening on clear post-send nights)
  const starCount = 120;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const theta = ((i * 137.5) % 360) * (Math.PI / 180);
    const phi = 0.1 + ((i * 29) % 52) / 100;
    const r = 52;
    starPos[i * 3] = Math.cos(theta) * Math.cos(phi) * r;
    starPos[i * 3 + 1] = Math.sin(phi) * r + 4;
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
  moonMesh.position.set(-14, 14, -36);
  scene.add(moonMesh);

  // Sun disc arcing softly with dayMix & twilight
  const sunMat = trackMat(new MeshBasicNodeMaterial({ color: 0xfbe5af, fog: false }));
  sunMat.mrtNode = mrt({ emissive: vec3(0.72, 0.54, 0.28) });
  const sunMesh = new Mesh(trackGeo(new SphereGeometry(1.55, 14, 12)), sunMat);
  sunMesh.position.set(10, 12, -38);
  sunMesh.visible = false;
  scene.add(sunMesh);

  // Stylized low-poly cloud ring whose drift speeds up under overdue follow-up swell (#452 W7)
  const uCloudColor = uniform(new Color(0xd6e6e4));
  const cloudMat = trackMat(new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false }));
  cloudMat.colorNode = uCloudColor;
  cloudMat.opacityNode = clamp(float(1).sub(uBelow.mul(1.8)), float(0), float(0.68));
  const cloudGeo = trackGeo(new SphereGeometry(1, 8, 6));
  const cloudGroup = new Group();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.35;
    const rad = 36 + (i % 3) * 4;
    const cm = new Mesh(cloudGeo, cloudMat);
    cm.position.set(Math.cos(a) * rad, 7.2 + (i % 2) * 2.2, Math.sin(a) * rad);
    cm.scale.set(2.6 + (i % 3) * 0.9, 0.52, 1.5);
    cm.rotation.y = -a + Math.PI / 2;
    cloudGroup.add(cm);
  }
  scene.add(cloudGroup);

  // Fresnel-faded additive volumetric lighthouse beam (zero raymarching cost; unlit in daytime)
  const beamGeo = trackGeo(new ConeGeometry(1.5, 10.2, 18, 1, true));
  beamGeo.translate(0, -5.1, 0);
  beamGeo.rotateZ(Math.PI / 2);
  beamGeo.rotateX(0.12);

  const beamMat = trackMat(new MeshBasicNodeMaterial());
  beamMat.transparent = true;
  beamMat.depthWrite = false;
  beamMat.blending = AdditiveBlending;
  beamMat.side = DoubleSide;
  beamMat.fog = false;

  const viewDir = normalize(cameraPosition.sub(positionWorld));
  const edgeFade = pow(clamp(abs(dot(normalize(normalLocal), viewDir)), float(0), float(1)), float(1.4));
  const lengthFade = pow(clamp(float(1).sub(uv().y), float(0), float(1)), float(1.65));

  beamMat.colorNode = uLampColor;
  beamMat.opacityNode = lengthFade
    .mul(edgeFade)
    .mul(mix(float(0.32), float(0.0), clamp(uDay.mul(1.25), 0, 1)));
  const beamMesh = new Mesh(beamGeo, beamMat);
  beamParent.add(beamMesh);

  let cloudPhase = 0;

  return {
    skyDome,
    stars,
    moonMesh,
    sunMesh,
    cloudGroup,
    beamMesh,
    bgColor,
    update: (_s, dt, d, tw, sw, bMix) => {
      if (dt > 0) {
        cloudPhase += dt * (0.014 + sw * 0.056);
      }
      cloudGroup.rotation.y = cloudPhase;
      cloudGroup.visible = bMix < 0.75;

      // Tint clouds: night slate -> warm dusk/dawn amber-rose -> crisp day ivory
      const cR = (0.19 + (0.94 - 0.19) * d) * (1 - tw * 0.55) + 0.96 * (tw * 0.55);
      const cG = (0.29 + (0.96 - 0.29) * d) * (1 - tw * 0.55) + 0.71 * (tw * 0.55);
      const cB = (0.36 + (0.95 - 0.36) * d) * (1 - tw * 0.55) + 0.54 * (tw * 0.55);
      uCloudColor.value.setRGB(cR, cG, cB);

      sunMesh.visible = d > 0.14 && bMix < 0.5;
      sunMesh.position.set(-14 + d * 28, 3.5 + Math.sin(d * Math.PI) * 14, -38);
      moonMesh.visible = d < 0.72 && bMix < 0.5;
    },
    geos,
    mats,
  };
}
