import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LEVIATHAN_URL, loadLeviathanParts } from '@/app/world/stage/shaders/leviathanGlb';

const file = resolve(__dirname, '../../public', LEVIATHAN_URL.slice(1));

afterEach(() => vi.unstubAllGlobals());

describe('leviathan model', () => {
  it('loads a head, a body segment and a tail that each fit the unit box of the old octahedron', async () => {
    const bytes = readFileSync(file);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      })),
    );
    const parts = await loadLeviathanParts();
    expect(parts).not.toBeNull();
    for (const geo of Object.values(parts ?? {})) {
      geo.computeBoundingBox();
      const box = geo.boundingBox;
      expect(box?.max.x, 'forward reach').toBeLessThanOrEqual(1.05);
      expect(box?.min.x, 'rear reach').toBeGreaterThanOrEqual(-1.05);
      expect(Math.max(box?.max.y ?? 0, -(box?.min.y ?? 0))).toBeLessThanOrEqual(1.6);
      expect(Math.max(box?.max.z ?? 0, -(box?.min.z ?? 0))).toBeLessThanOrEqual(1.1);
    }
  });

  it('answers null when the file is missing, so the octahedron chain stays', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false })),
    );
    expect(await loadLeviathanParts()).toBeNull();
  });
});
