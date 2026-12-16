import type { Page } from '@playwright/test';
import { axeViolations, expect, overflowX, smallTargets, test } from './fixtures';

/**
 * Since W2/W3 the world starts at the Boat, drawn live with three.js behind a poster (ADR-044,
 * #448), with fishing floats, the wet note catch, the unified logbook job page (no separate sheet),
 * the chart with four warm lamp colours, living cues, and a pure-opacity Reduce Motion crossfade.
 */

/** Whether this browser can give the scene a GPU context at all (headless runs may not). */
const canDraw = (page: Page) => page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));

/** Waits until the scene has started (`live`) or, where the browser has no GPU, keeps the poster. */
async function settle(page: Page) {
  const stage = page.locator('main.wl');
  await expect(stage).toBeVisible();
  if (await canDraw(page)) {
    await expect(stage).toHaveAttribute('data-shown', 'live', { timeout: 20_000 });
    await expect(stage).not.toHaveAttribute('data-backend', 'none');
    return true;
  }
  await expect(page.locator('.wl-poster')).toBeVisible();
  test.info().annotations.push({ type: 'gpu', description: 'no WebGL 2 here; checked the poster only' });
  return false;
}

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

test.describe('The Boat', () => {
  test('opens on the Boat with floats, living cues, hidden place list and passes axe', async ({ page }) => {
    await page.goto('/');
    await settle(page);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.locator('.w-place')).toHaveText('Boat');
    const places = page.getByRole('navigation', { name: 'Places' });
    await expect(places.getByRole('button', { name: /Boat, you are here/ })).toHaveAttribute(
      'aria-current',
      'location',
    );
    await expect(places.getByRole('button', { name: /Open water, .*follow-up/ })).toBeVisible();
    await expect(places.getByRole('button', { name: /Below, .*just under your line/ })).toBeVisible();
    await expect(page.locator('.w-cue[data-dir="right"]')).toHaveAttribute('data-kind', 'gull');
    await expect(page.locator('.w-cue[data-dir="down"]')).toHaveAttribute('data-kind', 'lantern');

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

  test('the poster covers the screen with the scene’s part of the frame and the art stays hidden from assistive tech', async ({
    page,
  }) => {
    await page.goto('/');
    const poster = page.locator('.wl-poster');
    await expect(poster).toBeAttached();
    await expect(poster).toHaveAttribute('alt', '');
    await expect(page.locator('.wl-stage')).toHaveAttribute('aria-hidden', 'true');
    const fit = await page.evaluate(() => {
      const r = document.querySelector('.wl-poster')?.getBoundingClientRect();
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
    await page.goto('/');
    if (!(await settle(page))) return;
    const canvas = page.locator('.wl-stage canvas');
    await expect(canvas).toHaveCount(1);
    await expect(canvas).toHaveAttribute('aria-hidden', 'true');
    const box = await canvas.boundingBox();
    const size = page.viewportSize();
    expect(box?.width).toBe(size?.width);
    expect(box?.height).toBe(size?.height);
  });

  test('the browser bar takes the solar sky’s colour (night & day)', async ({ page }) => {
    await page.addInitScript(() => {
      if (!localStorage.getItem('career-os-world-light')) {
        localStorage.setItem('career-os-world-light', 'night');
      }
    });
    await page.goto('/');
    await settle(page);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#0b2026');

    await page.evaluate(() => localStorage.setItem('career-os-world-light', 'day'));
    await page.reload();
    await settle(page);
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#cfe0db');
    expect(await axeViolations(page)).toEqual([]);
  });

  test('the old screens are gone and lead back to the Boat', async ({ page }) => {
    for (const path of ['/today', '/search', '/session']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Not here.');
      await page.getByRole('link', { name: 'Back to the sea' }).click();
      await expect(page.locator('.w-place')).toHaveText('Boat');
    }
    await expect(page.locator('a[href="/today"], a[href="/search"], a[href="/session"]')).toHaveCount(0);
  });

  test('the old preview address opens the Boat', async ({ page }) => {
    await page.goto('/next');
    await expect(page).toHaveURL(/\/$/);
    await expect(page.locator('.w-place')).toHaveText('Boat');
  });

  test('fishing floats carry no scores and cast into the wet note, which turns straight into the logbook job page', async ({
    page,
  }) => {
    await page.goto('/');
    await settle(page);

    const floatBtn = page.getByRole('button', { name: /Platform Engineer/ });
    await expect(floatBtn).toBeVisible();
    await expect(floatBtn).not.toContainText(/\b91\b/);
    await floatBtn.click();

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
    await page.goto('/');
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
    test.setTimeout(60_000);
    await page.goto('/');
    await settle(page);

    await expect(page.locator('.app')).toHaveAttribute('data-accent', 'amber');
    await page.getByRole('button', { name: 'Open your chart' }).click();
    const chart = page.getByRole('dialog', { name: 'Your chart' });
    await expect(chart.getByRole('button', { name: 'Amber' })).toHaveAttribute('aria-pressed', 'true');
    await expect(chart.getByRole('button', { name: 'Add a job you found' })).toBeVisible();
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
    await page.goto('/?stats');
    await expect(page.locator('main.wl')).toHaveAttribute('data-motion', 'still');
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
    await page.goto('/?renderer=webgl&stats');
    const drew = await settle(page);
    const stats = page.locator('.wl-stats');
    await expect(stats).toBeVisible();
    await expect(stats).toContainText(drew ? 'WebGL 2' : 'still picture');
    await expect(stats).toContainText(/\d+:\d\d/);
    if (drew) await expect(page.locator('main.wl')).toHaveAttribute('data-backend', 'webgl2');
  });

  test('installed iOS PWA viewport (393x852) fills the screen cleanly and passes axe', async ({ page }) => {
    await page.setViewportSize({ width: 393, height: 852 });
    await page.goto('/');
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
    await page.getByRole('button', { name: 'Pulse the bay' }).click();
  });
});

test.describe('The Boat with motion allowed', () => {
  test.use({ reducedMotion: 'no-preference' });

  test('the scene moves and keeps running without errors or a reload', async ({ page, browserName }) => {
    test.setTimeout(45_000);
    await page.goto('/?stats');
    await expect(page.locator('main.wl')).toHaveAttribute('data-motion', 'moving');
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

  test('Look below dives cleanly and tapping a buoy opens the Dredge catch ring', async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/');
    await expect(page.locator('main.wl')).toHaveAttribute('data-motion', 'moving');
    if (!(await settle(page))) return;

    await page.locator('.wl-below-btn').click();
    await expect(page.locator('.w-place')).toHaveText('Below');
    await page.locator('.wl-below-btn').click();
    await expect(page.locator('.w-place')).toHaveText('Boat');

    const buoy = page.locator('.wl-buoy-tag').first();
    await buoy.click({ force: true });
    await expect(page.locator('.wl-ring-veil')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Hang back' }).click();
    await expect(page.locator('.wl-ring-veil')).toBeHidden();
  });
});

test('Open water surfaces drifting & 28-day edge bottles without numbers and handles nudge + let-go in Logbook', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('.w-place')).toHaveText('Boat');

  await page.getByRole('button', { name: 'Open your chart' }).click();
  const chartDialog = page.getByRole('dialog', { name: 'Your chart' });
  await expect(chartDialog).toBeVisible();
  await chartDialog.getByRole('button', { name: /Open water/ }).click();

  await expect(page.locator('.w-place')).toHaveText('Open water');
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

test('Harbour exposes Lighthouse, Boathouse, and Harbour office with accessible paper sheets', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page.locator('.w-place')).toHaveText('Boat');

  await page.getByRole('button', { name: 'Open your chart' }).click();
  const chartDialog = page.getByRole('dialog', { name: 'Your chart' });
  await chartDialog.getByRole('button', { name: /^Harbour$/ }).click();

  await expect(page.locator('.w-place')).toHaveText('Harbour');
  const lighthouse = page.locator('.wl-bld-tag[data-building="lighthouse"]');
  const boathouse = page.locator('.wl-bld-tag[data-building="boathouse"]');
  const office = page.locator('.wl-bld-tag[data-building="office"]');
  await expect(lighthouse).toBeVisible();
  await expect(boathouse).toBeVisible();
  await expect(office).toBeVisible();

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
  await lhSheet.getByRole('button', { name: 'Back to Harbour' }).click();
  await expect(lhSheet).toBeHidden();

  await boathouse.click({ force: true });
  const bhSheet = page.getByRole('dialog', { name: 'Boathouse' });
  await expect(bhSheet).toBeVisible();
  await expect(bhSheet.getByRole('button', { name: /Your facts/ })).toBeVisible();
  await expect(bhSheet.getByRole('button', { name: /CV template/ })).toBeVisible();
  await expect(bhSheet.getByRole('button', { name: /Cover note template/ })).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
  await bhSheet.getByRole('button', { name: 'Back to Harbour' }).click();
  await expect(bhSheet).toBeHidden();

  await office.click({ force: true });
  const offSheet = page.getByRole('dialog', { name: 'Harbour office' });
  await expect(offSheet).toBeVisible();
  await expect(offSheet.getByRole('heading', { name: 'Replies' })).toBeVisible();
  await expect(offSheet.getByRole('heading', { name: 'Milestones' })).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
  await offSheet.getByRole('button', { name: 'Back to Harbour' }).click();
  await expect(offSheet).toBeHidden();
});

test('Below and Seabed surface reef stones, skill weights, and seabed cards at 393x852 and pass axe', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.setViewportSize({ width: 393, height: 852 });
  await page.goto('/');
  await expect(page.locator('.w-place')).toHaveText('Boat');

  await page.getByRole('button', { name: 'Open your chart' }).click();
  const chart = page.getByRole('dialog', { name: 'Your chart' });
  await chart.getByRole('button', { name: /^Below$/ }).click();

  await expect(page.locator('.w-place')).toHaveText('Below');
  await expect(page.locator('main.wl')).toHaveAttribute('data-below', 'true');
  await expect(page.locator('.wl-stone-tag', { hasText: 'Systems Administrator' })).toBeVisible();
  const weight = page.locator('.wl-weight-tag', { hasText: 'Terraform' });
  await expect(weight).toBeVisible();

  expect(await smallTargets(page)).toEqual([]);
  expect(await overflowX(page)).toBe(0);
  expect(await axeViolations(page)).toEqual([]);

  await weight.click({ force: true });
  await expect(weight).toHaveAttribute('aria-expanded', 'true');
  const liftPanel = page.getByRole('region', { name: 'Jobs held by Terraform' });
  await expect(liftPanel).toBeVisible();
  await expect(liftPanel.getByRole('button', { name: /Network Engineer/ })).toBeVisible();
  expect(await smallTargets(page)).toEqual([]);
  expect(await overflowX(page)).toBe(0);
  expect(await axeViolations(page)).toEqual([]);
  await liftPanel.getByRole('button', { name: 'Put down' }).click();
  await expect(liftPanel).toBeHidden();

  await page.getByRole('button', { name: 'Dive to Seabed' }).click();
  await expect(page.locator('.w-place')).toHaveText('Seabed');
  await expect(page.locator('main.wl')).toHaveAttribute('data-seabed', 'true');
  const sunk = page.locator('.wl-sunk-tag', { hasText: 'Solutions Engineer' });
  await expect(sunk).toBeVisible();

  expect(await smallTargets(page)).toEqual([]);
  expect(await overflowX(page)).toBe(0);
  expect(await axeViolations(page)).toEqual([]);

  await sunk.click({ force: true });
  const sunkDialog = page.getByRole('dialog', { name: 'Solutions Engineer' });
  await expect(sunkDialog).toBeVisible();
  await expect(sunkDialog.getByRole('button', { name: 'Bring it back' })).toBeVisible();
  expect(await axeViolations(page)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(sunkDialog).toBeHidden();

  await page.getByRole('button', { name: 'Back to boat' }).click();
  await expect(page.locator('.w-place')).toHaveText('Boat');
});

test('Living solar light keeps contrast, touch targets, and overflow clean across Dawn, Day, Dusk, and Night', async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.goto('/');
  await settle(page);

  await page.getByRole('button', { name: 'Open your chart' }).click();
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
