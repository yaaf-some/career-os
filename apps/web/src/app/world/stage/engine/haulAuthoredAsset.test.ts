import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readKit } from '../pipelineGlb';

describe('private receiving asset actual runtime loader', () => {
  it('decodes six exact neutral meshes with finite positions, normals and complete UVs', async () => {
    const bytes = readFileSync('public/models/receiving.2c163ddef3af.glb');
    const kit = await readKit(Uint8Array.from(bytes).buffer);
    expect(kit.primitives.map((p) => p.name).sort()).toEqual([
      'haul_bench',
      'haul_cradle',
      'haul_grade_60',
      'haul_grade_70',
      'haul_grade_80',
      'haul_grade_90',
    ]);
    expect(kit.image?.mimeType).toBe('image/webp');
    expect(kit.primitives.reduce((sum, p) => sum + p.index.length / 3, 0)).toBe(13776);
    for (const p of kit.primitives) {
      expect(p.position.every(Number.isFinite)).toBe(true);
      expect(p.normal.every(Number.isFinite)).toBe(true);
      expect(p.uv.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true);
      expect(p.uv.length).toBe((p.position.length / 3) * 2);
    }
  });
});
