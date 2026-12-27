import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { uniform } from 'three/tsl';
import { BufferGeometry, Color, Group, Texture, Vector3 } from 'three/webgpu';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readKit } from '../pipelineGlb';
import { createAuthoredHaul, loadAuthoredHaul, prepareAuthoredHaul } from '../shaders/haulAuthored';
import { SceneAssetPool } from './sceneAssetPool';

const bytes = () => Uint8Array.from(readFileSync('public/models/receiving.2c163ddef3af.glb'));
const source = (payload: Uint8Array<ArrayBuffer>) =>
  new SceneAssetPool(vi.fn(async () => new Response(payload)));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
describe('receiving asset verified source and native texture ownership', () => {
  it('verified CPU decode uses exact manifest-sized bytes, allocates no native atlas before renderer admission', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const decode = vi.fn();
    vi.stubGlobal('createImageBitmap', decode);
    const pool = source(bytes());
    const kit = await loadAuthoredHaul(undefined, pool);
    expect(kit.primitives).toHaveLength(6);
    expect(pool.inspect()).toEqual({ sources: 1, leases: 0, bytes: 265624 });
    expect(decode).not.toHaveBeenCalled();
    pool.dispose();
    expect(pool.inspect()).toEqual({ sources: 0, leases: 0, bytes: 0 });
  });
  it('rejects same-length wrong but independently decodable valid GLB before bitmap creation', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const decode = vi.fn();
    vi.stubGlobal('createImageBitmap', decode);
    const payload = bytes();
    const txt = Buffer.from(payload);
    const index = txt.indexOf('haul_grade_60');
    expect(index).toBeGreaterThan(0);
    payload[index + 11] = 55; // '7' instead of '6' name
    expect((await readKit(payload.buffer)).primitives.length).toBe(6);
    const pool = source(payload);
    await expect(loadAuthoredHaul(undefined, pool)).rejects.toThrow(/digest mismatch/);
    expect(decode).not.toHaveBeenCalled();
    expect(pool.inspect()).toEqual({ sources: 0, leases: 0, bytes: 0 });
    pool.dispose();
  });
  it('closes late bitmap exactly once on real aborted asynchronous preparation', async () => {
    const kit = await readKit(bytes().buffer);
    const close = vi.fn();
    let resolve!: (bitmap: ImageBitmap) => void;
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(() => new Promise<ImageBitmap>((r) => (resolve = r))),
    );
    const controller = new AbortController();
    const pending = prepareAuthoredHaul(kit, controller.signal);
    controller.abort();
    resolve({ close } as unknown as ImageBitmap);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(close).toHaveBeenCalledTimes(1);
  });
  it('rejects late bitmap after renderer loss and closes it exactly once', async () => {
    const kit = await readKit(bytes().buffer);
    const close = vi.fn();
    let resolve!: (bitmap: ImageBitmap) => void;
    let lost = false;
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(() => new Promise<ImageBitmap>((r) => (resolve = r))),
    );
    const pending = prepareAuthoredHaul(kit, undefined, () => lost);
    lost = true;
    resolve({ close } as unknown as ImageBitmap);
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(close).toHaveBeenCalledTimes(1);
  });
  it('partial rig construction retires texture and allocated meshes once, removes partial attachment', async () => {
    const kit = await readKit(bytes().buffer);
    const close = vi.fn();
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => ({ close })),
    );
    const prepared = await prepareAuthoredHaul({
      ...kit,
      primitives: kit.primitives.filter((p) => p.name !== 'haul_cradle'),
    });
    const texDispose = vi.spyOn(prepared.atlas, 'dispose'),
      geometryDispose = vi.spyOn(BufferGeometry.prototype, 'dispose');
    const group = new Group();
    const other = new Group();
    other.name = 'unchanged sibling';
    group.add(other);
    const brushTex = new Texture();
    expect(() =>
      createAuthoredHaul(
        {
          uLampColor: uniform(new Color(0xffffff)),
          uLampPower: uniform(1),
          uDay: uniform(0.5),
          uSunDir: uniform(new Vector3(0, 1, 0)),
          uSkyHor: uniform(new Color(0x668899)),
          brushTex,
        },
        prepared,
        group,
      ),
    ).toThrow(/Missing authored mesh haul_cradle/);
    prepared.dispose();
    expect(close).toHaveBeenCalledTimes(1);
    expect(texDispose).toHaveBeenCalledTimes(1);
    expect(geometryDispose).toHaveBeenCalledTimes(5);
    expect(group.children).toEqual([other]);
    brushTex.dispose();
  });
});
