// TEMPORARY: pictures of the S4-01 job page. Removed before the PR is marked ready.
import { expect, test } from '@playwright/test';
import { overflowX, smallTargets } from './fixtures';

test('job page pictures', async ({ browser }, testInfo) => {
  if (testInfo.project.name !== 'iPhone 17 Pro') return;
  test.setTimeout(600_000);
  const problems: string[] = [];
  for (const [name, width, height, dpr, job] of [
    ['fit', 390, 844, 2, 'Platform Engineer'],
    ['close', 390, 844, 2, 'Junior DevOps Engineer'],
    ['none', 390, 844, 2, 'Cloud Engineer'],
    ['w1440', 1440, 900, 1, 'Platform Engineer'],
    ['w1920', 1920, 1080, 1, 'Platform Engineer'],
  ] as const) {
    const context = await browser.newContext({
      viewport: { width, height },
      deviceScaleFactor: dpr,
      hasTouch: width < 500,
      reducedMotion: 'reduce',
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => problems.push(`${name}: ${e.message}`));
    const snap = async (file: string) => {
      const picture = await page.screenshot({
        type: 'jpeg',
        quality: 72,
        animations: 'allow',
        caret: 'initial',
      });
      console.log(`WL_B64_BEGIN job-${file}.jpg\n${picture.toString('base64')}\nWL_B64_END job-${file}.jpg`);
    };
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
      await page.waitForTimeout(1500);
      await snap(name);
      if ((await overflowX(page)) > 0) problems.push(`${name}: sideways overflow`);
      for (const t of await smallTargets(page)) problems.push(`${name}: small target ${t}`);
      if (name === 'fit' || name === 'close') {
        await page.mouse.move(width / 2, height / 2);
        await logbook.evaluate((dialog, by) => {
          const all = [dialog, ...dialog.querySelectorAll('*')] as HTMLElement[];
          const scroller = all.find(
            (e) => e.scrollHeight > e.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(e).overflowY),
          );
          scroller?.scrollBy(0, by);
        }, height * 0.7);
        await page.waitForTimeout(500);
        await snap(`${name}-lower`);
      }
    } catch (error) {
      problems.push(`${name}: ${String(error).slice(0, 300)}`);
      await snap(`${name}-failed`);
    }
    await context.close();
  }
  console.log(`WL_PROBLEMS ${JSON.stringify(problems)}`);
});
