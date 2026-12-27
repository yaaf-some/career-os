import { uniform } from 'three/tsl';
import { BackSide, Color, Group, Scene, Vector3 } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { createSkyAndBeam } from './skyAndBeams';

describe('finite analytic sky background', () => {
  it('draws opaque sky before scene objects without touching or consulting depth', () => {
    const scene = new Scene();
    const rig = createSkyAndBeam(
      scene,
      new Group(),
      uniform(new Color(0x789abc)),
      uniform(new Color(0xabcdef)),
      uniform(0),
      uniform(new Color(0xffaa66)),
      uniform(1),
      uniform(new Vector3(0, 0, 0)),
    );
    const sky = rig.skyDome;
    const material = sky.material;
    expect(Array.isArray(material)).toBe(false);
    if (Array.isArray(material)) throw Error('sky must have a single material');
    expect(sky.parent).toBe(scene);
    expect(sky.renderOrder).toBeLessThan(0);
    expect(material.transparent).toBe(false);
    expect(material.side).toBe(BackSide);
    expect(material.depthWrite).toBe(false);
    expect(material.depthTest).toBe(false);
    const starsMaterial = rig.stars.material;
    if (Array.isArray(starsMaterial)) throw Error('stars must have a single material');
    expect(starsMaterial.depthTest).toBe(true);
    expect(rig.moonMesh.renderOrder).toBe(0);
    expect(rig.sunMesh.renderOrder).toBe(0);
    for (const geometry of rig.geos) geometry.dispose();
    for (const mat of rig.mats) mat.dispose();
  });
});
