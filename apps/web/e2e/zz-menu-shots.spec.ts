// TEMPORARY: prints one picture of the phone inventory into the CI log. Removed before merge.
import { expect, test } from '@playwright/test';

test('menu pictures phone inventory', async ({ page }, info) => {
  if (info.project.name !== 'iPhone 17 Pro') return;
  test.setTimeout(240_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/');
  await page.getByRole('button', { name: 'Menu', exact: true }).click({ timeout: 90_000 });
  await page.getByRole('button', { name: /^Inventory/ }).click();
  await expect(page.locator('.w-item').first()).toBeVisible();
  await page.waitForTimeout(4000);
  const b = (await page.screenshot({ type: 'jpeg', quality: 80, scale: 'css' })).toString('base64');
  console.log('WL_B64_BEGIN phone-inventory.jpg');
  console.log(b.replace(/(.{4000})/g, '$1\n'));
  console.log('WL_B64_END phone-inventory.jpg');
});
