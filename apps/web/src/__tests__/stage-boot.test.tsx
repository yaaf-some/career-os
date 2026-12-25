/** What arrives while the 3D scene is still starting must reach it, or the water has no fishing spots. */
import { cleanup, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { SceneOptions } from '@/app/world/stage/boatScene';
import { job, openApp } from './harness';

const boot = vi.hoisted(() => ({
  start: vi.fn<(host: HTMLElement, opts: SceneOptions) => Promise<unknown>>(),
}));
vi.mock('@/app/world/stage/boatScene', () => ({ startBoatScene: boot.start }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

it('hands the started scene the jobs that loaded while it was starting', async () => {
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { gpu: {} }));
  const scene = new Proxy({ backend: 'webgl2' } as Record<string, unknown>, {
    get: (target, key: string) => {
      if (key === 'then') return undefined;
      target[key] ??= vi.fn();
      return target[key];
    },
  });
  let started = (_: unknown) => {};
  boot.start.mockReturnValue(
    new Promise((resolve) => {
      started = resolve;
    }),
  );
  let loaded = (_: { jobs: ReturnType<typeof job>[]; total: number }) => {};
  const jobs = new Promise<{ jobs: ReturnType<typeof job>[]; total: number }>((resolve) => {
    loaded = resolve;
  });

  await openApp('/?wheelhouse=sea', { jobs });
  await waitFor(() => expect(boot.start).toHaveBeenCalled());
  expect(boot.start.mock.calls[0][1].buoys).toEqual([]);

  loaded({ jobs: [job({ id: 'late', matchScore: 70 })], total: 1 });
  await waitFor(() => expect(document.querySelector('.wl-fish-spot')).not.toBeNull());
  started(scene);

  await waitFor(() => expect(scene.setBuoys).toHaveBeenCalledWith([expect.objectContaining({ id: 'late' })]));
});
