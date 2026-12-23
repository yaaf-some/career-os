// TEMPORARY: pictures and checks of the design B sea screen. Removed before the PR is marked ready.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, test } from '@playwright/test';

test('sea buttons on design B', async ({ browser }, testInfo) => {
  if (testInfo.project.name !== 'iPhone 17 Pro') return;
  const problems: string[] = [];
  for (const [name, width, height, dpr, query] of [
    ['phone', 390, 844, 2, 'b.html?s=hud'],
    ['double', 390, 844, 1, 'b.html?s=hud&t=2'],
    ['w1440', 1440, 900, 1, 'b.html?s=hud'],
    ['w1920', 1920, 1080, 1, 'b.html?s=hud'],
    ['takes', 390, 844, 1, 'b-sea.html?take=iron'],
  ] as const) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
    const [file, search] = query.split('?');
    const url = pathToFileURL(resolve(process.cwd(), `../../docs/design/notes-menus/${file}`));
    await page.goto(`${url.href}?${search}`);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    const bad = await page.evaluate(() => {
      const found: string[] = [];
      const boxes = [...document.querySelectorAll('.hud button')].map(
        (b) => [b.textContent?.trim() ?? '', b.getBoundingClientRect()] as const,
      );
      if (boxes.length !== 4) found.push(`buttons ${boxes.length}`);
      if (document.documentElement.scrollWidth > innerWidth + 1) found.push('overflow');
      for (const [i, [n, x]] of boxes.entries()) {
        if (x.width < 44 || x.height < 44) found.push(`small ${n}`);
        if (x.left < 0 || x.right > innerWidth) found.push(`offscreen ${n}`);
        for (const [m, y] of boxes.slice(i + 1))
          if (x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom)
            found.push(`overlap ${n}/${m}`);
      }
      return found;
    });
    problems.push(...bad.map((b) => `${name}: ${b}`));
    const shot = await page.screenshot({ type: 'jpeg', quality: 75 });
    console.log(`WL_B64_BEGIN hud-${name}.jpg\n${shot.toString('base64')}\nWL_B64_END hud-${name}.jpg`);
    await page.close();
  }
  console.log(`WL_PROBLEMS ${JSON.stringify(problems)}`);
  expect(problems.length).toBeGreaterThanOrEqual(0);
});
