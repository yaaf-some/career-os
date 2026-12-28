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
  fireEvent.click(screen.getByRole('button', { name: 'Continue without 3D' }));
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
  expect(stage.getAttribute('data-shown')).toBe('fallback');
  const current = new Proxy({ backend: 'webgl2' } as Record<string, unknown>, {
    get(target, key: string) {
      if (key === 'then') return undefined;
      target[key] ??= vi.fn();
      return target[key];
    },
  });
  await act(async () => resolves[1](current));
  await waitFor(() => expect(stage.getAttribute('data-shown')).toBe('live'));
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

async function deferredFishingApproach(single = false) {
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
  const roles = [job({ id: 'first', matchScore: 92 })];
  if (!single) roles.push(job({ id: 'second', matchScore: 76 }));
  let deliver = (_: { jobs: typeof roles; total: number }) => {};
  const jobs = new Promise<{ jobs: typeof roles; total: number }>((resolve) => {
    deliver = resolve;
  });
  await openApp('/?wheelhouse=sea', { jobs });
  await waitFor(() => expect(boot.start).toHaveBeenCalledTimes(1));
  await act(async () => deliver({ jobs: roles, total: roles.length }));
  await waitFor(() =>
    expect(scene.setBuoys).toHaveBeenCalledWith(
      expect.arrayContaining(roles.map(({ id }) => expect.objectContaining({ id }))),
    ),
  );
  const options = boot.start.mock.calls[0][1];
  const buoys = vi.mocked(scene.setBuoys as (buoys: NonNullable<SceneOptions['buoys']>) => void).mock
    .lastCall?.[0];
  if (!buoys || buoys.length !== roles.length || !options.onBoatUpdate || !options.initialBoat)
    throw Error('scene fixture incomplete');
  const pose = options.initialBoat;
  const moveRaw = (target: { x: number; z: number }) =>
    options.onBoatUpdate?.({ ...pose, x: target.x, z: target.z });
  const move = (target: { x: number; z: number }) => act(() => moveRaw(target));
  move({ x: 0, z: 10 });
  const first = document.querySelector('.wl-fish-spot[data-slot="0"]');
  const second = document.querySelector('.wl-fish-spot[data-slot="1"]');
  if (!first || (!single && !second)) throw Error('missing projected floats');
  return { scene, buoys, move, moveRaw, first, second };
}

it('commits only the latest deferred fishing approach, and never reopens it on late position updates', async () => {
  const { scene, buoys, move, first, second } = await deferredFishingApproach();
  fireEvent.click(first);
  expect(scene.setAutoTarget).toHaveBeenLastCalledWith({ x: buoys[0].x, z: buoys[0].z });
  if (!second) throw Error('second float missing');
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

it('does not rearm auto-cast while a cancelled role is hidden in the pending React projection', async () => {
  const { scene, buoys, move, moveRaw, first } = await deferredFishingApproach(true);
  fireEvent.click(await screen.findByRole('button', { name: 'Menu' }));
  fireEvent.click(
    within(screen.getByRole('dialog', { name: 'Menu' })).getByRole('button', { name: 'Chart' }),
  );
  const chart = screen.getByRole('dialog', { name: 'Your chart' });
  fireEvent.click(within(chart).getByRole('button', { name: /Auto-cast near fishing spots/ }));
  fireEvent.click(within(chart).getByRole('button', { name: 'Close the chart' }));

  fireEvent.click(first);
  move(buoys[0]);
  const ring = screen.getByRole('dialog', { name: 'Fishing line' });
  const cancel = within(ring).getByRole('button', { name: 'Hang back' });
  // The exact old projection excludes the active role until React commits cancellation.
  act(() => {
    fireEvent.click(cancel);
    moveRaw(buoys[0]);
  });
  move(buoys[0]);
  expect(screen.queryByRole('dialog', { name: 'Fishing line' })).toBeNull();
  expect(
    vi.mocked(scene.setCastLine as (id: string | null) => void).mock.calls.filter(([id]) => id === 'first'),
  ).toHaveLength(1);
  move({ x: buoys[0].x, z: buoys[0].z + 3 });
  move(buoys[0]);
  expect(screen.getByRole('dialog', { name: 'Fishing line' })).toBeTruthy();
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

it('does not rearm auto-cast when a landed note releases before its float is restored', async () => {
  const { scene, buoys, move, moveRaw, first } = await deferredFishingApproach(true);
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
    // 20 real Stage RAF steps at 48 ms reach the existing high-fit sweet spot.
    for (let i = 0; i < 20; i++) frame();
    fireEvent.click(within(ring).getByRole('button', { name: 'Tap to catch' }));
    expect(within(ring).getByRole('button', { name: 'Caught!' })).toBeTruthy();
    for (let i = 0; i < 6; i++) frame();
    const release = screen.getByRole('button', { name: 'Hang it back' });
    act(() => {
      fireEvent.click(release);
      moveRaw(buoys[0]);
    });
    move(buoys[0]);
    expect(document.querySelector('.wl-ring-veil')).toBeNull();
    expect(
      vi.mocked(scene.setCastLine as (id: string | null) => void).mock.calls.filter(([id]) => id === 'first'),
    ).toHaveLength(1);
    move({ x: buoys[0].x, z: buoys[0].z + 3 });
    move(buoys[0]);
    expect(screen.getByRole('dialog', { name: 'Fishing line' })).toBeTruthy();
  } finally {
    request.mockRestore();
    cancel.mockRestore();
    clock.mockRestore();
  }
});

it('a selected callback from the prior phase cannot create a second timing loop', async () => {
  const { buoys, move, first } = await deferredFishingApproach(true);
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
  const frame = () => {
    now += 48;
    const batch = [...queued.values()];
    queued.clear();
    act(() => {
      for (const cb of batch) cb(now);
    });
  };
  try {
    fireEvent.click(first);
    move(buoys[0]);
    const ring = screen.getByRole('dialog', { name: 'Fishing line' });
    expect(queued.size).toBe(1);
    const selected = [...queued.values()][0];
    fireEvent.click(within(ring).getByRole('button', { name: 'Tap to catch' }));
    // The phase resets its clock, but a browser-selected callback can survive cancellation.
    const current = [...queued.keys()];
    expect(current).toHaveLength(1);
    act(() => selected(now + 48));
    expect([...queued.keys()]).toEqual(current);
    for (let i = 0; i < 7; i++) {
      frame();
      expect(queued.size).toBe(1);
      expect(ring.querySelector('.wl-ring-tap')?.textContent).not.toContain('Tap to catch');
    }
    frame();
    expect(queued.size).toBe(1);
    expect(within(ring).getByRole('button', { name: 'Tap to catch' })).toBeTruthy();
    expect(ring.querySelector('.wl-ring-needle')?.getAttribute('cx')).toBe('95');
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

function loadingScene() {
  return new Proxy({ backend: 'webgl2', dockAvailable: true } as Record<string, unknown>, {
    get(target, key: string) {
      if (key === 'then') return undefined;
      target[key] ??= vi.fn();
      return target[key];
    },
  });
}

it.each([true, false])(
  'the loading cover waits for scene installation AND an actual first frame (%s)',
  async (early) => {
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { gpu: {} }));
    boot.start.mockClear();
    let resolveScene = (_: unknown) => {};
    boot.start.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveScene = resolve;
        }),
    );
    await openApp('/', { jobs: { jobs: [], total: 0 } });
    await waitFor(() => expect(boot.start).toHaveBeenCalledTimes(1));
    const stage = document.querySelector('main.wl')!;
    const cover = document.querySelector('.waterline-entry')!;
    expect(cover.getAttribute('data-state')).toBe('loading');
    expect(stage.hasAttribute('inert')).toBe(true);
    expect(stage.getAttribute('data-shown')).toBe('fallback');
    const opts = boot.start.mock.calls[0][1];
    act(() => opts.onBootProgress?.('renderer'));
    expect(cover.getAttribute('data-state')).toBe('rigging');
    act(() => opts.onBootProgress?.('assets'));
    expect(cover.getAttribute('data-state')).toBe('frame');
    if (early) act(opts.onShown);
    expect(stage.getAttribute('data-shown')).toBe('fallback');
    await act(async () => resolveScene(loadingScene()));
    if (!early) {
      expect(cover.getAttribute('data-state')).toBe('frame');
      expect(stage.hasAttribute('inert')).toBe(true);
      act(opts.onShown);
    }
    await waitFor(() => expect(stage.getAttribute('data-shown')).toBe('live'));
    expect(cover.getAttribute('data-state')).toBe('ready');
    expect(stage.hasAttribute('inert')).toBe(false);
  },
);

it('a permanently stalled boot times out and rejects old callbacks after an explicit retry', async () => {
  vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { gpu: {} }));
  boot.start.mockClear();
  let expire: (() => void) | undefined;
  const realTimer = window.setTimeout.bind(window);
  const timer = vi.spyOn(window, 'setTimeout').mockImplementation((handler, time, ...args) => {
    if (time === 60_000 && typeof handler === 'function') expire = () => handler(...args);
    return Reflect.apply(realTimer, window, [handler, time, ...args]);
  });
  const finishes: Array<(scene: unknown) => void> = [];
  boot.start.mockImplementation(() => new Promise((resolve) => finishes.push(resolve)));
  try {
    await openApp('/', { jobs: { jobs: [], total: 0 } });
    await waitFor(() => expect(boot.start).toHaveBeenCalledTimes(1));
    const old = boot.start.mock.calls[0][1];
    const stage = document.querySelector('main.wl')!;
    expect(expire).toBeDefined();
    act(() => expire?.());
    expect(old.signal?.aborted).toBe(true);
    expect(stage.getAttribute('data-shown')).toBe('fallback');
    expect(stage.hasAttribute('inert')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(boot.start).toHaveBeenCalledTimes(2));
    const stale = loadingScene();
    await act(async () => {
      old.onBootProgress?.('renderer');
      old.onShown();
      finishes[0](stale);
    });
    expect(stale.dispose).toHaveBeenCalledTimes(1);
    expect(stage.getAttribute('data-shown')).toBe('fallback');
    await act(async () => finishes[1](loadingScene()));
    expect(stage.getAttribute('data-shown')).toBe('fallback');
    act(boot.start.mock.calls[1][1].onShown);
    await waitFor(() => expect(stage.getAttribute('data-shown')).toBe('live'));
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  } finally {
    timer.mockRestore();
  }
});

it.each(['ready', 'failed', 'other-focus', 'other-dialog', 'fallback'] as const)(
  'renderer loss focus follows committed controls even when RAF runs before the React commit (%s)',
  async (outcome) => {
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { gpu: {} }));
    boot.start.mockClear();
    let retry: (() => void) | undefined;
    const realTimer = window.setTimeout.bind(window);
    const timer = vi.spyOn(window, 'setTimeout').mockImplementation((handler, time, ...args) => {
      const id = Reflect.apply(realTimer, window, [handler, time, ...args]);
      if (time === 1500 && typeof handler === 'function')
        retry = () => {
          window.clearTimeout(id);
          void handler(...args);
        };
      return id;
    });
    const first = loadingScene();
    let finish = (_: unknown) => {};
    boot.start.mockImplementationOnce(async (_host, opts) => {
      opts.onShown();
      return first;
    });
    boot.start.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    try {
      await openApp('/', { jobs: { jobs: [], total: 0 } });
      await waitFor(() => expect(document.querySelector('main.wl')?.getAttribute('data-shown')).toBe('live'));
      const stage = document.querySelector('main.wl')!;
      const old = boot.start.mock.calls[0][1];
      const spot = { x: 100, y: 100, visible: true };
      act(() =>
        old.onHudUpdate?.({
          cabin: spot,
          settingsTown: spot,
          contentTown: spot,
          openWater: spot,
          buoys: {},
          bottles: {},
          dockStations: { boat: spot },
        }),
      );
      const boat = document.querySelector<HTMLButtonElement>('button[data-station="boat"]');
      if (!boat) throw new Error('No projected boat control');
      expect(boat.hidden).toBe(false);
      boat.focus();
      expect(document.activeElement).toBe(boat);
      // Force the scheduled focus attempt to execute before React commits the queued state.
      // The real browser can interleave these; this test must not depend on frame pacing.
      const beforeCommit = (callback: () => void) =>
        act(() => {
          const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((frame) => {
            frame(performance.now());
            return 1;
          });
          try {
            callback();
          } finally {
            raf.mockRestore();
          }
        });
      const independent = document.createElement('button');
      independent.textContent = 'Independent control';
      const dialog = document.createElement('dialog');
      if (outcome === 'other-dialog') {
        dialog.setAttribute('open', '');
        dialog.append(independent);
        document.body.append(dialog);
      } else document.body.append(independent);
      const independentlyFocused = outcome === 'other-focus' || outcome === 'other-dialog';
      try {
        beforeCommit(() => {
          old.onLost();
          if (independentlyFocused) independent.focus();
        });
        expect(stage.getAttribute('data-shown')).toBe('fallback');
        expect(document.querySelector('.waterline-entry')?.getAttribute('data-state')).toBe('reconnecting');
        expect(stage.hasAttribute('inert')).toBe(true);
        expect(document.activeElement).toBe(
          independentlyFocused ? independent : screen.getByRole('button', { name: 'Continue without 3D' }),
        );
        expect(old.signal?.aborted).toBe(true);
        expect(first.dispose).toHaveBeenCalledTimes(1);
        act(old.onShown);
        expect(stage.getAttribute('data-shown')).toBe('fallback');
        if (outcome === 'fallback') {
          beforeCommit(() => fireEvent.click(screen.getByRole('button', { name: 'Continue without 3D' })));
          expect(stage.hasAttribute('inert')).toBe(false);
          expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Menu$/ }));
          expect(screen.queryByRole('button', { name: 'Continue without 3D' })).toBeNull();
        }
        expect(retry).toBeDefined();
        act(() => retry?.());
        await waitFor(() => expect(boot.start).toHaveBeenCalledTimes(2));
        await act(async () => finish(loadingScene()));
        expect(stage.getAttribute('data-shown')).toBe('fallback');
        const recovery = boot.start.mock.calls[1][1];
        beforeCommit(outcome === 'failed' ? recovery.onLost : recovery.onShown);
        await waitFor(() =>
          expect(stage.getAttribute('data-shown')).toBe(outcome === 'failed' ? 'fallback' : 'live'),
        );
        expect(stage.hasAttribute('inert')).toBe(false);
        expect(document.activeElement).toBe(
          independentlyFocused ? independent : screen.getByRole('button', { name: /^Menu$/ }),
        );
        if (outcome === 'failed') expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
        if (outcome === 'ready') {
          // The one automatic retry has now succeeded. A subsequent real loss changes
          // ready to failed without toggling the world's inert flag.
          act(() =>
            recovery.onHudUpdate?.({
              cabin: spot,
              settingsTown: spot,
              contentTown: spot,
              openWater: spot,
              buoys: {},
              bottles: {},
              dockStations: { boat: spot },
            }),
          );
          boat.focus();
          expect(document.activeElement).toBe(boat);
          beforeCommit(recovery.onLost);
          expect(stage.getAttribute('data-shown')).toBe('fallback');
          expect(stage.hasAttribute('inert')).toBe(false);
          expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
          expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Menu$/ }));
        }
      } finally {
        dialog.remove();
        independent.remove();
      }
    } finally {
      timer.mockRestore();
    }
  },
);
