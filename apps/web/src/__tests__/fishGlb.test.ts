import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FISH_URL, loadFishGeometry } from '@/app/world/stage/shaders/fishGlb';

const file = resolve(__dirname, '../../public', FISH_URL.slice(1));

afterEach(() => vi.unstubAllGlobals());

describe('fish model', () => {
  it('loads as a flat 0.30-long fish with its nose on +X, centred on the water line', async () => {
    const bytes = readFileSync(file);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      })),
    );
    const geo = await loadFishGeometry();
    expect(geo).not.toBeNull();
    geo?.computeBoundingBox();
    const box = geo?.boundingBox;
    expect(box?.max.x).toBeGreaterThan(0.14);
    expect(box?.min.x).toBeLessThan(-0.14);
    expect(box?.min.y).toBeLessThan(0);
    expect(box?.max.y).toBeGreaterThan(0);
    expect(geo?.getAttribute('normal')).toBeDefined();
    expect((geo?.getAttribute('position').count ?? 0) / 3).toBeLessThan(300);
  });

  it('answers null when the file is missing, so the octahedron stays', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false })),
    );
    expect(await loadFishGeometry()).toBeNull();
  });
});
