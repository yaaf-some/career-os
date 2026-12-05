import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Browser } from 'puppeteer-core';
import {
  attrOf,
  emulateScheme,
  findAllCss,
  findAllRole,
  launchChrome,
  maybeScreenshot,
  noSidewaysScroll,
  openSession,
  poll,
  pressCombo,
  setViewportMode,
  sleep,
  textOf,
  valueOf,
  waitCss,
  waitLabel,
  waitRole,
  waitTestId,
  waitText,
  fillElement,
  inViewport,
  clickElement,
  type ViewportMode,
} from '../lib/chrome.js';
import { api } from '../lib/server.js';

const seed = JSON.parse(readFileSync(new URL('../fixtures/jobs.json', import.meta.url), 'utf8'));

let browser: Browser;

beforeAll(async () => {
  browser = await launchChrome();
});

afterAll(async () => {
  await browser.close();
});

beforeEach(async () => {
  await api('/api/jobs/ingest', { method: 'POST', data: seed });
  await api('/api/ai/score-pending', { method: 'POST', data: { limit: 10 } });
});

describe.each<ViewportMode>(['desktop', 'mobile'])('boot and routes (%s)', (mode) => {
  it('renders all 7 core routes in light and dark without errors or horizontal overflow', async () => {
    const s = await openSession(browser, { mode });
    try {
      const screens = [
        ['today', '/', 'today-view'],
        ['new', '/new', 'triage-view'],
        ['saved', '/saved', 'jobs-view'],
        ['board', '/saved?view=pipeline', 'tracker-view'],
        ['profile', '/profile', 'files-view'],
        ['sources', '/sources', 'sources-view'],
        ['settings', '/settings', 'settings-view'],
      ] as const;

      for (const scheme of ['light', 'dark'] as const) {
        await emulateScheme(s.page, scheme);
        for (const [name, path, testId] of screens) {
          await s.goto(path);
          await waitTestId(s.page, testId);
          await sleep(350);
          await maybeScreenshot(s.page, `${name}-${mode}-${scheme}.png`);
          await noSidewaysScroll(s.page, `${name} (${mode}/${scheme})`);
        }
      }
      expect(s.pageErrors).toEqual([]);
      expect(s.cspReports).toEqual([]);
    } finally {
      await s.close();
    }
  });

  it('opens a job detail, saves to Jobs stage, switches tabs with accent underline, and survives reload/back', async () => {
    const s = await openSession(browser, { mode });
    try {
      await s.goto('/saved');
      const search = await waitRole(s.page, 'searchbox', { name: 'Search jobs' });
      await fillElement(search, 'Example Cloud');
      const jobBtn = await waitRole(s.page, 'button', { name: /Platform Engineer/ });
      await jobBtn.click();
      await poll(async () => s.page.url(), (u) => /\/jobs\//.test(u));

      const job = await waitTestId(s.page, 'job-page');
      const saveBtns = await poll(async () => {
        const buttons = await findAllRole(job, 'button', { name: 'Save', exact: true });
        return buttons.length || (await findAllRole(job, 'combobox', { name: 'Application stage' })).length
          ? buttons
          : null;
      }, (buttons) => buttons !== null) ?? [];
      if (saveBtns.length > 0) {
        await saveBtns[0].click();
      }
      const stage = await waitRole(job, 'combobox', { name: 'Application stage' });
      expect(await textOf(stage)).toContain('Jobs');

      const docsTab = await waitRole(job, 'tab', { name: 'Documents' });
      const overviewTab = await waitRole(job, 'tab', { name: 'Overview' });
      const idleColor = await overviewTab.evaluate((el) => getComputedStyle(el).borderBottomColor);
      await docsTab.click();
      await poll(async () => s.page.url(), (u) => /tab=documents/.test(u));
      await poll(
        () => docsTab.evaluate((el) => getComputedStyle(el).borderBottomColor),
        (c) => c !== idleColor,
      );
      await maybeScreenshot(s.page, `job-${mode}.png`, { fullPage: true });

      await s.page.reload({ waitUntil: 'domcontentloaded' });
      const reloadedDocs = await waitRole(s.page, 'tab', { name: 'Documents' });
      expect(await attrOf(reloadedDocs, 'aria-selected')).toBe('true');

      await s.page.goBack({ waitUntil: 'domcontentloaded' });
      await waitTestId(s.page, 'jobs-view');
    } finally {
      await s.close();
    }
  });

  it('shows Settings Mail, Alerts, and CalDAV unconfigured states and persists alert toggles', async () => {
    const s = await openSession(browser, { mode });
    try {
      await s.goto('/settings');
      const mail = await waitTestId(s.page, 'settings-mail-card');
      expect(await textOf(mail)).toContain('No mail sync has run yet');
      await waitRole(mail, 'button', { name: 'Set up mail' });
      const syncMail = await waitRole(mail, 'button', { name: /Sync mail now/ });
      expect(await syncMail.evaluate((el) => (el as HTMLButtonElement).disabled)).toBe(true);

      const alerts = await waitTestId(s.page, 'settings-alerts-card');
      expect(await textOf(alerts)).toContain('Alerts need keys first');
      const setupLink = await waitRole(alerts, 'link', { name: 'setup' });
      expect(await attrOf(setupLink, 'href')).toBe('/setup');

      const followups = await waitRole(alerts, 'switch', { name: 'Follow-ups' });
      expect(await attrOf(followups, 'aria-checked')).toBe('true');
      await followups.click();
      await poll(
        async () =>
          ((await (await api('/api/alerts/status')).json()) as { preferences: { followups: boolean } })
            .preferences.followups,
        (v) => v === false,
      );

      await s.page.reload({ waitUntil: 'domcontentloaded' });
      const alertsAfter = await waitTestId(s.page, 'settings-alerts-card');
      const followupsAfter = await waitRole(alertsAfter, 'switch', { name: 'Follow-ups' });
      expect(await attrOf(followupsAfter, 'aria-checked')).toBe('false');

      // Restore default for shared DB specs.
      await followupsAfter.click();
      await poll(
        async () =>
          ((await (await api('/api/alerts/status')).json()) as { preferences: { followups: boolean } })
            .preferences.followups,
        (v) => v === true,
      );

      const caldav = await waitCss(s.page, '#settings-caldav');
      expect(await textOf(caldav)).toContain('Not configured');
      expect(await textOf(caldav)).toContain('/interviews/');
      expect(await textOf(caldav)).toContain('/followups/');
      const syncCaldav = await waitRole(caldav, 'button', { name: 'Sync now' });
      expect(await syncCaldav.evaluate((el) => (el as HTMLButtonElement).disabled)).toBe(true);
    } finally {
      await s.close();
    }
  });

  it('persists compact density pre-paint via boot.js, palette jumps, and mobile dock reaches screens', async () => {
    const s = await openSession(browser, { mode });
    try {
      await s.goto('/settings');
      const caldav = await waitCss(s.page, '#settings-caldav');
      const button = await waitRole(caldav, 'button');
      const roomyHeight = await button.evaluate((el) => el.getBoundingClientRect().height);
      const rowPad = () =>
        s.page.evaluate(() => {
          const el = document.querySelector('.py-row');
          return el ? parseFloat(getComputedStyle(el).paddingTop) : 0;
        });
      const roomyRow = await rowPad();

      expect(await findAllRole(s.page, 'radiogroup', { name: 'Accent color' })).toHaveLength(0);
      const density = await waitRole(s.page, 'radiogroup', { name: 'Layout density' });
      await (await waitRole(density, 'radio', { name: 'Compact' })).click();
      await poll(rowPad, (p) => p < roomyRow);

      if (mode === 'mobile') {
        const h = await button.evaluate((el) => el.getBoundingClientRect().height);
        expect(h).toBeGreaterThanOrEqual(44);
      } else {
        await poll(() => button.evaluate((el) => el.getBoundingClientRect().height), (h) => h < roomyHeight);
      }

      // Abort bundle scripts to verify boot.js applies data-density before React loads.
      s.router.route('**/assets/*.js', async (_req, helpers) => {
        await helpers.abort();
      });
      await s.page.reload({ waitUntil: 'domcontentloaded' });
      const densityAttr = await s.page.evaluate(() =>
        document.documentElement.getAttribute('data-density'),
      );
      expect(densityAttr).toBe('compact');
      s.router.unrouteAll();

      // Command palette search + section jump.
      await s.goto('/saved');
      await waitTestId(s.page, 'jobs-view');
      const openPalette = async () => {
        if (mode === 'mobile') {
          await clickElement(await waitRole(s.page, 'button', { name: 'Search jobs and commands' }));
        } else {
          await pressCombo(s.page, 'Control', 'k');
        }
        return waitRole(s.page, 'dialog', { name: 'Command palette' });
      };

      let palette = await openPalette();
      await fillElement(await waitLabel(palette, 'Search commands'), 'example cloud platform');
      await sleep(250);
      await maybeScreenshot(s.page, `unit10-palette-${mode}.png`);
      await (await waitRole(palette, 'option', { name: /Platform Engineer/ })).click();
      await poll(async () => s.page.url(), (u) => /\/jobs\//.test(u));

      palette = await openPalette();
      await fillElement(await waitLabel(palette, 'Search commands'), 'apple calendar');
      await (
        await waitRole(palette, 'option', {
          name: 'Settings: Apple Calendar & Reminders (CalDAV)',
        })
      ).click();
      await poll(async () => s.page.url(), (u) => /\/settings/.test(u));
      const caldavCard = await waitTestId(s.page, 'settings-caldav-card');
      await poll(() => inViewport(caldavCard), (ok) => ok);

      // Mobile dock & PWA icon link check.
      await s.goto('/');
      expect(await findAllCss(s.page, 'link[rel="apple-touch-icon"]', { includeHidden: true })).toHaveLength(1);
      if (mode === 'mobile') {
        const dock = await waitRole(s.page, 'navigation', { name: 'Mobile navigation' });
        for (const label of ['Today', 'New', 'Saved']) {
          await waitRole(dock, 'link', { name: label });
        }
        await (await waitRole(dock, 'button', { name: 'More' })).click();
        const moreNav = await waitRole(s.page, 'navigation', { name: 'More' });
        await waitRole(moreNav, 'link', { name: 'Profile' });
      }
      // Also verify setViewportMode is available if switching back.
      await setViewportMode(s.page, mode);
    } finally {
      await s.close();
    }
  });
});
