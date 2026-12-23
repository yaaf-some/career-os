// TEMPORARY: prints pictures of the chart into the CI log. Removed before merge.
import { expect, type Page, test } from '@playwright/test';
import { overflowX } from './fixtures';

const shoot = async (page: Page, name: string) => {
  const facts = {
    name,
    overflow: await overflowX(page),
    font: await page.evaluate(() => document.fonts.check('600 22px ScrapPencil')),
    boxes: await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('.w-chartpage button')].map((el) => {
        const r = el.getBoundingClientRect();
        return `${el.textContent?.trim()} ${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)}`;
      }),
    ),
  };
  console.log(`WL_PROBLEMS [${JSON.stringify(facts)}]`);
  const b = (await page.screenshot({ type: 'jpeg', quality: 76, scale: 'css', caret: 'initial' })).toString('base64');
  console.log(`WL_B64_BEGIN ${name}.jpg`);
  console.log(b.replace(/(.{4000})/g, '$1\n'));
  console.log(`WL_B64_END ${name}.jpg`);
};

for (const size of ['phone', 'desk1440', 'desk1920'] as const) {
  test(`chart pictures ${size}`, async ({ page }, info) => {
    if (info.project.name !== 'iPhone 17 Pro') return;
    test.setTimeout(180_000);
    if (size === 'desk1440') await page.setViewportSize({ width: 1440, height: 900 });
    if (size === 'desk1920') await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Open your chart' }).click({ timeout: 90_000 });
    await expect(page.getByRole('dialog', { name: 'Your chart' })).toBeVisible();
    await page.waitForTimeout(2500);
    await shoot(page, `chart-${size}`);
    await page.locator('.w-chartpage').evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await page.waitForTimeout(500);
    await shoot(page, `chart-${size}-end`);
  });
}
