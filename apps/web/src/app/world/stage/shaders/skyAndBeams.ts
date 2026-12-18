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
  PlaneGeometry,
  Points,
  PointsNodeMaterial,
  type Scene,
  SphereGeometry,
} from 'three/webgpu';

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

function valueNoise2D(p: Vec2Node): FloatNode {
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
  bgColor: Color;
  updateBanks: (yaw: number) => void;
  update: (s: number, dt: number, dayMix: number, twilightMix: number, swell: number) => void;
  geos: BufferGeometry[];
  mats: { dispose: () => void }[];
};

export function createSkyAndBeam(
  scene: Scene,
  beamParent: { add: (m: Mesh) => void },
  uShowcase: ReturnType<typeof uniform<'float'>>,
  uTime: ReturnType<typeof uniform<'float'>>,
  uRain: ReturnType<typeof uniform<'vec2'>>,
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
  const zenithFade = float(1).sub(smoothstep(float(0.32), float(0.95), skyDir.y));
  const coverLow = float(0.46).sub(uCloudSwell.mul(0.09));
  const cloudMask = smoothstep(coverLow, float(0.78), cloudDensity)
    .mul(horizonFade)
    .mul(zenithFade.mul(0.55).add(0.45))
    .mul(mix(float(0.36), float(0.72), clamp(uDay.add(uCloudSwell.mul(0.45)), 0, 1)));
  const cloudShade = mix(uSkyHor, uCloudColor, smoothstep(float(0.42), float(0.84), cloudDensity));
  const daylight = uDay.mul(0.75).add(0.25);
  const underCloud = smoothstep(0.26, 0.64, cloudDensity).mul(horizonFade);
  const rim = float(1)
    .sub(smoothstep(0.46, 0.72, cloudDensity))
    .mul(underCloud);
  const pearl = pow(max(float(0), dot(skyDir, normalize(vec3(-0.16, 0.28, -1)))), float(14));
  const cloudLight = mix(uSkyHor.mul(0.42), uCloudColor, smoothstep(0.49, 0.84, cloudDensity)).add(
    uCloudColor.mul(rim.mul(0.4)),
  );
  const overcast = mix(skyGrad, cloudLight, underCloud.mul(0.82)).add(
    vec3(1, 0.79, 0.45).mul(pearl.mul(daylight).mul(float(1).sub(underCloud)).mul(0.68)),
  );
  skyDomeMat.colorNode = mix(mix(skyGrad, cloudShade, cloudMask), overcast, uShowcase);

  const skyDome = new Mesh(skyDomeGeo, skyDomeMat);
  scene.add(skyDome);

  // Keep raised billows behind the towns. Noise follows world coordinates while
  // each veil turns about its vertical axis to stay soft through a full orbit.
  const bankGeo = trackGeo(new PlaneGeometry(1, 1));
  const bankMat = trackMat(
    new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: DoubleSide }),
  );
  const distance = length(cameraPosition.sub(positionWorld));
  const drift = positionWorld.xz.mul(vec2(0.095, 0.073)).sub(vec2(uTime.mul(0.024), uTime.mul(0.012)));
  const vapour = fbmClouds(drift.add(vec2(0, positionWorld.y.mul(0.24))));
  const fade = float(1)
    .sub(smoothstep(0.22, 0.5, abs(uv().x.sub(0.5))))
    .mul(float(1).sub(smoothstep(0.12, 1, uv().y)));
  const softness = smoothstep(12, 32, distance).mul(smoothstep(0.1, 1.9, positionWorld.y));
  bankMat.opacityNode = smoothstep(0.22, 0.72, vapour).mul(fade).mul(softness).mul(0.56);
  bankMat.colorNode = uSkyHor.rgb.mul(vec3(0.72, 0.85, 0.89));
  const banks = [
    [-15, -39, 61, 9],
    [15, -34, 52, 7],
  ].map(([x, z, width, height]) => {
    const mesh = new Mesh(bankGeo, bankMat);
    mesh.scale.set(width, height, 1);
    mesh.position.set(x, height * 0.42, z);
    mesh.renderOrder = 4;
    scene.add(mesh);
    return mesh;
  });

  // A moving squall has a visible rain shaft and finer, wind-slanted drops.
  // Its centre also drives the dark patch and impact rings on the water.
  const rainMat = trackMat(
    new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, side: DoubleSide }),
  );
  const rainUV = vec2(uv().x.add(uv().y.mul(0.12)), uv().y);
  const streaks = (rate: number, cells: number) => {
    const column = rainUV.x.mul(cells);
    const seed = fract(sin(floor(column).mul(73.17)).mul(457.2));
    const trail = fract(rainUV.y.mul(5).add(uTime.mul(rate)).add(seed.mul(8)));
    return float(1)
      .sub(smoothstep(0, 0.14, abs(fract(column).sub(0.5))))
      .mul(float(1).sub(smoothstep(0, 0.16, trail)))
      .mul(seed);
  };
  const drop = streaks(3.6, 148).add(streaks(4.6, 89));
  const shape = float(1)
    .sub(smoothstep(0.16, 0.5, abs(uv().x.sub(0.5))))
    .mul(smoothstep(0.08, 1.6, positionWorld.y))
    .mul(float(1).sub(smoothstep(0.6, 1, uv().y)));
  rainMat.opacityNode = shape.mul(smoothstep(0.5, 4, distance)).mul(drop.mul(0.38).add(vapour.mul(0.16)));
  rainMat.colorNode = mix(uSkyHor.mul(0.58), vec3(0.71, 0.85, 0.92), drop);
  const curtains = [-6, 0, 6].map(() => {
    const mesh = new Mesh(bankGeo, rainMat);
    mesh.scale.set(30, 19, 1);
    mesh.renderOrder = 5;
    scene.add(mesh);
    return mesh;
  });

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
    float(1).sub(smoothstep(float(0.95), float(1.0), uv().y)),
  );

  beamMat.colorNode = uLampColor;
  beamMat.opacityNode = lengthFade
    .mul(edgeFade)
    .mul(mix(float(0.42), float(0.0), clamp(uDay.mul(1.25), 0, 1)));
  const beamMesh = new Mesh(beamGeo, beamMat);
  beamParent.add(beamMesh);

  let cloudPhase = 0;

  return {
    skyDome,
    stars,
    moonMesh,
    sunMesh,
    beamMesh,
    bgColor,
    updateBanks: (yaw) => {
      for (const mesh of banks) {
        mesh.visible = !!uShowcase.value;
        mesh.rotation.y = yaw;
      }
      curtains.forEach((mesh, i) => {
        mesh.visible = !!uShowcase.value;
        mesh.rotation.y = yaw;
        const offset = (i - 1) * 6;
        mesh.position.set(
          uRain.value.x + Math.sin(yaw) * offset,
          9.35,
          uRain.value.y + Math.cos(yaw) * offset,
        );
      });
    },
    update: (s, dt, d, tw, sw) => {
      if (dt > 0) {
        cloudPhase += dt * (0.018 + sw * 0.068);
      } else {
        cloudPhase = s * (0.018 + sw * 0.068);
      }
      uCloudPhase.value = cloudPhase;
      uCloudSwell.value = sw;

      // Tint clouds: night slate -> warm dusk/dawn amber-rose -> crisp day ivory
      const cR = (0.19 + (0.94 - 0.19) * d) * (1 - tw * 0.55) + 0.96 * (tw * 0.55);
      const cG = (0.29 + (0.96 - 0.29) * d) * (1 - tw * 0.55) + 0.71 * (tw * 0.55);
      const cB = (0.36 + (0.95 - 0.36) * d) * (1 - tw * 0.55) + 0.54 * (tw * 0.55);
      uCloudColor.value.setRGB(cR, cG, cB);

      sunMesh.visible = d > 0.14;
      sunMesh.position.set(-10 + d * 32, 14 + d * 22, -68);
      sunMat.color.setRGB(1.6, 0.95 - tw * 0.55, 0.72 - tw * 0.62);
      moonMesh.visible = d < 0.72;
    },
    geos,
    mats,
  };
}
