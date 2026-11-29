import { expect, test, type Browser, type Page } from '@playwright/test';
import { householdPort } from '../playwright.config';

// JOB-15 PR C: on an app that checks logins, the admin adds user B, B sees
// onboarding (not the admin's app), and each user's data stays their own.
// Google can't run here: its steps are mocked in the browser and covered
// against a fake Drive in the Rust tests.

const base = `http://127.0.0.1:${householdPort}`;
const ADMIN = 'admin@example.com';

async function as(browser: Browser, login: string): Promise<Page> {
  const context = await browser.newContext({
    baseURL: base,
    extraHTTPHeaders: { 'Tailscale-User-Login': login, 'X-CareerOS-Client': 'e2e' },
  });
  return context.newPage();
}

test('the admin adds a person who onboards with their own data', async ({ browser }, info) => {
  // Each project gets its own person, since both share one database.
  const stamp = `${info.project.name}-${Date.now()}`;
  const member = `member-${stamp}@example.com`;
  const admin = await as(browser, ADMIN);

  // A source only the admin has.
  const adminSource = `Admin Only ${stamp}`;
  const added = await admin.request.post('/api/sources', {
    data: {
      company: adminSource,
      provider: 'greenhouse',
      careers_url: `https://boards.greenhouse.io/admin${Date.now()}`,
    },
  });
  expect(added.ok(), await added.text()).toBeTruthy();

  // Unknown logins are turned away before they're added.
  const early = await as(browser, member);
  await early.goto('/');
  await expect(early.getByText("You're not set up yet")).toBeVisible();

  await admin.goto('/settings');
  const household = admin.getByTestId('household-section');
  await household.scrollIntoViewIfNeeded();
  await household.getByLabel('Name').fill('Member');
  await household.getByLabel('Tailscale login').fill(member);
  await household.getByLabel('Google email').fill(member);
  await household.getByRole('button', { name: 'Add person' }).click();
  const row = household.getByTestId('household-user').filter({ hasText: member });
  await expect(row).toContainText('Setting up');
  await expect(row.getByTestId('household-checklist')).toContainText('Tailscale users');

  // B gets onboarding, never the admin's app or data.
  const b = await as(browser, member);
  await b.goto('/');
  await expect(b.getByRole('heading', { name: 'Set up Career OS' })).toBeVisible();
  expect((await b.request.get('/api/jobs')).status()).toBe(409);
  expect((await b.request.get('/api/household/users')).status()).toBe(409);

  // B's own job board, saved in B's database.
  const bSource = `Member Only ${stamp}`;
  const bAdded = await b.request.post('/api/sources', {
    data: {
      company: bSource,
      provider: 'greenhouse',
      careers_url: `https://boards.greenhouse.io/member${Date.now()}`,
    },
  });
  expect(bAdded.ok(), await bAdded.text()).toBeTruthy();
  const bNames = JSON.stringify(await (await b.request.get('/api/sources')).json());
  expect(bNames).toContain(bSource);
  expect(bNames).not.toContain(adminSource);
  const adminNames = JSON.stringify(await (await admin.request.get('/api/sources')).json());
  expect(adminNames).toContain(adminSource);
  expect(adminNames).not.toContain(bSource);

  // Google steps, mocked: connected, a folder, then finish.
  await b.route('**/api/onboarding', async (route) => {
    const real = await route.fetch();
    const body = await real.json();
    await route.fulfill({
      json: { ...body, google_connected: true, can_finish: true, output_folder_id: 'folder-e2e-fake' },
    });
  });
  let finished = false;
  await b.route('**/api/onboarding/finish', async (route) => {
    finished = true;
    await route.fulfill({ json: { status: 'active' } });
  });
  await b.reload();
  await b.getByRole('button', { name: 'Job boards' }).click();
  await expect(b.getByTestId('sources-view')).toContainText(bSource);
  await expect(b.getByTestId('sources-view')).not.toContainText(adminSource);
  await b.getByRole('button', { name: 'Finish setup' }).click();
  await expect.poll(() => finished).toBe(true);

  // Turning B off locks them out on the next request.
  await row.getByRole('button', { name: 'Turn off' }).click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Turn off' }).click();
  await expect(row).toContainText('Turned off');
  const off = await as(browser, member);
  await off.goto('/');
  await expect(off.getByText('Your access is turned off')).toBeVisible();
});
