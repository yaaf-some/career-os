import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';

// Google can't run here. Empty and unconfigured states use the real API;
// connected states are mocked, and the API side is covered by Rust tests.

const seed = JSON.parse(readFileSync(new URL('../fixtures/jobs.json', import.meta.url), 'utf8'));

test.beforeEach(async ({ request }) => {
  await request.post('/api/jobs/ingest', { data: seed });
});

async function noSidewaysScroll(page: Page, name: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `${name} overflows horizontally`).toBeLessThanOrEqual(0);
}

const doc = (id: string, kind: string, title: string) => ({
  artifact_id: id,
  kind,
  title,
  url: `https://docs.google.com/document/d/${id}/edit`,
  created_at: '2026-11-28T12:00:00.000Z',
});

const filesIndex = {
  folders: {
    output_folder_url: 'https://drive.google.com/drive/folders/exampleoutput',
    projects_folder_url: 'https://drive.google.com/drive/folders/exampleprojects',
  },
  jobs: [
    {
      job_id: 'example-job',
      company: 'Example Cloud Company With A Long Name',
      title: 'Senior Platform Engineer, Developer Experience and Infrastructure',
      archived: false,
      latest_at: '2026-11-28T12:00:00.000Z',
      versions: [
        {
          run_id: 'r2',
          number: 2,
          label: 'Shorter summary',
          tier: 'balanced',
          created_at: '2026-11-28T12:00:00.000Z',
          resume: doc('r2', 'resume_doc', 'Resume (v2)'),
          cover_letter: doc('c2', 'cover_doc', 'Cover letter (v2)'),
        },
      ],
      loose_docs: [doc('x1', 'resume_doc', 'Resume from a run that stopped')],
    },
    {
      job_id: 'other-job',
      company: 'Sample Labs',
      title: 'Data Analyst',
      archived: true,
      latest_at: '2026-11-20T12:00:00.000Z',
      versions: [],
      loose_docs: [doc('y1', 'cover_doc', 'Letter')],
    },
  ],
};

async function mockGoogle(page: Page) {
  let connected = true;
  await page.route('**/api/auth/google/status', (route) =>
    route.fulfill({
      json: {
        connected,
        auth_mode: 'testing',
        account_email: null,
        connected_at: '2026-11-26T12:00:00.000Z',
        hours_remaining: connected ? 130 : null,
        needs_reconnect: !connected,
        oauth_configured: true,
        encryption_configured: true,
        missing_scopes: [],
      },
    }),
  );
  await page.route('**/api/auth/google/account', (route) =>
    route.fulfill({ json: { account_email: 'you@example.com' } }),
  );
  await page.route('**/api/auth/google/disconnect', (route) => {
    connected = false;
    return route.fulfill({ json: { connected: false } });
  });
}

test('the files page answers from the real API with nothing generated', async ({ page, request }) => {
  const index = await (await request.get('/api/files')).json();
  expect(index.folders).toEqual({ output_folder_url: null, projects_folder_url: null });
  expect(Array.isArray(index.jobs)).toBe(true);
  expect(await (await request.get('/api/auth/google/account')).json()).toEqual({
    account_email: null,
  });

  await page.goto('/profile');
  const shortcuts = page.getByTestId('google-shortcuts');
  await expect(shortcuts.getByRole('link', { name: /Gmail drafts/ })).toBeVisible();
  await expect(shortcuts.getByRole('link', { name: /Calendar/ })).toHaveAttribute(
    'href',
    'https://calendar.google.com/calendar/r',
  );
  await expect(shortcuts.getByText('GOOGLE_DRIVE_OUTPUT_FOLDER_ID')).toBeVisible();
  await expect(page.getByTestId('generated-docs')).toBeVisible();
});

test('documents are grouped by job, searchable, and open as the account', async ({ page }, info) => {
  await mockGoogle(page);
  await page.route('**/api/files', (route) => route.fulfill({ json: filesIndex }));
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/profile');
    const panel = page.getByTestId('generated-docs');
    await expect(
      panel.getByRole('link', { name: /Open resume, Senior Platform Engineer.*version 2/ }),
    ).toHaveAttribute('href', /authuser=you%40example\.com/);
    await panel.getByText('1 not part of any version').first().click();
    await expect(panel.getByText('Resume from a run that stopped')).toBeVisible();
    await expect(
      page.getByTestId('google-shortcuts').getByRole('link', { name: /Output folder/ }),
    ).toHaveAttribute('href', /folders\/exampleoutput\?authuser=/);
    await page.waitForTimeout(450);
    await noSidewaysScroll(page, `files ${scheme}`);
    await page.screenshot({ path: `artifacts/unit10-files-${info.project.name}-${scheme}.png` });
  }
  const panel = page.getByTestId('generated-docs');
  await panel.getByRole('searchbox', { name: 'Search generated documents' }).fill('sample analyst');
  await expect(panel.getByText('Data Analyst')).toBeVisible();
  await expect(panel.getByText(/Senior Platform Engineer/)).toHaveCount(0);
});

test('the Google card shows the account and window, and disconnects after a yes', async ({
  page,
}, info) => {
  await mockGoogle(page);
  let popups = 0;
  page.on('popup', () => (popups += 1));
  await page.route('**/api/auth/google/url', (route) =>
    route.fulfill({ json: { url: '/settings?google=connected', state: 's' } }),
  );
  await page.goto('/settings');
  const card = page.getByTestId('google-card');
  await expect(card.getByText('you@example.com')).toBeVisible();
  await expect(card.getByText('5 days left')).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await noSidewaysScroll(page, 'google card');
  await page.screenshot({ path: `artifacts/unit10-google-${info.project.name}.png` });

  // Sign-in leaves in the same window, which iOS does not block.
  await card.getByRole('button', { name: 'Reconnect Google' }).click();
  await expect(page.getByTestId('google-callback-notice')).toBeVisible();
  expect(popups).toBe(0);

  await card.getByRole('button', { name: 'Disconnect', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Keep connected' }).click();
  await expect(card.getByText('you@example.com')).toBeVisible();
  await card.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await dialog.getByRole('button', { name: 'Yes, disconnect' }).click();
  await expect(card.getByRole('button', { name: 'Connect Google' })).toBeVisible();
});

test('commute settings save with a button, and Maps status is reported', async ({ page }, info) => {
  await page.goto('/settings');
  const card = page.getByTestId('la-commute-card');
  await expect(card.getByText('Maps not configured')).toBeVisible();
  await expect(card.getByLabel('Try a destination (saves nothing)')).toHaveValue('');
  const home = card.getByLabel('Home area');
  const area = `Example City ${info.project.name} ${Date.now()}`;
  await home.fill(area);
  const save = card.getByRole('button', { name: 'Save commute settings' });
  await save.click();
  await expect(save).toBeDisabled();
  await expect(card.getByText('Not saved yet.')).toHaveCount(0);
  await page.reload();
  await expect(home).toHaveValue(area);
});

test('density sticks to the device and applies before the app loads', async ({
  page,
}, info) => {
  await page.goto('/settings');
  const button = page.getByTestId('google-card').getByRole('button').first();
  await expect(button).toBeVisible();
  const height = () =>
    page
      .getByRole('button', { name: 'Save commute settings' })
      .evaluate((el) => el.getBoundingClientRect().height);
  const roomy = await height();
  const rowPadding = () =>
    page
      .locator('.py-row')
      .first()
      .evaluate((el) => parseFloat(getComputedStyle(el).paddingTop));
  const roomyRow = await rowPadding();

  // EVO-12 removed the accent picker.
  await expect(page.getByRole('radiogroup', { name: 'Accent color' })).toHaveCount(0);
  await page.getByRole('radiogroup', { name: 'Layout density' }).or(page.getByLabel('Layout density')).getByText('Compact').click();
  await expect.poll(rowPadding).toBeLessThan(roomyRow);
  if (info.project.name === 'mobile') {
    // A fingertip keeps its 44px floor, so compact tightens only rows on touch.
    expect(await height()).toBeGreaterThanOrEqual(44);
  } else {
    await expect.poll(height).toBeLessThan(roomy);
  }

  // With scripts for the app blocked, only the inline script can set this.
  await page.route('**/assets/*.js', (route) => route.abort());
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-density', 'compact');
  await page.unroute('**/assets/*.js');

  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto('/settings');
    await page.waitForTimeout(450);
    await noSidewaysScroll(page, `appearance ${scheme}`);
    await page.screenshot({ path: `artifacts/unit10-appearance-${info.project.name}-${scheme}.png` });
  }
});

test('the palette finds jobs and jumps to sections', async ({ page }, info) => {
  const mobile = info.project.name === 'mobile';
  await page.goto('/saved');
  await expect(page.getByTestId('jobs-view')).toBeVisible();
  const open = async () => {
    if (mobile) await page.getByRole('button', { name: 'Search jobs and commands' }).click();
    else await page.keyboard.press('Control+k');
    return page.getByRole('dialog', { name: 'Command palette' });
  };

  let palette = await open();
  await palette.getByLabel('Search commands').fill('example cloud platform');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `artifacts/unit10-palette-${info.project.name}.png` });
  await palette.getByRole('option', { name: /Platform Engineer/ }).first().click();
  await expect(page).toHaveURL(/\/jobs\//);

  palette = await open();
  await palette.getByLabel('Search commands').fill('settings: linear');
  await palette.getByRole('option', { name: 'Settings: Linear' }).click();
  await expect(page).toHaveURL(/\/settings/);
  await expect(page.getByTestId('linear-card')).toBeInViewport();
});

test('phones reach every screen, and the installed app has its icons', async ({
  page,
  request,
}, info) => {
  for (const path of ['/apple-touch-icon.png', '/icon-192.png', '/icon-512.png', '/icon-maskable-512.png']) {
    const res = await request.get(path);
    expect(res.headers()['content-type'], path).toContain('image/png');
  }
  const manifest = JSON.parse(await (await request.get('/manifest.webmanifest')).text());
  expect(manifest.orientation).toBeUndefined();
  expect(manifest.theme_color).toBe('#e6e8ed');

  await page.goto('/');
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
  if (info.project.name !== 'mobile') return;
  // Sources lives in the More sheet of the floating dock (EVO-22).
  await page.getByRole('navigation', { name: 'Mobile navigation' }).getByRole('button', { name: 'More' }).click();
  await page.getByRole('navigation', { name: 'More' }).getByRole('link', { name: 'Sources' }).click();
  await expect(page.getByTestId('sources-view')).toBeVisible();
  await noSidewaysScroll(page, 'sources');
  await page.screenshot({ path: 'artifacts/unit10-mobile-header.png' });
});
