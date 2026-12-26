import type { Page } from '@playwright/test';
import { DOCK_BOAT_POSE } from '../src/app/world/stage/dockPose';
import { dockBoatWaterPose } from '../src/app/world/stage/engine/boatController';
import { wharfClear, wharfSegmentClear } from '../src/app/world/stage/engine/wharfNavigation';
import { expect, test } from './fixtures';

type Frame = {
  time: number;
  docked: boolean;
  moored: boolean;
  returning: boolean;
  boatX: number;
  boatZ: number;
  yaw: number;
  hullY: number;
  sampleSwell: number;
  sampleBoost: number;
  roll: number;
  pitch: number;
};
async function frame(page: Page): Promise<Frame> {
  return JSON.parse((await page.locator('.wl-stage').getAttribute('data-dock-weather')) ?? '{}');
}
async function menu(page: Page, action: string) {
  await page.getByRole('button', { name: 'Menu', exact: true }).press('Enter');
  await page
    .getByRole('dialog', { name: 'Menu' })
    .getByRole('button', { name: action, exact: true })
    .press('Enter');
}
async function boot(page: Page, renderer: string, still = false) {
  await page.emulateMedia({ reducedMotion: still ? 'reduce' : 'no-preference' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?debug=1&stats=1' + renderer);
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 60000 });
  await expect(page.locator('.wl-stage')).toHaveAttribute('data-dock-weather', /boatX/);
  if (await page.getByRole('button', { name: 'Hide diagnostics' }).isVisible())
    await page.getByRole('button', { name: 'Hide diagnostics' }).click();
  await page.evaluate(() => {
    const canvas = document.querySelector('.wl-stage canvas');
    const capture: { frames: Frame[]; canvas: Element | null } = { frames: [], canvas };
    Reflect.set(window, 'wharfCapture', capture);
    new MutationObserver((records) => {
      for (const record of records) {
        const v = (record.target as HTMLElement).getAttribute('data-dock-weather');
        if (v) capture.frames.push(JSON.parse(v));
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-dock-weather'] });
  });
}
for (const renderer of ['&renderer=webgl', '']) {
  test(
    'moving wharf round trip retains live canvas and exact pose ' + (renderer ? 'GL' : 'auto'),
    async ({ page }) => {
      test.setTimeout(300_000);
      await boot(page, renderer);
      const initial = await frame(page);
      expect(initial.docked).toBe(true);
      expect(initial.moored).toBe(true);
      await menu(page, 'Cast off');
      await expect.poll(async () => (await frame(page)).docked).toBe(false);
      const cast = await frame(page);
      expect(cast.moored).toBe(false);
      expect(Math.hypot(cast.boatX - initial.boatX, cast.boatZ - initial.boatZ)).toBeLessThan(0.005);
      // Actual manual helm gesture, not a debug pose setter.
      const b = await page.locator('.wl-bay-touch').boundingBox();
      if (!b) throw new Error('No helm');
      const x = b.x + b.width * 0.5,
        y = b.y + b.height * 0.84;
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x, y - 115, { steps: 4 });
      try {
        await expect
          .poll(
            async () =>
              Math.hypot((await frame(page)).boatX - cast.boatX, (await frame(page)).boatZ - cast.boatZ),
            { timeout: 90000 },
          )
          .toBeGreaterThan(3);
      } finally {
        await page.mouse.up();
      }
      await menu(page, 'Wheelhouse');
      await expect.poll(async () => (await frame(page)).returning).toBe(true);
      await expect(page.locator('main.wl')).not.toHaveAttribute('data-dock', 'true');
      await expect(page.locator('main.wl')).toHaveAttribute('data-dock', 'true', { timeout: 180000 });
      const final = await frame(page);
      expect(final.moored).toBe(true);
      expect(Math.hypot(final.boatX - DOCK_BOAT_POSE.x, final.boatZ - DOCK_BOAT_POSE.z)).toBeLessThan(0.005);
      const capture = await page.evaluate(() => {
        const c = Reflect.get(window, 'wharfCapture');
        return {
          frames: c.frames as Frame[],
          sameCanvas: c.canvas === document.querySelector('.wl-stage canvas'),
        };
      });
      expect(capture.sameCanvas).toBe(true);
      expect(capture.frames.length).toBeGreaterThan(20);
      const frames = [initial, ...capture.frames];
      let boundaries = 0;
      for (let i = 1; i < frames.length; i++) {
        const a = frames[i - 1],
          b = frames[i];
        const pa = { x: a.boatX, z: a.boatZ },
          pb = { x: b.boatX, z: b.boatZ };
        expect(b.moored).toBe(b.docked);
        expect(wharfClear(pb)).toBe(true);
        expect(wharfSegmentClear(pa, pb)).toBe(true);
        if (a.docked !== b.docked) {
          boundaries++;
          expect(Math.hypot(pa.x - pb.x, pa.z - pb.z)).toBeLessThan(0.005);
          expect(Math.abs(Math.atan2(Math.sin(a.yaw - b.yaw), Math.cos(a.yaw - b.yaw)))).toBeLessThan(0.005);
          expect(b.time).toBeGreaterThanOrEqual(a.time);
          // Frame cadence can vary under software GL. Verify both samples against
          // their actual wave phase rather than mistaking elapsed swell for a jump.
          for (const f of [a, b]) {
            const expected = dockBoatWaterPose(
              { x: f.boatX, z: f.boatZ, yaw: f.yaw },
              f.time,
              f.sampleSwell,
              f.sampleBoost,
            );
            expect(f.hullY).toBeCloseTo(expected.y, 5);
            expect(f.roll).toBeCloseTo(expected.roll, 5);
            expect(f.pitch).toBeCloseTo(expected.pitch, 5);
          }
        }
      }
      expect(boundaries).toBe(2);
      await menu(page, 'Inventory');
      await expect(page.getByRole('dialog')).toBeVisible();
    },
  );
}
test('reduced motion uses a validated route and keeps direct jobs', async ({ page }) => {
  await boot(page, '&renderer=webgl', true);
  await menu(page, 'Cast off');
  await menu(page, 'Chart');
  await page
    .getByRole('dialog', { name: 'Your chart' })
    .getByRole('button', { name: 'Boat', exact: true })
    .press('Enter');
  await expect.poll(async () => (await frame(page)).boatZ).toBeLessThan(-7.8);
  await menu(page, 'Wheelhouse');
  await expect(page.locator('main.wl')).toHaveAttribute('data-dock', 'true');
  await expect
    .poll(async () => ({ docked: (await frame(page)).docked, moored: (await frame(page)).moored }))
    .toEqual({ docked: true, moored: true });
  const f = await frame(page);
  expect(f.time).toBe(0);
  expect(Math.hypot(f.boatX - DOCK_BOAT_POSE.x, f.boatZ - DOCK_BOAT_POSE.z)).toBeLessThan(0.005);
  await menu(page, 'Inventory');
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('a live return is cancellable through Jobs and context loss does not resume it', async ({ page }) => {
  test.setTimeout(300_000);
  await boot(page, '&renderer=webgl');
  await menu(page, 'Cast off');
  await menu(page, 'Chart');
  await page
    .getByRole('dialog', { name: 'Your chart' })
    .getByRole('button', { name: 'Boat', exact: true })
    .press('Enter');
  await expect.poll(async () => (await frame(page)).boatZ, { timeout: 90000 }).toBeLessThan(-7.8);
  await menu(page, 'Wheelhouse');
  await expect.poll(async () => (await frame(page)).returning).toBe(true);
  await menu(page, 'Inventory');
  await expect(page.getByRole('dialog', { name: 'Inventory' })).toBeVisible();
  await expect.poll(async () => (await frame(page)).returning).toBe(false);
  expect((await frame(page)).docked).toBe(false);
  await page.getByRole('button', { name: 'Close the inventory' }).press('Enter');
  await menu(page, 'Wheelhouse');
  await expect.poll(async () => (await frame(page)).returning).toBe(true);
  await page.locator('.wl-stage canvas').evaluate((canvas: HTMLCanvasElement) => {
    const ext = canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context');
    if (!ext) throw new Error('WEBGL_lose_context unavailable');
    ext.loseContext();
  });
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'fallback');
  await expect(page.locator('main.wl')).not.toHaveAttribute('data-dock', 'true');
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 60000 });
  await expect.poll(async () => (await frame(page)).returning).toBe(false);
  expect((await frame(page)).docked).toBe(false);
  await menu(page, 'Inventory');
  await expect(page.getByRole('dialog', { name: 'Inventory' })).toBeVisible();
});

/** Pilot the actual controller at controlled frame intervals, independently of GPU throughput.
 * Only suppress the expensive GL draw calls during long telemetry-only transits, restoring
 * them before the readiness and arrival frames. The scene loop, fixed physics and route
 * remain unchanged, and a failed predicate always restores the real renderer.
 */
async function driveTransit(page: Page, arrived: () => Promise<boolean>) {
  await page.evaluate(() => {
    const proto = WebGL2RenderingContext.prototype;
    const names = ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'] as const;
    const before = names.map((name) => [name, Object.getOwnPropertyDescriptor(proto, name)] as const);
    for (const name of names)
      Object.defineProperty(proto, name, { configurable: true, writable: true, value: () => undefined });
    Reflect.set(window, 'restoreRecoveryDrawing', () => {
      for (const [name, descriptor] of before) {
        if (descriptor) Object.defineProperty(proto, name, descriptor);
        else Reflect.deleteProperty(proto, name);
      }
      Reflect.deleteProperty(window, 'restoreRecoveryDrawing');
    });
  });
  try {
    // Up to 120 simulated seconds, matching the controller's bounded step
    // budget. Sample the actual rendered-loop telemetry, never a debug setter.
    for (let i = 0; i < 2500; i++) {
      await page.clock.fastForward(48);
      if (await arrived()) return;
    }
    throw new Error('Recovery route did not reach its expected waypoint');
  } finally {
    await page.evaluate(() => Reflect.get(window, 'restoreRecoveryDrawing')());
  }
}

async function pauseAfterPaint(page: Page) {
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 60_000));
}

test('a recovered wharf resumes distant sea before a physical return', async ({ page }) => {
  test.setTimeout(300_000);
  let requests = 0;
  await page.route('**/models/wheelhouse-dock*.glb', async (route) => {
    if (++requests === 1) await route.fulfill({ status: 200, body: 'invalid GLB' });
    else await route.continue();
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install();
  await page.goto('/?wheelhouse=sea&renderer=webgl&debug=1&stats=1');
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 60000 });
  await expect(page.locator('.wl-stage')).toHaveAttribute('data-wharf', 'unavailable');
  await page.getByRole('button', { name: 'Hide diagnostics' }).click();
  await pauseAfterPaint(page);
  await menu(page, 'Chart');
  await page
    .getByRole('dialog', { name: 'Your chart' })
    .getByRole('button', { name: 'Open water', exact: true })
    .press('Enter');
  await driveTransit(page, () =>
    page
      .locator('.wl-stage')
      .evaluate(
        (e) =>
          Math.hypot(
            Number(e.getAttribute('data-boat-x')) - 14.5,
            Number(e.getAttribute('data-boat-z')) - 10.5,
          ) < 0.25,
      ),
  );
  // Paint the reached sea pose before requesting the recovered scene.
  await page.clock.fastForward(48);
  const previous = await page.locator('.wl-stage').evaluate((e) => ({
    x: Number(e.getAttribute('data-boat-x')),
    z: Number(e.getAttribute('data-boat-z')),
  }));
  await menu(page, 'Wheelhouse');
  await page.clock.resume();
  await expect(page.locator('.wl-stage')).toHaveAttribute('data-wharf', 'shared', { timeout: 60000 });
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 60000 });
  await expect(page.locator('main.wl')).not.toHaveAttribute('data-dock', 'true');
  const resumed = await frame(page);
  expect(resumed.docked).toBe(false);
  expect(resumed.returning).toBe(true);
  expect(Math.hypot(resumed.boatX - previous.x, resumed.boatZ - previous.z)).toBeLessThan(1);
  expect(Math.hypot(resumed.boatX - DOCK_BOAT_POSE.x, resumed.boatZ - DOCK_BOAT_POSE.z)).toBeGreaterThan(10);
  // The restored renderer really painted the distant sea frame above. Drive
  // back through the real collision controller but restore drawing before the
  // physically aligned berth completion, not after it.
  await page.evaluate(() => {
    const samples: Frame[] = [];
    Reflect.set(window, 'recoveryFrames', samples);
    new MutationObserver((records) => {
      for (const record of records) {
        const data = (record.target as HTMLElement).getAttribute('data-dock-weather');
        if (data) samples.push(JSON.parse(data));
      }
    }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-dock-weather'] });
  });
  await pauseAfterPaint(page);
  await driveTransit(page, async () => {
    const f = await frame(page);
    expect(f.docked).toBe(false);
    return Math.hypot(f.boatX - DOCK_BOAT_POSE.x, f.boatZ - DOCK_BOAT_POSE.z) < 0.04;
  });
  for (let i = 0; i < 180 && !(await frame(page)).docked; i++) await page.clock.fastForward(48);
  await expect(page.locator('main.wl')).toHaveAttribute('data-dock', 'true');
  const final = await frame(page);
  expect(Math.hypot(final.boatX - DOCK_BOAT_POSE.x, final.boatZ - DOCK_BOAT_POSE.z)).toBeLessThan(0.005);
  expect(final).toMatchObject({ docked: true, moored: true });
  const samples: Frame[] = await page.evaluate(() => Reflect.get(window, 'recoveryFrames'));
  expect(samples.length).toBeGreaterThan(20);
  let position = { x: resumed.boatX, z: resumed.boatZ };
  for (const sample of samples) {
    const next = { x: sample.boatX, z: sample.boatZ };
    expect(wharfSegmentClear(position, next)).toBe(true);
    position = next;
  }
});
