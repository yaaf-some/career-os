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
  await page.setViewportSize({ width: 402, height: 681 });
  await page.goto('/?renderer=webgl&debug=1');
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 60000 });
  await page.getByRole('button', { name: 'Hide diagnostics' }).click();
  await page.getByRole('button', { name: 'Menu', exact: true }).press('Enter');
  await page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Cast off' }).press('Enter');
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
  if (hasTouch) await spot.tap();
  else await spot.click();
  const ring = page.getByRole('dialog', { name: 'Fishing line' });
  await expect(ring).toBeVisible({ timeout: 90000 });
  const after = await distance();
  expect(Math.hypot(after.x - before.x, after.z - before.z)).toBeGreaterThan(0.3);
  expect(Math.hypot(after.x - BUOY_SLOTS[0].x, after.z - BUOY_SLOTS[0].z)).toBeLessThanOrEqual(
    CAST_RANGE + 0.1,
  );
  await ring.getByRole('button', { name: 'Hang back' }).press('Enter');
  await expect(ring).toBeHidden();
});
