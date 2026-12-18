import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp, float, mix, mrt, type uniform, vec3 } from 'three/tsl';
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  ConeGeometry,
  CylinderGeometry,
  DoubleSide,
  Group,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  OctahedronGeometry,
  PlaneGeometry,
  type Texture,
  TorusGeometry,
  TubeGeometry,
  Vector3,
} from 'three/webgpu';
import { createStylizedMaterial } from './stylizedMaterial';

/**
 * Multi-part procedural *Dredge*-style fishing trawler (`ADR-050` Round 17):
 * - Flared multi-station hull split into dark antifouling keel, cream waterline stripe,
 *   weathered terracotta topsides, timber gunwales, and planked deck
 * - Sloped coastal wheelhouse with overhanging roof, framed MRT-glowing windows & smokestack
 * - Foredeck hatch, aft fish crate, winch drum, mast, derrick boom, stay rigging, swinging
 *   brass-caged lantern, milestone pennant, fishing rod, and sou'wester captain
 */

type HullStation = {
  x: number;
  halfW: number;
  chineW: number;
  keelY: number;
  chineY: number;
  stripeY: number;
  railY: number;
  deckY: number;
};

const HULL_STATIONS: readonly HullStation[] = [
  {
    x: -0.82,
    halfW: 0.3,
    chineW: 0.22,
    keelY: -0.07,
    chineY: 0.07,
    stripeY: 0.115,
    railY: 0.33,
    deckY: 0.21,
  },
  {
    x: -0.42,
    halfW: 0.42,
    chineW: 0.33,
    keelY: -0.09,
    chineY: 0.06,
    stripeY: 0.105,
    railY: 0.33,
    deckY: 0.21,
  },
  { x: 0.08, halfW: 0.44, chineW: 0.35, keelY: -0.09, chineY: 0.06, stripeY: 0.11, railY: 0.35, deckY: 0.22 },
  { x: 0.54, halfW: 0.3, chineW: 0.2, keelY: -0.06, chineY: 0.09, stripeY: 0.145, railY: 0.42, deckY: 0.26 },
  { x: 0.86, halfW: 0.11, chineW: 0.055, keelY: 0.0, chineY: 0.15, stripeY: 0.205, railY: 0.49, deckY: 0.3 },
  {
    x: 1.04,
    halfW: 0.015,
    chineW: 0.01,
    keelY: 0.06,
    chineY: 0.22,
    stripeY: 0.275,
    railY: 0.54,
    deckY: 0.33,
  },
];

type Vec3Tuple = readonly [number, number, number];

function buildFlatGeometry(tris: readonly (readonly [Vec3Tuple, Vec3Tuple, Vec3Tuple])[]): BufferGeometry {
  const positions = new Float32Array(tris.length * 9);
  for (let i = 0; i < tris.length; i++) {
    const [a, b, c] = tris[i];
    const o = i * 9;
    positions[o] = a[0];
    positions[o + 1] = a[1];
    positions[o + 2] = a[2];
    positions[o + 3] = b[0];
    positions[o + 4] = b[1];
    positions[o + 5] = b[2];
    positions[o + 6] = c[0];
    positions[o + 7] = c[1];
    positions[o + 8] = c[2];
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

function pushQuad(
  tris: [Vec3Tuple, Vec3Tuple, Vec3Tuple][],
  a: Vec3Tuple,
  b: Vec3Tuple,
  c: Vec3Tuple,
  d: Vec3Tuple,
) {
  tris.push([a, b, c], [a, c, d]);
}

function buildHullParts(): {
  lowerGeo: BufferGeometry;
  stripeGeo: BufferGeometry;
  upperGeo: BufferGeometry;
  gunwaleGeo: BufferGeometry;
  deckGeo: BufferGeometry;
} {
  const lowerTris: [Vec3Tuple, Vec3Tuple, Vec3Tuple][] = [];
  const stripeTris: [Vec3Tuple, Vec3Tuple, Vec3Tuple][] = [];
  const upperTris: [Vec3Tuple, Vec3Tuple, Vec3Tuple][] = [];
  const gunwaleTris: [Vec3Tuple, Vec3Tuple, Vec3Tuple][] = [];
  const deckTris: [Vec3Tuple, Vec3Tuple, Vec3Tuple][] = [];

  for (let i = 0; i < HULL_STATIONS.length - 1; i++) {
    const s0 = HULL_STATIONS[i];
    const s1 = HULL_STATIONS[i + 1];

    const k0p: Vec3Tuple = [s0.x, s0.keelY, -s0.chineW * 0.22];
    const k1p: Vec3Tuple = [s1.x, s1.keelY, -s1.chineW * 0.22];
    const k0s: Vec3Tuple = [s0.x, s0.keelY, s0.chineW * 0.22];
    const k1s: Vec3Tuple = [s1.x, s1.keelY, s1.chineW * 0.22];

    const c0p: Vec3Tuple = [s0.x, s0.chineY, -s0.chineW];
    const c1p: Vec3Tuple = [s1.x, s1.chineY, -s1.chineW];
    const c0s: Vec3Tuple = [s0.x, s0.chineY, s0.chineW];
    const c1s: Vec3Tuple = [s1.x, s1.chineY, s1.chineW];

    const st0p: Vec3Tuple = [s0.x, s0.stripeY, -(s0.chineW + (s0.halfW - s0.chineW) * 0.22)];
    const st1p: Vec3Tuple = [s1.x, s1.stripeY, -(s1.chineW + (s1.halfW - s1.chineW) * 0.22)];
    const st0s: Vec3Tuple = [s0.x, s0.stripeY, s0.chineW + (s0.halfW - s0.chineW) * 0.22];
    const st1s: Vec3Tuple = [s1.x, s1.stripeY, s1.chineW + (s1.halfW - s1.chineW) * 0.22];

    const r0p: Vec3Tuple = [s0.x, s0.railY, -s0.halfW];
    const r1p: Vec3Tuple = [s1.x, s1.railY, -s1.halfW];
    const r0s: Vec3Tuple = [s0.x, s0.railY, s0.halfW];
    const r1s: Vec3Tuple = [s1.x, s1.railY, s1.halfW];

    const g0p: Vec3Tuple = [s0.x, s0.railY + 0.045, -s0.halfW * 1.03];
    const g1p: Vec3Tuple = [s1.x, s1.railY + 0.045, -s1.halfW * 1.03];
    const g0s: Vec3Tuple = [s0.x, s0.railY + 0.045, s0.halfW * 1.03];
    const g1s: Vec3Tuple = [s1.x, s1.railY + 0.045, s1.halfW * 1.03];

    const i0p: Vec3Tuple = [s0.x, s0.railY + 0.045, -s0.halfW * 0.87];
    const i1p: Vec3Tuple = [s1.x, s1.railY + 0.045, -s1.halfW * 0.87];
    const i0s: Vec3Tuple = [s0.x, s0.railY + 0.045, s0.halfW * 0.87];
    const i1s: Vec3Tuple = [s1.x, s1.railY + 0.045, s1.halfW * 0.87];

    const d0p: Vec3Tuple = [s0.x, s0.deckY, -s0.halfW * 0.88];
    const d1p: Vec3Tuple = [s1.x, s1.deckY, -s1.halfW * 0.88];
    const d0s: Vec3Tuple = [s0.x, s0.deckY, s0.halfW * 0.88];
    const d1s: Vec3Tuple = [s1.x, s1.deckY, s1.halfW * 0.88];

    // Side strips run stern to bow. Wind their faces outwards, with the deck facing up.
    pushQuad(lowerTris, k0p, c0p, c1p, k1p);
    pushQuad(lowerTris, k0s, k1s, c1s, c0s);
    pushQuad(lowerTris, k0p, k1p, k1s, k0s);

    // Cream waterline stripe
    pushQuad(stripeTris, c0p, st0p, st1p, c1p);
    pushQuad(stripeTris, c0s, c1s, st1s, st0s);

    // Painted upper hull + inner bulwark wall
    pushQuad(upperTris, st0p, r0p, r1p, st1p);
    pushQuad(upperTris, st0s, st1s, r1s, r0s);
    pushQuad(upperTris, i0p, d0p, d1p, i1p);
    pushQuad(upperTris, i0s, i1s, d1s, d0s);

    // Timber gunwale rail (outer bevel + top cap)
    pushQuad(gunwaleTris, r0p, g0p, g1p, r1p);
    pushQuad(gunwaleTris, g0p, i0p, i1p, g1p);
    pushQuad(gunwaleTris, r0s, r1s, g1s, g0s);
    pushQuad(gunwaleTris, g0s, g1s, i1s, i0s);

    // Recessed planked deck
    pushQuad(deckTris, d0p, d0s, d1s, d1p);
  }

  // Transom stern closure (outward normals face -X aft)
  const st = HULL_STATIONS[0];
  pushQuad(
    lowerTris,
    [st.x, st.keelY, -st.chineW * 0.22],
    [st.x, st.keelY, st.chineW * 0.22],
    [st.x, st.chineY, st.chineW],
    [st.x, st.chineY, -st.chineW],
  );
  pushQuad(
    stripeTris,
    [st.x, st.chineY, -st.chineW],
    [st.x, st.chineY, st.chineW],
    [st.x, st.stripeY, st.chineW + (st.halfW - st.chineW) * 0.22],
    [st.x, st.stripeY, -(st.chineW + (st.halfW - st.chineW) * 0.22)],
  );
  pushQuad(
    upperTris,
    [st.x, st.stripeY, -(st.chineW + (st.halfW - st.chineW) * 0.22)],
    [st.x, st.stripeY, st.chineW + (st.halfW - st.chineW) * 0.22],
    [st.x, st.railY, st.halfW],
    [st.x, st.railY, -st.halfW],
  );
  pushQuad(
    gunwaleTris,
    [st.x, st.railY, -st.halfW],
    [st.x, st.railY, st.halfW],
    [st.x, st.railY + 0.045, st.halfW * 1.03],
    [st.x, st.railY + 0.045, -st.halfW * 1.03],
  );
  pushQuad(
    gunwaleTris,
    [st.x, st.railY + 0.045, -st.halfW * 0.87],
    [st.x, st.deckY, -st.halfW * 0.88],
    [st.x, st.deckY, st.halfW * 0.88],
    [st.x, st.railY + 0.045, st.halfW * 0.87],
  );

  return {
    lowerGeo: buildFlatGeometry(lowerTris),
    stripeGeo: buildFlatGeometry(stripeTris),
    upperGeo: buildFlatGeometry(upperTris),
    gunwaleGeo: buildFlatGeometry(gunwaleTris),
    deckGeo: buildFlatGeometry(deckTris),
  };
}

export type TrawlerRig = {
  boatGroup: Group;
  lanternPivot: Group;
  pennant: Mesh;
  /** World-offset of the fishing rod tip in `boatGroup` local space. */
  rodTipLocal: Vector3;
  geos: BufferGeometry[];
  mats: { dispose: () => void }[];
};

export function createTrawlerRig(
  uLampColor: ReturnType<typeof uniform<'color'>>,
  uLampPower: ReturnType<typeof uniform<'float'>>,
  uDay: ReturnType<typeof uniform<'float'>>,
  uSunDir: ReturnType<typeof uniform<'vec3'>>,
  uSkyHor: ReturnType<typeof uniform<'color'>>,
  brushTex: Texture,
  sentCount: number,
): TrawlerRig {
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

  const boatGroup = new Group();

  // Maritime palette shaded via createStylizedMaterial (warm-key/cool-shadow + brushstroke + rim)
  const matShared = {
    brushTex,
    brushScale: 0.95,
    brushStrength: 0.14,
    uSunDir,
    uSkyHor,
    uDay,
    rimStrength: 0.24,
  };
  const lowerHullMat = trackMat(
    createStylizedMaterial({ baseColor: 0x19252c, roughness: 0.78, ...matShared }),
  );
  const stripeMat = trackMat(createStylizedMaterial({ baseColor: 0xe3d7bc, roughness: 0.72, ...matShared }));
  const upperHullMat = trackMat(
    createStylizedMaterial({ baseColor: 0xb14b3a, roughness: 0.74, ...matShared }),
  );
  const gunwaleMat = trackMat(createStylizedMaterial({ baseColor: 0x4c392b, roughness: 0.86, ...matShared }));
  const deckMat = trackMat(createStylizedMaterial({ baseColor: 0x8e7052, roughness: 0.86, ...matShared }));
  const cabinWallMat = trackMat(
    createStylizedMaterial({ baseColor: 0xdfd3ba, roughness: 0.78, ...matShared }),
  );
  const cabinTrimMat = trackMat(
    createStylizedMaterial({ baseColor: 0x364750, roughness: 0.82, ...matShared }),
  );
  const roofMat = trackMat(createStylizedMaterial({ baseColor: 0x26353e, roughness: 0.86, ...matShared }));
  const darkIronMat = trackMat(
    createStylizedMaterial({ baseColor: 0x1c262b, roughness: 0.68, metalness: 0.25, ...matShared }),
  );
  const crateMat = trackMat(createStylizedMaterial({ baseColor: 0x9c7c56, roughness: 0.86, ...matShared }));
  const slickerMat = trackMat(createStylizedMaterial({ baseColor: 0xc8892b, roughness: 0.76, ...matShared }));

  const { lowerGeo, stripeGeo, upperGeo, gunwaleGeo, deckGeo } = buildHullParts();
  for (const [geo, mat] of [
    [lowerGeo, lowerHullMat],
    [stripeGeo, stripeMat],
    [upperGeo, upperHullMat],
    [gunwaleGeo, gunwaleMat],
    [deckGeo, deckMat],
  ] as const) {
    const m = new Mesh(trackGeo(geo), mat);
    m.castShadow = true;
    m.receiveShadow = true;
    boatGroup.add(m);
  }

  // Bow stempost + foredeck cargo hatch coaming & tarp
  const stempost = new Mesh(trackGeo(new BoxGeometry(0.08, 0.36, 0.055)), gunwaleMat);
  stempost.position.set(1.01, 0.42, 0);
  stempost.rotation.z = -0.34;
  stempost.castShadow = true;
  boatGroup.add(stempost);

  const hatchFrame = new Mesh(trackGeo(new BoxGeometry(0.28, 0.09, 0.3)), gunwaleMat);
  hatchFrame.position.set(0.38, 0.28, 0);
  hatchFrame.castShadow = true;
  hatchFrame.receiveShadow = true;
  boatGroup.add(hatchFrame);

  const hatchLid = new Mesh(trackGeo(new BoxGeometry(0.24, 0.04, 0.26)), cabinTrimMat);
  hatchLid.position.set(0.38, 0.335, 0);
  hatchLid.castShadow = true;
  boatGroup.add(hatchLid);

  // Sloped wheelhouse with overhanging roof, mullions, framed glowing windows & smokestack
  const wheelhouse = new Group();
  wheelhouse.position.set(-0.2, 0.21, 0);
  boatGroup.add(wheelhouse);

  const cabBase = new Mesh(trackGeo(new BoxGeometry(0.46, 0.16, 0.46)), cabinTrimMat);
  cabBase.position.y = 0.08;
  cabBase.castShadow = true;
  cabBase.receiveShadow = true;
  wheelhouse.add(cabBase);

  const cabUpper = new Mesh(trackGeo(new BoxGeometry(0.42, 0.25, 0.43)), cabinWallMat);
  cabUpper.position.set(-0.01, 0.285, 0);
  cabUpper.castShadow = true;
  cabUpper.receiveShadow = true;
  wheelhouse.add(cabUpper);

  const cabRoof = new Mesh(trackGeo(new BoxGeometry(0.54, 0.06, 0.54)), roofMat);
  cabRoof.position.set(-0.02, 0.43, 0);
  cabRoof.rotation.z = -0.06;
  cabRoof.castShadow = true;
  wheelhouse.add(cabRoof);

  const roofRim = new Mesh(trackGeo(new BoxGeometry(0.56, 0.025, 0.56)), gunwaleMat);
  roofRim.position.set(-0.02, 0.405, 0);
  roofRim.rotation.z = -0.06;
  wheelhouse.add(roofRim);

  // Warm MRT-emissive wheelhouse windows (front, port, starboard)
  const dayLampFade = clamp(
    float(1).sub(clamp(uDay.sub(0.38).div(0.42), float(0), float(1))),
    float(0),
    float(1),
  );
  const cabinWindowMat = trackMat(new MeshBasicNodeMaterial({ color: 0xf3a73c }));
  const cabinWinGlow = uLampColor.mul(uLampPower).mul(dayLampFade);
  cabinWindowMat.colorNode = mix(vec3(0.14, 0.23, 0.27), cabinWinGlow, dayLampFade);
  cabinWindowMat.mrtNode = mrt({ emissive: cabinWinGlow });

  const sideWinGeo = trackGeo(new PlaneGeometry(0.24, 0.13));
  const winStbd = new Mesh(sideWinGeo, cabinWindowMat);
  winStbd.position.set(-0.01, 0.3, 0.218);
  wheelhouse.add(winStbd);

  const winPort = new Mesh(sideWinGeo, cabinWindowMat);
  winPort.rotation.y = Math.PI;
  winPort.position.set(-0.01, 0.3, -0.218);
  wheelhouse.add(winPort);

  const frontWin = new Mesh(trackGeo(new PlaneGeometry(0.26, 0.12)), cabinWindowMat);
  frontWin.rotation.y = Math.PI / 2;
  frontWin.position.set(0.203, 0.3, 0);
  wheelhouse.add(frontWin);

  // Wheelhouse window mullions
  const mullionGeo = trackGeo(new BoxGeometry(0.025, 0.15, 0.45));
  const mullion = new Mesh(mullionGeo, gunwaleMat);
  mullion.position.set(-0.01, 0.3, 0);
  wheelhouse.add(mullion);

  // Exhaust smokestack behind the wheelhouse
  const funnel = new Mesh(trackGeo(new CylinderGeometry(0.068, 0.08, 0.55, 8)), darkIronMat);
  funnel.position.set(-0.31, 0.43, -0.1);
  funnel.rotation.z = 0.08;
  funnel.castShadow = true;
  wheelhouse.add(funnel);

  const funnelRim = new Mesh(trackGeo(new CylinderGeometry(0.078, 0.075, 0.06, 8)), upperHullMat);
  funnelRim.position.set(-0.33, 0.65, -0.1);
  funnelRim.rotation.z = 0.08;
  wheelhouse.add(funnelRim);

  // Aft wooden fish crate & stern winch
  const fishCrate = new Mesh(trackGeo(new BoxGeometry(0.2, 0.12, 0.16)), crateMat);
  fishCrate.position.set(-0.6, 0.27, -0.15);
  fishCrate.rotation.y = 0.18;
  fishCrate.castShadow = true;
  boatGroup.add(fishCrate);

  const winchDrum = new Mesh(trackGeo(new CylinderGeometry(0.055, 0.055, 0.14, 8)), darkIronMat);
  winchDrum.rotation.x = Math.PI / 2;
  winchDrum.position.set(-0.56, 0.27, 0.14);
  winchDrum.castShadow = true;
  boatGroup.add(winchDrum);

  // Mast, crosstree, derrick boom, stay rigging, milestone pennant & swinging brass lantern
  const mast = new Mesh(trackGeo(new CylinderGeometry(0.022, 0.036, 0.94, 8)), gunwaleMat);
  mast.position.set(-0.18, 0.96, 0);
  mast.castShadow = true;
  boatGroup.add(mast);

  const crosstree = new Mesh(trackGeo(new BoxGeometry(0.03, 0.025, 0.26)), gunwaleMat);
  crosstree.position.set(-0.18, 1.16, 0);
  boatGroup.add(crosstree);

  // Hang the lamp from the actual tip, even when the spar's rake changes.
  const boomLength = 0.48;
  const rake = 0.2;
  const boom = new Mesh(trackGeo(new CylinderGeometry(0.015, 0.018, boomLength, 7)), gunwaleMat);
  boom.rotation.z = Math.PI / 2 - rake;
  const reach = boomLength * Math.cos(rake);
  const rise = boomLength * Math.sin(rake);
  boom.position.set(mast.position.x - reach / 2, 1.2 + rise / 2, 0);
  boom.castShadow = true;
  boatGroup.add(boom);

  const stayGeo = trackGeo(new CylinderGeometry(0.006, 0.006, 1.38, 5));
  const forestay = new Mesh(stayGeo, darkIronMat);
  forestay.position.set(0.38, 0.98, 0);
  forestay.rotation.z = Math.PI / 2 - 0.68;
  boatGroup.add(forestay);

  const lanternPivot = new Group();
  lanternPivot.position.set(mast.position.x - reach, 1.2 + rise, 0);
  boatGroup.add(lanternPivot);

  const lanternChain = new Mesh(trackGeo(new CylinderGeometry(0.006, 0.006, 0.12, 5)), darkIronMat);
  lanternChain.position.y = -0.06;
  lanternPivot.add(lanternChain);

  const lanternCap = new Mesh(trackGeo(new ConeGeometry(0.068, 0.05, 6)), darkIronMat);
  lanternCap.position.y = -0.11;
  lanternPivot.add(lanternCap);

  const lanternBulbMat = trackMat(new MeshBasicNodeMaterial({ color: 0xf3a73c }));
  const bulbGlow = uLampColor.mul(uLampPower).mul(1.35).mul(dayLampFade);
  lanternBulbMat.colorNode = mix(vec3(0.24, 0.3, 0.32), bulbGlow, dayLampFade);
  lanternBulbMat.mrtNode = mrt({ emissive: bulbGlow });
  const lanternBulb = new Mesh(trackGeo(new OctahedronGeometry(0.065, 0)), lanternBulbMat);
  lanternBulb.position.y = -0.16;
  lanternPivot.add(lanternBulb);

  const pennantMat = trackMat(
    new MeshStandardNodeMaterial({ color: 0xd98a3c, roughness: 0.7, side: DoubleSide }),
  );
  const pennant = new Mesh(trackGeo(new ConeGeometry(0.068, 0.28, 3)), pennantMat);
  pennant.rotation.z = Math.PI / 2;
  pennant.position.set(-0.31, 1.39, 0);
  pennant.visible = sentCount >= 1;
  boatGroup.add(pennant);

  // Stylized rain-slicker captain silhouette with sou'wester hat + curved fishing rod
  const fisherBody = new Mesh(trackGeo(new CylinderGeometry(0.058, 0.092, 0.28, 8)), slickerMat);
  fisherBody.position.set(0.28, 0.36, 0.08);
  fisherBody.castShadow = true;
  boatGroup.add(fisherBody);

  const fisherHead = new Mesh(trackGeo(new OctahedronGeometry(0.062, 1)), gunwaleMat);
  fisherHead.position.set(0.28, 0.53, 0.08);
  fisherHead.castShadow = true;
  boatGroup.add(fisherHead);

  const hatBrim = new Mesh(trackGeo(new CylinderGeometry(0.09, 0.11, 0.02, 8)), slickerMat);
  hatBrim.position.set(0.27, 0.575, 0.08);
  hatBrim.rotation.z = 0.12;
  boatGroup.add(hatBrim);

  const hatCrown = new Mesh(trackGeo(new ConeGeometry(0.065, 0.065, 8)), slickerMat);
  hatCrown.position.set(0.265, 0.61, 0.08);
  hatCrown.rotation.z = 0.12;
  boatGroup.add(hatCrown);

  const rodTipLocal = new Vector3(1.06, 0.78, 0);
  const rodCurve = new CatmullRomCurve3([
    new Vector3(0.32, 0.39, 0.08),
    new Vector3(0.68, 0.62, 0.03),
    rodTipLocal.clone(),
  ]);
  const rodMesh = new Mesh(trackGeo(new TubeGeometry(rodCurve, 10, 0.012, 6, false)), darkIronMat);
  rodMesh.castShadow = true;
  boatGroup.add(rodMesh);

  // Paired tyre fenders tied over the rubbing strake, and a raised bow rail.
  for (const side of [-1, 1]) {
    for (const [x, width, rail] of [
      [-0.45, 0.42, 0.33],
      [0.08, 0.44, 0.35],
      [0.5, 0.32, 0.41],
    ]) {
      const tyre = new Mesh(trackGeo(new TorusGeometry(0.074, 0.028, 6, 12)), darkIronMat);
      tyre.position.set(x, rail - 0.09, side * (width + 0.014));
      tyre.rotation.y = side * (x > 0.3 ? 0.38 : -0.1);
      boatGroup.add(tyre);
      const tie = new Mesh(trackGeo(new BoxGeometry(0.022, 0.085, 0.055)), deckMat);
      tie.position.set(x, rail, side * width);
      boatGroup.add(tie);
    }
    const posts = HULL_STATIONS.slice(2, 5).map(({ x, railY, halfW }) => {
      const post = new Mesh(trackGeo(new CylinderGeometry(0.01, 0.012, 0.14, 5)), cabinTrimMat);
      post.position.set(x, railY + 0.064, side * (halfW - 0.025));
      boatGroup.add(post);
      return new Vector3(x, railY + 0.13, post.position.z);
    });
    posts.push(new Vector3(1.04, 0.59, 0));
    boatGroup.add(new Mesh(trackGeo(new TubeGeometry(new CatmullRomCurve3(posts), 10, 0.014, 5)), stripeMat));
  }

  // Bake fixed, indexed fittings into boat space once. Keep flat hull panels, the
  // swinging lamp and the independently toggled pennant on their original paths.
  boatGroup.updateMatrixWorld(true);
  const batches = new Map<Mesh['material'], Mesh[]>();
  for (const part of [...boatGroup.children, ...wheelhouse.children]) {
    if (!(part instanceof Mesh) || part === pennant || !part.geometry.index) continue;
    const batch = batches.get(part.material) ?? [];
    batch.push(part);
    batches.set(part.material, batch);
  }
  for (const [material, parts] of batches) {
    if (parts.length < 2) continue;
    const pieces = parts.map((part) => part.geometry.clone().applyMatrix4(part.matrixWorld));
    const merged = mergeGeometries(pieces);
    for (const piece of pieces) piece.dispose();
    if (!merged) continue;
    const batch = new Mesh(trackGeo(merged), material);
    batch.castShadow = parts.some((part) => part.castShadow);
    batch.receiveShadow = parts.some((part) => part.receiveShadow);
    for (const part of parts) {
      part.removeFromParent();
      const index = geos.indexOf(part.geometry);
      if (index !== -1) {
        geos.splice(index, 1);
        part.geometry.dispose();
      }
    }
    boatGroup.add(batch);
  }

  return {
    boatGroup,
    lanternPivot,
    pennant,
    rodTipLocal,
    geos,
    mats,
  };
}
