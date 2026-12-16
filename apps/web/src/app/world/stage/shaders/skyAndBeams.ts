import {
  abs,
  cameraPosition,
  clamp,
  dot,
  float,
  mix,
  normalize,
  normalLocal,
  positionLocal,
  positionWorld,
  pow,
  type uniform,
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
  Mesh,
  MeshBasicNodeMaterial,
  Points,
  PointsNodeMaterial,
  type Scene,
  SphereGeometry,
} from 'three/webgpu';

/**
 * Analytic gradient sky dome, explicit opaque `scene.background`, twinkling starfield, moon disc,
 * and Fresnel-faded additive volumetric lighthouse beam (`ADR-049`).
 */

export type SkyRig = {
  skyDome: Mesh;
  stars: Points;
  moonMesh: Mesh;
  beamMesh: Mesh;
  bgColor: Color;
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

  // Starfield
  const starCount = 64;
  const starPos = new Float32Array(starCount * 3);
  for (let i = 0; i < starCount; i++) {
    const theta = ((i * 137.5) % 360) * (Math.PI / 180);
    const phi = 0.14 + ((i * 29) % 42) / 100;
    const r = 52;
    starPos[i * 3] = Math.cos(theta) * Math.cos(phi) * r;
    starPos[i * 3 + 1] = Math.sin(phi) * r + 4;
    starPos[i * 3 + 2] = Math.sin(theta) * Math.cos(phi) * r;
  }
  const starGeo = trackGeo(new BufferGeometry());
  starGeo.setAttribute('position', new BufferAttribute(starPos, 3));
  const starMat = trackMat(new PointsNodeMaterial({ size: 2.2, sizeAttenuation: false, transparent: true }));
  starMat.depthWrite = false;
  starMat.fog = false;
  starMat.colorNode = vec3(0.88, 0.94, 0.92);
  starMat.opacityNode = uStarAlpha.mul(0.8);
  const stars = new Points(starGeo, starMat);
  scene.add(stars);

  // Moon disc
  const moonMesh = new Mesh(
    trackGeo(new SphereGeometry(1.4, 14, 12)),
    trackMat(new MeshBasicNodeMaterial({ color: 0xeef3df, fog: false })),
  );
  moonMesh.position.set(-14, 14, -36);
  scene.add(moonMesh);

  // Fresnel-faded additive volumetric lighthouse beam (zero raymarching cost)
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
  beamMat.opacityNode = lengthFade.mul(edgeFade).mul(mix(float(0.28), float(0.0), uDay));
  const beamMesh = new Mesh(beamGeo, beamMat);
  beamParent.add(beamMesh);

  return { skyDome, stars, moonMesh, beamMesh, bgColor, geos, mats };
}
