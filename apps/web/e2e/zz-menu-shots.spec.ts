// TEMPORARY: prints pictures of the menu, action button and inventory into the CI log. Removed before merge.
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
      [...document.querySelectorAll<HTMLElement>('.wl-helm button, .w-seatag, .w-item, .wl-landing')]
        .filter((el) => el.getClientRects().length > 0)
        .slice(0, 8)
        .map((el) => {
          const r = el.getBoundingClientRect();
          return `${el.textContent?.trim().slice(0, 24)} ${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`;
        }),
    ),
    items: await page.locator('.w-item').count(),
    shelves: await page.locator('.w-shelf').allTextContents(),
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
  test(`menu pictures ${size}`, async ({ page }, info) => {
    if (info.project.name !== 'iPhone 17 Pro') return;
    test.setTimeout(240_000);
    if (size === 'desk1440') await page.setViewportSize({ width: 1440, height: 900 });
    if (size === 'desk1920') await page.setViewportSize({ width: 1920, height: 1080 });
    // Playwright's own screenshot trips the CSP in WebKit, so this file skips the console fixture.
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/');
    await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 90_000 });
    await painting(page, false);
    await page.getByRole('button', { name: 'Cast at ripples with fish' }).first().press('Enter');
    const ring = page.getByRole('dialog', { name: 'Fishing line' });
    await expect(ring).toBeVisible({ timeout: 90_000 });
    await ring.getByRole('button', { name: 'Hang back' }).click();
    await expect(page.getByRole('button', { name: 'Cast here' })).toBeVisible();
    await painting(page, true);
    await page.waitForTimeout(4000);
    await shoot(page, `menu-${size}-sea`);
    await painting(page, false);
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.waitForTimeout(800);
    await shoot(page, `menu-${size}-open`);
    await page.getByRole('button', { name: /^Inventory/ }).click();
    await expect(page.locator('.w-item').first()).toBeVisible();
    await page.waitForTimeout(1500);
    await shoot(page, `menu-${size}-inventory`);
    if (size !== 'phone') return;
    await page.locator('.w-inventory').evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await page.waitForTimeout(500);
    await shoot(page, `menu-${size}-inventory-end`);
    await page.getByRole('button', { name: 'Close the inventory' }).click();
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.getByRole('button', { name: 'Open your chart' }).click();
    await page
      .getByRole('dialog', { name: 'Your chart' })
      .getByRole('button', { name: /^Millhaven$/ })
      .click();
    await expect(page.locator('.w-place')).toHaveText('Millhaven', { timeout: 90_000 });
    await painting(page, true);
    await page.waitForTimeout(5000);
    await shoot(page, `menu-${size}-town`);
    await painting(page, false);
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await page.waitForTimeout(800);
    await shoot(page, `menu-${size}-town-open`);
  });
}
