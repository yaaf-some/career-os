import { readFileSync } from 'node:fs';
import { expect, type Locator, type Page, test } from '@playwright/test';

/**
 * [S9-21] The standalone Wheelhouse (apps/wheelhouse): loft, main room and boat shed in one tall
 * picture. It is a static page with no build, so the test serves its files straight from disk.
 *
 * As in lookdev-webkit.spec.ts, on a `cloud-` or `wheelhouse` branch (or with `WL_PRINT_SHOTS=1`) the
 * pictures are also printed as base64, because sessions can read job logs but not download artifacts.
 */
const ORIGIN = 'http://wheelhouse.test';
const ROOT = new URL('../../wheelhouse/', import.meta.url);
const TYPES: Record<string, string> = {
  css: 'text/css',
  html: 'text/html',
  js: 'text/javascript',
  webp: 'image/webp',
};
const PRINT =
  process.env.WL_PRINT_SHOTS === '1' || /(^|\/)cloud-|wheelhouse/.test(process.env.GITHUB_HEAD_REF ?? '');

async function open(page: Page) {
  await page.route(`${ORIGIN}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname.slice(1) || 'index.html';
    try {
      await route.fulfill({
        body: readFileSync(new URL(path, ROOT)),
        contentType: TYPES[path.split('.').pop() ?? ''] ?? 'application/octet-stream',
      });
    } catch {
      await route.fulfill({ status: 404, body: '' });
    }
  });
  await page.goto(`${ORIGIN}/`);
  await expect(page.locator('#hut.ready')).toBeVisible();
  await expect.poll(() => levelInView(page)).toBe('room');
}

/** The level under the middle of the screen. */
const levelInView = (page: Page) =>
  page.evaluate(() => {
    const middle = window.innerHeight / 2;
    return [...document.querySelectorAll<HTMLElement>('.level')].find((level) => {
      const box = level.getBoundingClientRect();
      return box.top <= middle && box.bottom >= middle;
    })?.dataset.level;
  });

test('every station is reached by touch or click, leans in, and Back leans out', async ({
  page,
  hasTouch,
}, testInfo) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const phone = testInfo.project.name === 'iPhone 17 Pro';
  await page.setViewportSize(phone ? { width: 390, height: 844 } : { width: 1440, height: 900 });
  await open(page);

  const press = (target: Locator) => (hasTouch ? target.tap() : target.click());
  const stations = page.getByRole('navigation', { name: 'Wheelhouse stations' });
  const dialog = page.getByRole('dialog');
  const shot = async (name: string) => {
    await page.evaluate(() => document.fonts.ready);
    const jpg = await page.screenshot({ type: 'jpeg', quality: 70, scale: 'css' });
    const file = `wheelhouse-${phone ? 'iphone' : 'desktop'}-${name}.jpg`;
    await testInfo.attach(file, { body: jpg, contentType: 'image/jpeg' });
    if (PRINT) console.log(`WL_B64_BEGIN ${file}\n${jpg.toString('base64')}\nWL_B64_END ${file}`);
  };
  const leanAndBack = async (name: RegExp) => {
    const top = () => page.locator('#hut').evaluate((hut) => hut.scrollTop);
    await press(stations.getByRole('button', { name }));
    await expect(dialog).toBeVisible();
    await expect(page.locator('.level.leaning')).toHaveCount(1);
    const before = await top();
    await press(dialog.getByRole('button', { name: 'Back' }));
    await expect(dialog).toBeHidden();
    await expect(page.locator('.level.leaning')).toHaveCount(0);
    expect(Math.abs((await top()) - before)).toBeLessThan(2);
  };

  await shot('1-room');
  for (const name of [/^Job board/, /^Window/, /^Wall of notes/, /^Desk/, /^Catch table/])
    await leanAndBack(name);
  // The owner's rule: no explaining lines. A thing with nothing behind it shows only Back.
  const onlyBack = async (name: RegExp, file?: string) => {
    await press(stations.getByRole('button', { name }));
    await expect(dialog).toHaveText('‹ Back');
    if (file) await shot(file);
    await press(dialog.getByRole('button', { name: 'Back' }));
    await expect(dialog).toBeHidden();
  };
  await onlyBack(/^Catch table/);
  await press(stations.getByRole('button', { name: /^Window/ }));
  await expect(dialog).not.toContainText(/pull request|checks/i);
  await page.waitForTimeout(900); // the card finishes fading in
  await shot('1b-window');
  await press(dialog.getByRole('button', { name: 'Back' }));
  await expect(dialog).toBeHidden();

  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  const lit = await theme();
  await press(page.locator('.wick'));
  expect(await theme()).not.toBe(lit);
  await press(page.locator('.wick'));
  await press(page.locator('.bell'));
  await expect(page.locator('.bell')).toHaveAttribute('aria-pressed', 'true');

  await press(stations.getByRole('button', { name: '▲ Loft' }));
  await expect.poll(() => levelInView(page)).toBe('loft');
  await shot('2-loft');
  await press(page.locator('.loft .ladder'));
  await expect.poll(() => levelInView(page)).toBe('room');
  await press(stations.getByRole('button', { name: '▼ Boat shed' }));
  await expect.poll(() => levelInView(page)).toBe('shed');
  await shot('3-shed');
  await expect(page.locator('.loft, .shed').locator('p, small, h2')).toHaveCount(0);
  for (const name of [/^Chart/, /^Bench/, /^Boat/]) await leanAndBack(name);
  await onlyBack(/^Boat/, '3b-boat');

  // Half way between two levels: one continuous picture, not separate pages.
  await page.locator('#hut').evaluate((hut) => {
    hut.scrollTop -= window.innerHeight / 2;
  });
  await shot('4-climbing');

  // With motion on, the view zooms towards what was tapped.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await press(stations.getByRole('button', { name: /^Job board/ }));
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(900);
  await shot('5-leaning');

  const small = await page
    .locator('.level button, .level a, .back')
    .evaluateAll((all) =>
      all
        .filter((el) => (el as HTMLElement).offsetWidth < 44 || (el as HTMLElement).offsetHeight < 44)
        .map((el) => el.className),
    );
  expect(small, 'targets under 44px').toEqual([]);

  if (!phone) {
    await press(dialog.getByRole('button', { name: 'Back' }));
    await expect(dialog).toBeHidden();
    await page.setViewportSize({ width: 1920, height: 1080 });
    await expect.poll(() => levelInView(page)).toBe('room');
    await page.waitForTimeout(900); // the card and the lean-out finish
    await shot('6-wide');
  }
  expect(errors, 'page errors').toEqual([]);
});

test('the keyboard reaches every level, and Reduce Motion leans in with no zoom', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => levelInView(page)).toBe('loft');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => levelInView(page)).toBe('room');
  await page.keyboard.press('ArrowDown');
  await expect.poll(() => levelInView(page)).toBe('shed');

  // Focusing a station brings its level into view, so Tab order is enough to reach any of them.
  const desk = page.getByRole('button', { name: 'Desk', exact: true });
  await desk.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(page.locator('.level.leaning')).toHaveCSS('transform', 'none');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(desk).toBeFocused();
});
