import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { BufferGeometry, Float32BufferAttribute } from 'three/webgpu';
import { describe, expect, it } from 'vitest';
import { SHORE_FOAM } from './oceanLook';
import { buildSeaNoiseLutData } from './oceanLuts';
import { smoothRockNormals } from './rockNormals';

describe('water surface look contracts', () => {
  it('has genuine foam gaps in the sea-noise field and keeps a cap on calm shore foam', () => {
    const noise = buildSeaNoiseLutData(256);
    const { breakLow, breakHigh, minPulse, pulseRange } = SHORE_FOAM;
    const shape = (n: number) => {
      const v = Math.max(0, Math.min(1, (n - breakLow) / (breakHigh - breakLow)));
      return v * v * (3 - 2 * v);
    };
    let gaps = 0;
    let patches = 0;
    for (let i = 0; i < noise.length; i += 4) {
      // Representative independent samples from the same production LUT channels.
      const v = shape((noise[i] * 0.55 + noise[i + 1] * 0.6) / 255);
      if (v === 0) gaps++;
      if (v > 0.5) patches++;
    }
    expect(gaps).toBeGreaterThan((noise.length / 4) * 0.1);
    expect(patches).toBeGreaterThan((noise.length / 4) * 0.1);
    expect(minPulse + pulseRange).toBeLessThan(0.8);
    const shader = readFileSync(resolve('src/app/world/stage/shaders/oceanMaterial.ts'), 'utf8');
    expect(shader).toContain('const cleanShore = shoreMask.mul(foamBreak).mul(shorePulse)');
  });
});

describe('crease-aware terrain lighting', () => {
  it('shares normals across a shallow crease, keeps a hard ledge split, and leaves topology intact', () => {
    const angle = Math.PI / 12;
    const geo = new BufferGeometry();
    try {
      // Two nearly coplanar faces facing +z, and one perpendicular face facing +y.
      const points = new Float32Array([
        0,
        0,
        0,
        1,
        0,
        0,
        0,
        1,
        0,
        0,
        0,
        0,
        1,
        0,
        0,
        0,
        Math.cos(angle),
        Math.sin(angle),
        0,
        0,
        0,
        0,
        0,
        1,
        1,
        0,
        0,
      ]);
      geo.setAttribute('position', new Float32BufferAttribute(points, 3));
      geo.computeVertexNormals();
      smoothRockNormals(geo);
      const normals = geo.getAttribute('normal');
      expect(normals.getY(0)).toBeCloseTo(normals.getY(3), 6);
      expect(normals.getZ(0)).toBeCloseTo(normals.getZ(3), 6);
      expect(normals.getY(0)).toBeLessThan(-0.01);
      expect(normals.getY(6)).toBeCloseTo(1, 6);
      expect(normals.getZ(6)).toBeCloseTo(0, 6);
      expect(geo.index).toBeNull();
      expect(Array.from(geo.getAttribute('position').array)).toEqual(Array.from(points));
    } finally {
      geo.dispose();
    }
  });
});
