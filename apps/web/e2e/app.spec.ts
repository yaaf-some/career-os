import type { Page } from '@playwright/test';
import { axeViolations, expect, overflowX, smallTargets, test } from './fixtures';

/**
 * Since W2/W3 the world starts at the Boat, drawn live with three.js (ADR-044,
 * #448), with fishing floats, the wet note catch, the unified logbook job page (no separate sheet),
 * the chart with four warm lamp colours, and a pure-opacity Reduce Motion crossfade.
 */

/**
 * How long the scene may take to start, and the boat to sail to a chart place. Both are paced by the
 * renderer, which is software GL on CI runners: the checks wait on the real signals (`data-shown`,
 * the place label), and these only bound how long a slow frame rate may take to produce them.
 */
const SCENE_MS = 60_000;
const SAIL_MS = 45_000;

/** Whether this browser can give the scene a GPU context at all (headless runs may not). */
const canDraw = (page: Page) => page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));

/** Waits until the scene has started (`live`) or, where the browser has no GPU, keeps the fallback. */
async function settle(page: Page) {
  const stage = page.locator('main.wl');
  await expect(stage).toBeVisible({ timeout: SCENE_MS });
  if (await canDraw(page)) {
    await expect(stage).toHaveAttribute('data-shown', 'live', { timeout: SCENE_MS });
    await expect(stage).not.toHaveAttribute('data-backend', 'none');
    return true;
  }
  await expect(page.locator('.wl-stage')).toBeVisible();
  test.info().annotations.push({ type: 'gpu', description: 'no WebGL 2 here; checked the fallback only' });
  return false;
}

/**
 * Keeps the game loop running and throws the drawing away, for checks that read only the sailing
 * telemetry. On a CI runner the GPU is software, so each drawn frame costs a large part of a second
 * and a few hundred stepped frames do not fit in a test's time limit. The loop, the physics and the
 * scene's own code still run for every frame; only the draw calls do nothing.
 */
const stopPainting = (page: Page) =>
  page.evaluate(() => {
    const gl = WebGL2RenderingContext.prototype;
    for (const name of [
      'drawArrays',
      'drawElements',
      'drawArraysInstanced',
      'drawElementsInstanced',
    ] as const) {
      gl[name] = () => undefined;
    }
  });

/**
 * A picture of the stage, for telling a moving scene from a still one. Chromium only: in WebKit
 * every Playwright screenshot first adds a `<style>` to sync animations
 * (`shouldToggleStyleSheetToSyncAnimations`), which the app's CSP (no inline style) refuses with a
 * console error. There the frame rate on the `?stats` line stands in for the pictures.
 */
const shot = (page: Page) =>
  // The `?stats` line sits over the stage and its clock ticks, so it is masked out of the picture.
  page.screenshot({ animations: 'allow', caret: 'initial', mask: [page.locator('.wl-stats')] });

/** Frames drawn in the last second, from the `?stats` line (0 until the loop has run a second). */
async function fps(page: Page) {
  const text = (await page.locator('.wl-stats').textContent()) ?? '';
  return Number(/(\d+) fps/.exec(text)?.[1] ?? Number.NaN);
}

/** The logbook, chart and inventory sit behind the Menu button on the sea. */
async function fromMenu(page: Page, name: RegExp | string) {
  await page.getByRole('button', { name: 'Menu', exact: true }).click();
  await page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name }).click();
}

test('?measure runs every switch on one tap and offers p50 and p95 for each to copy', async ({ page }) => {
  // This checks the quick report with real frames. Bound its software-rendered pixel work while
  // keeping the desktop layout. The rest of the desktop suite still uses the configured viewport.
  const viewport = page.viewportSize();
  if (viewport && viewport.width > 960) await page.setViewportSize({ width: 960, height: 600 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/?measure=quick');
  if (!(await settle(page))) return;
  const panel = page.getByRole('region', { name: 'Speed test', exact: true });
  await panel.getByRole('button', { name: 'Start' }).click();
  await expect(panel.getByRole('button', { name: 'Copy' })).toBeVisible({ timeout: SCENE_MS });
  const report = panel.locator('pre');
  await expect(report).toContainText('QUICK test, not a benchmark');
  await expect(report).toContainText('not GPU presentation');
  await expect(report).not.toContainText('INCOMPLETE');
  for (const label of ['Everything on', 'Sea detail off', 'Cliffs off', 'Everything on again']) {
    await expect(report).toContainText(
      new RegExp(`${label}: \\d+\\.\\d / \\d+\\.\\d \\([1-9]\\d* observed intervals\\)`),
    );
  }
  // The scene is still being drawn once every part is back.
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live');
});

test('?testsail shows labelled Broken Coast marker buoys, planned crossing times, and passes axe', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/?testsail&stats&renderer=webgl');
  await settle(page);
  await expect(page.locator('main.wl')).toHaveAttribute('data-testsail', 'true');

  // Normal bay markers are hidden so only the empty-water markers show.
  await expect(page.locator('.wl-harbour-tag:visible')).toHaveCount(0);
  await expect(page.locator('.wl-fish-spot:visible')).toHaveCount(0);
  for (const name of ['Wheelhouse', 'Last Watch', 'Bellwatch', 'Millhaven', 'Sunken Sun', 'Bell Marsh']) {
    await expect(page.locator('.wl-testsail-tag', { hasText: name })).toBeVisible();
  }

  // Open the test sail panel and verify crossing times and jump controls.
  await page.getByRole('button', { name: /Test sail/ }).click();
  const panel = page.getByRole('region', { name: 'Broken Coast test sail' });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: /Millhaven/ }).first()).toContainText(/\b39 s\b/);

  // Jump to Last Watch and check the longest crossing (Bell Marsh, about 2 minutes).
  await panel.getByRole('button', { name: 'Last Watch', exact: true }).click();
  await expect(panel.getByRole('button', { name: /Bell Marsh/ }).first()).toContainText(/\b1:58\b/);
  await panel.getByRole('button', { name: 'Close' }).click();

  expect(await overflowX(page)).toBeLessThanOrEqual(0);
  expect(await smallTargets(page)).toEqual([]);
  expect(await axeViolations(page)).toEqual([]);
});

test.describe('The Boat', () => {
  test('a sharp joystick turn carries momentum and release coasts to rest', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.clock.install({ time: new Date('2026-06-01T12:00:00Z') });
    await page.goto('/?wheelhouse=sea&stats&renderer=webgl');
    expect(await settle(page)).toBe(true);
    const stage = page.locator('.wl-stage');
    await expect(stage).toHaveAttribute('data-speed', '0');
    await stopPainting(page);
    // Jump once to a fixed virtual instant after boot, even on a slow software renderer.
    await page.clock.pauseAt(new Date('2026-06-01T13:00:00Z'));
    // Direct sea starts at the north fairway with the north-facing orbit.
    // Screen-up thrust must move north into open water, not back into the wharf.
    const launchBox = (await page.locator('.wl-bay-touch').boundingBox())!;
    const launchX = launchBox.x + launchBox.width * 0.38;
    const launchY = launchBox.y + launchBox.height * 0.79;
    const launch = await stage.evaluate((el) => ({
      x: Number(el.getAttribute('data-boat-x')),
      z: Number(el.getAttribute('data-boat-z')),
    }));
    await page.mouse.move(launchX, launchY);
    await page.mouse.down();
    await page.mouse.move(launchX, launchY - 46);
    for (let i = 0; i < 16; i++) await page.clock.fastForward(48);
    await page.mouse.up();
    const thrust = await stage.evaluate((el) => ({
      x: Number(el.getAttribute('data-boat-x')),
      z: Number(el.getAttribute('data-boat-z')),
    }));
    expect(launch.z - thrust.z).toBeGreaterThan(0.3);
    expect(Math.abs(thrust.x - launch.x)).toBeLessThan(0.08);
    // The normal launch is now beside a solid wharf. Sail into the fairway through
    // the actual Chart controller before measuring unobstructed helm momentum.
    await page.getByRole('button', { name: 'Menu', exact: true }).press('Enter');
    await page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Chart' }).press('Enter');
    await page
      .getByRole('dialog', { name: 'Your chart' })
      .getByRole('button', { name: 'Sail to the shoal' })
      .press('Enter');
    let inFairway = false;
    for (let i = 0; i < 600; i++) {
      await page.clock.fastForward(48);
      inFairway = await stage.evaluate(
        (el) =>
          Math.hypot(
            Number(el.getAttribute('data-boat-x')) + 4,
            Number(el.getAttribute('data-boat-z')) + 14,
          ) < 0.3 && Number(el.getAttribute('data-speed')) === 0,
      );
      if (inFairway) break;
    }
    expect(inFairway).toBe(true);
    // Find an unobstructed real water point in the lower control zone. The
    // newly visible role cues can legitimately overlap the old fixed test point.
    const helm = await page.locator('.wl-bay-touch').evaluate((el) => {
      const box = el.getBoundingClientRect();
      for (const yFrac of [0.79, 0.83, 0.87])
        for (const xFrac of [0.62, 0.5, 0.38, 0.72, 0.28]) {
          const x = box.x + box.width * xFrac,
            y = box.y + box.height * yFrac;
          if (document.elementFromPoint(x, y) === el) return { x, y };
        }
      return null;
    });
    if (!helm) throw new Error('No unobstructed water helm control');
    const { x, y } = helm;
    const sample = async (frames: number) => {
      for (let i = 0; i < frames; i++) await page.clock.fastForward(48);
      return stage.evaluate((el) => ({
        yaw: Number(el.getAttribute('data-heading')),
        speed: Number(el.getAttribute('data-speed')),
      }));
    };
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 46, y);
    const departure = await sample(5);
    const cruise = await sample(28);
    expect(departure.speed).toBeGreaterThan(0.4);
    expect(cruise.speed).toBeGreaterThan(departure.speed + 1);
    await page.mouse.move(x, y - 46);
    const entering = await sample(4);
    const leaving = await sample(24);
    expect(entering.yaw - cruise.yaw).toBeGreaterThan(0.2);
    expect(entering.yaw - cruise.yaw).toBeLessThan(0.9);
    expect(leaving.yaw - cruise.yaw).toBeGreaterThan(1.35);
    expect(entering.speed).toBeGreaterThan(cruise.speed * 0.75);
    await page.mouse.up();
    const coast = await sample(12);
    expect(coast.speed / leaving.speed).toBeGreaterThan(0.45);
    expect(coast.speed / leaving.speed).toBeLessThan(0.7);
    const stopped = await sample(100);
    expect(stopped.speed).toBe(0);
    expect(stopped.yaw).toBeCloseTo(leaving.yaw, 4);
  });

  test('opens on the Boat with floats, hidden place list and passes axe', async ({ page }) => {
    await page.goto('/?wheelhouse=sea');
    await settle(page);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('.w-place')).toHaveText('Boat');
    const places = page.getByRole('navigation', { name: 'Places' });
    await expect(places.getByRole('button', { name: /Boat, you are here/ })).toHaveAttribute(
      'aria-current',
      'location',
    );
    await expect(places.getByRole('button', { name: /Open water, .*follow-up/ })).toBeVisible();
    await expect(page.locator('.w-cue, .wl-poster')).toHaveCount(0);

    const size = page.viewportSize();
    const box = await page.locator('.wl-stage').boundingBox();
    expect(box?.x).toBe(0);
    expect(box?.y).toBe(0);
    expect(box?.width).toBe(size?.width);
    expect(box?.height).toBe(size?.height);
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
  });

  test('records sightings on a quiet voyage and leaves the inventory two taps away', async ({ page }) => {
    await page.goto('/?wheelhouse=sea');
    if (!(await settle(page))) return;
    const chart = () => fromMenu(page, /^Chart/);
    await chart();
    await page.getByRole('button', { name: 'Dusk', exact: true }).click();
    await page.getByRole('button', { name: 'Sail to the shoal' }).click();
    await chart();
    await expect(page.locator('.wl-sightings')).toContainText('✓ Seen · Silver shoal');
    await expect(page.locator('.wl-sightings')).toContainText('✓ Seen · Gilded fish');
    await page.getByRole('button', { name: 'Watch the trench' }).click();
    await chart();
    await expect(page.locator('.wl-sightings')).toContainText('✓ Seen · Leviathan');
    await page.getByRole('button', { name: 'Sail south' }).click();
    await chart();
    await expect(page.locator('.wl-sightings')).toContainText('✓ Seen · South breakers');
    await page.getByRole('button', { name: 'Close the chart' }).click();
    await fromMenu(page, /^Inventory/);
    await expect(page.getByRole('dialog', { name: 'Inventory' })).toBeVisible();
  });

  test('Pulse reveals town names without gating fishing or the menu', async ({ page }) => {
    await page.goto('/?wheelhouse=sea');
    await settle(page);
    const pulse = page.getByRole('button', { name: 'Pulse the bay' });
    const label = page.locator('.wl-harbour-tag span').first();
    await expect(label).toHaveCSS('opacity', '0');
    await expect(page.locator('.h-menu')).toBeVisible();
    await expect(page.locator('.wl-fish-spot .wl-spot-cue').first()).toBeVisible();
    await expect(page.locator('.wl-fish-spot .wl-spot-cue').first()).toHaveCSS('animation-name', 'none');
    await fromMenu(page, /^Chart/);
    await pulse.click();
    await expect(page.locator('.wl-hud')).toHaveAttribute('data-bearings', 'true');
    await expect(label).toHaveCSS('opacity', '1');
    await expect(page.locator('.w-head, .wl-a2hs, .wl-pulse-btn')).toHaveCount(0);
    expect(await axeViolations(page)).toEqual([]);
    await fromMenu(page, /^Chart/);
    await pulse.click();
    await expect(label).toHaveCSS('opacity', '0');
  });

  test('the stage covers the screen with no legacy art and stays hidden from assistive tech', async ({
    page,
  }) => {
    await page.goto('/?wheelhouse=sea');
    await expect(page.locator('.wl-stage')).toHaveAttribute('aria-hidden', 'true');
    const fit = await page.evaluate(() => {
      const r = document.querySelector('.wl-stage')?.getBoundingClientRect();
      return r
        ? { l: r.left, t: r.top, r: r.right - window.innerWidth, b: r.bottom - window.innerHeight }
        : null;
    });
    expect(fit).not.toBeNull();
    expect(fit?.l).toBeLessThanOrEqual(0);
    expect(fit?.t).toBeLessThanOrEqual(0);
    expect(fit?.r).toBeGreaterThanOrEqual(0);
    expect(fit?.b).toBeGreaterThanOrEqual(0);
  });

  test('the scene’s canvas fills the stage once it runs', async ({ page }) => {
    await page.goto('/?wheelhouse=sea');
    if (!(await settle(page))) return;
    const canvas = page.locator('.wl-stage canvas');
    await expect(canvas).toHaveCount(1);
    await expect(canvas).toHaveAttribute('aria-hidden', 'true');
    const box = await canvas.boundingBox();
    const size = page.viewportSize();
    expect(box?.width).toBe(size?.width);
    expect(box?.height).toBe(size?.height);
  });

  test('a resize never shows an emptied canvas', async ({ page }) => {
    await page.goto('/?wheelhouse=sea');
    if (!(await settle(page))) return;
    const before = await page.locator('.wl-stage canvas').evaluate((c: HTMLCanvasElement) => c.height);
    // Resize observers run after the frame's drawing and before it is shown. This one is added after
    // the app's, so a canvas the app resized from its own is already empty when this one reads it.
    await page.evaluate(() => {
      const stage = document.querySelector('.wl-stage') as HTMLElement;
      const canvas = stage.querySelector('canvas') as HTMLCanvasElement;
      const first = stage.clientHeight;
      new ResizeObserver(() => {
        if (stage.clientHeight !== first) stage.dataset.seen ??= String(canvas.height);
      }).observe(stage);
    });
    const size = page.viewportSize() as { width: number; height: number };
    await page.setViewportSize({ width: size.width, height: size.height - 60 });
    await expect(page.locator('.wl-stage')).toHaveAttribute('data-seen', String(before), {
      timeout: SAIL_MS,
    });
    // The new size still arrives, with the next drawn frame.
    await expect
      .poll(() => page.locator('.wl-stage canvas').evaluate((c: HTMLCanvasElement) => c.height), {
        timeout: SAIL_MS,
      })
      .toBeLessThan(before);
  });

  test('the browser bar takes the solar sky’s colour (night & day)', async ({ page }) => {
    await page.addInitScript(() => {
      if (!localStorage.getItem('career-os-world-light')) {
        localStorage.setItem('career-os-world-light', 'night');
      }
    });
    await page.goto('/?wheelhouse=sea');
    await settle(page);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#0b2026');

    await page.evaluate(() => localStorage.setItem('career-os-world-light', 'day'));
    await page.reload();
    await settle(page);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#cfe0db');
    expect(await axeViolations(page)).toEqual([]);
  });

  test('the old screens are gone and lead back to the Boat', async ({ page }) => {
    test.setTimeout(120_000);
    for (const path of ['/today', '/search', '/session']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Not here.');
      await page.getByRole('link', { name: 'Back to the sea' }).click();
      await expect(page.locator('.w-place')).toHaveText('Wheelhouse', { timeout: SAIL_MS });
      await settle(page);
    }
    await expect(page.locator('a[href="/today"], a[href="/search"], a[href="/session"]')).toHaveCount(0);
  });

  test('the old preview address opens the Boat', async ({ page }) => {
    await page.goto('/next');
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('.w-place')).toHaveText('Wheelhouse', { timeout: SAIL_MS });
  });

  test('the inventory opens by keyboard without a cast', async ({ page }) => {
    await page.goto('/?wheelhouse=sea');
    const menu = page.getByRole('button', { name: 'Menu', exact: true });
    await expect(menu).toBeVisible({ timeout: 20_000 });
    await expect(menu).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    await menu.press('Enter');
    await page.getByRole('button', { name: /^Inventory/ }).press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Inventory' });
    await dialog.locator('.w-page-line').first().press('Enter');
    await dialog.getByRole('button', { name: 'Back to the inventory' }).click();
    await dialog.getByRole('button', { name: 'Close the inventory' }).click();
    await expect(dialog).toBeHidden();
  });

  test('the inventory is two taps away when the renderer fails to start', async ({ page }) => {
    // The browser claims a GPU but hands out no context, so the scene starts to boot and fails.
    await page.addInitScript(() => {
      if (!('gpu' in navigator)) {
        Object.defineProperty(navigator, 'gpu', { value: { requestAdapter: async () => null } });
      }
      const getContext = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, id: string, ...rest) {
        return /webgl|webgpu/.test(id) ? null : Reflect.apply(getContext, this, [id, ...rest]);
      } as typeof getContext;
    });
    // Both routes preserve the actual Inventory, independently of the in-world Job board.
    for (const view of ['sea', 'dock']) {
      const gaveUp = page.waitForEvent('console', {
        predicate: (m) => m.text().includes('The Boat stays a still picture'),
        timeout: SCENE_MS,
      });
      await page.goto(`/?wheelhouse=${view}&stats`);
      await gaveUp;
      const stage = page.locator('main.wl');
      await expect(stage).toHaveAttribute('data-shown', 'fallback');
      if (view === 'dock') await expect(stage).toHaveAttribute('data-dock', 'true');
      else {
        await expect(stage).not.toHaveAttribute('data-dock', 'true');
        await expect(page.getByRole('button', { name: /Open your logbook/ })).toBeVisible();
        await expect(page.locator('.wl-harbour-tag:visible')).toHaveCount(2);
        await expect(page.getByRole('button', { name: 'Cast at ripples with fish' }).first()).toBeVisible();
      }
      await expect(page.locator('.wl-stats')).toContainText('still picture');

      // Preserve the sea's pointer path and also verify the dock's accessible keyboard path.
      if (view === 'sea') await fromMenu(page, /^Inventory/);
      else {
        await page.getByRole('button', { name: 'Menu', exact: true }).press('Enter');
        await page
          .getByRole('dialog', { name: 'Menu' })
          .getByRole('button', { name: /^Inventory/ })
          .press('Enter');
      }
      const jobs = page.getByRole('dialog', { name: 'Inventory' });
      await expect(jobs.getByRole('heading', { name: 'Sea chest' })).toBeVisible();
      await expect(jobs.getByRole('heading', { name: 'Job board' })).toHaveCount(0);
      const first = jobs.locator('.w-page-line').first();
      if (view === 'sea') await first.click();
      else await first.press('Enter');
      await expect(jobs.getByRole('button', { name: 'Back to the inventory' })).toBeVisible();
      await expect(jobs.getByRole('heading', { name: 'Platform Engineer' })).toBeVisible();
    }
  });

  test('fishing spots carry zero job cards on the water and cast into the wet note, which turns straight into the logbook job page', async ({
    page,
  }) => {
    await page.goto('/?wheelhouse=sea');
    await settle(page);

    await expect(page.locator('.wl-buoy-tag')).toHaveCount(0);
    await expect(page.locator('.wl-more-below')).toHaveCount(0);
    await expect(page.locator('.wl-bottle-tag:visible')).toHaveCount(0);
    await expect(page.locator('main.wl')).not.toContainText(/Platform Engineer|Example Cloud|\b91\b/);

    const spotBtn = page.getByRole('button', { name: 'Cast at ripples with fish' }).first();
    await expect(spotBtn).toBeVisible();
    await expect(spotBtn).toHaveClass(/wl-fish-spot/);
    await expect(spotBtn).not.toContainText(/\b91\b/);
    await spotBtn.click();

    const noteDialog = page.getByRole('dialog');
    await expect(noteDialog.getByRole('heading', { name: 'Platform Engineer' })).toBeVisible();
    await expect(noteDialog.getByText('a strong match')).toBeVisible();
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);

    // The folded corner opens the unified job page in the logbook — never a separate sheet.
    await noteDialog.getByRole('button', { name: 'Read the posting' }).click();
    const logbook = page.getByRole('dialog', { name: 'Your logbook' });
    await expect(logbook).toBeVisible();
    await expect(page.locator('dialog.sheet[open]')).toHaveCount(0);
    await expect(logbook.getByText(/Example Cloud is hiring/)).toBeVisible();
    await expect(logbook.getByText(/3 of 5/)).toBeVisible();
    await expect(logbook.getByRole('button', { name: 'Keep it in the logbook' })).toBeVisible();
    await expect(logbook.getByRole('button', { name: 'Remove from list' })).toBeVisible();
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);

    await page.keyboard.press('Escape');
    await expect(logbook).toBeHidden();
  });

  test('the cabin opens the logbook index, turns to a job, its letter and CV, and passes axe', async ({
    page,
  }) => {
    await page.goto('/?wheelhouse=sea');
    await settle(page);

    await page.getByRole('button', { name: /Open your logbook/ }).click();
    const logbook = page.getByRole('dialog', { name: 'Your logbook' });
    await expect(logbook.getByRole('heading', { name: 'Your logbook' })).toBeVisible();
    await expect(logbook.getByText('Associate SRE')).toBeVisible();
    expect(await axeViolations(page)).toEqual([]);

    await logbook.getByRole('button', { name: /Associate SRE/ }).click();
    await expect(logbook.getByRole('heading', { name: 'Associate SRE' })).toBeVisible();
    await logbook.getByRole('button', { name: 'Write the letter' }).click();
    await expect(logbook.getByRole('heading', { name: 'The letter' })).toBeVisible();
    await expect(logbook.getByText('The cover note needs a template.')).toBeVisible();
    await expect(logbook.getByText('The tailored CV needs a CV template.')).toBeVisible();
    await expect(logbook.getByRole('button', { name: 'Fold and seal it' })).toBeVisible();
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
  });

  test('the chart stays aboard with four warm lamp colours (amber default) and passes axe in each', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    await page.goto('/?wheelhouse=sea');
    await settle(page);

    await expect(page.locator('.app')).toHaveAttribute('data-accent', 'amber');
    await fromMenu(page, /^Chart/);
    const chart = page.getByRole('dialog', { name: 'Your chart' });
    await expect(chart.getByRole('button', { name: 'Amber' })).toHaveAttribute('aria-pressed', 'true');
    await expect(chart.getByRole('button', { name: 'Add a job you found' })).toBeVisible();
    // S9-15: every target on the chart is at least 44 pt.
    for (const target of await chart.getByRole('button').all()) {
      const box = await target.boundingBox();
      expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
    }
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);

    for (const [id, label] of [
      ['tallow', 'Tallow'],
      ['hearth', 'Hearth'],
      ['copper', 'Copper'],
      ['amber', 'Amber'],
    ] as const) {
      await chart.getByRole('button', { name: label }).click();
      await expect(page.locator('.app')).toHaveAttribute('data-accent', id);
      expect(await axeViolations(page)).toEqual([]);
    }
  });

  test('with Reduce Motion the scene draws one still frame and crossfades cleanly', async ({
    page,
    browserName,
  }) => {
    await page.goto('/?wheelhouse=sea&stats');
    await expect(page.locator('main.wl')).toHaveAttribute('data-motion', 'still', { timeout: SCENE_MS });
    await expect(page.locator('main.wl')).toHaveAttribute('data-xfade', 'idle');
    if (!(await settle(page))) return;
    // No loop runs, so no frame rate is ever reported.
    await page.waitForTimeout(1500);
    expect(await fps(page)).toBe(0);
    if (browserName === 'webkit') return;
    const a = await shot(page);
    await page.waitForTimeout(1200);
    const b = await shot(page);
    expect(a.equals(b)).toBe(true);
  });

  test('the address switches for the phone test: WebGL 2 and the stats line', async ({ page }) => {
    await page.goto('/?wheelhouse=sea&renderer=webgl&stats');
    const drew = await settle(page);
    const stats = page.locator('.wl-stats');
    await expect(stats).toBeVisible();
    await expect(stats).toContainText(drew ? 'WebGL 2' : 'still picture');
    await expect(stats).toContainText(/\d+:\d\d/);
    if (drew) await expect(page.locator('main.wl')).toHaveAttribute('data-backend', 'webgl2');
  });

  test('installed iOS PWA viewport (393x852) fills the screen cleanly and passes axe', async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await page.goto('/?wheelhouse=sea');
    await settle(page);
    const box = await page.locator('.wl-stage').boundingBox();
    expect(box?.width).toBe(393);
    expect(box?.height).toBe(852);
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);
  });

  test('the ?debug Bay Inspector opens lazily without CSP errors and passes axe and target size', async ({
    page,
  }) => {
    await page.goto('/?debug');
    await settle(page);
    const inspector = page.getByRole('complementary', { name: 'Scene diagnostics' });
    await expect(inspector).toBeVisible();
    await expect(inspector.getByRole('heading', { name: 'Bay Inspector' })).toBeVisible();
    await expect(inspector.getByText('DRS DPR')).toBeVisible();
    expect(await smallTargets(page)).toEqual([]);
    expect(await axeViolations(page)).toEqual([]);

    await inspector.getByRole('button', { name: 'Hide diagnostics' }).click();
    await expect(inspector).toBeHidden();
    await page.getByRole('button', { name: 'Debug' }).click();
    await expect(inspector).toBeVisible();
    await inspector.getByRole('button', { name: 'Pulse Bay' }).click();
    await inspector.getByRole('button', { name: 'Hide diagnostics' }).click();
    await fromMenu(page, /^Chart/);
    await page.getByRole('button', { name: 'Pulse the bay' }).click();
  });
});

test.describe('The Boat with motion allowed', () => {
  test.use({ reducedMotion: 'no-preference' });

  // Linux CI renders both live scenes concurrently in software. Keep the
  // desktop aspect ratio at half resolution for motion and input checks.
  // The layout suite above still exercises the full desktop viewport.
  test.beforeEach(async ({ page, browserName }) => {
    if (browserName === 'chromium') {
      await page.setViewportSize({ width: 640, height: 400 });
    }
  });

  test('the scene moves and keeps running without errors or a reload', async ({ page, browserName }) => {
    test.setTimeout(120_000);
    await page.goto('/?wheelhouse=sea&stats');
    await expect(page.locator('main.wl')).toHaveAttribute('data-motion', 'moving', { timeout: SCENE_MS });
    if (!(await settle(page))) return;
    const marker = await page.evaluate(() => {
      (window as unknown as { __boat: number }).__boat = performance.timeOrigin;
      return performance.timeOrigin;
    });
    // The loop is drawing frames.
    await expect.poll(() => fps(page), { timeout: 15_000 }).toBeGreaterThan(0);
    if (browserName !== 'webkit') {
      const a = await shot(page);
      await page.waitForTimeout(1000);
      const b = await shot(page);
      expect(a.equals(b)).toBe(false);
    }
    // Still the same page (no reload) and the scene remains live without GPU loss.
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => (window as unknown as { __boat?: number }).__boat)).toBe(marker);
    await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live');
    await expect(page.locator('.wl-stats')).not.toContainText('GPU lost');
  });

  test('tapping a fishing spot opens the Dredge catch ring', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/?wheelhouse=sea');
    await expect(page.locator('main.wl')).toHaveAttribute('data-motion', 'moving', { timeout: SCENE_MS });
    if (!(await settle(page))) return;
    // The sail to the spot is paced by frames, and only the page's controls are read from here on.
    await stopPainting(page);

    await fromMenu(page, /^Chart/);
    const assist = page.getByRole('button', { name: /Auto-cast near fishing spots/ });
    await expect(assist).toHaveAttribute('aria-pressed', 'false');
    await assist.click();
    await expect(assist).toHaveAttribute('aria-pressed', 'true');
    await assist.click();
    await page.keyboard.press('Escape');
    const spot = page.locator('.wl-fish-spot').first();
    await spot.click({ force: true });
    await expect(page.locator('.wl-ring-veil')).toBeVisible({ timeout: SAIL_MS });
    await page.getByRole('button', { name: 'Hang back' }).click();
    await expect(page.locator('.wl-ring-veil')).toBeHidden();
  });

  test('the inventory is one tap away during a cast', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/?wheelhouse=sea');
    await expect(page.locator('main.wl')).toHaveAttribute('data-motion', 'moving', { timeout: SCENE_MS });
    // The timing ring only runs with a live scene and motion on; Reduce Motion goes straight to the note.
    expect(await settle(page)).toBe(true);
    await stopPainting(page);
    // The spot is a moving, projected target, so use its keyboard action.
    await page.getByRole('button', { name: 'Cast at ripples with fish' }).first().press('Enter');
    const ring = page.getByRole('dialog', { name: 'Fishing line' });
    await expect(ring).toBeVisible({ timeout: SAIL_MS });

    await ring.getByRole('button', { name: 'Inventory', exact: true }).click();
    const jobs = page.getByRole('dialog', { name: 'Inventory' });
    await expect(jobs.locator('.w-page-line').first()).toBeVisible();
    await expect(ring).toBeHidden();
    await jobs.getByRole('button', { name: 'Close the inventory' }).click();
    await expect(jobs).toBeHidden();
    await expect(ring).toBeHidden();
  });

  // Both approaches start in open water outside the procedural island SDF.
  for (const obstacle of [
    { name: 'rock', x: 26.92, z: -17.07, clearance: 0.65 },
    { name: 'cannery pier', x: 29.92, z: -15.39, clearance: 0.85 },
  ]) {
    test(`the boat makes contact with the ${obstacle.name} and stays outside`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 360 });
      await page.clock.install();
      await page.goto('/?lookdev=saltworks-cannery-day&live=1&hud=1&stats');
      await expect(page.locator('html')).toHaveAttribute('data-pois', 'ready', { timeout: SCENE_MS });
      const stage = page.locator('.wl-stage');
      await expect(stage).toHaveAttribute('data-boat-x', /./);
      // Only the boat's telemetry is read from here on.
      await stopPainting(page);
      await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)));
      const touch = await page.locator('.wl-bay-touch').boundingBox();
      if (!touch) throw new Error('missing sailing controls');
      const x = touch.x + touch.width * 0.38,
        y = touch.y + touch.height * 0.76;
      await page.mouse.move(x, y);
      await page.mouse.down();
      const yaw = Math.atan2(-8.5, 4);
      let previous = { x: 22, z: -10.5 };
      let closest = Infinity;
      let lastDistance = Infinity;
      for (let i = 0; i < 35; i++) {
        const [bx, bz] = await stage.evaluate((el) => [
          Number(el.getAttribute('data-boat-x')),
          Number(el.getAttribute('data-boat-z')),
        ]);
        const dx = obstacle.x - bx,
          dz = obstacle.z - bz;
        lastDistance = Math.hypot(dx, dz);
        closest = Math.min(closest, lastDistance);
        expect(lastDistance).toBeGreaterThan(obstacle.clearance);
        // Check the travel segment too, so one update cannot jump across the solid core.
        const sx = bx - previous.x;
        const sz = bz - previous.z;
        const fraction = Math.max(0, Math.min(1, -(dx * sx + dz * sz) / (sx * sx + sz * sz || 1)));
        expect(Math.hypot(dx + fraction * sx, dz + fraction * sz)).toBeGreaterThan(obstacle.clearance);
        previous = { x: bx, z: bz };
        await page.mouse.move(
          x + (50 * (dx * Math.cos(yaw) - dz * Math.sin(yaw))) / lastDistance,
          y + (50 * (dx * Math.sin(yaw) + dz * Math.cos(yaw))) / lastDistance,
        );
        // Each render can advance three 60 Hz physics steps. Give software WebKit
        // the same 200 ms of sailing time with four renders instead of twelve.
        for (let frame = 0; frame < 4; frame++) await page.clock.fastForward(50);
      }
      await page.mouse.up();
      expect(closest).toBeLessThan(3.5);
      expect(lastDistance).toBeLessThan(3.5);
    });
  }

  test('a live catch advances through a miss, retry, Wet Note and Logbook', async ({ page }) => {
    test.setTimeout(120_000);
    // The catch ring runs on game time: one step per animation frame, capped at 0.05 s.
    // A slow software renderer therefore stretches every wall-clock wait. Once the ring
    // is up this test takes over the animation clock and hands out frames itself, so
    // each step is a fixed 48 ms of game time however slowly the page draws. The scene
    // keeps emitting real telemetry, which re-renders the Stage between the steps.
    const STEP_MS = 48;
    await page.addInitScript(() => {
      const w = window as unknown as {
        __take: () => void;
        __queued: () => number;
        __step: (ms: number) => { angle: number | null; label: string | null };
        __commits: number;
      };
      let manual = false;
      let now = 0;
      const queue = new Map<number, FrameRequestCallback>();
      let nextId = 1_000_000;
      const nativeRaf = window.requestAnimationFrame.bind(window);
      const nativeCancel = window.cancelAnimationFrame.bind(window);
      const nativeNow = performance.now.bind(performance);
      window.requestAnimationFrame = (cb) => {
        if (!manual) return nativeRaf(cb);
        const id = nextId++;
        queue.set(id, cb);
        return id;
      };
      window.cancelAnimationFrame = (id) => {
        queue.delete(id);
        nativeCancel(id);
      };
      performance.now = () => (manual ? now : nativeNow());
      w.__take = () => {
        manual = true;
        now = nativeNow();
      };
      w.__queued = () => queue.size;
      w.__step = (ms) => {
        now += ms;
        const due = [...queue.values()];
        queue.clear();
        for (const cb of due) cb(now);
        const needle = document.querySelector('.wl-ring-needle');
        const angle = needle
          ? (Math.atan2(Number(needle.getAttribute('cy')) - 55, Number(needle.getAttribute('cx')) - 55) +
              2 * Math.PI) %
            (2 * Math.PI)
          : null;
        return { angle, label: document.querySelector('.wl-ring-tap')?.textContent ?? null };
      };
      // A stub DevTools hook counts React commits: each telemetry update from the
      // scene commits a re-render of the Stage.
      w.__commits = 0;
      Object.defineProperty(window, '__REACT_DEVTOOLS_GLOBAL_HOOK__', {
        configurable: true,
        value: {
          supportsFiber: true,
          isDisabled: false,
          renderers: new Map(),
          inject: () => 1,
          checkDCE: () => {},
          onScheduleFiberRoot: () => {},
          onCommitFiberUnmount: () => {},
          onCommitFiberRoot: () => {
            w.__commits += 1;
          },
        },
      });
    });
    await page.goto('/?wheelhouse=sea&renderer=webgl');
    test.skip(!(await settle(page)), 'Requires live rendering and its telemetry updates');
    // The ring and the note are page elements; the frames stepped below need not be drawn.
    await stopPainting(page);
    const spot = page.getByRole('button', { name: 'Cast at ripples with fish' }).first();
    await expect(spot).toBeVisible();
    // A moving, projected target never settles enough for Playwright's pointer
    // click stability check on software rendering. Use its keyboard action.
    await spot.press('Enter');
    const ring = page.getByRole('dialog', { name: 'Fishing line' });

    // The boat sails to the spot on game time too (one capped step per frame), so on a slow software
    // renderer the wall-clock wait for the ring is what used to time out. Take over the clock right
    // away and hand out the frames ourselves: the sail takes the same number of steps however slowly
    // the page draws. Wait for the frame already in flight to land in our queue first, so that no
    // step is spent on nothing.
    await page.evaluate(() => (window as unknown as { __take: () => void }).__take());
    await page.waitForFunction(() => (window as unknown as { __queued: () => number }).__queued() > 0, null, {
      polling: 50,
      timeout: SCENE_MS,
    });
    const hasRing = () => page.evaluate(() => document.querySelector('.wl-ring-needle') !== null);
    for (let i = 0; i < 900 && !(await hasRing()); i++) {
      await page.evaluate(
        (ms) => (window as unknown as { __step: (ms: number) => unknown }).__step(ms),
        STEP_MS,
      );
    }
    await expect(ring).toBeVisible({ timeout: SAIL_MS });
    // A frame must be queued again before the ring is stepped.
    await page.waitForFunction(() => (window as unknown as { __queued: () => number }).__queued() > 0, null, {
      polling: 50,
      timeout: SCENE_MS,
    });

    type Snap = { angle: number | null; label: string | null };
    await page.evaluate(() => (window as unknown as { __take: () => void }).__take());
    await page.waitForFunction(() => (window as unknown as { __queued: () => number }).__queued() > 0, null, {
      polling: 50,
      timeout: SCENE_MS,
    });
    const commits = () => page.evaluate(() => (window as unknown as { __commits: number }).__commits);
    /** One frame of game time; returns the needle angle and the tap button's label after it. */
    const step = () =>
      page.evaluate((ms) => (window as unknown as { __step: (ms: number) => Snap }).__step(ms), STEP_MS);
    /** Steps frames until `done` holds; a stuck ring fails here after `max` frames. */
    async function framesUntil(done: (s: Snap) => boolean | Promise<boolean>, max: number, what: string) {
      for (let i = 0; i < max; i++) {
        if (await done(await step())) return;
      }
      throw new Error(`${what} did not happen within ${max} frames`);
    }
    /** Steps frames until the needle sits in [start, end] rad, then taps. */
    async function tapAt(start: number, end: number) {
      await framesUntil(
        (s) => s.angle !== null && s.angle >= start && s.angle <= end,
        60,
        `the needle reaching ${start}..${end} rad`,
      );
      await page.evaluate(() => document.querySelector<HTMLButtonElement>('.wl-ring-tap')?.click());
    }

    // Tap in the sweep's first half, well short of the gold arc (3.52 rad on): a miss.
    await tapAt(0.2, 3.2);
    await expect(ring.getByRole('button', { name: 'Try again' })).toBeVisible();
    // The flash lasts 0.34 s of game time (8 steps), then the ring starts over from 0.
    // Allow three times that while telemetry keeps re-rendering the Stage.
    const before = await commits();
    await framesUntil((s) => s.label === 'Tap to catch', 24, 'the retry after a miss');
    // The scene sends telemetry from its frame loop, which now runs only when we step it, and React
    // may fold several updates into one commit. Waiting alone can therefore never reach the count:
    // keep handing out frames until it does. The sweep is a circle, so the tap below still finds it.
    await framesUntil(async () => (await commits()) > before + 2, 90, 'three telemetry re-renders');

    // The needle reaches the gold arc about 0.9 s later. A hit flashes "Caught!" for
    // 0.24 s, then the Wet Note replaces the ring.
    await tapAt(3.7, 4.4);
    await expect(ring.getByRole('button', { name: 'Caught!' })).toBeVisible();
    await framesUntil((s) => s.label === null, 15, 'the catch to finish');
    const note = page.getByRole('button', { name: 'Read the posting' });
    await expect(note).toBeVisible();
    await note.click();
    await expect(page.getByRole('dialog', { name: 'Your logbook' })).toBeVisible();
  });
});

test('the helm carries Menu, and the action button beside a float', async ({ page }) => {
  test.setTimeout(120_000);
  // Sailing to a float and casting from the boat both need motion.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/?wheelhouse=sea');
  await expect(page.locator('main.wl')).toHaveAttribute('data-motion', 'moving', { timeout: SCENE_MS });
  expect(await settle(page), 'the boat has to sail to a float').toBe(true);
  // The sail to the float is paced by frames, and only the page's controls are read from here on.
  await stopPainting(page);
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await expect(menu).toHaveText('Menu');
  expect(await smallTargets(page)).toEqual([]);
  await menu.click();
  const tags = page.getByRole('dialog', { name: 'Menu' });
  await expect(tags.getByRole('button', { name: /^Logbook/ })).toBeVisible();
  await expect(tags.getByRole('button', { name: /^Chart/ })).toBeVisible();
  await expect(tags.getByRole('button', { name: /^Inventory/ })).toBeVisible();
  expect(await smallTargets(page)).toEqual([]);
  expect(await axeViolations(page)).toEqual([]);
  await tags.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Cast at ripples with fish' }).first().press('Enter');
  const ring = page.getByRole('dialog', { name: 'Fishing line' });
  await expect(ring).toBeVisible({ timeout: SAIL_MS });
  await ring.getByRole('button', { name: 'Hang back' }).click();
  const cast = page.getByRole('button', { name: 'Cast here' });
  await expect(cast).toBeVisible();
  expect(await smallTargets(page)).toEqual([]);
  await cast.click();
  await expect(ring).toBeVisible();
});

test('a chart selection made while models load survives the first rendered frame', async ({ page }) => {
  let release: () => void = () => undefined;
  const loading = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/models/seaprops.*.glb', async (route) => {
    await loading;
    await route.continue();
  });
  try {
    await page.goto('/?wheelhouse=sea');
    await page.getByRole('button', { name: 'Continue without 3D' }).click();
    await fromMenu(page, /^Chart/);
    await page
      .getByRole('dialog', { name: 'Your chart' })
      .getByRole('button', { name: /^Bellwatch$/ })
      .click();
    await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'fallback');
    await expect(page.locator('.w-place')).toHaveText('Bellwatch', { timeout: SAIL_MS });
  } finally {
    release();
  }
  await settle(page);
  await expect(page.locator('.w-place')).toHaveText('Bellwatch', { timeout: SAIL_MS });
});

test('Open water surfaces drifting & 28-day edge bottles without numbers and handles nudge + let-go in Logbook', async ({
  page,
}) => {
  await page.goto('/?wheelhouse=sea');
  await settle(page);
  await expect(page.locator('.w-place')).toHaveText('Boat', { timeout: SAIL_MS });

  await fromMenu(page, /^Chart/);
  const chartDialog = page.getByRole('dialog', { name: 'Your chart' });
  await expect(chartDialog).toBeVisible();
  await chartDialog.getByRole('button', { name: /Open water/ }).click();

  await expect(page.locator('.w-place')).toHaveText('Open water', { timeout: SAIL_MS });
  await expect(page.locator('.wl-xfade')).toHaveCSS('transition-duration', '0s');
  await expect(page.locator('.wl-stage')).toHaveCSS('transition-property', 'opacity');
  const dueBottle = page.locator('.wl-bottle-tag[data-due="true"]').first();
  const edgeBottle = page.locator('.wl-bottle-tag[data-edge="true"]').first();
  await expect(dueBottle).toBeVisible();
  await expect(edgeBottle).toBeVisible();

  const tags = await page.locator('.wl-bottle-tag:visible').allInnerTexts();
  expect(tags.length).toBeGreaterThanOrEqual(2);
  for (const label of tags) {
    expect(label).not.toMatch(/\d/);
  }

  expect(await smallTargets(page)).toEqual([]);
  expect(await overflowX(page)).toBe(0);
  expect(await axeViolations(page)).toEqual([]);

  await dueBottle.click({ force: true });
  const logbook = page.getByRole('dialog', { name: 'Your logbook' });
  await expect(logbook).toBeVisible();
  await expect(logbook.getByRole('heading', { name: 'Site Reliability Engineer' })).toBeVisible();
  await expect(logbook.getByRole('button', { name: 'Copy the nudge' })).toBeVisible();
  await logbook.getByRole('button', { name: 'Close the logbook' }).click();
  await expect(logbook).toBeHidden();

  await edgeBottle.click({ force: true });
  await expect(logbook).toBeVisible();
  await expect(logbook.getByRole('heading', { name: 'Platform Engineer' })).toBeVisible();
  await expect(logbook.getByText(/Keep waiting two more weeks, or let it go\?/)).toBeVisible();
  await logbook.getByRole('button', { name: /Keep waiting until/ }).click();
  await expect(logbook.getByText(/Waiting until/)).toBeVisible();
  await logbook.getByRole('button', { name: 'Undo' }).click();
  await expect(logbook.getByRole('button', { name: 'Let it go' })).toBeVisible();
  await logbook.getByRole('button', { name: 'Let it go' }).click();
  await expect(logbook.getByText(/Let go\. Quiet, not erased\./)).toBeVisible();
});

test('Bellwatch & Millhaven expose Lighthouse, Signal shed, Boathouse, and Harbour office with accessible sheets', async ({
  page,
}) => {
  await page.goto('/?wheelhouse=sea');
  await settle(page);
  await expect(page.locator('.w-place')).toHaveText('Boat', { timeout: SAIL_MS });

  await fromMenu(page, /^Chart/);
  const chartDialog = page.getByRole('dialog', { name: 'Your chart' });
  await chartDialog.getByRole('button', { name: /^Bellwatch$/ }).click();

  await expect(page.locator('.w-place')).toHaveText('Bellwatch', { timeout: SAIL_MS });
  const lighthouse = page.locator('.wl-bld-tag[data-building="lighthouse"]');
  const signal = page.locator('.wl-bld-tag[data-building="signal"]');
  await expect(lighthouse).toBeVisible();
  await expect(signal).toBeVisible();

  expect(await smallTargets(page)).toEqual([]);
  expect(await overflowX(page)).toBe(0);
  expect(await axeViolations(page)).toEqual([]);

  await lighthouse.click({ force: true });
  const lhSheet = page.getByRole('dialog', { name: 'Lighthouse' });
  await expect(lhSheet).toBeVisible();
  await expect(lhSheet.getByRole('button', { name: 'Scan now' })).toBeVisible();
  await expect(lhSheet.getByRole('button', { name: 'Run extraction' })).toBeVisible();
  await expect(lhSheet.getByRole('heading', { name: 'Weekly postings' })).toBeVisible();
  await expect(lhSheet.getByRole('heading', { name: 'Usage today' })).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
  await lhSheet.getByRole('button', { name: 'Back to Bellwatch' }).click();
  await expect(lhSheet).toBeHidden();

  await signal.click({ force: true });
  const sigSheet = page.getByRole('dialog', { name: 'Signal shed' });
  await expect(sigSheet).toBeVisible();
  await expect(sigSheet.getByRole('group', { name: 'Lamp colour' })).toBeVisible();
  await expect(sigSheet.getByRole('group', { name: 'Light' })).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
  await sigSheet.getByRole('button', { name: 'Back to Bellwatch' }).click();
  await expect(sigSheet).toBeHidden();

  await fromMenu(page, /^Chart/);
  const chart2 = page.getByRole('dialog', { name: 'Your chart' });
  await chart2.getByRole('button', { name: /^Millhaven$/ }).click();

  await expect(page.locator('.w-place')).toHaveText('Millhaven', { timeout: SAIL_MS });
  const boathouse = page.locator('.wl-bld-tag[data-building="boathouse"]');
  const office = page.locator('.wl-bld-tag[data-building="office"]');
  await expect(boathouse).toBeVisible();
  await expect(office).toBeVisible();

  expect(await smallTargets(page)).toEqual([]);
  expect(await overflowX(page)).toBe(0);
  expect(await axeViolations(page)).toEqual([]);

  await boathouse.click({ force: true });
  const bhSheet = page.getByRole('dialog', { name: 'Boathouse' });
  await expect(bhSheet).toBeVisible();
  await expect(bhSheet.getByRole('button', { name: /Your facts/ })).toBeVisible();
  await expect(bhSheet.getByRole('button', { name: /CV template/ })).toBeVisible();
  await expect(bhSheet.getByRole('button', { name: /Cover note template/ })).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
  await bhSheet.getByRole('button', { name: 'Back to Millhaven' }).click();
  await expect(bhSheet).toBeHidden();

  await office.click({ force: true });
  const offSheet = page.getByRole('dialog', { name: 'Harbour office' });
  await expect(offSheet).toBeVisible();
  await expect(offSheet.getByRole('heading', { name: 'Replies' })).toBeVisible();
  await expect(offSheet.getByRole('button', { name: 'Open your logbook' })).toBeVisible();
  await expect(offSheet.getByRole('heading', { name: 'Milestones' })).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
  await offSheet.getByRole('button', { name: 'Back to Millhaven' }).click();
  await expect(offSheet).toBeHidden();
});

test('Living solar light keeps contrast, touch targets, and overflow clean across Dawn, Day, Dusk, and Night', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto('/?wheelhouse=sea');
  await settle(page);

  await fromMenu(page, /^Chart/);
  const chart = page.getByRole('dialog', { name: 'Your chart' });

  for (const [label, expected] of [
    ['Dawn', 'dawn'],
    ['Day', 'day'],
    ['Dusk', 'dusk'],
    ['Night', 'night'],
  ] as const) {
    await chart.getByRole('button', { name: label }).click();
    await expect(page.locator('main.wl')).toHaveAttribute('data-time', expected);
    expect(await axeViolations(page)).toEqual([]);
  }

  await chart.getByRole('button', { name: 'Day' }).click();
  await chart.getByRole('button', { name: 'Close the chart' }).click();
  await expect(page.locator('main.wl')).toHaveAttribute('data-time', 'day');
  expect(await smallTargets(page)).toEqual([]);
  expect(await overflowX(page)).toBe(0);
  expect(await axeViolations(page)).toEqual([]);
});

test('landing opens on the calm 3D Wheelhouse dock with Menu, Cast off to sea, and Wheelhouse return', async ({
  page,
}) => {
  test.setTimeout(120_000);
  await page.goto('/');
  await settle(page);
  const stage = page.locator('main.wl');
  await expect(stage).toHaveAttribute('data-dock', 'true');
  await expect(page.locator('.w-place')).toHaveText('Wheelhouse');

  // Menu keeps Logbook, Chart, and Inventory two taps away from the dock.
  const menu = page.getByRole('button', { name: 'Menu', exact: true });
  await expect(menu).toBeVisible();
  expect(await overflowX(page)).toBeLessThanOrEqual(0);
  expect(await axeViolations(page)).toEqual([]);
  await menu.click();
  const dlg = page.getByRole('dialog', { name: 'Menu' });
  await expect(dlg.getByRole('button', { name: /^Logbook/ })).toBeVisible();
  await expect(dlg.getByRole('button', { name: /^Chart/ })).toBeVisible();
  await expect(dlg.getByRole('button', { name: /^Inventory/ })).toBeVisible();
  await dlg.getByRole('button', { name: 'Close' }).click();

  // Cast off switches smoothly into the sea without reloading back into the dock.
  await fromMenu(page, /^Chart/);
  await page
    .getByRole('dialog', { name: 'Your chart' })
    .getByRole('button', { name: /^Boat$/ })
    .click();
  await expect(stage).not.toHaveAttribute('data-dock', 'true', { timeout: SCENE_MS });
  expect(new URL(page.url()).searchParams.get('wheelhouse')).toBe('sea');
  await expect(page.locator('.w-place')).toHaveText('Boat');

  // Return to Wheelhouse dock from Menu.
  await fromMenu(page, /^Wheelhouse/);
  await expect(stage).toHaveAttribute('data-dock', 'true', { timeout: SCENE_MS });
  expect(new URL(page.url()).searchParams.get('wheelhouse')).toBeNull();
});

test('Wheelhouse Board opens real job slips, not the inventory chest', async ({ page, hasTouch }) => {
  await page.setViewportSize(hasTouch ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await page.goto('/');
  if (!(await settle(page))) return;
  const boardHit = page.getByRole('button', { name: /^Board/ });
  // On a portrait display the board starts to the right of the view: turn towards it
  // using the game's keyboard pan, then interact with the actual projected station.
  for (let i = 0; i < 7; i++) await page.keyboard.press('ArrowRight');
  await expect(boardHit).toBeVisible({ timeout: SCENE_MS });
  if (hasTouch) await boardHit.tap();
  else await boardHit.click();
  const board = page.getByRole('dialog', { name: 'Job board' });
  await expect(board.getByRole('heading', { name: 'Job board' })).toBeVisible();
  await expect(board.locator('.w-inventory')).toHaveCount(0);
  const slip = board.locator('.w-board-slips').getByRole('button').first();
  await expect(slip).toBeVisible();
  expect(await overflowX(page)).toBe(0);
  expect(await axeViolations(page)).toEqual([]);
  await slip.click();
  await board.getByRole('button', { name: 'Back to the board' }).click();
  await board.getByRole('button', { name: 'Close the board' }).click();
  await expect(board).toBeHidden();
  await fromMenu(page, /^Inventory/);
  await expect(page.getByRole('dialog', { name: 'Inventory' })).toBeVisible();
});
