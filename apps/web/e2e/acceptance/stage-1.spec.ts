import type { Page } from '@playwright/test';
import { expect, overflowX, test } from '../fixtures';

/**
 * Stage 1 acceptance: what must stay true while agents work through the stage on their own
 * (docs/studio/ROADMAP.md, #547). These are owner-locked (CODEOWNERS) so a session can't loosen
 * them to get a green run; a task adds its own tests next to its code, and a new gate test here
 * goes in its own PR for the owner to review.
 */

/** Waits for the stage; true when the scene runs live, false when this browser has no WebGL 2. */
async function settle(page: Page) {
  const stage = page.locator('main.wl');
  await expect(stage).toBeVisible({ timeout: 20_000 });
  const gpu = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));
  if (!gpu) return false;
  await expect(stage).toHaveAttribute('data-shown', 'live', { timeout: 20_000 });
  return true;
}

test.describe('Stage 1 gate', () => {
  test('a cold start reaches the boat and fills the screen without sideways scroll', async ({ page }) => {
    await page.goto('/');
    await settle(page);
    const size = page.viewportSize();
    const box = await page.locator('.wl-stage').boundingBox();
    expect(box?.width).toBe(size?.width);
    expect(box?.height).toBe(size?.height);
    expect(await overflowX(page)).toBeLessThanOrEqual(0);
  });

  test('Jobs is one tap away without a cast and reaches a job page', async ({ page }) => {
    await page.goto('/');
    const jobs = page.getByRole('button', { name: 'Jobs', exact: true });
    await expect(jobs).toBeVisible({ timeout: 20_000 });
    await jobs.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Jobs' });
    await dialog.locator('.w-page-line').first().press('Enter');
    await expect(dialog.getByRole('button', { name: 'Back to Jobs' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Close Jobs' }).click();
    await expect(dialog).toBeHidden();
  });

  test('the phone test address shows the renderer and the clock on the stats line', async ({ page }) => {
    await page.goto('/?renderer=webgl&stats');
    const drew = await settle(page);
    const stats = page.locator('.wl-stats');
    await expect(stats).toBeVisible();
    await expect(stats).toContainText(drew ? 'WebGL 2' : 'still picture');
    await expect(stats).toContainText(/\d+:\d\d/);
  });
});
