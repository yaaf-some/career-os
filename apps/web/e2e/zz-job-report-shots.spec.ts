// TEMPORARY: pictures of the job report and the smaller sea buttons. Removed before the owner's yes.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type Page, test } from '@playwright/test';
import { overflowX, smallTargets } from './fixtures';

async function snap(page: Page, file: string) {
  const picture = await page.screenshot({ type: 'jpeg', quality: 72, animations: 'allow', caret: 'initial' });
  console.log(`WL_B64_BEGIN ${file}.jpg\n${picture.toString('base64')}\nWL_B64_END ${file}.jpg`);
}

test('job report pictures', async ({ browser }, testInfo) => {
  if (testInfo.project.name !== 'iPhone 17 Pro') return;
  test.setTimeout(600_000);
  const problems: string[] = [];
  for (const [name, width, height, dpr, job, screens] of [
    ['fit', 390, 844, 2, 'Platform Engineer', 4],
    ['none', 390, 844, 2, 'Cloud Engineer', 1],
    ['w1440', 1440, 900, 1, 'Platform Engineer', 2],
    ['w1920', 1920, 1080, 1, 'Platform Engineer', 1],
  ] as const) {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: dpr,
      hasTouch: width < 500,
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
    try {
      await page.goto('/');
      // Kept and sent jobs open from the logbook; openings not yet kept open from Jobs.
      const fromJobs = job !== 'Platform Engineer';
      await page
        .getByRole('button', fromJobs ? { name: 'Jobs', exact: true } : { name: /Open your logbook/ })
        .click({ timeout: 90_000 });
      const logbook = page.getByRole('dialog', { name: fromJobs ? 'Jobs' : 'Your logbook' });
      await logbook
        .getByRole('button', { name: new RegExp(job) })
        .first()
        .click({ timeout: 30_000 });
      await expect(logbook.getByRole('heading', { name: job })).toBeVisible({ timeout: 30_000 });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(1500);
      for (let i = 0; i < screens; i++) {
        await snap(page, `report-${name}-${i + 1}`);
        if ((await overflowX(page)) > 0) problems.push(`${name}: sideways overflow`);
        for (const t of await smallTargets(page)) problems.push(`${name}: small target ${t}`);
        const more = await logbook.locator('.w-report').evaluate((el) => {
          const before = el.scrollTop;
          el.scrollBy(0, el.clientHeight * 0.85);
          return el.scrollTop > before;
        });
        if (!more) break;
        await page.waitForTimeout(500);
      }
    } catch (error) {
      problems.push(`${name}: ${String(error).slice(0, 300)}`);
      await snap(page, `report-${name}-failed`);
    }
    await context.close();
  }

  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  const url = pathToFileURL(resolve(process.cwd(), '../../docs/design/notes-menus/b.html'));
  await page.goto(`${url.href}?s=hud`);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  await snap(page, 'sea-small');
  const sizes = await page
    .locator('.hud button')
    .evaluateAll((all) =>
      all.map(
        (b) =>
          `${b.textContent} ${Math.round(b.getBoundingClientRect().width)}x${Math.round(b.getBoundingClientRect().height)}`,
      ),
    );
  console.log(`WL_NOTE sea ${sizes.join(' | ')}`);
  console.log(`WL_PROBLEMS ${JSON.stringify(problems)}`);
});
