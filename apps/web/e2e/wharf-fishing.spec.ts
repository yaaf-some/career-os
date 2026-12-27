import { BUOY_SLOTS, CAST_RANGE } from '../src/app/world/stage/bay';
import { expect, test } from './fixtures';

test('actual iPhone fairway projections survive still-mode UI commits and resize', async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 681 });
  await page.goto('/?wheelhouse=sea&renderer=webgl&debug=1');
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 60000 });
  await page.getByRole('button', { name: 'Hide diagnostics' }).click();
  const check = async () => {
    const r = await page.locator('.wl-stage').evaluate((el) => {
      const projection = JSON.parse(el.getAttribute('data-fishing-projection') ?? '{}') as {
        width: number;
        height: number;
        spots: { slot: number; x: number; y: number; visible: boolean }[];
      };
      const spots = projection.spots ?? [];
      const slot = spots.find((s) => s.slot === 0);
      const button = document.querySelector<HTMLButtonElement>('.wl-fish-spot[data-slot="0"]');
      const hidden = spots
        .filter((s) => !s.visible || s.x < 0 || s.x > innerWidth || s.y < 72 || s.y > innerHeight)
        .map(
          (s) => document.querySelector<HTMLButtonElement>(`.wl-fish-spot[data-slot="${s.slot}"]`)?.hidden,
        );
      const rect = button?.getBoundingClientRect();
      return {
        slot,
        buttonHidden: button?.hidden,
        center: rect ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } : null,
        hidden,
        projectionW: projection.width,
        projectionH: projection.height,
        w: innerWidth,
        h: innerHeight,
      };
    });
    expect(r.projectionW).toBe(r.w);
    expect(r.projectionH).toBe(r.h);
    expect(r.slot?.visible).toBe(true);
    expect(r.buttonHidden).toBe(false);
    expect(r.slot?.x).toBeGreaterThan(28);
    expect(r.slot?.x).toBeLessThan(r.w - 28);
    expect(r.slot?.y).toBeGreaterThan(96);
    // The cue is actually in the scene, not an off-camera screen clamp.
    expect(Math.abs(r.center!.x - r.slot!.x)).toBeLessThan(1);
    expect(Math.abs(r.center!.y - r.slot!.y)).toBeLessThan(1);
    expect(r.hidden.length).toBeGreaterThan(0);
    expect(r.hidden.every(Boolean)).toBe(true);
  };
  await expect(page.locator('.wl-stage')).toHaveAttribute('data-fishing-projection', /slot/);
  await check();
  await page.getByRole('button', { name: 'Menu', exact: true }).press('Enter');
  await page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Chart' }).press('Enter');
  await page.getByRole('button', { name: 'Pulse the bay' }).press('Enter');
  await expect(page.locator('.wl-hud')).toHaveAttribute('data-bearings', 'true');
  await check();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(async () =>
      page
        .locator('.wl-stage')
        .evaluate((e) => JSON.parse(e.getAttribute('data-fishing-projection') ?? '{}').height),
    )
    .toBe(844);
  await expect.poll(async () => page.locator('.wl-fish-spot[data-slot="0"]').isVisible()).toBe(true);
  await check();
  await page.locator('.wl-fish-spot[data-slot="0"]').press('Enter');
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Platform Engineer' })).toBeVisible();
});

test('a cast-off can physically approach the visible first float and open the real ring', async ({
  page,
  hasTouch,
}) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.install({ time: new Date('2026-06-01T12:00:00Z') });
  await page.setViewportSize({ width: 402, height: 681 });
  await page.goto('/?renderer=webgl&debug=1');
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 60000 });
  await page.getByRole('button', { name: 'Hide diagnostics' }).click();
  // Sample an actual painted no-preference frame; a projected buoy is intentionally
  // moving, so Playwright's two-frame locator stability requirement is not a user action.
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000));
  await page.getByRole('button', { name: 'Menu', exact: true }).press('Enter');
  await page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Cast off' }).press('Enter');
  for (let i = 0; i < 20; i++) await page.clock.fastForward(48);
  const spot = page.locator('.wl-fish-spot[data-slot="0"]');
  await expect(spot).toBeVisible();
  const distance = async () =>
    page.locator('.wl-stage').evaluate((el) => {
      const f = JSON.parse(el.getAttribute('data-dock-weather') ?? '{}');
      return { docked: f.docked, x: f.boatX, z: f.boatZ };
    });
  const before = await distance();
  expect(before.docked).toBe(false);
  expect(Math.hypot(before.x - BUOY_SLOTS[0].x, before.z - BUOY_SLOTS[0].z)).toBeGreaterThan(CAST_RANGE);
  const hit = await spot.evaluate((button) => {
    const rect = button.getBoundingClientRect();
    const x = rect.x + rect.width / 2;
    const y = rect.y + rect.height / 2;
    const projection = JSON.parse(
      document.querySelector('.wl-stage')?.getAttribute('data-fishing-projection') ?? '{}',
    ) as { spots?: { slot: number; x: number; y: number; visible: boolean }[] };
    const sampled = projection.spots?.find((s) => s.slot === 0);
    const target = document.elementFromPoint(x, y);
    // Observation only: the real browser pointer event must hit the intended float.
    document.addEventListener(
      'pointerdown',
      (event) => {
        const element = event.target instanceof Element ? event.target.closest('.wl-fish-spot') : null;
        document.documentElement.dataset.testFloatPointer = JSON.stringify({
          slot: element?.getAttribute('data-slot'),
          trusted: event.isTrusted,
        });
      },
      { capture: true, once: true },
    );
    return {
      x,
      y,
      sampled,
      inViewport: x > 0 && y > 0 && x < innerWidth && y < innerHeight,
      hitsButton: target !== null && button.contains(target),
    };
  });
  if (!hit.sampled) throw new Error('Missing live float projection');
  expect(hit.sampled.visible).toBe(true);
  expect(hit.inViewport).toBe(true);
  expect(Math.abs(hit.x - hit.sampled.x)).toBeLessThan(1);
  expect(Math.abs(hit.y - hit.sampled.y)).toBeLessThan(1);
  expect(hit.hitsButton, 'projected float must be the native hit target').toBe(true);
  if (hasTouch) await page.touchscreen.tap(hit.x, hit.y);
  else await page.mouse.click(hit.x, hit.y);
  await expect(page.locator('html')).toHaveAttribute(
    'data-test-float-pointer',
    '{"slot":"0","trusted":true}',
  );
  const ring = page.getByRole('dialog', { name: 'Fishing line' });
  // Drive the actual live controller/render loop at the same frame cadence on
  // fast hardware and software GL. No simulated hit, teleport or reduced-motion shortcut.
  for (let i = 0; i < 300 && !(await ring.isVisible()); i++) await page.clock.fastForward(48);
  await expect(ring, 'the real approach must open the fishing line').toBeVisible();
  const after = await distance();
  expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeGreaterThan(0.3);
  expect(Math.hypot(after.x - BUOY_SLOTS[0].x, after.z - BUOY_SLOTS[0].z)).toBeLessThanOrEqual(
    CAST_RANGE + 0.1,
  );
  await ring.getByRole('button', { name: 'Hang back' }).press('Enter');
  await expect(ring).toBeHidden();
});
