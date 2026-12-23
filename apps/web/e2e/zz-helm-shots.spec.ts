// TEMPORARY: prints pictures of the sea buttons into the CI log. Removed before merge.
import { expect, type Page, test } from '@playwright/test';
import { overflowX, smallTargets } from './fixtures';

const painting = (page: Page, on: boolean) =>
  page.evaluate((paint) => {
    const gl = WebGL2RenderingContext.prototype as unknown as Record<string, unknown>;
    const w = window as unknown as { __draws?: Record<string, unknown> };
    const names = ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced'];
    w.__draws ??= Object.fromEntries(names.map((n) => [n, gl[n]]));
    for (const n of names) gl[n] = paint ? w.__draws[n] : () => undefined;
  }, on);

const shoot = async (page: Page, name: string) => {
  const problems = {
    name,
    overflow: await overflowX(page),
    small: await smallTargets(page),
    boxes: await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.wl-hud button.iron, .wl-landing')]
        .filter((el) => el.offsetParent !== null || el.getClientRects().length > 0)
        .map((el) => {
          const r = el.getBoundingClientRect();
          return `${el.textContent?.trim().slice(0, 30)} ${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`;
        }),
    ),
    font: await page.evaluate(() => document.fonts.check('16px HelmStamp')),
  };
  console.log(`WL_PROBLEMS [${JSON.stringify(problems)}]`);
  const b = (
    await page.screenshot({ type: 'jpeg', quality: 72, scale: 'css', animations: 'allow', caret: 'initial' })
  ).toString('base64');
  console.log(`WL_B64_BEGIN ${name}.jpg`);
  console.log(b.replace(/(.{4000})/g, '$1\n'));
  console.log(`WL_B64_END ${name}.jpg`);
};

for (const size of ['phone', 'desk1440', 'desk1920'] as const) {
  test(`helm pictures ${size}`, async ({ page }, info) => {
    if (info.project.name !== 'iPhone 17 Pro') return;
    test.setTimeout(240_000);
    if (size === 'desk1440') await page.setViewportSize({ width: 1440, height: 900 });
    if (size === 'desk1920') await page.setViewportSize({ width: 1920, height: 1080 });
    // Playwright's own screenshot trips the CSP in WebKit, so this file skips the console fixture.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/');
    const main = page.locator('main.wl');
    await expect(main).toHaveAttribute('data-shown', 'live', { timeout: 90_000 });
    await page.waitForTimeout(3000);
    await shoot(page, `helm-${size}-start`);
    await painting(page, false);
    await page.getByRole('button', { name: 'Cast at ripples with fish' }).first().press('Enter');
    const ring = page.getByRole('dialog', { name: 'Fishing line' });
    await expect(ring).toBeVisible({ timeout: 90_000 });
    await ring.getByRole('button', { name: 'Hang back' }).click();
    await expect(page.getByRole('button', { name: 'Cast here' })).toBeVisible();
    await painting(page, true);
    await page.waitForTimeout(4000);
    await shoot(page, `helm-${size}-float`);
    if (size !== 'phone') return;
    for (const place of ['Bellwatch', 'Open water'] as const) {
      await painting(page, false);
      await page.getByRole('button', { name: 'Open your chart' }).click();
      const chart = page.getByRole('dialog', { name: 'Your chart' });
      await chart.getByRole('button', { name: place === 'Bellwatch' ? /^Bellwatch$/ : /Open water/ }).click();
      await expect(page.locator('.w-place')).toHaveText(place, { timeout: 90_000 });
      await painting(page, true);
      await page.waitForTimeout(5000);
      await shoot(page, `helm-${size}-${place === 'Bellwatch' ? 'town' : 'openwater'}`);
    }
  });
}
