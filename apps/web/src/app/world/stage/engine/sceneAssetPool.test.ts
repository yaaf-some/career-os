import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import manifest from '@career-os/assets/manifest.json';
import { BufferGeometry } from 'three/webgpu';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildLandmarks, loadDetailLocation, loadLandmarks } from '../shaders/landmarks';
import { loadLandscape } from '../shaders/landscapeGlb';
import { loadOutposts } from '../shaders/outpostGlb';
import { loadPois } from '../shaders/poiGlb';
import { DETAIL_LOCATIONS } from './detailLocations';
import { type SceneAssetId, SceneAssetPool } from './sceneAssetPool';

function fileName(id: SceneAssetId) {
  const file = manifest.assets[id].export.file.split('/').pop();
  if (!file) throw Error(`missing manifest file for ${id}`);
  return file;
}
const bytes = (id: SceneAssetId) => Uint8Array.from(readFileSync(resolve('public/models', fileName(id))));
const response = (id: SceneAssetId) => new Response(bytes(id).buffer);
const idOf = (url: string) => {
  const id = (Object.keys(manifest.assets) as SceneAssetId[]).find((key) => url.endsWith(fileName(key)));
  if (!id) throw Error(`unexpected model ${url}`);
  return id;
};
const fetchAssets = () => vi.fn<typeof fetch>(async (url) => response(idOf(String(url))));
beforeEach(() => vi.stubGlobal('crypto', webcrypto));
afterEach(() => vi.unstubAllGlobals());

describe('scene source leases', () => {
  it('does not allocate a partial town when the second actual kit is invalid', async () => {
    const allocation = vi.spyOn(BufferGeometry.prototype, 'computeBoundingSphere');
    try {
      await expect(buildLandmarks(bytes('bellwatch'), bytes('bellwatch'))).rejects.toThrow(
        /kitWorld: no piece/,
      );
      expect(allocation).not.toHaveBeenCalled();
    } finally {
      allocation.mockRestore();
    }
  });
  it('all current authored location loaders borrow exact real assets once per scene', async () => {
    const fetcher = fetchAssets();
    const pool = new SceneAssetPool(fetcher);
    const [towns, landscape, outposts, pois, ...details] = await Promise.all([
      loadLandmarks(pool),
      loadLandscape(pool),
      loadOutposts(pool),
      loadPois(pool),
      ...DETAIL_LOCATIONS.map((location) => loadDetailLocation(location, pool)),
    ] as const);
    expect(towns.bellwatch.triangles).toBeGreaterThan(4000);
    expect(landscape.triangles).toBeGreaterThan(0);
    expect(outposts.triangles).toBeGreaterThan(0);
    expect(pois).toHaveLength(3);
    expect(details).toHaveLength(2);
    const urls = fetcher.mock.calls.map(([url]) => String(url));
    expect(urls.length).toBe(6);
    expect(new Set(urls).size).toBe(urls.length);
    expect(pool.inspect()).toEqual({
      sources: 6,
      leases: 0,
      bytes: urls.reduce((total, url) => total + manifest.assets[idOf(url)].export.bytes, 0),
    });
    const repeat = pool.acquire('bellwatch');
    expect((await repeat.ready).byteLength).toBe(manifest.assets.bellwatch.export.bytes);
    repeat.release();
    repeat.release();
    expect(fetcher).toHaveBeenCalledTimes(6);
    for (const geo of [
      towns.bellwatch.paint,
      towns.bellwatch.glow,
      towns.millhaven.paint,
      towns.millhaven.glow,
      towns.millhaven.wheel,
      ...details.flatMap((m) => [m.paint, m.glow, m.far.paint, m.far.glow]),
    ])
      geo?.dispose();
    pool.dispose();
    pool.dispose();
    expect(pool.inspect()).toEqual({ sources: 0, leases: 0, bytes: 0 });
    expect(() => pool.acquire('bellwatch')).toThrow(/released/);
  });
  it('a truly oversized stream fails without poisoning the next verified acquisition', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(new Uint8Array(manifest.assets.bellwatch.export.bytes + 1).buffer))
      .mockImplementation(async () => response('bellwatch'));
    const pool = new SceneAssetPool(fetcher);
    const bad = pool.acquire('bellwatch');
    await expect(bad.ready).rejects.toThrow(/size mismatch/);
    bad.release();
    expect(pool.inspect()).toEqual({ sources: 0, leases: 0, bytes: 0 });
    const good = pool.acquire('bellwatch');
    await expect(good.ready).resolves.toEqual(bytes('bellwatch'));
    good.release();
    pool.dispose();
  });
  it('releasing one waiter leaves a shared pending fetch; releasing the last aborts it and a stale lease cannot publish', async () => {
    let signal: AbortSignal | null | undefined;
    let finish!: (r: Response) => void;
    const fetcher = vi.fn<typeof fetch>((_, options) => {
      signal = options?.signal;
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const pool = new SceneAssetPool(fetcher),
      a = pool.acquire('lastwatch'),
      b = pool.acquire('lastwatch');
    const deniedA = expect(a.ready).rejects.toThrow(/released|abort/i);
    const deniedB = expect(b.ready).rejects.toThrow(/released|abort/i);
    a.release();
    expect(signal?.aborted).toBe(false);
    b.release();
    expect(signal?.aborted).toBe(true);
    expect(pool.inspect().sources).toBe(0);
    // Deliberately ignore abort in the transport: late bytes still must never publish.
    finish(response('lastwatch'));
    await Promise.all([deniedA, deniedB]);
    expect(pool.inspect()).toEqual({ sources: 0, leases: 0, bytes: 0 });
    pool.dispose();
  });
  it('teardown aborts all held sources and does not return late bytes', async () => {
    let finish!: (r: Response) => void;
    let signal: AbortSignal | null | undefined;
    const pool = new SceneAssetPool((_, options) => {
      signal = options?.signal;
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    const lease = pool.acquire('sunken');
    const rejected = expect(lease.ready).rejects.toThrow(/abort/i);
    pool.dispose();
    expect(signal?.aborted).toBe(true);
    finish(response('sunken'));
    await rejected;
    lease.release();
    expect(pool.inspect()).toEqual({ sources: 0, leases: 0, bytes: 0 });
  });
});

it('concurrent and warm readers cannot mutate the verified source or each other', async () => {
  const fetcher = fetchAssets();
  const pool = new SceneAssetPool(fetcher);
  const a = pool.acquire('bellwatch'),
    b = pool.acquire('bellwatch');
  const first = await a.ready,
    second = await b.ready;
  first[0] ^= 0xff;
  expect(second).toEqual(bytes('bellwatch'));
  a.release();
  b.release();
  const warm = pool.acquire('bellwatch');
  expect(await warm.ready).toEqual(bytes('bellwatch'));
  expect(fetcher).toHaveBeenCalledTimes(1);
  warm.release();
  pool.dispose();
});
