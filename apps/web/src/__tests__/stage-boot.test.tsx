/** What arrives while the 3D scene is still starting must reach it, or the water has no fishing spots. */
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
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

it('ignores a superseded dock boot when Cast off starts a new scene', async () => {
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { gpu: {} }));
  boot.start.mockClear();
  const resolves: ((scene: unknown) => void)[] = [];
  boot.start.mockImplementation(
    () =>
      new Promise((resolve) => {
        resolves.push(resolve);
      }),
  );
  await openApp('/', { jobs: { jobs: [], total: 0 } });
  await waitFor(() => expect(boot.start).toHaveBeenCalledTimes(1));
  const old = boot.start.mock.calls[0][1];
  fireEvent.click(await screen.findByRole('button', { name: 'Menu' }));
  fireEvent.click(
    within(screen.getByRole('dialog', { name: 'Menu' })).getByRole('button', { name: 'Cast off' }),
  );
  await waitFor(() => expect(boot.start).toHaveBeenCalledTimes(2));
  const stage = document.querySelector('main.wl')!;
  const disposed = vi.fn();
  act(() => {
    old.onShown();
    resolves[0]({ dispose: disposed });
  });
  await waitFor(() => expect(disposed).toHaveBeenCalled());
  expect(stage.getAttribute('data-dock')).toBeNull();
  expect(stage.getAttribute('data-shown')).toBe('fallback');
  act(() => boot.start.mock.calls[1][1].onShown());
  expect(stage.getAttribute('data-shown')).toBe('live');
});

it.each([false, true])(
  'a recovered wharf waits for both first frame and installed route (earlyPaint=%s)',
  async (earlyPaint) => {
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { gpu: {} }));
    boot.start.mockClear();
    const methods = (dockAvailable: boolean) =>
      new Proxy(
        { backend: 'webgl2', dockAvailable, returnHome: vi.fn(() => true) } as Record<string, unknown>,
        {
          get(target, key: string) {
            if (key === 'then') return undefined;
            target[key] ??= vi.fn();
            return target[key];
          },
        },
      );
    const first = methods(false);
    const second = methods(true);
    let finish = (_: unknown) => {};
    boot.start.mockImplementationOnce(async (_host, opts) => {
      opts.onShown();
      return first;
    });
    boot.start.mockImplementationOnce((_host, opts) => {
      if (earlyPaint) opts.onShown();
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    await openApp('/?wheelhouse=sea', { jobs: { jobs: [], total: 0 } });
    await waitFor(() => expect(boot.start).toHaveBeenCalledTimes(1));
    const stage = document.querySelector('main.wl')!;
    await waitFor(() => expect(stage.getAttribute('data-shown')).toBe('live'));
    fireEvent.click(await screen.findByRole('button', { name: 'Menu' }));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Menu' })).getByRole('button', { name: 'Wheelhouse' }),
    );
    await waitFor(() => expect(boot.start).toHaveBeenCalledTimes(2));
    expect(boot.start.mock.calls[1][1]).toMatchObject({ dockMode: false, recoverFromSea: true });
    expect(stage.getAttribute('data-shown')).toBe('fallback');
    await act(async () => finish(second));
    await waitFor(() => expect(second.returnHome).toHaveBeenCalledTimes(1));
    if (!earlyPaint) {
      expect(stage.getAttribute('data-shown')).toBe('fallback');
      act(() => boot.start.mock.calls[1][1].onShown());
    }
    await waitFor(() => expect(stage.getAttribute('data-shown')).toBe('live'));
    expect(stage.getAttribute('data-dock')).toBeNull();
  },
);

async function deferredFishingApproach() {
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { gpu: {} }));
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
  boot.start.mockClear();
  const scene = new Proxy({ backend: 'webgl2' } as Record<string, unknown>, {
    get(target, key: string) {
      if (key === 'then') return undefined;
      target[key] ??= vi.fn();
      return target[key];
    },
  });
  boot.start.mockImplementation(async (_host, opts) => {
    opts.onShown();
    return scene;
  });
  const roles = [job({ id: 'first', matchScore: 92 }), job({ id: 'second', matchScore: 76 })];
  let deliver = (_: { jobs: typeof roles; total: number }) => {};
  const jobs = new Promise<{ jobs: typeof roles; total: number }>((resolve) => {
    deliver = resolve;
  });
  await openApp('/?wheelhouse=sea', { jobs });
  await waitFor(() => expect(boot.start).toHaveBeenCalledTimes(1));
  await act(async () => deliver({ jobs: roles, total: roles.length }));
  await waitFor(() =>
    expect(scene.setBuoys).toHaveBeenCalledWith(
      expect.arrayContaining([
        expect.objectContaining({ id: 'first' }),
        expect.objectContaining({ id: 'second' }),
      ]),
    ),
  );
  const options = boot.start.mock.calls[0][1];
  const buoys = vi.mocked(scene.setBuoys as (buoys: NonNullable<SceneOptions['buoys']>) => void).mock
    .lastCall?.[0];
  if (!buoys || buoys.length !== 2 || !options.onBoatUpdate || !options.initialBoat)
    throw Error('scene fixture incomplete');
  const pose = options.initialBoat;
  const moveRaw = (target: { x: number; z: number }) =>
    options.onBoatUpdate?.({ ...pose, x: target.x, z: target.z });
  const move = (target: { x: number; z: number }) => act(() => moveRaw(target));
  move({ x: 0, z: 10 });
  const first = document.querySelector('.wl-fish-spot[data-slot="0"]');
  const second = document.querySelector('.wl-fish-spot[data-slot="1"]');
  if (!first || !second) throw Error('missing projected floats');
  return { scene, buoys, move, moveRaw, first, second };
}

it('commits only the latest deferred fishing approach, and never reopens it on late position updates', async () => {
  const { scene, buoys, move, first, second } = await deferredFishingApproach();
  fireEvent.click(first);
  expect(scene.setAutoTarget).toHaveBeenLastCalledWith({ x: buoys[0].x, z: buoys[0].z });
  fireEvent.click(second);
  expect(scene.setAutoTarget).toHaveBeenLastCalledWith({ x: buoys[1].x, z: buoys[1].z });
  move(buoys[0]);
  expect(screen.queryByRole('dialog', { name: 'Fishing line' })).toBeNull();
  move(buoys[1]);
  const ring = await screen.findByRole('dialog', { name: 'Fishing line' });
  expect(scene.setCastLine).toHaveBeenLastCalledWith('second');
  move(buoys[1]);
  expect(
    vi.mocked(scene.setCastLine as (id: string | null) => void).mock.calls.filter(([id]) => id === 'second'),
  ).toHaveLength(1);
  fireEvent.click(within(ring).getByRole('button', { name: 'Hang back' }));
  move(buoys[1]);
  expect(screen.queryByRole('dialog', { name: 'Fishing line' })).toBeNull();
});

it('direct Logbook cancels a deferred cast before residual movement reaches the float', async () => {
  const { scene, buoys, move, first } = await deferredFishingApproach();
  fireEvent.click(first);
  expect(scene.setAutoTarget).toHaveBeenLastCalledWith({ x: buoys[0].x, z: buoys[0].z });
  fireEvent.click(await screen.findByRole('button', { name: 'Menu' }));
  fireEvent.click(
    within(screen.getByRole('dialog', { name: 'Menu' })).getByRole('button', { name: 'Logbook' }),
  );
  expect(scene.setAutoTarget).toHaveBeenLastCalledWith(null);
  expect(screen.getByRole('dialog', { name: 'Your logbook' })).toBeTruthy();
  // Cancelling the route changes the target, not the boat's already present velocity.
  // Simulate a matching position from the current renderer after the sheet opens.
  move(buoys[0]);
  expect(document.querySelector('.wl-ring-veil')).toBeNull();
  expect(scene.setCastLine).not.toHaveBeenCalledWith('first');
  expect(screen.getByRole('dialog', { name: 'Your logbook' })).toBeTruthy();
});

it('does not let renderer assist start another cast between the hit frame and the wet-note commit', async () => {
  const { scene, buoys, move, moveRaw, first } = await deferredFishingApproach();
  fireEvent.click(await screen.findByRole('button', { name: 'Menu' }));
  fireEvent.click(
    within(screen.getByRole('dialog', { name: 'Menu' })).getByRole('button', { name: 'Chart' }),
  );
  const chart = screen.getByRole('dialog', { name: 'Your chart' });
  fireEvent.click(within(chart).getByRole('button', { name: /Auto-cast near fishing spots/ }));
  fireEvent.click(within(chart).getByRole('button', { name: 'Close the chart' }));

  const scheduled = new Map<number, FrameRequestCallback>();
  let next = 0,
    now = performance.now();
  const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((fn) => {
    scheduled.set(++next, fn);
    return next;
  });
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    scheduled.delete(id);
  });
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  const frame = (after?: () => void) => {
    now += 48;
    const batch = [...scheduled.values()];
    scheduled.clear();
    act(() => {
      for (const cb of batch) cb(now);
      after?.();
    });
  };
  try {
    fireEvent.click(first);
    move(buoys[0]);
    const ring = screen.getByRole('dialog', { name: 'Fishing line' });
    const slots = vi.mocked(scene.setBuoys as (buoys: NonNullable<SceneOptions['buoys']>) => void);
    const other = slots.mock.lastCall?.[0].find((b) => b.id === 'second');
    if (!other) throw Error('competing projected float missing');
    // 20 real Stage RAF steps at 48 ms reach the existing high-fit sweet spot.
    for (let i = 0; i < 20; i++) frame();
    fireEvent.click(within(ring).getByRole('button', { name: 'Tap to catch' }));
    expect(within(ring).getByRole('button', { name: 'Caught!' })).toBeTruthy();
    // The renderer can publish another position during the same JavaScript batch
    // as the hit callback, before React commits the landed wet note.
    for (let i = 0; i < 6; i++) frame(() => moveRaw(other));
    expect(document.querySelector('.wl-ring-veil')).toBeNull();
    expect(scene.setCastLine).not.toHaveBeenCalledWith('second');
    expect(screen.getByRole('button', { name: 'Hang it back' })).toBeTruthy();
  } finally {
    request.mockRestore();
    cancel.mockRestore();
    clock.mockRestore();
  }
});

it('a queued frame from an abandoned cast cannot advance a new cast of the same role', async () => {
  const { buoys, move, first } = await deferredFishingApproach();
  const queued = new Map<number, FrameRequestCallback>();
  let next = 0;
  let now = performance.now();
  const request = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
    queued.set(++next, cb);
    return next;
  });
  const cancel = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
    queued.delete(id);
  });
  const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
  try {
    fireEvent.click(first);
    move(buoys[0]);
    const old = [...queued.values()];
    expect(old.length).toBeGreaterThan(0);
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Fishing line' })).getByRole('button', { name: 'Hang back' }),
    );
    const fresh = document.querySelector('.wl-fish-spot[data-slot="0"]');
    if (!fresh) throw Error('cancelled float not restored');
    fireEvent.click(fresh);
    const ring = screen.getByRole('dialog', { name: 'Fishing line' });
    const needle = ring.querySelector('.wl-ring-needle');
    expect(needle?.getAttribute('cx')).toBe('95');
    expect(needle?.getAttribute('cy')).toBe('55');
    now += 48;
    // Cancellation cannot un-run a callback already selected by the browser.
    act(() => {
      for (const cb of old) cb(now);
    });
    expect(needle?.getAttribute('cx')).toBe('95');
    expect(needle?.getAttribute('cy')).toBe('55');
    expect(within(ring).getByRole('button', { name: 'Tap to catch' })).toBeTruthy();
  } finally {
    request.mockRestore();
    cancel.mockRestore();
    clock.mockRestore();
  }
});
