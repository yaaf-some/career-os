import { writeFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

/**
 * One look-dev view in iPhone WebKit, with the renderer's draw calls and triangles.
 *
 * Cloud sessions have no Safari, so this is how they see the scene in the iPhone's engine: the
 * counts go to the log as one `WL_LOOKDEV {json}` line, and the picture is saved as
 * `lookdev-webkit.jpg` in the test's output folder. With `WL_PRINT_SHOTS=1`, or in CI on a branch
 * named like `feat/cloud-…`, the picture is also printed as base64 between `WL_B64_BEGIN` and `WL_B64_END`,
 * because sessions can read job logs but not download artifacts (docs/runbooks/cloud-sessions.md).
 *
 * This file uses the plain Playwright `test`, not ./fixtures: in WebKit every screenshot adds a
 * `<style>` that the app's CSP refuses with a console error, which the fixture would count as a
 * failure. Page errors still fail the test.
 */
const PRESET = 'bellwatch-dusk';

test('a look-dev view draws in iPhone WebKit and reports draw calls and triangles', async ({
  page,
  browserName,
}, testInfo) => {
  // One run is enough: only the iPhone 17 Pro project takes the picture (same pattern as app.spec.ts).
  if (browserName !== 'webkit' || testInfo.project.name !== 'iPhone 17 Pro') return;
  const pageErrors: string[] = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));

  await page.goto(`/?lookdev=${PRESET}&t=12`, { waitUntil: 'networkidle' });
  const canDraw = await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'));
  if (!canDraw) {
    testInfo.annotations.push({ type: 'gpu', description: 'no WebGL 2 in this WebKit; no picture taken' });
    return;
  }
  await expect(page.locator('main.wl')).toHaveAttribute('data-shown', 'live', { timeout: 60_000 });
  await page.waitForFunction(() => Number(document.documentElement.dataset.drawCalls ?? 0) > 0, null, {
    timeout: 30_000,
  });

  const stats = await page.evaluate(() => ({
    backend: document.querySelector('main.wl')?.getAttribute('data-backend'),
    drawCalls: Number(document.documentElement.dataset.drawCalls ?? 0),
    triangles: Number(document.documentElement.dataset.triangles ?? 0),
    viewport: `${window.innerWidth}x${window.innerHeight}@${window.devicePixelRatio}`,
  }));
  console.log(`WL_LOOKDEV ${JSON.stringify({ preset: PRESET, browser: browserName, ...stats })}`);

  const jpg = await page.screenshot({ type: 'jpeg', quality: 70, scale: 'css' });
  const file = testInfo.outputPath('lookdev-webkit.jpg');
  writeFileSync(file, jpg);
  if (process.env.WL_PRINT_SHOTS === '1' || /(^|\/)cloud-/.test(process.env.GITHUB_HEAD_REF ?? '')) {
    console.log(`WL_B64_BEGIN ${PRESET}.jpg\n${jpg.toString('base64')}\nWL_B64_END ${PRESET}.jpg`);
  }

  expect(stats.drawCalls).toBeGreaterThan(0);
  expect(stats.triangles).toBeGreaterThan(0);
  expect(pageErrors, 'page errors').toEqual([]);
});
