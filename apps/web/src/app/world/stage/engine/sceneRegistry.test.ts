import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import manifest from '@career-os/assets/manifest.json';
import {
  BoxGeometry,
  Mesh,
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  Raycaster,
  Scene,
  Vector3,
} from 'three/webgpu';
import { expect, it, vi } from 'vitest';
import { createDetailLocationView } from '../shaders/detailLocationView';
import { buildDetailLocation } from '../shaders/landmarks';
import { WATCH_LOCATION } from './detailLocations';
import { type SceneComponent, SceneRegistry } from './sceneRegistry';

it('data-only location reuses actual authored kit/anchor/LOD, native hit, disable and teardown', async () => {
  const file = manifest.assets.lastwatch.export.file.split('/').pop();
  if (!file) throw Error('missing lastwatch manifest file');
  const bytes = Uint8Array.from(readFileSync(resolve('public/models', file)));
  const location = {
    ...WATCH_LOCATION,
    id: 'third-location-fixture',
    yaw: Math.PI / 2,
    scale: 0.83,
    beacon: false,
  };
  const model = await buildDetailLocation(bytes, location),
    scene = new Scene();
  const paint = new MeshStandardNodeMaterial(),
    glow = new MeshBasicNodeMaterial();
  const view = createDetailLocationView(model, { x: 12, height: 2, z: -8 }, location, paint, glow);
  const registry = new SceneRegistry(),
    attach = vi.fn(() => {
      scene.add(view.group);
      view.group.updateWorldMatrix(true, true);
    }),
    detach = vi.fn(() => view.group.removeFromParent()),
    dispose = vi.fn(() => view.dispose());
  registry.register(location.id, async () => ({ attach, detach, dispose }));
  expect(() => registry.register(location.id, async () => ({ attach, detach, dispose }))).toThrow(
    /already registered/,
  );
  await registry.enable(location.id);
  await registry.enable(location.id);
  expect(attach).toHaveBeenCalledTimes(1);
  expect(view.group.name).toBe(location.id);
  if (!model.beacon) throw Error('missing actual beacon');
  const anchor = new Vector3(...model.beacon).applyMatrix4(view.group.matrixWorld);
  expect(view.beacon()?.distanceTo(anchor)).toBeLessThan(1e-10);
  // Shoot a native ray against a real rendered triangle, not an anchor sphere or overlay.
  const pos = view.body.geometry.getAttribute('position'),
    idx = view.body.geometry.index;
  if (!idx) throw Error('missing actual indexed geometry');
  const a = new Vector3().fromBufferAttribute(pos, idx.getX(0)).applyMatrix4(view.body.matrixWorld),
    b = new Vector3().fromBufferAttribute(pos, idx.getX(1)).applyMatrix4(view.body.matrixWorld),
    c = new Vector3().fromBufferAttribute(pos, idx.getX(2)).applyMatrix4(view.body.matrixWorld);
  const center = a.clone().add(b).add(c).divideScalar(3),
    normal = b.clone().sub(a).cross(c.clone().sub(a)).normalize();
  expect(normal.length()).toBeCloseTo(1);
  const ray = new Raycaster(center.clone().addScaledVector(normal, 2), normal.clone().negate());
  const hit = () => ray.intersectObjects(scene.children, true)[0]?.object;
  expect(hit()).toBeDefined();
  const occluder = new Mesh(new BoxGeometry(0.2, 0.2, 0.2), paint);
  occluder.position.copy(ray.ray.origin).addScaledVector(ray.ray.direction, 0.25);
  scene.add(occluder);
  scene.updateMatrixWorld(true);
  expect(hit()).toBe(occluder);
  scene.remove(occluder);
  occluder.geometry.dispose();
  registry.disable(location.id);
  expect(hit()).toBeUndefined();
  expect(detach).toHaveBeenCalledTimes(1);
  expect(dispose).not.toHaveBeenCalled();
  await registry.enable(location.id);
  expect(hit()).toBeDefined();
  expect(attach).toHaveBeenCalledTimes(2);
  view.updateDetail(200, 5, 200);
  expect(view.body.geometry).toBe(model.far.paint);
  view.updateDetail(12, 2, -8);
  expect(view.body.geometry).toBe(model.paint);
  const disposed = [model.paint, model.glow, model.far.paint, model.far.glow].map((g) =>
    vi.spyOn(g, 'dispose'),
  );
  registry.dispose();
  registry.dispose();
  expect(dispose).toHaveBeenCalledTimes(1);
  for (const spy of disposed) expect(spy).toHaveBeenCalledTimes(1);
  expect(scene.children).toHaveLength(0);
  paint.dispose();
  glow.dispose();
});

it('disabled pending generation stays warm, release rejects stale attachment and disposes it once', async () => {
  const registry = new SceneRegistry();
  let resolve!: (c: SceneComponent) => void;
  const old = { attach: vi.fn(), detach: vi.fn(), dispose: vi.fn() };
  registry.register(
    'old',
    () =>
      new Promise((r) => {
        resolve = r;
      }),
  );
  const pending = registry.enable('old');
  await Promise.resolve();
  registry.disable('old');
  resolve(old);
  await pending;
  expect(old.attach).not.toHaveBeenCalled();
  await registry.enable('old');
  expect(old.attach).toHaveBeenCalledTimes(1);
  registry.release('old');
  expect(old.dispose).toHaveBeenCalledTimes(1);
  let finish!: (c: SceneComponent) => void;
  let signal!: AbortSignal;
  const stale = { attach: vi.fn(), detach: vi.fn(), dispose: vi.fn() },
    fresh = { attach: vi.fn(), detach: vi.fn(), dispose: vi.fn() };
  registry.register('same', (s) => {
    signal = s;
    return new Promise((r) => {
      finish = r;
    });
  });
  const waiting = registry.enable('same');
  await Promise.resolve();
  registry.release('same');
  expect(signal.aborted).toBe(true);
  registry.register('same', async () => fresh);
  await registry.enable('same');
  finish(stale);
  await waiting;
  expect(stale.attach).not.toHaveBeenCalled();
  expect(stale.dispose).toHaveBeenCalledTimes(1);
  expect(fresh.attach).toHaveBeenCalledTimes(1);
  registry.dispose();
  expect(fresh.detach).toHaveBeenCalledTimes(1);
  expect(fresh.dispose).toHaveBeenCalledTimes(1);
});

it('teardown exhausts every native attachment even when callbacks throw', async () => {
  const registry = new SceneRegistry(),
    scene = new Scene();
  const groups = [new Mesh(new BoxGeometry()), new Mesh(new BoxGeometry()), new Mesh(new BoxGeometry())];
  const cleaned = groups.map((mesh, i) => ({
    attach: () => scene.add(mesh),
    detach: vi.fn(() => {
      mesh.removeFromParent();
      if (i === 0) throw Error('detach failed');
    }),
    dispose: vi.fn(() => {
      mesh.geometry.dispose();
      if (i === 1) throw Error('dispose failed');
    }),
  }));
  for (const [i, component] of cleaned.entries()) {
    registry.register(String(i), async () => component);
    await registry.enable(String(i));
  }
  expect(() => registry.dispose()).toThrow();
  expect(scene.children).toHaveLength(0);
  for (const component of cleaned) {
    expect(component.detach).toHaveBeenCalledTimes(1);
    expect(component.dispose).toHaveBeenCalledTimes(1);
  }
  registry.dispose();
});

it('warm reattach failure removes the partial native object and releases it before retry', async () => {
  const registry = new SceneRegistry(),
    scene = new Scene();
  const mesh = new Mesh(new BoxGeometry()),
    fresh = new Mesh(new BoxGeometry());
  let attaches = 0,
    loads = 0;
  const dispose = vi.fn(() => {
    mesh.removeFromParent();
    mesh.geometry.dispose();
  });
  registry.register('retry', async () => {
    if (++loads === 1)
      return {
        attach: () => {
          scene.add(mesh);
          if (++attaches === 2) throw Error('reattach failed');
        },
        detach: () => mesh.removeFromParent(),
        dispose,
      };
    return {
      attach: () => scene.add(fresh),
      detach: () => fresh.removeFromParent(),
      dispose: () => fresh.geometry.dispose(),
    };
  });
  await registry.enable('retry');
  registry.disable('retry');
  await expect(Promise.resolve().then(() => registry.enable('retry'))).rejects.toThrow(
    'Scene cleanup failed',
  );
  expect(scene.children).toHaveLength(0);
  expect(dispose).toHaveBeenCalledTimes(1);
  await registry.enable('retry');
  expect(scene.children).toEqual([fresh]);
  registry.dispose();
});

it('warm re-enable followed immediately by release cannot reattach a disposed view', async () => {
  const registry = new SceneRegistry(),
    mesh = new Mesh(new BoxGeometry()),
    scene = new Scene();
  const dispose = vi.fn(() => {
    mesh.removeFromParent();
    mesh.geometry.dispose();
  });
  registry.register('warm', async () => ({
    attach: () => scene.add(mesh),
    detach: () => mesh.removeFromParent(),
    dispose,
  }));
  await registry.enable('warm');
  registry.disable('warm');
  const enabled = registry.enable('warm');
  registry.release('warm');
  await enabled;
  expect(scene.children).toHaveLength(0);
  expect(dispose).toHaveBeenCalledTimes(1);
});
