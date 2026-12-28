import { expect, test } from './fixtures';

test('cold document art survives route and model boot until the real first frame', async ({ page }) => {
  let releaseScript!: () => void;
  let releaseWharf!: () => void;
  let releaseLandscape!: () => void;
  let releaseTrawler!: () => void;
  let lateRequests = 0;
  const scriptHeld = new Promise<void>((resolve) => {
    releaseScript = resolve;
  });
  const wharfHeld = new Promise<void>((resolve) => {
    releaseWharf = resolve;
  });
  const landscapeHeld = new Promise<void>((resolve) => {
    releaseLandscape = resolve;
  });
  const trawlerHeld = new Promise<void>((resolve) => {
    releaseTrawler = resolve;
  });
  await page.route('**/models/landscape*.glb', async (route) => {
    lateRequests++;
    await landscapeHeld;
    await route.continue();
  });
  await page.route('**/models/trawler*.glb', async (route) => {
    lateRequests++;
    await trawlerHeld;
    await route.continue();
  });
  await page.route('**/assets/index-*.js', async (route) => {
    await scriptHeld;
    await route.continue();
  });
  await page.route('**/models/wheelhouse-dock*.glb', async (route) => {
    await wharfHeld;
    await route.continue();
  });
  try {
    await page.goto('/?renderer=webgl&debug=1', { waitUntil: 'commit' });
    const initial = page.locator('#waterline-entry-initial');
    await expect(initial).toBeVisible();
    const backdrop = page.locator('#waterline-entry-backdrop');
    await expect(backdrop).toBeVisible();
    const image = backdrop.locator('img');
    await expect
      .poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
      .toBe(true);
    await expect(page.locator('main.wl')).toHaveCount(0);
    const art = await image.evaluate((img: HTMLImageElement) => img.currentSrc);
    expect(art).toContain('/entry/bay-dusk-');
    releaseScript();
    const stage = page.locator('main.wl');
    const cover = page.locator('.waterline-entry:not(#waterline-entry-initial)');
    await expect(stage).toHaveAttribute('data-loading', 'true');
    await expect(cover).toHaveAttribute('data-state', 'loading');
    await expect(cover).toBeVisible();
    await expect(initial).toBeHidden();
    await expect(stage).toHaveAttribute('inert', '');
    await expect(page.locator('.wl-stage canvas')).toHaveCount(0);
    expect(await image.evaluate((img: HTMLImageElement) => img.currentSrc)).toBe(art);
    releaseWharf();
    await expect.poll(() => lateRequests).toBeGreaterThanOrEqual(2);
    await expect(cover).toHaveAttribute('data-state', 'rigging');
    await expect(stage).toHaveAttribute('data-shown', 'fallback');
    // The actual renderer must not return from a hidden partial-world frame.
    await expect(page.locator('.wl-stage')).not.toHaveAttribute('data-startup-draw-returns', /\d+/);
    releaseTrawler();
    await expect(page.locator('.wl-stage')).toHaveAttribute('data-trawler', 'v2', { timeout: 60_000 });
    await expect(cover).toBeVisible();
    await expect(stage).toHaveAttribute('data-shown', 'fallback');
    await expect(page.locator('.wl-stage')).not.toHaveAttribute('data-startup-draw-returns', /\d+/);
    releaseLandscape();
    await expect(stage).toHaveAttribute('data-shown', 'live', { timeout: 60_000 });
    await expect(stage).not.toHaveAttribute('inert', '');
    await expect(cover).toBeHidden();
    await expect(backdrop).toBeHidden();
    await expect(page.locator('.wl-stage canvas')).toBeVisible();
    await expect
      .poll(async () => Number(await page.locator('.wl-stage').getAttribute('data-startup-draw-returns')))
      .toBeGreaterThan(0);
  } finally {
    releaseScript();
    releaseWharf();
    releaseLandscape();
    releaseTrawler();
  }
});

test('the loading menu keeps real Board and Inventory available without exposing the incomplete scene', async ({
  page,
}) => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/models/wheelhouse-dock*.glb', async (route) => {
    await held;
    await route.continue();
  });
  try {
    await page.goto('/?renderer=webgl');
    const cover = page.locator('.waterline-entry:not(#waterline-entry-initial)');
    const stage = page.locator('main.wl');
    await expect(cover).toHaveAttribute('data-state', 'loading');
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    await expect(menu).toHaveCount(1);
    await menu.press('Enter');
    const actions = page.getByRole('dialog', { name: 'Menu' });
    await expect(actions).toBeVisible();
    await expect(stage).toHaveAttribute('inert', '');
    await actions.getByRole('button', { name: 'Board' }).press('Enter');
    await expect(page.getByRole('dialog', { name: 'Job board' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
    await expect(cover).toBeVisible();
    await expect(stage).toHaveAttribute('inert', '');
    await menu.press('Enter');
    await actions.getByRole('button', { name: /^Inventory/ }).press('Enter');
    await expect(page.getByRole('dialog', { name: 'Inventory' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeFocused();
    await expect(cover).toBeVisible();
    await expect(page.locator('.wl-stage canvas')).toHaveCount(0);
    await page.getByRole('button', { name: 'Continue without 3D' }).press('Enter');
    await expect(cover).toHaveCount(0);
    await expect(stage).not.toHaveAttribute('inert', '');
    await expect(menu).toBeFocused();
  } finally {
    release();
  }
});

test('an autonomous cast retires the open menu rather than resurrecting it after the ring', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    const w = window as unknown as {
      takeFrames: () => void;
      queuedFrames: () => number;
      stepFrame: () => void;
    };
    const raf = window.requestAnimationFrame.bind(window);
    const cancel = window.cancelAnimationFrame.bind(window);
    const clock = performance.now.bind(performance);
    let active = false;
    let now = 0;
    let id = 1_000_000;
    const queue = new Map<number, FrameRequestCallback>();
    window.requestAnimationFrame = (cb) => {
      if (!active) return raf(cb);
      queue.set(++id, cb);
      return id;
    };
    window.cancelAnimationFrame = (i) => {
      queue.delete(i);
      cancel(i);
    };
    performance.now = () => (active ? now : clock());
    w.takeFrames = () => {
      now = clock();
      active = true;
    };
    w.queuedFrames = () => queue.size;
    w.stepFrame = () => {
      now += 48;
      const due = [...queue.values()];
      queue.clear();
      for (const cb of due) cb(now);
    };
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/?wheelhouse=sea&renderer=webgl');
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 60_000 });
  await page.evaluate(() => {
    // Only painting is unnecessary for this deterministic state/physics test.
    const gl = WebGL2RenderingContext.prototype;
    for (const name of [
      'drawArrays',
      'drawElements',
      'drawArraysInstanced',
      'drawElementsInstanced',
    ] as const) {
      gl[name] = () => undefined;
    }
    (window as unknown as { takeFrames: () => void }).takeFrames();
  });
  // Slot zero is already within casting reach at sea entry. Slot one is a
  // genuine distant authored target; exercise its click even off-camera.
  const spot = page.locator('.wl-fish-spot[data-slot="1"]');
  await expect(spot).toHaveCount(1);
  await spot.evaluate((button: HTMLButtonElement) => button.click());
  await expect(page.getByRole('dialog', { name: 'Fishing line' })).toHaveCount(0);
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  const actions = page.getByRole('dialog', { name: 'Menu' });
  await menu.press('Enter');
  await expect(actions).toBeVisible();
  const ring = page.getByRole('dialog', { name: 'Fishing line' });
  await page.waitForFunction(
    () => (window as unknown as { queuedFrames: () => number }).queuedFrames() > 0,
    null,
    { polling: 50 },
  );
  for (let i = 0; i < 900 && !(await ring.count()); i++) {
    await page.evaluate(() => (window as unknown as { stepFrame: () => void }).stepFrame());
  }
  await expect(ring).toBeVisible();
  await expect(actions).toHaveCount(0);
  await ring.getByRole('button', { name: 'Hang back' }).press('Enter');
  await expect(ring).toHaveCount(0);
  await expect(menu).toBeVisible();
  await expect(actions).toHaveCount(0);
  await menu.press('Enter');
  await expect(actions).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
});
