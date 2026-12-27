import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { PerspectiveCamera, Vector3 } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FOLIO_ANCHORS, FOLIO_ORIGIN, loadHaulFolio } from '../shaders/haulFolio';
import { paperTransform } from './folioProjection';
import { SceneAssetPool } from './sceneAssetPool';

const bytes = () => Uint8Array.from(readFileSync('public/models/receiving-folio.b00de95da3a1.glb'));
afterEach(() => vi.unstubAllGlobals());
describe('physical folio asset and view', () => {
  it('decodes the exact manifest-bounded seven neutral model nodes, no mesh fonts', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const pool = new SceneAssetPool(vi.fn(async () => new Response(bytes())));
    const kit = await loadHaulFolio(undefined, pool);
    expect(kit.primitives.map((p) => p.name).sort()).toEqual([
      'folio_body',
      'folio_clip',
      'folio_keep',
      'folio_paper',
      'folio_release',
      'folio_return',
      'folio_stamp',
    ]);
    expect(kit.primitives.reduce((n, p) => n + p.index.length / 3, 0)).toBe(10848);
    expect(kit.image?.mimeType).toBe('image/webp');
    expect(pool.inspect()).toEqual({ sources: 1, leases: 0, bytes: 188572 });
    pool.dispose();
  });
  it('actual close camera fits every physical action and paper anchor at 390,402,1440,1920', () => {
    for (const [w, h] of [
      [390, 844],
      [402, 874],
      [1440, 900],
      [1920, 1080],
    ]) {
      const camera = new PerspectiveCamera(51, w / h, 0.1, 100);
      camera.position.set(0.78, 2.04, -1.38);
      camera.lookAt(0.78, 1.145, -1.908);
      camera.updateMatrixWorld();
      const project = (p: readonly [number, number, number]) => {
        const v = new Vector3(...p).add(FOLIO_ORIGIN).project(camera);
        return { x: ((v.x + 1) * w) / 2, y: ((1 - v.y) * h) / 2 };
      };
      const [a, b, c, d] = FOLIO_ANCHORS.paper.map(project);
      for (const p of [
        a,
        b,
        c,
        d,
        project(FOLIO_ANCHORS.keep),
        project(FOLIO_ANCHORS.release),
        project(FOLIO_ANCHORS.putBack),
      ]) {
        expect(p.x).toBeGreaterThan(18);
        expect(p.x).toBeLessThan(w - 18);
        expect(p.y).toBeGreaterThan(18);
        expect(p.y).toBeLessThan(h - 18);
      }
      expect(paperTransform([a, b, c, d])).not.toBeNull();
    }
  });
});
