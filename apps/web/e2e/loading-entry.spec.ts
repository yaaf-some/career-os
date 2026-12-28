import { expect, test } from './fixtures';

test('cold document art survives route and model boot until the real first frame', async ({ page }) => {
  let releaseScript!: () => void;
  let releaseWharf!: () => void;
  let releaseLandscape!: () => void;
  let releaseTrawler!: () => void;
  let lateRequests = 0;
  const scriptHeld = new Promise<void>((resolve) => {
    releaseScript = resolve;
  });
  const wharfHeld = new Promise<void>((resolve) => {
    releaseWharf = resolve;
  });
  const landscapeHeld = new Promise<void>((resolve) => {
    releaseLandscape = resolve;
  });
  const trawlerHeld = new Promise<void>((resolve) => {
    releaseTrawler = resolve;
  });
  await page.route('**/models/landscape*.glb', async (route) => {
    lateRequests++;
    await landscapeHeld;
    await route.continue();
  });
  await page.route('**/models/trawler*.glb', async (route) => {
    lateRequests++;
    await trawlerHeld;
    await route.continue();
  });
  await page.route('**/assets/index-*.js', async (route) => {
    await scriptHeld;
    await route.continue();
  });
  await page.route('**/models/wheelhouse-dock*.glb', async (route) => {
    await wharfHeld;
    await route.continue();
  });
  try {
    await page.goto('/?renderer=webgl', { waitUntil: 'commit' });
    const initial = page.locator('#waterline-entry-initial');
    await expect(initial).toBeVisible();
    const backdrop = page.locator('#waterline-entry-backdrop');
    await expect(backdrop).toBeVisible();
    const image = backdrop.locator('img');
    await expect
      .poll(() => image.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0))
      .toBe(true);
    await expect(page.locator('main.wl')).toHaveCount(0);
    const art = await image.evaluate((img: HTMLImageElement) => img.currentSrc);
    expect(art).toContain('/entry/bay-dusk-');
    releaseScript();
    const stage = page.locator('main.wl');
    const cover = page.locator('.waterline-entry:not(#waterline-entry-initial)');
    await expect(stage).toHaveAttribute('data-loading', 'true');
    await expect(cover).toHaveAttribute('data-state', 'loading');
    await expect(cover).toBeVisible();
    await expect(initial).toBeHidden();
    await expect(stage).toHaveAttribute('inert', '');
    await expect(page.locator('.wl-stage canvas')).toHaveCount(0);
    expect(await image.evaluate((img: HTMLImageElement) => img.currentSrc)).toBe(art);
    releaseWharf();
    await expect.poll(() => lateRequests).toBeGreaterThanOrEqual(2);
    await expect(cover).toHaveAttribute('data-state', 'rigging');
    await expect(stage).toHaveAttribute('data-shown', 'fallback');
    releaseTrawler();
    await expect(page.locator('.wl-stage')).toHaveAttribute('data-trawler', 'v2', { timeout: 60_000 });
    await expect(cover).toBeVisible();
    await expect(stage).toHaveAttribute('data-shown', 'fallback');
    releaseLandscape();
    await expect(stage).toHaveAttribute('data-shown', 'live', { timeout: 60_000 });
    await expect(stage).not.toHaveAttribute('inert', '');
    await expect(cover).toBeHidden();
    await expect(backdrop).toBeHidden();
    await expect(page.locator('.wl-stage canvas')).toBeVisible();
  } finally {
    releaseScript();
    releaseWharf();
    releaseLandscape();
    releaseTrawler();
  }
});
